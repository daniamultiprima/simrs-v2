/**
 * REGISTRI EKSPOR DI BROWSER (exportExcel / exportCsv / ExportMenu dengan `sheets`).
 *
 * Ekspor SERVER (streaming) otomatis terdaftar dari katalog modules/ekspor/ekspor.datasets.js
 * dan laporan manajemen dari modules/laporan (kode `laporan-<nama>`), lihat
 * modules/format-dokumen/format.service.js → registriEkspor().
 *
 * `awalan`: nama berkas bawaan yang diawali salah satu awalan ini dikenali sebagai ekspor
 * tersebut (awalan terpanjang menang) — call site tidak perlu mengirim `kode`.
 */
export const EKSPOR_KLIEN = [
  { kode: 'rekap-kasir', nama: 'Rekap Kasir Harian', kategori: 'Keuangan', awalan: ['rekap-kasir'] },
  {
    kode: 'akuntansi',
    nama: 'Laporan Akuntansi (jurnal, buku besar, neraca, laba rugi, arus kas, aset, piutang, utang, unit cost)',
    kategori: 'Keuangan',
    awalan: ['register-aset', 'buku-besar', 'umur-hutang', 'umur-piutang', 'jurnal', 'neraca-saldo', 'posisi-keuangan', 'laba-rugi', 'perubahan-ekuitas', 'arus-kas', 'pendapatan', 'unit-cost'],
  },
  { kode: 'gaji', nama: 'Rekap Gaji Periode', kategori: 'SDM', awalan: ['gaji'] },
  { kode: 'jasa-pelayanan', nama: 'Distribusi Jasa Pelayanan (remunerasi)', kategori: 'SDM', awalan: ['jasa-pelayanan'] },
  { kode: 'ringkasan-pph21', nama: 'Ringkasan PPh 21', kategori: 'SDM', awalan: ['ringkasan-pph21'] },
  { kode: 'data-pegawai', nama: 'Data Pegawai (layar)', kategori: 'SDM', awalan: ['data-pegawai'] },
  { kode: 'rekap-presensi', nama: 'Rekap Presensi', kategori: 'SDM', awalan: ['rekap-presensi'] },
  { kode: 'rl', nama: 'Laporan RL (SIRS Kemenkes)', kategori: 'Pelaporan', awalan: ['RL*'] },
  { kode: 'skdr-w2', nama: 'SKDR Mingguan (W2)', kategori: 'Pelaporan', awalan: ['skdr-w2'] },
  { kode: 'aspak', nama: 'ASPAK Alat Kesehatan', kategori: 'Pelaporan', awalan: ['aspak-alat-kesehatan'] },
  { kode: 'sipnap', nama: 'SIPNAP Narkotika & Psikotropika', kategori: 'Pelaporan', awalan: ['sipnap'] },
  { kode: 'imunisasi-asik', nama: 'Imunisasi (ASIK)', kategori: 'Pelaporan', awalan: ['imunisasi-asik'] },
  { kode: 'laporan-ambulans', nama: 'Laporan Ambulans', kategori: 'Layanan', awalan: ['laporan-ambulans'] },
  // Klinis kritis (migrasi 640–643)
  { kode: 'igd-kinerja', nama: 'Kinerja IGD (waktu tanggap, LOS, boarding)', kategori: 'Layanan', awalan: ['igd-kinerja'] },
  { kode: 'ok-utilisasi', nama: 'Utilisasi Kamar Operasi', kategori: 'Layanan', awalan: ['ok-utilisasi'] },
  { kode: 'rrt-log', nama: 'Log Aktivasi RRT / Code Blue', kategori: 'Layanan', awalan: ['rrt-log'] },
  { kode: 'icu-pasien', nama: 'Daftar Pasien ICU / HCU', kategori: 'Layanan', awalan: ['icu-pasien'] },
  { kode: 'bank-darah', nama: 'Laporan Bank Darah', kategori: 'Layanan', awalan: ['bank-darah'] },
  { kode: 'laporan-cssd', nama: 'Laporan CSSD', kategori: 'Layanan', awalan: ['laporan-cssd'] },
  { kode: 'rekap-hd', nama: 'Rekap Hemodialisa', kategori: 'Layanan', awalan: ['rekap-hd'] },
  { kode: 'rekap-jenazah', nama: 'Rekap Pemulasaraan Jenazah', kategori: 'Layanan', awalan: ['rekap-jenazah'] },
  { kode: 'rekap-mcu', nama: 'Rekap Medical Check Up', kategori: 'Layanan', awalan: ['rekap-mcu'] },
  { kode: 'rekap-kfr', nama: 'Rekap Rehabilitasi Medik (KFR)', kategori: 'Layanan', awalan: ['rekap-kfr'] },
  { kode: 'obat-kronis', nama: 'Obat Kronis (kontrak)', kategori: 'Farmasi & Logistik', awalan: ['obat-kronis'] },
  { kode: 'perencanaan-kebutuhan', nama: 'Perencanaan Kebutuhan Barang', kategori: 'Farmasi & Logistik', awalan: ['perencanaan-kebutuhan'] },
  { kode: 'antibiogram', nama: 'Antibiogram', kategori: 'Penunjang', awalan: ['antibiogram'] },
  { kode: 'mutu-capaian', nama: 'Capaian Indikator Mutu', kategori: 'Mutu', awalan: ['capaian'] },
  { kode: 'pengkajian-rm', nama: 'Hasil Pengkajian Rekam Medis', kategori: 'Mutu', awalan: ['pengkajian-rm'] },
  { kode: 'ikp', nama: 'Insiden Keselamatan Pasien', kategori: 'Mutu', awalan: ['insiden-keselamatan-pasien'] },
  { kode: 'pathway', nama: 'Clinical Pathway (rekap)', kategori: 'Mutu', awalan: ['Kepatuhan_CP'] },
  { kode: 'visite', nama: 'Kepatuhan Visite (INM)', kategori: 'Mutu', awalan: ['INM7'] },
  { kode: 'hasil-impor', nama: 'Hasil Validasi Impor', kategori: 'Sistem', awalan: ['hasil-impor'] },
  { kode: 'dashboard-direksi', nama: 'Dashboard Direksi (KPI & drill-down)', kategori: 'Manajemen', awalan: ['dashboard-direksi'] },
];
