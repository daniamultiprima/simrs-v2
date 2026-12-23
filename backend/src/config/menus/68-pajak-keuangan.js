/**
 * MENU PAKET F1 — pajak Coretax (grup Akuntansi), e-Meterai, cicilan piutang pasien & terminal EDC (grup Keuangan).
 */
export default [
  { kode: 'akuntansi-pajak', induk: 'grp.akuntansi', label: 'Pajak & e-Bupot', ikon: 'receipt', href: '/akuntansi/pajak', izin: ['pajak.lihat', 'pajak.kelola'], urutan: 55, kata_kunci: 'pajak coretax bupot bp21 bppu bpmp bpa1 pph 21 23 npwp nitku ebupot' },
  { kode: 'emeterai', induk: 'grp.keuangan', label: 'e-Meterai', ikon: 'file-badge', href: '/kasir/e-meterai', izin: ['emeterai.lihat', 'emeterai.kelola'], urutan: 16, kata_kunci: 'meterai elektronik bea meterai peruri kuitansi invoice' },
  { kode: 'cicilan-piutang', induk: 'grp.keuangan', label: 'Cicilan Piutang Pasien', ikon: 'calendar-days', href: '/kasir/cicilan', izin: ['cicilan.lihat', 'cicilan.ajukan', 'cicilan.setujui'], urutan: 17, kata_kunci: 'cicilan angsuran janji bayar piutang pasien aging' },
  { kode: 'edc-terminal', induk: 'grp.keuangan', label: 'Terminal EDC', ikon: 'credit-card', href: '/kasir/edc', izin: ['edc.kelola', 'kasir.lihat'], urutan: 18, kata_kunci: 'edc ecr mesin kartu debit kredit approval terminal' },
];
