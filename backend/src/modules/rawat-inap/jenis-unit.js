/**
 * JENIS UNIT RAWAT (punya kamar & tempat tidur) — sumber tunggal backend (P2-02).
 *
 * Sebelumnya hanya RAWAT_INAP & ICU. Migrasi 630 menambah jenis unit rawat khusus:
 *   HCU, ICCU, NICU, PICU (intensif) · PERINATOLOGI · JIWA · VK (ruang bersalin).
 *
 * KRIS (Perpres 59/2024 Ps. 46A) TIDAK berlaku untuk: perawatan intensif, rawat inap bayi /
 * perinatologi, rawat inap jiwa, dan ruang perawatan dengan fasilitas khusus → jenis-jenis itu
 * otomatis "dikecualikan" dari penilaian KRIS & skor sarana TT KRIS (tetap dihitung di total TT).
 */

/** Semua jenis unit yang memiliki tempat tidur rawat. */
export const JENIS_UNIT_RAWAT = Object.freeze(['RAWAT_INAP', 'ICU', 'HCU', 'ICCU', 'NICU', 'PICU', 'PERINATOLOGI', 'JIWA', 'VK']);

/** Jenis unit yang dikecualikan dari KRIS, beserta dasar pengecualiannya. */
export const KRIS_DIKECUALIKAN = Object.freeze({
  ICU: 'Perawatan intensif',
  HCU: 'Perawatan intensif (high care)',
  ICCU: 'Perawatan intensif jantung',
  NICU: 'Perawatan intensif neonatus',
  PICU: 'Perawatan intensif anak',
  PERINATOLOGI: 'Rawat inap bayi / perinatologi',
  JIWA: 'Rawat inap pasien jiwa',
  VK: 'Ruang bersalin (fasilitas khusus)',
});

/** Label tampilan jenis unit rawat. */
export const LABEL_JENIS_RAWAT = Object.freeze({
  RAWAT_INAP: 'Rawat Inap',
  ICU: 'ICU',
  HCU: 'HCU',
  ICCU: 'ICCU',
  NICU: 'NICU',
  PICU: 'PICU',
  PERINATOLOGI: 'Perinatologi',
  JIWA: 'Rawat Inap Jiwa',
  VK: 'Ruang Bersalin (VK)',
});

/**
 * Daftar literal SQL untuk klausa IN — dibangun dari konstanta kode (bukan input pengguna),
 * mis. `u.jenis IN (${SQL_JENIS_RAWAT})`.
 */
export const SQL_JENIS_RAWAT = JENIS_UNIT_RAWAT.map((j) => `'${j}'`).join(',');

export const isUnitRawat = (jenis) => JENIS_UNIT_RAWAT.includes(String(jenis ?? ''));
export const isKrisDikecualikan = (jenis) => Object.hasOwn(KRIS_DIKECUALIKAN, String(jenis ?? ''));
