/**
 * Izin modul PELINDUNGAN DATA PRIBADI, MODE DOWNTIME, dan ASESMEN KEAMANAN (migrasi 620–623).
 *   pdp.lihat / pdp.kelola     : ROPA, DPIA (draf & ajukan), register prosesor/PKS, pengaturan DPO
 *   pdp.dpo                    : keputusan DPIA (setujui / minta revisi) — beri ke akun DPO RS
 *   pdp.insiden                : register insiden pelindungan data & notifikasi 3×24 jam
 *   permintaan_data.lihat/kelola : tiket hak subjek data (akses, salinan RM, koreksi, hapus, ...)
 *   permintaan_data.setujui    : menyetujui pelepasan salinan RM (bukan penyiap)
 *   permintaan_data.serahkan   : mencatat penyerahan salinan & tanda terima
 *   downtime.lihat             : log gangguan, formulir cetak downtime, daftar input susulan
 *   downtime.kelola            : mencatat gangguan, checklist pemulihan, pengaturan snapshot
 *   downtime.snapshot          : mengunduh snapshot terenkripsi (berisi data pasien — terbatas!)
 *   asesmen_keamanan.lihat/kelola : self security assessment, jadwal pentest & temuan
 */
export default {
  pdp: { label: 'Pelindungan Data Pribadi', grup: 'Sistem', aksi: ['lihat', 'kelola', 'dpo', 'insiden'] },
  permintaan_data: { label: 'Permintaan Subjek Data & Salinan RM', grup: 'Rekam Medis', aksi: ['lihat', 'kelola', 'setujui', 'serahkan'] },
  downtime: { label: 'Mode Downtime SIMRS', grup: 'Sistem', aksi: ['lihat', 'kelola', 'snapshot'] },
  asesmen_keamanan: { label: 'Asesmen Keamanan & Pentest', grup: 'Sistem', aksi: ['lihat', 'kelola'] },
};
