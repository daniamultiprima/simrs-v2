/** Registri dokumen cetak — KARTU IMUNISASI ANAK. Migrasi 807, modules/imunisasi (jadwal KMK 1098/2024). */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'kartu-imunisasi',
      nama: 'Kartu Imunisasi Anak',
      rute: ['/cetak/imunisasi/[pasienId]'],
      judul: 'KARTU IMUNISASI',
      ttd: ['Petugas Imunisasi'],
      bagian: [
        { kode: 'riwayat', label: 'Riwayat dosis (RS & luar RS)' },
        { kode: 'jadwal', label: 'Status jadwal & imunisasi kejar' },
      ],
      catatan: 'Per pasien: identitas anak, dosis yang diberikan di RS (lot, petugas) & tercatat di luar RS (Buku KIA), status IDL/baduta lengkap. Jadwal program sesuai KMK HK.01.07/MENKES/1098/2024.',
    },
  ],
};
