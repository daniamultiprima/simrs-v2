/**
 * Kelas-kelas error standar.
 *
 * Lempar (throw) error ini dari service/controller; middleware error-handler
 * akan mengubahnya menjadi respons JSON yang konsisten:
 *   { success: false, error: { code, message, details? } }
 */
export class AppError extends Error {
  /**
   * @param {number} status  HTTP status code
   * @param {string} code    Kode singkat yang bisa dipakai frontend (mis. NOT_FOUND)
   * @param {string} message Pesan untuk pengguna (Bahasa Indonesia)
   * @param {any} [details]  Detail tambahan (mis. daftar field yang salah)
   */
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const BadRequest = (message = 'Permintaan tidak valid', details) =>
  new AppError(400, 'BAD_REQUEST', message, details);

export const ValidationError = (details) =>
  new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', details);

export const Unauthorized = (message = 'Silakan login terlebih dahulu') =>
  new AppError(401, 'UNAUTHORIZED', message);

export const Forbidden = (message = 'Anda tidak memiliki akses untuk tindakan ini') =>
  new AppError(403, 'FORBIDDEN', message);

export const NotFound = (what = 'Data') => new AppError(404, 'NOT_FOUND', `${what} tidak ditemukan`);

export const Conflict = (message) => new AppError(409, 'CONFLICT', message);

export const TooManyRequests = (message = 'Terlalu banyak percobaan, coba lagi nanti') =>
  new AppError(429, 'TOO_MANY_REQUESTS', message);
