/**
 * e-METERAI KUITANSI & INVOICE PENJAMIN (N3-08, UU 10/2020) — /api/v1/emeterai
 *
 *   GET  /emeterai?status=&jenis=&dari=&sampai=&q=     daftar dokumen wajib meterai (+ ringkasan & status integrasi)
 *   GET  /emeterai/pengaturan                          ambang nominal, tarif, jenis dokumen, pembukuan biaya
 *   PUT  /emeterai/pengaturan                          (akuntansi.master)
 *   GET  /emeterai/status?jenis=KUITANSI&ref_id=       status meterai satu dokumen (peringatan di kuitansi/invoice)
 *   POST /emeterai/sinkron { dari? }                   tandai kuitansi/invoice > ambang yang belum tercatat
 *   GET  /emeterai/:id                                 detail
 *   GET  /emeterai/:id/pdf-asli                        PDF dokumen sebelum bermeterai (untuk bubuh manual di portal distributor)
 *   GET  /emeterai/:id/pdf                             PDF bermeterai yang tersimpan
 *   POST /emeterai/:id/proses                          bubuhkan lewat integrasi distributor (503 bila nonaktif)
 *   POST /emeterai/:id/manual (multipart: file?, nomor_seri, catatan?)   catat pembubuhan di luar SIMRS
 *   POST /emeterai/:id/batal { alasan }                tandai tidak perlu / dibatalkan (belum bermeterai)
 * Izin: emeterai.lihat · emeterai.kelola. Pengaturan: akuntansi.master.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { registerTester } from '../../core/integrasi.js';
import { makeUploader, streamFile } from '../../core/files.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { KODE, uji } from './peruri.adapter.js';
import * as svc from './emeterai.service.js';

const router = Router();
router.use(requireAuth);
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
const LIHAT = requirePermission('emeterai.lihat', 'emeterai.kelola');
const KELOLA = requirePermission('emeterai.kelola');

registerTester(KODE, (cfg) => uji(cfg));

router.get('/', LIHAT, async (req, res) => {
  await svc.sinkronKuitansi();
  const { rows, meta } = await svc.daftar(req.query);
  return ok(res, rows, meta);
});

router.get('/pengaturan', requirePermission('emeterai.lihat', 'emeterai.kelola', 'akuntansi.master'), async (_req, res) => ok(res, await svc.pengaturan()));

const pengaturanSchema = z.object({
  ambang: zx.num(z.number().int('Rupiah bulat').min(0).max(1_000_000_000)),
  tarif: zx.num(z.number().int('Rupiah bulat').min(0).max(1_000_000)),
  kuitansi: zx.bool(),
  invoice_penjamin: zx.bool(),
  bukukan_biaya: zx.bool(),
}).strict();

router.put('/pengaturan', requirePermission('akuntansi.master'), validate({ body: pengaturanSchema }), async (req, res) => {
  await query(
    "INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES ('emeterai', ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)",
    [JSON.stringify(req.body), req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'akuntansi_pengaturan', entitasId: 'emeterai', data: req.body });
  return ok(res, await svc.pengaturan());
});

router.get('/status', requirePermission('emeterai.lihat', 'emeterai.kelola', 'kasir.lihat', 'penjamin.invoice'), async (req, res) => {
  const jenis = String(req.query.jenis ?? '');
  const refId = Number(req.query.ref_id);
  if (!['KUITANSI', 'INVOICE_PENJAMIN'].includes(jenis) || !Number.isSafeInteger(refId) || refId <= 0) throw BadRequest('Parameter jenis/ref_id tidak valid');
  if (jenis === 'KUITANSI') await svc.tandaiPembayaran(refId);
  return ok(res, await svc.statusDokumen(jenis, refId));
});

router.post('/sinkron', KELOLA, validate({ body: z.object({ dari: zx.date().optional() }).strict() }), async (req, res) => {
  const kuitansi = await svc.sinkronKuitansi(req.body.dari ?? null);
  const invoice = await svc.sinkronInvoice();
  return ok(res, { kuitansi, invoice });
});

router.get('/:id', LIHAT, async (req, res) => ok(res, await svc.getDokumen(paramId(req))));

router.get('/:id/pdf-asli', KELOLA, async (req, res) => {
  const d = await svc.getDokumen(paramId(req));
  const buf = await svc.pdfAsli(d);
  await audit(req, { aksi: 'PRINT', entitas: 'emeterai_dokumen', entitasId: d.id, data: { pdf: 'asli' } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${d.nomor_dokumen}.pdf"`);
  return res.send(buf);
});

router.get('/:id/pdf', LIHAT, async (req, res) => {
  const d = await svc.getDokumen(paramId(req));
  if (!d.lampiran_id) throw NotFound('PDF bermeterai');
  const row = await queryOne("SELECT * FROM lampiran WHERE id = ? AND entitas = 'emeterai_dokumen' AND entitas_id = ?", [d.lampiran_id, d.id]);
  if (!row) throw NotFound('PDF bermeterai');
  await audit(req, { aksi: 'PRINT', entitas: 'emeterai_dokumen', entitasId: d.id, data: { pdf: 'bermeterai' } });
  return streamFile(res, row);
});

router.post('/:id/proses', KELOLA, async (req, res) => {
  const id = paramId(req);
  const d = await svc.prosesIntegrasi(id, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'emeterai_dokumen', entitasId: id, data: { status: d.status, nomor_seri: d.nomor_seri, cara: 'INTEGRASI' } });
  return ok(res, d);
});

const manualSchema = z.object({
  nomor_seri: z.string({ error: 'Nomor seri meterai wajib diisi' }).trim().regex(/^[A-Za-z0-9._\-/]{6,40}$/, 'Nomor seri 6–40 karakter (huruf, angka, . _ - /)'),
  catatan: zx.optStr(255),
});

router.post('/:id/manual', KELOLA, makeUploader(['pdf'], 10), validate({ body: manualSchema }), async (req, res) => {
  const id = paramId(req);
  const d = await svc.catatManual(id, req.body, req.file ?? null, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'emeterai_dokumen', entitasId: id, data: { status: d.status, nomor_seri: d.nomor_seri, cara: 'MANUAL', pdf: Boolean(req.file) } });
  return ok(res, d);
});

router.post('/:id/batal', KELOLA, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const d = await svc.tandaiTidakPerlu(id, req.body.alasan, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'emeterai_dokumen', entitasId: id, data: { status: 'DIBATALKAN', alasan: req.body.alasan } });
  return ok(res, d);
});

// ---- Penanda otomatis dari kasir (setelah commit) ----
onEvent('pembayaran.dibuat', ({ pembayaranId }) =>
  svc.tandaiPembayaran(pembayaranId).catch((e) => {
    if (e.code !== 'ER_NO_SUCH_TABLE') console.error('[emeterai] penandaan kuitansi gagal:', e.message);
  }),
);
onEvent('pembayaran.batal', ({ pembayaranId }) =>
  svc.batalPembayaran(pembayaranId).catch((e) => {
    if (e.code !== 'ER_NO_SUCH_TABLE') console.error('[emeterai] pembatalan kuitansi gagal:', e.message);
  }),
);

export default { prefix: '/emeterai', router };
