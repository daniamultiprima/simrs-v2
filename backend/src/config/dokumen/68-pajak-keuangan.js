/** Registri dokumen cetak — paket F1 (cicilan piutang pasien, N3-10). */
export default {
  kategori: 'Keuangan & Administrasi',
  dokumen: [
    {
      kode: 'cicilan-piutang',
      nama: 'Surat Pernyataan Janji Bayar & Jadwal Angsuran',
      rute: ['/cetak/cicilan/[id]'],
      judul: 'SURAT PERNYATAAN JANJI BAYAR',
      ttd: ['Pasien / Penanggung', 'Petugas Kasir'],
      catatan: 'Ditandatangani pasien/penanggung saat rencana cicilan disetujui. Izin cicilan.lihat.',
    },
  ],
};
