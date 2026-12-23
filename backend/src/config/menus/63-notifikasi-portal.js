/**
 * Menu paket D1 (migrasi 710–714): waktu tunggu & kekosongan obat, resep ulang portal,
 * kotak masuk WhatsApp, materi edukasi & akses keluarga portal pasien.
 */
export default [
  { kode: 'farmasi-waktu-tunggu', induk: 'grp.penunjang', label: 'Waktu Tunggu Obat', ikon: 'gauge', href: '/farmasi/waktu-tunggu', izin: ['farmasi.lihat', 'farmasi.telaah', 'farmasi.serah', 'laporan.operasional'], urutan: 31, kata_kunci: 'waktu tunggu obat racikan non racikan spm kepmenkes 129 2008 30 menit 60 menit' },
  { kode: 'farmasi-kekosongan', induk: 'grp.penunjang', label: 'Kekosongan Obat', ikon: 'package', href: '/farmasi/kekosongan', izin: ['obat_kosong.lihat', 'obat_kosong.verifikasi', 'obat_kosong.bayar', 'farmasi.serah'], urutan: 32, kata_kunci: 'kekosongan obat kosong stok kritis fornas beli di luar penggantian biaya jkn bpjs ombudsman' },
  { kode: 'farmasi-resep-ulang', induk: 'grp.penunjang', label: 'Resep Ulang Portal', ikon: 'repeat', href: '/farmasi/resep-ulang', izin: ['resep_ulang.lihat', 'resep_ulang.validasi'], urutan: 33, kata_kunci: 'resep ulang obat kronis prb portal pasien permintaan' },
  { kode: 'wa-inbox', induk: 'grp.pendaftaran', label: 'Kotak Masuk WhatsApp', ikon: 'messages-square', href: '/notifikasi/inbox', izin: ['wa_inbox.lihat', 'wa_inbox.balas'], urutan: 45, kata_kunci: 'whatsapp chatbot inbox percakapan balas pasien' },
  { kode: 'portal-edukasi', induk: 'grp.pendaftaran', label: 'Edukasi & Akses Keluarga Portal', ikon: 'book-open', href: '/portal-pasien/edukasi', izin: ['edukasi.kelola', 'portal.kelola'], urutan: 41, kata_kunci: 'edukasi pasien pkrs materi portal akses keluarga wali' },
];
