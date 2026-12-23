/**
 * INPUT SUSULAN — penanda data yang diinput SETELAH SIMRS pulih untuk pelayanan yang terjadi
 * saat downtime (dicatat di formulir kertas). STARKES MRMIK 13.1: data saat downtime harus
 * dimasukkan kembali ke sistem dan dapat dibedakan dari input waktu-nyata.
 *
 * Cara kerja (tanpa mengubah modul klinis satu per satu):
 *  - Frontend "Mode input susulan" mengirim header pada setiap request yang mengubah data:
 *      X-Input-Susulan: k=<id kejadian>; w=<YYYY-MM-DDTHH:mm waktu asli>; a=<alasan (URI-encoded)>
 *  - Setiap entri jejak audit (core/audit.js → onAudit) dari request ber-header tersebut dicatat
 *    di `input_susulan` (entitas, id, aksi, waktu asli, alasan, kejadian, petugas, request-id).
 *  - Header yang tidak valid diabaikan (tidak menggagalkan input pelayanan), tetapi dicatat di log.
 *  - Penanda manual (data yang terlanjur diinput tanpa mode susulan): POST /downtime/susulan.
 */
import { query, queryOne } from '../../db/pool.js';
import { onAudit } from '../../core/audit.js';
import { formatDateTime } from '../../utils/date.js';

export const HEADER = 'x-input-susulan';
/** Kejadian yang sudah DITUTUP masih menerima input susulan selama N hari. */
export const MASA_SUSULAN_HARI = 7;
const AKSI_DIABAIKAN = /^(LOGIN|LOGOUT|PORTAL|BTG|CETAK|EKSPOR|BACA|UNDUH|REFRESH)/;

/**
 * Urai nilai header. @returns {{ kejadianId:number, waktuAsli:string|null, alasan:string } | null}
 */
export function uraiHeader(nilai) {
  if (typeof nilai !== 'string' || nilai.length > 1200) return null;
  const parts = Object.fromEntries(
    nilai
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const i = s.indexOf('=');
        return i < 0 ? [s, ''] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
      }),
  );
  const kejadianId = Number(parts.k);
  if (!Number.isSafeInteger(kejadianId) || kejadianId <= 0) return null;
  let alasan;
  try {
    alasan = decodeURIComponent(parts.a ?? '').replace(/[\u0000-\u001f]/g, ' ').trim();
  } catch {
    return null;
  }
  if (alasan.length < 5 || alasan.length > 255) return null;
  let waktuAsli = null;
  if (parts.w) {
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(parts.w)) return null;
    const d = new Date(parts.w.replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return null;
    waktuAsli = formatDateTime(d);
  }
  return { kejadianId, waktuAsli, alasan };
}

/** Kejadian yang masih menerima input susulan? */
export function bolehSusulan(k, now = new Date()) {
  if (!k) return false;
  if (k.status !== 'DITUTUP') return true;
  const tutup = new Date(String(k.ditutup_at ?? k.selesai_at ?? '').replace(' ', 'T'));
  return !Number.isNaN(tutup.getTime()) && now.getTime() - tutup.getTime() <= MASA_SUSULAN_HARI * 86_400_000;
}

/** Waktu asli di luar rentang kejadian (toleransi 1 jam sebelum mulai)? */
export function diLuarPeriode(k, waktuAsli, now = new Date()) {
  if (!waktuAsli) return false;
  const w = new Date(waktuAsli.replace(' ', 'T')).getTime();
  const mulai = new Date(String(k.mulai_at).replace(' ', 'T')).getTime() - 3_600_000;
  const selesai = k.selesai_at ? new Date(String(k.selesai_at).replace(' ', 'T')).getTime() : now.getTime();
  return w < mulai || w > selesai;
}

const cache = new Map();
async function kejadian(id) {
  const c = cache.get(id);
  if (c && c.exp > Date.now()) return c.row;
  const row = await queryOne('SELECT id, status, mulai_at, selesai_at, ditutup_at FROM downtime_kejadian WHERE id = ?', [id]);
  cache.set(id, { row, exp: Date.now() + 30_000 });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return row;
}
export const bersihkanCacheKejadian = () => cache.clear();

export async function catatSusulan({ kejadianId, entitas, entitasId, aksi, waktuAsli, alasan, requestId, penggunaId }) {
  const k = await kejadian(kejadianId);
  if (!bolehSusulan(k)) return null;
  const r = await query(
    `INSERT IGNORE INTO input_susulan (kejadian_id, entitas, entitas_id, aksi, waktu_asli, alasan, di_luar_periode, request_id, dicatat_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [kejadianId, String(entitas).slice(0, 60), entitasId == null ? null : String(entitasId).slice(0, 64), String(aksi).slice(0, 20), waktuAsli, alasan, diLuarPeriode(k, waktuAsli) ? 1 : 0, requestId ?? null, penggunaId ?? null],
  );
  return r.insertId || null;
}

let terpasang = false;
export function pasangPengamatSusulan() {
  if (terpasang) return;
  terpasang = true;
  onAudit(async (req, entry) => {
    const nilai = req?.get?.(HEADER) ?? req?.headers?.[HEADER];
    if (!nilai || !req?.user?.id || req.method === 'GET') return;
    if (AKSI_DIABAIKAN.test(String(entry.aksi)) || entry.entitas === 'input_susulan') return;
    const h = uraiHeader(nilai);
    if (!h) {
      console.warn(JSON.stringify({ event: 'INPUT_SUSULAN_HEADER_TIDAK_VALID', request_id: req.id, user: req.user.id }));
      return;
    }
    await catatSusulan({ ...h, entitas: entry.entitas, entitasId: entry.entitasId, aksi: entry.aksi, requestId: req.id, penggunaId: req.user.id });
  });
}
