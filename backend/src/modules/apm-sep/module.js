/**
 * APM / ANJUNGAN SEP MANDIRI — /api/v1/apm  (N2-29)
 *
 * PUBLIK — hanya perangkat anjungan TERDAFTAR (header X-APM-Token), dibatasi laju per IP & per perangkat,
 * respons berisi data minimal (nama & No. kartu disamarkan; tanpa No. RM / data klinis sampai SEP terbit):
 *   GET  /apm/publik/status                       status perangkat & ketersediaan SEP mandiri
 *   POST /apm/publik/sep/cek       { jenis: RUJUKAN|KONTROL|KARTU, nomor }  → sesi + pilihan dokter + status biometrik
 *   POST /apm/publik/sep/biometrik { sesi }        periksa ulang validasi sidik jari / FRISTA
 *   POST /apm/publik/sep/terbitkan { sesi, unit_id, nakes_id } → daftar RJ + SEP + tiket antrean poli (data cetak)
 *
 * PETUGAS (login):
 *   GET   /apm/perangkat                 (apm.lihat | apm.kelola)
 *   POST  /apm/perangkat                 { kode, nama, lokasi?, fitur_sep? } → token perangkat (sekali tampil)   apm.kelola
 *   PATCH /apm/perangkat/:id             { nama?, lokasi?, fitur_sep?, aktif? }                               apm.kelola
 *   POST  /apm/perangkat/:id/token       ganti token (token lama langsung tidak berlaku)                       apm.kelola
 *   GET   /apm/sesi?dari&sampai&status&page&limit   jejak transaksi anjungan (No. kartu disamarkan)          apm.lihat
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { cekNik, validNik } from '../../core/standar/index.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import * as S from './apm.service.js';

const router = Router();

const pesan429 = { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan dari anjungan ini. Tunggu sebentar.' } };
// Per IP (termasuk token salah) — mencegah penebakan token perangkat.
const batasIp = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, message: pesan429 });
// Per perangkat terdaftar — satu anjungan melayani satu pasien dalam satu waktu.
const batasPerangkat = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `apm:${req.apm?.id ?? 0}`,
  message: pesan429,
});

const publik = Router();
publik.use(batasIp, S.autentikasiPerangkat, batasPerangkat, (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

publik.get('/status', async (req, res) => ok(res, await S.statusPerangkat(req.apm)));

const cekSchema = z
  .object({
    jenis: z.enum(['RUJUKAN', 'KONTROL', 'KARTU'], { error: 'Pilih jenis dokumen' }),
    nomor: z.string({ error: 'Nomor wajib diisi' }).trim().toUpperCase().min(1, 'Nomor wajib diisi').max(30),
  })
  .superRefine((b, ctx) => {
    // KARTU: No. kartu JKN (13 digit) ATAU NIK KTP (16 digit) — peserta JKN boleh dilayani cukup dengan NIK.
    if (b.jenis === 'KARTU' && !/^\d{13}$/.test(b.nomor) && !validNik(b.nomor)) {
      ctx.addIssue({ code: 'custom', path: ['nomor'], message: /^\d{16}$/.test(b.nomor) ? (cekNik(b.nomor) ?? 'NIK tidak valid') : 'Isi No. kartu JKN (13 digit) atau NIK (16 digit)' });
    }
    if (b.jenis !== 'KARTU' && !/^[0-9A-Z]{19}$/.test(b.nomor)) ctx.addIssue({ code: 'custom', path: ['nomor'], message: b.jenis === 'KONTROL' ? 'Nomor surat kontrol 19 karakter' : 'Nomor rujukan 19 karakter' });
  });
publik.post('/sep/cek', validate({ body: cekSchema }), async (req, res) => ok(res, await S.cek(req.apm, req.body, req.ip)));

const sesiSchema = z.object({ sesi: z.string({ error: 'Sesi tidak valid' }).max(80) });
publik.post('/sep/biometrik', validate({ body: sesiSchema }), async (req, res) => ok(res, await S.cekBiometrik(req.apm, req.body.sesi)));
publik.post(
  '/sep/terbitkan',
  validate({ body: sesiSchema.extend({ unit_id: zx.id('Pilih poli'), nakes_id: zx.id('Pilih dokter') }) }),
  async (req, res) => created(res, await S.terbitkan(req.apm, req.body, { ip: req.ip, id: req.id })),
);

router.use('/publik', publik);

// ---- PETUGAS -----------------------------------------------------------------------------------
router.use(requireAuth);
const LIHAT = requirePermission('apm.lihat', 'apm.kelola');
const KELOLA = requirePermission('apm.kelola');

const perangkatSchema = z.object({
  kode: z.string({ error: 'Kode wajib diisi' }).trim().toUpperCase().regex(/^[A-Z0-9._-]{2,30}$/, 'Kode 2–30 karakter: huruf, angka, titik, strip'),
  nama: zx.str(100),
  lokasi: zx.optStr(150),
  fitur_sep: zx.bool().default(true),
});
const perangkatPatch = partialUpdate(perangkatSchema.omit({ kode: true }).extend({ aktif: zx.bool() }));

router.get('/perangkat', LIHAT, async (_req, res) => ok(res, await S.daftarPerangkat()));
router.post('/perangkat', KELOLA, validate({ body: perangkatSchema }), async (req, res) => {
  const r = await S.buatPerangkat(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'apm_perangkat', entitasId: r.id, data: { kode: req.body.kode, nama: req.body.nama } });
  return created(res, r);
});
router.patch('/perangkat/:id', KELOLA, validate({ body: perangkatPatch }), async (req, res) => {
  const r = await S.ubahPerangkat(paramId(req), req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'apm_perangkat', entitasId: paramId(req), data: req.body });
  return ok(res, r);
});
router.post('/perangkat/:id/token', KELOLA, async (req, res) => {
  const r = await S.gantiToken(paramId(req));
  await audit(req, { aksi: 'UPDATE', entitas: 'apm_perangkat', entitasId: r.id, data: { token: 'DIGANTI' } });
  return ok(res, r);
});

const TGL = zx.optDate();
router.get(
  '/sesi',
  LIHAT,
  validate({
    query: z.object({
      dari: TGL,
      sampai: TGL,
      status: z.enum(['DICEK', 'BIOMETRIK_OK', 'SELESAI', 'GAGAL']).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const dari = q.dari ?? formatDate();
    const sampai = q.sampai ?? formatDate();
    const r = await S.daftarSesi({ ...q, dari, sampai });
    return ok(res, { rows: r.rows, ringkas: r.ringkas }, { page: q.page, limit: q.limit, total: r.total, totalPages: Math.max(1, Math.ceil(r.total / q.limit)) });
  },
);

export default { prefix: '/apm', router };
