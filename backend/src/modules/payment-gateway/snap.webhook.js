/**
 * NOTIFIKASI BANK → SIMRS STANDAR SNAP BI (N3-11). Dipasang di /api/v1/payment-gateway/webhook/snap
 * (publik: tanpa cookie & tanpa header CSRF; body mentah disimpan app.js untuk verifikasi tanda tangan).
 *
 *   POST /v1.0/access-token/b2b          bank meminta token akses ke SIMRS:
 *        X-CLIENT-KEY = callback_client_id, X-TIMESTAMP ±5 menit,
 *        X-SIGNATURE = SHA256withRSA(kunci privat BANK, clientKey|timestamp) diverifikasi kunci publik bank.
 *        → token acak 15 menit (disimpan HASH SHA-256, tidak pernah plaintext).
 *   POST /v1.0/transfer-va/payment       notifikasi pembayaran VA (layanan 25)
 *   POST /v1.0/qr/qr-mpm-notify          notifikasi pembayaran QRIS MPM (layanan 52)
 *        Authorization: Bearer <token SIMRS>, X-SIGNATURE = HMAC_SHA512(callback_client_secret,
 *        POST:<path>:<token>:<sha256(minify(body))>:<timestamp>), X-EXTERNAL-ID unik per mitra per hari
 *        (duplikat → 409), X-PARTNER-ID dicocokkan bila dikonfigurasi.
 *        Isi notifikasi TIDAK dipercaya: transaksi dicari, status & nominal resmi diambil ulang dari API
 *        status bank, lalu terapkanStatus() (idempoten, nominal wajib sama) → jalur kasir yang sama.
 * Respons memakai format SNAP: { responseCode: <HTTP><layanan><kasus>, responseMessage }.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { query, queryOne } from '../../db/pool.js';
import { getIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { formatDate } from '../../utils/date.js';
import { POLA_ORDER } from './pg.core.js';
import * as svc from './pg.service.js';
import { KODE, snapBi } from './providers/snap-bi.js';
import { samaAman, signSimetris, timestampSah, verifyAsimetris, waktuSnap } from './providers/snap.crypto.js';

export const snapRouter = Router();
const PREFIX = '/api/v1/payment-gateway/webhook/snap';
const TOKEN_DETIK = 900;

snapRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ responseCode: '4290000', responseMessage: 'Too Many Requests' }),
  }),
);

function kirim(res, http, layanan, kasus, pesan, extra = {}) {
  res.setHeader('X-TIMESTAMP', waktuSnap());
  res.setHeader('Cache-Control', 'no-store');
  return res.status(http).json({ responseCode: `${http}${layanan}${String(kasus).padStart(2, '0')}`, responseMessage: pesan, ...extra });
}

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

async function log(req, mulai, statusHttp, pesan, kodeRespon) {
  // Tanpa header tanda tangan/token & tanpa body (berisi data pembayaran).
  await logIntegrasi({ kode: KODE, arah: 'MASUK', method: 'POST', endpoint: req.originalUrl, statusHttp, kodeRespon, pesan: `${pesan} (IP ${req.ip})`.slice(0, 480), durasiMs: Date.now() - mulai });
}

function bodyMentah(req) {
  return Buffer.isBuffer(req.rawBody) ? req.rawBody : null;
}

// ---------------------------------------------------------------------------
// Token B2B untuk bank
// ---------------------------------------------------------------------------
snapRouter.post('/v1.0/access-token/b2b', async (req, res) => {
  const mulai = Date.now();
  const cfg = await getIntegrasi(KODE);
  if (!cfg.aktif) return kirim(res, 503, '73', 0, 'Service Unavailable');
  const clientKey = req.get('x-client-key');
  const ts = req.get('x-timestamp');
  const tanda = req.get('x-signature');
  const kunciPublik = cfg.rahasia?.bank_public_key;
  const harapan = String(cfg.konfigurasi?.callback_client_id ?? '');
  if (!kunciPublik || !harapan) {
    await log(req, mulai, 503, 'Token ditolak: kunci publik / client id bank belum dikonfigurasi');
    return kirim(res, 503, '73', 0, 'Service Unavailable');
  }
  if (!clientKey || !samaAman(clientKey, harapan)) {
    await log(req, mulai, 401, 'Token ditolak: X-CLIENT-KEY tidak dikenal');
    return kirim(res, 401, '73', 0, 'Unauthorized. Unknown client');
  }
  if (!timestampSah(ts)) {
    await log(req, mulai, 401, 'Token ditolak: X-TIMESTAMP tidak valid / di luar toleransi');
    return kirim(res, 401, '73', 0, 'Unauthorized. Invalid timestamp');
  }
  if (!verifyAsimetris(kunciPublik, `${clientKey}|${ts}`, tanda)) {
    await log(req, mulai, 401, 'Token ditolak: tanda tangan asimetris tidak sah');
    return kirim(res, 401, '73', 0, 'Unauthorized. Signature');
  }
  if (req.body?.grantType !== 'client_credentials') return kirim(res, 400, '73', 2, 'Invalid Mandatory Field grantType');
  const token = crypto.randomBytes(32).toString('base64url');
  await query('INSERT INTO snap_token (token_hash, client_key, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))', [hashToken(token), clientKey.slice(0, 100), TOKEN_DETIK]);
  await query('DELETE FROM snap_token WHERE expires_at < NOW() - INTERVAL 1 DAY');
  await log(req, mulai, 200, 'Token B2B diterbitkan untuk bank', '2007300');
  return kirim(res, 200, '73', 0, 'Successful', { accessToken: token, tokenType: 'Bearer', expiresIn: String(TOKEN_DETIK) });
});

// ---------------------------------------------------------------------------
// Verifikasi permintaan layanan (bersama untuk VA & QRIS)
// ---------------------------------------------------------------------------
async function verifikasiLayanan(req, cfg, layanan) {
  const raw = bodyMentah(req);
  if (!raw || !raw.length) return { gagal: [415, 0, 'Unsupported Media Type'] };
  if (raw.length > 64 * 1024) return { gagal: [413, 0, 'Payload Too Large'] };
  const auth = String(req.get('authorization') ?? '');
  const token = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
  if (!token) return { gagal: [401, 0, 'Unauthorized. Missing token'] };
  const t = await queryOne('SELECT id FROM snap_token WHERE token_hash = ? AND expires_at > NOW()', [hashToken(token)]);
  if (!t) return { gagal: [401, 1, 'Invalid Token (B2B)'] };
  const ts = req.get('x-timestamp');
  if (!timestampSah(ts)) return { gagal: [401, 0, 'Unauthorized. Invalid timestamp'] };
  const secret = cfg.rahasia?.callback_client_secret;
  if (!secret) return { gagal: [503, 0, 'Service Unavailable'] };
  const tanda = req.get('x-signature');
  // EndpointUrl yang dipakai bank bisa relatif terhadap URL notifikasi terdaftar (/v1.0/...) atau path lengkap.
  const pathLengkap = req.originalUrl;
  const pathRelatif = pathLengkap.startsWith(PREFIX) ? pathLengkap.slice(PREFIX.length) : pathLengkap;
  const cocok = [pathRelatif, pathLengkap].some((path) => samaAman(signSimetris(secret, { method: 'POST', path, token, body: raw, timestamp: ts }), tanda));
  if (!cocok) return { gagal: [401, 0, 'Unauthorized. Signature'] };
  const partner = String(req.get('x-partner-id') ?? '');
  const harusPartner = String(cfg.konfigurasi?.callback_partner_id ?? '').trim();
  if (!partner || (harusPartner && !samaAman(partner, harusPartner))) return { gagal: [401, 0, 'Unauthorized. Unknown partner'] };
  const ext = String(req.get('x-external-id') ?? '');
  if (!/^\d{1,36}$/.test(ext)) return { gagal: [400, 2, 'Invalid Mandatory Field X-EXTERNAL-ID'] };
  if (!req.get('channel-id')) return { gagal: [400, 2, 'Invalid Mandatory Field CHANNEL-ID'] };
  // Idempotensi SNAP: X-EXTERNAL-ID yang sama dalam hari yang sama → 409.
  const ins = await query('INSERT IGNORE INTO snap_external_id (partner_id, external_id, tanggal, layanan) VALUES (?, ?, ?, ?)', [partner.slice(0, 64), ext, formatDate(), layanan]);
  if (!ins.affectedRows) return { gagal: [409, 0, 'Conflict'] };
  return { partner, ext };
}

async function proses(req, res, { layanan, cariTrx, balasan }) {
  const mulai = Date.now();
  const cfg = await getIntegrasi(KODE);
  if (!cfg.aktif) return kirim(res, 503, layanan, 0, 'Service Unavailable');
  const v = await verifikasiLayanan(req, cfg, layanan);
  if (v.gagal) {
    await log(req, mulai, v.gagal[0], `Notifikasi ditolak: ${v.gagal[2]}`);
    return kirim(res, v.gagal[0], layanan, v.gagal[1], v.gagal[2]);
  }
  const body = req.body ?? {};
  const trx = await cariTrx(body);
  if (!trx) {
    await log(req, mulai, 404, 'Notifikasi tanpa transaksi SIMRS yang cocok');
    return kirim(res, 404, layanan, layanan === '25' ? 12 : 1, layanan === '25' ? 'Invalid Bill/Virtual Account [Not Found]' : 'Transaction Not Found');
  }
  let hasil = null;
  try {
    // DEFENSE IN DEPTH: status & nominal resmi diambil dari API status bank.
    const h = await snapBi.getStatus(cfg, trx, { log: (e) => logIntegrasi(e) });
    hasil = await svc.terapkanStatus(trx.id, h, { sumber: 'WEBHOOK', webhook: body, req: { ip: req.ip, id: req.id, user: null } });
  } catch (err) {
    // Status belum dapat dipastikan: notifikasi diakui; pekerja latar (rekonsiliasiBerkala) akan mengecek ulang.
    await log(req, mulai, 200, `${trx.order_id}: cek status gagal (${err.message}) — dicek ulang pekerja latar`, 'TUNDA');
    return kirim(res, 200, layanan, 0, 'Successful', balasan(body, trx));
  }
  await log(req, mulai, 200, `${trx.order_id}: notifikasi → ${hasil.status}${hasil.alasan ? ` (${hasil.alasan})` : ''}`, hasil.aksi);
  return kirim(res, 200, layanan, 0, 'Successful', balasan(body, trx));
}

snapRouter.post('/v1.0/transfer-va/payment', (req, res) =>
  proses(req, res, {
    layanan: '25',
    cariTrx: async (b) => {
      if (typeof b.trxId === 'string' && POLA_ORDER.test(b.trxId)) {
        const t = await queryOne("SELECT * FROM pembayaran_online WHERE order_id = ? AND provider = 'SNAP_BI' AND metode = 'VA'", [b.trxId]);
        if (t) return t;
      }
      const nomor = String(b.virtualAccountNo ?? '').replace(/\s+/g, '');
      if (!/^\d{6,30}$/.test(nomor)) return null;
      return queryOne("SELECT * FROM pembayaran_online WHERE provider = 'SNAP_BI' AND metode = 'VA' AND va_nomor = ? ORDER BY id DESC LIMIT 1", [nomor]);
    },
    balasan: (b) => ({
      virtualAccountData: {
        partnerServiceId: b.partnerServiceId,
        customerNo: b.customerNo,
        virtualAccountNo: b.virtualAccountNo,
        virtualAccountName: b.virtualAccountName,
        paymentRequestId: b.paymentRequestId,
        paidAmount: b.paidAmount,
        paymentFlagStatus: '00',
        paymentFlagReason: { english: 'Success', indonesia: 'Sukses' },
      },
    }),
  }),
);

snapRouter.post('/v1.0/qr/qr-mpm-notify', (req, res) =>
  proses(req, res, {
    layanan: '52',
    cariTrx: async (b) => {
      if (typeof b.originalPartnerReferenceNo === 'string' && POLA_ORDER.test(b.originalPartnerReferenceNo)) {
        const t = await queryOne("SELECT * FROM pembayaran_online WHERE order_id = ? AND provider = 'SNAP_BI' AND metode = 'QRIS'", [b.originalPartnerReferenceNo]);
        if (t) return t;
      }
      if (typeof b.originalReferenceNo === 'string' && b.originalReferenceNo) {
        return queryOne("SELECT * FROM pembayaran_online WHERE provider = 'SNAP_BI' AND ref_provider = ?", [b.originalReferenceNo.slice(0, 100)]);
      }
      return null;
    },
    balasan: () => ({}),
  }),
);

// Layanan SNAP lain tidak didukung.
snapRouter.use((req, res) => kirim(res, 404, '00', 0, 'Not Found'));
