/**
 * KESEHATAN SISTEM / OBSERVABILITAS (N2-33) — /api/v1/observabilitas  (izin sistem.kelola)
 *
 *   GET  /observabilitas/ringkasan          kesiapan DB & realtime, antrean integrasi, pekerja latar
 *                                           (lintas instans), latensi/galat HTTP per rute (instans ini),
 *                                           pool DB, proses, alert aktif, ambang
 *   GET  /observabilitas/alert?status=&page=&limit=   riwayat alert
 *   POST /observabilitas/alert/evaluasi     evaluasi alert sekarang (tanpa menunggu 5 menit)
 *   Ambang alert: PUT /pengaturan/observabilitas (grup pengaturan, izin sistem.kelola)
 *
 * Metrik mesin (Prometheus): GET /metrics di luar /api/v1 — lihat core/observabilitas.js.
 * Pekerja `observabilitas-alert` (5 menit, ber-kunci lintas instans) mengevaluasi alert.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, statistikPool } from '../../db/pool.js';
import { ok, pageMeta, parsePaging } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { ID_INSTANS, jadwalkanPekerja, jalankanPekerja, statusPekerjaDb, statusPekerjaLokal } from '../../core/pekerja.js';
import { ringkasanAntrean, statusKesiapan } from '../../core/observabilitas.js';
import { ringkasanHttp } from '../../core/metrik.js';
import { ambangObservabilitas, batasTerlambatDetik, evaluasiAlert } from './alert.js';

const INTERVAL_ALERT_MS = 5 * 60_000;
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('observabilitas-alert', INTERVAL_ALERT_MS, () => evaluasiAlert(), { awalMs: 60_000 });

const router = Router();
router.use(requireAuth, requirePermission('sistem.kelola'));

router.get('/ringkasan', async (_req, res) => {
  const ambang = await ambangObservabilitas();
  const [kesiapan, antrean, pekerjaDb, alert] = await Promise.all([
    statusKesiapan(),
    ringkasanAntrean({ segar: true }),
    statusPekerjaDb().catch(() => []),
    query("SELECT id, kode, tingkat, judul, pesan, nilai, mulai_at, terakhir_dicek FROM observabilitas_alert WHERE status = 'AKTIF' ORDER BY tingkat = 'KRITIS' DESC, mulai_at").catch(() => []),
  ]);
  const lokal = new Map(statusPekerjaLokal().map((p) => [p.nama, p]));
  const pekerja = pekerjaDb.map((p) => {
    const interval = p.interval_detik ? Number(p.interval_detik) : lokal.get(p.nama)?.intervalMs ? Math.round(lokal.get(p.nama).intervalMs / 1000) : null;
    const sejak = p.detik_sejak_selesai == null ? null : Number(p.detik_sejak_selesai);
    let status = 'SEHAT';
    if (Number(p.gagal_beruntun) > 0) status = 'GAGAL';
    else if (interval && sejak != null && sejak > batasTerlambatDetik(interval, ambang.pekerja_kelipatan_interval)) status = 'TERLAMBAT';
    return { ...p, interval_detik: interval, status, terdaftar_di_instans_ini: lokal.has(p.nama) };
  });
  // Pekerja terdaftar di instans ini yang belum pernah menulis status (mis. baru start).
  for (const [nama, l] of lokal) {
    if (!pekerja.some((p) => p.nama === nama)) {
      pekerja.push({ nama, interval_detik: l.intervalMs ? Math.round(l.intervalMs / 1000) : null, status: 'BELUM', terdaftar_di_instans_ini: true, gagal_beruntun: 0 });
    }
  }
  pekerja.sort((a, b) => a.nama.localeCompare(b.nama));
  const m = process.memoryUsage();
  return ok(res, {
    instans: ID_INSTANS,
    kesiapan,
    antrean,
    pekerja,
    http: ringkasanHttp(15),
    pool: statistikPool(),
    proses: { uptime_detik: Math.round(process.uptime()), rss_mb: Math.round(m.rss / 1048576), heap_mb: Math.round(m.heapUsed / 1048576), node: process.version },
    alert,
    ambang,
    metrik_aktif: Boolean(String(process.env.METRICS_TOKEN ?? '').trim() || String(process.env.METRICS_IZIN_IP ?? '').trim()),
  });
});

const qAlert = z.object({
  status: z.enum(['AKTIF', 'PULIH']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
router.get('/alert', validate({ query: qAlert }), async (req, res) => {
  const paging = parsePaging(req.validQuery ?? req.query);
  const where = [];
  const params = [];
  if (req.validQuery?.status) {
    where.push('status = ?');
    params.push(req.validQuery.status);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM observabilitas_alert ${w}`, params);
  const rows = await query(
    `SELECT id, kode, tingkat, status, judul, pesan, nilai, mulai_at, terakhir_dicek, dikirim_at, pulih_at FROM observabilitas_alert ${w} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, paging.limit, paging.offset],
  );
  return ok(res, rows, pageMeta(paging, Number(n)));
});

router.post('/alert/evaluasi', async (req, res) => {
  const r = await jalankanPekerja('observabilitas-alert', () => evaluasiAlert(), { intervalMs: INTERVAL_ALERT_MS });
  if (!r.jalan) return ok(res, { dilewati: true, alasan: r.alasan === 'INSTANS_LAIN' ? 'Evaluasi sedang berjalan di instans lain' : 'Evaluasi sedang berjalan' });
  if (!r.ok) return ok(res, { dilewati: false, galat: r.galat });
  await audit(req, { aksi: 'SYNC', entitas: 'observabilitas_alert', entitasId: 'evaluasi', data: r.hasil });
  const aktif = await queryOne("SELECT COUNT(*) AS n FROM observabilitas_alert WHERE status = 'AKTIF'");
  return ok(res, { dilewati: false, ...r.hasil, total_aktif: Number(aktif?.n ?? 0) });
});

export default { prefix: '/observabilitas', router };
