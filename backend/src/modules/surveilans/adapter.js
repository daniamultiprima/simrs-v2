/**
 * ADAPTER HTTP GENERIK untuk aplikasi program Kemenkes (SITB, SIHA, SKDR, MPDN).
 *
 * Status: ADAPTER SIAP, MENUNGGU SPESIFIKASI/PKS. Aplikasi program belum menerbitkan
 * spesifikasi API publik untuk SIMRS; begitu RS menerima juknis bridging (endpoint &
 * cara autentikasi), cukup isi Base URL, path, jenis autentikasi & token di Konsol
 * Super Admin → Integrasi. Bila format resminya berbeda dari payload netral SIMRS,
 * tambahkan pemetaan pada `PEMETAAN[kode]` di bawah (satu fungsi per program).
 *
 * Keamanan:
 *  - kredensial hanya dari vault integrasi; tidak pernah ditulis ke log
 *  - integrasi_log hanya menyimpan RINGKASAN permintaan (program, id lokal, kode ICD) —
 *    bukan NIK/nama/status HIV (data sangat sensitif, UU 27/2022 PDP)
 */
import { AppError } from '../../core/errors.js';
import { INTEGRASI_DEF, logIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { ambilPath } from './surveilans.rules.js';

/** Pemetaan payload netral → format resmi (isi saat spesifikasi diterima). */
export const PEMETAAN = {
  SITB: (p) => p,
  SIHA: (p) => p,
  SKDR: (p) => p,
  MPDN: (p) => p,
};

/**
 * Gabungkan Base URL (sudah divalidasi url-guard saat disimpan) dengan path dari konfigurasi.
 * KEAMANAN: path tidak boleh mengubah host/skema (mis. "//evil", "@evil", "https://…").
 */
export function gabungUrl(base, path, nama = 'Integrasi') {
  const p = String(path ?? '').trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(p) || /[\\\s]/.test(p)) throw new AppError(400, 'PATH_TIDAK_VALID', `${nama}: path kirim tidak valid`);
  const url = `${base}${p.startsWith('/') ? p : `/${p}`}`;
  let u;
  let b;
  try {
    u = new URL(url);
    b = new URL(base);
  } catch {
    throw new AppError(400, 'PATH_TIDAK_VALID', `${nama}: Base URL / path tidak valid`);
  }
  if (u.origin !== b.origin || u.username || u.password) throw new AppError(400, 'PATH_TIDAK_VALID', `${nama}: path kirim tidak boleh mengubah alamat server`);
  return u.toString();
}

/** Header autentikasi sesuai konfigurasi (bearer | basic | header). */
export function headerAuth(cfg) {
  const jenis = String(cfg.konfigurasi.auth ?? 'bearer').trim().toLowerCase();
  const token = String(cfg.rahasia.token ?? '');
  const user = String(cfg.konfigurasi.username ?? '');
  if (jenis === 'basic') return { Authorization: `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}` };
  if (jenis === 'header') return { 'X-Username': user, 'X-Token': token };
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Kirim satu payload ke aplikasi program.
 * @param {'SITB'|'SIHA'|'SKDR'|'MPDN'} kode
 * @param {object} payload payload netral (lihat surveilans.rules.js)
 * @param {{ path?:string, ringkas?:object, penggunaId?:number, cfg?:any }} opt
 * @returns {Promise<{ idEksternal:string|null, respons:any }>}
 */
export async function kirimProgram(kode, payload, { path, ringkas, penggunaId, cfg } = {}) {
  cfg ??= await requireIntegrasi(kode);
  const nama = INTEGRASI_DEF[kode]?.nama ?? kode;
  const base = String(cfg.konfigurasi.base_url ?? '').replace(/\/+$/, '');
  const p = String(path ?? cfg.konfigurasi.path_kirim ?? '').trim();
  if (!base || !p) throw new AppError(503, 'INTEGRASI_BELUM_LENGKAP', `${nama}: Base URL & path kirim belum diisi — menunggu spesifikasi/PKS dari pengelola aplikasi.`);
  const url = gabungUrl(base, p, nama);
  const body = (PEMETAAN[kode] ?? ((x) => x))(payload);
  const started = Date.now();
  let status = 0;
  let json = null;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headerAuth(cfg) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
      // KEAMANAN (anti SSRF): jangan ikuti pengalihan ke host lain.
      redirect: 'error',
    });
    status = res.status;
    const text = await res.text();
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { pesan: text.slice(0, 300) };
    }
  } catch (err) {
    await logIntegrasi({ kode, method: 'POST', endpoint: p, statusHttp: 0, pesan: err.message, durasiMs: Date.now() - started, request: ringkas, penggunaId });
    throw new AppError(502, 'PROGRAM_GAGAL', `Tidak bisa terhubung ke ${nama}: ${err.message}`);
  }
  const pesan = json?.message ?? json?.pesan ?? json?.metaData?.message ?? (status < 300 ? 'OK' : null);
  await logIntegrasi({
    kode,
    method: 'POST',
    endpoint: p,
    statusHttp: status,
    kodeRespon: status,
    pesan: pesan == null ? null : String(pesan),
    durasiMs: Date.now() - started,
    request: ringkas,
    // respons disimpan ringkas (id/pesan) — tidak memantulkan data pasien
    response: { status, pesan, id: ambilPath(json, cfg.konfigurasi.field_id) },
    penggunaId,
  });
  if (status < 200 || status >= 300) {
    const e = new AppError(502, 'PROGRAM_DITOLAK', `${nama} menolak (${status}): ${pesan ?? 'tanpa pesan'}`);
    // 4xx (kecuali 408/429) = data/kredensial ditolak → tidak dicoba ulang otomatis (cegah badai retry).
    e.permanen = status >= 400 && status < 500 && status !== 408 && status !== 429;
    throw e;
  }
  const id = ambilPath(json, cfg.konfigurasi.field_id || 'id');
  return { idEksternal: id == null ? null : String(id).slice(0, 80), respons: json };
}
