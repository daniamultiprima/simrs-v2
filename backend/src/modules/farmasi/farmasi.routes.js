/**
 * ENDPOINT FARMASI  →  /api/v1/farmasi
 *
 *   POST /resep                     dokter menulis resep dari RME (farmasi.resep)
 *   POST /penjualan-bebas           resep luar / obat bebas tanpa registrasi
 *   GET  /resep?depo_id=&status=&tanggal=&q=&jenis=   worklist depo
 *   GET  /resep/:id                 detail + stok tersedia per item
 *   GET  /kunjungan/:kid            semua resep sebuah kunjungan (RME)
 *   POST /resep/:id/telaah          telaah apoteker
 *   POST /resep/:id/siapkan         isi jumlah diberikan → DISIAPKAN
 *   POST /resep/:id/serahkan        potong stok FEFO + tagihan → DISERAHKAN
 *   POST /resep/:id/batal           batalkan (wajib alasan)
 *   POST /resep/:id/retur           kembalikan obat yang tidak dipakai
 *   /stok/*                         persediaan (lihat stok.routes.js)
 *   /waktu-tunggu, /stok-kritis, /kekosongan/*   waktu tunggu & kekosongan obat (kekosongan.routes.js)
 */
import { queryOne as qOne } from '../../db/pool.js';
import { guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { idempotent } from '../../middlewares/idempotency.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import * as service from './resep.service.js';
import { stokRouter } from './stok.routes.js';
import { assertDepo, depoScope, depoOptions, guardDepoResep } from './akses-depo.js';
import { kekosonganRouter } from './kekosongan.routes.js';
import { opsiObat, stokObat, penggantiObat } from './obat-resep.service.js';
import { ALASAN, TINDAK_LANJUT } from './kekosongan.service.js';

export const farmasiRouter = Router();
farmasiRouter.use(requireAuth);
farmasiRouter.use('/stok', stokRouter);
farmasiRouter.use(kekosonganRouter);

// ---- Skema --------------------------------------------------------------------
const itemSchema = z.object({
  barang_id: zx.id('Obat wajib dipilih'),
  qty: zx.num(z.number().positive('Jumlah harus lebih dari 0').max(10_000), 'Jumlah wajib diisi'),
  signa: zx.str(100, 'Aturan pakai wajib diisi'),
  rute: zx.optStr(30),
  catatan: zx.optStr(255),
  // Indikasi (wajib untuk obat restriksi formularium RS — modules/farmasi-klinis/keselamatan.service.js).
  indikasi: zx.optStr(255),
  racikan_grup: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^R\d{1,2}$/, 'Kode racikan R1, R2, ...').nullable().optional()),
  racikan_nama: zx.optStr(100),
  racikan_jumlah: zx.optNum(z.number().int().positive().max(1000)),
  // [Obat kronis JKN] resep 30 hari: 7 hari ditagih ke kunjungan, 23 hari via Apotek Online.
  kronis: zx.bool().default(false),
});

const resepSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  depo_id: zx.optId(),
  is_cito: zx.bool().default(false),
  catatan: zx.optStr(400),
  force: zx.bool().default(false),
  // Alasan dokter melanjutkan resep meski CDSS menemukan kontraindikasi / dosis melebihi batas maksimum
  // (dosis: wajib ≥ 10 karakter — resep.service#createResep). Dicatat di cdss_override (menu CDSS → Log override).
  cdss_alasan: zx.optStr(255),
  items: z.array(itemSchema).min(1, 'Minimal satu obat').max(50, 'Maksimal 50 item per resep'),
});

const bebasSchema = z.object({
  depo_id: zx.id('Depo wajib dipilih'),
  pasien_id: zx.optId(),
  nama_pembeli: zx.str(150, 'Nama pembeli wajib diisi'),
  // Resep luar: nama dokter penulis (+ SIP). Wajib bila ada obat keras/psikotropika/narkotika.
  dokter_luar: zx.optStr(150),
  catatan: zx.optStr(400),
  items: z.array(itemSchema).min(1, 'Minimal satu obat').max(50),
});

const listSchema = z.object({
  depo_id: z.coerce.number().int().positive().optional(),
  status: z.string().regex(/^[A-Z_,]*$/).optional(),
  jenis: z.enum(['RAWAT_JALAN', 'RAWAT_INAP', 'IGD', 'PULANG', 'BEBAS']).optional(),
  tanggal: zx.optDate(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * Telaah resep — Permenkes 72/2016: persyaratan ADMINISTRATIF, FARMASETIK, dan KLINIS
 * ketiganya wajib dikaji. Poin yang tidak sesuai wajib disertai catatan tindak lanjut
 * (konfirmasi/rekomendasi ke dokter penulis resep).
 */
const aspekTelaah = (label) => z.record(z.string().max(60), z.boolean(), { error: `Aspek ${label} wajib dikaji` }).refine((o) => Object.keys(o).length > 0, `Aspek ${label} wajib dikaji`);
const telaahSchema = z
  .object({
    telaah: z.object({
      administratif: aspekTelaah('administratif'),
      farmasetik: aspekTelaah('farmasetik'),
      klinis: aspekTelaah('klinis'),
    }),
    catatan: zx.optStr(500),
    // [N2-25] Koreksi penanda racikan per resep oleh apoteker (dasar standar waktu tunggu 30/60 menit).
    racikan: zx.bool().optional(),
    racikan_alasan: zx.optStr(255),
  })
  .refine((b) => b.catatan || Object.values(b.telaah).every((g) => Object.values(g).every(Boolean)), {
    path: ['catatan'],
    message: 'Ada poin telaah yang tidak sesuai — tuliskan tindak lanjut / konfirmasi ke dokter',
  });

const siapkanSchema = z.object({
  // null/"" ditolak (bukan dianggap 0): isian klien yang tidak valid tidak boleh diam-diam jadi "tidak diberikan".
  items: z
    .array(z.object({ id: zx.id(), qty_diberikan: zx.num(z.number().min(0).max(10_000), 'Jumlah diberikan wajib diisi') }))
    .max(50)
    .default([]),
  // [N2-26] Wajib untuk setiap item yang diberikan kurang dari jumlah diresepkan.
  kekosongan: z
    .array(
      z.object({
        item_id: zx.id(),
        alasan: z.enum(Object.keys(ALASAN), { error: 'Pilih alasan' }),
        tindak_lanjut: z.enum(TINDAK_LANJUT, { error: 'Pilih tindak lanjut' }),
        pengganti_barang_id: zx.optId(),
        konfirmasi_dokter: zx.optStr(150),
        catatan: zx.optStr(500),
      }),
    )
    .max(50)
    .default([]),
});

// Penyerahan (Permenkes 72/2016 dispensing): cocokkan identitas pasien & berikan informasi obat (PIO).
const serahkanSchema = z.object({
  diterima_oleh: zx.str(150, 'Nama penerima obat wajib diisi'),
  identitas_dicek: z.literal(true, { error: 'Cocokkan identitas pasien (nama & tanggal lahir / No. RM) sebelum menyerahkan obat' }),
  pio: z.literal(true, { error: 'Berikan informasi obat (PIO) kepada pasien/keluarga sebelum menyerahkan obat' }),
  pio_catatan: zx.optStr(255),
});
const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') });
const returSchema = z.object({ items: z.array(z.object({ id: zx.id(), qty: zx.num(z.number().positive('Jumlah retur harus > 0')) })).min(1).max(50) });

const LIHAT = ['farmasi.lihat', 'farmasi.resep', 'farmasi.telaah', 'farmasi.serah'];

// ---- Resep ----------------------------------------------------------------------
// Idempotency-Key (klien): klik ganda / kirim ulang jaringan tidak membuat resep (dan antrean farmasi) ganda.
farmasiRouter.post('/resep', requirePermission('farmasi.resep'), idempotent(), validate({ body: resepSchema }), async (req, res) => {
  const r = await service.createResep(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'resep', entitasId: r.id, data: { ...req.body, items: req.body.items.length } });
  // Sertakan peringatan CDSS (interaksi/dosis/duplikasi) agar dokter melihatnya setelah kirim.
  return created(res, { ...(await service.getResep(r.id)), cdss: r.cdss ?? [] });
});

farmasiRouter.post('/penjualan-bebas', requirePermission('farmasi.serah', 'farmasi.telaah'), validate({ body: bebasSchema }), async (req, res) => {
  await assertDepo(req.user, req.body.depo_id); // KEAMANAN: hanya depo penugasan
  const r = await service.createPenjualanBebas(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'resep', entitasId: r.id, data: { jenis: 'BEBAS', nama_pembeli: req.body.nama_pembeli } });
  return created(res, await service.getResep(r.id));
});

/** Depo yang boleh dipilih pengguna ini (worklist, stok, penjualan bebas) — lihat akses-depo.js. */
// Pemilih depo juga dipakai halaman Waktu Tunggu Obat (laporan.operasional) & Kekosongan Obat (obat_kosong.*) —
// izin diselaraskan dengan menu keduanya (dulu 403 untuk Keuangan/Koder/Manajemen). Cakupan tetap dari depoScope:
// petugas farmasi → depo penugasannya; non-farmasi → semua depo (sama dengan cakupan data laporannya).
farmasiRouter.get('/depo-saya', requirePermission(...LIHAT, 'farmasi.stok', 'laporan.operasional', 'obat_kosong.lihat', 'obat_kosong.verifikasi', 'obat_kosong.bayar'), async (req, res) => ok(res, await depoOptions(req.user)));

farmasiRouter.get('/resep', requirePermission(...LIHAT), validate({ query: listSchema }), async (req, res) => {
  // KEAMANAN: petugas farmasi hanya melihat resep depo penugasannya.
  const scope = await depoScope(req.user);
  if (scope && req.validQuery.depo_id) await assertDepo(req.user, req.validQuery.depo_id);
  const { rows, meta } = await service.listResep({ ...req.validQuery, ...(scope ? { depoIdsScope: scope } : {}) });
  return ok(res, rows, meta);
});

// KEAMANAN: resep yang terkait kunjungan mengikuti akses kunjungannya.
const guardResep = guardKunjungan('id', {
  resolve: async (req) => (await qOne('SELECT kunjungan_id FROM resep WHERE id = ?', [Number(req.params.id)]))?.kunjungan_id,
});
farmasiRouter.get('/resep/:id', requirePermission(...LIHAT, 'rme.lihat'), guardDepoResep(), guardResep, async (req, res) => ok(res, await service.getResep(paramId(req))));

// ---- Pemilih obat formulir resep (obat-resep.service.js) ---------------------------------------------
// Stok LAYAK di depo tujuan resep kunjungan ini (bukan total semua gudang + batch kedaluwarsa) & obat pengganti
// zat aktif sama. Akses mengikuti akses kunjungannya (dokter/perawat yang menulis resep).
const IZIN_PILIH_OBAT = ['farmasi.resep', ...LIHAT, 'rme.lihat'];
const guardKunjunganQuery = guardKunjungan('kunjungan_id', { resolve: async (req) => Number(req.query.kunjungan_id) || null });
const kunjunganQuery = z.object({ kunjungan_id: z.coerce.number().int().positive('Kunjungan wajib dipilih') });

farmasiRouter.get(
  '/obat-resep',
  requirePermission(...IZIN_PILIH_OBAT),
  validate({ query: kunjunganQuery.extend({ q: z.string().max(100).optional(), jenis: z.union([z.string().max(60), z.array(z.string().max(20)).max(3)]).optional() }) }),
  guardKunjunganQuery,
  async (req, res) => ok(res, await opsiObat({ kunjunganId: req.validQuery.kunjungan_id, q: req.validQuery.q, jenis: req.validQuery.jenis })),
);

farmasiRouter.get(
  '/obat-resep/stok',
  requirePermission(...IZIN_PILIH_OBAT),
  validate({ query: kunjunganQuery.extend({ ids: z.string().regex(/^\d+(,\d+){0,99}$/, 'Daftar id obat tidak valid') }) }),
  guardKunjunganQuery,
  async (req, res) => ok(res, await stokObat({ kunjunganId: req.validQuery.kunjungan_id, ids: req.validQuery.ids.split(',').map(Number) })),
);

farmasiRouter.get(
  '/obat-resep/pengganti',
  requirePermission(...IZIN_PILIH_OBAT),
  validate({ query: kunjunganQuery.extend({ barang_id: z.coerce.number().int().positive() }) }),
  guardKunjunganQuery,
  async (req, res) => ok(res, await penggantiObat({ kunjunganId: req.validQuery.kunjungan_id, barangId: req.validQuery.barang_id })),
);

farmasiRouter.get('/kunjungan/:kid', requirePermission(...LIHAT, 'rme.lihat'), guardKunjungan('kid'), async (req, res) => ok(res, await service.resepByKunjungan(paramId(req, 'kid'))));

farmasiRouter.post('/resep/:id/telaah', requirePermission('farmasi.telaah'), guardDepoResep(), validate({ body: telaahSchema }), async (req, res) => {
  const id = paramId(req);
  await service.telaah(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'resep', entitasId: id, data: { status: 'DITELAAH', ...(typeof req.body.racikan === 'boolean' ? { racikan: req.body.racikan, racikan_alasan: req.body.racikan_alasan } : {}) } });
  return ok(res, await service.getResep(id));
});

farmasiRouter.post('/resep/:id/siapkan', requirePermission('farmasi.serah'), guardDepoResep(), validate({ body: siapkanSchema }), async (req, res) => {
  const id = paramId(req);
  await service.siapkan(id, req.body.items, req.user, req.body.kekosongan);
  await audit(req, { aksi: 'UPDATE', entitas: 'resep', entitasId: id, data: { status: 'DISIAPKAN', items: req.body.items, kekosongan: req.body.kekosongan } });
  return ok(res, await service.getResep(id));
});

farmasiRouter.post('/resep/:id/serahkan', requirePermission('farmasi.serah'), guardDepoResep(), validate({ body: serahkanSchema }), async (req, res) => {
  const id = paramId(req);
  await service.serahkan(id, req.body.diterima_oleh, req.user, { pio_catatan: req.body.pio_catatan ?? null });
  await audit(req, { aksi: 'UPDATE', entitas: 'resep', entitasId: id, data: { status: 'DISERAHKAN', diterima_oleh: req.body.diterima_oleh } });
  return ok(res, await service.getResep(id));
});

farmasiRouter.post('/resep/:id/batal', requirePermission('farmasi.resep', 'farmasi.telaah', 'farmasi.serah'), guardDepoResep(), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const bolehBatalTerproses = hasPermission(req.user.izin, 'farmasi.telaah') || hasPermission(req.user.izin, 'farmasi.serah');
  await service.batal(id, req.body.alasan, { ...req.user, bolehBatalTerproses });
  await audit(req, { aksi: 'UPDATE', entitas: 'resep', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await service.getResep(id));
});

farmasiRouter.post('/resep/:id/retur', requirePermission('farmasi.serah'), guardDepoResep(), validate({ body: returSchema }), async (req, res) => {
  const id = paramId(req);
  await service.retur(id, req.body.items, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'resep', entitasId: id, data: { retur: req.body.items } });
  return ok(res, await service.getResep(id));
});
