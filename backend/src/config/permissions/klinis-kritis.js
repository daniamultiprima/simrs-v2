/**
 * Izin modul klinis kritis (ICU/HCU flowsheet & RRT/Code Blue) — migrasi 640–643.
 *   icu.lihat     : daftar pasien intensif, flowsheet, tren, skor, cetak
 *   icu.tulis     : observasi per jam (TTV + parameter intensif), cairan masuk/keluar, infus & titrasi, skor
 *   rrt.lihat     : papan & log aktivasi RRT / Code Blue, laporan
 *   rrt.aktifkan  : aktivasi manual RRT / Code Blue, batalkan aktivasi (alarm palsu)
 *   rrt.respon    : anggota tim reaksi cepat — menerima panggilan (alarm realtime), catat tiba & luaran
 * IGD (waktu tiba, response time, LOS/boarding) memakai izin inti igd.lihat / igd.layani.
 * Kamar operasi (pra-operasi, set CSSD, utilisasi) memakai izin ok.* yang sudah ada.
 */
export default {
  icu: { label: 'ICU / HCU (Flowsheet Intensif)', grup: 'Pelayanan', aksi: ['lihat', 'tulis'] },
  rrt: { label: 'Tim Reaksi Cepat (RRT) / Code Blue', grup: 'Pelayanan', aksi: ['lihat', 'aktifkan', 'respon'] },
};
