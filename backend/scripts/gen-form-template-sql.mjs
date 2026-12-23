/**
 * Menghasilkan migrasi SQL dari template formulir di database/seeds/form-templates-klinis.js
 * (agar definisi template hanya ditulis sekali).
 *
 *   node scripts/gen-form-template-sql.mjs > database/migrations/140_klinis_lanjut_2_form.sql
 */
import { FORM_TEMPLATES_KLINIS } from '../database/seeds/form-templates-klinis.js';

/** Escape string untuk literal SQL ber-kutip tunggal. */
const esc = (s) => String(s).replaceAll('\\', '\\\\').replaceAll("'", "\\'");

let sql = `-- =============================================================================
--  140 (bagian 2) — Template formulir klinis tambahan.
--  DIHASILKAN dari database/seeds/form-templates-klinis.js (sumber kebenaran)
--  oleh scripts/gen-form-template-sql.mjs.
--  INSERT IGNORE: template yang sudah ada (mis. sudah disesuaikan RS) tidak ditimpa.
-- =============================================================================
SET NAMES utf8mb4;
`;
FORM_TEMPLATES_KLINIS.forEach((t, i) => {
  sql += `INSERT IGNORE INTO form_template (kode, nama, kategori, berlaku_untuk, skema, urutan) VALUES ('${esc(t.kode)}', '${esc(t.nama)}', '${esc(t.kategori)}', '${esc(JSON.stringify(t.berlaku_untuk))}', '${esc(JSON.stringify(t.skema))}', ${100 + i});\n`;
});
process.stdout.write(sql);
