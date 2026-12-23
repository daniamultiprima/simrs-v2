/**
 * Bangkitkan migrasi 261_referensi_standar.sql dari database/seeds/standar.js
 * (sumber yang sama dengan seed) — agar database yang SUDAH berjalan memperoleh
 * referensi ISO & pemetaan kode yang sama dengan database baru.
 *
 *   node scripts/gen-sql-standar.mjs
 *
 * Catatan: berkas migrasi yang sudah pernah dijalankan TIDAK dijalankan ulang;
 * perubahan data standar berikutnya cukup lewat `npm run db:seed` (idempoten).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2';
import { perintahStandar } from '../database/seeds/standar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(__dirname, '../database/migrations/261_referensi_standar.sql');
const kepala = `-- =============================================================================
-- 261 · REFERENSI BERKODE STANDAR (dibangkitkan oleh scripts/gen-sql-standar.mjs — jangan diedit manual)
--
--  - referensi NEGARA (ISO 3166-1: kode alpha-2, meta alpha-3 & numerik, nama Indonesia)
--  - referensi BAHASA (BCP 47 / ISO 639-1 & 639-3, termasuk bahasa daerah)
--  - referensi JENIS_KELAMIN (L/P ↔ KMK 1423/2022 1/2 ↔ FHIR male/female)
--  - meta kode KMK 1423/2022 + FHIR (v3-MaritalStatus, v3-RoleCode) + ISCED + KBJI
--    untuk AGAMA, PENDIDIKAN, PEKERJAAN, STATUS_KAWIN, HUBUNGAN
--  - pengisian kode untuk data lama: pasien.kewarganegaraan_kode, pasien.bahasa_kode,
--    lab_parameter.satuan_ucum (hanya yang masih NULL; nama/teks asli tidak diubah)
-- Idempoten. Isi sama dengan database/seeds/standar.js (dipanggil juga oleh seed.js).
-- =============================================================================
`;
const sql = perintahStandar().map(([q, p]) => `${mysql.format(q.replace(/\s+/g, ' ').trim(), p)};`).join('\n');
fs.writeFileSync(out, `${kepala}\n${sql}\n`);
console.log(`✔ ${path.relative(process.cwd(), out)} (${perintahStandar().length} perintah)`);
