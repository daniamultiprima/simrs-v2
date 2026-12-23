/**
 * MENU DINAMIS.
 *
 * 1. Registri bawaan ada di src/config/menus/*.js (ditulis developer per modul).
 * 2. Saat server start, registri disinkronkan ke tabel `menu`:
 *      - menu baru ditambahkan,
 *      - struktur (href, izin, induk) menu bawaan selalu mengikuti kode,
 *      - label/ikon/aktif yang sudah diubah Super Admin (is_diubah=1) dipertahankan,
 *        urutan yang digeser di editor (urutan_diubah=1) juga dipertahankan,
 *      - menu bawaan yang dihapus dari kode dinonaktifkan (bukan dihapus).
 * 3. Menu yang tampil untuk seorang pengguna dihitung dari:
 *      izin efektif ∧ (menu peran, jika diatur) ∧ bukan menu_sembunyi pengguna.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { query } from '../../db/pool.js';
import { hasPermission } from '../../config/permissions.js';

const MENU_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../config/menus');

/** Baca semua file registri menu. */
export async function readMenuRegistry() {
  const items = [];
  for (const file of fs.readdirSync(MENU_DIR).filter((f) => f.endsWith('.js')).sort()) {
    const mod = await import(pathToFileURL(path.join(MENU_DIR, file)).href);
    for (const m of mod.default ?? []) items.push(m);
  }
  const seen = new Set();
  for (const m of items) {
    if (seen.has(m.kode)) throw new Error(`Kode menu ganda di registri: ${m.kode}`);
    seen.add(m.kode);
  }
  return items;
}

/** Sinkronkan registri ke database (dipanggil saat server start). */
export async function syncMenus() {
  const registry = await readMenuRegistry();
  for (const m of registry) {
    await query(
      `INSERT INTO menu (kode, induk_kode, label, ikon, href, izin, urutan, kata_kunci, eksternal, is_sistem)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         induk_kode = VALUES(induk_kode), href = VALUES(href), izin = VALUES(izin),
         kata_kunci = VALUES(kata_kunci), eksternal = VALUES(eksternal), is_sistem = 1,
         label  = IF(is_diubah = 1, label,  VALUES(label)),
         ikon   = IF(is_diubah = 1, ikon,   VALUES(ikon)),
         urutan = IF(is_diubah = 1 OR urutan_diubah = 1, urutan, VALUES(urutan))`,
      [m.kode, m.induk ?? null, m.label, m.ikon ?? null, m.href ?? null, m.izin ? JSON.stringify(m.izin) : null, m.urutan ?? 0, m.kata_kunci ?? null, m.eksternal ? 1 : 0],
    );
  }
  const kodes = registry.map((m) => m.kode);
  if (kodes.length) await query('UPDATE menu SET aktif = 0 WHERE is_sistem = 1 AND kode NOT IN (?)', [kodes]);
  invalidateMenuCache();
  return registry.length;
}

let cache = null;
let cacheAt = 0;
export function invalidateMenuCache() {
  cache = null;
}

/** Semua baris menu (cache 30 detik). */
export async function getAllMenus() {
  if (cache && Date.now() - cacheAt < 30_000) return cache;
  cache = await query('SELECT kode, induk_kode, label, ikon, href, izin, urutan, kata_kunci, eksternal, aktif, is_sistem, is_diubah FROM menu ORDER BY urutan, label');
  cacheAt = Date.now();
  return cache;
}

/**
 * Hitung menu (bentuk pohon grup → item) untuk seorang pengguna.
 * @param {{ izin:string[], peranMenu:string[]|null, menuSembunyi:string[]|null }} u
 */
export async function menusForUser({ izin, peranMenu, menuSembunyi }) {
  const rows = (await getAllMenus()).filter((m) => m.aktif);
  const hidden = new Set(menuSembunyi ?? []);
  const roleSet = Array.isArray(peranMenu) ? new Set(peranMenu) : null;

  const allowed = (m) => {
    if (hidden.has(m.kode)) return false;
    if (roleSet && !roleSet.has(m.kode) && !izin.includes('*')) return false;
    const req = Array.isArray(m.izin) ? m.izin : [];
    return req.length === 0 || req.some((c) => hasPermission(izin, c));
  };

  const groups = rows.filter((m) => !m.induk_kode && !m.href);
  const tree = groups
    .map((g) => ({
      kode: g.kode,
      label: g.label,
      items: rows
        .filter((m) => m.induk_kode === g.kode && m.href && allowed(m))
        .map((m) => ({ kode: m.kode, label: m.label, ikon: m.ikon, href: m.href, kata_kunci: m.kata_kunci, eksternal: Boolean(m.eksternal) })),
    }))
    .filter((g) => g.items.length > 0 && !hidden.has(g.kode));
  // Menu tingkat atas tanpa grup (mis. tautan kustom) → grup "Lainnya".
  const loose = rows.filter((m) => !m.induk_kode && m.href && allowed(m));
  if (loose.length) tree.push({ kode: 'grp.lainnya', label: 'Lainnya', items: loose.map((m) => ({ kode: m.kode, label: m.label, ikon: m.ikon, href: m.href, kata_kunci: m.kata_kunci, eksternal: Boolean(m.eksternal) })) });
  return tree;
}
