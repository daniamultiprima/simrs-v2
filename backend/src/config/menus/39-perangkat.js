/**
 * Menu GATEWAY PERANGKAT MEDIS (IHE PCD-01) & NURSE CALL — grup Pelayanan (N3-13, migrasi 747).
 */
export default [
  { kode: 'perangkat-antrian', induk: 'grp.pelayanan', label: 'Validasi Data Perangkat', ikon: 'activity', href: '/perangkat', izin: ['perangkat.lihat', 'perangkat.validasi', 'perangkat.kelola'], urutan: 41, kata_kunci: 'monitor pasien ventilator pompa infus ihe pcd hl7 oru gateway perangkat validasi perawat flowsheet icu' },
  { kode: 'nurse-call', induk: 'grp.pelayanan', label: 'Nurse Call', ikon: 'bell-ring', href: '/perangkat/nurse-call', izin: ['nurse_call.lihat', 'nurse_call.laporan', 'nurse_call.kelola'], urutan: 42, kata_kunci: 'nurse call bel panggilan perawat waktu respons kris k04 titik panggil toilet darurat' },
];
