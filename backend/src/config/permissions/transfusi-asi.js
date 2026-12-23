/**
 * Izin paket G2 N3-14 — TRANSFUSI DI SAMPING PASIEN (closed-loop) & ASI PERAH. Migrasi 748.
 *   transfusi.lihat      : worklist & detail verifikasi transfusi di ruangan
 *   transfusi.verifikasi : memindai gelang + kantong, menjadi petugas pertama ATAU kedua (double-check)
 *   transfusi.kelola     : aturan verifikasi (batas waktu, wajib verifikasi) — petugas BDRS
 *   asi.lihat            : daftar kantong ASI perah & riwayat
 *   asi.catat            : pasangan ibu–bayi, label, penyimpanan, pemberian, pemusnahan
 *   asi.kelola           : aturan batas simpan ASI per kondisi
 * Pencatatan TTV/reaksi/selesai transfusi tetap memakai izin bank darah `darah.minta`.
 */
export default {
  transfusi: { label: 'Transfusi di Samping Pasien', grup: 'Pelayanan', aksi: ['lihat', 'verifikasi', 'kelola'] },
  asi: { label: 'ASI Perah', grup: 'Pelayanan', aksi: ['lihat', 'catat', 'kelola'] },
};
