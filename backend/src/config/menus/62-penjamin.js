/**
 * Menu: Kontrak Penjamin (asuransi/perusahaan), monitoring biaya JKN, obat kronis,
 * booking online & portal pasien, serta pusat notifikasi.
 */
export default [
  { kode: 'grp.penjamin', label: 'Penjamin & Jaminan', urutan: 62 },
  { kode: 'kontrak-penjamin', induk: 'grp.penjamin', label: 'Kontrak Penjamin', ikon: 'handshake', href: '/kontrak-penjamin', izin: ['penjamin.lihat', 'penjamin.kontrak'], urutan: 10, kata_kunci: 'asuransi perusahaan plafon diskon eksklusi' },
  { kode: 'cek-jaminan', induk: 'grp.penjamin', label: 'Cek Jaminan', ikon: 'shield-question', href: '/kontrak-penjamin/cek-jaminan', izin: ['penjamin.lihat', 'penjamin.kontrak', 'pendaftaran.lihat'], urutan: 20, kata_kunci: 'eligibilitas peserta plafon' },
  { kode: 'invoice-penjamin', induk: 'grp.penjamin', label: 'Tagihan ke Penjamin', ikon: 'file-spreadsheet', href: '/kontrak-penjamin/invoice', izin: ['penjamin.invoice'], urutan: 30, kata_kunci: 'invoice kolektif piutang asuransi' },
  { kode: 'harga-obat-penjamin', induk: 'grp.penjamin', label: 'Harga Obat per Penjamin', ikon: 'tags', href: '/kontrak-penjamin/harga-obat', izin: ['penjamin.kontrak'], urutan: 40, kata_kunci: 'margin tunai non tunai' },
  { kode: 'monitoring-jkn', induk: 'grp.penjamin', label: 'Monitoring Biaya JKN', ikon: 'gauge', href: '/kontrak-penjamin/monitoring-jkn', izin: ['penjamin.lihat', 'klaim.lihat', 'kasir.lihat'], urutan: 50, kata_kunci: 'limit price plafon ina-cbg bpjs' },
  { kode: 'obat-kronis', induk: 'grp.penjamin', label: 'Obat Kronis JKN', ikon: 'pill-bottle', href: '/kontrak-penjamin/obat-kronis', izin: ['farmasi.lihat', 'klaim.lihat'], urutan: 60, kata_kunci: 'obat 23 hari prb apotek online' },
  { kode: 'booking-online', induk: 'grp.pendaftaran', label: 'Portal Pasien & Booking', ikon: 'smartphone', href: '/portal-pasien', izin: ['portal.kelola', 'pendaftaran.lihat'], urutan: 40, kata_kunci: 'booking web portal pasien rilis hasil' },
  { kode: 'notifikasi', induk: 'grp.pengaturan', label: 'Notifikasi WA & Email', ikon: 'bell-ring', href: '/notifikasi', izin: ['notifikasi.kelola'], urutan: 45, kata_kunci: 'whatsapp email pengingat template' },
];
