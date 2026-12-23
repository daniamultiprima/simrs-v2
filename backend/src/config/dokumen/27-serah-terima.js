/** Registri dokumen cetak — SERAH TERIMA DINAS SBAR (N3-15, migrasi 749). */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'serah-terima',
      nama: 'Serah Terima Dinas (SBAR) per Pasien',
      rute: ['/cetak/serah-terima/[id]'],
      judul: 'SERAH TERIMA DINAS (SBAR)',
      catatan: 'Isi SBAR & cuplikan data RME yang dibekukan saat diserahkan; penerima menandatangani dengan autentikasi ulang akun.',
    },
    {
      kode: 'serah-terima-ruang',
      nama: 'Lembar Serah Terima Dinas Ruangan (SBAR)',
      rute: ['/cetak/serah-terima-ruang/[id]'],
      judul: 'LEMBAR SERAH TERIMA DINAS RUANGAN (SBAR)',
      catatan: 'Semua pasien satu ruang & satu shift yang sudah diserahkan; parameter ?tanggal=&shift_id=.',
    },
  ],
};
