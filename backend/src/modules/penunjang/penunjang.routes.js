/**
 * ENDPOINT PENUNJANG (Laboratorium & Radiologi)  →  /api/v1/penunjang
 *
 *   POST   /order                       buat order dari RME (lab.order / radiologi.order)
 *   GET    /order?jenis=&unit_id=&status=&tanggal=&q=   worklist unit penunjang
 *   GET    /order/:id                   detail (item, parameter, hasil, lampiran)
 *   GET    /kunjungan/:kid?jenis=       semua order sebuah kunjungan (untuk RME)
 *   POST   /order/:id/terima            terima order → tindakan + tagihan
 *   POST   /order/:id/sampel            catat pengambilan sampel (lab)
 *   POST   /order/:id/batal             batalkan (wajib alasan)
 *   PUT    /order/:id/hasil-lab         simpan hasil lab per parameter (flag otomatis)
 *   PUT    /order/:id/hasil-radiologi   simpan expertise radiologi (juga: /hasil-teks)
 *   POST   /order/:id/lampiran          unggah lampiran (PDF/JPG/PNG)
 *   GET    /lampiran/:id                unduh/lihat lampiran (wajib login & izin)
 *   DELETE /lampiran/:id                hapus lampiran
 *   POST   /order/:id/lapor-kritis      catat pelaporan nilai kritis (SKP 2, baca ulang)
 *   POST   /order/:id/validasi          validasi hasil → SELESAI (hasil kritis wajib sudah dilaporkan)
 *
 *   — Penunjang lanjut (migrasi 130) —
 *   PUT    /order/:id/hasil-pa          hasil Patologi Anatomi (makro/mikroskopis, kesimpulan, ICD-O)
 *   PUT    /order/:id/hasil-mikro       hasil Mikrobiologi (kultur, isolat, uji sensitivitas S/I/R)
 *   PUT    /order/:id/hasil-endoskopi   hasil Endoskopi (temuan per lokasi, kesimpulan, saran)
 *   POST   /order/:id/biopsi            endoskopi → buat order Patologi Anatomi otomatis
 *   GET    /order/:id/pacs              tautan viewer PACS per item (accession number / ACSN)
 *   GET    /order/:id/dicom[/:itemId/series|instances|rendered]   viewer DICOMweb (proxy berizin, dicomweb.js)
 *   GET    /antibiotik                  daftar antibiotik (form uji sensitivitas)
 *   GET    /antibiogram?dari=&sampai=&spesimen=&unit_asal_id=   antibiogram kumulatif
 *
 * Izin dicek sesuai jenis order: lab.* (LAB), radiologi.* (RADIOLOGI),
 * pa.* (PA), mikro.* (MIKRO), endoskopi.* (ENDOSKOPI).
 * Setiap akses data per kunjungan juga melewati assertAksesKunjungan()
 * (pembatasan unit, pasien rahasia, log akses rekam medis).
 */
import { queryOne as qOne } from '../../db/pool.js';
import { guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { idempotent } from '../../middlewares/idempotency.js';
import { requireAuth } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import * as service from './penunjang.service.js';
import * as lanjut from './hasil-lanjut.service.js';
import { getKunjungan, assertAksesKunjungan, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { maskPribadi } from '../../core/mask.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { queryOne } from '../../db/pool.js';
import { uploadLampiran, simpanLampiran, getLampiran, streamLampiran, hapusLampiran } from './lampiran.js';
import { dicomRouter } from './dicomweb.js';

export const penunjangRouter = Router();
penunjangRouter.use(requireAuth);
// Viewer DICOMweb (N2-39): proxy QIDO-RS/WADO-RS berizin — lihat dicomweb.js.
penunjangRouter.use(dicomRouter);

const PREFIX = { LAB: 'lab', RADIOLOGI: 'radiologi', PA: 'pa', MIKRO: 'mikro', ENDOSKOPI: 'endoskopi' };
const JENIS_ENUM = ['LAB', 'RADIOLOGI', 'PA', 'MIKRO', 'ENDOSKOPI'];
/** Semua izin yang boleh MELIHAT hasil penunjang (dipakai RME & lampiran). */
const IZIN_LIHAT_SEMUA = [
  'rme.lihat',
  ...Object.values(PREFIX).flatMap((p) => [`${p}.lihat`, `${p}.order`, `${p}.proses`, `${p}.validasi`]),
];

/** Cek akses ke kunjungan pemilik order (pembatasan unit, pasien rahasia, log akses). */
async function aksesOrder(req, orderId, aksi = 'BACA') {
  const row = await queryOne('SELECT kunjungan_id FROM order_penunjang WHERE id = ?', [orderId]);
  if (!row) return;
  await assertAksesKunjungan(req.user, await getKunjungan(row.kunjungan_id), { aksi, req });
}

/** Pastikan pengguna punya izin <lab|radiologi>.<aksi> (salah satu aksi cukup). */
function assertIzin(req, jenis, ...aksi) {
  const p = PREFIX[jenis];
  if (!aksi.some((a) => hasPermission(req.user.izin, `${p}.${a}`))) throw Forbidden();
}

/** Middleware: cek izin berdasarkan jenis order yang sedang diproses. */
const izinOrder =
  (...aksi) =>
  async (req, _res, next) => {
    req.orderJenis = await service.getOrderJenis(paramId(req));
    assertIzin(req, req.orderJenis, ...aksi);
    await aksesOrder(req, paramId(req), aksi.includes('lihat') ? 'BACA' : 'TULIS');
    next();
  };

// ---- Skema ------------------------------------------------------------------
const orderSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  jenis: z.enum(JENIS_ENUM, { error: 'Jenis order tidak valid' }),
  unit_tujuan_id: zx.id('Unit tujuan wajib dipilih'),
  dokter_pengirim_id: zx.optId(),
  prioritas: z.enum(['RUTIN', 'CITO']).default('RUTIN'),
  // Permintaan pemeriksaan wajib memuat diagnosis/keterangan klinis (PMK 43/2013 lab klinik,
  // PMK 24/2020 radiologi klinik; SATUSEHAT ServiceRequest.reasonCode).
  diagnosa_klinis: zx.str(255, 'Diagnosis klinis / indikasi pemeriksaan wajib diisi'),
  catatan: zx.optStr(500),
  items: z.array(zx.id()).min(1, 'Pilih minimal satu pemeriksaan').max(60, 'Maksimal 60 pemeriksaan per order'),
});

const listSchema = z.object({
  jenis: z.enum(JENIS_ENUM),
  unit_id: z.coerce.number().int().positive().optional(),
  status: z.string().regex(/^[A-Z_,]*$/).optional(),
  tanggal: zx.optDate(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const hasilLabSchema = z.object({
  hasil: z
    .array(
      z.object({
        order_item_id: zx.id(),
        parameter_id: zx.id(),
        nilai: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().max(100, 'Nilai maksimal 100 karakter')),
        catatan: zx.optStr(255),
      }),
    )
    .min(1, 'Tidak ada hasil yang dikirim')
    .max(500),
});

const hasilTeksSchema = z.object({
  items: z
    .array(z.object({ order_item_id: zx.id(), hasil_teks: zx.optStr(20000), kesan: zx.optStr(5000) }))
    .min(1)
    .max(60),
});

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') });

const laporKritisSchema = z.object({
  waktu: zx.datetimeLalu().optional(),
  penerima: zx.str(150, 'Nama & profesi penerima laporan wajib diisi'),
  media: z.enum(['TELEPON', 'LANGSUNG', 'PESAN'], { error: 'Pilih media pelaporan' }),
  baca_ulang: z.literal(true, { error: 'Penerima wajib membaca ulang (read back) hasil kritis' }),
  catatan: zx.optStr(255),
});

// KEAMANAN: akses order mengikuti akses kunjungannya (unit kerja, pasien rahasia).
const guardOrder = guardKunjungan('id', {
  resolve: async (req) => (await qOne('SELECT kunjungan_id FROM order_penunjang WHERE id = ?', [Number(req.params.id)]))?.kunjungan_id,
});

// ---- Order ------------------------------------------------------------------
// Idempotency-Key (klien): klik ganda / kirim ulang tidak membuat order ganda.
penunjangRouter.post('/order', idempotent(), validate({ body: orderSchema }), async (req, res) => {
  assertIzin(req, req.body.jenis, 'order');
  await assertAksesKunjungan(req.user, await getKunjungan(req.body.kunjungan_id), { aksi: 'TULIS', req });
  const r = await service.createOrder(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'order_penunjang', entitasId: r.id, data: req.body });
  return created(res, await service.getOrder(r.id));
});

penunjangRouter.get('/order', validate({ query: listSchema }), async (req, res) => {
  assertIzin(req, req.validQuery.jenis, 'lihat', 'proses', 'validasi');
  // KEAMANAN: worklist dibatasi ke unit kerja pengguna (bila unit_ids diisi).
  const scope = isUnitRestricted(req.user) ? { unitIdsScope: req.user.unitIds.map(Number) } : {};
  const { rows, meta } = await service.listOrders({ ...req.validQuery, ...scope });
  return ok(res, maskPribadi(rows, req.user), meta);
});

penunjangRouter.get('/order/:id', izinOrder('lihat', 'order', 'proses', 'validasi'), guardOrder, async (req, res) => {
  return ok(res, await service.getOrder(paramId(req)));
});

penunjangRouter.get('/kunjungan/:kid', guardKunjungan('kid'), async (req, res) => {
  const allowed = IZIN_LIHAT_SEMUA.some((c) => hasPermission(req.user.izin, c));
  if (!allowed) throw Forbidden();
  const kid = paramId(req, 'kid');
  await assertAksesKunjungan(req.user, await getKunjungan(kid), { aksi: 'BACA', req });
  const jenis = JENIS_ENUM.includes(String(req.query.jenis)) ? String(req.query.jenis) : undefined;
  return ok(res, await service.ordersByKunjungan(kid, jenis));
});

penunjangRouter.post('/order/:id/terima', izinOrder('proses'), async (req, res) => {
  const id = paramId(req);
  await service.terimaOrder(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'order_penunjang', entitasId: id, data: { status: 'DITERIMA' } });
  return ok(res, await service.getOrder(id));
});

penunjangRouter.post('/order/:id/sampel', izinOrder('proses'), async (req, res) => {
  const id = paramId(req);
  await service.sampelOrder(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'order_penunjang', entitasId: id, data: { status: 'SAMPEL_DIAMBIL' } });
  return ok(res, await service.getOrder(id));
});

penunjangRouter.post('/order/:id/batal', izinOrder('order', 'proses'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await service.batalOrder(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'order_penunjang', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await service.getOrder(id));
});

penunjangRouter.put('/order/:id/hasil-lab', izinOrder('proses', 'validasi'), validate({ body: hasilLabSchema }), async (req, res) => {
  const id = paramId(req);
  const { kritis } = await service.simpanHasilLab(id, req.body.hasil, req.user, { ketat: true, manual: true });
  await audit(req, { aksi: 'UPDATE', entitas: 'hasil_lab', entitasId: id, data: { jumlah: req.body.hasil.length, kritis } });
  return ok(res, { ...(await service.getOrder(id)), kritis });
});

const simpanTeks = async (req, res) => {
  const id = paramId(req);
  await service.simpanHasilTeks(id, req.body.items, { manual: true });
  await audit(req, { aksi: 'UPDATE', entitas: 'order_penunjang_item', entitasId: id, data: { jumlah: req.body.items.length } });
  return ok(res, await service.getOrder(id));
};
penunjangRouter.put('/order/:id/hasil-radiologi', izinOrder('proses', 'validasi'), validate({ body: hasilTeksSchema }), simpanTeks);
penunjangRouter.put('/order/:id/hasil-teks', izinOrder('proses', 'validasi'), validate({ body: hasilTeksSchema }), simpanTeks);

penunjangRouter.post('/order/:id/lapor-kritis', izinOrder('proses', 'validasi'), validate({ body: laporKritisSchema }), async (req, res) => {
  const id = paramId(req);
  await service.laporKritis(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'order_penunjang', entitasId: id, data: { lapor_kritis: { penerima: req.body.penerima, media: req.body.media } } });
  return ok(res, await service.getOrder(id));
});

penunjangRouter.post('/order/:id/validasi', izinOrder('validasi'), async (req, res) => {
  const id = paramId(req);
  await service.validasiOrder(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'order_penunjang', entitasId: id, data: { status: 'SELESAI' } });
  return ok(res, await service.getOrder(id));
});

// ---- Lampiran ----------------------------------------------------------------
/** Lampiran hasil terkunci setelah order SELESAI (tervalidasi) / BATAL. */
async function assertOrderTerbuka(orderId) {
  const o = await qOne('SELECT status FROM order_penunjang WHERE id = ?', [orderId]);
  if (o && ['SELESAI', 'BATAL'].includes(o.status)) throw Conflict(`Order sudah ${o.status}, lampiran hasil terkunci`);
}
penunjangRouter.post(
  '/order/:id/lampiran',
  izinOrder('proses', 'validasi'),
  (req, res, next) => uploadLampiran(req, res, next),
  async (req, res) => {
    const id = paramId(req);
    await assertOrderTerbuka(id);
    const keterangan = typeof req.body?.keterangan === 'string' ? req.body.keterangan : null;
    const l = await simpanLampiran(id, req.file, keterangan, req.user.id);
    await audit(req, { aksi: 'CREATE', entitas: 'lampiran', entitasId: l.id, data: { order_id: id, nama: l.nama_asli } });
    return created(res, l);
  },
);

// KEAMANAN: unduhan lampiran mengikuti akses kunjungan pemilik order.
const guardLampiran = guardKunjungan('id', {
  resolve: async (req) =>
    (await qOne("SELECT o.kunjungan_id FROM lampiran l JOIN order_penunjang o ON o.id = l.entitas_id WHERE l.id = ? AND l.entitas = 'order_penunjang'", [Number(req.params.id)]))?.kunjungan_id,
});
penunjangRouter.get('/lampiran/:id', guardLampiran, async (req, res) => {
  const allowed = IZIN_LIHAT_SEMUA.some((c) => hasPermission(req.user.izin, c));
  if (!allowed) throw Forbidden();
  const row = await getLampiran(paramId(req));
  await aksesOrder(req, row.entitas_id, 'BACA');
  await streamLampiran(row, res);
});

penunjangRouter.delete('/lampiran/:id', async (req, res) => {
  const id = paramId(req);
  const row = await getLampiran(id);
  const jenis = await service.getOrderJenis(row.entitas_id);
  assertIzin(req, jenis, 'proses', 'validasi');
  await aksesOrder(req, row.entitas_id, 'TULIS');
  await assertOrderTerbuka(row.entitas_id);
  await hapusLampiran(id);
  await audit(req, { aksi: 'DELETE', entitas: 'lampiran', entitasId: id });
  return ok(res, { id });
});

// =============================================================================
// PENUNJANG LANJUT — Patologi Anatomi, Mikrobiologi, Endoskopi
// =============================================================================
const teks = (max) => zx.optStr(max);
const htmlField = z.preprocess((v) => (v === '' ? null : v), z.string().max(200_000, 'Isian terlalu panjang').nullable().optional());

const hasilPaSchema = z.object({
  items: z
    .array(
      z.object({
        order_item_id: zx.id(),
        no_sediaan: teks(40),
        jenis_spesimen: teks(80),
        lokasi_jaringan: teks(150),
        fiksasi: teks(80),
        makroskopis: htmlField,
        mikroskopis: htmlField,
        kesimpulan: teks(5000),
        icdo_morfologi: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}\/\d$/, 'Format ICD-O morfologi mis. 8140/3').nullable().optional()),
        icdo_topografi: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^C\d{2}(\.\d)?$/i, 'Format ICD-O topografi mis. C18.7').nullable().optional()),
        catatan: teks(500),
      }),
    )
    .min(1)
    .max(30),
});

const hasilMikroSchema = z.object({
  items: z
    .array(
      z.object({
        order_item_id: zx.id(),
        spesimen: teks(80),
        waktu_tanam: z.preprocess((v) => (v === '' ? undefined : v), zx.datetimeLalu().optional()),
        pewarnaan_gram: teks(5000),
        hasil_kultur: z.enum(['TUMBUH', 'TIDAK_TUMBUH', 'KONTAMINASI']).nullable().optional(),
        kesimpulan: teks(5000),
        catatan: teks(500),
        isolat: z
          .array(
            z.object({
              organisme: zx.str(150, 'Nama organisme wajib diisi'),
              jumlah_koloni: teks(60),
              is_esbl: zx.bool().default(false),
              is_mdro: zx.bool().default(false),
              sensitivitas: z
                .array(z.object({ antibiotik_id: zx.id(), interpretasi: z.enum(['S', 'I', 'R']), mic: teks(20) }))
                .max(60)
                .default([]),
            }),
          )
          .max(10)
          .default([]),
      }),
    )
    .min(1)
    .max(30),
});

const hasilEndoSchema = z.object({
  items: z
    .array(
      z.object({
        order_item_id: zx.id(),
        prosedur: teks(150),
        indikasi: teks(500),
        sedasi: teks(150),
        temuan: z.array(z.object({ lokasi: zx.str(100, 'Lokasi wajib diisi'), temuan: z.string().max(20_000) })).max(30).default([]),
        kesimpulan: teks(5000),
        saran: teks(5000),
      }),
    )
    .min(1)
    .max(30),
});

const biopsiSchema = z.object({ order_item_id: zx.id(), layanan_id: zx.id('Pilih jenis pemeriksaan PA'), unit_tujuan_id: zx.optId(), catatan: teks(255) });

penunjangRouter.put('/order/:id/hasil-pa', izinOrder('proses', 'validasi'), validate({ body: hasilPaSchema }), async (req, res) => {
  const id = paramId(req);
  await lanjut.simpanHasilPA(id, req.body.items, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'hasil_pa', entitasId: id, data: { jumlah: req.body.items.length } });
  return ok(res, await service.getOrder(id));
});

penunjangRouter.put('/order/:id/hasil-mikro', izinOrder('proses', 'validasi'), validate({ body: hasilMikroSchema }), async (req, res) => {
  const id = paramId(req);
  await lanjut.simpanHasilMikro(id, req.body.items, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'hasil_mikro', entitasId: id, data: { jumlah: req.body.items.length } });
  return ok(res, await service.getOrder(id));
});

penunjangRouter.put('/order/:id/hasil-endoskopi', izinOrder('proses', 'validasi'), validate({ body: hasilEndoSchema }), async (req, res) => {
  const id = paramId(req);
  await lanjut.simpanHasilEndoskopi(id, req.body.items, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'hasil_endoskopi', entitasId: id, data: { jumlah: req.body.items.length } });
  return ok(res, await service.getOrder(id));
});

penunjangRouter.post('/order/:id/biopsi', izinOrder('proses'), validate({ body: biopsiSchema }), async (req, res) => {
  const id = paramId(req);
  if (!hasPermission(req.user.izin, 'pa.order') && !hasPermission(req.user.izin, 'endoskopi.proses')) throw Forbidden();
  const pa = await lanjut.buatBiopsi(id, req.body, req.user, service.createOrderTx);
  await audit(req, { aksi: 'CREATE', entitas: 'order_penunjang', entitasId: pa.id, data: { biopsi_dari: id } });
  return created(res, { biopsi: pa, order: await service.getOrder(id) });
});

/** Tautan viewer PACS (jika integrasi PACS diaktifkan Super Admin). */
penunjangRouter.get('/order/:id/pacs', izinOrder('lihat', 'order', 'proses', 'validasi'), async (req, res) => {
  const cfg = await getIntegrasi('PACS');
  const order = await service.getOrder(paramId(req));
  const tpl = String(cfg.konfigurasi?.viewer_url ?? '');
  const aktif = cfg.aktif && /^https?:\/\//i.test(tpl);
  return ok(res, {
    aktif,
    items: (order.items ?? []).map((it) => ({
      order_item_id: it.id,
      accession: it.accession,
      url: aktif && it.accession ? tpl.replaceAll('{acc}', encodeURIComponent(it.accession)).replaceAll('{rm}', encodeURIComponent(order.no_rm)) : null,
    })),
  });
});

penunjangRouter.get('/antibiotik', async (req, res) => {
  if (!['mikro.lihat', 'mikro.proses', 'mikro.validasi', 'ppi.lihat'].some((c) => hasPermission(req.user.izin, c))) throw Forbidden();
  return ok(res, await lanjut.listAntibiotik());
});

const antibiogramSchema = z.object({ dari: zx.date(), sampai: zx.date(), spesimen: z.string().trim().max(80).optional(), unit_asal_id: z.coerce.number().int().positive().optional() });
penunjangRouter.get('/antibiogram', validate({ query: antibiogramSchema }), async (req, res) => {
  if (!['mikro.lihat', 'mikro.validasi', 'ppi.lihat'].some((c) => hasPermission(req.user.izin, c))) throw Forbidden();
  const q = req.validQuery;
  if (q.sampai < q.dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if ((Date.parse(q.sampai) - Date.parse(q.dari)) / 86_400_000 > 731) throw BadRequest('Rentang maksimal 2 tahun');
  return ok(res, await lanjut.antibiogram(q));
});
