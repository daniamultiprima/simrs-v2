/** Registri dokumen cetak — paket F2: laporan basis SAP (BLU/BLUD), SP3B, RBA/anggaran. */
export default {
  kategori: 'Keuangan & Administrasi',
  dokumen: [
    {
      kode: 'blu-laporan-sap',
      nama: 'Laporan Keuangan Basis SAP (LRA, LO, Neraca, LPE, LAK, LP-SAL, CaLK)',
      rute: ['/cetak/blu/[laporan]'],
      judul: '',
      ttd: ['Pemimpin BLU/BLUD', 'Pejabat Keuangan'],
      catatan: 'Judul bawaan = nama laporan. Hanya aktif bila bentuk pengelolaan keuangan BLU/BLUD (izin blu.lihat).',
    },
    {
      kode: 'sp3b',
      nama: 'SP3B — Surat Permintaan Pengesahan Pendapatan, Belanja & Pembiayaan',
      rute: ['/cetak/sp3b/[id]'],
      judul: 'SURAT PERMINTAAN PENGESAHAN PENDAPATAN, BELANJA DAN PEMBIAYAAN',
      ttd: ['Pemimpin BLU/BLUD'],
      catatan: 'Permendagri 79/2018 Ps. 69 & Permendagri 77/2020 (BLUD); BLU: pengesahan ke KPPN.',
    },
    {
      kode: 'rba-anggaran',
      nama: 'Rencana Bisnis dan Anggaran / RKAP',
      rute: ['/cetak/rba/[id]'],
      judul: 'RENCANA BISNIS DAN ANGGARAN',
      ttd: ['Pemimpin BLU/BLUD', 'Pejabat Keuangan'],
      catatan: 'Permendagri 79/2018 Ps. 59 (ringkasan, rincian, perkiraan harga, ambang batas, perkiraan maju).',
    },
  ],
};
