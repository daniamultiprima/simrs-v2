/**
 * SATUSEHAT RUJUKAN (N1-10) — /api/v1/rujukan/satusehat  (Playbook Rujukan Pasien v6.1, SANDBOX)
 *
 *   GET  /satusehat/referensi                       tipe perawatan, kelompok layanan (Lampiran 4), transportasi (Lampiran 2)
 *   KELUAR (rujukan.kelola; data klinis tetap dari rujukan yang sudah dicatat)
 *   GET  /satusehat/:id                             status + kandidat + prasyarat
 *   POST /satusehat/:id/mulai        {tipe_perawatan, kelompok_layanan?, jenis_nakes?, transportasi?, no_ambulans?}
 *   POST /satusehat/:id/kriteria                    muat ulang respon kriteria
 *   POST /satusehat/:id/kandidat     {jawaban:{kriteria:{linkId:nilai}, area:{...}}}
 *   POST /satusehat/:id/kandidat/muat               muat ulang rekomendasi
 *   POST /satusehat/:id/kirim        {org_ids:[...]}  RJ: 1 faskes (Bundle SR+CarePlan); RI/IGD: ≥1 (Task tugas)
 *   POST /satusehat/:id/persetujuan                 cek respon faskes tujuan
 *   POST /satusehat/:id/final        {org_id}       ServiceRequest ke faskes yang menerima
 *   POST /satusehat/:id/rujuk-balik  {org_id, jenis_nakes?}
 *   POST /satusehat/:id/nomor                       muat ulang Nomor Rujukan Nasional / Rujuk Balik
 *   MASUK (satusehat_interop.rujukan_masuk)
 *   GET  /satusehat/masuk?status=&q=                kotak masuk     GET /satusehat/masuk/:mid
 *   POST /satusehat/masuk/tarik                     ambil Task tugas rujukan (owner = RS)
 *   POST /satusehat/masuk/cari       {nomor}        cari ServiceRequest dengan Nomor Rujukan Nasional
 *   POST /satusehat/masuk/:mid/keputusan {keputusan: TERIMA|TOLAK|TUNDA, alasan?, stabilisasi?, pasien_id?}
 *   POST /satusehat/masuk/:mid/daftar    {jenis: RJ|IGD, unit_id, dokter_id?, penjamin_id, no_kartu?, keluhan_utama?}
 *   POST /satusehat/masuk/:mid/tautkan   {kunjungan_id}
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { KELOMPOK_LAYANAN, TIPE_PERAWATAN, TRANSPORTASI } from '../satusehat/builders/rujukan.js';
import { parseJson } from '../satusehat-interop/bersama.js';
import * as svc from './satusehat-rujukan.service.js';

export const satusehatRouter = Router();
const lihat = requirePermission('rujukan.lihat', 'rujukan.kelola');
const kelola = requirePermission('rujukan.kelola');
const masukLihat = requirePermission('satusehat_interop.rujukan_masuk', 'rujukan.lihat', 'rujukan.kelola');
const masukKelola = requirePermission('satusehat_interop.rujukan_masuk');

const ORG = z.string().trim().regex(/^[A-Za-z0-9\-.]{1,64}$/, 'Organization ID tidak valid');
const SCTID = z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^\d{6,18}$/, 'Kode SNOMED tidak valid').nullable().optional());
const nilaiJawaban = z.union([z.boolean(), z.number(), z.string().max(2000), z.array(z.string().max(500)).max(50)]);
const jawabanSchema = z.record(z.string().max(100), nilaiJawaban).refine((o) => Object.keys(o).length <= 200, 'Terlalu banyak jawaban');

satusehatRouter.get('/referensi', requirePermission('rujukan.lihat', 'rujukan.kelola', 'master.lihat', 'satusehat_interop.rujukan_masuk'), (_req, res) =>
  ok(res, {
    tipe_perawatan: Object.entries(TIPE_PERAWATAN).map(([kode, t]) => ({ kode, label: t.label, alur: t.alur, snomed: t.sr.code })),
    kelompok_layanan: KELOMPOK_LAYANAN,
    transportasi: Object.entries(TRANSPORTASI).map(([kode, t]) => ({ kode, label: t.label, display: t.display })),
  }),
);

// Profil kompetensi RS → Kelompok Layanan SATUSEHAT (dasar saran kelompok layanan saat pencarian kandidat).
satusehatRouter.put(
  '/kompetensi/:kid',
  requirePermission('master.kelola', 'rujukan.kelola'),
  validate({ body: z.object({ kode_satusehat: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^TK0005\d{2}$/, 'Kelompok layanan tidak valid').nullable()) }) }),
  async (req, res) => {
    const id = paramId(req, 'kid');
    const kode = req.body.kode_satusehat;
    if (kode && !KELOMPOK_LAYANAN.some((k) => k.code === kode)) throw NotFound('Kelompok layanan');
    const r = await query('UPDATE kompetensi_layanan SET kode_satusehat = ? WHERE id = ?', [kode, id]);
    if (!r.affectedRows) throw NotFound('Kompetensi layanan');
    await audit(req, { aksi: 'UPDATE', entitas: 'kompetensi_layanan', entitasId: id, data: { kode_satusehat: kode } });
    return ok(res, { id, kode_satusehat: kode });
  },
);

// ---- MASUK (didefinisikan sebelum /:id) -------------------------------------------------------
const STATUS_MASUK = ['BARU', 'DITUNDA', 'DITERIMA', 'DITOLAK', 'DIDAFTARKAN'];
satusehatRouter.get('/masuk', masukLihat, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'm.created_at', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const st = String(req.query.status ?? '').toUpperCase();
  if (STATUS_MASUK.includes(st)) {
    where.push('m.status = ?');
    params.push(st);
  }
  if (paging.search) {
    where.push('(m.nama_perujuk LIKE ? OR m.nomor_rujukan LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    const l = likeParam(paging.search);
    params.push(l, l, likeParam(paging.search.toUpperCase()), l);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = 'FROM rujukan_satusehat_masuk m LEFT JOIN pasien p ON p.id = m.pasien_id LEFT JOIN kunjungan k ON k.id = m.kunjungan_id';
  const [rows, count] = await Promise.all([
    query(
      `SELECT m.id, m.sumber, m.task_id, m.service_request_id, m.nomor_rujukan, m.org_perujuk, m.nama_perujuk, m.pasien_ihs, m.pasien_id, m.tipe_perawatan,
              m.diagnosis, m.ringkasan, m.status, m.alasan, m.stabilisasi, m.respon_terkirim, m.respon_error, m.rujukan_id, m.kunjungan_id, m.encounter_ok_at,
              m.diputuskan_at, m.created_at, p.nama AS pasien_nama, p.no_rm, k.no_registrasi
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, diagnosis: parseJson(r.diagnosis), ringkasan: parseJson(r.ringkasan) })), pageMeta(paging, count.total));
});

satusehatRouter.post('/masuk/tarik', masukKelola, async (req, res) => {
  const baru = await svc.tarikMasuk(req.user.id);
  await audit(req, { aksi: 'SYNC', entitas: 'rujukan_satusehat_masuk', data: { baru } });
  return ok(res, { baru });
});

satusehatRouter.post('/masuk/cari', masukKelola, validate({ body: z.object({ nomor: z.string().trim().regex(/^[A-Za-z0-9\-./]{4,64}$/, 'Nomor rujukan tidak valid') }) }), async (req, res) => {
  const row = await svc.cariMasukNomor(req.body.nomor, req.user.id);
  await audit(req, { aksi: 'READ', entitas: 'rujukan_satusehat_masuk', entitasId: row.id, data: { nomor: req.body.nomor } });
  return ok(res, row);
});

async function masukDenganAkses(req, aksi = 'BACA') {
  const m = await queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE id = ?', [paramId(req, 'mid')]);
  if (!m) throw NotFound('Rujukan masuk');
  if (m.pasien_id) await assertAksesPasien(req.user, m.pasien_id, { req, aksi, sumber: 'Rujukan masuk SATUSEHAT' });
  return m;
}
satusehatRouter.get('/masuk/:mid', masukLihat, async (req, res) => {
  const m = await masukDenganAkses(req);
  return ok(res, { ...m, diagnosis: parseJson(m.diagnosis), ringkasan: parseJson(m.ringkasan), raw: parseJson(m.raw) });
});

satusehatRouter.post(
  '/masuk/:mid/keputusan',
  masukKelola,
  validate({
    body: z.object({
      keputusan: z.enum(['TERIMA', 'TOLAK', 'TUNDA']),
      alasan: zx.optStr(500),
      stabilisasi: zx.optStr(2000),
      pasien_id: zx.optId(),
    }),
  }),
  async (req, res) => {
    const m = await masukDenganAkses(req, 'TULIS');
    if (req.body.pasien_id) await assertAksesPasien(req.user, req.body.pasien_id, { req, aksi: 'TULIS', sumber: 'Rujukan masuk SATUSEHAT' });
    const out = await svc.putuskan(m.id, req.body, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'rujukan_satusehat_masuk', entitasId: m.id, data: { keputusan: req.body.keputusan, alasan: req.body.alasan ?? null } });
    return ok(res, out);
  },
);

satusehatRouter.post(
  '/masuk/:mid/daftar',
  masukKelola,
  requirePermission('pendaftaran.tambah'),
  validate({
    body: z.object({
      jenis: z.enum(['RJ', 'IGD']),
      unit_id: zx.id('Unit tujuan wajib dipilih'),
      dokter_id: zx.optId(),
      penjamin_id: zx.id('Penjamin wajib dipilih'),
      no_kartu: zx.optStr(30),
      keluhan_utama: zx.optStr(500),
    }).refine((b) => b.jenis !== 'RJ' || b.dokter_id, { path: ['dokter_id'], message: 'Dokter wajib dipilih untuk rawat jalan' }),
  }),
  async (req, res) => {
    const m = await masukDenganAkses(req, 'TULIS');
    const out = await svc.daftarDariMasuk(m.id, req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'kunjungan', entitasId: out.kunjungan_id, data: { no_registrasi: out.no_registrasi, dari: 'rujukan_satusehat_masuk', rujukan_masuk_id: m.id } });
    return ok(res, out);
  },
);

satusehatRouter.post('/masuk/:mid/tautkan', masukKelola, validate({ body: z.object({ kunjungan_id: zx.id('Kunjungan wajib dipilih') }) }), async (req, res) => {
  const m = await masukDenganAkses(req, 'TULIS');
  const out = await svc.tautkan(m.id, req.body.kunjungan_id);
  await audit(req, { aksi: 'UPDATE', entitas: 'rujukan_satusehat_masuk', entitasId: m.id, data: { kunjungan_id: req.body.kunjungan_id } });
  return ok(res, out);
});

// ---- KELUAR -----------------------------------------------------------------------------------
async function rujukanDenganAkses(req, aksi = 'BACA') {
  const r = await queryOne('SELECT id, pasien_id FROM rujukan WHERE id = ? AND deleted_at IS NULL', [paramId(req)]);
  if (!r) throw NotFound('Rujukan');
  await assertAksesPasien(req.user, r.pasien_id, { req, aksi, sumber: 'Rujukan SATUSEHAT' });
  return r.id;
}
const aksiKeluar = (path, schema, fn, label) =>
  satusehatRouter.post(path, kelola, ...(schema ? [validate({ body: schema })] : []), async (req, res) => {
    const id = await rujukanDenganAkses(req, 'TULIS');
    const out = await fn(id, req.body ?? {}, req.user);
    await audit(req, { aksi: 'SEND', entitas: 'rujukan_satusehat', entitasId: id, data: { langkah: label, ...(req.body?.org_ids ? { org_ids: req.body.org_ids } : {}), ...(req.body?.org_id ? { org_id: req.body.org_id } : {}) } });
    return ok(res, out);
  });

satusehatRouter.get('/:id', lihat, async (req, res) => ok(res, await svc.status(await rujukanDenganAkses(req))));

aksiKeluar(
  '/:id/mulai',
  z.object({
    tipe_perawatan: z.enum(Object.keys(TIPE_PERAWATAN)),
    kelompok_layanan: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^TK0005\d{2}$/, 'Kelompok layanan tidak valid').nullable().optional()),
    jenis_nakes: SCTID,
    transportasi: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(TRANSPORTASI)).nullable().optional()),
    no_ambulans: zx.optStr(30),
  }),
  svc.mulai,
  'pra-permintaan',
);
aksiKeluar('/:id/kriteria', null, async (id, _b, user) => (await svc.muatKriteria(id, user.id), svc.status(id)), 'muat-kriteria');
aksiKeluar('/:id/kandidat', z.object({ jawaban: z.object({ kriteria: jawabanSchema.default({}), area: jawabanSchema.default({}) }).default({ kriteria: {}, area: {} }) }), svc.cariKandidat, 'pencarian-kandidat');
aksiKeluar('/:id/kandidat/muat', null, async (id, _b, user) => (await svc.muatKandidat(id, user.id), svc.status(id)), 'muat-kandidat');
aksiKeluar('/:id/kirim', z.object({ org_ids: z.array(ORG).min(1, 'Pilih minimal satu faskes tujuan').max(5, 'Maksimal 5 kandidat sekaligus') }), svc.kirim, 'kirim');
aksiKeluar('/:id/persetujuan', null, (id, _b, user) => svc.cekPersetujuan(id, user.id), 'cek-persetujuan');
aksiKeluar('/:id/final', z.object({ org_id: ORG }), svc.finalisasi, 'finalisasi');
aksiKeluar('/:id/rujuk-balik', z.object({ org_id: ORG, jenis_nakes: SCTID, transportasi: z.string().optional() }), svc.rujukBalik, 'rujuk-balik');
aksiKeluar('/:id/nomor', null, (id, _b, user) => svc.muatNomor(id, user.id), 'muat-nomor');
