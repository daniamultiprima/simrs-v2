/**
 * PELAPORAN RL (SIRS) — /api/v1/pelaporan
 *
 *   GET /pelaporan/rl                                katalog laporan RL
 *   GET /pelaporan/rl/:kode?tahun=2026&bulan=11      laporan (bulan kosong = tahunan)
 *   GET /pelaporan/rl/:kode?...&format=csv           unduh CSV (UTF-8 + BOM), izin pelaporan.ekspor
 *   /pelaporan/ppra-sirs/*                           RL 3.19.x PPRA Juknis SIRS Rev.7 + line list AMR (ppra-sirs.routes.js, N1-11)
 */
import { Router } from 'express';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { Forbidden } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { toCsv } from '../laporan/laporan.routes.js';
import { RL, buildRL } from './rl.service.js';
import { ppraSirsRouter } from './ppra-sirs.routes.js';

/** Gabungkan beberapa tabel menjadi satu CSV (judul tabel sebagai baris pemisah). */
export function rlToCsv(report) {
  const parts = [`${report.judul} — ${report.periode.label}`];
  for (const t of report.tables) {
    parts.push('', t.judul, toCsv({ columns: t.columns, rows: t.rows }).replace(/^﻿/, '').trimEnd());
  }
  if (report.catatan?.length) parts.push('', 'Catatan:', ...report.catatan);
  return `﻿${parts.join('\r\n')}\r\n`;
}

const router = Router();
// Laporan PPRA dipasang SEBELUM penjaga pelaporan.lihat — Tim PPRA memakai izinnya sendiri (ppra_sirs.*).
router.use('/ppra-sirs', ppraSirsRouter);
router.use(requireAuth, requirePermission('pelaporan.lihat', 'pelaporan.ekspor'));

router.get('/rl', (_req, res) => ok(res, Object.entries(RL).map(([kode, r]) => ({ kode, judul: r.judul, kelompok: r.kelompok }))));

router.get('/rl/:kode', async (req, res) => {
  const report = await buildRL(req.params.kode, { tahun: req.query.tahun ?? new Date().getFullYear(), bulan: req.query.bulan });
  if (req.query.format === 'csv') {
    if (!hasPermission(req.user.izin, 'pelaporan.ekspor')) throw Forbidden('Anda tidak memiliki izin ekspor laporan RL');
    await audit(req, { aksi: 'EXPORT', entitas: 'pelaporan_rl', entitasId: req.params.kode, data: { periode: report.periode.label } });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.kode.replace('.', '_')}_${report.periode.dari}_${report.periode.sampai}.csv"`);
    return res.send(rlToCsv(report));
  }
  return ok(res, report);
});

export default { prefix: '/pelaporan', router };
