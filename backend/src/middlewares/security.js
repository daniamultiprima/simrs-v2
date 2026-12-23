/**
 * Middleware keamanan tambahan.
 */
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { BadRequest, Forbidden } from '../core/errors.js';

/**
 * Perlindungan CSRF sederhana namun efektif:
 * setiap request yang MENGUBAH data (POST/PUT/PATCH/DELETE) wajib membawa
 * header `X-Requested-With: simrs`. Form jahat dari situs lain tidak bisa
 * menambahkan header kustom tanpa izin CORS, sehingga cookie login korban
 * tidak bisa disalahgunakan. Ditambah cookie SameSite=Lax.
 */
export function csrfGuard(req, _res, next) {
  const safe = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  if (safe) return next();
  // WS RS dipanggil server BPJS (bukan browser) & diautentikasi token header
  // x-token — tidak memakai cookie, jadi tidak rentan CSRF.
  if (req.path.startsWith('/bpjs/ws-rs/')) return next();
  // LIS (alat lab) juga mesin-ke-mesin: diautentikasi tanda tangan HMAC per
  // request (modules/lis/module.js), tanpa cookie → tidak rentan CSRF.
  if (req.path === '/lis/hasil') return next();
  // Webhook payment gateway (Midtrans/Xendit/Stripe) dipanggil server provider, tanpa cookie;
  // diautentikasi tanda tangan / token per request (modules/payment-gateway).
  if (req.path.startsWith('/payment-gateway/webhook/')) return next();
  // Webhook WhatsApp (Cloud API Meta / gateway) — mesin-ke-mesin, tanpa cookie; diautentikasi
  // tanda tangan X-Hub-Signature-256 / token header per request (modules/notifikasi/wa.routes.js).
  if (req.path === '/notifikasi/wa/webhook' || req.path === '/notifikasi/wa/gateway-masuk') return next();
  // Webhook TPA / asuransi (modules/tpa) — mesin-ke-mesin, tanpa cookie; diautentikasi HMAC per request.
  if (req.path.startsWith('/tpa/webhook/')) return next();
  // Event nurse call (modules/perangkat) — mesin-ke-mesin, tanpa cookie; diautentikasi token (+ HMAC) per request.
  if (req.path === '/perangkat/nurse-call/event') return next();
  // Token OAuth2 klien API FHIR (mesin-ke-mesin, RFC 6749 client_credentials): diautentikasi
  // client_id + secret per request, tanpa cookie → tidak rentan CSRF (modules/fhir).
  if (req.path === '/fhir/oauth/token') return next();
  if (req.get('x-requested-with') !== 'simrs') {
    return next(Forbidden('Permintaan ditolak (header keamanan tidak ada)'));
  }
  next();
}

/** Batasi percobaan login: 10 kali / 15 menit per IP (mencegah brute force). */
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak percobaan login. Coba lagi 15 menit lagi.' } },
});

/** Batas umum API: 600 request / menit per IP (cukup longgar untuk pemakaian normal). */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.isProduction ? 600 : 5000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan, perlambat sedikit.' } },
});

/**
 * Tolak body JSON yang terlalu dalam / terlalu banyak elemen (cegah DoS lewat
 * objek bersarang ribuan tingkat yang membebani validasi & JSON.stringify).
 */
export function jsonShapeGuard(req, _res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object') return next();
  const MAX_DEPTH = 20;
  const MAX_NODES = 50_000;
  let nodes = 0;
  const stack = [[body, 1]];
  while (stack.length) {
    const [v, d] = stack.pop();
    if (d > MAX_DEPTH) return next(BadRequest('Struktur data terlalu dalam'));
    for (const child of Object.values(v)) {
      nodes += 1;
      if (nodes > MAX_NODES) return next(BadRequest('Data terlalu banyak elemen'));
      if (child && typeof child === 'object') stack.push([child, d + 1]);
    }
  }
  next();
}

// ---- Batas laju PER PENGGUNA (di samping batas per IP) -----------------------
// Banyak komputer RS memakai satu IP publik (NAT), jadi batas per IP saja kurang
// adil sekaligus kurang aman. Batas ini menghitung per akun yang login.
const PER_USER_LIMIT = env.isProduction ? 1200 : 10_000;
const userHits = new Map();

/** @returns {boolean} true bila masih di bawah batas. */
export function hitUserLimit(userId) {
  const now = Date.now();
  const win = Math.floor(now / 60_000);
  const cur = userHits.get(userId);
  if (!cur || cur.win !== win) {
    userHits.set(userId, { win, n: 1 });
    if (userHits.size > 50_000) userHits.clear();
    return true;
  }
  cur.n += 1;
  return cur.n <= PER_USER_LIMIT;
}
