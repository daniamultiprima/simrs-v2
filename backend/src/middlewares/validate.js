/**
 * Validasi input dengan Zod.
 *
 * Contoh pemakaian di route:
 *   router.post('/', validate({ body: pasienSchema }), controller.create)
 *
 * Setelah lolos validasi, `req.body` / `req.query` diganti dengan data yang
 * SUDAH dibersihkan (field asing dibuang, tipe sudah dikonversi). Jadi di
 * controller kita bisa percaya bentuk datanya.
 */
import { z } from 'zod';
import { ValidationError } from '../core/errors.js';

// Pesan bawaan Zod berbahasa Inggris ("Invalid input: expected number, received NaN") ikut
// tampil di form bila skema tidak memberi pesan sendiri. Pakai lokal Indonesia + pesan
// ramah untuk kasus paling umum (field kosong / pilihan di luar daftar).
z.config(z.locales.id());
z.config({
  customError: (iss) => {
    if (iss.code === 'invalid_type' && (iss.input === undefined || iss.input === null || iss.input === '' || Number.isNaN(iss.input))) return 'Wajib diisi';
    if (iss.code === 'invalid_type' && iss.expected === 'int') return 'Harus bilangan bulat';
    if (iss.code === 'invalid_value') return 'Pilihan tidak valid';
    // Batas panjang/nilai/jumlah: "Terlalu besar: diharapkan string memiliki <=10 karakter" → "Maksimal 10 karakter".
    if (iss.code === 'too_small' || iss.code === 'too_big') {
      const kecil = iss.code === 'too_small';
      const batas = kecil ? iss.minimum : iss.maximum;
      if (typeof batas !== 'number' && typeof batas !== 'bigint') return undefined;
      const n = Number(batas).toLocaleString('id-ID', { maximumFractionDigits: 6 });
      if (iss.origin === 'string') {
        if (kecil && Number(batas) <= 1) return 'Wajib diisi';
        return kecil ? `Minimal ${n} karakter` : `Maksimal ${n} karakter`;
      }
      if (iss.origin === 'array' || iss.origin === 'set') return kecil ? `Minimal ${n} item` : `Maksimal ${n} item`;
      if (iss.origin === 'number' || iss.origin === 'int' || iss.origin === 'bigint') {
        if (kecil) return iss.inclusive === false ? `Harus lebih dari ${n}` : `Minimal ${n}`;
        return iss.inclusive === false ? `Harus kurang dari ${n}` : `Maksimal ${n}`;
      }
    }
    return undefined;
  },
});

/** Ubah issue Zod menjadi { field: pesan } yang mudah ditampilkan di form. */
export function formatIssues(issues) {
  const fields = {};
  for (const issue of issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

/**
 * @param {{ body?: import('zod').ZodType, query?: import('zod').ZodType, params?: import('zod').ZodType }} schemas
 */
export function validate(schemas) {
  return (req, _res, next) => {
    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (!result.success) return next(ValidationError(formatIssues(result.error.issues)));
      // Express 5: req.query adalah getter → simpan hasil di properti terpisah.
      if (part === 'query') req.validQuery = result.data;
      else req[part] = result.data;
    }
    next();
  };
}
