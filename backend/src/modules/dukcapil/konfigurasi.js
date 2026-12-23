/**
 * KONFIGURASI INTEGRASI IDENTITAS KEPENDUDUKAN — N3-12 (migrasi 746).
 *
 * Tiga integrasi BARU (Konsol Sistem → Integrasi, kategori IDENTITAS), semuanya NONAKTIF bawaan:
 *
 *  1. DUKCAPIL_FACE  — verifikasi wajah (face recognition / biometrik) ke layanan Dukcapil.
 *     ASUMSI: spesifikasi web service face recognition Dukcapil hanya diberikan kepada lembaga
 *     pengguna setelah PKS hak akses (Permendagri 102/2019) dan TIDAK dipublikasikan. Adapter ini
 *     TIDAK mengarang endpoint resmi: path, nama field permintaan, cara autentikasi, jalur field skor
 *     pada respons, skala skor, dan ambang kecocokan seluruhnya DIKONFIGURASI. Kontrak bawaan:
 *       POST {base_url}{path_verifikasi}
 *         { <field_nik>: "<NIK>", <field_foto>: "<base64 JPEG/PNG tanpa awalan data:>",
 *           [<field_ambang>: <ambang dalam skala layanan>], [user_id, password, ip_user bila auth=BODY] }
 *       → skor di <resp_skor> (angka 0..skor_maks), opsional keputusan layanan di <resp_cocok>,
 *         pesan galat di <resp_galat>.
 *     Ambang bawaan 80/100 hanya titik awal — WAJIB dikalibrasi sesuai rekomendasi penyedia (FAR/FRR).
 *
 *  2. EKTP_PEMBACA   — agen pembaca KTP-el di PC loket (lihat ektp-agen.js untuk protokol pesan).
 *     ASUMSI: pembacaan chip KTP-el resmi memerlukan SAM (Secure Access Module) & kunci dari Ditjen
 *     Dukcapil yang terpasang di perangkat pembaca/agen — SIMRS tidak pernah memegang kunci tersebut.
 *     Browser terhubung ke agen lewat WebSocket lokal; data hasil baca diteruskan ke server untuk
 *     divalidasi. Bila `kunci_agen` diisi, setiap hasil WAJIB bertanda tangan HMAC agen.
 *
 *  3. DUKCAPIL_IKD   — QR Identitas Kependudukan Digital.
 *     ASUMSI: format isi QR IKD TIDAK terdokumentasi publik. Mode LOKAL hanya mengurai QR yang memuat
 *     data terbaca (JSON / pasangan kunci-nilai) dan hasilnya BELUM TERVERIFIKASI (setara mengetik ulang
 *     dari layar ponsel pasien). Mode LAYANAN meneruskan isi QR apa adanya ke layanan verifikasi yang
 *     dikonfigurasi (sesuai PKS) dan memakai data balikannya.
 *
 * Rahasia hanya di brankas integrasi; yang dikirim ke browser hanya konfigurasiKlien() (tanpa rahasia).
 */
import crypto from 'node:crypto';
import { INTEGRASI_DEF, registerTester } from '../../core/integrasi.js';
import { INTEGRASI_LOKAL } from '../../core/url-guard.js';
import { AppError } from '../../core/errors.js';
import { env } from '../../config/env.js';

export const KODE_WAJAH = 'DUKCAPIL_FACE';
export const KODE_EKTP = 'EKTP_PEMBACA';
export const KODE_IKD = 'DUKCAPIL_IKD';

INTEGRASI_DEF[KODE_WAJAH] = {
  nama: 'Dukcapil — Verifikasi Wajah (biometrik)',
  deskripsi:
    'Mencocokkan foto wajah pasien (kamera loket) dengan data kependudukan. WAJIB PKS hak akses Dukcapil; path, field, skala skor & ambang diatur sesuai dokumen teknis PKS. Foto tidak disimpan kecuali "Izinkan penyimpanan foto" aktif DAN petugas mengisi dasar pemrosesan.',
  kategori: 'IDENTITAS',
  fields: [
    { key: 'base_url', label: 'Base URL web service (jaringan Dukcapil)', type: 'url', placeholder: 'http://172.16.x.x:8000' },
    { key: 'path_verifikasi', label: 'Path verifikasi wajah (sesuai dokumen PKS)', type: 'text', placeholder: '/…' },
    { key: 'auth', label: 'Autentikasi: BODY (user_id/password/ip_user di body) | BASIC | BEARER | NONE', type: 'text', placeholder: 'BODY' },
    { key: 'user_id', label: 'User ID', type: 'text' },
    { key: 'ip_user', label: 'IP pengguna terdaftar', type: 'text' },
    { key: 'field_nik', label: 'Nama field NIK pada permintaan', type: 'text', placeholder: 'nik' },
    { key: 'field_foto', label: 'Nama field foto (base64) pada permintaan', type: 'text', placeholder: 'image' },
    { key: 'field_ambang', label: 'Nama field ambang pada permintaan (kosong = tidak dikirim)', type: 'text' },
    { key: 'resp_skor', label: 'Jalur field skor pada respons (mis. content.0.score)', type: 'text', placeholder: 'score' },
    { key: 'resp_cocok', label: 'Jalur field keputusan cocok layanan (opsional)', type: 'text' },
    { key: 'resp_galat', label: 'Jalur field pesan galat pada respons', type: 'text', placeholder: 'message' },
    { key: 'skor_maks', label: 'Skor maksimum layanan (1, 10, atau 100)', type: 'number', placeholder: '100' },
    { key: 'ambang_skor', label: 'Ambang COCOK (skala 0–100, kalibrasi sesuai penyedia)', type: 'number', placeholder: '80' },
    { key: 'maks_kb', label: 'Ukuran foto maksimum (KB, 50–2048)', type: 'number', placeholder: '1024' },
    { key: 'simpan_foto', label: 'Izinkan penyimpanan foto verifikasi (wajib dasar pemrosesan per verifikasi)', type: 'bool' },
    { key: 'retensi_hari', label: 'Masa simpan foto (hari, 1–365) — dihapus otomatis', type: 'number', placeholder: '30' },
    { key: 'batas_waktu_detik', label: 'Batas waktu panggilan (detik)', type: 'number', placeholder: '20' },
    { key: 'password', label: 'Password (auth BODY / BASIC)', type: 'password', rahasia: true },
    { key: 'token', label: 'Token (auth BEARER)', type: 'password', rahasia: true },
  ],
};

INTEGRASI_DEF[KODE_EKTP] = {
  nama: 'Pembaca KTP-el (agen lokal di PC loket)',
  deskripsi:
    'Browser loket terhubung ke agen pembaca KTP-el (WebSocket lokal, protokol simrs-ektp/1) untuk mengisi form pasien. Pembacaan chip resmi memerlukan SAM & kunci dari Dukcapil di agen/perangkat. Isi "Kunci HMAC agen" agar hasil baca wajib bertanda tangan agen.',
  kategori: 'IDENTITAS',
  fields: [
    { key: 'agen_url', label: 'URL agen (ws://127.0.0.1:<port>/… atau wss://…)', type: 'text', placeholder: 'ws://127.0.0.1:9733/ektp' },
    { key: 'batas_waktu_detik', label: 'Batas waktu menunggu kartu ditempel (detik)', type: 'number', placeholder: '30' },
    { key: 'wajib_verifikasi_chip', label: 'Tolak data yang tidak diautentikasi SAM (verifikasi_chip)', type: 'bool' },
    { key: 'kunci_agen', label: 'Kunci HMAC agen (sama dengan konfigurasi agen)', type: 'password', rahasia: true },
  ],
};

INTEGRASI_DEF[KODE_IKD] = {
  nama: 'Dukcapil — QR Identitas Kependudukan Digital (IKD)',
  deskripsi:
    'Pindai QR IKD di aplikasi pasien untuk mengisi form. Mode LOKAL: hanya mengurai QR berisi data terbaca (hasil BELUM terverifikasi). Mode LAYANAN: isi QR diteruskan ke layanan verifikasi sesuai PKS Dukcapil.',
  kategori: 'IDENTITAS',
  fields: [
    { key: 'mode_ikd', label: 'Mode: LOKAL | LAYANAN', type: 'text', placeholder: 'LOKAL' },
    { key: 'base_url', label: 'Base URL layanan verifikasi IKD (mode LAYANAN)', type: 'url' },
    { key: 'path_verifikasi', label: 'Path verifikasi QR IKD', type: 'text', placeholder: '/…' },
    { key: 'auth', label: 'Autentikasi: BODY | BASIC | BEARER | NONE', type: 'text', placeholder: 'BEARER' },
    { key: 'user_id', label: 'User ID', type: 'text' },
    { key: 'ip_user', label: 'IP pengguna terdaftar', type: 'text' },
    { key: 'field_qr', label: 'Nama field isi QR pada permintaan', type: 'text', placeholder: 'qr' },
    { key: 'resp_data', label: 'Jalur objek data penduduk pada respons', type: 'text', placeholder: 'data' },
    { key: 'resp_galat', label: 'Jalur field pesan galat', type: 'text', placeholder: 'message' },
    { key: 'batas_waktu_detik', label: 'Batas waktu panggilan (detik)', type: 'number', placeholder: '15' },
    { key: 'password', label: 'Password (auth BODY / BASIC)', type: 'password', rahasia: true },
    { key: 'token', label: 'Token (auth BEARER)', type: 'password', rahasia: true },
  ],
};

// Layanan Dukcapil diakses lewat jaringan khusus/VPN (alamat privat) — sama dengan DUKCAPIL demografi.
INTEGRASI_LOKAL.add(KODE_WAJAH);
INTEGRASI_LOKAL.add(KODE_IKD);

// =============================================================================
// HELPER
// =============================================================================
/** HMAC NIK berkunci — SAMA dengan modul verifikasi demografi (riwayat bisa dihubungkan). */
export const hashNik = (nik) => crypto.createHmac('sha256', `dukcapil:${env.APP_KEY}`).update(String(nik)).digest('hex');
/** HMAC isi foto (bukti integritas; tidak dapat dipakai merekonstruksi foto). */
export const hashFoto = (buf) => crypto.createHmac('sha256', `dukcapil-foto:${env.APP_KEY}`).update(buf).digest('hex');

/** Ambil nilai bersarang "a.b.0.c" dari objek/array. */
export function ambil(obj, jalur) {
  if (!jalur) return undefined;
  return String(jalur)
    .split('.')
    .reduce((o, k) => (o != null && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), obj);
}

/** Angka konfigurasi dengan batas. */
export function angkaCfg(v, bawaan, min, maks) {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n)) return bawaan;
  return Math.min(maks, Math.max(min, n));
}

const POLA_PATH = /^\/[A-Za-z0-9._~\-/]*$/;
/** Gabung base_url + path (path wajib diawali "/" tanpa query). */
export function urlLayanan(cfg, kunciPath, label) {
  const base = String(cfg.konfigurasi?.base_url ?? '').trim().replace(/\/+$/, '');
  const path = String(cfg.konfigurasi?.[kunciPath] ?? '').trim();
  if (!base || !path) throw new AppError(503, 'INTEGRASI_BELUM_LENGKAP', `${label}: Base URL & path belum diisi — menunggu dokumen teknis PKS Dukcapil`);
  if (!POLA_PATH.test(path)) throw new AppError(503, 'KONFIGURASI_SALAH', `${label}: path harus diawali "/" tanpa query`);
  return `${base}${path}`;
}

/** Header & tambahan body sesuai mode autentikasi. */
export function autentikasi(cfg) {
  const mode = String(cfg.konfigurasi?.auth || 'BODY').toUpperCase();
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const body = {};
  if (mode === 'BODY') Object.assign(body, { user_id: String(cfg.konfigurasi?.user_id ?? ''), password: String(cfg.rahasia?.password ?? ''), ip_user: String(cfg.konfigurasi?.ip_user ?? '') });
  else if (mode === 'BASIC') headers.Authorization = `Basic ${Buffer.from(`${cfg.konfigurasi?.user_id ?? ''}:${cfg.rahasia?.password ?? ''}`).toString('base64')}`;
  else if (mode === 'BEARER') headers.Authorization = `Bearer ${cfg.rahasia?.token ?? ''}`;
  else if (mode !== 'NONE') throw new AppError(503, 'KONFIGURASI_SALAH', `Mode autentikasi "${mode}" tidak dikenal (BODY / BASIC / BEARER / NONE)`);
  return { headers, body };
}

/** URL agen e-KTP yang aman: ws:// hanya loopback (agen di PC yang sama), wss:// boleh host mana pun. */
export function agenUrlSah(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  if (u.protocol === 'wss:') return s;
  if (u.protocol !== 'ws:') return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' ? s : null;
}

registerTester(KODE_WAJAH, async (cfg) => {
  const k = cfg.konfigurasi ?? {};
  if (!k.base_url || !k.path_verifikasi || !k.resp_skor) return { ok: false, pesan: 'Konfigurasi belum lengkap (Base URL, path verifikasi, jalur skor) — menunggu dokumen teknis PKS Dukcapil' };
  try {
    autentikasi(cfg);
  } catch (e) {
    return { ok: false, pesan: e.message };
  }
  return { ok: true, pesan: 'Konfigurasi lengkap. Uji sebenarnya terjadi saat verifikasi wajah pertama (butuh NIK & foto nyata dengan persetujuan pasien).' };
});
registerTester(KODE_EKTP, async (cfg) => {
  if (!agenUrlSah(cfg.konfigurasi?.agen_url)) return { ok: false, pesan: 'URL agen tidak sah: ws:// hanya untuk 127.0.0.1/localhost, selain itu wss://' };
  return { ok: true, pesan: 'URL agen sah. Koneksi diuji dari browser loket (agen berjalan di PC loket, bukan di server).' };
});
registerTester(KODE_IKD, async (cfg) => {
  const mode = String(cfg.konfigurasi?.mode_ikd || 'LOKAL').toUpperCase();
  if (mode === 'LOKAL') return { ok: true, pesan: 'Mode LOKAL: QR diurai di server tanpa layanan eksternal (hasil belum terverifikasi).' };
  if (mode !== 'LAYANAN') return { ok: false, pesan: 'Mode harus LOKAL atau LAYANAN' };
  if (!cfg.konfigurasi?.base_url || !cfg.konfigurasi?.path_verifikasi) return { ok: false, pesan: 'Mode LAYANAN: Base URL & path verifikasi belum diisi' };
  return { ok: true, pesan: 'Konfigurasi lengkap. Uji sebenarnya terjadi saat QR IKD pertama dipindai.' };
});
