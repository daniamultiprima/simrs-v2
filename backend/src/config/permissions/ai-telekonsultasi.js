/**
 * Izin paket G1 — Layanan AI (N3-01, N3-02) & Telekonsultasi/Tele-ekspertise (N3-03). Migrasi 743.
 *
 *  ai.koding           minta saran koding ICD-10/ICD-9-CM & menerima/menolak per kode (koder)
 *  ai.klinis           AI scribe (rekam/unggah audio → transkrip → draf SOAP) & draf ringkasan pulang
 *  ai.kelola           pengaturan AI: gerbang DPIA, izin penyedia eksternal, batas laju & biaya, saklar fitur
 *  ai.audit            log panggilan AI & evaluasi akurasi saran (komite mutu/medik, DPO)
 *  telekonsultasi.lihat      daftar sesi telekonsultasi & permintaan tele-ekspertise
 *  telekonsultasi.layani     dokter: buka ruang, gabung, mulai & selesai sesi
 *  telekonsultasi.kelola     jadwalkan/batalkan sesi, tandai tidak hadir, pengaturan telekonsultasi
 *  telekonsultasi.ekspertise buat permintaan ke RS pengampu, terima/tunda/stabilisasi/tolak/jawab permintaan masuk
 *  telekonsultasi.mitra      kelola daftar RS mitra (pengampu/diampu) & rahasia HMAC
 */
export default {
  ai: { label: 'Layanan AI (Saran Koding, Scribe, Ringkasan Pulang)', grup: 'Pelayanan', aksi: ['koding', 'klinis', 'kelola', 'audit'] },
  telekonsultasi: { label: 'Telekonsultasi & Tele-ekspertise', grup: 'Pelayanan', aksi: ['lihat', 'layani', 'kelola', 'ekspertise', 'mitra'] },
};
