/**
 * ENDPOINT WAKTU TUNGGU & KEKOSONGAN OBAT  →  /api/v1/farmasi/...
 *
 *   GET  /waktu-tunggu?dari=&sampai=&jenis=RAWAT_JALAN|IGD|BEBAS|...|SEMUA&depo_id=&group=depo|tanggal|bulan
 *                                         capaian % per jenis (racikan ≤60', non-racikan ≤30') — N2-25
 *   GET  /stok-kritis?depo_id=&hari=3     obat FORNAS/formularium yang kosong/kritis di depo — N2-26
 *   GET  /kekosongan?dari=&sampai=&depo_id=&alasan=&tindak_lanjut=&status=&hanya_kekosongan=1&hak=1&q=&page=
 *   GET  /kekosongan/rekap?dari=&sampai=&depo_id=
 *   GET  /kekosongan/:id
 *   POST /kekosongan/:id/bukti            { beli_apotek, beli_no_nota, beli_tanggal, beli_qty, beli_nominal, lampiran_id? }
 *   POST /kekosongan/:id/verifikasi       { setuju, nominal_disetujui?, catatan? }   (petugas lain, obat_kosong.verifikasi)
 *   POST /kekosongan/:id/bayar            { metode, referensi?, penerima }           (kasir, obat_kosong.bayar)
 *   POST /kekosongan/:id/resep-pengganti  { resep_id|null }                          (tindak lanjut DIGANTI)
 *
 * Pencatatan kekosongan terjadi saat penyiapan resep (POST /farmasi/resep/:id/siapkan, field `kekosongan`).
 * KEAMANAN: petugas farmasi dibatasi depo penugasan (akses-depo.js); kasir yang hanya berizin
 * obat_kosong.bayar hanya melihat baris ber-hak penggantian. Lampiran nota: entitas `resep_kekosongan`.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { queryOne } from '../../db/pool.js';
import { parseRange } from '../billing/billing.service.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { assertDepo, depoScope } from './akses-depo.js';
import * as svc from './kekosongan.service.js';
import { capaianWaktuTunggu } from './waktu-tunggu.service.js';

export const kekosonganRouter = Router();

const LIHAT_KOSONG = ['obat_kosong.lihat', 'obat_kosong.verifikasi', 'obat_kosong.bayar', 'farmasi.serah', 'farmasi.telaah'];
const LIHAT_WT = ['farmasi.lihat', 'farmasi.telaah', 'farmasi.serah', 'laporan.operasional'];

registerLampiranEntitas('resep_kekosongan', {
  lihat: LIHAT_KOSONG,
  tulis: ['farmasi.serah', 'obat_kosong.verifikasi'],
  tipe: ['image', 'pdf'],
});

/** Baris yang boleh dilihat: kasir murni (hanya obat_kosong.bayar) dibatasi ke baris ber-hak penggantian. */
const hanyaKasir = (user) =>
  hasPermission(user.izin, 'obat_kosong.bayar') && !['obat_kosong.lihat', 'obat_kosong.verifikasi', 'farmasi.serah', 'farmasi.telaah'].some((c) => hasPermission(user.izin, c));

async function assertBolehLihat(user, row) {
  await assertDepo(user, row.depo_id);
  if (hanyaKasir(user) && !row.hak_penggantian) throw NotFound('Catatan kekosongan');
}

// ---- Waktu tunggu (N2-25) --------------------------------------------------------
const wtQuery = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  jenis: z.string().regex(/^[A-Z_,]{3,80}$/).optional(),
  depo_id: z.coerce.number().int().positive().optional(),
  group: z.enum(['depo', 'tanggal', 'bulan']).optional(),
});
kekosonganRouter.get('/waktu-tunggu', requirePermission(...LIHAT_WT), validate({ query: wtQuery }), async (req, res) => {
  const q = req.validQuery;
  const scope = await depoScope(req.user);
  if (scope && q.depo_id) await assertDepo(req.user, q.depo_id);
  return ok(res, await capaianWaktuTunggu({ ...q, depoIds: scope }));
});

// ---- Stok kritis FORNAS/formularium ------------------------------------------------
kekosonganRouter.get(
  '/stok-kritis',
  requirePermission('farmasi.lihat', 'farmasi.stok', 'farmasi.telaah', 'farmasi.serah', 'obat_kosong.lihat'),
  validate({ query: z.object({ depo_id: z.coerce.number({ error: 'Depo wajib dipilih' }).int().positive('Depo wajib dipilih'), hari: z.coerce.number().int().min(1).max(30).optional() }) }),
  async (req, res) => {
    await assertDepo(req.user, req.validQuery.depo_id);
    return ok(res, await svc.stokKritis(req.validQuery.depo_id, { hari: req.validQuery.hari ?? 3 }));
  },
);

// ---- Kekosongan (N2-26) -------------------------------------------------------------
const listQuery = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  depo_id: z.coerce.number().int().positive().optional(),
  alasan: z.enum(Object.keys(svc.ALASAN)).optional(),
  tindak_lanjut: z.enum(svc.TINDAK_LANJUT).optional(),
  status: z.enum(svc.STATUS_GANTI).optional(),
  hanya_kekosongan: zx.bool().optional(),
  hak: zx.bool().optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

kekosonganRouter.get('/kekosongan', requirePermission(...LIHAT_KOSONG), validate({ query: listQuery }), async (req, res) => {
  const q = req.validQuery;
  const periode = parseRange(q.dari, q.sampai, { defaultDays: 30 });
  const scope = await depoScope(req.user);
  if (scope && q.depo_id) await assertDepo(req.user, q.depo_id);
  const { rows, meta } = await svc.listKekosongan({ ...q, ...periode }, { depoIds: scope, hanyaHak: hanyaKasir(req.user) });
  return ok(res, rows, meta);
});

kekosonganRouter.get('/kekosongan/rekap', requirePermission('obat_kosong.lihat', 'obat_kosong.verifikasi', 'farmasi.serah', 'farmasi.telaah'), validate({ query: listQuery }), async (req, res) => {
  const q = req.validQuery;
  const periode = parseRange(q.dari, q.sampai, { defaultDays: 30 });
  const scope = await depoScope(req.user);
  if (scope && q.depo_id) await assertDepo(req.user, q.depo_id);
  return ok(res, await svc.rekapKekosongan({ ...periode, depoIds: scope, depoId: q.depo_id ?? null }));
});

kekosonganRouter.get('/kekosongan/:id', requirePermission(...LIHAT_KOSONG), async (req, res) => {
  const row = await svc.getKekosongan(paramId(req));
  await assertBolehLihat(req.user, row);
  return ok(res, row);
});

const buktiSchema = z.object({
  beli_apotek: zx.str(150, 'Nama apotek wajib diisi'),
  beli_no_nota: zx.str(60, 'Nomor nota wajib diisi'),
  beli_tanggal: zx.date('Tanggal beli wajib diisi'),
  beli_qty: zx.num(z.number().positive('Jumlah harus lebih dari 0').max(10_000), 'Jumlah dibeli wajib diisi'),
  beli_nominal: zx.money().refine((n) => n > 0, 'Nominal harus lebih dari 0').refine((n) => n <= 100_000_000, 'Nominal terlalu besar'),
  lampiran_id: zx.optId(),
});
kekosonganRouter.post('/kekosongan/:id/bukti', requirePermission('farmasi.serah', 'obat_kosong.verifikasi'), validate({ body: buktiSchema }), async (req, res) => {
  const id = paramId(req);
  const cur = await svc.getKekosongan(id);
  await assertDepo(req.user, cur.depo_id);
  const row = await svc.catatBukti(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'resep_kekosongan', entitasId: id, data: { bukti: { ...req.body }, status: row.penggantian_status } });
  return ok(res, row);
});

const verifSchema = z.object({
  setuju: zx.bool(),
  nominal_disetujui: z.preprocess((v) => (v === '' || v === null ? undefined : v), zx.money().optional()),
  catatan: zx.optStr(255),
});
kekosonganRouter.post('/kekosongan/:id/verifikasi', requirePermission('obat_kosong.verifikasi'), validate({ body: verifSchema }), async (req, res) => {
  const id = paramId(req);
  const cur = await svc.getKekosongan(id);
  await assertDepo(req.user, cur.depo_id);
  const row = await svc.verifikasi(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'resep_kekosongan', entitasId: id, data: { verifikasi: req.body, status: row.penggantian_status } });
  return ok(res, row);
});

const bayarSchema = z.object({
  metode: z.enum(['TUNAI', 'TRANSFER'], { error: 'Pilih metode pengembalian' }),
  referensi: zx.optStr(80),
  penerima: zx.str(150, 'Nama penerima wajib diisi'),
});
kekosonganRouter.post('/kekosongan/:id/bayar', requirePermission('obat_kosong.bayar'), validate({ body: bayarSchema }), async (req, res) => {
  const id = paramId(req);
  await assertBolehLihat(req.user, await svc.getKekosongan(id));
  const row = await svc.bayar(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'resep_kekosongan', entitasId: id, data: { bayar: { ...req.body, nominal: row.nominal_disetujui, no_bukti: row.bayar_no_bukti } } });
  return ok(res, row);
});

kekosonganRouter.post(
  '/kekosongan/:id/resep-pengganti',
  requirePermission('farmasi.serah', 'farmasi.telaah'),
  validate({ body: z.object({ resep_id: zx.optId() }) }),
  async (req, res) => {
    const id = paramId(req);
    const cur = await svc.getKekosongan(id);
    await assertDepo(req.user, cur.depo_id);
    if (req.body.resep_id) {
      const r = await queryOne('SELECT depo_id FROM resep WHERE id = ?', [req.body.resep_id]);
      if (!r) throw BadRequest('Resep pengganti tidak ditemukan');
    }
    const row = await svc.tautkanResepPengganti(id, req.body.resep_id ?? null);
    await audit(req, { aksi: 'UPDATE', entitas: 'resep_kekosongan', entitasId: id, data: { resep_pengganti_id: req.body.resep_id ?? null } });
    return ok(res, row);
  },
);
