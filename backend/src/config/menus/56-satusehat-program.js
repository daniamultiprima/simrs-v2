/**
 * MENU PAKET B2 — SMPK (N2-10), Data Kelahiran → akta digital (N2-11), use case program SATUSEHAT (N2-12),
 * registri KJSU (N1-13).
 */
export default [
  { kode: 'smpk', induk: 'grp.rekam-medis', label: 'Sertifikat Penyebab Kematian (SMPK)', ikon: 'file-signature', href: '/smpk', izin: ['surat.lihat', 'surat.tambah'], urutan: 30, kata_kunci: 'surat kematian sertifikat medis penyebab kematian who icd-10 cara mati doa autopsi jenazah' },
  { kode: 'registri-kjsu', induk: 'grp.rekam-medis', label: 'Registri KJSU', ikon: 'clipboard-list', href: '/registri-kjsu', izin: ['registri.lihat', 'registri.tulis', 'registri.verifikasi'], urutan: 31, kata_kunci: 'registri kanker jantung stroke uronefrologi tnm nihss stemi door to balloon registrar verifikator' },
  { kode: 'satusehat-kelahiran', induk: 'grp.integrasi-nasional', label: 'Data Kelahiran (Akta)', ikon: 'file-badge', href: '/satusehat/kelahiran', izin: ['rme.lihat', 'pelaporan.lihat'], urutan: 14, kata_kunci: 'akta kelahiran siak dukcapil skl surat keterangan lahir pelapor saksi task' },
  { kode: 'satusehat-usecase', induk: 'grp.integrasi-nasional', label: 'Use Case Program SATUSEHAT', ikon: 'list-tree', href: '/satusehat/program', izin: ['satusehat.lihat', 'satusehat.kirim', 'satusehat.mapping'], urutan: 15, kata_kunci: 'tb sitb hiv gigi odontogram mcu inc neonatus shk smpk registri sandbox playbook' },
];
