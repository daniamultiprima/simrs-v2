/**
 * GABUNG DATA PASIEN GANDA (MPI) — /api/v1/pasien-gabung
 *
 *   GET  /kandidat?pasien_id=&q=&skor_min=&page=&limit=   pasangan kandidat pasien ganda (skor kemiripan)
 *   GET  /banding?a=&b=                                    bandingkan dua pasien berdampingan + peringatan
 *   GET  /cari?q=                                          pilih pasien manual (No. RM / NIK / nama)
 *   POST /                                                 gabungkan { pasien_tetap_id, pasien_gabung_id, pilihan, alasan, konfirmasi[] }
 *   POST /bukan-ganda                                      tandai pasangan BUKAN orang yang sama { a, b, alasan }
 *   GET  /riwayat?q=&pasien_id=                            log penggabungan
 *   GET  /riwayat/:id                                      detail log (snapshot kedua data)
 *
 * Seluruh endpoint memerlukan izin `pasien.gabung` (Admin RS & Rekam Medis).
 * Event setelah commit: pasien.diubah { pasienId } · pasien.digabung { pasienId, duplikatId, logId }.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { maskPribadi } from '../../core/mask.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import * as pasienService from '../pasien/pasien.service.js';
import * as svc from './gabung.service.js';

const router = Router();
router.use(requireAuth, requirePermission('pasien.gabung'));

const kandidatSchema = z.object({
  pasien_id: zx.optId(),
  q: z.string().trim().max(100).optional(),
  skor_min: z.coerce.number().int().min(30).max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

router.get('/kandidat', validate({ query: kandidatSchema }), async (req, res) => {
  const { rows, meta } = await svc.kandidat(req.validQuery);
  // Daftar disamarkan (UU PDP); data lengkap hanya di layar banding (tercatat di log akses).
  return ok(res, rows.map((r) => ({ ...r, a: maskPribadi(r.a, req.user), b: maskPribadi(r.b, req.user) })), meta);
});

/** Tanggal untuk label pilihan: DD/MM/YYYY (standar tampilan), bukan ISO. Nilai tersamarkan dibiarkan apa adanya. */
const tglId = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v);
};

router.get('/cari', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  if (q.length < 2) return ok(res, []);
  const { rows } = await pasienService.list({ q, limit: 15 }, { tanpaTotal: true });
  return ok(res, maskPribadi(rows, req.user).map((p) => ({ value: p.id, label: `${p.nama} — RM ${p.no_rm}${p.tanggal_lahir ? ` — ${tglId(p.tanggal_lahir)}` : ''}`, ...p })));
});

router.get('/banding', validate({ query: z.object({ a: zx.id('Pasien pertama wajib dipilih'), b: zx.id('Pasien kedua wajib dipilih') }) }), async (req, res) => {
  const { a, b } = req.validQuery;
  // KEAMANAN: pasien rahasia tetap tunduk pada aturan akses + tercatat di log akses RM.
  await assertAksesPasien(req.user, a, { req, sumber: 'Banding pasien ganda' });
  await assertAksesPasien(req.user, b, { req, sumber: 'Banding pasien ganda' });
  return ok(res, await svc.banding(a, b, req.user));
});

const PILIHAN = z.enum(['TETAP', 'GABUNG']);
const gabungSchema = z
  .object({
    pasien_tetap_id: zx.id('Pasien yang dipertahankan wajib dipilih'),
    pasien_gabung_id: zx.id('Pasien duplikat wajib dipilih'),
    pilihan: z
      .object(Object.fromEntries([...Object.keys(svc.GRUP_FIELD).map((k) => [k, PILIHAN.optional()]), ['alergi', z.enum(['TETAP', 'GABUNG', 'KEDUANYA']).optional()]]))
      .optional(),
    alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(10, 'Alasan minimal 10 karakter').max(500),
    konfirmasi: z.array(z.enum(['RAHASIA', 'IHS_BERBEDA', 'NIK_BERBEDA', 'MENINGGAL'])).max(10).optional(),
  })
  .refine((b) => b.pasien_tetap_id !== b.pasien_gabung_id, { path: ['pasien_gabung_id'], message: 'Pilih dua pasien yang berbeda' });

router.post('/', validate({ body: gabungSchema }), async (req, res) => {
  const b = req.body;
  await assertAksesPasien(req.user, b.pasien_tetap_id, { req, aksi: 'TULIS', sumber: 'Gabung pasien ganda' });
  await assertAksesPasien(req.user, b.pasien_gabung_id, { req, aksi: 'TULIS', sumber: 'Gabung pasien ganda' });
  const hasil = await svc.gabung(b, req);
  return created(res, hasil);
});

router.post(
  '/bukan-ganda',
  validate({ body: z.object({ a: zx.id(), b: zx.id(), alasan: zx.optStr(255) }) }),
  async (req, res) => {
    await svc.tandaiBukanGanda(req.body.a, req.body.b, req.body.alasan, req.user.id);
    await audit(req, { aksi: 'UPDATE', entitas: 'pasien_bukan_ganda', entitasId: `${req.body.a}-${req.body.b}`, data: req.body });
    return ok(res, { a: req.body.a, b: req.body.b });
  },
);

router.get(
  '/riwayat',
  validate({ query: z.object({ q: z.string().trim().max(60).optional(), pasien_id: zx.optId(), page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional() }) }),
  async (req, res) => {
    const { rows, meta } = await svc.riwayat(req.validQuery);
    return ok(res, rows, meta);
  },
);

router.get('/riwayat/:id', async (req, res) => ok(res, await svc.riwayatDetail(paramId(req))));

export default { prefix: '/pasien-gabung', router };
