/**
 * Izin PAKET F1 — pajak Coretax, e-Meterai, cicilan piutang pasien, EDC kasir (migrasi 725–729).
 *  pajak.lihat     rekap bukti potong per masa, pratinjau BPMP/BP21/BPPU/BPA1, daftar lawan transaksi
 *  pajak.kelola    pengaturan NPWP/NITKU pemotong, objek pajak, lawan transaksi, bukti potong manual, EKSPOR
 *                  berkas impor Coretax (berisi NIK/NPWP — rahasia)
 *  emeterai.lihat  daftar dokumen wajib meterai (kuitansi/invoice > ambang UU 10/2020) & PDF bermeterai
 *  emeterai.kelola bubuhkan lewat distributor / catat pembubuhan manual / tandai tidak perlu
 *  cicilan.lihat   daftar rencana angsuran & umur piutang pasien
 *  cicilan.ajukan  ajukan jadwal angsuran atas sisa tagihan FINAL (kasir)
 *  cicilan.setujui setujui/tolak rencana (bukan pengaju — pemisahan tugas), jalankan pengingat
 *  edc.kelola      master terminal EDC/ECR (alamat jaringan lokal, token jembatan)
 * Pembayaran lewat EDC memakai izin kasir yang ada (kasir.bayar). Peran bawaan: lihat
 * database/seeds/izin-peran/pajak-keuangan.js.
 */
export default {
  pajak: { label: 'Pajak & e-Bupot Coretax', grup: 'Keuangan', aksi: ['lihat', 'kelola'] },
  emeterai: { label: 'e-Meterai kuitansi & invoice', grup: 'Keuangan', aksi: ['lihat', 'kelola'] },
  cicilan: { label: 'Cicilan piutang pasien', grup: 'Keuangan', aksi: ['lihat', 'ajukan', 'setujui'] },
  edc: { label: 'Terminal EDC kasir', grup: 'Keuangan', aksi: ['kelola'] },
};
