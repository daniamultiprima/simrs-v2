/**
 * Izin keselamatan obat & farmasi klinis (migrasi 650–654):
 *   alergi       : lihat · catat (tambah/ubah alergi pasien) · verifikasi (konfirmasi/sangkal)
 *   formularium  : lihat · kelola (formularium RS, restriksi, atribut keselamatan obat, LASA, alergen,
 *                  kebijakan farmasi & syarat serah obat per penjamin)
 *   ppra         : lihat · ajukan (dokter) · setujui (Tim PPRA) · evaluasi (Gyssens) · kelola (AWaRe/DDD)
 *   meso         : lihat · lapor (buat laporan ESO) · kelola (finalisasi & tandai terkirim e-MESO)
 *   pto          : lihat · tulis (catatan PTO / visite apoteker)
 *   udd          : lihat · siapkan (farmasi) · terima (perawat ruangan)
 *   prognas      : lihat · ekspor (laporan PPRA, SIGIZI, PKBRS)
 *   farmasi_klinis.semua_ruang : PTO & UDD di SEMUA ruang rawat inap walau akun dibatasi unit (apoteker klinis
 *                  ber-unit farmasi) — hanya modul PTO/UDD; aturan pasien rahasia & log akses RM tetap berlaku
 */
export default {
  alergi: { label: 'Alergi Pasien', grup: 'Pelayanan', aksi: ['lihat', 'catat', 'verifikasi'] },
  formularium: { label: 'Formularium RS & Keselamatan Obat', grup: 'Penunjang', aksi: ['lihat', 'kelola'] },
  ppra: { label: 'PPRA (Antibiotik)', grup: 'Penunjang', aksi: ['lihat', 'ajukan', 'setujui', 'evaluasi', 'kelola'] },
  meso: { label: 'Pelaporan ESO / MESO', grup: 'Penunjang', aksi: ['lihat', 'lapor', 'kelola'] },
  pto: { label: 'PTO & Visite Apoteker', grup: 'Penunjang', aksi: ['lihat', 'tulis'] },
  udd: { label: 'Unit Dose Dispensing (UDD)', grup: 'Penunjang', aksi: ['lihat', 'siapkan', 'terima'] },
  prognas: { label: 'Laporan PROGNAS (PPRA, SIGIZI, PKBRS)', grup: 'Pelaporan', aksi: ['lihat', 'ekspor'] },
  farmasi_klinis: { label: 'Farmasi Klinis Lintas Ruang Rawat (PTO/UDD)', grup: 'Penunjang', aksi: ['semua_ruang'] },
};
