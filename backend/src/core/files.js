/**
 * PENYIMPANAN FILE GENERIK (lampiran semua modul).
 *
 *   router.post('/:id/foto', makeUploader(['image']), async (req) => {
 *     const lamp = await storeFile({ file: req.file, entitas: 'pasien', entitasId: id, userId: req.user.id });
 *   });
 *
 * Keamanan:
 *  - whitelist tipe + cek "magic bytes" (isi file harus benar-benar sesuai tipenya)
 *  - SVG tidak diterima sebagai lampiran (bisa berisi script)
 *  - nama file acak, disimpan di folder PRIVAT (uploads/private/<folder>), hanya
 *    bisa diunduh lewat endpoint yang memeriksa login & izin entitasnya
 *  - nama asli dibersihkan dari karakter path / kontrol
 */
import fs from 'node:fs/promises';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { BadRequest, NotFound } from './errors.js';

/** Kelompok tipe file yang dikenali. */
export const FILE_TYPES = {
  'image/png': { ext: '.png', group: 'image' },
  'image/jpeg': { ext: '.jpg', group: 'image' },
  'image/webp': { ext: '.webp', group: 'image' },
  'application/pdf': { ext: '.pdf', group: 'pdf' },
  'application/dicom': { ext: '.dcm', group: 'dicom' },
};

const PRIVATE_DIR = path.resolve(env.UPLOAD_DIR, 'private');

/** Cocokkan isi file dengan tipe yang diklaim. */
export function validMagic(buf, mime) {
  if (!buf || buf.length < 8) return false;
  switch (mime) {
    case 'application/pdf':
      return buf.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'image/png':
      return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/webp':
      return buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
    case 'application/dicom':
      return buf.length > 132 && buf.subarray(128, 132).toString('latin1') === 'DICM';
    default:
      return false;
  }
}

/**
 * Middleware multer untuk satu file (field "file").
 * @param {Array<'image'|'pdf'|'dicom'>} groups kelompok tipe yang diizinkan
 * @param {number} [maxMb]
 */
export function makeUploader(groups = ['image', 'pdf'], maxMb = env.UPLOAD_MAX_MB) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      // Browser kadang mengirim DICOM sebagai application/octet-stream → kenali dari ekstensi.
      if (file.mimetype === 'application/octet-stream' && /\.dcm$/i.test(file.originalname)) file.mimetype = 'application/dicom';
      const t = FILE_TYPES[file.mimetype];
      return t && groups.includes(t.group) ? cb(null, true) : cb(BadRequest(`Format file tidak didukung (diizinkan: ${groups.join(', ')})`));
    },
  }).single('file');
}

export const cleanName = (name, fallback) => path.basename(String(name ?? '')).replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_').slice(0, 200) || fallback;

/**
 * Simpan file ke disk + catat di tabel `lampiran`.
 * @returns {Promise<{ id:number, nama_asli:string, mime:string, ukuran:number }>}
 */
export async function storeFile({ file, entitas, entitasId, keterangan = null, userId = null, folder, conn }) {
  if (!file) throw BadRequest('File wajib diunggah');
  const t = FILE_TYPES[file.mimetype];
  if (!t || !validMagic(file.buffer, file.mimetype)) throw BadRequest('Isi file tidak sesuai formatnya (file rusak atau bukan file asli)');
  const sub = (folder ?? entitas).replace(/[^a-z0-9_-]/gi, '_');
  const dir = path.join(PRIVATE_DIR, sub);
  await fs.mkdir(dir, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}${t.ext}`;
  await fs.writeFile(path.join(dir, name), file.buffer, { flag: 'wx' });
  const namaAsli = cleanName(file.originalname, `berkas${t.ext}`);
  const r = await query(
    `INSERT INTO lampiran (entitas, entitas_id, nama_asli, path, mime, ukuran, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [entitas, entitasId, namaAsli, `${sub}/${name}`, file.mimetype, file.size, keterangan ? String(keterangan).slice(0, 255) : null, userId],
    conn,
  );
  return { id: r.insertId, nama_asli: namaAsli, mime: file.mimetype, ukuran: file.size };
}

/**
 * Simpan gambar dari data URL (mis. tanda tangan dari kanvas, foto kamera).
 * Hanya PNG/JPEG/WEBP, maks 2 MB.
 */
export async function storeDataUrl({ dataUrl, entitas, entitasId, nama = 'gambar', keterangan, userId, conn }) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!m) throw BadRequest('Format gambar tidak valid');
  const buffer = Buffer.from(m[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) throw BadRequest('Gambar terlalu besar (maks 2 MB)');
  return storeFile({ file: { buffer, mimetype: m[1], size: buffer.length, originalname: `${nama}${FILE_TYPES[m[1]].ext}` }, entitas, entitasId, keterangan, userId, conn });
}

/** Kirim isi lampiran ke browser (inline untuk viewer, atau unduh). */
export function streamFile(res, row, { download = false } = {}) {
  const full = path.resolve(PRIVATE_DIR, row.path);
  if (!full.startsWith(PRIVATE_DIR + path.sep)) throw BadRequest('Path tidak valid'); // cegah path traversal
  // Berkas fisik hilang (dipindah/terhapus di disk) → 404 yang jelas, bukan koneksi diputus di tengah unduhan.
  let st;
  try {
    st = statSync(full);
  } catch {
    st = null;
  }
  if (!st?.isFile()) throw NotFound('Berkas fisik');
  res.setHeader('Content-Type', row.mime);
  res.setHeader('Content-Length', st.size); // ukuran sebenarnya di disk (kolom ukuran bisa berbeda)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(row.nama_asli)}`);
  createReadStream(full).on('error', () => res.destroy()).pipe(res);
}
