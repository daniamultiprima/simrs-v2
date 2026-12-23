/**
 * HEMODIALISA — /api/v1/hemodialisa
 *
 *   Mesin   : /hemodialisa/mesin            (CRUD, hd.kelola)
 *   Jadwal  : GET/POST /hemodialisa/jadwal, PATCH/DELETE /hemodialisa/jadwal/:id
 *   Sesi    : GET  /hemodialisa/sesi?tanggal=&shift=&status=&q=
 *             POST /hemodialisa/sesi                       buat sesi (+ kunjungan)
 *             POST /hemodialisa/sesi/generate { tanggal }  dari jadwal rutin (idempoten)
 *             GET  /hemodialisa/sesi/:id                   detail + observasi
 *             PATCH /hemodialisa/sesi/:id                  pre-HD & resep dialisis
 *             POST /hemodialisa/sesi/:id/mulai | selesai | batal
 *             POST /hemodialisa/sesi/:id/observasi         observasi intradialisis
 *             DELETE /hemodialisa/observasi/:id
 *   Lainnya : GET /hemodialisa/pasien/:id/riwayat, GET /hemodialisa/rekap?dari=&sampai=
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { getKunjungan, assertAksesKunjungan, assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { maskPribadi } from '../../core/mask.js';
import { formatDate } from '../../utils/date.js';
import * as hd from './hd.service.js';

const router = Router();

// ---- Master mesin (pabrik CRUD) ------------------------------------------------
router.use(
  '/mesin',
  createCrudRouter({
    table: 'hd_mesin',
    label: 'Mesin HD',
    softDelete: false,
    permission: 'hd.kelola',
    schema: z.object({
      unit_id: zx.id('Unit HD wajib dipilih'),
      kode: zx.str(20),
      nama: zx.str(80),
      merk: zx.optStr(80),
      no_seri: zx.optStr(60),
      status: z.enum(['SIAP', 'DIPAKAI', 'PERAWATAN', 'RUSAK']).default('SIAP'),
      khusus: zx.optStr(40),
      aktif: zx.bool().default(true),
    }),
    columns: 't.*, u.nama AS unit_nama',
    from: 'hd_mesin t JOIN unit u ON u.id = t.unit_id',
    optionLabel: "CONCAT(t.kode, ' — ', t.nama)",
    searchable: ['t.kode', 't.nama', 't.merk'],
    defaultSort: 't.kode ASC',
    filters: { status: 't.status', aktif: 't.aktif', unit_id: 't.unit_id' },
  }),
);

router.use(requireAuth);
const lihat = requirePermission('hd.lihat', 'hd.layani', 'hd.kelola');
const layani = requirePermission('hd.layani');

/** KEAMANAN: pengguna terbatas unit hanya melihat data unit HD-nya. */
const scopeUnit = (req) => (isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null);

/** Jadwal memuat data pasien → cek akses pasien (rahasia/BTG) & unit mesin. */
async function aksesJadwal(req, id) {
  const j = await queryOne('SELECT j.pasien_id, m.unit_id FROM hd_jadwal j JOIN hd_mesin m ON m.id = j.mesin_id WHERE j.id = ? AND j.aktif = 1', [id]);
  if (!j) throw NotFound('Jadwal HD');
  const scope = scopeUnit(req);
  if (scope && !scope.includes(Number(j.unit_id))) throw Forbidden('Jadwal di luar unit kerja Anda');
  await assertAksesPasien(req.user, j.pasien_id, { req, sumber: 'Jadwal hemodialisa' });
}

const SHIFT = z.enum(['PAGI', 'SIANG', 'SORE', 'MALAM']);
const num = (min, max) => zx.optNum(z.number().min(min).max(max));
const td = z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{2,3}\/\d{2,3}$/, 'Format tekanan darah mis. 140/90').nullable().optional());

// ---- Jadwal rutin --------------------------------------------------------------
const jadwalSchema = z.object({ pasien_id: zx.id('Pasien wajib dipilih'), mesin_id: zx.id('Mesin wajib dipilih'), hari: zx.num(z.number().int().min(1).max(7)), shift: SHIFT, catatan: zx.optStr(255) });

router.get('/jadwal', lihat, async (req, res) => ok(res, maskPribadi(await hd.listJadwal(scopeUnit(req)), req.user)));
router.post('/jadwal', requirePermission('hd.kelola', 'hd.layani'), validate({ body: jadwalSchema }), async (req, res) => {
  await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Jadwal hemodialisa' });
  const id = await hd.simpanJadwal(req.body);
  await audit(req, { aksi: 'CREATE', entitas: 'hd_jadwal', entitasId: id, data: req.body });
  return created(res, { id });
});
router.patch('/jadwal/:id', requirePermission('hd.kelola', 'hd.layani'), validate({ body: jadwalSchema }), async (req, res) => {
  await aksesJadwal(req, paramId(req));
  await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Jadwal hemodialisa' });
  const id = await hd.simpanJadwal(req.body, paramId(req));
  await audit(req, { aksi: 'UPDATE', entitas: 'hd_jadwal', entitasId: id, data: req.body });
  return ok(res, { id });
});
router.delete('/jadwal/:id', requirePermission('hd.kelola', 'hd.layani'), async (req, res) => {
  const id = paramId(req);
  await aksesJadwal(req, id);
  const r = await query('UPDATE hd_jadwal SET aktif = 0 WHERE id = ? AND aktif = 1', [id]);
  if (!r.affectedRows) throw NotFound('Jadwal HD');
  await audit(req, { aksi: 'DELETE', entitas: 'hd_jadwal', entitasId: id });
  return ok(res, { id });
});

// ---- Sesi -------------------------------------------------------------------------
const listSchema = z.object({ tanggal: zx.optDate(), shift: SHIFT.optional(), status: z.string().regex(/^[A-Z_,]*$/).optional(), q: z.string().trim().max(60).optional() });

router.get('/sesi', lihat, validate({ query: listSchema }), async (req, res) => {
  const q = req.validQuery;
  const rows = await hd.listSesi({ ...q, tanggal: q.tanggal ?? formatDate(), unitIdsScope: scopeUnit(req) });
  return ok(res, maskPribadi(rows, req.user));
});

router.post(
  '/sesi',
  layani,
  validate({ body: z.object({ pasien_id: zx.id('Pasien wajib dipilih'), tanggal: zx.date(), shift: SHIFT, mesin_id: zx.optId(), penjamin_id: zx.optId(), dokter_id: zx.optId() }) }),
  async (req, res) => {
    await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Sesi hemodialisa' });
    const r = await hd.buatSesi(req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'hd_sesi', entitasId: r.id, data: req.body });
    return created(res, await hd.getSesi(r.id));
  },
);

router.post('/sesi/generate', layani, validate({ body: z.object({ tanggal: zx.date() }) }), async (req, res) => {
  const hasil = await hd.generateDariJadwal(req.body.tanggal, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'hd_sesi', data: { generate: req.body.tanggal, ...hasil } });
  return ok(res, hasil);
});

/** Cek akses kunjungan pemilik sesi (pembatasan unit, pasien rahasia, log akses). */
async function aksesSesi(req, id, aksi) {
  const s = await queryOne('SELECT kunjungan_id FROM hd_sesi WHERE id = ?', [id]);
  if (!s) throw NotFound('Sesi hemodialisa');
  await assertAksesKunjungan(req.user, await getKunjungan(s.kunjungan_id), { aksi, req });
}

router.get('/sesi/:id', lihat, async (req, res) => {
  await aksesSesi(req, paramId(req), 'BACA');
  return ok(res, await hd.getSesi(paramId(req)));
});

const ubahSchema = z.object({
  mesin_id: zx.optId(),
  akses_vaskular: z.enum(['AV_SHUNT', 'CDL', 'FEMORAL', 'GRAFT', 'LAINNYA']).nullable().optional(),
  bb_kering: num(1, 400),
  bb_pre: num(1, 400),
  td_pre: td,
  keluhan_pre: zx.optStr(500),
  uf_goal: num(0, 10000),
  qb: num(0, 600),
  qd: num(0, 1000),
  durasi_menit: num(0, 720),
  dialisat: zx.optStr(80),
  dialiser: zx.optStr(80),
  dialiser_reuse: num(0, 50),
  heparin_awal: num(0, 50000),
  heparin_lanjut: num(0, 10000),
  catatan: zx.optStr(5000),
  petugas_id: zx.optId(),
  layanan_id: zx.optId(),
});

router.patch('/sesi/:id', layani, validate({ body: partialUpdate(ubahSchema) }), async (req, res) => {
  const id = paramId(req);
  await aksesSesi(req, id, 'TULIS');
  await hd.ubahSesi(id, req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'hd_sesi', entitasId: id, data: req.body });
  return ok(res, await hd.getSesi(id));
});

router.post('/sesi/:id/mulai', layani, async (req, res) => {
  const id = paramId(req);
  await aksesSesi(req, id, 'TULIS');
  await hd.mulaiSesi(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'hd_sesi', entitasId: id, data: { status: 'BERLANGSUNG' } });
  return ok(res, await hd.getSesi(id));
});

const obsSchema = z.object({
  waktu: z.preprocess((v) => (v === '' ? undefined : v), zx.datetime().optional()),
  sistolik: num(40, 300),
  diastolik: num(20, 200),
  nadi: num(20, 250),
  respirasi: num(4, 80),
  suhu: num(30, 45),
  qb: num(0, 600),
  uf_rate: num(0, 5000),
  tmp: num(-500, 1000),
  vp: num(-500, 1000),
  catatan: zx.optStr(255),
});
router.post('/sesi/:id/observasi', layani, validate({ body: obsSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesSesi(req, id, 'TULIS');
  if (req.body.sistolik && req.body.diastolik && req.body.diastolik >= req.body.sistolik) throw BadRequest('Diastolik harus lebih kecil dari sistolik');
  const obsId = await hd.tambahObservasi(id, req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'hd_observasi', entitasId: obsId, data: req.body });
  return created(res, await hd.getSesi(id));
});

router.delete('/observasi/:id', layani, async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT sesi_id FROM hd_observasi WHERE id = ?', [id]);
  if (!row) throw NotFound('Observasi');
  await aksesSesi(req, row.sesi_id, 'TULIS');
  await hd.hapusObservasi(id);
  await audit(req, { aksi: 'DELETE', entitas: 'hd_observasi', entitasId: id });
  return ok(res, { id });
});

const selesaiSchema = z.object({ bb_post: num(1, 400), td_post: td, uf_tercapai: num(0, 10000), komplikasi: zx.optStr(500), catatan: zx.optStr(5000), layanan_id: zx.optId() });
router.post('/sesi/:id/selesai', layani, validate({ body: selesaiSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesSesi(req, id, 'TULIS');
  if (req.body.bb_post == null || !req.body.td_post) throw BadRequest('BB & tekanan darah post-HD wajib diisi');
  const r = await hd.selesaiSesi(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'hd_sesi', entitasId: id, data: { status: 'SELESAI', ...r } });
  return ok(res, await hd.getSesi(id));
});

router.post('/sesi/:id/batal', layani, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  await aksesSesi(req, id, 'TULIS');
  await hd.batalSesi(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'hd_sesi', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await hd.getSesi(id));
});

router.get('/pasien/:id/riwayat', lihat, async (req, res) => {
  await assertAksesPasien(req.user, paramId(req), { req, sumber: 'Riwayat hemodialisa' });
  return ok(res, await hd.riwayatPasien(paramId(req)));
});

router.get('/rekap', lihat, validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }) }), async (req, res) => {
  const { dari, sampai } = req.validQuery;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  return ok(res, await hd.rekap(dari, sampai));
});

export default { prefix: '/hemodialisa', router };
