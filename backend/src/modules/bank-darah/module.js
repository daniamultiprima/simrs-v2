/**
 * BANK DARAH RUMAH SAKIT (BDRS) — /api/v1/bank-darah
 * Dasar: Permenkes 91/2015 tentang Standar Pelayanan Transfusi Darah.
 *
 *   Komponen : /bank-darah/komponen                       (CRUD master, darah.kelola)
 *   Stok     : GET  /bank-darah/kantong?status=&komponen_id=&golongan=&rhesus=&q=&page=
 *              POST /bank-darah/kantong/terima                 penerimaan dari UTD (banyak kantong)
 *              POST /bank-darah/kantong/:id/keluarkan          MUSNAHKAN / KEMBALIKAN ke UTD
 *              POST /bank-darah/kantong/:id/lepas              lepas cadangan → TERSEDIA
 *   Permintaan:
 *              GET  /bank-darah/permintaan?status=&q=&dari=&sampai=
 *              GET  /bank-darah/kunjungan/:kid/permintaan      (untuk panel RME)
 *              GET  /bank-darah/kunjungan-aktif?pasien_id=     kunjungan aktif pasien (form permintaan)
 *              POST /bank-darah/permintaan                     ruangan/dokter (darah.minta)
 *              GET  /bank-darah/permintaan/:id                 detail + crossmatch + transfusi + observasi
 *              POST /bank-darah/permintaan/:id/golongan        hasil periksa golongan pasien (darah.proses)
 *              GET  /bank-darah/permintaan/:id/saran           saran kantong FEFO yang cocok
 *              POST /bank-darah/permintaan/:id/crossmatch      uji silang serasi (+ biaya)
 *              POST /bank-darah/permintaan/:id/serah           serahkan kantong ke ruangan (+ BPPD)
 *              POST /bank-darah/permintaan/:id/batal
 *   Transfusi (ruangan, darah.minta):
 *              POST /bank-darah/transfusi/:id/observasi        TTV fase PRA / 15_MENIT / SELAMA / PASCA
 *              POST /bank-darah/transfusi/:id/mulai | selesai | reaksi
 *              POST /bank-darah/transfusi/:id/kembali          kantong kembali ke BDRS (darah.proses)
 *   Samping pasien (N3-14): /bank-darah/samping-pasien/... — pindai gelang + kantong, double-check, lihat bedside.js
 *   Laporan  : GET /bank-darah/laporan/stok, GET /bank-darah/laporan/pemakaian?dari=&sampai=
 *
 * Event: 'darah.reaksi' { transfusiId, permintaanId, kunjunganId } setelah reaksi transfusi dicatat.
 */
import { Router } from 'express';
import { z } from 'zod';
import { queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { maskPribadi } from '../../core/mask.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { getKunjungan, assertAksesKunjungan, assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import * as svc from './darah.service.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { bedsideRouter } from './bedside.js';
import { normalNoKantong } from './bedside.rules.js';

const router = Router();

// ---- Master komponen darah ----------------------------------------------------
router.use(
  '/komponen',
  createCrudRouter({
    table: 'darah_komponen',
    label: 'Komponen darah',
    softDelete: false,
    permission: 'darah.kelola',
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(100),
      jenis: z.enum(['WHOLE_BLOOD', 'SEL_DARAH_MERAH', 'PLASMA', 'TROMBOSIT', 'KRIOPRESIPITAT']),
      perlu_crossmatch: zx.bool().default(true),
      suhu_simpan: zx.optStr(40),
      masa_simpan_hari: zx.optNum(z.number().int().min(0).max(3650)),
      layanan_id: zx.optId(),
      aktif: zx.bool().default(true),
    }),
    columns: 't.*, l.nama AS layanan_nama',
    from: 'darah_komponen t LEFT JOIN layanan l ON l.id = t.layanan_id',
    optionLabel: "CONCAT(t.kode, ' — ', t.nama)",
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.kode ASC',
    filters: { aktif: 't.aktif', jenis: 't.jenis' },
  }),
);

router.use(requireAuth);
// Verifikasi transfusi di samping pasien (closed-loop, N3-14) — bedside.js.
router.use('/samping-pasien', bedsideRouter);
const lihat = requirePermission('darah.lihat', 'darah.minta', 'darah.proses', 'darah.kelola');
const minta = requirePermission('darah.minta');
const proses = requirePermission('darah.proses');
const kelola = requirePermission('darah.kelola');
const prosesAtauKelola = requirePermission('darah.proses', 'darah.kelola');

/** Petugas BDRS melihat seluruh permintaan (worklist); ruangan terbatas unit hanya permintaan unitnya. */
const petugasBdrs = (user) => hasPermission(user.izin, 'darah.proses') || hasPermission(user.izin, 'darah.kelola');
const scopeUnit = (req) => (!petugasBdrs(req.user) && isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null);

/** KEAMANAN: cek akses ke pasien permintaan (pasien rahasia/BTG, pembatasan unit, log akses RM). */
async function aksesPermintaan(req, id, aksi = 'BACA') {
  const p = await queryOne('SELECT dp.kunjungan_id, k.pasien_id FROM darah_permintaan dp JOIN kunjungan k ON k.id = dp.kunjungan_id WHERE dp.id = ?', [id]);
  if (!p) throw NotFound('Permintaan darah');
  if (petugasBdrs(req.user)) await assertAksesPasien(req.user, p.pasien_id, { req, aksi, sumber: 'Bank darah' });
  else await assertAksesKunjungan(req.user, await getKunjungan(p.kunjungan_id), { aksi, req, sumber: 'Bank darah' });
}
async function aksesTransfusi(req, tid, aksi = 'TULIS') {
  const t = await queryOne('SELECT permintaan_id FROM darah_transfusi WHERE id = ?', [tid]);
  if (!t) throw NotFound('Transfusi');
  await aksesPermintaan(req, t.permintaan_id, aksi);
  return t.permintaan_id;
}

const GOL = z.enum(['A', 'B', 'AB', 'O']);
const RH = z.enum(['+', '-']);
// Pesan Indonesia (dulu bawaan zod: "Terlalu kecil: diharapkan number menjadi >=0").
const num = (min, max) => zx.optNum(z.number().min(min, `Minimal ${min}`).max(max, `Maksimal ${max}`));
const alasan = (msg = 'Alasan wajib diisi') => zx.str(255, msg).refine((s) => s.length >= 3, 'Alasan minimal 3 karakter');

// ---- Stok kantong ----------------------------------------------------------------
router.get(
  '/kantong',
  lihat,
  validate({
    query: z.object({
      status: z.string().regex(/^[A-Z_,]*$/).optional(),
      komponen_id: zx.optId(),
      golongan: GOL.optional(),
      rhesus: RH.optional(),
      q: z.string().trim().max(60).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const { rows, total } = await svc.listKantong(q);
    return ok(res, rows, { page: q.page, limit: q.limit, total, totalPages: Math.max(1, Math.ceil(total / q.limit)) });
  },
);

const kantongSchema = z.object({
  // Hasil pindai ISBT 128 ("=" + DIN + flag, kadang berspasi) dinormalkan seperti pemeriksaan bedside (normalNoKantong).
  no_kantong: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? normalNoKantong(v) : v),
    zx.str(40, 'No. kantong wajib diisi').refine((s) => /^[A-Za-z0-9./-]+$/.test(s), 'No. kantong hanya huruf, angka, titik, garis miring, strip (label ISBT 128 "=…" diterima)'),
  ),
  komponen_id: zx.id('Komponen wajib dipilih'),
  golongan: GOL,
  rhesus: RH,
  volume_ml: num(10, 1000),
  tgl_aftap: zx.optDate(),
  tgl_kedaluwarsa: zx.date('Tanggal kedaluwarsa wajib diisi'),
  lolos_imltd: zx.bool(),
  catatan: zx.optStr(255),
});
router.post(
  '/kantong/terima',
  kelola,
  validate({ body: z.object({ sumber: zx.str(120, 'UTD asal wajib diisi'), no_dokumen: zx.optStr(60), kantong: z.array(kantongSchema).min(1, 'Minimal satu kantong').max(100) }) }),
  async (req, res) => {
    const ids = await svc.terimaKantong(req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'darah_kantong', data: { sumber: req.body.sumber, no_dokumen: req.body.no_dokumen, jumlah: ids.length, no_kantong: req.body.kantong.map((k) => k.no_kantong) } });
    return created(res, { ids, jumlah: ids.length });
  },
);

router.post(
  '/kantong/:id/keluarkan',
  kelola,
  validate({ body: z.object({ aksi: z.enum(['MUSNAHKAN', 'KEMBALIKAN']), alasan: alasan(), no_berita_acara: zx.optStr(60) }) }),
  async (req, res) => {
    const id = paramId(req);
    const status = await svc.keluarkanKantong(id, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'darah_kantong', entitasId: id, data: { status, ...req.body } });
    return ok(res, { id, status });
  },
);

router.post('/kantong/:id/lepas', prosesAtauKelola, async (req, res) => {
  const id = paramId(req);
  const permintaanId = await svc.lepasKantong(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_kantong', entitasId: id, data: { status: 'TERSEDIA', lepas_dari: permintaanId } });
  return ok(res, { id, permintaan_id: permintaanId });
});

// ---- Permintaan --------------------------------------------------------------------
router.get(
  '/permintaan',
  lihat,
  validate({ query: z.object({ status: z.string().regex(/^[A-Z_,]*$/).optional(), q: z.string().trim().max(60).optional(), dari: zx.optDate(), sampai: zx.optDate() }) }),
  async (req, res) => {
    const rows = await svc.listPermintaan({ ...req.validQuery, unitIdsScope: scopeUnit(req) });
    return ok(res, maskPribadi(rows, req.user));
  },
);

router.get('/kunjungan/:kid/permintaan', lihat, async (req, res) => {
  const kid = paramId(req, 'kid');
  await assertAksesKunjungan(req.user, await getKunjungan(kid), { req, sumber: 'Bank darah' });
  return ok(res, maskPribadi(await svc.listPermintaan({ kunjunganId: kid }), req.user));
});

router.get('/kunjungan-aktif', minta, validate({ query: z.object({ pasien_id: zx.id('Pasien wajib dipilih') }) }), async (req, res) => {
  await assertAksesPasien(req.user, req.validQuery.pasien_id, { req, sumber: 'Permintaan darah' });
  return ok(res, await svc.kunjunganAktif(req.validQuery.pasien_id));
});

const permintaanSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  komponen_id: zx.id('Komponen darah wajib dipilih'),
  jumlah_kantong: zx.num(z.number().int().min(1, 'Minimal 1 kantong').max(20, 'Maksimal 20 kantong per permintaan')),
  urgensi: z.enum(['CITO', 'BIASA', 'CADANGAN_OPERASI']).default('BIASA'),
  // Waktu darah diperlukan tidak boleh sudah lewat (toleransi 1 jam untuk isian yang diketik lebih dulu) — QA3.
  diperlukan_at: z.preprocess(
    (v) => (v === '' ? undefined : v),
    zx.datetime().refine((s) => new Date(s.replace(' ', 'T')).getTime() >= Date.now() - 3_600_000, 'Waktu diperlukan sudah lewat').optional(),
  ),
  indikasi: zx.str(500, 'Indikasi transfusi wajib diisi'),
  diagnosa: zx.optStr(255),
  hb: num(0, 30),
  trombosit: num(0, 2000),
  riwayat_transfusi: zx.bool().default(false),
  riwayat_reaksi: zx.bool().default(false),
  riwayat_hamil: zx.bool().default(false),
  dokter_id: zx.optId(),
  catatan: zx.optStr(500),
});
router.post('/permintaan', minta, validate({ body: permintaanSchema }), async (req, res) => {
  await assertAksesKunjungan(req.user, await getKunjungan(req.body.kunjungan_id), { aksi: 'TULIS', req, sumber: 'Permintaan darah' });
  const r = await svc.buatPermintaan(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'darah_permintaan', entitasId: r.id, data: req.body });
  return created(res, await svc.getPermintaan(r.id));
});

router.get('/permintaan/:id', lihat, async (req, res) => {
  const id = paramId(req);
  await aksesPermintaan(req, id);
  return ok(res, maskPribadi(await svc.getPermintaan(id), req.user));
});

router.post('/permintaan/:id/golongan', proses, validate({ body: z.object({ golongan: GOL, rhesus: RH }) }), async (req, res) => {
  const id = paramId(req);
  await aksesPermintaan(req, id, 'TULIS');
  await svc.periksaGolongan(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_permintaan', entitasId: id, data: { golongan_pasien: req.body.golongan, rhesus_pasien: req.body.rhesus } });
  return ok(res, await svc.getPermintaan(id));
});

router.get('/permintaan/:id/saran', proses, async (req, res) => {
  const id = paramId(req);
  await aksesPermintaan(req, id);
  return ok(res, await svc.saranKantong(id));
});

const HASIL = z.enum(['NEGATIF', 'POSITIF']);
router.post(
  '/permintaan/:id/crossmatch',
  proses,
  validate({ body: z.object({ kantong_id: zx.id('Kantong wajib dipilih'), metode: z.enum(['GEL', 'TABUNG']).default('GEL'), mayor: HASIL, minor: HASIL, autokontrol: HASIL, catatan: zx.optStr(255), layanan_id: zx.optId() }) }),
  async (req, res) => {
    const id = paramId(req);
    await aksesPermintaan(req, id, 'TULIS');
    const r = await svc.crossmatch(id, req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'darah_crossmatch', entitasId: r.id, data: { permintaan_id: id, ...req.body, hasil: r.hasil } });
    return created(res, { ...(await svc.getPermintaan(id)), hasil_crossmatch: r.hasil });
  },
);

router.post(
  '/permintaan/:id/serah',
  proses,
  validate({ body: z.object({ kantong_id: zx.id('Kantong wajib dipilih'), penerima: zx.str(120, 'Nama petugas ruangan penerima wajib diisi'), persetujuan_dpjp: zx.bool().default(false) }) }),
  async (req, res) => {
    const id = paramId(req);
    await aksesPermintaan(req, id, 'TULIS');
    const r = await svc.serahKantong(id, req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'darah_transfusi', entitasId: r.id, data: { permintaan_id: id, ...req.body } });
    return created(res, { ...(await svc.getPermintaan(id)), peringatan: r.peringatan });
  },
);

router.post('/permintaan/:id/batal', requirePermission('darah.minta', 'darah.proses'), validate({ body: z.object({ alasan: alasan() }) }), async (req, res) => {
  const id = paramId(req);
  await aksesPermintaan(req, id, 'TULIS');
  await svc.batalPermintaan(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_permintaan', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await svc.getPermintaan(id));
});

// ---- Transfusi di ruangan ------------------------------------------------------------
const obsSchema = z
  .object({
    fase: z.enum(['PRA', '15_MENIT', 'SELAMA', 'PASCA']),
    waktu: z.preprocess((v) => (v === '' ? undefined : v), zx.datetimeLalu().optional()),
    sistolik: num(40, 300),
    diastolik: num(20, 200),
    nadi: num(20, 250),
    respirasi: num(4, 80),
    suhu: num(30, 45),
    catatan: zx.optStr(255),
  })
  .refine((o) => o.sistolik != null || o.nadi != null || o.suhu != null, { message: 'Isi minimal tekanan darah, nadi, atau suhu', path: ['sistolik'] })
  .refine((o) => !(o.sistolik && o.diastolik && o.diastolik >= o.sistolik), { message: 'Diastolik harus lebih kecil dari sistolik', path: ['diastolik'] });

router.post('/transfusi/:id/observasi', minta, validate({ body: obsSchema }), async (req, res) => {
  const tid = paramId(req);
  await aksesTransfusi(req, tid);
  const r = await svc.tambahObservasi(tid, req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'darah_transfusi_obs', entitasId: r.id, data: { transfusi_id: tid, ...req.body } });
  return created(res, await svc.getPermintaan(r.permintaan_id));
});

router.post('/transfusi/:id/mulai', minta, async (req, res) => {
  const tid = paramId(req);
  await aksesTransfusi(req, tid);
  const pid = await svc.mulaiTransfusi(tid, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_transfusi', entitasId: tid, data: { status: 'BERLANGSUNG' } });
  return ok(res, await svc.getPermintaan(pid));
});

router.post('/transfusi/:id/selesai', minta, validate({ body: z.object({ volume_masuk_ml: num(0, 1000) }) }), async (req, res) => {
  const tid = paramId(req);
  await aksesTransfusi(req, tid);
  const pid = await svc.selesaiTransfusi(tid, req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_transfusi', entitasId: tid, data: { status: 'SELESAI', ...req.body } });
  return ok(res, await svc.getPermintaan(pid));
});

router.post(
  '/transfusi/:id/reaksi',
  minta,
  validate({ body: z.object({ jenis: zx.str(120, 'Jenis reaksi wajib diisi'), gejala: zx.str(500, 'Gejala wajib diisi'), tindakan: zx.optStr(500), hentikan: zx.bool().default(true), volume_masuk_ml: num(0, 1000) }) }),
  async (req, res) => {
    const tid = paramId(req);
    await aksesTransfusi(req, tid);
    const pid = await svc.catatReaksi(tid, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'darah_transfusi', entitasId: tid, data: { reaksi: true, ...req.body } });
    return ok(res, await svc.getPermintaan(pid));
  },
);

router.post('/transfusi/:id/kembali', proses, validate({ body: z.object({ alasan: alasan(), layak: zx.bool() }) }), async (req, res) => {
  const tid = paramId(req);
  await aksesTransfusi(req, tid);
  const r = await svc.kembalikanKantong(tid, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'darah_transfusi', entitasId: tid, data: { status: 'DIKEMBALIKAN', ...req.body, kantong_status: r.kantong_status } });
  return ok(res, await svc.getPermintaan(r.permintaan_id));
});

// ---- Laporan --------------------------------------------------------------------------
router.get('/laporan/stok', lihat, async (_req, res) => ok(res, await svc.laporanStok()));
router.get('/laporan/pemakaian', prosesAtauKelola, validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }) }), async (req, res) => {
  const { dari, sampai } = req.validQuery;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  return ok(res, maskPribadi(await svc.laporanPemakaian(dari, sampai), req.user));
});

// Tandai kantong kedaluwarsa secara berkala (jaring pengaman; juga dijalankan saat stok dibuka).
// Ber-kunci lintas instans (core/pekerja.js, N2-32).
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('bank-darah-kedaluwarsa', 60 * 60 * 1000, () => svc.tandaiKedaluwarsa());

export default { prefix: '/bank-darah', router };
