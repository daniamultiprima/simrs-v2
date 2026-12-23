/**
 * Izin modul pelayanan lanjut (kamar operasi, consent, gizi) & mutu
 * (INM, IKP, manajemen risiko, PPI, kepuasan & komplain).
 */
export default {
  ok: { label: 'Kamar Operasi', grup: 'Pelayanan', aksi: ['lihat', 'jadwal', 'layani'] },
  consent: { label: 'Persetujuan Umum & Tindakan', grup: 'Pelayanan', aksi: ['lihat', 'buat'] },
  gizi: { label: 'Pelayanan Gizi', grup: 'Penunjang', aksi: ['lihat', 'kelola'] },
  mutu: { label: 'Indikator Mutu', grup: 'Mutu & Keselamatan', aksi: ['lihat', 'input', 'kelola'] },
  ikp: { label: 'Insiden Keselamatan Pasien', grup: 'Mutu & Keselamatan', aksi: ['lapor', 'kelola'] },
  risiko: { label: 'Manajemen Risiko', grup: 'Mutu & Keselamatan', aksi: ['kelola'] },
  ppi: { label: 'Pencegahan & Pengendalian Infeksi', grup: 'Mutu & Keselamatan', aksi: ['lihat', 'input'] },
  kepuasan: { label: 'Survei Kepuasan', grup: 'Mutu & Keselamatan', aksi: ['lihat'] },
  komplain: { label: 'Pengaduan', grup: 'Mutu & Keselamatan', aksi: ['kelola'] },
};
