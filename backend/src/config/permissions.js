/**
 * DAFTAR IZIN (permission) — sumber kebenaran tunggal hak akses.
 *
 * Format kode: "<modul>.<aksi>". Peran menyimpan daftar kode ini; "*" = semua.
 *
 * Modul baru TIDAK perlu mengubah file ini: cukup buat file
 *   src/config/permissions/<modul>.js
 * yang mengekspor `export default { kode_modul: { label, grup, aksi: [...] } }`.
 * Semua file di folder itu digabung otomatis saat server start.
 *
 * Frontend menerima izin efektif lewat GET /auth/me untuk menampilkan menu &
 * tombol. Backend tetap memeriksa ulang di setiap endpoint.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Izin inti (pelayanan pasien, administrasi, sistem). */
const CORE = {
  dashboard: { label: 'Dashboard', grup: 'Umum', aksi: ['lihat'] },
  pasien: { label: 'Data Pasien', grup: 'Pendaftaran', aksi: ['lihat', 'tambah', 'ubah', 'hapus', 'gabung'] },
  antrean: { label: 'Antrean', grup: 'Pendaftaran', aksi: ['lihat', 'kelola'] },
  pendaftaran: { label: 'Pendaftaran Kunjungan', grup: 'Pendaftaran', aksi: ['lihat', 'tambah', 'ubah', 'batal'] },
  rawat_jalan: { label: 'Rawat Jalan', grup: 'Pelayanan', aksi: ['lihat', 'layani'] },
  igd: { label: 'Gawat Darurat', grup: 'Pelayanan', aksi: ['lihat', 'layani'] },
  rawat_inap: { label: 'Rawat Inap', grup: 'Pelayanan', aksi: ['lihat', 'layani', 'kelola_bed'] },
  rme: { label: 'Rekam Medis Elektronik', grup: 'Pelayanan', aksi: ['lihat', 'tulis', 'verifikasi', 'hapus'] },
  lab: { label: 'Laboratorium', grup: 'Penunjang', aksi: ['lihat', 'order', 'proses', 'validasi'] },
  radiologi: { label: 'Radiologi', grup: 'Penunjang', aksi: ['lihat', 'order', 'proses', 'validasi'] },
  // semua_depo: tidak dibatasi depo penugasan (mis. Kepala Instalasi Farmasi) — lihat farmasi/akses-depo.js
  farmasi: { label: 'Farmasi', grup: 'Penunjang', aksi: ['lihat', 'resep', 'telaah', 'serah', 'stok', 'semua_depo'] },
  // item: tambah item tagihan manual · deposit: terima/pakai/ajukan refund deposit pasien ·
  // deposit_setuju: menyetujui/menolak pengembalian (refund) deposit — petugas berbeda dari pengaju.
  kasir: { label: 'Kasir & Tagihan', grup: 'Keuangan', aksi: ['lihat', 'bayar', 'batal', 'final', 'item', 'deposit', 'deposit_setuju', 'shift_kelola', 'diskon_setuju'] },
  surat: { label: 'Surat Keterangan', grup: 'Rekam Medis', aksi: ['lihat', 'tambah', 'hapus'] },
  // Akses per kategori laporan (laporan/laporan.akses.js): keuangan · klinis · operasional · kasir.
  laporan: { label: 'Laporan', grup: 'Manajemen', aksi: ['lihat', 'ekspor', 'keuangan', 'klinis', 'operasional', 'kasir'] },
  master: { label: 'Master Data', grup: 'Pengaturan', aksi: ['lihat', 'kelola'] },
  pengguna: { label: 'Pengguna & Peran', grup: 'Pengaturan', aksi: ['lihat', 'kelola'] },
  // format_dokumen: Format Dokumen & Ekspor (kertas, kop, tanda tangan, kolom ekspor) per dokumen.
  pengaturan: { label: 'Pengaturan RS (identitas, dokumen, layanan)', grup: 'Pengaturan', aksi: ['lihat', 'ubah', 'format_dokumen'] },
  audit: { label: 'Audit Log', grup: 'Pengaturan', aksi: ['lihat'] },
  // Khusus Super Admin (pemilik sistem): tampilan aplikasi, kredensial, menu, keamanan.
  sistem: { label: 'Konsol Sistem (Super Admin)', grup: 'Sistem', aksi: ['kelola', 'integrasi', 'menu'] },
};

// Gabungkan izin dari semua file modul di folder ./permissions
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'permissions');
const extra = {};
if (fs.existsSync(dir)) {
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    const mod = await import(pathToFileURL(path.join(dir, file)).href);
    Object.assign(extra, mod.default ?? {});
  }
}

export const PERMISSIONS = { ...CORE, ...extra };

/** Semua kode izin dalam bentuk array datar, mis. ["pasien.lihat", ...] */
export const ALL_PERMISSION_CODES = Object.entries(PERMISSIONS).flatMap(([modul, { aksi }]) => aksi.map((a) => `${modul}.${a}`));

/** Cek apakah daftar izin pengguna mengandung izin yang diminta. */
export function hasPermission(userPermissions, required) {
  if (!Array.isArray(userPermissions)) return false;
  if (userPermissions.includes('*')) return true;
  return userPermissions.includes(required);
}
