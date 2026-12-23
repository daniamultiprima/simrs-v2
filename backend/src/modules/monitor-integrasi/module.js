/**
 * MONITOR INTEGRASI — /api/v1/monitor-integrasi  (BACA SAJA)
 * Izin: satusehat.lihat (layanan SATUSEHAT) · bpjs.lihat (VClaim, Antrean, Aplicares, Apotek, E-Klaim)
 *       · sistem.integrasi (semua). Layanan yang tidak diizinkan tidak pernah ikut dalam hasil.
 *
 *   GET /monitor-integrasi/layanan                                daftar layanan yang boleh dilihat
 *   GET /monitor-integrasi/log?kode=&status=sukses|gagal&dari=&sampai=&q=&page=&limit=
 *                                                                 log gabungan (tanpa isi request/response)
 *   GET /monitor-integrasi/log/:id                                detail + request/response (sudah disamarkan saat dicatat)
 *   GET /monitor-integrasi/analitik?kode=&dari=&sampai=           volume per hari per layanan, tingkat sukses,
 *                                                                 latensi rata-rata, galat teratas, antrean
 *                                                                 SATUSEHAT per fase, pengiriman TaskID BPJS
 * Rentang bawaan 7 hari terakhir, maks. 92 hari. Sumber: integrasi_log (core/integrasi.js logIntegrasi),
 * satusehat_antrian, kunjungan_waktu (TaskID Antrean BPJS).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, pageMeta, paramId, parsePaging, likeParam } from '../../core/http.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { zx } from '../../core/crud.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { LAYANAN, SUKSES_SQL } from './monitor.sql.js';

const router = Router();
router.use(requireAuth, requirePermission('satusehat.lihat', 'bpjs.lihat', 'sistem.integrasi'));

const MAKS_HARI = 92;

/** Kode layanan yang boleh dilihat pengguna ini. */
function layananBoleh(user) {
  const semua = hasPermission(user.izin, 'sistem.integrasi');
  return LAYANAN.filter((l) => semua || hasPermission(user.izin, l.izin));
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Rentang tanggal tervalidasi {dari, sampai} (inklusif). */
function rentang(q) {
  const hariIni = new Date();
  const sampai = q.sampai ?? ymd(hariIni);
  const dari = q.dari ?? ymd(new Date(hariIni.getFullYear(), hariIni.getMonth(), hariIni.getDate() - 6));
  if (dari > sampai) throw BadRequest('Tanggal "dari" setelah "sampai"');
  const selisih = (Date.parse(`${sampai}T00:00:00Z`) - Date.parse(`${dari}T00:00:00Z`)) / 86_400_000;
  if (selisih > MAKS_HARI) throw BadRequest(`Rentang maksimal ${MAKS_HARI} hari`);
  return { dari, sampai };
}

/** WHERE dasar: layanan diizinkan (+ filter kode) & rentang tanggal. */
function filterDasar(req, q) {
  const boleh = layananBoleh(req.user).map((l) => l.kode);
  if (q.kode && !boleh.includes(q.kode)) throw BadRequest('Layanan tidak dikenal / tidak diizinkan');
  const kode = q.kode ? [q.kode] : boleh;
  const { dari, sampai } = rentang(q);
  return {
    where: [`l.kode IN (${kode.map(() => '?').join(',')})`, 'l.created_at >= ?', 'l.created_at < DATE_ADD(?, INTERVAL 1 DAY)'],
    params: [...kode, dari, sampai],
    dari,
    sampai,
    kode,
  };
}

const qDasar = z.object({
  kode: z.string().regex(/^[A-Z_]{2,40}$/).optional().or(z.literal('').transform(() => undefined)),
  dari: zx.date().optional().or(z.literal('').transform(() => undefined)),
  sampai: zx.date().optional().or(z.literal('').transform(() => undefined)),
});
const qLog = qDasar.extend({
  status: z.enum(['sukses', 'gagal', '']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

router.get('/layanan', (req, res) => ok(res, layananBoleh(req.user).map(({ kode, nama }) => ({ kode, nama }))));

router.get('/log', validate({ query: qLog }), async (req, res) => {
  const q = req.validQuery;
  const paging = parsePaging(q);
  const f = filterDasar(req, q);
  const where = [...f.where];
  const params = [...f.params];
  if (q.status === 'sukses') where.push(SUKSES_SQL);
  else if (q.status === 'gagal') where.push(`NOT ${SUKSES_SQL}`);
  if (q.q) {
    if (q.q.length < 3) throw BadRequest('Kata kunci minimal 3 karakter');
    // No. SEP / No. registrasi / kode booking muncul di endpoint (path) atau isi request yang sudah disamarkan.
    where.push('(l.endpoint LIKE ? OR l.pesan LIKE ? OR l.request LIKE ?)');
    const p = likeParam(q.q);
    params.push(p, p, p);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    query(
      `SELECT l.id, l.kode, l.arah, l.method, l.endpoint, l.klien, l.status_http, l.kode_respon, l.pesan, l.durasi_ms, l.created_at,
              u.nama AS pengguna_nama, ${SUKSES_SQL} AS sukses
         FROM integrasi_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id
        ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM integrasi_log l ${w}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, sukses: Boolean(Number(r.sukses)) })), pageMeta(paging, Number(total?.n ?? 0)));
});

router.get('/log/:id', async (req, res) => {
  const boleh = layananBoleh(req.user).map((l) => l.kode);
  const row = await queryOne(
    `SELECT l.*, u.nama AS pengguna_nama, ${SUKSES_SQL} AS sukses FROM integrasi_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id WHERE l.id = ?`,
    [paramId(req)],
  );
  if (!row || !boleh.includes(row.kode)) throw NotFound('Log integrasi');
  return ok(res, { ...row, sukses: Boolean(Number(row.sukses)) });
});

router.get('/analitik', validate({ query: qDasar }), async (req, res) => {
  const q = req.validQuery;
  const f = filterDasar(req, q);
  const w = `WHERE ${f.where.join(' AND ')}`;
  const izin = req.user.izin;
  const semua = hasPermission(izin, 'sistem.integrasi');
  const lihatSs = (semua || hasPermission(izin, 'satusehat.lihat')) && f.kode.includes('SATUSEHAT');
  const lihatBpjs = (semua || hasPermission(izin, 'bpjs.lihat')) && f.kode.includes('BPJS_ANTREAN');

  const [perHari, perLayanan, topGalat, ssFase, ssTertunda, taskId] = await Promise.all([
    query(
      `SELECT DATE_FORMAT(l.created_at, '%Y-%m-%d') AS tanggal, l.kode, COUNT(*) AS total, SUM(NOT ${SUKSES_SQL}) AS gagal,
              ROUND(AVG(l.durasi_ms)) AS rata_ms
         FROM integrasi_log l ${w} GROUP BY tanggal, l.kode ORDER BY tanggal`,
      f.params,
    ),
    query(
      `SELECT l.kode, COUNT(*) AS total, SUM(NOT ${SUKSES_SQL}) AS gagal, ROUND(AVG(l.durasi_ms)) AS rata_ms, MAX(l.durasi_ms) AS maks_ms,
              SUM(l.durasi_ms >= 5000) AS lambat, MAX(l.created_at) AS terakhir
         FROM integrasi_log l ${w} GROUP BY l.kode`,
      f.params,
    ),
    query(
      `SELECT l.kode, COALESCE(l.kode_respon, IF(l.status_http IS NULL, '-', CAST(l.status_http AS CHAR))) AS kode_galat,
              LEFT(COALESCE(NULLIF(l.pesan, ''), '(tanpa pesan)'), 160) AS pesan, COUNT(*) AS jumlah, MAX(l.created_at) AS terakhir
         FROM integrasi_log l ${w} AND NOT ${SUKSES_SQL}
        GROUP BY l.kode, kode_galat, LEFT(COALESCE(NULLIF(l.pesan, ''), '(tanpa pesan)'), 160)
        ORDER BY jumlah DESC LIMIT 10`,
      f.params,
    ),
    lihatSs
      ? query(
          `SELECT resource AS fase, status, COUNT(*) AS jumlah FROM satusehat_antrian
            WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY resource, status ORDER BY resource`,
          [f.dari, f.sampai],
        )
      : [],
    lihatSs ? query("SELECT status, COUNT(*) AS jumlah FROM satusehat_antrian WHERE status IN ('PENDING','PROSES','GAGAL') GROUP BY status") : [],
    lihatBpjs
      ? query(
          `SELECT task_id, COUNT(*) AS total, SUM(terkirim_bpjs = 1) AS terkirim,
                  SUM(terkirim_bpjs = 0 AND respon_bpjs IS NOT NULL AND respon_bpjs <> '') AS gagal
             FROM kunjungan_waktu WHERE waktu >= ? AND waktu < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY task_id ORDER BY task_id`,
          [f.dari, f.sampai],
        )
      : [],
  ]);

  const n = (v) => Number(v ?? 0);
  const layanan = perLayanan.map((r) => ({ kode: r.kode, total: n(r.total), gagal: n(r.gagal), rata_ms: r.rata_ms == null ? null : n(r.rata_ms), maks_ms: r.maks_ms == null ? null : n(r.maks_ms), lambat: n(r.lambat), terakhir: r.terakhir }));
  const total = layanan.reduce((a, r) => a + r.total, 0);
  const gagal = layanan.reduce((a, r) => a + r.gagal, 0);
  const totalMs = perLayanan.reduce((a, r) => a + n(r.rata_ms) * n(r.total), 0);
  return ok(res, {
    dari: f.dari,
    sampai: f.sampai,
    ringkasan: { total, gagal, sukses: total - gagal, rasio_sukses: total ? (total - gagal) / total : null, rata_ms: total ? Math.round(totalMs / total) : null },
    per_hari: perHari.map((r) => ({ tanggal: r.tanggal, kode: r.kode, total: n(r.total), gagal: n(r.gagal), rata_ms: r.rata_ms == null ? null : n(r.rata_ms) })),
    per_layanan: layanan,
    galat_teratas: topGalat.map((r) => ({ ...r, jumlah: n(r.jumlah) })),
    satusehat: lihatSs ? { per_fase: ssFase.map((r) => ({ ...r, jumlah: n(r.jumlah) })), tertunda: ssTertunda.map((r) => ({ ...r, jumlah: n(r.jumlah) })) } : null,
    taskid: lihatBpjs ? taskId.map((r) => ({ task_id: n(r.task_id), total: n(r.total), terkirim: n(r.terkirim), gagal: n(r.gagal) })) : null,
  });
});

export default { prefix: '/monitor-integrasi', router };
