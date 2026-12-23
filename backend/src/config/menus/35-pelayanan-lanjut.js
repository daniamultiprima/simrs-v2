/**
 * Menu pelayanan lanjut & mutu.
 * Kamar Operasi & Consent di grup Pelayanan, Gizi di grup Penunjang,
 * dan grup baru "Mutu & Keselamatan" (Permenkes 6/2026 Ps. 67–68).
 */
export default [
  { kode: 'kamar-operasi', induk: 'grp.pelayanan', label: 'Kamar Operasi', ikon: 'scissors', href: '/kamar-operasi', izin: ['ok.lihat'], urutan: 40, kata_kunci: 'ok operasi bedah jadwal checklist' },
  { kode: 'consent', induk: 'grp.pelayanan', label: 'Persetujuan Umum & Tindakan', ikon: 'file-signature', href: '/consent', izin: ['consent.lihat'], urutan: 50, kata_kunci: 'general informed consent persetujuan tindakan tanda tangan' },
  { kode: 'gizi', induk: 'grp.penunjang', label: 'Pelayanan Gizi', ikon: 'utensils', href: '/gizi', izin: ['gizi.lihat'], urutan: 50, kata_kunci: 'diet makanan etiket nutrisi' },

  { kode: 'grp.mutu', label: 'Mutu & Keselamatan', urutan: 80 },
  { kode: 'mutu-inm', induk: 'grp.mutu', label: 'Indikator Mutu Nasional', ikon: 'target', href: '/mutu', izin: ['mutu.lihat'], urutan: 10, kata_kunci: 'inm indikator mutu pmkp' },
  { kode: 'mutu-rs', induk: 'grp.mutu', label: 'Indikator RS & Unit', ikon: 'chart-line', href: '/mutu/indikator', izin: ['mutu.lihat'], urutan: 20 },
  // Setiap petugas WAJIB dapat melaporkan insiden (budaya keselamatan / just culture) → tanpa izin khusus.
  { kode: 'lapor-insiden', induk: 'grp.mutu', label: 'Lapor Insiden', ikon: 'siren', href: '/lapor-insiden', urutan: 5, kata_kunci: 'lapor insiden ikp keselamatan pasien' },
  { kode: 'mutu-ikp', induk: 'grp.mutu', label: 'Insiden Keselamatan Pasien', ikon: 'triangle-alert', href: '/mutu/insiden', izin: ['ikp.lapor', 'ikp.kelola'], urutan: 30, kata_kunci: 'insiden ktd knc ktc kpc sentinel keselamatan pasien' },
  { kode: 'mutu-risiko', induk: 'grp.mutu', label: 'Manajemen Risiko', ikon: 'shield-alert', href: '/mutu/risiko', izin: ['risiko.kelola', 'mutu.lihat'], urutan: 40 },
  { kode: 'ppi', induk: 'grp.mutu', label: 'Pengendalian Infeksi (PPI)', ikon: 'hand', href: '/ppi', izin: ['ppi.lihat'], urutan: 50, kata_kunci: 'infeksi hais kebersihan tangan apd surveilans' },
  { kode: 'kepuasan', induk: 'grp.mutu', label: 'Survei Kepuasan & Pengaduan', ikon: 'smile', href: '/kepuasan', izin: ['kepuasan.lihat', 'komplain.kelola'], urutan: 60, kata_kunci: 'survei ikm komplain pengaduan' },
];
