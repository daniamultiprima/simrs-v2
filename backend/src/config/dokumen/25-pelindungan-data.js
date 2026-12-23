/**
 * Dokumen cetak PELINDUNGAN DATA PRIBADI, MODE DOWNTIME, dan ASESMEN KEAMANAN (migrasi 620–623).
 */
export default {
  kategori: 'Pelindungan Data & Keamanan',
  dokumen: [
    { kode: 'ropa', nama: 'Catatan Kegiatan Pemrosesan Data Pribadi (ROPA)', rute: ['/cetak/ropa'], orientasi: 'lanskap', judul: 'CATATAN KEGIATAN PEMROSESAN DATA PRIBADI', ttd: ['Pejabat Pelindungan Data Pribadi'], catatan: 'UU 27/2022 Ps. 31; PP 33/2026' },
    { kode: 'dpia', nama: 'Penilaian Dampak Pelindungan Data Pribadi (DPIA)', rute: ['/cetak/dpia/[id]'], judul: 'PENILAIAN DAMPAK PELINDUNGAN DATA PRIBADI', ttd: ['Penyusun', 'Pejabat Pelindungan Data Pribadi'] },
    { kode: 'notifikasi-insiden-pdp', nama: 'Surat Pemberitahuan Kegagalan Pelindungan Data Pribadi', rute: ['/cetak/notifikasi-insiden/[id]'], judul: 'PEMBERITAHUAN KEGAGALAN PELINDUNGAN DATA PRIBADI', ttd: ['Direktur', 'Pejabat Pelindungan Data Pribadi'], catatan: 'UU 27/2022 Ps. 46 — paling lambat 3×24 jam' },
    { kode: 'tanda-terima-salinan-rm', nama: 'Tanda Terima Pelepasan Informasi / Salinan Rekam Medis', rute: ['/cetak/pelepasan-informasi/[id]'], judul: 'TANDA TERIMA SALINAN REKAM MEDIS', ttd: ['Penerima', 'Petugas Rekam Medis'], salinan: 2 },
    { kode: 'formulir-downtime', nama: 'Formulir Kertas Mode Downtime', rute: ['/cetak/formulir-downtime/[jenis]'], judul: '', ttd: ['Petugas'], catatan: 'Pendaftaran darurat, CPPT, pemberian obat, permintaan penunjang, sensus harian (MRMIK 13.1)' },
    { kode: 'laporan-asesmen-keamanan', nama: 'Laporan Self Security Assessment', rute: ['/cetak/asesmen-keamanan/[id]'], judul: 'LAPORAN SELF SECURITY ASSESSMENT SIMRS', ttd: ['Penanggung Jawab TI', 'Mengetahui, Direktur'] },
  ],
};
