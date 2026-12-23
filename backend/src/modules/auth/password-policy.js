/**
 * KEBIJAKAN KEAMANAN AKUN — dibaca dari Konsol Super Admin → Keamanan.
 *
 *   password_min      panjang minimal password (default 8)
 *   maks_gagal_login  berapa kali salah password sebelum akun dikunci (default 5)
 *   kunci_menit       lama akun terkunci (default 15)
 *
 * Skema Zod tetap mewajibkan minimal 8 karakter + huruf + angka (batas bawah
 * mutlak); fungsi di sini menambahkan aturan yang diatur Super Admin.
 */
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { ValidationError } from '../../core/errors.js';

const DEFAULTS = {
  password_min: 8, logout_idle_menit: 30, maks_gagal_login: 5, kunci_menit: 15, wajib_2fa_level: 0, depo_tanpa_penugasan: 'TOLAK',
  admin_ip_izin: [], admin_ip_level: 80,
  anomali_aktif: true, anomali_pasien_per_jam: 60, anomali_cetak_per_jam: 20, anomali_btg_per_hari: 3,
};

/** Ambil kebijakan keamanan (getSetting sudah di-cache 60 detik). */
export async function getKebijakan() {
  try {
    return { ...DEFAULTS, ...((await getSetting('keamanan')) ?? {}) };
  } catch {
    return DEFAULTS;
  }
}

/** Lempar 422 jika password lebih pendek dari kebijakan RS. */
export async function assertPasswordPolicy(password, field = 'password') {
  const { password_min } = await getKebijakan();
  if (String(password ?? '').length < password_min) {
    throw ValidationError({ [field]: `Minimal ${password_min} karakter (kebijakan keamanan RS)` });
  }
}
