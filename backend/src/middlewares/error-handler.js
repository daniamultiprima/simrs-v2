/**
 * Penanganan error terpusat.
 *
 * Express 5 otomatis meneruskan error dari fungsi async ke sini, jadi
 * controller tidak perlu try/catch berulang-ulang.
 *
 * Detail error teknis (stack, pesan SQL) TIDAK dikirim ke browser di produksi
 * agar struktur database tidak bocor ke penyerang.
 */
import { ZodError } from 'zod';
import { AppError } from '../core/errors.js';
import { env } from '../config/env.js';
import { securityLog } from './request-context.js';
import { formatIssues } from './validate.js';

// Kode error MySQL yang umum → pesan ramah pengguna.
const MYSQL_ERRORS = {
  ER_DUP_ENTRY: [409, 'DUPLICATE', 'Data sudah ada (duplikat)'],
  ER_NO_REFERENCED_ROW_2: [422, 'INVALID_REFERENCE', 'Data rujukan tidak ditemukan'],
  ER_ROW_IS_REFERENCED_2: [409, 'IN_USE', 'Data tidak bisa dihapus karena masih dipakai data lain'],
  ER_CHECK_CONSTRAINT_VIOLATED: [422, 'CONSTRAINT', 'Nilai data di luar batas yang diizinkan'],
  ER_DATA_TOO_LONG: [422, 'TOO_LONG', 'Isian terlalu panjang'],
  ER_TRUNCATED_WRONG_VALUE: [422, 'INVALID_VALUE', 'Format isian tidak valid'],
};

/**
 * Duplikat (ER_DUP_ENTRY) → kolom yang bentrok, agar form bisa menandai isiannya:
 * "Duplicate entry 'IGD' for key 'unit.uk_unit_kode'" + body { kode } → { kode: 'Sudah dipakai data lain' }.
 * Nama indeks dicocokkan dengan kunci body (sama persis atau berakhiran _<kolom>); tanpa kecocokan → undefined.
 */
export function kolomDuplikat(sqlMessage, body) {
  const m = /for key '(?:[^'.]+\.)?([^']+)'/.exec(String(sqlMessage ?? ''));
  if (!m || !body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const idx = m[1].toLowerCase();
  const cocok = Object.keys(body)
    .filter((k) => idx === k.toLowerCase() || idx.endsWith(`_${k.toLowerCase()}`))
    .sort((a, b) => b.length - a.length)[0];
  return cocok ? { [cocok]: 'Sudah dipakai data lain' } : undefined;
}

export function notFoundHandler(req, res) {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `Endpoint ${req.method} ${req.path} tidak ada`, requestId: req.id } });
}

export function errorHandler(err, req, res, next) {
  // Respons sudah mulai terkirim (mis. galat di tengah streaming file) → serahkan ke
  // handler bawaan Express yang menutup koneksi; menulis JSON lagi akan melempar galat.
  if (res.headersSent) return next(err);
  // Sertakan nomor permintaan di setiap error agar mudah dilacak di log server.
  const json = res.json.bind(res);
  res.json = (body) => json(body?.error ? { ...body, error: { ...body.error, requestId: req.id } } : body);
  if (err instanceof AppError && (err.status === 401 || err.status === 403)) {
    securityLog(err.status === 401 ? 'TIDAK_TEROTENTIKASI' : 'AKSES_DITOLAK', req, { code: err.code }, { throttleKey: `${err.status}:${req.user?.id ?? req.ip}:${req.path}` });
  }

  // 1. Error yang sengaja kita lempar
  if (err instanceof AppError) {
    return res.status(err.status).json({
      success: false,
      error: { code: err.code, message: err.message, details: err.details },
    });
  }

  // 1b. Validasi Zod yang dilempar langsung dari service (schema.parse) → 422, bukan 500.
  if (err instanceof ZodError) {
    return res.status(422).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Data yang diisi belum benar', details: formatIssues(err.issues) } });
  }

  // 2. Error MySQL yang dikenali
  if (err?.code && MYSQL_ERRORS[err.code]) {
    const [status, code, message] = MYSQL_ERRORS[err.code];
    const kolom = err.code === 'ER_DUP_ENTRY' ? kolomDuplikat(err.sqlMessage, req.body) : undefined;
    return res.status(status).json({
      success: false,
      error: { code, message, details: kolom ?? (env.isProduction ? undefined : err.sqlMessage) },
    });
  }

  // 3. JSON body rusak / terlalu besar
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: { code: 'BAD_JSON', message: 'Format JSON tidak valid' } });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: { code: 'TOO_LARGE', message: 'Data terlalu besar' } });
  }
  if (err?.name === 'MulterError') {
    return res.status(400).json({ success: false, error: { code: 'UPLOAD_ERROR', message: `Unggah gagal: ${err.message}` } });
  }

  // 4. Error tak terduga → catat lengkap di server, kirim pesan umum ke klien
  console.error(`[ERROR] ${req.id ?? '-'} ${req.method} ${req.originalUrl}`, err);
  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Terjadi kesalahan pada server. Silakan coba lagi.',
      details: env.isProduction ? undefined : String(err?.message ?? err),
    },
  });
}
