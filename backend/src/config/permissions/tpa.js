/**
 * Izin BRIDGING TPA / ASURANSI SWASTA (ANALISIS-GAP-2026-NOV N3-05):
 *   lihat        — daftar kasus GL/LOG, status per kunjungan (kasir, ruang rawat), log transaksi
 *   eligibilitas — cek eligibilitas peserta ke TPA (pendaftaran)
 *   ajukan       — buka kasus, ajukan GL awal, tambahan (top-up), LOG final (fast-track discharge),
 *                  cek status, catat keputusan TPA manual, batalkan kasus
 *   klaim        — kirim klaim elektronik (e-claim) setelah tagihan final
 *   kelola       — master TPA, pemetaan TPA ↔ penjamin (kode payor)
 */
export default {
  tpa: { label: 'Bridging TPA / Asuransi Swasta (eligibilitas, GL/LOG, e-claim)', grup: 'Keuangan', aksi: ['lihat', 'eligibilitas', 'ajukan', 'klaim', 'kelola'] },
};
