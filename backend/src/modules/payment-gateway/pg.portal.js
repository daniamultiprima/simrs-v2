/**
 * PEMBAYARAN ONLINE DARI PORTAL PASIEN — dipasang di /api/v1/portal/pembayaran-online
 * (di dalam area sesi portal, karena cookie portal_session ber-path /api/v1/portal).
 *
 *   GET  /portal/pembayaran-online/opsi
 *   GET  /portal/pembayaran-online/tagihan/:id         transaksi online tagihan milik pasien
 *   POST /portal/pembayaran-online/tagihan/:id         { provider, metode } → QRIS / link (nominal = sisa)
 *   GET  /portal/pembayaran-online/transaksi/:id       status (cek ke provider bila masih menunggu)
 *   GET  /portal/pembayaran-online/transaksi/:id/qr    gambar QR (bila perlu)
 *   POST /portal/pembayaran-online/transaksi/:id/batal
 *
 * KEAMANAN: setiap akses memastikan tagihan MILIK pasien yang login (via kunjungan / resep).
 * Respons portal tidak memuat catatan internal, status mentah provider, maupun nama kasir.
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { buatSchema, createLimiter, kirimGambarQr } from './pg.shared.js';
import * as svc from './pg.service.js';

export const portalPembayaranRouter = Router();

/** Tagihan milik pasien? (FINAL/LUNAS saja yang tampil di portal) */
async function tagihanMilik(pasienId, tagihanId) {
  const t = await queryOne(
    `SELECT t.id FROM tagihan t LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN resep r ON r.id = t.resep_id
      WHERE t.id = ? AND (k.pasien_id = ? OR r.pasien_id = ?) AND t.status IN ('FINAL','LUNAS')`,
    [tagihanId, pasienId, pasienId],
  );
  if (!t) throw NotFound('Tagihan');
}

async function trxMilik(pasienId, trxId) {
  const trx = await svc.getTrx(trxId);
  await tagihanMilik(pasienId, trx.tagihan_id).catch(() => {
    throw NotFound('Transaksi pembayaran online');
  });
  return trx;
}

const reqLite = (req) => ({ ip: req.ip, id: req.id, user: null });

portalPembayaranRouter.get('/opsi', async (_req, res) => ok(res, await svc.opsi()));

portalPembayaranRouter.get('/tagihan/:id', async (req, res) => {
  const id = paramId(req);
  await tagihanMilik(req.portal.pasienId, id);
  const rows = await query(
    `SELECT po.*, b.no_kwitansi FROM pembayaran_online po LEFT JOIN pembayaran b ON b.id = po.pembayaran_id
      WHERE po.tagihan_id = ? ORDER BY po.id DESC LIMIT 10`,
    [id],
  );
  return ok(res, rows.map((t) => svc.publik(t)));
});

portalPembayaranRouter.post('/tagihan/:id', createLimiter, validate({ body: buatSchema }), async (req, res) => {
  const id = paramId(req);
  await tagihanMilik(req.portal.pasienId, id);
  const t = await svc.buatTransaksi({ tagihanId: id, provider: req.body.provider, metode: req.body.metode, sumber: 'PORTAL', pasienId: req.portal.pasienId, req: reqLite(req) });
  await audit(reqLite(req), { aksi: 'PORTAL_BAYAR', entitas: 'portal', entitasId: req.portal.pasienId, data: { tagihan_id: id, transaksi_id: t.id, provider: t.provider, metode: t.metode } });
  return ok(res, svc.publik(t));
});

portalPembayaranRouter.get('/transaksi/:id', async (req, res) => {
  const trx = await trxMilik(req.portal.pasienId, paramId(req));
  return ok(res, svc.publik(await svc.cekStatus(trx)));
});

portalPembayaranRouter.get('/transaksi/:id/qr', async (req, res) => kirimGambarQr(await trxMilik(req.portal.pasienId, paramId(req)), res));

portalPembayaranRouter.post('/transaksi/:id/batal', async (req, res) => {
  const trx = await trxMilik(req.portal.pasienId, paramId(req));
  // Pasien hanya boleh membatalkan transaksi yang ia buat sendiri dari portal.
  if (trx.sumber !== 'PORTAL' || trx.pasien_id !== req.portal.pasienId) throw NotFound('Transaksi pembayaran online');
  const t = await svc.batalkan(trx.id, { req: reqLite(req), alasan: 'Dibatalkan pasien (portal)' });
  return ok(res, svc.publik(t));
});
