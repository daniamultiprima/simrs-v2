/** Registri dokumen cetak — JASA PELAYANAN berbasis aturan (remunerasi, modules/jaspel). */
export default {
  kategori: 'Keuangan & Administrasi',
  dokumen: [
    {
      kode: 'rekap-jasa-pelayanan',
      nama: 'Rekap Distribusi Jasa Pelayanan',
      rute: ['/cetak/jasa-pelayanan/[id]'],
      judul: 'REKAP DISTRIBUSI JASA PELAYANAN',
      ttd: ['Kepala Bagian SDM'],
      catatan: 'Rahasia (izin jaspel.lihat). Hanya distribusi yang sudah ditetapkan ke periode gaji.',
    },
  ],
};
