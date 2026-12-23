/**
 * Menu Manajemen Bed, Kepatuhan KRIS, dan MPP (grup Pelayanan) — backlog P1-07, P1-08, P2-03.
 */
export default [
  { kode: 'manajemen-bed', induk: 'grp.pelayanan', label: 'Manajemen Bed', ikon: 'bed', href: '/rawat-inap/manajemen-bed', izin: ['bed.lihat'], urutan: 32, kata_kunci: 'bed management daftar tunggu permintaan bed housekeeping kebersihan turnaround okupansi bor rencana pulang order pulang' },
  { kode: 'kris', induk: 'grp.pelayanan', label: 'Kepatuhan KRIS & Sarana TT', ikon: 'clipboard-check', href: '/rawat-inap/kris', izin: ['kris.lihat', 'kris.kelola'], urutan: 34, kata_kunci: 'kris kelas rawat inap standar 12 kriteria alokasi tt jkn isolasi kredensialing sarana tempat tidur' },
  { kode: 'mpp', induk: 'grp.pelayanan', label: 'Manajer Pelayanan Pasien', ikon: 'user-round-check', href: '/mpp', izin: ['mpp.lihat', 'mpp.tulis'], urutan: 36, kata_kunci: 'mpp case manager manajer pelayanan pasien discharge planning rencana pulang los' },
];
