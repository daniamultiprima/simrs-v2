/**
 * MODUL SATUSEHAT — /api/v1/satusehat
 *
 *   GET  /satusehat/ringkasan?dari=&sampai=        % kunjungan terkirim per hari & unit
 *   GET  /satusehat/prasyarat                      checklist kesiapan data
 *   GET  /satusehat/antrian?status=&resource=&q=    daftar antrian kirim
 *   POST /satusehat/antrian/:id/ulang              kirim ulang satu fase
 *   POST /satusehat/worker                         jalankan worker sekarang
 *   GET  /satusehat/kunjungan/:id                  detail per kunjungan (bundle, respons, ID resource)
 *   POST /satusehat/kunjungan/:id/kirim            kirim semua fase sekarang
 *   GET  /satusehat/kunjungan/:id/pratinjau        bangun bundle tanpa mengirim
 *   GET  /satusehat/status                         status integrasi ringkas (untuk tombol di menu lain)
 *   POST /satusehat/pasien/:id/ihs   cari IHS (NIK; bayi: NIK ibu)   PUT /satusehat/pasien/:id/ihs {ihs_number}
 *   POST /satusehat/pasien/:id/bayi  daftarkan bayi baru lahir (Patient, identifier NIK ibu)
 *   POST /satusehat/nakes/:id/ihs    POST /satusehat/sinkron-massal {jenis}
 *   GET  /satusehat/location         PUT /satusehat/location   DELETE /satusehat/location/:id
 *   POST /satusehat/location/sinkron-massal        buat Location semua unit/kamar yang belum
 *   GET  /satusehat/kfa?q=           cari kode KFA (Kamus Farmasi & Alkes, API KFA v2)
 *   GET  /satusehat/kfa/:kode        detail produk KFA
 *   PUT  /satusehat/mapping/barang/:id {kfa_kode}  · /mapping/lab-parameter/:id {loinc} · /mapping/layanan/:id {loinc}
 *   GET  /satusehat/mapping/:jenis?q=&belum=true   daftar untuk halaman mapping
 *   /satusehat/terminologi…, /satusehat/klinis/kunjungan/:kid…  lihat terminologi.routes.js
 *   /satusehat/imaging…, /satusehat/kepatuhan…, /satusehat/pasien-tanpa-nik…  lihat lanjut.routes.js (N1-04, N1-05, N2-13)
 *   GET  /satusehat/kfa?q=&jenis=farmasi|alkes   (N2-14: alkes/BMHP memakai product_type=alkes)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { validKfa, validLoinc } from '../../core/standar/index.js';
import { onEvent } from '../../core/events.js';
import { getIntegrasi, registerTester, requireIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { parseRange } from '../billing/billing.service.js';
import { PHASES, buildEncounter, encounterPrereq, statusEncounter } from './bundle.builder.js';
import { SAFE_ID_RE } from './fhir.util.js';
import { loadKunjunganData, loadSentMap } from './satusehat.data.js';
import { fhirRequest, getToken, clearTokenCache } from './satusehat.client.js';
import * as svc from './satusehat.service.js';
import { terminologiRouter } from './terminologi.routes.js';
import { lanjutRouter } from './lanjut.routes.js';
import * as imaging from './imaging.service.js';

// ---- Uji koneksi (Konsol Sistem → Integrasi → Uji) --------------------------
registerTester('SATUSEHAT', async (cfg) => {
  clearTokenCache();
  await getToken(cfg, { force: true });
  const org = cfg.konfigurasi.organization_id;
  if (!org) return { ok: true, pesan: 'Token berhasil didapat. Organization ID belum diisi.' };
  const res = await fhirRequest('GET', `/Organization/${encodeURIComponent(org)}`, undefined, { cfg });
  return { ok: true, pesan: `Terhubung — Organization: ${res?.name ?? org}` };
});

// ---- Otomatis: siklus kunjungan → antrean kirim -----------------------------
// Pendengar tidak pernah menggagalkan pelayanan (events.js menangkap error).
const aktif = async () => (await getIntegrasi('SATUSEHAT')).aktif;
// Daftar / mulai dilayani / batal → sinkron status Encounter (arrived / in-progress / cancelled).
for (const ev of ['kunjungan.dibuat', 'kunjungan.dimulai', 'kunjungan.batal']) {
  onEvent(ev, async ({ kunjunganId }) => {
    if (!(await aktif())) return; // DEV tanpa kredensial: tidak membuat antrean
    await svc.enqueueEncounter(kunjunganId);
    await svc.prosesKunjungan(kunjunganId);
  });
}
// Pulang → kirim data klinis (selalu diantrekan agar terkirim saat integrasi diaktifkan).
onEvent('kunjungan.selesai', async ({ kunjunganId }) => {
  await svc.enqueue(kunjunganId);
  if (await aktif()) await svc.prosesKunjungan(kunjunganId);
});
// Data SUSULAN setelah pulang (obat diserahkan setelah pulang RJ, hasil penunjang menyusul,
// surat kontrol/SPRI terbit belakangan, diagnosis koder) → fase terkait diantrekan ulang lalu dikirim.
const FASE_SUSULAN = {
  'resep.diserahkan': ['OBAT', 'KLINIS', 'KLINIS_LANJUT'],
  'penunjang.selesai': ['LAB', 'RADIOLOGI'],
  'diagnosa.dibuat': ['INTI', 'KLINIS', 'KLINIS_LANJUT'],
  'bpjs.dokumen': ['TINDAK_LANJUT'],
};
for (const [ev, fases] of Object.entries(FASE_SUSULAN)) {
  onEvent(ev, async ({ kunjunganId }) => {
    if (!kunjunganId || !(await aktif())) return;
    if (await svc.antrekanSusulan(kunjunganId, fases)) await svc.prosesKunjungan(kunjunganId);
  });
}
// Pasien baru / NIK berubah → cari IHS Number otomatis.
for (const ev of ['pasien.dibuat', 'pasien.diubah']) {
  onEvent(ev, async ({ pasienId }) => {
    if (!(await aktif())) return;
    const p = await queryOne('SELECT ihs_number, nik FROM pasien WHERE id = ?', [pasienId]);
    if (!p) return;
    // NIK diubah (koreksi salah ketik / bayi kini punya NIK sendiri): IHS lama bisa milik orang lain
    // atau Patient bayi (NIK ibu) → cari ulang dari NIK; IHS diganti hanya bila NIK ditemukan.
    const nikValid = /^\d{16}$/.test(String(p.nik ?? ''));
    if (!p.ihs_number || (ev === 'pasien.diubah' && nikValid)) await svc.syncPasienIhs(pasienId).catch(() => null);
  });
}
// ImagingStudy (N1-04): ServiceRequest ber-ACSN + MWL saat order radiologi DITERIMA (sebelum pemeriksaan),
// cabut ServiceRequest saat batal, cek kedatangan ImagingStudy saat hasil divalidasi.
onEvent('penunjang.diterima', async ({ orderId, kunjunganId, jenis }) => {
  if (jenis === 'RADIOLOGI') await imaging.saatDiterima(orderId, kunjunganId);
});
onEvent('penunjang.batal', async ({ orderId, jenis }) => {
  if (jenis === 'RADIOLOGI') await imaging.saatBatal(orderId);
});
onEvent('penunjang.selesai', async ({ orderId, jenis }) => {
  if (jenis === 'RADIOLOGI' && (await aktif())) await imaging.saatSelesai(orderId);
});
if (process.env.NODE_ENV !== 'test') {
  svc.startWorker();
  imaging.startWorkerImaging();
}

const router = Router();
router.use(requireAuth);
// Master terminologi (SNOMED/LOINC/Kemkes) & data klinis berkode per kunjungan.
router.use(terminologiRouter);
// ImagingStudy, kepatuhan 5 modul, pasien tanpa NIK (N1-04, N1-05, N2-13).
router.use(lanjutRouter);

const lihat = requirePermission('satusehat.lihat', 'satusehat.kirim', 'satusehat.mapping');

router.get('/status', async (_req, res) => {
  const cfg = await getIntegrasi('SATUSEHAT');
  return ok(res, { aktif: cfg.aktif, mode: cfg.mode });
});
router.get('/ringkasan', lihat, async (req, res) => ok(res, await svc.ringkasan(parseRange(req.query.dari, req.query.sampai, { defaultDays: 13 }))));
router.get('/prasyarat', lihat, async (_req, res) => ok(res, await svc.prasyarat()));

router.get('/antrian', lihat, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'a.updated_at', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.status) {
    where.push('a.status = ?');
    params.push(String(req.query.status).toUpperCase());
  }
  if (req.query.resource) {
    where.push('a.resource = ?');
    params.push(String(req.query.resource).toUpperCase());
  }
  if (paging.search) {
    where.push('(k.no_registrasi LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search.toUpperCase()), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = 'FROM satusehat_antrian a JOIN kunjungan k ON k.id = a.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id';
  const [rows, count] = await Promise.all([
    query(
      `SELECT a.id, a.kunjungan_id, a.resource, a.status, a.attempts, a.next_attempt_at, a.last_error, a.prasyarat, a.catatan, a.terkirim_at, a.updated_at,
              k.no_registrasi, k.jenis, k.waktu_selesai, p.nama AS pasien_nama, p.no_rm, u.nama AS unit_nama
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    // PERFORMA: tanpa kata kunci, JOIN tidak memengaruhi jumlah (FK kunjungan/pasien/unit wajib &
    // ON DELETE CASCADE) → hitung langsung dari indeks antrean, bukan join ±1 jt baris.
    queryOne(`SELECT COUNT(*) AS total ${paging.search ? from : 'FROM satusehat_antrian a'} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

router.post('/antrian/:id/ulang', requirePermission('satusehat.kirim'), async (req, res) => {
  const id = paramId(req);
  await requireIntegrasi('SATUSEHAT'); // 503 INTEGRASI_NONAKTIF yang jelas, bukan diam-diam PENDING
  await svc.resetAntrian({ id });
  const status = await svc.processRow(id, { penggunaId: req.user.id });
  await audit(req, { aksi: 'SEND', entitas: 'satusehat_antrian', entitasId: id });
  return ok(res, { id, status });
});

router.post('/worker', requirePermission('satusehat.kirim'), async (_req, res) => {
  await requireIntegrasi('SATUSEHAT');
  return ok(res, { diproses: await svc.runWorkerOnce(50) });
});

router.get('/kunjungan/:id', lihat, async (req, res) => {
  const id = paramId(req);
  const k = await queryOne(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_selesai, p.nama AS pasien_nama, p.no_rm, p.ihs_number, u.nama AS unit_nama
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id WHERE k.id = ?`,
    [id],
  );
  if (!k) throw NotFound('Kunjungan');
  const [antrian, resources] = await Promise.all([
    query('SELECT * FROM satusehat_antrian WHERE kunjungan_id = ? ORDER BY id', [id]),
    query('SELECT entitas, entitas_id, resource_type, resource_id, created_at FROM satusehat_resource WHERE kunjungan_id = ? ORDER BY id', [id]),
  ]);
  const parse = (s) => {
    try {
      return s ? JSON.parse(s) : null;
    } catch {
      return s;
    }
  };
  return ok(res, { kunjungan: k, antrian: antrian.map((a) => ({ ...a, last_bundle: parse(a.last_bundle), last_response: parse(a.last_response) })), resources });
});

router.get('/kunjungan/:id/pratinjau', lihat, async (req, res) => {
  const id = paramId(req);
  const cfg = await getIntegrasi('SATUSEHAT');
  const data = await loadKunjunganData(id);
  const sentMap = await loadSentMap(id, data.pasien.id);
  const ctx = { orgId: cfg.konfigurasi.organization_id, ...sentMap, encounterId: sentMap.encounterId ?? 'ENCOUNTER-BELUM-TERKIRIM' };
  const out = {};
  const encStatus = statusEncounter(data.kunjungan.jenis, data.kunjungan.status);
  const encMissing = encounterPrereq(data, ctx);
  const enc = encMissing.length ? null : buildEncounter(data, ctx, { status: encStatus });
  out.ENCOUNTER = { entry: enc ? 1 : 0, missing: encMissing, warnings: enc?.warnings ?? [], bundle: enc?.resource ?? null };
  for (const [fase, fn] of Object.entries(PHASES)) {
    const b = fn(data, fase === 'INTI' ? { ...ctx, encounterId: sentMap.encounterId } : ctx);
    out[fase] = { entry: b.bundle?.entry?.length ?? 0, missing: b.missing, warnings: b.warnings, bundle: b.bundle };
  }
  return ok(res, out);
});

router.post('/kunjungan/:id/kirim', requirePermission('satusehat.kirim'), async (req, res) => {
  const id = paramId(req);
  const hasil = await svc.kirimSekarang(id, req.user.id);
  await audit(req, { aksi: 'SEND', entitas: 'satusehat', entitasId: id, data: hasil });
  return ok(res, hasil);
});

// ---- Sinkron IHS -------------------------------------------------------------
const mapping = requirePermission('satusehat.mapping');
const ihsPasien = requirePermission('satusehat.mapping', 'satusehat.kirim', 'pasien.tambah', 'pasien.ubah');
router.post('/pasien/:id/ihs', ihsPasien, async (req, res) => {
  const out = await svc.syncPasienIhs(paramId(req), req.user.id);
  if (out.ihs_number) await audit(req, { aksi: 'SYNC', entitas: 'pasien_ihs', entitasId: out.id });
  return ok(res, out);
});
router.put('/pasien/:id/ihs', requirePermission('satusehat.mapping', 'pasien.ubah'), validate({ body: z.object({ ihs_number: z.string().trim().regex(SAFE_ID_RE, 'Format IHS Number tidak valid') }) }), async (req, res) => {
  const out = await svc.setPasienIhs(paramId(req), req.body.ihs_number, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'pasien_ihs', entitasId: out.id, data: { ihs_number: out.ihs_number } });
  return ok(res, out);
});
router.post(
  '/pasien/:id/bayi',
  requirePermission('satusehat.mapping', 'pasien.tambah', 'pasien.ubah'),
  validate({ body: z.object({ kelahiran_ke: zx.num(z.number().int().min(0).max(9)).default(0), no_kk: zs.noKk() }) }),
  async (req, res) => {
    const out = await svc.daftarBayi(paramId(req), { kelahiranKe: req.body.kelahiran_ke, noKk: req.body.no_kk ?? null }, req.user.id);
    await audit(req, { aksi: 'CREATE', entitas: 'pasien_ihs_bayi', entitasId: out.id });
    return ok(res, out);
  },
);
router.post('/nakes/:id/ihs', requirePermission('satusehat.mapping', 'master.kelola'), async (req, res) => {
  const out = await svc.syncNakesIhs(paramId(req), req.user.id);
  if (out.ihs_id) await audit(req, { aksi: 'SYNC', entitas: 'nakes_ihs', entitasId: out.id });
  return ok(res, out);
});
router.post('/sinkron-massal', mapping, validate({ body: z.object({ jenis: z.enum(['pasien', 'nakes']) }) }), async (req, res) => {
  const hasil = await svc.syncMassal(req.body.jenis, req.user.id);
  await audit(req, { aksi: 'SYNC', entitas: 'satusehat_ihs', entitasId: req.body.jenis, data: hasil });
  return ok(res, hasil);
});

// ---- Location -----------------------------------------------------------------
router.get('/location', requirePermission('satusehat.lihat', 'satusehat.kirim', 'satusehat.mapping', 'master.kelola'), async (_req, res) => {
  const [units, kamar] = await Promise.all([
    query(
      `SELECT u.id, u.kode, u.nama, u.jenis, sl.location_id, sl.id AS mapping_id FROM unit u LEFT JOIN satusehat_location sl ON sl.unit_id = u.id
        WHERE u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis NOT IN ('KASIR','ADMISI') ORDER BY u.jenis, u.nama`,
    ),
    query(
      `SELECT km.id, km.kode, km.nama, u.nama AS unit_nama, sl.location_id, sl.id AS mapping_id FROM kamar km JOIN unit u ON u.id = km.unit_id
         LEFT JOIN satusehat_location sl ON sl.kamar_id = km.id WHERE km.aktif = 1 AND km.deleted_at IS NULL ORDER BY u.nama, km.nama`,
    ),
  ]);
  return ok(res, { units, kamar });
});

const locSchema = z.object({ unit_id: zx.optId(), kamar_id: zx.optId(), location_id: zx.optStr(64) });
router.post('/location/sinkron-massal', mapping, async (req, res) => {
  const hasil = await svc.syncLocationMassal(req.user.id);
  await audit(req, { aksi: 'SYNC', entitas: 'satusehat_location', data: hasil });
  return ok(res, hasil);
});
router.put('/location', requirePermission('satusehat.mapping', 'master.kelola'), validate({ body: locSchema }), async (req, res) => {
  const out = await svc.ensureLocation({ unitId: req.body.unit_id, kamarId: req.body.kamar_id, locationId: req.body.location_id, penggunaId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'satusehat_location', entitasId: out.location_id, data: req.body });
  return ok(res, out);
});
router.delete('/location/:id', mapping, async (req, res) => {
  const r = await query('DELETE FROM satusehat_location WHERE id = ?', [paramId(req)]);
  if (!r.affectedRows) throw NotFound('Pemetaan Location');
  await audit(req, { aksi: 'DELETE', entitas: 'satusehat_location', entitasId: req.params.id });
  return ok(res, { id: Number(req.params.id) });
});

// ---- KFA & LOINC mapping -----------------------------------------------------
/**
 * KFA (Kamus Farmasi & Alat Kesehatan) — API KFA v2 di host yang sama dengan FHIR:
 *   {host}/kfa-v2/products/all?page=&size=&product_type=farmasi|alkes&keyword=   (hasil di items.data)
 *   product_type WAJIB (dokumentasi resmi); contoh resmi "farmasi"; produk alat kesehatan/BMHP
 *   ber-farmalkes_type.group "alkes" (rilis SATUSEHAT 7.16 — KFA ALKES). Parameter ?jenis=alkes
 *   dipakai untuk master barang ALKES/BMHP (N2-14).
 *   {host}/kfa-v2/products?identifier=kfa&code=93xxxxxx                     (hasil di result)
 * https://satusehat.kemkes.go.id/platform/docs/id/master-data/kfa/rest-api-kfa/
 */
function kfaBase(cfg) {
  try {
    return `${new URL(String(cfg.konfigurasi.base_url ?? '')).origin}/kfa-v2`;
  } catch {
    throw BadRequest('FHIR Base URL SATUSEHAT belum valid (Konsol Sistem → Integrasi)');
  }
}
const kfaItem = (it) => ({
  value: it.kfa_code,
  jenis: it.farmalkes_type?.group ?? null,
  label: `${it.kfa_code} — ${it.name}`,
  nama: it.name,
  bentuk: it.dosage_form?.name ?? null,
  aktif: it.active ?? null,
  zat_aktif: (it.active_ingredients ?? []).map((z) => [z.zat_aktif, z.kekuatan_zat_aktif].filter(Boolean).join(' ')).join(', ') || null,
});
const kfaAkses = requirePermission('satusehat.mapping', 'master.kelola');

const KFA_PRODUK = { farmasi: 'farmasi', alkes: 'alkes', obat: 'farmasi', bmhp: 'alkes' };
router.get('/kfa', kfaAkses, async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 100);
  const jenis = String(req.query.jenis ?? 'farmasi').toLowerCase();
  const productType = KFA_PRODUK[jenis];
  if (!productType) throw BadRequest('Jenis produk KFA harus farmasi atau alkes');
  if (q.length < 3) return ok(res, []);
  const cfg = await requireIntegrasi('SATUSEHAT');
  const out = await fhirRequest('GET', `/products/all?page=1&size=20&product_type=${productType}&keyword=${encodeURIComponent(q)}`, undefined, { cfg, baseOverride: kfaBase(cfg), penggunaId: req.user.id });
  const items = out?.items?.data ?? out?.data ?? [];
  // Kode KFA valid saja (contoh resmi item alkes tanpa kode memuat kfa_code "/").
  return ok(res, items.filter((it) => /^[0-9A-Za-z]{3,30}$/.test(String(it?.kfa_code ?? ''))).map(kfaItem));
});

router.get('/kfa/:kode', kfaAkses, async (req, res) => {
  const kode = String(req.params.kode);
  if (!/^\d{8}$/.test(kode)) throw BadRequest('Kode KFA harus 8 digit');
  // Detail produk (farmasi & alkes) memakai endpoint yang sama: products?identifier=kfa&code=.
  const cfg = await requireIntegrasi('SATUSEHAT');
  const out = await fhirRequest('GET', `/products?identifier=kfa&code=${kode}`, undefined, { cfg, baseOverride: kfaBase(cfg), penggunaId: req.user.id });
  const r = out?.result;
  if (!r?.kfa_code) throw NotFound('Produk KFA');
  return ok(res, kfaItem(r));
});

const MAP_TARGET = {
  // Validasi = standar bersama (sama dengan master barang/lab): KFA 8 digit (91/92/93 obat, 8x alkes),
  // LOINC dengan digit cek Mod 10. Layanan radiologi boleh LOINC Part "LP…-n".
  barang: { table: 'barang', column: 'kfa_kode', cek: validKfa, pesan: 'Kode KFA 8 digit (91/92/93 obat, 8x alkes)', label: 'Kode KFA', where: "t.aktif = 1 AND t.deleted_at IS NULL AND t.jenis = 'OBAT'", cols: 't.id, t.kode, t.nama, t.kekuatan, t.satuan, t.kfa_kode AS kode_map' },
  // Alat kesehatan & BMHP → KFA ALKES (N2-14).
  'barang-alkes': { table: 'barang', column: 'kfa_kode', cek: validKfa, pesan: 'Kode KFA 8 digit (alkes 8x)', label: 'Kode KFA', where: "t.aktif = 1 AND t.deleted_at IS NULL AND t.jenis IN ('ALKES','BMHP')", cols: 't.id, t.kode, t.nama, t.jenis AS induk, t.satuan, t.kfa_kode AS kode_map' },
  'lab-parameter': { table: 'lab_parameter', column: 'loinc', cek: validLoinc, pesan: 'Kode LOINC tidak valid (contoh 2345-7, digit cek salah?)', label: 'Kode LOINC', where: 't.aktif = 1', cols: 't.id, t.kode, t.nama, t.satuan, t.loinc AS kode_map, (SELECT nama FROM layanan WHERE id = t.layanan_id) AS induk' },
  layanan: { table: 'layanan', column: 'loinc', cek: (v) => validLoinc(v) || /^LP\d+-\d$/.test(v), pesan: 'Kode LOINC tidak valid (contoh 2345-7 atau LP12345-6)', label: 'Kode LOINC', where: "t.aktif = 1 AND t.deleted_at IS NULL AND t.kategori IN ('LAB','RADIOLOGI')", cols: 't.id, t.kode, t.nama, t.kategori AS induk, t.loinc AS kode_map' },
};

router.get('/mapping/:jenis', lihat, async (req, res) => {
  const m = MAP_TARGET[req.params.jenis];
  if (!m) throw NotFound('Jenis mapping');
  const paging = parsePaging(req.query, { defaultSort: 't.nama', defaultDir: 'ASC' });
  const where = [m.where];
  const params = [];
  if (req.query.belum === 'true') where.push(`(t.${m.column} IS NULL OR t.${m.column} = '')`);
  if (paging.search) {
    where.push('(t.nama LIKE ? OR t.kode LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT ${m.cols} FROM ${m.table} t ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM ${m.table} t ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

router.put('/mapping/:jenis/:id', requirePermission('satusehat.mapping', 'master.kelola'), validate({ body: z.object({ kode: zx.optStr(30) }) }), async (req, res) => {
  const m = MAP_TARGET[req.params.jenis];
  if (!m) throw NotFound('Jenis mapping');
  const kode = req.body.kode ? (m.column === 'loinc' ? req.body.kode.toUpperCase() : req.body.kode) : null;
  if (kode && !m.cek(kode)) throw BadRequest(m.pesan ?? `${m.label} tidak valid`);
  const id = paramId(req);
  // Baris harus termasuk cakupan jenis mapping (mis. barang-alkes hanya ALKES/BMHP aktif).
  const r = await query(`UPDATE ${m.table} t SET t.${m.column} = ? WHERE t.id = ? AND ${m.where}`, [kode, id]);
  if (!r.affectedRows) throw NotFound('Data');
  await audit(req, { aksi: 'UPDATE', entitas: m.table, entitasId: id, data: { [m.column]: kode } });
  return ok(res, { id, kode });
});

export default { prefix: '/satusehat', router };
