/**
 * REGISTRI ADAPTER PAYMENT GATEWAY.
 *
 * Setiap adapter memakai antarmuka yang sama:
 *   kode, integrasi (kode INTEGRASI_DEF), nama
 *   metode(cfg)                          → ['QRIS','LINK'] yang diaktifkan Super Admin
 *   createPayment(cfg, p, ctx)          → { refProvider, qrString, qrUrl, redirectUrl, vaNomor?, vaBank?, statusProvider, kedaluwarsa? }
 *   getStatus(cfg, trx, ctx)            → { status, statusProvider, jumlah, mataUang, saluran, refProvider, refProvider2?, dibayarAt }
 *   verifyWebhook(cfg, { rawBody, headers }) → { orderId, refProvider, event, body }   (lempar 401 bila palsu)
 *   cancel(cfg, trx, ctx)               → { ok, statusProvider?, pesan? }
 *   test(cfg, ctx)                      → { ok, pesan }      (tombol "Uji koneksi")
 *
 * status SIMRS: MENUNGGU | DIBAYAR | KEDALUWARSA | DIBATALKAN | GAGAL | REFUND (khusus hasil cek provider)
 */
import { midtrans } from './midtrans.js';
import { xendit } from './xendit.js';
import { stripe } from './stripe.js';
import { snapBi } from './snap-bi.js';

// SNAP_BI: bank host-to-host standar SNAP Bank Indonesia (VA & QRIS) — notifikasi lewat snap.webhook.js.
export const PROVIDERS = { MIDTRANS: midtrans, XENDIT: xendit, STRIPE: stripe, SNAP_BI: snapBi };

/** Nama provider di URL webhook: /payment-gateway/webhook/<nama>. */
export const WEBHOOK_PROVIDER = { midtrans: 'MIDTRANS', xendit: 'XENDIT', stripe: 'STRIPE' };

export function getProvider(kode) {
  return Object.hasOwn(PROVIDERS, kode) ? PROVIDERS[kode] : null;
}
