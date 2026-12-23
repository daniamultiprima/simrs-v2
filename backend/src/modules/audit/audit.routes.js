/**
 * AUDIT LOG — melihat jejak "siapa melakukan apa & kapan".
 *
 *   GET /audit?entitas=pasien&entitas_id=12&pengguna_id=3&aksi=UPDATE&dari=2026-11-01&sampai=2026-11-03&page=1
 *   GET /audit/entitas   → daftar nama entitas yang pernah tercatat (untuk filter dropdown)
 *
 * Rentang tanggal dibatasi maksimal 92 hari agar query tetap ringan
 * (tabel audit bisa berisi jutaan baris). Default: 7 hari terakhir.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { BadRequest } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';

export const auditRouter = Router();
auditRouter.use(requireAuth, requirePermission('audit.lihat'));

const MAX_DAYS = 92;
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD');

const querySchema = z.object({
  entitas: z.string().trim().max(60).optional(),
  entitas_id: z.string().trim().max(64).optional(),
  pengguna_id: z.coerce.number().int().positive().optional(),
  aksi: z.string().trim().toUpperCase().max(20).optional(),
  dari: dateStr.optional(),
  sampai: dateStr.optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

auditRouter.get('/', validate({ query: querySchema }), async (req, res) => {
  const q = req.validQuery;
  const today = new Date();
  const sampai = q.sampai ?? formatDate(today);
  const dari = q.dari ?? formatDate(new Date(today.getTime() - 6 * 86_400_000));
  const days = (Date.parse(sampai) - Date.parse(dari)) / 86_400_000;
  if (days < 0) throw BadRequest('Tanggal "dari" harus sebelum "sampai"');
  if (days > MAX_DAYS) throw BadRequest(`Rentang tanggal maksimal ${MAX_DAYS} hari`);

  const paging = parsePaging(q, { defaultSort: 'a.id', defaultDir: 'DESC' });
  // Pakai rentang [dari 00:00, sampai+1 00:00) agar index idx_audit_waktu terpakai.
  const where = ['a.created_at >= ?', 'a.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [dari, sampai];
  if (q.entitas) {
    where.push('a.entitas = ?');
    params.push(q.entitas);
  }
  if (q.entitas_id) {
    where.push('a.entitas_id = ?');
    params.push(q.entitas_id);
  }
  if (q.pengguna_id) {
    where.push('a.pengguna_id = ?');
    params.push(q.pengguna_id);
  }
  if (q.aksi) {
    where.push('a.aksi = ?');
    params.push(q.aksi);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const [rows, count] = await Promise.all([
    query(
      `SELECT a.id, a.pengguna_id, a.aksi, a.entitas, a.entitas_id, a.data, a.ip, a.created_at,
              u.nama AS pengguna_nama, u.username AS pengguna_username
         FROM audit_log a LEFT JOIN pengguna u ON u.id = a.pengguna_id
         ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM audit_log a ${whereSql}`, params),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), dari, sampai });
});

auditRouter.get('/entitas', async (_req, res) => {
  const rows = await query('SELECT DISTINCT entitas FROM audit_log ORDER BY entitas LIMIT 200');
  return ok(res, rows.map((r) => r.entitas));
});

/** GET /audit/pengguna/options?q= → { value, label } untuk filter pengguna (cukup izin audit.lihat). */
auditRouter.get('/pengguna/options', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const rows = await query(
    `SELECT id AS value, CONCAT(nama, ' (@', username, ')') AS label FROM pengguna
      WHERE (? = '' OR nama LIKE ? OR username LIKE ?) ORDER BY nama LIMIT 30`,
    [q, likeParam(q), likeParam(q)],
  );
  return ok(res, rows);
});
