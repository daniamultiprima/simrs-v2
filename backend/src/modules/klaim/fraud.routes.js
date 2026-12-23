/**
 * PENCEGAHAN KECURANGAN JKN (TIM PK) — /api/v1/klaim/fraud (N2-07). SEMUA rute butuh izin `klaim.fraud`.
 *
 *   GET   /referensi                     jenis kecurangan (Permenkes 36/2015 jo. 16/2019), status, tindakan
 *   GET   /analitik?dari&sampai          pola per DPJP/koder (severity III), upcoding, readmisi, fragmentasi, CPPT identik
 *   GET   /kasus?status&jenis&tahun&q    register kasus dugaan
 *   POST  /kasus                         { tgl_temuan, sumber, jenis, uraian, kunjungan_id?, terlapor_*, nilai_potensi?, indikator? }
 *   GET   /kasus/:kasusId                detail + tindak lanjut
 *   PATCH /kasus/:kasusId                { …, status?, kesimpulan?, rekomendasi?, nilai_pengembalian? }
 *   POST  /kasus/:kasusId/tindak-lanjut  { tanggal, tindakan, catatan }
 *   GET   /laporan?tahun[&format=csv]    laporan tahunan tim PK
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, ValidationError } from '../../core/errors.js';
import { csvLine } from '../../core/spreadsheet.js';
import { zx } from '../../core/crud.js';
import { query, transaction } from '../../db/pool.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import * as F from './fraud.js';

const router = Router();
router.use(requirePermission('klaim.fraud'));

const parse = (schema, data) => {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};
const TGL = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD');
const JENIS = Object.keys(F.JENIS_FRAUD);
const SUMBER = ['ANALITIK', 'AUDIT_KLAIM', 'PENGADUAN', 'HASIL_VERIFIKASI', 'LAINNYA'];
const TERLAPOR = ['DPJP', 'KODER', 'UNIT', 'PETUGAS_LAIN', 'TIDAK_DIKETAHUI'];

router.get('/referensi', (_req, res) =>
  ok(res, { jenis: Object.entries(F.JENIS_FRAUD).map(([kode, label]) => ({ kode, label })), status: F.STATUS_KASUS, transisi: F.TRANSISI_KASUS, tindakan: F.TINDAKAN, sumber: SUMBER, terlapor: TERLAPOR }),
);

// Opsi combobox terlapor (tim PK umumnya tidak punya izin master/pengguna). koder = pengguna yang pernah mengoding klaim.
router.get('/opsi/:jenis', async (req, res) => {
  const jenis = String(req.params.jenis);
  const q = String(req.query.q ?? '').slice(0, 60);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const sql = {
    dpjp: "SELECT id AS value, nama AS label FROM nakes WHERE nama LIKE ? AND profesi LIKE 'DOKTER%' ORDER BY nama LIMIT 30",
    koder: 'SELECT u.id AS value, u.nama AS label FROM pengguna u WHERE u.nama LIKE ? AND EXISTS (SELECT 1 FROM klaim kl WHERE kl.coder_id = u.id) ORDER BY u.nama LIMIT 30',
    unit: 'SELECT id AS value, nama AS label FROM unit WHERE nama LIKE ? ORDER BY nama LIMIT 30',
  }[jenis];
  if (!sql) throw BadRequest('Jenis opsi: dpjp | koder | unit');
  return ok(res, await query(sql, [like]));
});

router.get('/analitik', async (req, res) => {
  const now = new Date();
  const q = parse(z.object({ dari: TGL.default(formatDate(new Date(now.getFullYear(), now.getMonth() - 2, 1))), sampai: TGL.default(formatDate(now)) }), req.query);
  if (q.dari > q.sampai) throw BadRequest('Tanggal awal setelah tanggal akhir');
  if ((Date.parse(q.sampai) - Date.parse(q.dari)) / 86_400_000 > 366) throw BadRequest('Rentang analitik maksimal 1 tahun');
  const r = await F.analitik(q);
  await audit(req, { aksi: 'READ', entitas: 'klaim_fraud_analitik', data: q });
  return ok(res, r);
});

router.get('/kasus', async (req, res) => {
  const q = parse(
    z.object({ status: z.enum(F.STATUS_KASUS).optional(), jenis: z.enum(JENIS).optional(), tahun: z.coerce.number().int().min(2000).max(2100).optional(), q: z.string().max(100).optional(), page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }),
    req.query,
  );
  const r = await F.daftarKasus(q);
  return res.json({ success: true, data: r.rows, meta: r.meta });
});

const kasusSchema = z
  .object({
    tgl_temuan: TGL,
    sumber: z.enum(SUMBER),
    jenis: z.enum(JENIS, { error: 'Pilih jenis kecurangan' }),
    kunjungan_id: zx.optId(),
    terlapor_tipe: z.enum(TERLAPOR).default('TIDAK_DIKETAHUI'),
    terlapor_nakes_id: zx.optId(),
    terlapor_pengguna_id: zx.optId(),
    terlapor_unit_id: zx.optId(),
    uraian: z.string().trim().min(10, 'Uraian minimal 10 karakter').max(5000),
    nilai_potensi: zx.optNum(z.number().min(0).max(999_999_999_999)),
    indikator: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.terlapor_tipe === 'DPJP' && !d.terlapor_nakes_id) ctx.addIssue({ code: 'custom', path: ['terlapor_nakes_id'], message: 'Pilih DPJP terlapor' });
    if (d.terlapor_tipe === 'KODER' && !d.terlapor_pengguna_id) ctx.addIssue({ code: 'custom', path: ['terlapor_pengguna_id'], message: 'Pilih koder terlapor' });
    if (d.terlapor_tipe === 'UNIT' && !d.terlapor_unit_id) ctx.addIssue({ code: 'custom', path: ['terlapor_unit_id'], message: 'Pilih unit terlapor' });
    if (d.indikator && JSON.stringify(d.indikator).length > 20_000) ctx.addIssue({ code: 'custom', path: ['indikator'], message: 'Indikator terlalu besar' });
  });

router.post('/kasus', async (req, res) => {
  const d = parse(kasusSchema, req.body);
  const r = await transaction((conn) => F.buatKasus(conn, d, req.user.id));
  await audit(req, { aksi: 'CREATE', entitas: 'klaim_fraud_kasus', entitasId: r.id, data: { ...d, indikator: undefined } });
  return ok(res, await F.detailKasus(r.id));
});

router.get('/kasus/:kasusId', async (req, res) => ok(res, await F.detailKasus(paramId(req, 'kasusId'))));

router.patch('/kasus/:kasusId', async (req, res) => {
  const id = paramId(req, 'kasusId');
  const d = parse(
    z.object({
      tgl_temuan: TGL.optional(),
      sumber: z.enum(SUMBER).optional(),
      jenis: z.enum(JENIS).optional(),
      kunjungan_id: zx.optId(),
      terlapor_tipe: z.enum(TERLAPOR).optional(),
      terlapor_nakes_id: zx.optId(),
      terlapor_pengguna_id: zx.optId(),
      terlapor_unit_id: zx.optId(),
      uraian: z.string().trim().min(10).max(5000).optional(),
      nilai_potensi: zx.optNum(z.number().min(0).max(999_999_999_999)),
      status: z.enum(F.STATUS_KASUS).optional(),
      kesimpulan: zx.optStr(5000),
      rekomendasi: zx.optStr(5000),
      nilai_pengembalian: zx.optNum(z.number().min(0).max(999_999_999_999)),
    }),
    req.body,
  );
  await transaction((conn) => F.ubahKasus(conn, id, d, req.user.id));
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_fraud_kasus', entitasId: id, data: d });
  return ok(res, await F.detailKasus(id));
});

router.post('/kasus/:kasusId/tindak-lanjut', async (req, res) => {
  const id = paramId(req, 'kasusId');
  const d = parse(z.object({ tanggal: TGL, tindakan: z.enum(F.TINDAKAN), catatan: z.string().trim().min(5, 'Catatan minimal 5 karakter').max(5000) }), req.body);
  await transaction((conn) => F.tambahTindakLanjut(conn, id, d, req.user.id));
  await audit(req, { aksi: 'CREATE', entitas: 'klaim_fraud_tindak_lanjut', entitasId: id, data: d });
  return ok(res, await F.detailKasus(id));
});

router.get('/laporan', async (req, res) => {
  const q = parse(z.object({ tahun: z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()), format: z.enum(['json', 'csv']).optional() }), req.query);
  const r = await F.laporan(q.tahun);
  if (q.format !== 'csv') return ok(res, r);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="laporan-tim-pk-jkn-${q.tahun}.csv"`);
  const head = ['Jenis kecurangan', 'Jumlah', 'Dugaan', 'Investigasi', 'Terbukti', 'Tidak terbukti', 'Ditutup', 'Nilai potensi', 'Nilai pengembalian'];
  const rows = r.per_jenis.map((x) => [x.label, x.n, x.dugaan, x.investigasi, x.terbukti, x.tidak_terbukti, x.ditutup, x.nilai_potensi, x.nilai_pengembalian]);
  return res.send(`﻿${csvLine([`Laporan Tim Pencegahan Kecurangan JKN tahun ${q.tahun} (Permenkes 16/2019)`])}${csvLine(head)}${rows.map((x) => csvLine(x)).join('')}${csvLine(['Total', r.total.n, '', '', r.total.terbukti, '', '', r.total.nilai_potensi, r.total.nilai_pengembalian])}`);
});

export default router;
