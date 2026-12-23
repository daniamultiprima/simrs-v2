/**
 * Izin registri penyakit KJSU (kanker, jantung, stroke, uronefrologi — N1-13, migrasi 687–688).
 *  - lihat      : worklist kandidat & kasus registri
 *  - tulis      : Registrar — melengkapi formulir & mengajukan verifikasi
 *  - verifikasi : Verifikator (dokter terlatih) — memverifikasi / mengembalikan kasus
 *  - ekspor     : unduh laporan bulanan untuk RS pengampu nasional
 * Dasar: SE Dirjen Yankes HK.02.02/D/46830/2024 butir 3.
 */
export default {
  registri: { label: 'Registri KJSU (kanker, jantung, stroke, uronefrologi)', grup: 'Rekam Medis', aksi: ['lihat', 'tulis', 'verifikasi', 'ekspor'] },
};
