/**
 * MENU INTI — diatur mengikuti alur pasien (datang → dilayani → pulang).
 *
 * Format item:
 *   { kode, induk?, label, ikon, href?, izin?: [...], urutan, kata_kunci? }
 *   - Grup (tanpa href) menjadi judul seksi di sidebar.
 *   - `ikon` = nama ikon lucide kebab-case (https://lucide.dev/icons).
 *   - `izin` = cukup salah satu; kosong = semua pengguna login.
 *
 * Modul lain menambah menunya di file terpisah: src/config/menus/<urutan>-<modul>.js
 * Semua file digabung & disinkronkan ke tabel `menu` saat server start.
 * Super Admin bisa mengubah label/urutan/ikon/aktif dari Konsol Sistem → Menu.
 */
export default [
  // ---------------------------------------------------------------- Utama
  { kode: 'grp.utama', label: 'Utama', urutan: 10 },
  { kode: 'dashboard', induk: 'grp.utama', label: 'Dashboard', ikon: 'layout-dashboard', href: '/dashboard', izin: ['dashboard.lihat'], urutan: 10 },

  // ---------------------------------------------------------------- Pendaftaran
  { kode: 'grp.pendaftaran', label: 'Pendaftaran', urutan: 20 },
  { kode: 'antrean', induk: 'grp.pendaftaran', label: 'Antrean', ikon: 'list-ordered', href: '/antrean', izin: ['antrean.lihat'], urutan: 10, kata_kunci: 'panggil loket nomor' },
  // Layar publik anjungan (tanpa login) — dibuka di tab baru untuk dipasang di komputer layar sentuh lobi.
  { kode: 'kiosk', induk: 'grp.pendaftaran', label: 'Anjungan Ambil Antrean (Kiosk)', ikon: 'building-2', href: '/kiosk', eksternal: true, izin: ['antrean.lihat'], urutan: 11, kata_kunci: 'kiosk anjungan ambil nomor antrean tiket mandiri apm layar sentuh lobi' },
  { kode: 'pendaftaran', induk: 'grp.pendaftaran', label: 'Pendaftaran Kunjungan', ikon: 'user-plus', href: '/pendaftaran', izin: ['pendaftaran.lihat'], urutan: 20, kata_kunci: 'registrasi daftar rj igd sep' },
  { kode: 'pasien', induk: 'grp.pendaftaran', label: 'Data Pasien', ikon: 'users', href: '/pasien', izin: ['pasien.lihat'], urutan: 30, kata_kunci: 'no rm nik rekam medis' },

  // ---------------------------------------------------------------- Pelayanan
  { kode: 'grp.pelayanan', label: 'Pelayanan', urutan: 30 },
  { kode: 'rawat-jalan', induk: 'grp.pelayanan', label: 'Rawat Jalan', ikon: 'stethoscope', href: '/rawat-jalan', izin: ['rawat_jalan.lihat'], urutan: 10, kata_kunci: 'poli poliklinik' },
  { kode: 'igd', induk: 'grp.pelayanan', label: 'Gawat Darurat', ikon: 'ambulance', href: '/igd', izin: ['igd.lihat'], urutan: 20, kata_kunci: 'igd ugd triase' },
  { kode: 'rawat-inap', induk: 'grp.pelayanan', label: 'Rawat Inap', ikon: 'bed-double', href: '/rawat-inap', izin: ['rawat_inap.lihat'], urutan: 30, kata_kunci: 'bangsal bed kamar' },

  // ---------------------------------------------------------------- Penunjang
  { kode: 'grp.penunjang', label: 'Penunjang', urutan: 40 },
  { kode: 'laboratorium', induk: 'grp.penunjang', label: 'Laboratorium', ikon: 'flask-conical', href: '/laboratorium', izin: ['lab.lihat'], urutan: 10 },
  { kode: 'radiologi', induk: 'grp.penunjang', label: 'Radiologi', ikon: 'scan-line', href: '/radiologi', izin: ['radiologi.lihat'], urutan: 20 },
  { kode: 'farmasi', induk: 'grp.penunjang', label: 'Farmasi', ikon: 'pill', href: '/farmasi', izin: ['farmasi.lihat'], urutan: 30, kata_kunci: 'resep obat apotek telaah' },
  { kode: 'farmasi-stok', induk: 'grp.penunjang', label: 'Stok Obat & Alkes', ikon: 'warehouse', href: '/farmasi/stok', izin: ['farmasi.stok'], urutan: 40, kata_kunci: 'bmhp stok opname kartu stok depo' },

  // ---------------------------------------------------------------- Keuangan & Dokumen
  { kode: 'grp.keuangan', label: 'Keuangan & Dokumen', urutan: 60 },
  { kode: 'kasir', induk: 'grp.keuangan', label: 'Kasir', ikon: 'credit-card', href: '/kasir', izin: ['kasir.lihat'], urutan: 10, kata_kunci: 'billing tagihan bayar kwitansi' },
  { kode: 'surat', induk: 'grp.keuangan', label: 'Surat Keterangan', ikon: 'file-text', href: '/surat', izin: ['surat.lihat'], urutan: 20 },
  { kode: 'laporan', induk: 'grp.keuangan', label: 'Laporan', ikon: 'chart-column', href: '/laporan', izin: ['laporan.lihat'], urutan: 30, kata_kunci: 'rl sirs 10 besar' },

  // ---------------------------------------------------------------- Pengaturan RS (Admin RS)
  { kode: 'grp.pengaturan', label: 'Pengaturan RS', urutan: 90 },
  { kode: 'master', induk: 'grp.pengaturan', label: 'Master Data', ikon: 'database', href: '/master', izin: ['master.lihat', 'master.kelola'], urutan: 10 },
  { kode: 'formulir', induk: 'grp.pengaturan', label: 'Formulir Asesmen', ikon: 'form-input', href: '/pengaturan/formulir', izin: ['pengaturan.ubah'], urutan: 20 },
  { kode: 'pengguna', induk: 'grp.pengaturan', label: 'Pengguna & Akses', ikon: 'shield-check', href: '/pengguna', izin: ['pengguna.lihat'], urutan: 30 },
  { kode: 'pengaturan-rs', induk: 'grp.pengaturan', label: 'Identitas & Dokumen RS', ikon: 'hospital', href: '/pengaturan', izin: ['pengaturan.lihat'], urutan: 40 },
  { kode: 'format-dokumen', induk: 'grp.pengaturan', label: 'Format Dokumen & Ekspor', ikon: 'printer', href: '/pengaturan/format-dokumen', izin: ['pengaturan.format_dokumen'], urutan: 45, kata_kunci: 'cetak kertas kop tanda tangan kuitansi resume label gelang excel csv pdf' },
  { kode: 'audit', induk: 'grp.pengaturan', label: 'Jejak Audit', ikon: 'activity', href: '/pengaturan/audit', izin: ['audit.lihat'], urutan: 50 },

  // ---------------------------------------------------------------- Sistem (Super Admin)
  { kode: 'grp.sistem', label: 'Sistem', urutan: 99 },
  { kode: 'sistem', induk: 'grp.sistem', label: 'Konsol Super Admin', ikon: 'settings-2', href: '/sistem', izin: ['sistem.kelola', 'sistem.integrasi', 'sistem.menu'], urutan: 10, kata_kunci: 'kredensial bpjs satusehat logo warna menu' },
];
