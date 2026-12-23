/** Registri dokumen cetak — ESTIMASI BIAYA SEBELUM LAYANAN (N2-27). */
export default {
  kategori: 'Keuangan & Administrasi',
  dokumen: [
    {
      kode: 'estimasi-biaya',
      nama: 'Estimasi Biaya Pelayanan & Persetujuan Pasien',
      rute: ['/cetak/estimasi-biaya/[id]'],
      judul: 'ESTIMASI BIAYA PELAYANAN',
      ttd: ['Pasien / Wali', 'Petugas'],
      catatan: 'Perkiraan biaya (rentang minimum–maksimum) dari tarif & kontrak penjamin yang berlaku; bukan tagihan. Hak pasien atas informasi perkiraan biaya (Permenkes 290/2008 Ps. 7).',
    },
  ],
};
