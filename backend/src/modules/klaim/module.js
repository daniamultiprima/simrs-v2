/**
 * KLAIM JKN — /api/v1/klaim
 *
 *   GET   /                         worklist kunjungan JKN selesai + status klaim (filter status, jenis, dari, sampai, q)
 *   GET   /aging                    umur klaim belum terkirim vs batas kirim (hari kerja)
 *   GET   /metrik?dari&sampai       pending rate, nilai klaim, proksi CMI
 *   GET   /pengaturan · PUT /pengaturan   batas kirim (hari kerja), ambang peringatan
 *   GET   /:kunjunganId             detail: koding, audit pra-kirim, riwayat, ringkasan tagihan
 *   GET   /:kunjunganId/audit       jalankan audit saja
 *   PUT   /:kunjunganId/koding      simpan koding koder { diagnosa:[{kode,tipe}], prosedur:[{kode}] }
 *   POST  /:kunjunganId/siap        tandai siap (audit tanpa error)
 *   POST  /:kunjunganId/grouping    kirim ke E-Klaim + grouper
 *   POST  /:kunjunganId/grouping-manual { kode_grup, tarif_klaim, deskripsi?, severity? } (grouping di aplikasi E-Klaim)
 *   POST  /:kunjunganId/final       finalisasi (diblokir bila audit error)
 *   POST  /:kunjunganId/kirim       { manual?: true }
 *   POST  /:kunjunganId/buka        { alasan }  buka ulang koding
 *   POST  /:kunjunganId/verifikasi  { status: LAYAK|PENDING|DISPUTE|TIDAK_LAYAK, catatan, nominal_disetujui, tanggal }
 *   POST  /bayar                    { tanggal, items:[{ kunjungan_id, nominal }] }
 * Lanjutan (ANALISIS-GAP-2026-NOV): lanjut.routes.js (SITB, special CMG stage 2, data klinis 5.10.6, payor,
 * pengaturan-lanjut), sengketa.routes.js (/sengketa), denda.routes.js (/ba), fraud.routes.js (/fraud).
 */
import { paramKunjungan, paramDariTabel } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { z } from 'zod';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { ValidationError } from '../../core/errors.js';
import { formatIssues } from '../../middlewares/validate.js';
import { zx } from '../../core/crud.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import * as S from './klaim.service.js';
import { auditKlaim } from './klaim.audit.js';
import lanjutRouter from './lanjut.routes.js';
import sengketaRouter from './sengketa.routes.js';
import dendaRouter from './denda.routes.js';
import fraudRouter from './fraud.routes.js';
import { KATEGORI_SENGKETA } from './sengketa.js';

const router = Router();
router.use(requireAuth);
// KEAMANAN: pemeriksaan akses (unit, pasien rahasia, log akses RM) untuk semua route ber-parameter.
router.param('kunjunganId', paramKunjungan());

// ANALISIS-GAP-2026-NOV — dipasang SEBELUM rute /:kunjunganId agar segmen tetap tidak dianggap id:
//   /sengketa (N2-01 pending/dispute), /ba (N2-02 BA kelengkapan & denda), /fraud (N2-07 tim PK),
//   /pengaturan-lanjut & /:kunjunganId/{lanjut,sitb,grouping-stage2,data-eklaim,payor,nomor-klaim,sengketa} (N1-06/07/08).
router.use('/sengketa', sengketaRouter);
router.use('/ba', dendaRouter);
router.use('/fraud', fraudRouter);
router.use('/', lanjutRouter);

const parse = (schema, data) => {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};
const TGL = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD');
const LIHAT = ['klaim.lihat', 'klaim.koding', 'klaim.kelola'];

router.get('/', requirePermission(...LIHAT), async (req, res) => {
  const q = parse(
    z.object({ status: z.enum(S.STATUS_KLAIM).optional(), jenis: z.enum(['RJ', 'IGD', 'RI']).optional(), dari: TGL.optional(), sampai: TGL.optional(), q: z.string().max(100).optional(), page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }),
    req.query,
  );
  const r = await S.list(q);
  // Rekap per status disertakan di meta (untuk papan pipeline).
  return res.json({ success: true, data: r.rows, meta: { ...r.meta, rekap: r.rekap } });
});

router.get('/aging', requirePermission(...LIHAT), async (_req, res) => ok(res, await S.aging()));

router.get('/metrik', requirePermission(...LIHAT), async (req, res) => {
  const now = new Date();
  const q = parse(z.object({ dari: TGL.default(formatDate(new Date(now.getFullYear(), now.getMonth(), 1))), sampai: TGL.default(formatDate(now)) }), req.query);
  return ok(res, { periode: q, ...(await S.metrik(q)) });
});

router.get('/pengaturan', requirePermission(...LIHAT), async (_req, res) => ok(res, await S.getPengaturanKlaim()));
router.put('/pengaturan', requirePermission('klaim.kelola'), async (req, res) => {
  const d = parse(z.object({ batas_kirim_hari_kerja: zx.num(z.number().int().min(1).max(60)), peringatan_hari_kerja: zx.num(z.number().int().min(0).max(30)) }), req.body);
  await S.setPengaturanKlaim(d, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengaturan', entitasId: 'klaim', data: d });
  return ok(res, d);
});

const bayarSchema = z.object({ tanggal: TGL, items: z.array(z.object({ kunjungan_id: z.coerce.number().int().positive(), nominal: zx.num(z.number().positive('Nominal dibayar harus > 0 (klaim tanpa pembayaran → verifikasi TIDAK LAYAK)').max(999_999_999_999)) })).min(1).max(1000) });
router.post('/bayar', requirePermission('klaim.kelola'), async (req, res) => {
  const d = parse(bayarSchema, req.body);
  const r = await S.bayarKolektif(d, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim', entitasId: 'bayar-kolektif', data: { tanggal: d.tanggal, jumlah: d.items.length } });
  return ok(res, r);
});

router.get('/:kunjunganId', requirePermission(...LIHAT), async (req, res) => ok(res, await S.detail(paramId(req, 'kunjunganId'))));
router.get('/:kunjunganId/audit', requirePermission(...LIHAT), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  return ok(res, await auditKlaim(id, await S.ensureKlaim(id)));
});

const kodingSchema = z.object({
  diagnosa: z.array(z.object({ kode: z.string().trim().min(1).max(10), tipe: z.enum(['PRIMER', 'SEKUNDER', 'KOMPLIKASI', 'PENYEBAB_LUAR']) })).min(1, 'Minimal satu diagnosis').max(30),
  prosedur: z.array(z.object({ kode: z.string().trim().min(1).max(10) })).max(30).default([]),
});
router.put('/:kunjunganId/koding', requirePermission('klaim.koding'), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const d = parse(kodingSchema, req.body);
  const r = await S.simpanKoding(id, d, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_koding', entitasId: id, data: d });
  return ok(res, r);
});

const aksi = (fn, perm, label) =>
  router.post(`/:kunjunganId/${label}`, requirePermission(...perm), async (req, res) => {
    const id = paramId(req, 'kunjunganId');
    const r = await fn(id, req);
    await audit(req, { aksi: 'UPDATE', entitas: 'klaim', entitasId: id, data: { aksi: label, ...(req.body ?? {}) } });
    return ok(res, r ?? { ok: true });
  });

aksi((id, req) => S.tandaiSiap(id, req.user.id), ['klaim.koding'], 'siap');
aksi((id, req) => S.grouping(id, req.user), ['klaim.koding', 'klaim.kelola'], 'grouping');
aksi(
  (id, req) =>
    S.groupingManual(id, parse(z.object({ kode_grup: z.string().trim().min(3).max(20), deskripsi: z.string().max(255).optional(), tarif_klaim: zx.num(z.number().min(0)), severity: z.string().max(10).optional() }), req.body), req.user),
  ['klaim.koding', 'klaim.kelola'],
  'grouping-manual',
);
aksi((id, req) => S.finalkan(id, req.user), ['klaim.kelola'], 'final');
aksi((id, req) => S.kirim(id, req.user, { manual: Boolean(req.body?.manual) }), ['klaim.kelola'], 'kirim');
aksi((id, req) => S.bukaUlang(id, parse(z.object({ alasan: z.string().trim().min(3, 'Alasan wajib') }), req.body).alasan, req.user), ['klaim.kelola', 'klaim.koding'], 'buka');
aksi(
  (id, req) =>
    S.verifikasi(
      id,
      parse(
        z
          .object({
            status: z.enum(['LAYAK', 'PENDING', 'DISPUTE', 'TIDAK_LAYAK']),
            catatan: z.string().max(500).optional(),
            nominal_disetujui: zx.optNum(z.number().min(0)) /* kosong → pakai tarif klaim */,
            tanggal: TGL.default(formatDate()),
            // N2-01: kategori alasan pending/dispute (kosong → LAINNYA).
            kategori: z.enum(Object.keys(KATEGORI_SENGKETA)).optional(),
          })
          .refine((d) => !d.kategori || ['PENDING', 'DISPUTE'].includes(d.status), { message: 'Kategori hanya untuk status PENDING / DISPUTE', path: ['kategori'] }),
        req.body,
      ),
      req.user,
    ),
  ['klaim.kelola'],
  'verifikasi',
);

export default { prefix: '/klaim', router };
