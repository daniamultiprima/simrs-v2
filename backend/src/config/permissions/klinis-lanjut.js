/**
 * Izin modul klinis lanjut: konsultasi, eMAR, BMHP, asuhan keperawatan,
 * visite, CDSS obat, clinical pathway, koreksi data.
 */
export default {
  konsul: { label: 'Konsultasi Antar Dokter', grup: 'Pelayanan', aksi: ['minta', 'jawab'] },
  emar: { label: 'Pemberian Obat (eMAR)', grup: 'Pelayanan', aksi: ['lihat', 'beri'] },
  bmhp: { label: 'Pemakaian BMHP / Alkes', grup: 'Pelayanan', aksi: ['pakai'] },
  askep: { label: 'Asuhan Keperawatan', grup: 'Pelayanan', aksi: ['tulis'] },
  visite: { label: 'Visite & Kehadiran Dokter', grup: 'Pelayanan', aksi: ['kelola'] },
  cdss: { label: 'Aturan Keamanan Obat (CDSS)', grup: 'Penunjang', aksi: ['kelola'] },
  pathway: { label: 'Clinical Pathway', grup: 'Pelayanan', aksi: ['kelola'] },
  rm: { label: 'Koreksi Data Rekam Medis', grup: 'Rekam Medis', aksi: ['koreksi'] },
};
