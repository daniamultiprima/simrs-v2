/**
 * SEED STANDAR DATA — referensi berkode standar + pemetaan kode (idempoten).
 *
 * Dipakai di DUA tempat agar isinya sama persis:
 *  - database/seeds/seed.js  → dijalankan langsung (database baru / seed ulang)
 *  - scripts/gen-sql-standar.mjs → dibekukan menjadi migrasi 261_referensi_standar.sql
 *    (database yang sudah berjalan memperoleh data yang sama lewat migrasi)
 *
 * Isi:
 *  - referensi NEGARA  : ISO 3166-1 (kode = alpha-2; meta alpha3, numerik)
 *  - referensi BAHASA  : BCP 47 (kode = tag; meta daerah)
 *  - referensi JENIS_KELAMIN: L/P ↔ KMK 1423 ↔ FHIR administrative-gender
 *  - meta AGAMA/PENDIDIKAN/PEKERJAAN/STATUS_KAWIN/HUBUNGAN: kode KMK 1423, FHIR, ISCED, KBJI
 *  - pengisian kewarganegaraan_kode, bahasa_kode, satuan_ucum untuk data lama
 */
import { NEGARA, BAHASA, META_REFERENSI, SISTEM, KMK_SYSTEM, SATUAN_UCUM, ALIAS_SATUAN, keUcum } from '../../src/core/standar/index.js';

/** Alias nama negara yang sering diketik di data lama (huruf kecil) → alpha-2. */
const ALIAS_NEGARA = { wni: 'ID', indonesia: 'ID', ri: 'ID', 'republik indonesia': 'ID', indo: 'ID', malaysia: 'MY', singapore: 'SG', singapura: 'SG', china: 'CN', cina: 'CN', usa: 'US', amerika: 'US', inggris: 'GB', 'timor leste': 'TL' };
/** Alias nama bahasa di data lama → tag BCP 47. */
const ALIAS_BAHASA = { 'bahasa indonesia': 'id', indonesia: 'id', indonesian: 'id', jawa: 'jv', 'bahasa jawa': 'jv', sunda: 'su', batak: 'bbc', 'batak toba': 'bbc', karo: 'btx', minang: 'min', melayu: 'ms', inggris: 'en', english: 'en', mandarin: 'zh', arab: 'ar' };

/**
 * Daftar perintah SQL [sql, params] — urutan penting.
 * @returns {[string, any[]][]}
 */
export function perintahStandar() {
  const out = [];
  const upsert = 'INSERT INTO referensi (kategori, kode, nama, urutan, meta) VALUES (?, ?, ?, ?, CAST(? AS JSON)) ON DUPLICATE KEY UPDATE nama = VALUES(nama), meta = JSON_MERGE_PATCH(COALESCE(meta, JSON_OBJECT()), VALUES(meta))';
  // Indonesia di urutan teratas, sisanya alfabetis nama Indonesia.
  const negara = [...NEGARA].sort((a, b) => (a.alpha2 === 'ID' ? -1 : b.alpha2 === 'ID' ? 1 : a.nama.localeCompare(b.nama, 'id')));
  negara.forEach((n, i) => out.push([upsert, ['NEGARA', n.alpha2, n.nama, i, JSON.stringify({ alpha3: n.alpha3, numerik: n.numerik, sistem: SISTEM.iso3166 })]]));
  BAHASA.forEach((b, i) => out.push([upsert, ['BAHASA', b.kode, b.nama, i, JSON.stringify({ bcp47: b.kode, daerah: Boolean(b.daerah), sistem: SISTEM.bcp47 })]]));
  out.push([upsert, ['JENIS_KELAMIN', 'L', 'Laki-laki', 0, JSON.stringify({ ...META_REFERENSI.JENIS_KELAMIN.L, kmk_system: KMK_SYSTEM })]]);
  out.push([upsert, ['JENIS_KELAMIN', 'P', 'Perempuan', 1, JSON.stringify({ ...META_REFERENSI.JENIS_KELAMIN.P, kmk_system: KMK_SYSTEM })]]);
  // Meta kode untuk referensi yang sudah ada (tidak menambah baris, tidak mengubah nama).
  for (const [kategori, isi] of Object.entries(META_REFERENSI)) {
    if (kategori === 'JENIS_KELAMIN') continue;
    for (const [kode, meta] of Object.entries(isi)) {
      out.push([
        'UPDATE referensi SET meta = JSON_MERGE_PATCH(COALESCE(meta, JSON_OBJECT()), CAST(? AS JSON)) WHERE kategori = ? AND kode = ?',
        [JSON.stringify({ ...meta, kmk_system: KMK_SYSTEM }), kategori, kode],
      ]);
    }
  }
  // Data lama: kewarganegaraan (nama) → kewarganegaraan_kode.
  out.push([
    `UPDATE pasien p JOIN referensi r ON r.kategori = 'NEGARA' AND (r.nama = TRIM(p.kewarganegaraan) OR r.kode = TRIM(p.kewarganegaraan) OR JSON_UNQUOTE(JSON_EXTRACT(r.meta, '$.alpha3')) = TRIM(p.kewarganegaraan))
        SET p.kewarganegaraan_kode = r.kode WHERE p.kewarganegaraan_kode IS NULL AND p.kewarganegaraan IS NOT NULL`,
    [],
  ]);
  for (const [alias, kode] of Object.entries(ALIAS_NEGARA)) {
    out.push(['UPDATE pasien SET kewarganegaraan_kode = ? WHERE kewarganegaraan_kode IS NULL AND LOWER(TRIM(kewarganegaraan)) = ?', [kode, alias]]);
  }
  // Data lama: bahasa (satu bahasa) → bahasa_kode.
  out.push([
    `UPDATE pasien p JOIN referensi r ON r.kategori = 'BAHASA' AND r.nama = TRIM(REPLACE(p.bahasa, 'Bahasa ', ''))
        SET p.bahasa_kode = r.kode WHERE p.bahasa_kode IS NULL AND p.bahasa IS NOT NULL`,
    [],
  ]);
  for (const [alias, kode] of Object.entries(ALIAS_BAHASA)) {
    out.push(['UPDATE pasien SET bahasa_kode = ? WHERE bahasa_kode IS NULL AND LOWER(TRIM(bahasa)) = ?', [kode, alias]]);
  }
  // Data lama: satuan lab → kode UCUM (hanya bila dikenali; satuan tampilan tidak diubah).
  const ejaan = new Map();
  for (const e of [...SATUAN_UCUM.map((s) => s.ucum), ...SATUAN_UCUM.map((s) => s.label), ...Object.keys(ALIAS_SATUAN)]) {
    const u = keUcum(e);
    if (!u) continue;
    if (!ejaan.has(u)) ejaan.set(u, new Set());
    ejaan.get(u).add(e.replace(/\s+/g, ''));
  }
  for (const [ucum, set] of ejaan) {
    // BINARY: "mL" vs "ML" vs "Ml" sama-sama dikenali lewat daftar ejaan; kolasi _ci menyamakan huruf.
    out.push([`UPDATE lab_parameter SET satuan_ucum = ? WHERE satuan_ucum IS NULL AND REPLACE(TRIM(satuan), ' ', '') IN (${[...set].map(() => '?').join(', ')})`, [ucum, ...set]]);
  }
  return out;
}

/** Jalankan semua perintah standar dengan fungsi query `q(sql, params)`. */
export async function terapkanStandar(q) {
  for (const [sql, params] of perintahStandar()) await q(sql, params);
}
