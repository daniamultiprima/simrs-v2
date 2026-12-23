/** Izin SATUSEHAT RME (N3-17) untuk peran bawaan — sama dengan migrasi 751. */
export default {
  DOKTER: ['satusehat_rme.lihat', 'satusehat_rme.persetujuan'],
  PENDAFTARAN: ['satusehat_rme.persetujuan', 'satusehat_rme.kyc'],
  REKAM_MEDIS: ['satusehat_rme.lihat', 'satusehat_rme.persetujuan', 'satusehat_rme.kyc', 'satusehat_rme.log'],
  ADMIN: ['satusehat_rme.lihat', 'satusehat_rme.persetujuan', 'satusehat_rme.kyc', 'satusehat_rme.log'],
};
