/**
 * Izin klaim JKN lanjutan (ANALISIS-GAP-2026-NOV N2-07) untuk database BARU.
 * Peran TIM_PK_JKN dibuat oleh migrasi 674 (database yang sudah berjalan memperoleh izin yang sama
 * dari migrasi tersebut). `klaim.fraud` sengaja HANYA untuk Tim Pencegahan Kecurangan JKN.
 */
export default {
  TIM_PK_JKN: ['dashboard.lihat', 'klaim.lihat', 'klaim.fraud'],
};
