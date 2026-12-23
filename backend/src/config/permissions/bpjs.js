/**
 * Izin modul Bridging BPJS & Klaim JKN.
 */
export default {
  bpjs: {
    label: 'Bridging BPJS Kesehatan',
    grup: 'BPJS & Klaim',
    aksi: ['lihat', 'sep', 'rujukan', 'kontrol', 'prb', 'lpk', 'monitoring', 'antrean', 'aplicares', 'mapping'],
  },
  klaim: {
    label: 'Klaim JKN (koding, grouping, verifikasi, pembayaran)',
    grup: 'BPJS & Klaim',
    // fraud: analitik pola & register kasus kecurangan JKN — hanya Tim PK (Permenkes 16/2019, migrasi 674).
    aksi: ['lihat', 'koding', 'kelola', 'fraud'],
  },
};
