/**
 * ENDPOINT SATUSEHAT LANJUTAN — dipasang di /api/v1/satusehat (modul satusehat/module.js).
 *
 * ImagingStudy end-to-end (N1-04):
 *   GET  /satusehat/imaging?sr_status=&is_status=&q=&dari=&sampai=    daftar pemantauan ACSN / ServiceRequest / MWL / ImagingStudy
 *   GET  /satusehat/imaging/order/:orderId                             status per item satu order radiologi (drawer order / RME)
 *   POST /satusehat/imaging/:id/kirim                                  kirim (ulang) ServiceRequest ber-ACSN
 *   POST /satusehat/imaging/:id/cek                                    cari ImagingStudy sekarang
 *   POST /satusehat/imaging/worker                                     jalankan worker imaging sekarang
 * Kepatuhan 5 modul (N1-05):
 *   GET  /satusehat/kepatuhan?dari=&sampai=&unit_id=&jenis=            ringkasan per modul/unit/hari + alarm
 *   GET  /satusehat/kepatuhan/kekurangan?…&modul=&q=&page=             daftar kunjungan + alasan per modul
 * Pasien tanpa NIK (N2-13):
 *   GET  /satusehat/pasien-tanpa-nik?dari=&sampai=&kategori=&semua=&q=&page=
 *   PUT  /satusehat/pasien-tanpa-nik/:pasienId { status, catatan }     catat tindak lanjut (satusehat.mapping / pasien.ubah)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { zx } from '../../core/crud.js';
import { requireIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { parseRange } from '../billing/billing.service.js';
import { assertAksesKunjungan, getKunjungan, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import * as img from './imaging.service.js';
import * as kp from './kepatuhan.service.js';
import { MODUL } from './kepatuhan.js';
import { KATEGORI_IDENTITAS } from './builders/identitas.js';

export const lanjutRouter = Router();

const lihatSs = requirePermission('satusehat.lihat', 'satusehat.kirim', 'satusehat.mapping');
const lihatImaging = requirePermission('satusehat.lihat', 'satusehat.kirim', 'satusehat.mapping', 'radiologi.lihat', 'radiologi.proses', 'radiologi.validasi');
const kirimImaging = requirePermission('satusehat.kirim', 'radiologi.proses', 'radiologi.validasi');

const parseJson = (v) => {
  if (v == null || typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
const barisPantau = (r) => ({ ...r, is_ringkas: parseJson(r.is_ringkas) });

// ---- Imaging ------------------------------------------------------------------------------
const SR_STATUS = ['PENDING', 'TERKIRIM', 'GAGAL', 'DILEWATI', 'BATAL'];
const IS_STATUS = ['MENUNGGU', 'DITERIMA', 'BATAL'];

lanjutRouter.get('/imaging', lihatImaging, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'ip.id', defaultDir: 'DESC' });
  const periode = parseRange(req.query.dari, req.query.sampai, { defaultDays: 13 });
  const where = ['ip.created_at >= ?', 'ip.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [periode.dari, periode.sampai];
  const sr = String(req.query.sr_status ?? '').toUpperCase();
  if (sr) {
    if (!SR_STATUS.includes(sr)) throw BadRequest('Status ServiceRequest tidak dikenal');
    where.push('ip.sr_status = ?');
    params.push(sr);
  }
  const is = String(req.query.is_status ?? '').toUpperCase();
  if (is) {
    if (!IS_STATUS.includes(is)) throw BadRequest('Status ImagingStudy tidak dikenal');
    where.push('ip.is_status = ?');
    params.push(is);
  }
  if (paging.search) {
    where.push('(ip.acsn LIKE ? OR o.no_order LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    const l = likeParam(paging.search);
    params.push(l, l, l, l);
  }
  // Pengguna terbatas unit hanya melihat order dari/ke unitnya (sama dengan worklist penunjang).
  if (isUnitRestricted(req.user)) {
    where.push('(o.unit_tujuan_id IN (?) OR k.unit_id IN (?))');
    params.push(req.user.unitIds.map(Number), req.user.unitIds.map(Number));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = `FROM imaging_pantau ip JOIN order_penunjang o ON o.id = ip.order_id JOIN order_penunjang_item oi ON oi.id = ip.order_item_id
    JOIN layanan l ON l.id = oi.layanan_id JOIN kunjungan k ON k.id = ip.kunjungan_id JOIN pasien p ON p.id = k.pasien_id`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT ${img.KOLOM_PANTAU}, o.no_order, o.status AS order_status, o.waktu_order, l.nama AS layanan_nama, k.no_registrasi, p.nama AS pasien_nama, p.no_rm
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return ok(res, rows.map(barisPantau), { ...pageMeta(paging, count.total), periode });
});

lanjutRouter.get('/imaging/order/:orderId', requirePermission('satusehat.lihat', 'satusehat.kirim', 'radiologi.lihat', 'radiologi.order', 'radiologi.proses', 'radiologi.validasi', 'rme.lihat'), async (req, res) => {
  const orderId = paramId(req, 'orderId');
  const o = await queryOne('SELECT id, kunjungan_id, jenis FROM order_penunjang WHERE id = ?', [orderId]);
  if (!o) throw NotFound('Order penunjang');
  await assertAksesKunjungan(req.user, await getKunjungan(o.kunjungan_id), { aksi: 'BACA', req, sumber: 'SATUSEHAT imaging' });
  if (o.jenis !== 'RADIOLOGI') return ok(res, []);
  return ok(res, (await img.pantauOrder(orderId)).map(barisPantau));
});

async function pantauBoleh(req) {
  const id = paramId(req);
  const r = await queryOne('SELECT ip.id, ip.kunjungan_id, ip.sr_status, ip.is_status FROM imaging_pantau ip WHERE ip.id = ?', [id]);
  if (!r) throw NotFound('Pemantauan imaging');
  await assertAksesKunjungan(req.user, await getKunjungan(r.kunjungan_id), { aksi: 'TULIS', req, sumber: 'SATUSEHAT imaging' });
  return r;
}

lanjutRouter.post('/imaging/:id/kirim', kirimImaging, async (req, res) => {
  const r = await pantauBoleh(req);
  if (r.sr_status === 'BATAL') throw Conflict('Order radiologi sudah dibatalkan');
  if (r.sr_status === 'TERKIRIM') throw Conflict('ServiceRequest sudah terkirim');
  await requireIntegrasi('SATUSEHAT');
  await query("UPDATE imaging_pantau SET sr_status = 'PENDING', sr_attempts = 0, sr_berikut_at = NULL WHERE id = ? AND sr_status IN ('PENDING','GAGAL','DILEWATI')", [r.id]);
  const status = await img.kirimSr(r.id, { penggunaId: req.user.id });
  if (status === null) throw Conflict('Baris ini sedang dikirim — muat ulang sebentar lagi');
  await audit(req, { aksi: 'SEND', entitas: 'imaging_pantau', entitasId: r.id, data: { status } });
  return ok(res, barisPantau(await queryOne(`SELECT ${img.KOLOM_PANTAU} FROM imaging_pantau ip WHERE ip.id = ?`, [r.id])));
});

lanjutRouter.post('/imaging/:id/cek', kirimImaging, async (req, res) => {
  const r = await pantauBoleh(req);
  if (r.sr_status !== 'TERKIRIM') throw Conflict('ServiceRequest belum terkirim — ImagingStudy belum dapat dibuat DICOM Router');
  if (r.is_status !== 'MENUNGGU') throw Conflict(`ImagingStudy berstatus ${r.is_status}`);
  await requireIntegrasi('SATUSEHAT');
  const status = await img.cekImagingStudy(r.id, { penggunaId: req.user.id });
  if (status === null) throw Conflict('Pengecekan sedang berjalan — muat ulang sebentar lagi');
  await audit(req, { aksi: 'SYNC', entitas: 'imaging_pantau', entitasId: r.id, data: { status } });
  return ok(res, barisPantau(await queryOne(`SELECT ${img.KOLOM_PANTAU} FROM imaging_pantau ip WHERE ip.id = ?`, [r.id])));
});

lanjutRouter.post('/imaging/worker', requirePermission('satusehat.kirim'), async (req, res) => {
  await requireIntegrasi('SATUSEHAT');
  const hasil = await img.jalankanWorkerImaging(50);
  await audit(req, { aksi: 'SYNC', entitas: 'imaging_pantau', data: hasil });
  return ok(res, hasil);
});

// ---- Kepatuhan 5 modul --------------------------------------------------------------------
// dari/sampai divalidasi parseRange (format YYYY-MM-DD, urutan, maksimal rentang).
const filterSchema = z.object({
  unit_id: zx.optId(),
  jenis: z.enum(['RJ', 'IGD', 'RI'], { error: 'Jenis kunjungan tidak dikenal' }).optional().nullable(),
  modul: z.enum(MODUL, { error: 'Modul tidak dikenal' }).optional().nullable(),
});
function filterKepatuhan(req) {
  const q = req.validQuery ?? {};
  const periode = parseRange(req.query.dari, req.query.sampai, { defaultDays: 29 });
  return { ...periode, unit_id: q.unit_id ?? null, jenis: q.jenis ?? null, modul: q.modul ?? null };
}
const vFilter = validate({ query: filterSchema });

lanjutRouter.get('/kepatuhan', lihatSs, vFilter, async (req, res) => ok(res, await kp.ringkasanKepatuhan(filterKepatuhan(req))));

lanjutRouter.get('/kepatuhan/kekurangan', lihatSs, vFilter, async (req, res) => {
  const f = filterKepatuhan(req);
  const paging = parsePaging(req.query, {});
  const { rows, total } = await kp.daftarKekurangan(f, paging);
  return ok(res, rows, { ...pageMeta(paging, total), periode: { dari: f.dari, sampai: f.sampai } });
});

// ---- Pasien tanpa NIK ------------------------------------------------------------------------
lanjutRouter.get('/pasien-tanpa-nik', lihatSs, async (req, res) => {
  const kategori = req.query.kategori ? String(req.query.kategori).toUpperCase() : null;
  if (kategori && !Object.keys(kp.SQL_KATEGORI).includes(kategori)) throw BadRequest('Kategori tidak dikenal');
  const periode = parseRange(req.query.dari, req.query.sampai, { defaultDays: 89 });
  const paging = parsePaging(req.query, {});
  const { rows, total } = await kp.daftarTanpaIhs({ ...periode, kategori, semua: req.query.semua === 'true' }, paging);
  return ok(res, rows, { ...pageMeta(paging, total), periode, kategori_label: KATEGORI_IDENTITAS });
});

lanjutRouter.put(
  '/pasien-tanpa-nik/:pasienId',
  // Tindak lanjut identitas oleh petugas SATUSEHAT atau petugas pendaftaran/rekam medis (pengubah data pasien).
  requirePermission('satusehat.mapping', 'pasien.ubah'),
  validate({ body: z.object({ status: z.enum(kp.STATUS_TL, { error: 'Status tindak lanjut tidak dikenal' }), catatan: zx.optStr(500) }) }),
  async (req, res) => {
    const pasienId = paramId(req, 'pasienId');
    // Cegah nomor paspor/identitas tersimpan di catatan bebas (data pribadi) — cukup nomor tiket/alasan.
    if (req.body.catatan && /\b[A-Z]{1,2}\d{6,9}\b/.test(req.body.catatan)) throw BadRequest('Catatan tampak memuat nomor paspor/identitas — cukup tulis nomor tiket atau alasan');
    const out = await kp.simpanTindakLanjut(pasienId, req.body, req.user.id);
    await audit(req, { aksi: 'UPDATE', entitas: 'satusehat_pasien_identitas', entitasId: pasienId, data: { status: req.body.status } });
    return ok(res, out);
  },
);
