/**
 * KONTEKS REQUEST: nomor permintaan (X-Request-Id) & log peristiwa keamanan.
 *
 * - Setiap request mendapat `req.id` (diambil dari header X-Request-Id bila
 *   formatnya aman, atau dibuat acak). Nomor ini dikirim balik di header &
 *   di setiap respons error, sehingga keluhan pengguna ("muncul error kode
 *   abc123") mudah dilacak di log server.
 * - securityLog() menulis peristiwa keamanan terstruktur (JSON satu baris) ke
 *   console → mudah dikirim ke SIEM / log collector.
 */
import crypto from 'node:crypto';

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

// Batasi log yang sama (mis. 403 berulang) maksimal 1x per menit per kunci.
const lastLogged = new Map();

/**
 * Catat peristiwa keamanan (login gagal, 2FA, break-the-glass, akses ditolak, ...).
 * @param {string} event mis. 'LOGIN_GAGAL', 'AKSES_DITOLAK'
 * @param {import('express').Request|null} req
 * @param {Record<string, unknown>} [detail]
 * @param {{ throttleKey?: string }} [opt]
 */
export function securityLog(event, req, detail = {}, { throttleKey } = {}) {
  if (throttleKey) {
    const now = Date.now();
    const last = lastLogged.get(throttleKey) ?? 0;
    if (now - last < 60_000) return;
    lastLogged.set(throttleKey, now);
    if (lastLogged.size > 10_000) lastLogged.clear();
  }
  const line = {
    t: new Date().toISOString(),
    tipe: 'KEAMANAN',
    event,
    request_id: req?.id ?? null,
    pengguna_id: req?.user?.id ?? null,
    ip: req?.ip ?? null,
    method: req?.method,
    path: req?.originalUrl?.split('?')[0],
    ...detail,
  };
  console.warn(JSON.stringify(line));
  // Penerus (mis. SIEM, modules/keamanan/siem.js) — tidak boleh menggagalkan pemanggil.
  for (const fn of penerusKeamanan) {
    try {
      fn(line);
    } catch {
      /* penerus wajib menangani galatnya sendiri */
    }
  }
}

const penerusKeamanan = new Set();
/**
 * Daftarkan penerus peristiwa keamanan (dipanggil sinkron untuk setiap securityLog yang lolos
 * pembatas). Fungsi harus cepat & tidak melempar; kerja async dilakukan di latar.
 * @param {(line: Record<string, unknown>) => void} fn
 */
export function onSecurityLog(fn) {
  penerusKeamanan.add(fn);
  return () => penerusKeamanan.delete(fn);
}
