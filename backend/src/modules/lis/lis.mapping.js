/**
 * Pemetaan hasil dari alat/middleware lab ke parameter order — dipakai bersama oleh
 * API LIS JSON (lis/module.js) dan gateway HL7/ASTM (hl7/hl7.service.js).
 *
 * Kecocokan: kode parameter (lab_parameter.kode, tidak peka huruf besar) dalam pemeriksaan
 * order ini, atau kode LOINC. Kode parameter hanya unik per pemeriksaan — satu kode bisa muncul
 * di beberapa pemeriksaan dalam order yang sama (mis. Hb di DL & di paket anemia) → isi ke semua
 * yang cocok. Nilai ganda dalam satu pesan → pakai yang pertama. Flag dari alat diabaikan
 * (dihitung ulang server di simpanHasilLab).
 */
import { query } from '../../db/pool.js';

/**
 * @param {number} orderId
 * @param {{ kode_parameter?: string, loinc?: string, nilai: string }[]} hasil
 * @param {string} catatan  catatan per nilai (mis. "LIS: Sysmex XN" / "HL7: LIS-A")
 * @returns {Promise<{ mapped: {order_item_id:number, parameter_id:number, nilai:string, catatan:string}[], tidakCocok: string[] }>}
 */
export async function petakanHasilLab(orderId, hasil, catatan = 'LIS') {
  const params = await query(
    `SELECT oi.id AS order_item_id, lp.id AS parameter_id, lp.kode, lp.loinc
       FROM order_penunjang_item oi JOIN lab_parameter lp ON lp.layanan_id = oi.layanan_id
      WHERE oi.order_id = ? AND oi.status <> 'BATAL' AND lp.aktif = 1`,
    [orderId],
  );
  const kelompok = (rows, keyFn) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  const byKode = kelompok(params, (p) => String(p.kode).toUpperCase());
  const byLoinc = kelompok(params, (p) => p.loinc);
  const mapped = [];
  const tidakCocok = [];
  const seen = new Set();
  for (const h of hasil) {
    const cocok = (h.kode_parameter && byKode.get(String(h.kode_parameter).toUpperCase())) || (h.loinc && byLoinc.get(h.loinc));
    if (!cocok?.length) {
      tidakCocok.push(h.kode_parameter ?? h.loinc);
      continue;
    }
    for (const p of cocok) {
      const key = `${p.order_item_id}:${p.parameter_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      mapped.push({ order_item_id: p.order_item_id, parameter_id: p.parameter_id, nilai: h.nilai, catatan: String(catatan).slice(0, 255) });
    }
  }
  return { mapped, tidakCocok };
}
