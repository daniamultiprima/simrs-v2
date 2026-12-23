/**
 * Izin Dashboard Direksi (BI) — modules/bi.
 *  bi.lihat   membuka dashboard direksi (KPI, tren, drill-down, kepatuhan regulasi).
 *             Angka rupiah (pendapatan, klaim & margin, umur piutang) tetap mensyaratkan laporan.keuangan.
 *  bi.kelola  menghitung ulang data mart harian (bi_agregat_harian).
 */
export default {
  bi: { label: 'Dashboard Direksi (BI)', grup: 'Manajemen', aksi: ['lihat', 'kelola'] },
};
