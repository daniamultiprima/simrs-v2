/**
 * MENU GRUP RS / MULTI-RS FEDERASI (modules/grup-rs, ANALISIS-GAP-2026-NOV N3-04).
 * Setiap RS tetap satu instalasi; satu instalasi menjadi HUB, yang lain ANGGOTA (docs/GRUP-RS.md).
 */
export default [
  { kode: 'grp.grup-rs', label: 'Grup RS', urutan: 95 },
  {
    kode: 'grup-rs-dashboard',
    induk: 'grp.grup-rs',
    label: 'Dashboard Grup RS',
    ikon: 'building-2',
    href: '/grup-rs',
    izin: ['grup_rs.lihat', 'grup_rs.kelola', 'grup_rs.sso'],
    urutan: 10,
    kata_kunci: 'multi rs grup konsolidasi kpi bor alos toi bto pendapatan klaim pending inm satusehat perbandingan antar rs hub anggota sso',
  },
  { kode: 'grup-rs-master', induk: 'grp.grup-rs', label: 'Master Bersama', ikon: 'database', href: '/grup-rs/master', izin: ['grup_rs.master'], urutan: 20, kata_kunci: 'formularium obat high alert lasa tarif acuan icd layanan templat formulir paket versi sinkron' },
  { kode: 'grup-rs-rujukan', induk: 'grp.grup-rs', label: 'Rujukan Grup', ikon: 'send', href: '/grup-rs/rujukan', izin: ['grup_rs.rujukan'], urutan: 30, kata_kunci: 'rujukan internal antar rs anggota grup terima tolak' },
  { kode: 'grup-rs-pengaturan', induk: 'grp.grup-rs', label: 'Pengaturan Grup RS', ikon: 'settings-2', href: '/grup-rs/pengaturan', izin: ['grup_rs.kelola'], urutan: 40, kata_kunci: 'hub anggota aktivasi kunci m2m rotasi cabut sso pemetaan peran log' },
];
