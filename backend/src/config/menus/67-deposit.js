/**
 * Menu: deposit / uang muka pasien (billing/deposit.service.js) — terima, pakai, pengembalian
 * dengan persetujuan.
 */
export default [
  {
    kode: 'deposit-pasien',
    induk: 'grp.keuangan',
    label: 'Deposit Pasien',
    ikon: 'piggy-bank',
    href: '/kasir/deposit',
    izin: ['kasir.lihat', 'kasir.deposit', 'kasir.deposit_setuju'],
    urutan: 12,
    kata_kunci: 'uang muka deposit rawat inap pengembalian refund',
  },
  {
    kode: 'shift-kasir',
    induk: 'grp.keuangan',
    label: 'Shift Kasir',
    ikon: 'wallet',
    href: '/kasir/shift',
    izin: ['kasir.bayar', 'kasir.deposit', 'kasir.shift_kelola'],
    urutan: 11,
    kata_kunci: 'buka tutup shift modal awal hitung fisik selisih kas setoran bank laci',
  },
];
