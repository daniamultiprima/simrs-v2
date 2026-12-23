/**
 * KEBIJAKAN NOTIFIKASI PROAKTIF (tabel notifikasi_kebijakan, migrasi 711) — dibaca dengan cache 30 detik.
 */
import { z } from 'zod';
import { query } from '../../db/pool.js';

const JAM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:MM');

/** Skema & nilai bawaan setiap kunci. */
export const KEBIJAKAN_SKEMA = {
  proaktif_aktif: { skema: z.boolean(), bawaan: true, label: 'Notifikasi proaktif aktif (giliran, obat siap, survei)' },
  giliran_sisa: { skema: z.number().int().min(1).max(10), bawaan: 3, label: 'Kirim "giliran sebentar lagi" saat sisa antrean di depan ≤' },
  giliran_min_menit: { skema: z.number().int().min(0).max(120), bawaan: 5, label: 'Jangan kirim "giliran" bila nomor baru diambil kurang dari (menit)' },
  survei_aktif: { skema: z.boolean(), bawaan: true, label: 'Kirim survei kepuasan otomatis setelah kunjungan' },
  survei_jeda_menit: { skema: z.number().int().min(0).max(1440), bawaan: 60, label: 'Jeda survei setelah kunjungan selesai (menit)' },
  survei_berlaku_hari: { skema: z.number().int().min(1).max(30), bawaan: 7, label: 'Masa berlaku tautan survei (hari)' },
  maks_proaktif_per_hari: { skema: z.number().int().min(1).max(50), bawaan: 8, label: 'Maksimal pesan proaktif per pasien per hari' },
  jam_tenang_mulai: { skema: JAM, bawaan: '21:00', label: 'Jam tenang mulai (survei ditunda)' },
  jam_tenang_selesai: { skema: JAM, bawaan: '06:00', label: 'Jam tenang selesai' },
  url_publik: {
    skema: z.string().trim().max(200).refine((s) => s === '' || /^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(s), 'URL harus diawali http:// atau https://'),
    bawaan: '',
    label: 'URL publik SIMRS (untuk tautan survei, mis. https://simrs.rs-anda.id)',
  },
  pengingat_obat_aktif: { skema: z.boolean(), bawaan: true, label: 'Pengingat minum obat dari portal pasien aktif' },
};

let cache = null;
let cacheAt = 0;

/** @returns {Promise<Record<string, any>>} */
export async function kebijakanNotif() {
  if (cache && Date.now() - cacheAt < 30_000) return cache;
  const rows = await query('SELECT kunci, nilai FROM notifikasi_kebijakan');
  const out = Object.fromEntries(Object.entries(KEBIJAKAN_SKEMA).map(([k, d]) => [k, d.bawaan]));
  for (const r of rows) {
    const d = KEBIJAKAN_SKEMA[r.kunci];
    if (!d) continue;
    const v = typeof r.nilai === 'string' ? safeJson(r.nilai) : r.nilai;
    const p = d.skema.safeParse(v);
    if (p.success) out[r.kunci] = p.data;
  }
  cache = out;
  cacheAt = Date.now();
  return out;
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

export function invalidateKebijakanNotif() {
  cache = null;
}

/** Menit sejak tengah malam untuk "HH:MM". */
const menitJam = (s) => {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + m;
};

/** Apakah `d` jatuh di jam tenang (rentang boleh melewati tengah malam). */
export function diJamTenang(d, { jam_tenang_mulai: mulai, jam_tenang_selesai: selesai }) {
  const a = menitJam(mulai);
  const b = menitJam(selesai);
  if (a === b) return false;
  const x = d.getHours() * 60 + d.getMinutes();
  return a < b ? x >= a && x < b : x >= a || x < b;
}

/** Geser `d` ke akhir jam tenang bila jatuh di jam tenang. */
export function setelahJamTenang(d, k) {
  if (!diJamTenang(d, k)) return d;
  const [h, m] = String(k.jam_tenang_selesai).split(':').map(Number);
  const out = new Date(d);
  out.setHours(h, m, 0, 0);
  if (out <= d) out.setDate(out.getDate() + 1);
  return out;
}
