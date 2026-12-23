/**
 * Helper respons HTTP & paginasi.
 *
 * Format respons sukses yang SELALU sama di seluruh API:
 *   { success: true, data: ..., meta?: { page, limit, total, totalPages } }
 */
import { BadRequest } from './errors.js';

/** Kirim respons sukses. */
export function ok(res, data, meta) {
  return res.json(meta ? { success: true, data, meta } : { success: true, data });
}

/** Kirim respons "berhasil dibuat" (201). */
export function created(res, data) {
  return res.status(201).json({ success: true, data });
}

/**
 * Baca parameter paginasi dari query string dengan aman.
 * - page minimal 1
 * - limit dibatasi maksimal 100 agar server tidak dibebani query besar
 *   (masalah besar di v1: semua data di-load sekaligus)
 * - sort hanya boleh kolom yang ada di whitelist → aman dari SQL injection
 *
 * @param {import('express').Request['query']} q
 * @param {{ sortable?: Record<string,string>, defaultSort?: string, defaultDir?: 'ASC'|'DESC' }} opts
 *   sortable: peta "nama di URL" → "kolom SQL", mis. { nama: 'p.nama', tanggal: 'k.waktu_daftar' }
 */
export function parsePaging(q, { sortable = {}, defaultSort, defaultDir = 'DESC' } = {}) {
  const page = Math.max(1, Number.parseInt(String(q.page ?? '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(q.limit ?? '20'), 10) || 20));
  const offset = (page - 1) * limit;

  let orderBy = defaultSort ?? null;
  let dir = defaultDir;
  if (q.sort) {
    const column = sortable[String(q.sort)];
    if (!column) throw BadRequest(`Tidak bisa mengurutkan berdasarkan "${q.sort}"`);
    orderBy = column;
  }
  if (q.dir) dir = String(q.dir).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

  return {
    page,
    limit,
    offset,
    search: typeof q.q === 'string' ? q.q.trim().slice(0, 100) : '',
    orderSql: orderBy ? `ORDER BY ${orderBy} ${dir}` : '',
  };
}

/** Bentuk objek meta paginasi. */
export function pageMeta({ page, limit }, total) {
  return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

/**
 * Escape karakter wildcard LIKE (% dan _) agar pencarian "50%" tidak
 * dianggap pola. Hasilnya tetap dikirim lewat placeholder `?`.
 */
export function likeParam(term) {
  return `%${String(term).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Ambil ID numerik dari req.params dengan validasi. */
export function paramId(req, name = 'id') {
  const raw = req.params[name];
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw BadRequest(`ID tidak valid: ${raw}`);
  return id;
}
