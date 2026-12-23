/**
 * PENDING & DISPUTE KLAIM — /api/v1/klaim/sengketa (N2-01).
 *
 *   GET    /                                   worklist (status=AKTIF|TERBUKA|…, jenis, kategori, terlambat=1, q, dari, sampai) + rekap kategori/status
 *   GET    /referensi                          kategori & status
 *   GET    /impor/templat?format=xlsx|csv      templat impor hasil verifikasi
 *   POST   /impor/periksa   (multipart berkas) pratinjau + galat per baris (tidak menyimpan)
 *   POST   /impor/proses    (multipart berkas, lewati_galat) terapkan dalam satu transaksi
 *   GET    /impor/riwayat
 *   GET    /:sengketaId                        detail + riwayat + lampiran
 *   PATCH  /:sengketaId                        { kategori?, pic_id?, tenggat?, alasan? }
 *   POST   /:sengketaId/jawab                  { jawaban, tgl_jawab? }
 *   POST   /:sengketaId/eskalasi               { tanggal?, catatan }       (DISPUTE → TKMKB)
 *   POST   /:sengketaId/hasil-tkmkb            { hasil, tanggal, catatan?, nominal_disetujui? } → verifikasi akhir klaim
 *   POST   /:sengketaId/lampiran   (multipart file pdf/gambar, keterangan?)
 *   GET    /:sengketaId/lampiran/:lampiranId   lihat/unduh (?unduh=1)
 *   DELETE /:sengketaId/lampiran/:lampiranId
 * Izin: lihat = klaim.lihat/koding/kelola; ubah/jawab/lampiran = klaim.koding/kelola; eskalasi, hasil TKMKB
 * & impor = klaim.kelola. Akses pasien (unit, pasien rahasia, log akses RM) lewat router.param.
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, NotFound, ValidationError } from '../../core/errors.js';
import { makeUploader, storeFile, streamFile } from '../../core/files.js';
import { csvLine, xlsxBuffer } from '../../core/spreadsheet.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { paramDariTabel } from '../kunjungan/kunjungan.helpers.js';
import { lockKlaim, terapkanVerifikasi } from './klaim.service.js';
import * as SG from './sengketa.js';
import * as IM from './verifikasi-impor.js';

const router = Router();
router.param('sengketaId', paramDariTabel('klaim_sengketa'));

const parse = (schema, data) => {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};
const TGL = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD');
const LIHAT = ['klaim.lihat', 'klaim.koding', 'klaim.kelola'];
const UBAH = ['klaim.koding', 'klaim.kelola'];
const KATEGORI = Object.keys(SG.KATEGORI_SENGKETA);

router.get('/', requirePermission(...LIHAT), async (req, res) => {
  const q = parse(
    z.object({
      status: z.enum(['AKTIF', ...SG.STATUS_SENGKETA]).optional(),
      jenis: z.enum(['PENDING', 'DISPUTE']).optional(),
      kategori: z.enum(KATEGORI).optional(),
      terlambat: z.enum(['1', 'true']).optional(),
      q: z.string().max(100).optional(),
      dari: TGL.optional(),
      sampai: TGL.optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
    }),
    req.query,
  );
  const r = await SG.daftar({ ...q, terlambat: Boolean(q.terlambat) });
  return res.json({ success: true, data: r.rows, meta: { ...r.meta, rekap: r.rekap } });
});

// Opsi penanggung jawab (PIC): pengguna aktif yang berizin koding/kelola klaim (peran berizin "*" ikut).
router.get('/opsi-pic', requirePermission(...LIHAT), async (req, res) => {
  const like = `%${String(req.query.q ?? '').slice(0, 60).replace(/[\\%_]/g, '\\$&')}%`;
  const rows = await query(
    `SELECT u.id AS value, CONCAT(u.nama, ' (', u.username, ')') AS label FROM pengguna u JOIN peran r ON r.id = u.peran_id
      WHERE u.aktif = 1 AND u.deleted_at IS NULL AND u.nama LIKE ? AND (JSON_CONTAINS(r.izin, '"klaim.koding"') OR JSON_CONTAINS(r.izin, '"klaim.kelola"') OR JSON_CONTAINS(r.izin, '"*"'))
      ORDER BY u.nama LIMIT 30`,
    [like],
  );
  return ok(res, rows);
});

router.get('/referensi', requirePermission(...LIHAT), (_req, res) =>
  ok(res, { kategori: Object.entries(SG.KATEGORI_SENGKETA).map(([kode, label]) => ({ kode, label })), status: SG.STATUS_SENGKETA, kolom_impor: IM.KOLOM, maks_baris: IM.MAKS_BARIS }),
);

// ---- Impor massal hasil verifikasi ---------------------------------------------------------
const MAKS_MB = 5;
const unggahTabel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAKS_MB * 1024 * 1024, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => (/\.(csv|txt|tsv|xlsx)$/i.test(file.originalname) ? cb(null, true) : cb(BadRequest('Format berkas harus .xlsx atau .csv'))),
}).single('berkas');
const terimaTabel = (req, res, next) => unggahTabel(req, res, (e) => next(e?.code === 'LIMIT_FILE_SIZE' ? BadRequest(`Ukuran berkas maksimal ${MAKS_MB} MB`) : e));

router.get('/impor/templat', requirePermission('klaim.kelola'), async (req, res) => {
  const csv = req.query.format === 'csv';
  const header = IM.KOLOM.map((c) => c.key);
  const ket = IM.KOLOM.map((c, i) => `${i === 0 ? '# ' : ''}${c.label}${c.wajib ? ' (WAJIB)' : ''}${c.ket ? ` — ${c.ket}` : ''}${c.contoh ? ` — contoh: ${c.contoh}` : ''}`);
  res.setHeader('Content-Disposition', `attachment; filename="templat-hasil-verifikasi-klaim.${csv ? 'csv' : 'xlsx'}"`);
  res.setHeader('Cache-Control', 'no-store');
  if (csv) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.send(`﻿${csvLine(header)}${csvLine(ket)}`);
  }
  const buf = await xlsxBuffer({ sheetName: 'verifikasi', columns: IM.KOLOM.map((c) => ({ header: c.key, width: Math.max(16, Math.min(40, c.label.length + 8)), format: 'text' })) }, [ket]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});
router.post('/impor/periksa', requirePermission('klaim.kelola'), terimaTabel, async (req, res) => ok(res, await IM.periksa(req.file, req.user)));
router.post('/impor/proses', requirePermission('klaim.kelola'), terimaTabel, async (req, res) => {
  const lewati = ['1', 'true'].includes(String(req.body?.lewati_galat ?? ''));
  const r = await IM.proses(req.file, { lewati_galat: lewati }, req.user);
  await audit(req, { aksi: 'IMPORT', entitas: 'klaim_verifikasi', entitasId: r.impor_id, data: { berkas: req.file?.originalname, total: r.total, diproses: r.diproses, dilewati: r.dilewati, ringkasan: r.ringkasan } });
  return ok(res, r);
});
router.get('/impor/riwayat', requirePermission(...LIHAT), async (req, res) => ok(res, await IM.riwayat(req.query.limit)));

// ---- Per kasus -------------------------------------------------------------------------------
router.get('/:sengketaId', requirePermission(...LIHAT), async (req, res) => ok(res, await SG.detail(paramId(req, 'sengketaId'))));

const ubahSchema = z.object({
  kategori: z.enum(KATEGORI).optional(),
  pic_id: z.coerce.number().int().positive().nullable().optional(),
  tenggat: TGL.optional(),
  alasan: z.string().trim().max(2000).nullable().optional(),
});
const tulis = (path, perm, fn, label, method = 'post') =>
  router[method](`/:sengketaId${path}`, requirePermission(...perm), async (req, res) => {
    const id = paramId(req, 'sengketaId');
    const r = await transaction((conn) => fn(conn, id, req));
    await audit(req, { aksi: 'UPDATE', entitas: 'klaim_sengketa', entitasId: id, data: { aksi: label, ...(req.body ?? {}) } });
    return ok(res, { ...(r && typeof r === 'object' ? r : {}), sengketa: await SG.detail(id) });
  });

tulis('', UBAH, (conn, id, req) => SG.ubah(conn, id, parse(ubahSchema, req.body), req.user.id), 'ubah', 'patch');
tulis('/jawab', UBAH, (conn, id, req) => SG.jawab(conn, id, parse(z.object({ jawaban: z.string().trim().min(5, 'Jawaban minimal 5 karakter').max(5000), tgl_jawab: TGL.optional() }), req.body), req.user.id), 'jawab');
tulis('/eskalasi', ['klaim.kelola'], (conn, id, req) => SG.eskalasi(conn, id, parse(z.object({ tanggal: TGL.optional(), catatan: z.string().trim().min(5, 'Catatan eskalasi minimal 5 karakter').max(2000) }), req.body), req.user.id), 'eskalasi');
tulis(
  '/hasil-tkmkb',
  ['klaim.kelola'],
  async (conn, id, req) => {
    const d = parse(z.object({ hasil: z.enum(['LAYAK', 'TIDAK_LAYAK']), tanggal: TGL, catatan: z.string().trim().max(2000).optional(), nominal_disetujui: z.number().min(0).max(999_999_999_999).nullable().optional() }), req.body);
    const s = await SG.catatHasilTkmkb(conn, id, d, req.user.id);
    // Hasil TKMKB = verifikasi akhir klaim (DISPUTE → LAYAK / TIDAK_LAYAK); kasus ditutup oleh catatSengketaVerifikasi.
    const kk = await lockKlaim(conn, s.klaim_id);
    await terapkanVerifikasi(conn, kk, { status: d.hasil, catatan: `Hasil TKMKB${d.catatan ? `: ${d.catatan}` : ''}`.slice(0, 500), nominal_disetujui: d.hasil === 'LAYAK' ? d.nominal_disetujui ?? null : null, tanggal: d.tanggal, sumber: 'MANUAL' }, req.user.id);
  },
  'hasil-tkmkb',
);

const unggahLampiran = makeUploader(['pdf', 'image'], 10);
router.post('/:sengketaId/lampiran', requirePermission(...UBAH), unggahLampiran, async (req, res) => {
  const id = paramId(req, 'sengketaId');
  const keterangan = parse(z.object({ keterangan: z.string().trim().max(255).optional() }), req.body).keterangan ?? null;
  const l = await transaction(async (conn) => {
    const s = await SG.kunciSengketa(conn, id);
    SG.assertTerbuka(s);
    const simpan = await storeFile({ file: req.file, entitas: 'klaim_sengketa', entitasId: id, keterangan, userId: req.user.id, folder: 'klaim-sengketa', conn });
    await SG.catatLampiran(conn, id, simpan, req.user.id);
    return simpan;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'lampiran', entitasId: l.id, data: { sengketa_id: id, nama: l.nama_asli } });
  return ok(res, l);
});
router.get('/:sengketaId/lampiran/:lampiranId', requirePermission(...LIHAT), async (req, res) => {
  const id = paramId(req, 'sengketaId');
  const row = await queryOne("SELECT * FROM lampiran WHERE id = ? AND entitas = 'klaim_sengketa' AND entitas_id = ? AND deleted_at IS NULL", [paramId(req, 'lampiranId'), id]);
  if (!row) throw NotFound('Lampiran');
  return streamFile(res, row, { download: ['1', 'true'].includes(String(req.query.unduh ?? '')) });
});
router.delete('/:sengketaId/lampiran/:lampiranId', requirePermission(...UBAH), async (req, res) => {
  const id = paramId(req, 'sengketaId');
  const lid = paramId(req, 'lampiranId');
  await transaction((conn) => SG.hapusLampiran(conn, id, lid, req.user.id));
  await audit(req, { aksi: 'DELETE', entitas: 'lampiran', entitasId: lid, data: { sengketa_id: id } });
  return ok(res, { ok: true });
});

export default router;
