/**
 * Izin SATUSEHAT interoperabilitas lanjutan (paket B3): Rujukan nasional, Kefarmasian (dokumen resep),
 * TTE via SATUSEHAT, dan Klaim BPJS via SATUSEHAT. Pemberian ke peran: migrasi 694 +
 * database/seeds/izin-peran/satusehat-interop.js.
 */
export default {
  satusehat_interop: {
    label: 'SATUSEHAT lanjutan (Rujukan nasional, Kefarmasian, TTE, Klaim BPJS)',
    grup: 'Integrasi Nasional',
    aksi: ['lihat', 'kirim', 'klaim', 'rujukan_masuk'],
  },
};
