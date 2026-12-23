/**
 * Bagian bersama rute kasir (module.js) & portal (pg.portal.js): skema, pembatas laju, proksi gambar QR.
 */
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { AppError, NotFound } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { getProvider } from './providers/index.js';

/** Batas pembuatan transaksi per pengguna (anti spam ke provider). */
export const createLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : `p:${req.portal?.pasienId ?? 'anon'}`),
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan pembayaran online. Tunggu sebentar.' } },
});

export const buatSchema = z.object({
  provider: z.enum(['MIDTRANS', 'XENDIT', 'STRIPE', 'SNAP_BI'], { error: 'Pilih penyedia pembayaran' }),
  metode: z.enum(['QRIS', 'LINK', 'VA'], { error: 'Pilih metode' }),
});

/** Gambar QR (Midtrans tanpa qr_string) diproksikan server → CSP frontend tidak perlu mengizinkan host provider. */
export async function kirimGambarQr(trx, res) {
  if (trx.status !== 'MENUNGGU' || !trx.qr_url || trx.qr_string) throw NotFound('Gambar QR');
  const adapter = getProvider(trx.provider);
  if (!adapter.ambilGambarQr) throw NotFound('Gambar QR');
  const img = await adapter.ambilGambarQr(await getIntegrasi(adapter.integrasi), trx);
  if (!img) throw new AppError(502, 'QR_TIDAK_TERSEDIA', 'Gambar QR belum dapat diambil dari penyedia pembayaran');
  res.setHeader('Content-Type', img.type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(img.buf);
}
