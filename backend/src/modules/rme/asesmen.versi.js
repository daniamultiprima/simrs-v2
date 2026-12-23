/**
 * VERSI SKEMA FORMULIR ASESMEN (migrasi 510 — tabel form_template_versi).
 *
 * Asesmen menyimpan `template_versi`; agar isian lama tetap terbaca & tercetak utuh setelah
 * template diubah, skema setiap versi diarsipkan dan dipakai kembali saat asesmen dibaca/diubah.
 *  - beforeSaveFormTemplate: hook CRUD master form-template — server yang menentukan nomor versi
 *    (naik bila skema berubah) dan mengarsip skema versi lama sebelum ditimpa.
 *  - skemaAsesmen: skema yang berlaku untuk sebuah asesmen (versi saat diisi; fallback skema terkini).
 */
import { query, queryOne } from '../../db/pool.js';

/** JSON kanonik (kunci diurutkan) — kolom JSON MySQL tidak mempertahankan urutan kunci. */
function kanonik(v) {
  if (Array.isArray(v)) return `[${v.map(kanonik).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${kanonik(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const parse = (s) => (typeof s === 'string' ? JSON.parse(s) : s);

/** @param {Record<string, unknown>} data  @param {{ id?: any }} ctx */
export async function beforeSaveFormTemplate(data, ctx) {
  if (!ctx?.id) return { ...data, versi: 1 };
  const lama = await queryOne('SELECT id, versi, skema FROM form_template WHERE id = ?', [ctx.id]);
  if (!lama) return data;
  const berubah = data.skema !== undefined && kanonik(parse(lama.skema)) !== kanonik(data.skema);
  if (berubah) {
    await query('INSERT IGNORE INTO form_template_versi (template_id, versi, skema) VALUES (?, ?, ?)', [lama.id, lama.versi, JSON.stringify(parse(lama.skema))]);
    return { ...data, versi: Number(lama.versi) + 1 };
  }
  // Skema tidak berubah → nomor versi tidak boleh diubah dari klien (asesmen lama merujuk nomor ini).
  return { ...data, versi: undefined };
}

/** Skema template sesuai versi saat asesmen diisi. */
export async function skemaAsesmen(templateId, versi, conn) {
  const tpl = await queryOne('SELECT skema, versi FROM form_template WHERE id = ?', [templateId], conn);
  if (!tpl || versi == null || Number(versi) === Number(tpl.versi)) return { skema: tpl?.skema ?? null, versiSekarang: tpl?.versi ?? null };
  const arsip = await queryOne('SELECT skema FROM form_template_versi WHERE template_id = ? AND versi = ?', [templateId, versi], conn);
  return { skema: arsip?.skema ?? tpl.skema, versiSekarang: tpl.versi };
}
