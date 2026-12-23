/** Registri dokumen cetak — paket C1: limbah B3 (N1-03), K3RS (N2-17), vigilans alkes (N2-21). Migrasi 701–703. */
export default {
  kategori: 'Mutu, K3 & Lingkungan',
  dokumen: [
    {
      kode: 'neraca-limbah-b3',
      nama: 'Neraca Limbah B3 per Periode (bahan pelaporan SPEED)',
      rute: ['/cetak/neraca-limbah-b3/[periode]'],
      orientasi: 'lanskap',
      judul: 'NERACA LIMBAH BAHAN BERBAHAYA DAN BERACUN (B3)',
      ttd: ['Penanggung jawab pengelolaan limbah B3', 'Direktur'],
      catatan: 'PP 22/2021, Permen LHK 6/2021, SE Dirjen Keslan HK.02.02/D/2266/2026 — neraca per jenis, penyerahan ke pihak ketiga, daftar manifes Festronik.',
    },
    {
      kode: 'k3rs-bulanan',
      nama: 'Formulir 1 Laporan Bulanan K3RS',
      rute: ['/cetak/k3rs-bulanan/[periode]'],
      judul: 'FORMULIR LAPORAN BULANAN KESELAMATAN DAN KESEHATAN KERJA RUMAH SAKIT (K3RS)',
      ttd: ['Direktur Rumah Sakit', 'Ketua Komite/Kepala Instalasi K3RS'],
      catatan: 'Permenkes 66/2016 Ps. 23 & Formulir 1.',
    },
    {
      kode: 'ktd-alkes',
      nama: 'Formulir Laporan KTD Alat Kesehatan (Lampiran 3 Juknis)',
      rute: ['/cetak/ktd-alkes/[id]'],
      judul: 'FORMULIR LAPORAN KEJADIAN TIDAK DIINGINKAN (KTD) ALAT KESEHATAN',
      ttd: ['Pelapor', 'Kepala IPSRS / Komite Mutu'],
      catatan: 'Permenkes 5/2026 Ps. 104; Juknis Tata Cara Pelaporan KTD Alkes (Ditjen Farmalkes 2020) — acuan input e-Watch Alkes.',
    },
  ],
};
