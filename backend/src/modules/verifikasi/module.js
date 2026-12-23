/**
 * VERIFIKASI DOKUMEN — /api/v1/verifikasi
 *
 *   POST /verifikasi                { jenis, ref_id, ringkasan?, kadaluarsa_hari? }   (izin lihat dokumen tsb — akses.js)
 *        → { token, url }   dipanggil halaman cetak untuk membuat QR
 *   POST /verifikasi/:token/cabut   { alasan }   (izin audit.lihat / sistem.kelola)
 *   GET  /verifikasi/:token         PUBLIK (tanpa login, dibatasi 30 req/menit/IP)
 *        → ringkasan non-sensitif + status keaslian
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { ok, created } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { JENIS_DOKUMEN, TOKEN_RE, createToken, lookupToken } from './verifikasi.service.js';
import { assertBolehBuatToken } from './akses.js';

const router = Router();

// Pemindaian publik dibatasi agar tidak bisa dipakai menebak token secara massal.
const publicLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan verifikasi. Coba lagi sebentar.' } },
});

const createSchema = z.object({
  jenis: z.enum(Object.keys(JENIS_DOKUMEN)),
  ref_id: z.coerce.number().int().positive(),
  ringkasan: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  kadaluarsa_hari: z.coerce.number().int().min(1).max(3650).optional(),
});

router.post('/', requireAuth, validate({ body: createSchema }), async (req, res) => {
  const b = req.body;
  // KEAMANAN: hanya yang berhak MELIHAT dokumen itu (izin + unit + pasien rahasia + depo) yang boleh menerbitkan QR-nya.
  await assertBolehBuatToken(req.user, b.jenis, b.ref_id, req);
  const token = await createToken({ jenis: b.jenis, refId: b.ref_id, ringkasan: b.ringkasan, userId: req.user.id, kadaluarsaHari: b.kadaluarsa_hari });
  if (!token) throw NotFound('Dokumen sumber');
  return created(res, { token, url: `/verifikasi/${token}` });
});

router.post('/:token/cabut', requireAuth, requirePermission('audit.lihat', 'sistem.kelola'), async (req, res) => {
  if (!TOKEN_RE.test(req.params.token)) throw NotFound('Token');
  const alasan = String(req.body?.alasan ?? '').trim();
  if (alasan.length < 3) throw BadRequest('Alasan pencabutan wajib diisi');
  const r = await query('UPDATE dokumen_verifikasi SET dicabut_at = NOW(), alasan_cabut = ? WHERE token = ? AND dicabut_at IS NULL', [alasan.slice(0, 255), req.params.token]);
  if (!r.affectedRows) throw NotFound('Token');
  await audit(req, { aksi: 'UPDATE', entitas: 'dokumen_verifikasi', entitasId: req.params.token.slice(0, 6), data: { cabut: alasan } });
  return ok(res, { dicabut: true });
});

router.get('/:token', publicLimiter, async (req, res) => {
  const result = await lookupToken(String(req.params.token));
  const rs = await getSetting('rumah_sakit');
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  return ok(res, { ...result, rumah_sakit: { nama: rs.nama, alamat: rs.alamat, kota: rs.kota, telepon: rs.telepon } });
});

export default { prefix: '/verifikasi', router };
