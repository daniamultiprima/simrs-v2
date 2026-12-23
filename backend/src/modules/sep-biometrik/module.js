/**
 * GERBANG & KEPATUHAN BIOMETRIK SEP — /api/v1/sep-biometrik  (P1-12)
 *
 *   GET /pengaturan · PUT /pengaturan     mode (NONAKTIF|PERINGATAN|BLOKIR), cakupan RI/RJ, poli RJ, umur minimum
 *   GET /cek?kunjungan_id&noka&tgl&jns&poli   pratinjau untuk form SEP (wajib? status VClaim?) — tidak dicatat
 *   GET /laporan?dari&sampai               kepatuhan: ringkas, per hari, per loket (petugas/unit), per alasan
 *   GET /daftar?dari&sampai&keputusan      rincian (No. kartu disamarkan)
 * Gerbangnya sendiri dijalankan di POST /bpjs/sep (modules/bpjs/vclaim.routes.js → biometrik.service.js#gerbang).
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import * as S from './biometrik.service.js';

const router = Router();
router.use(requireAuth);

const TGL = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD');
const LAPORAN = ['bpjs.monitoring', 'bpjs.sep', 'bpjs.lihat'];

router.get('/pengaturan', requirePermission(...LAPORAN, 'bpjs.mapping', 'pendaftaran.ubah'), async (_req, res) => ok(res, { ...(await S.getPengaturan()), _alasan: S.ALASAN }));
router.put(
  '/pengaturan',
  requirePermission('bpjs.mapping'),
  validate({
    body: z.object({
      mode: z.enum(['NONAKTIF', 'PERINGATAN', 'BLOKIR']),
      wajib_ri: zx.bool(),
      wajib_rj: zx.bool(),
      poli_rj: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,10}$/, 'Kode poli BPJS 2–10 huruf/angka')).max(100).transform((a) => [...new Set(a)]),
      umur_min: zx.num(z.number().int().min(0).max(100)),
      kecuali_igd: zx.bool(),
    }),
  }),
  async (req, res) => {
    await S.setPengaturan(req.body, req.user.id);
    await audit(req, { aksi: 'UPDATE', entitas: 'pengaturan', entitasId: 'sep_biometrik', data: req.body });
    return ok(res, req.body);
  },
);

router.get(
  '/cek',
  requirePermission('bpjs.sep', 'pendaftaran.ubah'),
  validate({ query: z.object({ kunjungan_id: zx.optId(), noka: z.string().regex(/^\d{13}$/, 'No. kartu 13 digit'), tgl: TGL, jns: z.enum(['1', '2']), poli: z.string().trim().max(10).optional() }) }),
  async (req, res) => {
    const q = req.validQuery;
    return ok(res, await S.cek({ kunjunganId: q.kunjungan_id ?? null, noKartu: q.noka, tglSep: q.tgl, jnsPelayanan: q.jns, poliTujuan: q.poli ?? '' }, req.user));
  },
);

// Bawaan dihitung SAAT PERMINTAAN (fungsi), bukan saat modul dimuat — server yang berjalan lintas
// hari/bulan sebelumnya tetap memakai tanggal start server sebagai "hari ini".
const periode = () => ({
  dari: TGL.default(() => {
    const d = new Date();
    return formatDate(new Date(d.getFullYear(), d.getMonth(), 1));
  }),
  sampai: TGL.default(() => formatDate(new Date())),
});
router.get('/laporan', requirePermission(...LAPORAN), validate({ query: z.object(periode()).refine((v) => v.dari <= v.sampai, { message: 'Tanggal awal setelah tanggal akhir', path: ['dari'] }) }), async (req, res) =>
  ok(res, await S.laporan(req.validQuery)),
);
router.get(
  '/daftar',
  requirePermission(...LAPORAN),
  validate({ query: z.object({ ...periode(), keputusan: z.enum(['LOLOS', 'PERINGATAN', 'PENGECUALIAN', 'DIBLOKIR', 'TIDAK_WAJIB']).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) }) }),
  async (req, res) => {
    const q = req.validQuery;
    const r = await S.daftar(q);
    return ok(res, r.rows, { page: q.page, limit: q.limit, total: r.total, totalPages: Math.max(1, Math.ceil(r.total / q.limit)) });
  },
);

export default { prefix: '/sep-biometrik', router };
