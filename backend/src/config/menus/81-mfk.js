/**
 * MENU MFK, LIMBAH B3 & VIGILANS ALKES (paket C1).
 *   Mutu & Keselamatan : Dashboard MFK, K3RS, Kesiapsiagaan Bencana (rencana, simulasi, korban massal), ICRA
 *   Logistik & Aset    : Limbah B3 (logbook, TPS, manifes, neraca SPEED), Bahan B3 & MSDS, Utilitas & Inspeksi,
 *                        Vigilans Alkes (KTD alat kesehatan → e-Watch)
 * Dasar: Permenkes 66/2016 (K3RS), Permenkes 1/2026 Ps. 103–105, PP 22/2021 & SE Keslan 2266/2026 (limbah B3),
 * Permenkes 5/2026 Ps. 104 (vigilans), STARKES MFK/PPI.
 */
export default [
  { kode: 'mfk', induk: 'grp.mutu', label: 'Dashboard MFK', ikon: 'shield-check', href: '/mfk', izin: ['mfk.lihat'], urutan: 70, kata_kunci: 'mfk manajemen fasilitas keselamatan k3 bencana utilitas limbah' },
  { kode: 'mfk-k3rs', induk: 'grp.mutu', label: 'K3RS & Kecelakaan Kerja', ikon: 'syringe', href: '/mfk/k3rs', izin: ['k3rs.lapor', 'k3rs.lihat', 'k3rs.kelola'], urutan: 72, kata_kunci: 'k3rs kecelakaan kerja tertusuk jarum needle stick pajanan pep pak penyakit akibat kerja' },
  { kode: 'mfk-bencana', induk: 'grp.mutu', label: 'Kesiapsiagaan Bencana', ikon: 'siren', href: '/mfk/bencana', izin: ['bencana.lihat', 'bencana.kelola', 'bencana.korban'], urutan: 74, kata_kunci: 'bencana hospital disaster plan hdp simulasi korban massal mci triase code' },
  { kode: 'mfk-icra', induk: 'grp.mutu', label: 'ICRA Renovasi & Konstruksi', ikon: 'hand', href: '/mfk/icra', izin: ['icra.lihat', 'icra.ajukan', 'icra.setujui'], urutan: 76, kata_kunci: 'icra infection control risk assessment renovasi konstruksi ppi' },
  { kode: 'limbah-b3', induk: 'grp.logistik', label: 'Limbah B3', ikon: 'package', href: '/limbah-b3', izin: ['limbah_b3.lihat', 'limbah_b3.catat', 'limbah_b3.kelola'], urutan: 96, kata_kunci: 'limbah b3 medis infeksius tps manifest festronik speed klh neraca timbulan' },
  { kode: 'mfk-b3', induk: 'grp.logistik', label: 'Bahan B3 & MSDS', ikon: 'flask-conical', href: '/mfk/b3', izin: ['b3.lihat', 'b3.inventaris', 'b3.kelola'], urutan: 97, kata_kunci: 'b3 bahan kimia berbahaya msds sds lembar data keselamatan ghs' },
  { kode: 'mfk-utilitas', induk: 'grp.logistik', label: 'Utilitas & Inspeksi', ikon: 'gauge', href: '/mfk/utilitas', izin: ['utilitas.lihat', 'utilitas.catat', 'utilitas.kelola'], urutan: 98, kata_kunci: 'utilitas listrik pln genset uji beban air gas medis oksigen ipsrs inspeksi' },
  { kode: 'alat-vigilans', induk: 'grp.logistik', label: 'Vigilans Alkes (KTD)', ikon: 'shield-alert', href: '/alat/vigilans', izin: ['vigilans_alkes.lapor', 'vigilans_alkes.lihat', 'vigilans_alkes.kelola'], urutan: 99, kata_kunci: 'vigilans ktd alat kesehatan e-watch alkes implan kejadian tidak diinginkan' },
];
