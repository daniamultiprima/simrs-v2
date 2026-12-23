/**
 * Izin Manajemen Bed lanjut, Kepatuhan KRIS & Sarana TT, dan Manajer Pelayanan Pasien (MPP).
 *   bed.lihat       : papan okupansi, daftar tunggu/permintaan bed, tugas kebersihan, rencana pulang
 *   bed.permintaan  : buat/batal permintaan bed & alokasikan bed (pesan)
 *   bed.kebersihan  : mulai/selesaikan tugas kebersihan bed (housekeeping)
 *   bed.pulang      : estimasi tanggal pulang, order pulang, waktu keluar ruangan
 *   kris.lihat      : atribut KRIS kamar, riwayat penilaian, laporan skor sarana TT
 *   kris.kelola     : penilaian 12 kriteria, atribut kamar, alokasi TT JKN, target skor
 *   mpp.lihat/tulis : worklist & Formulir A/B MPP (STARKES)
 */
export default {
  bed: { label: 'Manajemen Bed (permintaan, kebersihan, rencana pulang)', grup: 'Pelayanan', aksi: ['lihat', 'permintaan', 'kebersihan', 'pulang'] },
  kris: { label: 'Kepatuhan KRIS & Sarana Tempat Tidur', grup: 'Pelayanan', aksi: ['lihat', 'kelola'] },
  mpp: { label: 'Manajer Pelayanan Pasien (MPP)', grup: 'Pelayanan', aksi: ['lihat', 'tulis'] },
};
