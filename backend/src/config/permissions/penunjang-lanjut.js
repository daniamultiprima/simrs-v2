/**
 * Izin modul penunjang lanjut (migrasi 130): Patologi Anatomi, Mikrobiologi,
 * Endoskopi, Hemodialisis, Medical Check Up, Paket Layanan.
 * Pola aksi penunjang sama dengan lab/radiologi: lihat · order · proses · validasi.
 */
export default {
  pa: { label: 'Patologi Anatomi', grup: 'Penunjang', aksi: ['lihat', 'order', 'proses', 'validasi'] },
  mikro: { label: 'Mikrobiologi', grup: 'Penunjang', aksi: ['lihat', 'order', 'proses', 'validasi'] },
  endoskopi: { label: 'Endoskopi', grup: 'Penunjang', aksi: ['lihat', 'order', 'proses', 'validasi'] },
  hd: { label: 'Hemodialisis', grup: 'Pelayanan', aksi: ['lihat', 'layani', 'kelola'] },
  mcu: { label: 'Medical Check Up', grup: 'Pelayanan', aksi: ['lihat', 'daftar', 'periksa', 'simpulkan', 'kelola'] },
  paket: { label: 'Paket Layanan', grup: 'Pengaturan', aksi: ['lihat', 'terapkan', 'kelola'] },
};
