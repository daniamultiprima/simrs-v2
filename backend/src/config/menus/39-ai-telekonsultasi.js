/**
 * Menu paket G1 (migrasi 740–743): telekonsultasi pasien, tele-ekspertise antar-RS (pelayanan) dan
 * tata kelola Layanan AI (pengaturan RS). Pemakaian AI di layar kerja: klaim (saran koding), RME (scribe
 * di tab CPPT, draf ringkasan pulang di form Resume Medis).
 */
export default [
  { kode: 'telekonsultasi', induk: 'grp.pelayanan', label: 'Telekonsultasi', ikon: 'monitor-play', href: '/telekonsultasi', izin: ['telekonsultasi.lihat', 'telekonsultasi.layani', 'telekonsultasi.kelola'], urutan: 46, kata_kunci: 'telekonsultasi telemedisin video konsultasi online jitsi dokter pasien portal' },
  { kode: 'tele-chat', induk: 'grp.pelayanan', label: 'Chat Telekonsultasi', ikon: 'messages-square', href: '/telekonsultasi/chat', izin: ['telekonsultasi.lihat', 'telekonsultasi.layani', 'telekonsultasi.kelola'], urutan: 46, kata_kunci: 'chat telekonsultasi telemedisin pesan kotak masuk dokter pasien online halodoc' },
  { kode: 'tele-ekspertise', induk: 'grp.pelayanan', label: 'Tele-ekspertise Antar-RS', ikon: 'handshake', href: '/tele-ekspertise', izin: ['telekonsultasi.ekspertise', 'telekonsultasi.lihat', 'telekonsultasi.mitra'], urutan: 47, kata_kunci: 'tele ekspertise telekonsultasi antar rs pengampu diampu hub spoke telenicu rujukan konsul' },
  { kode: 'layanan-ai', induk: 'grp.pengaturan', label: 'Layanan AI', ikon: 'shield-check', href: '/layanan-ai', izin: ['ai.kelola', 'ai.audit'], urutan: 70, kata_kunci: 'ai kecerdasan buatan llm saran koding scribe ringkasan dpia samd evaluasi akurasi' },
];
