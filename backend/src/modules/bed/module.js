/**
 * MANAJEMEN BED LANJUT — /api/v1/bed   (backlog P2-03)
 *
 *   GET  /bed/okupansi                         papan okupansi per ruang (agregat, tanpa identitas pasien)
 *   GET  /bed/tempat-tidur?unit_id=&status=&permintaan_id=   pilihan bed (+ masalah kesesuaian thd permintaan)
 *   GET  /bed/permintaan?status=&q=&unit_id=   daftar tunggu / permintaan bed (AKTIF | SELESAI | BATAL | MENUNGGU | DIALOKASIKAN)
 *   POST /bed/permintaan                       buat permintaan (dari kunjungan IGD/RJ, OK, elektif)
 *   GET  /bed/permintaan/:id
 *   POST /bed/permintaan/:id/alokasi  { tempat_tidur_id, abaikan_kesesuaian? }   pesan bed (KOSONG → DIPESAN)
 *   POST /bed/permintaan/:id/lepas                                               lepas alokasi (DIPESAN → KOSONG)
 *   POST /bed/permintaan/:id/batal    { alasan }
 *   GET  /bed/kebersihan?status=AKTIF|SELESAI&unit_id=   tugas kebersihan (housekeeping)
 *   POST /bed/kebersihan              { tempat_tidur_id, jenis, catatan }   tandai bed kosong sebagai kotor
 *   POST /bed/kebersihan/:id/mulai · POST /bed/kebersihan/:id/selesai { catatan }
 *   GET  /bed/rencana-pulang?unit_id=&filter=HARI_INI|ORDER|TANPA_ESTIMASI
 *   PUT  /bed/rencana-pulang/:kid     { estimasi_pulang, catatan }
 *   POST /bed/rencana-pulang/:kid/order { waktu? } · POST /bed/rencana-pulang/:kid/batal-order
 *   POST /bed/rencana-pulang/:kid/keluar { waktu? }      waktu pasien meninggalkan ruangan
 *   GET  /bed/metrik?dari=&sampai=      turnaround kebersihan, waktu tunggu bed, discharge before noon
 *
 * Admisi dari permintaan memakai POST /rawat-inap/admit { ..., permintaan_bed_id } (bed.service#tautkanAdmisi).
 * Realtime: perubahan bed disiarkan ke room `bed:papan` (izin bed.lihat / rawat_inap.lihat) & `unit:RI`.
 * Semua perubahan tercatat di audit_log.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { queryOne } from '../../db/pool.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesKunjungan, assertAksesPasien, paramKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import * as svc from './bed.service.js';

// Tugas kebersihan mengikuti status bed (pulang/pindah → DIBERSIHKAN → tugas baru).
onEvent('bed.berubah', async () => {
  await svc.sinkronKebersihan();
});

const router = Router();
router.use(requireAuth);
router.param('kid', paramKunjungan());

const lihat = requirePermission('bed.lihat', 'rawat_inap.lihat');
const minta = requirePermission('bed.permintaan', 'rawat_inap.kelola_bed');
const bersih = requirePermission('bed.kebersihan', 'rawat_inap.kelola_bed');
const pulang = requirePermission('bed.pulang', 'rawat_inap.layani');

router.get('/okupansi', lihat, async (req, res) => ok(res, await svc.okupansi(req.user)));

// Pilihan bed (tanpa identitas pasien) untuk alokasi permintaan & tandai kotor.
router.get(
  '/tempat-tidur',
  requirePermission('bed.lihat', 'bed.permintaan', 'bed.kebersihan', 'rawat_inap.lihat'),
  validate({ query: z.object({ unit_id: zx.optId(), status: z.enum(['KOSONG', 'TERISI', 'DIBERSIHKAN', 'DIPESAN', 'RUSAK']).optional(), permintaan_id: zx.optId() }) }),
  async (req, res) => {
    const { unit_id: unitId, status, permintaan_id: permintaanId } = req.validQuery;
    return ok(res, await svc.daftarTempatTidur({ unitId, status, permintaanId }));
  },
);

// ---- Permintaan bed / daftar tunggu ------------------------------------------------
const listSchema = z.object({
  status: z.enum(['AKTIF', 'MENUNGGU', 'DIALOKASIKAN', 'SELESAI', 'BATAL']).optional(),
  q: z.string().trim().max(60).optional(),
  unit_id: zx.optId(),
});
router.get('/permintaan', lihat, validate({ query: listSchema }), async (req, res) => {
  const { status, q, unit_id: unitId } = req.validQuery;
  return ok(res, await svc.daftarPermintaan({ status, q, unitId }, req.user));
});

const permintaanSchema = z
  .object({
    kunjungan_asal_id: zx.optId(),
    pasien_id: zx.optId(),
    sumber: z.enum(Object.keys(svc.SUMBER_PERMINTAAN)).optional(),
    prioritas: z.enum(Object.keys(svc.PRIORITAS), { error: 'Prioritas wajib dipilih' }).default('SEGERA'),
    unit_tujuan_id: zx.optId(),
    kelas_id: zx.optId(),
    butuh_isolasi: zx.bool().default(false),
    jenis_isolasi: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(svc.JENIS_ISOLASI)).nullable().optional()),
    dokter_id: zx.optId(),
    indikasi: zx.str(500, 'Indikasi rawat inap / diagnosis kerja wajib diisi'),
    rencana_masuk: zx.optDate(),
    catatan: zx.optStr(500),
  })
  .refine((b) => b.kunjungan_asal_id || b.pasien_id, { path: ['pasien_id'], message: 'Pilih pasien atau kunjungan asal' })
  .refine((b) => !b.butuh_isolasi || b.jenis_isolasi, { path: ['jenis_isolasi'], message: 'Jenis isolasi wajib dipilih' })
  .refine((b) => b.prioritas !== 'ELEKTIF' || b.rencana_masuk, { path: ['rencana_masuk'], message: 'Rencana tanggal masuk wajib untuk admisi elektif' });

router.post('/permintaan', minta, validate({ body: permintaanSchema }), async (req, res) => {
  const b = req.body;
  let asal = null;
  if (b.kunjungan_asal_id) {
    asal = await queryOne('SELECT id, pasien_id, unit_id, jenis, status, dokter_id FROM kunjungan WHERE id = ?', [b.kunjungan_asal_id]);
    if (!asal) throw NotFound('Kunjungan asal');
    await assertAksesKunjungan(req.user, asal, { aksi: 'TULIS', req, sumber: 'permintaan bed' });
    if (asal.jenis === 'RI' && b.sumber !== 'PINDAH_RUANG') throw ValidationError({ kunjungan_asal_id: 'Kunjungan asal sudah rawat inap — gunakan pindah bed' });
    if (['BATAL', 'SELESAI'].includes(asal.status)) throw ValidationError({ kunjungan_asal_id: 'Kunjungan asal sudah selesai / dibatalkan' });
    if (b.pasien_id && Number(b.pasien_id) !== Number(asal.pasien_id)) throw ValidationError({ pasien_id: 'Pasien tidak sesuai kunjungan asal' });
  } else {
    await assertAksesPasien(req.user, b.pasien_id, { req, aksi: 'TULIS', sumber: 'permintaan bed' });
  }
  const id = await svc.buatPermintaan(b, req.user, asal);
  await audit(req, { aksi: 'CREATE', entitas: 'bed_permintaan', entitasId: id, data: b });
  return created(res, svc.samarkanRahasia(await svc.getPermintaan(id), req.user));
});

/** Akses pasien untuk aksi pada permintaan tertentu (pasien rahasia → aturan break-the-glass). */
async function permintaanAkses(req, aksi = 'BACA') {
  const id = paramId(req);
  const bp = await queryOne('SELECT pasien_id FROM bed_permintaan WHERE id = ?', [id]);
  if (!bp) throw NotFound('Permintaan bed');
  await assertAksesPasien(req.user, bp.pasien_id, { req, aksi, sumber: 'permintaan bed' });
  return id;
}

router.get('/permintaan/:id', lihat, async (req, res) => {
  const id = await permintaanAkses(req);
  return ok(res, await svc.getPermintaan(id));
});

router.post('/permintaan/:id/alokasi', minta, validate({ body: z.object({ tempat_tidur_id: zx.id('Bed wajib dipilih'), abaikan_kesesuaian: zx.bool().default(false) }) }), async (req, res) => {
  const id = await permintaanAkses(req, 'TULIS');
  const out = await svc.alokasiBed(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'bed_permintaan', entitasId: id, data: { alokasi: req.body.tempat_tidur_id, abaikan_kesesuaian: req.body.abaikan_kesesuaian, masalah: out.masalah } });
  return ok(res, await svc.getPermintaan(id));
});

router.post('/permintaan/:id/lepas', minta, async (req, res) => {
  const id = await permintaanAkses(req, 'TULIS');
  await svc.lepasAlokasi(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'bed_permintaan', entitasId: id, data: { lepas_alokasi: true } });
  return ok(res, await svc.getPermintaan(id));
});

router.post('/permintaan/:id/batal', minta, validate({ body: z.object({ alasan: zx.str(255, 'Alasan pembatalan wajib diisi') }) }), async (req, res) => {
  const id = await permintaanAkses(req, 'TULIS');
  await svc.batalPermintaan(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'bed_permintaan', entitasId: id, data: { batal: req.body.alasan } });
  return ok(res, await svc.getPermintaan(id));
});

// ---- Kebersihan / housekeeping -------------------------------------------------------
router.get(
  '/kebersihan',
  requirePermission('bed.lihat', 'bed.kebersihan', 'rawat_inap.lihat'),
  validate({ query: z.object({ status: z.enum(['AKTIF', 'SELESAI', 'BATAL']).optional(), unit_id: zx.optId(), tanggal: zx.optDate() }) }),
  async (req, res) => {
    const { status, unit_id: unitId, tanggal } = req.validQuery;
    return ok(res, await svc.daftarKebersihan({ status, unitId, tanggal }));
  },
);

router.post(
  '/kebersihan',
  bersih,
  validate({ body: z.object({ tempat_tidur_id: zx.id('Bed wajib dipilih'), jenis: z.enum(['RUTIN', 'TERMINAL', 'ISOLASI']).default('RUTIN'), catatan: zx.optStr(500) }) }),
  async (req, res) => {
    const b = req.body;
    await svc.tandaiKotor({ tempatTidurId: b.tempat_tidur_id, jenis: b.jenis, catatan: b.catatan }, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'bed_kebersihan', entitasId: b.tempat_tidur_id, data: b });
    return created(res, { tempat_tidur_id: b.tempat_tidur_id });
  },
);

router.post('/kebersihan/:id/mulai', bersih, async (req, res) => {
  const out = await svc.mulaiKebersihan(paramId(req), req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'bed_kebersihan', entitasId: out.id, data: { mulai: true } });
  return ok(res, out);
});

router.post('/kebersihan/:id/selesai', bersih, validate({ body: z.object({ catatan: zx.optStr(500) }) }), async (req, res) => {
  const out = await svc.selesaiKebersihan(paramId(req), req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'bed_kebersihan', entitasId: out.id, data: { selesai: true, ...req.body } });
  return ok(res, out);
});

// ---- Rencana pulang ---------------------------------------------------------------------
router.get(
  '/rencana-pulang',
  requirePermission('bed.lihat', 'bed.pulang', 'rawat_inap.lihat'),
  validate({ query: z.object({ unit_id: zx.optId(), filter: z.enum(['SEMUA', 'HARI_INI', 'ORDER', 'TANPA_ESTIMASI']).optional() }) }),
  async (req, res) => ok(res, await svc.daftarRencanaPulang({ unitId: req.validQuery.unit_id, filter: req.validQuery.filter }, req.user)),
);

/** Kunjungan RI aktif (atau masa tenggang) yang boleh ditulis pengguna ini. */
async function kunjunganRi(req) {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'TULIS');
  if (k.jenis !== 'RI') throw ValidationError({ kunjungan_id: 'Hanya untuk kunjungan rawat inap' });
  return k;
}

const tglEstimasi = z.preprocess(
  (v) => (v === '' ? null : v),
  zx.date('Format tanggal YYYY-MM-DD').refine((s) => s >= formatDate(new Date(Date.now() - 86_400_000)), 'Estimasi pulang tidak boleh sebelum kemarin').nullable(),
);
router.put('/rencana-pulang/:kid', pulang, validate({ body: z.object({ estimasi_pulang: tglEstimasi, catatan: zx.optStr(500) }) }), async (req, res) => {
  const k = await kunjunganRi(req);
  const masuk = String(k.waktu_mulai ?? k.waktu_daftar).slice(0, 10);
  if (req.body.estimasi_pulang && req.body.estimasi_pulang < masuk) throw ValidationError({ estimasi_pulang: 'Estimasi pulang sebelum tanggal masuk' });
  await svc.simpanEstimasi(k.id, { ...req.body, sumber: req.user.nakesId ? 'DPJP' : 'PERAWAT' }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'ri_rencana_pulang', entitasId: k.id, data: req.body });
  return ok(res, { kunjungan_id: k.id, ...req.body });
});

const waktuOpsional = z.object({ waktu: z.preprocess((v) => (v === '' ? undefined : v), zx.datetimeLalu().optional()) });
router.post('/rencana-pulang/:kid/order', pulang, validate({ body: waktuOpsional }), async (req, res) => {
  const k = await kunjunganRi(req);
  const waktu = req.body.waktu ?? formatDateTime();
  await svc.orderPulang(k.id, { waktu }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'ri_rencana_pulang', entitasId: k.id, data: { order_pulang_at: waktu } });
  return ok(res, { kunjungan_id: k.id, order_pulang_at: waktu });
});

router.post('/rencana-pulang/:kid/batal-order', pulang, async (req, res) => {
  const k = await kunjunganRi(req);
  await svc.orderPulang(k.id, { batal: true }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'ri_rencana_pulang', entitasId: k.id, data: { order_pulang_at: null } });
  return ok(res, { kunjungan_id: k.id, order_pulang_at: null });
});

router.post('/rencana-pulang/:kid/keluar', pulang, validate({ body: waktuOpsional }), async (req, res) => {
  const k = await kunjunganRi(req);
  const waktu = req.body.waktu ?? formatDateTime();
  await svc.keluarRuang(k.id, waktu, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'ri_rencana_pulang', entitasId: k.id, data: { keluar_ruang_at: waktu } });
  return ok(res, { kunjungan_id: k.id, keluar_ruang_at: waktu });
});

// ---- Metrik --------------------------------------------------------------------------------
router.get('/metrik', lihat, validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }) }), async (req, res) => ok(res, await svc.metrik(req.validQuery.dari, req.validQuery.sampai)));

export default { prefix: '/bed', router };
