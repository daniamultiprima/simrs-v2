/**
 * Izin modul GATEWAY PERANGKAT MEDIS & NURSE CALL (N3-13, migrasi 747).
 *   perangkat.lihat     : melihat antrian data perangkat & master perangkat
 *   perangkat.validasi  : menyetujui / mengubah / menolak data perangkat sebelum masuk flowsheet ICU (perawat)
 *   perangkat.kelola    : master perangkat & pemetaan kode MDC
 *   nurse_call.lihat    : melihat panggilan aktif (bed board / manajemen bed)
 *   nurse_call.tanggapi : menanggapi, mencatat hadir & menyelesaikan panggilan
 *   nurse_call.laporan  : laporan waktu respons & cakupan titik nurse call (KRIS K04)
 *   nurse_call.kelola   : master titik panggil
 */
export default {
  perangkat: { label: 'Gateway Perangkat Medis', grup: 'Pelayanan', aksi: ['lihat', 'validasi', 'kelola'] },
  nurse_call: { label: 'Nurse Call', grup: 'Pelayanan', aksi: ['lihat', 'tanggapi', 'laporan', 'kelola'] },
};
