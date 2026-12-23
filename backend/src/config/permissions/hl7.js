/**
 * Izin gateway HL7 v2 / ASTM (modules/hl7, migrasi 614).
 *  - lihat : log pesan ORM/ORU/ASTM (payload tersamar) & status pendengar — petugas lab/radiologi.
 *  - kelola: kirim ulang pesan / kirim order manual ke LIS-RIS.
 * Konfigurasi host/port tetap lewat Konsol Sistem → Integrasi (izin sistem.integrasi).
 */
export default {
  hl7: { label: 'Gateway HL7 / ASTM (LIS & RIS)', grup: 'Penunjang', aksi: ['lihat', 'kelola'] },
};
