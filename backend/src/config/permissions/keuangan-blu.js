/**
 * Izin paket F2 — Keuangan BLU/BLUD (laporan basis SAP, SP3B), anggaran/RKAP/RBA, patient-level costing.
 *  blu.lihat      laporan basis SAP (LRA, LO, Neraca, LPE, LAK, LP-SAL, CaLK) & SP3B
 *  blu.kelola     pengaturan bentuk pengelolaan keuangan, pemetaan akun SAK ↔ pos SAP, narasi CaLK
 *  blu.sp3b       hitung, ajukan & catat pengesahan (SP2B) SP3B
 *  anggaran.lihat realisasi & serapan · anggaran.susun menyusun/merevisi & mengajukan pergeseran
 *  anggaran.verifikasi verifikasi tingkat 1 · anggaran.setujui pengesahan & persetujuan pergeseran
 *  costing.lihat  ringkasan biaya per kasus (agregat) · costing.rinci daftar & rincian per episode
 */
export default {
  blu: { label: 'Keuangan BLU/BLUD (laporan SAP, SP3B)', grup: 'Keuangan', aksi: ['lihat', 'kelola', 'sp3b'] },
  anggaran: { label: 'Anggaran / RKAP / RBA', grup: 'Keuangan', aksi: ['lihat', 'susun', 'verifikasi', 'setujui'] },
  costing: { label: 'Biaya per pasien (patient-level costing)', grup: 'Keuangan', aksi: ['lihat', 'rinci'] },
};
