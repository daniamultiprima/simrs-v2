/**
 * Izin identitas kependudukan (Dukcapil) — N3-12, migrasi 746.
 *   wajah     : verifikasi wajah pasien ke layanan face recognition Dukcapil (data biometrik)
 *   identitas : baca e-KTP lewat agen pembaca lokal & pindai QR IKD untuk mengisi form pasien
 *   kelola    : lihat / hapus foto verifikasi yang disimpan (bila penyimpanan diaktifkan)
 * Verifikasi NIK demografi (modul lama) tetap memakai pasien.ubah / pendaftaran.tambah.
 */
export default {
  dukcapil: { label: 'Identitas Kependudukan (Dukcapil)', grup: 'Pendaftaran', aksi: ['wajah', 'identitas', 'kelola'] },
};
