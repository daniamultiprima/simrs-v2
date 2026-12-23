/** Registri dokumen cetak — KLINIS KRITIS (ICU flowsheet, pra-operasi, RRT, kinerja IGD, utilisasi OK). Migrasi 640–643. */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'icu-flowsheet',
      nama: 'Lembar Observasi Intensif (ICU Flowsheet)',
      rute: ['/cetak/icu-flowsheet/[id]'],
      kertas: 'A4',
      orientasi: 'lanskap',
      judul: 'LEMBAR OBSERVASI INTENSIF (FLOWSHEET 24 JAM)',
      ttd: ['Perawat Penanggung Jawab', 'Dokter Penanggung Jawab Pelayanan'],
      catatan: 'Grid per jam: TTV & NEWS2, hemodinamik, ventilator, infus/titrasi, balans cairan, skor SOFA/APACHE II. Parameter ?tanggal=&jam_mulai=.',
    },
    {
      kode: 'pra-operasi',
      nama: 'Checklist Pra-Operasi & Serah Terima ke Kamar Operasi',
      rute: ['/cetak/pra-operasi/[id]'],
      judul: 'CHECKLIST PERSIAPAN PRA-OPERASI & SERAH TERIMA',
      ttd: ['Perawat Ruangan (Penyerah)', 'Perawat Kamar Operasi (Penerima)'],
    },
    {
      kode: 'rrt-aktivasi',
      nama: 'Catatan Aktivasi RRT / Code Blue',
      rute: ['/cetak/rrt/[id]'],
      judul: 'CATATAN AKTIVASI TIM REAKSI CEPAT / CODE BLUE',
      ttd: ['Ketua Tim'],
    },
    { kode: 'igd-kinerja', nama: 'Kinerja IGD — Waktu Tanggap, LOS & Boarding (cetak halaman)', rute: ['/igd/kinerja'], komponen: 'Layar', orientasi: 'lanskap' },
    { kode: 'ok-utilisasi', nama: 'Utilisasi Kamar Operasi (cetak halaman)', rute: ['/kamar-operasi/utilisasi'], komponen: 'Layar', orientasi: 'lanskap' },
  ],
};
