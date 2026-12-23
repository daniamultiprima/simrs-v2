/**
 * Ambil pengaturan publik (nama RS & branding) di SERVER untuk render awal.
 *
 * Memakai 'use cache' + cacheLife('minutes') → hasilnya di-cache di server
 * (cepat, tidak membebani backend di setiap request) dan diperbarui otomatis
 * tiap ±1 menit. Setelah admin menyimpan branding, browser langsung menerapkan
 * warna baru lewat BrandingProvider (tanpa menunggu cache server).
 *
 * Jika backend belum menyala (mis. saat `next build`), pakai nilai default
 * agar halaman tetap bisa dirender.
 */
import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import type { PublicSettings } from "./types";
import { PENGATURAN_PUBLIK_TAG } from "./settings-tag";

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4000";

export const DEFAULT_SETTINGS: PublicSettings = {
  rumah_sakit: {
    nama: "SIMRS",
    nama_singkat: "SIMRS",
    kode_rs: "",
    kelas: "",
    alamat: "",
    kota: "",
    provinsi: "",
    kode_pos: "",
    telepon: "",
    email: "",
    website: "",
    direktur: "",
    no_induk_direktur: "",
    pemilik: "",
  },
  branding: {
    logo_url: "",
    logo_dark_url: "",
    warna_utama: "#0E7C86",
    warna_aksen: "#F59E0B",
    warna_sidebar: "terang",
    font: "Plus Jakarta Sans",
    radius: "sedang",
    tema_default: "sistem",
    slogan: "",
    gambar_login_url: "",
  },
  aplikasi: {
    nama_aplikasi: "SIMRS",
    judul_tab: "",
    favicon_url: "",
    ikon_aplikasi_url: "",
    teks_footer: "",
    mode_pemeliharaan: false,
    pesan_pemeliharaan: "",
    pengumuman: "",
  },
};

/**
 * Masa cache nilai DEFAULT saat backend gagal dihubungi: disegarkan ±10 dtk (bukan 1 menit seperti
 * hasil sukses) agar layar publik (TV, kiosk, verifikasi) tidak lama menampilkan "SIMRS" setelah
 * backend restart. `expire` sengaja 5 menit: cache < 5 menit dikecualikan dari prerender, dan
 * `next build` tanpa backend harus tetap berhasil. (Melempar galat dari fungsi 'use cache' juga
 * TIDAK boleh — prerender menganggapnya fatal walau pemanggil menangkapnya.)
 */
const CACHE_GAGAL = { stale: 30, revalidate: 10, expire: 300 };

export async function getPublicSettings(): Promise<PublicSettings> {
  "use cache";
  // Disegarkan seketika saat admin menyimpan pengaturan (lib/settings-actions.ts).
  cacheTag(PENGATURAN_PUBLIK_TAG);
  try {
    const res = await fetch(`${BACKEND_URL}/api/v1/pengaturan/publik`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const json = await res.json();
      cacheLife("minutes");
      // Gabung dengan default agar grup baru (mis. aplikasi) tetap ada walau backend lama.
      return { ...DEFAULT_SETTINGS, ...(json?.data ?? {}) };
    }
  } catch {
    /* backend mati / timeout → default di bawah */
  }
  cacheLife(CACHE_GAGAL);
  return DEFAULT_SETTINGS;
}
