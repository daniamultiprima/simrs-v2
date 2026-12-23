/**
 * CETAK BERBAHASA INGGRIS (N3-18) — data pendukung dokumen cetak bahasa Inggris untuk pasien WNA
 * (Resume Medis & Surat Keterangan Sehat; halaman /cetak/resume-en/[id] & /cetak/surat-en/[id]).
 *
 *   GET /cetak-inggris/icd?icd10=A09,J18.9&icd9=23.09
 *       → { icd10: { "A09": "Other gastroenteritis…" | null }, icd9: { "23.09": "…" | null } }
 *       Nama Inggris dari icd10.nama_en / icd9cm.nama_en (diisi impor master ICD WHO/CMS/E-Klaim).
 *       null = belum ada nama Inggris → halaman cetak memakai nama Indonesia + penanda.
 *
 * Data klinis (resume, surat) TIDAK diambil lewat modul ini: halaman cetak memakai endpoint yang sama
 * dengan cetak bahasa Indonesia (/rme/kunjungan/:id/resume, /surat/:id) sehingga aturan akses
 * (pembatasan unit, pasien rahasia, log akses RM) tetap berlaku di sana. Endpoint ini hanya
 * mengembalikan data referensi ICD (bukan data pasien).
 *
 * Izin: rme.lihat atau surat.lihat (pengguna yang memang berhak mencetak resume/surat).
 * Validasi: kode dipisah koma, format ICD-10 / ICD-9-CM, total maksimal 100 kode, duplikat diabaikan.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';

export const MAKS_KODE = 100;
const RE_ICD10 = /^[A-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/;
const RE_ICD9 = /^[0-9]{2}(\.[0-9]{1,2})?$/;

/** "A09, j18.9" → ["A09","J18.9"] (unik, huruf besar). Nilai kosong → []. */
const daftarKode = (re, label) =>
  z
    .string()
    .max(2000, `Daftar kode ${label} terlalu panjang`)
    .optional()
    .transform((s, ctx) => {
      const kode = [...new Set(String(s ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean))];
      const salah = kode.filter((k) => !re.test(k));
      if (salah.length) ctx.addIssue({ code: 'custom', message: `Kode ${label} tidak valid: ${salah.slice(0, 5).join(', ')}` });
      return kode;
    });

const icdQuery = z
  .object({ icd10: daftarKode(RE_ICD10, 'ICD-10'), icd9: daftarKode(RE_ICD9, 'ICD-9-CM') })
  .refine((q) => q.icd10.length + q.icd9.length > 0, { message: 'Isi minimal satu kode icd10 atau icd9', path: ['icd10'] })
  .refine((q) => q.icd10.length + q.icd9.length <= MAKS_KODE, { message: `Maksimal ${MAKS_KODE} kode per permintaan`, path: ['icd10'] });

const router = Router();
router.use(requireAuth);

router.get('/icd', requirePermission('rme.lihat', 'surat.lihat'), validate({ query: icdQuery }), async (req, res) => {
  const { icd10, icd9 } = req.validQuery;
  const [r10, r9] = await Promise.all([
    icd10.length ? query('SELECT kode, nama_en FROM icd10 WHERE kode IN (?)', [icd10]) : [],
    icd9.length ? query('SELECT kode, nama_en FROM icd9cm WHERE kode IN (?)', [icd9]) : [],
  ]);
  const peta = (kode, rows) => {
    const m = new Map(rows.map((r) => [String(r.kode).toUpperCase(), r.nama_en ? String(r.nama_en) : null]));
    return Object.fromEntries(kode.map((k) => [k, m.get(k) ?? null]));
  };
  // Data referensi (bukan data pasien) — aman di-cache singkat oleh browser.
  res.setHeader('Cache-Control', 'private, max-age=300');
  return ok(res, { icd10: peta(icd10, r10), icd9: peta(icd9, r9) });
});

export default { prefix: '/cetak-inggris', router };
