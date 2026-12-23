/**
 * Menu: monitoring pembayaran online (QRIS / payment gateway) — modules/payment-gateway.
 */
export default [
  {
    kode: 'pembayaran-online',
    induk: 'grp.keuangan',
    label: 'Pembayaran Online',
    ikon: 'qr-code',
    href: '/kasir/pembayaran-online',
    izin: ['kasir.lihat'],
    urutan: 15,
    kata_kunci: 'qris midtrans xendit stripe payment gateway va virtual account rekonsiliasi',
  },
];
