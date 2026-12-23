/**
 * LAMPIRAN HASIL PENUNJANG (PDF hasil alat, foto radiologi, dsb).
 *
 * Keamanan:
 *  - Hanya PDF / JPG / PNG, ukuran ≤ UPLOAD_MAX_MB
 *  - Isi file dicek "magic bytes" → file teks yang diberi nama .png ditolak
 *  - Disimpan dengan nama acak di folder PRIVAT (uploads/private/...), tidak
 *    bisa diakses langsung lewat URL; hanya lewat endpoint yang memeriksa login & izin
 */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { env } from '../../config/env.js';
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, NotFound } from '../../core/errors.js';

const TYPES = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg' };
const BASE_DIR = path.resolve(env.UPLOAD_DIR, 'private', 'penunjang');

export const uploadLampiran = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.UPLOAD_MAX_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => (TYPES[file.mimetype] ? cb(null, true) : cb(BadRequest('Format file harus PDF, JPG, atau PNG'))),
}).single('file');

/** Cocokkan isi file dengan tipe yang diklaim. */
function validMagic(buf, mime) {
  if (mime === 'application/pdf') return buf.subarray(0, 5).toString('latin1') === '%PDF-';
  if (mime === 'image/png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return false;
}

/** Simpan file ke disk + catat di tabel lampiran. */
export async function simpanLampiran(orderId, file, keterangan, userId) {
  if (!file) throw BadRequest('File wajib diunggah');
  if (!validMagic(file.buffer, file.mimetype)) throw BadRequest('Isi file tidak sesuai formatnya (file rusak atau bukan PDF/JPG/PNG asli)');

  await fs.mkdir(BASE_DIR, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}${TYPES[file.mimetype]}`;
  await fs.writeFile(path.join(BASE_DIR, name), file.buffer, { flag: 'wx' });

  // Nama asli dibersihkan dari karakter path / kontrol.
  const namaAsli = path.basename(file.originalname).replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_').slice(0, 200) || `lampiran${TYPES[file.mimetype]}`;
  const r = await query(
    `INSERT INTO lampiran (entitas, entitas_id, nama_asli, path, mime, ukuran, keterangan, created_by)
     VALUES ('order_penunjang', ?, ?, ?, ?, ?, ?, ?)`,
    [orderId, namaAsli, `penunjang/${name}`, file.mimetype, file.size, keterangan?.slice(0, 255) ?? null, userId],
  );
  return { id: r.insertId, nama_asli: namaAsli, mime: file.mimetype, ukuran: file.size };
}

export async function getLampiran(id) {
  const row = await queryOne("SELECT * FROM lampiran WHERE id = ? AND entitas = 'order_penunjang' AND deleted_at IS NULL", [id]);
  if (!row) throw NotFound('Lampiran');
  return row;
}

/** Kirim file ke browser (stream, tidak memuat seluruh file ke memori). */
export async function streamLampiran(row, res) {
  const full = path.resolve(env.UPLOAD_DIR, 'private', row.path);
  // Cegah path traversal: file harus berada di dalam folder penunjang.
  if (!full.startsWith(BASE_DIR + path.sep)) throw NotFound('Lampiran');
  try {
    await fs.access(full);
  } catch {
    throw NotFound('File lampiran');
  }
  res.setHeader('Content-Type', row.mime);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(row.nama_asli)}`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  createReadStream(full).pipe(res);
}

export async function hapusLampiran(id) {
  const r = await query("UPDATE lampiran SET deleted_at = NOW() WHERE id = ? AND entitas = 'order_penunjang' AND deleted_at IS NULL", [id]);
  if (!r.affectedRows) throw NotFound('Lampiran');
}
