/**
 * PROTOKOL MESIN-KE-MESIN GRUP RS (N3-04) — tanda tangan HMAC-SHA256 per permintaan.
 *
 * Setiap anggota punya DUA kunci simetris (dibuat hub saat registrasi, rahasia 256-bit acak,
 * disimpan terenkripsi AES-256-GCM lewat core/vault.js di kedua sisi):
 *   - kunci HUB     (gh_…): hub menandatangani permintaan ke anggota; anggota memverifikasi.
 *   - kunci ANGGOTA (ga_…): anggota menandatangani permintaan ke hub; hub memverifikasi.
 * Kunci satu anggota TIDAK BISA dipakai untuk anggota lain (hub mencari kunci per anggota).
 *
 * Header permintaan:
 *   X-Grup-Kunci  ID kunci penanda tangan
 *   X-Grup-Waktu  detik UNIX (toleransi ±300 dtk)
 *   X-Grup-Nonce  32 heksa acak — sekali pakai per kunci (tabel grup_m2m_nonce, 10 menit)
 *   X-Grup-Tanda  heksa HMAC-SHA256(rahasia, string-tanda)
 * string-tanda = "SIMRS-GRUP-V1\n<METHOD>\n<path+query mulai /grup-rs/m2m/>\n<waktu>\n<nonce>\n<sha256(body kanonik)>"
 *   body kanonik = JSON dengan kunci diurutkan (core/audit.js canonicalJson); GET = string kosong.
 *   Path ditandatangani relatif terhadap /grup-rs/m2m sehingga reverse proxy yang menambah awalan
 *   (mis. /simrs/api/v1) tidak mematahkan tanda tangan, tetapi path & query tetap terlindungi.
 *
 * ASUMSI (tidak ada standar nasional pertukaran data antar-RS satu grup): skema ini mengikuti pola
 * HMAC permintaan yang lazim (AWS SigV4 disederhanakan / RFC 9421 secara konsep). Lalu lintas WAJIB
 * di atas HTTPS (mode PROD: assertUrlAman menolak http:// kecuali jaringan privat diizinkan).
 *
 * Klien keluar: timeout, tanpa mengikuti redirect (anti SSRF), batas ukuran respons, URL diperiksa
 * core/url-guard.js. SETIAP panggilan masuk & keluar dicatat di grup_m2m_log (tanpa body).
 */
import crypto from 'node:crypto';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { query } from '../../db/pool.js';
import { canonicalJson } from '../../core/audit.js';
import { AppError } from '../../core/errors.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { securityLog } from '../../middlewares/request-context.js';

export const VERSI_PROTOKOL = 'SIMRS-GRUP-V1';
export const TOLERANSI_DETIK = 300;
export const NONCE_MENIT = 10;
export const HEADER = { kunci: 'X-Grup-Kunci', waktu: 'X-Grup-Waktu', nonce: 'X-Grup-Nonce', tanda: 'X-Grup-Tanda' };
export const KUNCI_RE = /^g[ha]_[0-9a-f]{24}$/;
const NONCE_RE = /^[0-9a-f]{32}$/;
const TANDA_RE = /^[0-9a-f]{64}$/;
const MAKS_RESPON = 5 * 1024 * 1024;

const angkaEnv = (nama, bawaan) => {
  const n = Number(process.env[nama]);
  return Number.isInteger(n) && n > 0 ? n : bawaan;
};

// ---- Kunci -------------------------------------------------------------------------------
export const buatKunciId = (jenis) => `${jenis === 'hub' ? 'gh' : 'ga'}_${crypto.randomBytes(12).toString('hex')}`;
export const buatRahasia = () => crypto.randomBytes(32).toString('base64url');
/** Pasangan kunci dua arah baru untuk satu anggota. */
export const buatPasanganKunci = () => ({
  hub: { id: buatKunciId('hub'), secret: buatRahasia() },
  anggota: { id: buatKunciId('anggota'), secret: buatRahasia() },
});

/** Validasi bentuk objek rahasia hasil dekripsi. */
export function rahasiaValid(r) {
  const ok = (k, p) => k && typeof k === 'object' && KUNCI_RE.test(String(k.id)) && String(k.id).startsWith(p) && typeof k.secret === 'string' && k.secret.length >= 32;
  return Boolean(r && ok(r.hub, 'gh_') && ok(r.anggota, 'ga_'));
}

// ---- Tanda tangan (fungsi murni) ----------------------------------------------------------
export function hashBody(method, body) {
  const teks = ['GET', 'HEAD'].includes(String(method).toUpperCase()) ? '' : canonicalJson(body ?? {});
  return crypto.createHash('sha256').update(teks, 'utf8').digest('hex');
}

export function stringTanda({ method, path, waktu, nonce, bodyHash }) {
  return [VERSI_PROTOKOL, String(method).toUpperCase(), path, String(waktu), nonce, bodyHash].join('\n');
}

export function hitungTanda(secret, bagian) {
  return crypto.createHmac('sha256', String(secret)).update(stringTanda(bagian), 'utf8').digest('hex');
}

export function cocokTanda(secret, bagian, tanda) {
  if (!TANDA_RE.test(String(tanda ?? ''))) return false;
  return crypto.timingSafeEqual(Buffer.from(hitungTanda(secret, bagian), 'hex'), Buffer.from(tanda, 'hex'));
}

/** Header tanda tangan untuk satu permintaan keluar. */
export function headerTanda({ kunci, method, path, body, waktu = Math.floor(Date.now() / 1000), nonce = crypto.randomBytes(16).toString('hex') }) {
  const tanda = hitungTanda(kunci.secret, { method, path, waktu, nonce, bodyHash: hashBody(method, body) });
  return { [HEADER.kunci]: kunci.id, [HEADER.waktu]: String(waktu), [HEADER.nonce]: nonce, [HEADER.tanda]: tanda };
}

/** Path yang ditandatangani dari URL permintaan masuk (mulai /grup-rs/m2m/). */
export function pathM2M(originalUrl) {
  const s = String(originalUrl ?? '');
  const i = s.indexOf('/grup-rs/m2m/');
  return i >= 0 ? s.slice(i) : null;
}

// ---- Log ---------------------------------------------------------------------------------
const potong = (v, n) => (v == null ? null : String(v).slice(0, n));
/** Catat satu panggilan M2M (tidak pernah melempar; body tidak dicatat). */
export async function logM2M({ arah, mitraKode = null, kunciId = null, method, path, status = null, kodeGalat = null, pesan = null, durasiMs = null, ip = null, requestId = null }) {
  try {
    await query(
      `INSERT INTO grup_m2m_log (arah, mitra_kode, kunci_id, method, path, status_http, kode_galat, pesan, durasi_ms, ip, request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [arah, potong(mitraKode, 20), potong(kunciId, 40), potong(method, 8), potong(path, 200) ?? '-', status, potong(kodeGalat, 40), potong(pesan, 300),
        durasiMs == null ? null : Math.max(0, Math.round(durasiMs)), potong(ip, 45), potong(requestId, 64)],
    );
  } catch (err) {
    console.error('[grup_m2m_log] gagal:', err.message);
  }
}

// ---- Klien keluar ----------------------------------------------------------------------------
/**
 * Panggil endpoint M2M mitra. Mengembalikan `data` dari respons `{success:true,data}`.
 * Galat jaringan / timeout / respons gagal → AppError 502 GRUP_M2M_GAGAL (details: kode & status mitra).
 * @param {{ baseUrl:string, kunci:{id:string,secret:string}, method?:string, path:string, query?:Record<string,any>,
 *           body?:any, mitraKode?:string|null, timeoutMs?:number, izinkanPrivat?:boolean, requestId?:string|null }} o
 */
export async function panggilM2M({ baseUrl, kunci, method = 'GET', path, query: q, body, mitraKode = null, timeoutMs = 15_000, izinkanPrivat = false, requestId = null }) {
  const m = method.toUpperCase();
  const qs = q
    ? new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString()
    : '';
  const fullPath = `/grup-rs/m2m${path}${qs ? `?${qs}` : ''}`;
  const base = String(baseUrl ?? '').replace(/\/+$/, '');
  await assertUrlAman(base, { label: `URL API ${mitraKode ?? 'mitra grup'}`, mode: env.isProduction ? 'PROD' : 'DEV', izinkanPrivat });
  // Normalisasi body (buang undefined, tanggal → string) agar hash kanonik pengirim = penerima.
  const isi = m === 'GET' || m === 'HEAD' ? undefined : JSON.parse(JSON.stringify(body ?? {}));
  const headers = {
    ...headerTanda({ kunci, method: m, path: fullPath, body: isi }),
    Accept: 'application/json',
    'X-Requested-With': 'simrs',
    'User-Agent': 'simrs-grup-rs/1',
    ...(isi === undefined ? {} : { 'Content-Type': 'application/json' }),
  };
  const mulai = Date.now();
  let status = null;
  let kodeGalat = null;
  let pesan = null;
  try {
    let res;
    try {
      res = await fetch(base + fullPath, { method: m, headers, body: isi === undefined ? undefined : JSON.stringify(isi), redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      kodeGalat = err?.name === 'TimeoutError' ? 'TIMEOUT' : 'JARINGAN';
      pesan = kodeGalat === 'TIMEOUT' ? `Tidak ada jawaban dalam ${Math.round(timeoutMs / 1000)} detik` : String(err?.cause?.code ?? err?.message ?? 'galat jaringan');
      throw new AppError(502, 'GRUP_M2M_GAGAL', `Tidak dapat menghubungi ${mitraKode ?? 'mitra grup'}: ${pesan}`, { kode_mitra: kodeGalat, status_mitra: null });
    }
    status = res.status;
    const panjang = Number(res.headers.get('content-length') ?? 0);
    if (panjang > MAKS_RESPON) {
      kodeGalat = 'RESPON_BESAR';
      throw new AppError(502, 'GRUP_M2M_GAGAL', `Respons ${mitraKode ?? 'mitra'} terlalu besar`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAKS_RESPON) {
      kodeGalat = 'RESPON_BESAR';
      throw new AppError(502, 'GRUP_M2M_GAGAL', `Respons ${mitraKode ?? 'mitra'} terlalu besar`);
    }
    let json = null;
    try {
      json = JSON.parse(buf.toString('utf8'));
    } catch {
      json = null;
    }
    if (!res.ok || !json || json.success !== true) {
      kodeGalat = String(json?.error?.code ?? `HTTP_${res.status}`).slice(0, 40);
      pesan = String(json?.error?.message ?? (res.status >= 300 && res.status < 400 ? 'Pengalihan (redirect) ditolak' : `HTTP ${res.status}`)).slice(0, 300);
      throw new AppError(502, 'GRUP_M2M_GAGAL', `${mitraKode ?? 'Mitra grup'} menolak permintaan: ${pesan}`, { kode_mitra: kodeGalat, status_mitra: res.status });
    }
    return json.data;
  } finally {
    await logM2M({ arah: 'KELUAR', mitraKode, kunciId: kunci?.id, method: m, path: fullPath.split('?')[0], status, kodeGalat, pesan, durasiMs: Date.now() - mulai, requestId });
  }
}

// ---- Verifikasi masuk ------------------------------------------------------------------------
/** Batas laju per kunci (bawaan 300/menit, GRUP_RS_M2M_RATE_LIMIT) — kunci tak dikenal dihitung per IP. */
export const m2mLimiter = rateLimit({
  windowMs: 60_000,
  limit: angkaEnv('GRUP_RS_M2M_RATE_LIMIT', 300),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const k = String(req.get(HEADER.kunci) ?? '');
    return KUNCI_RE.test(k) ? `k:${k}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan M2M grup' } },
});

/** Catat setiap permintaan M2M masuk saat respons selesai (status akhir, mitra bila terverifikasi). */
export function logMasuk(req, res, next) {
  const mulai = Date.now();
  res.on('finish', () => {
    void logM2M({
      arah: 'MASUK',
      mitraKode: req.m2m?.mitraKode ?? null,
      kunciId: KUNCI_RE.test(String(req.get(HEADER.kunci) ?? '')) ? req.get(HEADER.kunci) : null,
      method: req.method,
      path: (pathM2M(req.originalUrl) ?? req.originalUrl).split('?')[0],
      status: res.statusCode,
      kodeGalat: req.grupGalat ?? null,
      durasiMs: Date.now() - mulai,
      ip: req.ip,
      requestId: req.id,
    });
  });
  next();
}

function tolak(req, kode, pesan) {
  req.grupGalat = kode;
  securityLog('GRUP_M2M_DITOLAK', req, { code: kode }, { throttleKey: `grup-m2m:${req.ip}:${kode}` });
  return new AppError(401, 'M2M_DITOLAK', pesan);
}

/**
 * Middleware verifikasi tanda tangan.
 * @param {(kunciId:string, req:any) => Promise<{ secret:string, mitraKode:string, [k:string]:any } | null>} cariKunci
 */
export function verifikasiM2M(cariKunci) {
  return async (req, _res, next) => {
    try {
      const kunciId = String(req.get(HEADER.kunci) ?? '');
      const waktu = String(req.get(HEADER.waktu) ?? '');
      const nonce = String(req.get(HEADER.nonce) ?? '');
      const tanda = String(req.get(HEADER.tanda) ?? '');
      if (!KUNCI_RE.test(kunciId) || !/^\d{9,11}$/.test(waktu) || !NONCE_RE.test(nonce) || !TANDA_RE.test(tanda)) {
        return next(tolak(req, 'HEADER_TIDAK_LENGKAP', 'Tanda tangan M2M tidak ada / tidak lengkap'));
      }
      if (Math.abs(Math.floor(Date.now() / 1000) - Number(waktu)) > TOLERANSI_DETIK) {
        return next(tolak(req, 'WAKTU', 'Waktu permintaan di luar toleransi (periksa sinkronisasi jam/NTP server)'));
      }
      const path = pathM2M(req.originalUrl);
      if (!path) return next(tolak(req, 'PATH', 'Path M2M tidak valid'));
      const ctx = await cariKunci(kunciId, req);
      if (!ctx) return next(tolak(req, 'KUNCI', 'Kunci M2M tidak dikenal, dicabut, atau tidak aktif'));
      const bodyHash = hashBody(req.method, req.method === 'GET' || req.method === 'HEAD' ? undefined : (req.body ?? {}));
      if (!cocokTanda(ctx.secret, { method: req.method, path, waktu, nonce, bodyHash }, tanda)) {
        return next(tolak(req, 'TANDA', 'Tanda tangan M2M tidak cocok'));
      }
      try {
        await query('INSERT INTO grup_m2m_nonce (kunci_id, nonce, kedaluwarsa_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))', [kunciId, nonce, NONCE_MENIT]);
      } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return next(tolak(req, 'REPLAY', 'Permintaan M2M sudah pernah dipakai (replay)'));
        throw err;
      }
      const { secret: _abaikan, ...lain } = ctx;
      req.m2m = { kunciId, ...lain };
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/** Bersihkan nonce kedaluwarsa (dipanggil pekerja). */
export async function bersihkanNonce() {
  const r = await query('DELETE FROM grup_m2m_nonce WHERE kedaluwarsa_at < NOW() LIMIT 5000');
  return r.affectedRows ?? 0;
}
