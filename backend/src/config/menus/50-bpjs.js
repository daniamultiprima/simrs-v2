/**
 * Menu Bridging BPJS (urutan 50) & Rekam Medis & Klaim (urutan 55).
 */
const BPJS = ['bpjs.lihat', 'bpjs.sep', 'bpjs.rujukan', 'bpjs.kontrol', 'bpjs.monitoring', 'bpjs.antrean', 'bpjs.aplicares', 'bpjs.mapping'];

export default [
  { kode: 'grp.bpjs', label: 'Bridging BPJS', urutan: 50 },
  { kode: 'bpjs-beranda', induk: 'grp.bpjs', label: 'Ringkasan BPJS', ikon: 'shield-plus', href: '/bpjs', izin: BPJS, urutan: 5, kata_kunci: 'bpjs vclaim jkn' },
  { kode: 'bpjs-peserta', induk: 'grp.bpjs', label: 'Cek Kepesertaan', ikon: 'id-card', href: '/bpjs/peserta', izin: ['bpjs.lihat', 'pendaftaran.lihat'], urutan: 10, kata_kunci: 'cek peserta nik kartu' },
  { kode: 'bpjs-sep', induk: 'grp.bpjs', label: 'SEP', ikon: 'file-badge', href: '/bpjs/sep', izin: ['bpjs.lihat', 'bpjs.sep'], urutan: 20, kata_kunci: 'surat eligibilitas peserta' },
  { kode: 'bpjs-rujukan', induk: 'grp.bpjs', label: 'Rujukan', ikon: 'send', href: '/bpjs/rujukan', izin: ['bpjs.lihat', 'bpjs.rujukan'], urutan: 30, kata_kunci: 'rujukan masuk keluar khusus' },
  { kode: 'bpjs-kontrol', induk: 'grp.bpjs', label: 'Rencana Kontrol & SPRI', ikon: 'calendar-check', href: '/bpjs/kontrol', izin: ['bpjs.lihat', 'bpjs.kontrol'], urutan: 40, kata_kunci: 'surat kontrol spri' },
  { kode: 'bpjs-prb', induk: 'grp.bpjs', label: 'Program Rujuk Balik', ikon: 'repeat', href: '/bpjs/prb', izin: ['bpjs.lihat', 'bpjs.prb'], urutan: 50, kata_kunci: 'program rujuk balik srb' },
  { kode: 'bpjs-lpk', induk: 'grp.bpjs', label: 'Lembar Pengajuan Klaim', ikon: 'clipboard-list', href: '/bpjs/lpk', izin: ['bpjs.lpk'], urutan: 60, kata_kunci: 'lembar pengajuan klaim' },
  { kode: 'bpjs-monitoring', induk: 'grp.bpjs', label: 'Monitoring VClaim', ikon: 'activity', href: '/bpjs/monitoring', izin: ['bpjs.monitoring'], urutan: 70, kata_kunci: 'monitoring kunjungan klaim histori' },
  { kode: 'bpjs-antrean', induk: 'grp.bpjs', label: 'Antrean Online', ikon: 'smartphone', href: '/bpjs/antrean', izin: ['bpjs.antrean'], urutan: 80, kata_kunci: 'mobile jkn taskid booking' },
  { kode: 'bpjs-aplicares', induk: 'grp.bpjs', label: 'Aplicares', ikon: 'bed-single', href: '/bpjs/aplicares', izin: ['bpjs.aplicares'], urutan: 90, kata_kunci: 'ketersediaan kamar tempat tidur' },
  { kode: 'bpjs-mapping', induk: 'grp.bpjs', label: 'Referensi & Mapping', ikon: 'link-2', href: '/bpjs/mapping', izin: ['bpjs.mapping'], urutan: 95, kata_kunci: 'mapping poli dokter dpjp referensi' },

  { kode: 'grp.rekam-medis', label: 'Rekam Medis & Klaim', urutan: 55 },
  { kode: 'klaim-koding', induk: 'grp.rekam-medis', label: 'Koding & Kelengkapan', ikon: 'file-check-2', href: '/klaim/koding', izin: ['klaim.koding', 'klaim.lihat'], urutan: 10, kata_kunci: 'koding icd kelengkapan rekam medis' },
  { kode: 'klaim-jkn', induk: 'grp.rekam-medis', label: 'Klaim JKN', ikon: 'receipt', href: '/klaim', izin: ['klaim.lihat', 'klaim.kelola'], urutan: 20, kata_kunci: 'klaim e-klaim inacbg idrg grouping' },
];
