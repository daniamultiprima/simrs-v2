/**
 * NOTIFIKASI STAF (lonceng topbar) — /api/v1/notif-staf   (cukup login; hanya notifikasi MILIK SENDIRI)
 *
 *   GET  /notif-staf?limit=20&belum=1&sebelum=<id>   { items, belum_dibaca } terbaru dulu (maks 50)
 *   GET  /notif-staf/jumlah                           { belum_dibaca }
 *   POST /notif-staf/:id/baca                         tandai satu dibaca
 *   POST /notif-staf/baca-semua                       tandai semua dibaca
 *
 * Realtime: room `unit:pengguna-<id>` event `notif:baru` (lihat notif-staf.service.js).
 * Berbeda dengan modules/notifikasi (WA/email ke PASIEN).
 * Pekerja: notif-staf.kredensial (harian), notif-staf.integrasi (15 menit), notif-staf.bersih (harian).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth } from '../../middlewares/auth.js';
import { bersihkanNotifStaf } from './notif-staf.service.js';
import { pasangPemicuNotif, periksaIntegrasiGagal, periksaKredensial } from './hooks.js';

pasangPemicuNotif();

if (process.env.NODE_ENV !== 'test') {
  const JAM = 3_600_000;
  jadwalkanPekerja('notif-staf.kredensial', 24 * JAM, () => periksaKredensial(), { awalMs: 3 * 60_000 });
  jadwalkanPekerja('notif-staf.integrasi', 15 * 60_000, () => periksaIntegrasiGagal(), { awalMs: 2 * 60_000 });
  jadwalkanPekerja('notif-staf.bersih', 24 * JAM, () => bersihkanNotifStaf(), { awalMs: 10 * 60_000 });
}

const router = Router();
router.use(requireAuth);

const KOLOM = 'id, jenis, tingkat, judul, pesan, tautan, dibaca_at, created_at';

const qDaftar = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  belum: z.enum(['0', '1']).optional(),
  sebelum: z.coerce.number().int().positive().optional(),
});

const jumlahBelum = async (pid) => Number((await queryOne('SELECT COUNT(*) AS n FROM notif_staf WHERE pengguna_id = ? AND dibaca_at IS NULL', [pid]))?.n ?? 0);

router.get('/', validate({ query: qDaftar }), async (req, res) => {
  const q = req.validQuery ?? {};
  const where = ['pengguna_id = ?'];
  const params = [req.user.id];
  if (q.belum === '1') where.push('dibaca_at IS NULL');
  if (q.sebelum) {
    where.push('id < ?');
    params.push(q.sebelum);
  }
  const [rows, belum] = await Promise.all([
    query(`SELECT ${KOLOM} FROM notif_staf WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`, [...params, q.limit ?? 20]),
    jumlahBelum(req.user.id),
  ]);
  return ok(res, { items: rows, belum_dibaca: belum });
});

router.get('/jumlah', async (req, res) => ok(res, { belum_dibaca: await jumlahBelum(req.user.id) }));

router.post('/baca-semua', async (req, res) => {
  const r = await query('UPDATE notif_staf SET dibaca_at = NOW() WHERE pengguna_id = ? AND dibaca_at IS NULL', [req.user.id]);
  return ok(res, { ditandai: Number(r.affectedRows ?? 0), belum_dibaca: 0 });
});

router.post('/:id/baca', async (req, res) => {
  // Hanya milik sendiri: id milik pengguna lain diperlakukan sama dengan tidak ada (tanpa bocoran keberadaan).
  await query('UPDATE notif_staf SET dibaca_at = COALESCE(dibaca_at, NOW()) WHERE id = ? AND pengguna_id = ?', [paramId(req), req.user.id]);
  return ok(res, { belum_dibaca: await jumlahBelum(req.user.id) });
});

export default { prefix: '/notif-staf', router };
