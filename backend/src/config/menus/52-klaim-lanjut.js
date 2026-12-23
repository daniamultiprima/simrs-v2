/**
 * Menu klaim JKN lanjutan (ANALISIS-GAP-2026-NOV N2-01 pending/dispute, N2-02 BA & denda keterlambatan,
 * N2-07 pencegahan kecurangan, pengaturan klaim lanjutan). Grup induk grp.rekam-medis ada di 50-bpjs.js.
 */
export default [
  { kode: 'klaim-sengketa', induk: 'grp.rekam-medis', label: 'Pending & Dispute Klaim', ikon: 'triangle-alert', href: '/klaim/sengketa', izin: ['klaim.lihat', 'klaim.koding', 'klaim.kelola'], urutan: 30, kata_kunci: 'pending dispute verifikasi bpjs tkmkb sengketa klaim tenggat sla impor hasil verifikasi' },
  { kode: 'klaim-denda', induk: 'grp.rekam-medis', label: 'BA Kelengkapan & Denda Bayar', ikon: 'receipt-text', href: '/klaim/denda', izin: ['klaim.lihat', 'klaim.kelola'], urutan: 35, kata_kunci: 'berita acara kelengkapan berkas jatuh tempo denda keterlambatan bayar bpjs ganti rugi 1 persen perpres 82 2018' },
  { kode: 'klaim-fraud', induk: 'grp.rekam-medis', label: 'Pencegahan Kecurangan JKN', ikon: 'shield-alert', href: '/klaim/fraud', izin: ['klaim.fraud'], urutan: 40, kata_kunci: 'fraud kecurangan tim pk upcoding readmisi fragmentasi cloning cppt permenkes 16 2019' },
  { kode: 'klaim-pengaturan', induk: 'grp.rekam-medis', label: 'Pengaturan Klaim JKN', ikon: 'settings-2', href: '/klaim/pengaturan', izin: ['klaim.kelola'], urutan: 45, kata_kunci: 'pengaturan klaim kedaluwarsa sitb payor e-klaim sla denda ambang fraud batas kirim' },
];
