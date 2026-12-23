/**
 * Izin paket C1 (MFK, limbah B3, vigilans alkes, surveilans) untuk peran bawaan — database BARU
 * (seed.js memuat otomatis). Database yang sudah berjalan: migrasi 704_izin_mfk_limbah_vigilans.sql.
 * Peran baru K3RS_KESLING (Petugas K3RS & Kesehatan Lingkungan/Sanitarian) dibuat oleh migrasi 704.
 */
const LAPOR = ['k3rs.lapor', 'vigilans_alkes.lapor'];
export default {
  K3RS_KESLING: [
    'mfk.lihat', 'k3rs.lapor', 'k3rs.lihat', 'k3rs.kelola', 'limbah_b3.lihat', 'limbah_b3.catat', 'limbah_b3.kelola',
    'b3.lihat', 'b3.inventaris', 'b3.kelola', 'utilitas.lihat', 'utilitas.catat', 'bencana.lihat', 'bencana.kelola', 'icra.lihat',
    'vigilans_alkes.lihat', 'vigilans_alkes.lapor',
  ],
  KOMITE_MUTU: [
    'mfk.lihat', 'k3rs.lapor', 'k3rs.lihat', 'k3rs.kelola', 'bencana.lihat', 'bencana.kelola', 'icra.lihat', 'icra.setujui',
    'b3.lihat', 'utilitas.lihat', 'limbah_b3.lihat', 'vigilans_alkes.lihat', 'vigilans_alkes.lapor', 'vigilans_alkes.kelola',
  ],
  LOGISTIK: [
    'mfk.lihat', 'k3rs.lapor', 'limbah_b3.lihat', 'limbah_b3.catat', 'limbah_b3.kelola', 'b3.lihat', 'b3.inventaris', 'b3.kelola',
    'utilitas.lihat', 'utilitas.catat', 'utilitas.kelola', 'icra.lihat', 'icra.ajukan', 'bencana.lihat',
    'vigilans_alkes.lihat', 'vigilans_alkes.lapor', 'vigilans_alkes.kelola',
  ],
  MANAJEMEN: ['mfk.lihat', 'k3rs.lihat', 'bencana.lihat', 'icra.lihat', 'b3.lihat', 'utilitas.lihat', 'limbah_b3.lihat', 'vigilans_alkes.lihat'],
  ADMIN: ['mfk.lihat', 'bencana.lihat', 'bencana.kelola', 'bencana.korban', 'k3rs.lapor', 'vigilans_alkes.lapor'],
  KEPALA_UNIT: [...LAPOR, 'limbah_b3.catat', 'b3.lihat', 'b3.inventaris', 'icra.lihat', 'icra.ajukan', 'bencana.lihat'],
  DOKTER: [...LAPOR, 'bencana.korban'],
  PERAWAT: [...LAPOR, 'bencana.korban', 'limbah_b3.catat'],
  PENDAFTARAN: ['k3rs.lapor', 'bencana.korban'],
  APOTEKER: LAPOR,
  LAB: [...LAPOR, 'b3.lihat'],
  RADIOLOGI: LAPOR,
  NUTRISIONIS: ['k3rs.lapor'],
  TERAPIS: LAPOR,
  PETUGAS_CSSD: [...LAPOR, 'limbah_b3.catat'],
  PETUGAS_AMBULANS: ['k3rs.lapor'],
  PETUGAS_JENAZAH: ['k3rs.lapor'],
  KASIR: ['k3rs.lapor'],
  REKAM_MEDIS: ['k3rs.lapor'],
  KODER: ['k3rs.lapor'],
  KEUANGAN: ['k3rs.lapor'],
  SDM: ['k3rs.lapor', 'k3rs.lihat'],
};
