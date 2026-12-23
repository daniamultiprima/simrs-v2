/**
 * OTENTIKASI KLIEN API FHIR (mesin-ke-mesin) — fungsi murni + middleware.
 *
 *  - Secret klien: 32 byte acak (base64url, 43 karakter). Disimpan sebagai
 *    HMAC-SHA256(pepper, secret) — pepper diturunkan dari APP_KEY (HKDF), jadi dump
 *    database saja tidak cukup untuk menebak/memverifikasi secret. Secret berentropi
 *    256-bit sehingga hash cepat (HMAC) aman (tidak bisa di-brute force seperti password).
 *  - Token akses: JWT HS256, umur 15 menit, kunci HKDF(APP_KEY, "simrs-fhir-token") —
 *    BERBEDA dari kunci JWT sesi pengguna (token sesi tidak bisa dipakai di FHIR & sebaliknya).
 *    Klaim: iss/aud tetap, sub = client_id, scope, jti, iat, exp.
 *    Token yang terbit sebelum `token_berlaku_sejak` klien (rotasi secret / cabut) ditolak.
 *  - API key alternatif: header `X-API-Key: <client_id>.<secret>`.
 *  - ID resource opak: AES-256 satu blok (PRP deterministik) atas [tag tipe | 7 byte nol | id 8 byte]
 *    → 32 heksa. Tidak membocorkan nomor urut internal; nilai yang diubah gagal didekripsi
 *    (byte nol / tag tidak cocok) → 404. Stabil selama APP_KEY tidak berubah.
 *
 * Scope mengikuti SMART App Launch v2 "system scopes"
 * (https://hl7.org/fhir/smart-app-launch/scopes-and-launch-context.html):
 *   system/<Resource>.read (setara .rs di v2), system/*.read hanya bila diberikan eksplisit,
 *   ditambah scope khusus SIMRS: simrs/pasien-rahasia.read, simrs/identitas-lengkap.read &
 *   simrs/pdq-demografi.read (pencarian demografi IHE PDQm — paket G3/N3-18).
 */
import crypto from 'node:crypto';
import net from 'node:net';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { queryOne } from '../../db/pool.js';

const derive = (info) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(env.APP_KEY, 'utf8'), Buffer.from('simrs-fhir-v1'), Buffer.from(info), 32));
const PEPPER = derive('simrs-fhir-secret');
const TOKEN_KEY = derive('simrs-fhir-token');
const ID_KEY = derive('simrs-fhir-id');

export const TOKEN_TTL_DETIK = 15 * 60;
export const TOKEN_ISS = 'simrs-v2';
export const TOKEN_AUD = 'simrs-fhir-r4';

// ---- Scope ---------------------------------------------------------------------
export const RESOURCE_SCOPES = ['Patient', 'Encounter', 'Composition', 'DocumentReference', 'List'];
/** Katalog scope yang boleh diberikan (dipakai validasi & UI admin). */
export const SCOPE_KATALOG = [
  { scope: 'system/Patient.read', label: 'Baca data induk pasien (Patient)' },
  { scope: 'system/Encounter.read', label: 'Baca kunjungan (Encounter)' },
  { scope: 'system/Composition.read', label: 'Baca resume medis (Composition)' },
  { scope: 'system/DocumentReference.read', label: 'Baca dokumen & berkas (DocumentReference, Binary) — IHE MHD ITI-67/68' },
  { scope: 'system/List.read', label: 'Baca folder dokumen per kunjungan (List — IHE MHD ITI-66)' },
  { scope: 'system/*.read', label: 'SEMUA resource di atas (wildcard — berikan hanya bila perlu)' },
  { scope: 'simrs/identitas-lengkap.read', label: 'Identitas lengkap: NIK, No. BPJS, telepon, email, alamat' },
  { scope: 'simrs/pasien-rahasia.read', label: 'Pasien yang ditandai RAHASIA/VIP (default: tersembunyi)' },
  { scope: 'simrs/pdq-demografi.read', label: 'Pencarian demografi pasien (IHE PDQm: nama + tanggal lahir, telepon/email, nama ibu)' },
];
const SCOPE_VALID = new Set(SCOPE_KATALOG.map((s) => s.scope));

/** Normalisasi satu scope: SMART v2 ".rs" / ".r" → ".read". Kembalikan null bila tidak dikenal. */
export function normalScope(s) {
  const m = /^(system)\/([A-Za-z*]+)\.(read|rs|r|s)$/.exec(String(s ?? '').trim());
  const out = m ? `${m[1]}/${m[2]}.read` : String(s ?? '').trim();
  return SCOPE_VALID.has(out) ? out : null;
}

/** Parse string scope (pisah spasi) → daftar unik ter-normalisasi; scope tak dikenal dikembalikan di `salah`. */
export function parseScopes(str) {
  const benar = [];
  const salah = [];
  for (const raw of String(str ?? '').split(/\s+/).filter(Boolean)) {
    const n = normalScope(raw);
    if (n) {
      if (!benar.includes(n)) benar.push(n);
    } else salah.push(raw);
  }
  return { benar, salah };
}

/** Apakah himpunan scope `dimiliki` mencakup scope `butuh` (wildcard system/*.read mencakup resource). */
export function punyaScope(dimiliki, butuh) {
  const set = new Set(dimiliki ?? []);
  if (set.has(butuh)) return true;
  return /^system\/[A-Za-z]+\.read$/.test(butuh) && set.has('system/*.read');
}

/**
 * Scope token = permintaan klien ∩ izin klien. Permintaan kosong → semua izin klien.
 * @returns {{ scopes: string[] } | { error: string }}
 */
export function sempitkanScope(diizinkan, diminta) {
  if (!diminta || !String(diminta).trim()) return { scopes: [...diizinkan] };
  const { benar, salah } = parseScopes(diminta);
  if (salah.length) return { error: `Scope tidak dikenal: ${salah.join(' ')}` };
  const tolak = benar.filter((s) => !punyaScope(diizinkan, s));
  if (tolak.length) return { error: `Scope melebihi izin klien: ${tolak.join(' ')}` };
  return { scopes: benar };
}

// ---- Secret ----------------------------------------------------------------------
export const hashSecret = (secret) => crypto.createHmac('sha256', PEPPER).update(String(secret), 'utf8').digest('hex');
export function cocokSecret(secret, hash) {
  if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/.test(String(hash ?? ''))) return false;
  return crypto.timingSafeEqual(Buffer.from(hashSecret(secret), 'hex'), Buffer.from(hash, 'hex'));
}
export const buatSecret = () => crypto.randomBytes(32).toString('base64url');
export const buatClientId = () => `fhc_${crypto.randomBytes(12).toString('hex')}`;
export const CLIENT_ID_RE = /^fhc_[0-9a-f]{24}$/;

// ---- ID opak ---------------------------------------------------------------------
const TAG = { Patient: 0x50, Encounter: 0x45, Composition: 0x43, DocumentReference: 0x44, Binary: 0x42, DocTte: 0x54, List: 0x4c };

/** ID internal → ID FHIR opak (32 heksa). `tipe` = kunci TAG. */
export function idOpak(tipe, id) {
  const blok = Buffer.alloc(16);
  blok[0] = TAG[tipe];
  blok.writeBigUInt64BE(BigInt(id), 8);
  const c = crypto.createCipheriv('aes-256-ecb', ID_KEY, null);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(blok), c.final()]).toString('hex');
}

/** ID FHIR opak → ID internal (null bila tidak valid / tipe lain). `tipe` boleh array. */
export function idInternal(tipe, opak) {
  if (!/^[0-9a-f]{32}$/.test(String(opak ?? ''))) return null;
  const d = crypto.createDecipheriv('aes-256-ecb', ID_KEY, null);
  d.setAutoPadding(false);
  const blok = Buffer.concat([d.update(Buffer.from(opak, 'hex')), d.final()]);
  if (blok.subarray(1, 8).some((b) => b !== 0)) return null;
  const tipes = Array.isArray(tipe) ? tipe : [tipe];
  const cocok = tipes.find((t) => TAG[t] === blok[0]);
  if (!cocok) return null;
  const id = Number(blok.readBigUInt64BE(8));
  return Number.isSafeInteger(id) && id > 0 ? (Array.isArray(tipe) ? { tipe: cocok, id } : id) : null;
}

/**
 * UUID stabil & tidak dapat ditebak untuk entryUUID/uniqueId IHE MHD (urn:uuid) — HMAC-SHA256 (kunci
 * turunan APP_KEY) atas tipe + ID internal, diformat sebagai UUID versi 8 (RFC 9562, "custom").
 */
const UUID_KEY = derive('simrs-fhir-uuid');
export function uuidOpak(tipe, id) {
  const h = crypto.createHmac('sha256', UUID_KEY).update(`${tipe}:${id}`).digest().subarray(0, 16);
  h[6] = (h[6] & 0x0f) | 0x80; // versi 8
  h[8] = (h[8] & 0x3f) | 0x80; // varian RFC 4122/9562
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// ---- Token -----------------------------------------------------------------------
export function terbitkanToken(klien, scopes) {
  const jti = crypto.randomUUID();
  const token = jwt.sign({ scope: scopes.join(' '), cid: klien.id }, TOKEN_KEY, {
    algorithm: 'HS256', expiresIn: TOKEN_TTL_DETIK, issuer: TOKEN_ISS, audience: TOKEN_AUD, subject: klien.client_id, jwtid: jti,
  });
  return { token, jti };
}

export function verifikasiToken(token) {
  try {
    return jwt.verify(token, TOKEN_KEY, { algorithms: ['HS256'], issuer: TOKEN_ISS, audience: TOKEN_AUD });
  } catch {
    return null;
  }
}

// ---- IP allowlist ------------------------------------------------------------------
const ipNormal = (ip) => String(ip ?? '').replace(/^::ffff:/i, '');
/** Cocokkan IP ke daftar IP/CIDR IPv4 (atau IPv6 persis). Daftar kosong = semua boleh. */
export function ipDiizinkan(ip, daftar) {
  if (!Array.isArray(daftar) || !daftar.length) return true;
  const v = ipNormal(ip);
  for (const aturan of daftar) {
    const [base, bitsRaw] = String(aturan).split('/');
    if (!bitsRaw) {
      if (ipNormal(base) === v) return true;
      continue;
    }
    if (!net.isIPv4(base) || !net.isIPv4(v)) continue;
    const bits = Number(bitsRaw);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) continue;
    const toInt = (a) => a.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if ((toInt(base) & mask) === (toInt(v) & mask)) return true;
  }
  return false;
}
/** Validasi satu entri IP/CIDR untuk form admin. */
export function ipValid(s) {
  const [base, bits] = String(s ?? '').trim().split('/');
  if (net.isIPv4(base)) return bits === undefined || (/^\d{1,2}$/.test(bits) && Number(bits) <= 32);
  return net.isIPv6(base) && bits === undefined;
}

// ---- Muat klien (cache singkat) ----------------------------------------------------------
const cache = new Map();
const TTL = 15_000;
export function lupakanKlien(clientId) {
  if (clientId) cache.delete(clientId);
  else cache.clear();
}

export async function muatKlien(clientId) {
  if (!CLIENT_ID_RE.test(String(clientId ?? ''))) return null;
  const hit = cache.get(clientId);
  if (hit && hit.exp > Date.now()) return hit.val;
  const row = await queryOne(
    `SELECT id, client_id, secret_hash, nama, scopes, ip_izin, aktif, dicabut_at,
            kedaluwarsa_at, kedaluwarsa_at IS NOT NULL AND kedaluwarsa_at <= NOW() AS kedaluwarsa,
            UNIX_TIMESTAMP(token_berlaku_sejak) AS berlaku_sejak
       FROM fhir_api_klien WHERE client_id = ?`,
    [clientId],
  );
  const val = row
    ? {
        ...row,
        scopes: Array.isArray(row.scopes) ? row.scopes : JSON.parse(row.scopes ?? '[]'),
        ip_izin: row.ip_izin ? (Array.isArray(row.ip_izin) ? row.ip_izin : JSON.parse(row.ip_izin)) : [],
        berlaku_sejak: Number(row.berlaku_sejak ?? 0),
      }
    : null;
  cache.set(clientId, { val, exp: Date.now() + TTL });
  return val;
}

/** Alasan klien tidak boleh dipakai (null = boleh). */
export function alasanKlienDitolak(k, ip) {
  if (!k) return 'Klien tidak dikenal';
  if (!k.aktif || k.dicabut_at) return 'Klien tidak aktif / dicabut';
  if (Number(k.kedaluwarsa)) return 'Klien kedaluwarsa';
  if (!ipDiizinkan(ip, k.ip_izin)) return 'Alamat IP tidak diizinkan untuk klien ini';
  return null;
}
