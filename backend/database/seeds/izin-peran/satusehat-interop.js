/**
 * Izin SATUSEHAT interoperabilitas lanjutan (paket B3: Rujukan nasional N1-10, Kefarmasian N2-15,
 * TTE & Klaim BPJS via SATUSEHAT N2-16) untuk database BARU. Database berjalan: migrasi 694.
 */
export default {
  ADMIN: ['satusehat_interop.lihat', 'satusehat_interop.kirim', 'satusehat_interop.klaim', 'satusehat_interop.rujukan_masuk'],
  REKAM_MEDIS: ['satusehat_interop.lihat', 'satusehat_interop.kirim'],
  KODER: ['satusehat_interop.lihat', 'satusehat_interop.klaim'],
  KEUANGAN: ['satusehat_interop.lihat'],
  KEPALA_FARMASI: ['satusehat_interop.lihat'],
  DOKTER: ['satusehat_interop.rujukan_masuk'],
  PENDAFTARAN: ['satusehat_interop.rujukan_masuk', 'rujukan.lihat'],
};
