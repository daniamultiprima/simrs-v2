/**
 * ADAPTER DISTRIBUTOR / PEMUNGUT e-METERAI RESMI PERURI (PP 86/2021, PMK 134/2021).
 *
 * ASUMSI (dicatat juga di laporan): spesifikasi API pembubuhan e-Meterai TIDAK dipublikasikan secara
 * terbuka oleh Peruri; setiap distributor resmi (mitra pemungut) memberikan dokumentasi & kredensial
 * sendiri setelah PKS. Karena itu adapter ini TIDAK mengarang endpoint resmi — seluruh path & nama
 * field respons DIKONFIGURASI Super Admin (Konsol Sistem → Integrasi → EMETERAI), dengan kontrak:
 *
 *   1. (opsional) TOKEN   POST {base_url}{path_token}  { username, password }      → token di {resp_token}
 *   2. (opsional) SERIAL  POST {base_url}{path_serial} { nomor_dokumen, tanggal_dokumen, nominal,
 *                                                         jenis_dokumen, nama_file }  → nomor seri di {resp_seri}
 *   3. BUBUH              POST {base_url}{path_stamp}  { nomor_seri?, nomor_dokumen, tanggal_dokumen, nominal,
 *                                                         jenis_dokumen, nama_file, dokumen_base64, halaman,
 *                                                         posisi:{x,y,lebar}, lokasi, alasan }
 *                         → PDF bermeterai (base64) di {resp_pdf}, nomor seri di {resp_seri} (bila langkah 2 tidak dipakai)
 *   Header: Authorization: Bearer <token> (langkah 1) dan/atau X-API-Key <api_key>.
 * Distributor dengan alur berbeda (unggah berkas ke penyimpanan bersama, callback, dsb.) membutuhkan
 * jembatan/middleware kecil yang menyesuaikan ke kontrak di atas.
 *
 * KEAMANAN: rahasia hanya dari brankas integrasi; URL diperiksa assertUrlAman (anti SSRF) saat dipakai;
 * batas waktu; log integrasi TANPA isi dokumen & tanpa rahasia; ukuran respons dibatasi.
 */
import { AppError } from '../../core/errors.js';
import { INTEGRASI_DEF, logIntegrasi } from '../../core/integrasi.js';
import { assertUrlAman } from '../../core/url-guard.js';

export const KODE = 'EMETERAI';

INTEGRASI_DEF[KODE] = {
  nama: 'e-Meterai — distributor resmi Peruri',
  deskripsi:
    'Pembubuhan meterai elektronik pada kuitansi / invoice penjamin bernominal > ambang (UU 10/2020). Kontrak API mengikuti dokumentasi distributor resmi (PKS) — path & field respons dapat diatur. NONAKTIF = dokumen hanya ditandai "perlu meterai".',
  kategori: 'KEUANGAN',
  fields: [
    { key: 'base_url', label: 'Base URL API distributor', type: 'url', placeholder: 'https://api.distributor-emeterai.co.id' },
    { key: 'path_token', label: 'Path login/token (kosongkan bila memakai API key saja)', type: 'text', placeholder: '/api/auth/login' },
    { key: 'path_serial', label: 'Path permintaan nomor seri (kosongkan bila sekaligus saat bubuh)', type: 'text', placeholder: '/api/emeterai/serial' },
    { key: 'path_stamp', label: 'Path pembubuhan meterai', type: 'text', placeholder: '/api/emeterai/stamp' },
    { key: 'username', label: 'Username akun distributor', type: 'text' },
    { key: 'jenis_dokumen', label: 'Kode jenis dokumen (sesuai distributor)', type: 'text', placeholder: 'Kuitansi' },
    { key: 'lokasi', label: 'Lokasi pembubuhan (kota)', type: 'text', placeholder: 'Jakarta' },
    { key: 'resp_token', label: 'Field token pada respons login', type: 'text', placeholder: 'data.token' },
    { key: 'resp_seri', label: 'Field nomor seri pada respons', type: 'text', placeholder: 'data.serial_number' },
    { key: 'resp_pdf', label: 'Field PDF bermeterai (base64) pada respons', type: 'text', placeholder: 'data.document' },
    { key: 'halaman', label: 'Halaman meterai (angka)', type: 'number', placeholder: '1' },
    { key: 'x', label: 'Posisi X meterai (pt)', type: 'number', placeholder: '420' },
    { key: 'y', label: 'Posisi Y meterai (pt)', type: 'number', placeholder: '120' },
    { key: 'lebar', label: 'Lebar meterai (pt)', type: 'number', placeholder: '90' },
    { key: 'batas_waktu_detik', label: 'Batas waktu panggilan (detik)', type: 'number', placeholder: '60' },
    { key: 'password', label: 'Password akun distributor', type: 'password', rahasia: true },
    { key: 'api_key', label: 'API key (header X-API-Key, opsional)', type: 'password', rahasia: true },
  ],
};

const MAKS_RESPON = 25 * 1024 * 1024;
const POLA_PATH = /^\/[A-Za-z0-9._~\-/]*$/;

/** Ambil nilai bersarang "a.b.c" dari objek. */
export function ambil(obj, path) {
  if (!path) return undefined;
  return String(path)
    .split('.')
    .reduce((o, k) => (o != null && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), obj);
}

function urlDari(cfg, key, wajib) {
  const base = String(cfg.konfigurasi?.base_url ?? '').trim().replace(/\/+$/, '');
  const path = String(cfg.konfigurasi?.[key] ?? '').trim();
  if (!path) {
    if (wajib) throw new AppError(503, 'INTEGRASI_NONAKTIF', `Integrasi e-Meterai: ${key} belum diisi`);
    return null;
  }
  if (!base) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Integrasi e-Meterai: Base URL belum diisi');
  if (!POLA_PATH.test(path)) throw new AppError(503, 'KONFIGURASI_SALAH', `Integrasi e-Meterai: ${key} harus diawali "/" tanpa query`);
  return `${base}${path}`;
}

async function panggil(cfg, url, body, { token, label, ringkas }) {
  await assertUrlAman(url, { label: 'e-Meterai', mode: cfg.mode });
  const batas = Math.min(180, Math.max(5, Number(cfg.konfigurasi?.batas_waktu_detik) || 60)) * 1000;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cfg.rahasia?.api_key) headers['X-API-Key'] = cfg.rahasia.api_key;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), batas);
  const mulai = Date.now();
  let res;
  let teks = '';
  try {
    res = await globalThis.fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal, redirect: 'error' });
    teks = await res.text();
  } catch (err) {
    await logIntegrasi({ kode: KODE, method: 'POST', endpoint: url, statusHttp: 0, pesan: `${label}: ${err.name === 'AbortError' ? 'batas waktu habis' : err.message}`, durasiMs: Date.now() - mulai, request: ringkas });
    throw new AppError(502, 'EMETERAI_TIDAK_TERHUBUNG', `Distributor e-Meterai tidak dapat dihubungi (${label})`);
  } finally {
    clearTimeout(t);
  }
  if (teks.length > MAKS_RESPON) throw new AppError(502, 'EMETERAI_GAGAL', 'Respons distributor terlalu besar');
  let json = null;
  try {
    json = teks ? JSON.parse(teks) : null;
  } catch {
    json = null;
  }
  await logIntegrasi({ kode: KODE, method: 'POST', endpoint: url, statusHttp: res.status, pesan: label, durasiMs: Date.now() - mulai, request: ringkas, response: { status: res.status, ok: res.ok } });
  if (!res.ok || !json) {
    const pesan = String(json?.message ?? json?.error ?? teks ?? '').replace(/\s+/g, ' ').slice(0, 160);
    throw new AppError(502, 'EMETERAI_GAGAL', `Distributor e-Meterai menolak (${label}, HTTP ${res.status})${pesan ? `: ${pesan}` : ''}`);
  }
  return json;
}

async function token(cfg) {
  const url = urlDari(cfg, 'path_token', false);
  if (!url) return null;
  const j = await panggil(cfg, url, { username: cfg.konfigurasi?.username ?? '', password: cfg.rahasia?.password ?? '' }, { label: 'login', ringkas: { username: cfg.konfigurasi?.username ?? '' } });
  const tok = ambil(j, cfg.konfigurasi?.resp_token || 'data.token');
  if (typeof tok !== 'string' || !tok) throw new AppError(502, 'EMETERAI_GAGAL', 'Respons login distributor tidak berisi token');
  return tok;
}

const seriSah = (s) => typeof s === 'string' && /^[A-Za-z0-9._\-/]{6,40}$/.test(s);

/**
 * Bubuhkan meterai ke PDF.
 * @param {*} cfg  getIntegrasi(KODE)
 * @param {{ nomorDokumen:string, tanggalDokumen:string, nominal:number, namaFile:string, pdf:Buffer }} d
 * @returns {Promise<{ nomorSeri:string, pdf:Buffer }>}
 */
export async function bubuh(cfg, d) {
  const k = cfg.konfigurasi ?? {};
  const tok = await token(cfg);
  const dasar = { nomor_dokumen: d.nomorDokumen, tanggal_dokumen: d.tanggalDokumen, nominal: Math.round(d.nominal), jenis_dokumen: k.jenis_dokumen || 'Kuitansi', nama_file: d.namaFile };
  let nomorSeri = null;
  const urlSerial = urlDari(cfg, 'path_serial', false);
  if (urlSerial) {
    const j = await panggil(cfg, urlSerial, dasar, { token: tok, label: 'nomor seri', ringkas: dasar });
    nomorSeri = ambil(j, k.resp_seri || 'data.serial_number');
    if (!seriSah(nomorSeri)) throw new AppError(502, 'EMETERAI_GAGAL', 'Respons distributor tidak berisi nomor seri yang sah');
  }
  const body = {
    ...dasar,
    ...(nomorSeri ? { nomor_seri: nomorSeri } : {}),
    dokumen_base64: d.pdf.toString('base64'),
    halaman: Number(k.halaman) || 1,
    posisi: { x: Number(k.x) || 420, y: Number(k.y) || 120, lebar: Number(k.lebar) || 90 },
    lokasi: k.lokasi || '',
    alasan: 'Bea Meterai UU 10/2020',
  };
  const j = await panggil(cfg, urlDari(cfg, 'path_stamp', true), body, { token: tok, label: 'bubuh', ringkas: { ...dasar, nomor_seri: nomorSeri, ukuran_pdf: d.pdf.length } });
  nomorSeri = nomorSeri ?? ambil(j, k.resp_seri || 'data.serial_number');
  if (!seriSah(nomorSeri)) throw new AppError(502, 'EMETERAI_GAGAL', 'Respons pembubuhan tidak berisi nomor seri yang sah');
  const b64 = ambil(j, k.resp_pdf || 'data.document');
  const pdf = typeof b64 === 'string' ? Buffer.from(b64, 'base64') : null;
  if (!pdf || pdf.length < 100 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new AppError(502, 'EMETERAI_GAGAL', 'Respons pembubuhan tidak berisi PDF yang sah');
  return { nomorSeri, pdf };
}

/** Uji koneksi: login (bila dipakai) atau cek kelengkapan konfigurasi. */
export async function uji(cfg) {
  urlDari(cfg, 'path_stamp', true);
  if (cfg.konfigurasi?.path_token) {
    await token(cfg);
    return { ok: true, pesan: 'Login ke distributor e-Meterai berhasil' };
  }
  if (!cfg.rahasia?.api_key) return { ok: false, pesan: 'Isi path login atau API key' };
  return { ok: true, pesan: 'Konfigurasi lengkap (API key) — uji pembubuhan dilakukan saat dokumen pertama diproses' };
}
