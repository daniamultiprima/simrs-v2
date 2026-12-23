/**
 * Izin pengelolaan klien API FHIR R4 internal (mesin-ke-mesin, backlog P2-19).
 *   lihat  : daftar klien & log akses API
 *   kelola : buat klien, ubah scope/IP/masa berlaku, rotasi secret, cabut
 */
export default {
  fhir_api: { label: 'Klien API FHIR (M2M)', grup: 'Sistem', aksi: ['lihat', 'kelola'] },
};
