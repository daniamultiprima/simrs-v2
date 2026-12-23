/**
 * LAPORAN PPRA FORMAT SIRS "RL 3.19.x" (Juknis SIRS Online Rev.7) — /api/v1/pelaporan/ppra-sirs   (N1-11)
 *
 *   GET /pelaporan/ppra-sirs                                       katalog (kode PPRA-3.19.2 … PPRA-3.19.8)
 *   GET /pelaporan/ppra-sirs/line-list?dari=&sampai=&format=NCC|WHONET&dedup=1
 *        CSV line list isolat/spesimen TANPA identitas (kode pseudonim) untuk NCC surveilans AMR / WHONET
 *        (izin ppra_sirs.ekspor; tercatat di jejak audit)
 *   GET /pelaporan/ppra-sirs/:kode?tahun=&triwulan=|bulan=&format=csv
 *
 * PENTING: "RL 3.19" pada menu Pelaporan RL (Juknis SIRS 6.3) adalah CARA BAYAR dan tidak diubah.
 * Kode di sini diawali "PPRA-" dan berjudul "RL 3.19.x PPRA — Juknis SIRS Rev.7". Lihat asumsi format di
 * modules/farmasi-klinis/ppra-sirs.service.js.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Forbidden } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { toCsv } from '../laporan/laporan.routes.js';
import { LAPORAN_PPRA, buildLaporanPpra, lineList } from '../farmasi-klinis/ppra-sirs.service.js';
import { periodePpra } from '../farmasi-klinis/ppra-sirs.rules.js';

export const ppraSirsRouter = Router();
ppraSirsRouter.use(requireAuth);
const LIHAT = requirePermission('ppra_sirs.lihat', 'ppra_sirs.ekspor', 'pelaporan.lihat', 'ppra.lihat', 'ppra.kelola');

ppraSirsRouter.get('/', LIHAT, (_req, res) =>
  ok(res, {
    sumber: 'Juknis SIRS Online Rev.7 (PPRA) — penomoran berbeda dengan RL 3.19 Cara Bayar (Juknis 6.3)',
    laporan: Object.entries(LAPORAN_PPRA).map(([kode, l]) => ({ kode, judul: l.judul, periode: l.periode })),
    catatan_3191: 'RL 3.19.1 (kegiatan PPRA: SK, program kerja, tautan folder dokumen) diisi langsung di SIRS — bukan data pelayanan.',
  }),
);

const lineListSchema = z
  .object({
    dari: zx.date(),
    sampai: zx.date(),
    format: z.enum(['NCC', 'WHONET']).default('NCC'),
    dedup: z.enum(['0', '1', 'true', 'false']).default('1').transform((v) => v === '1' || v === 'true'),
  })
  .refine((q) => q.dari <= q.sampai, { path: ['sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
  .refine((q) => (new Date(q.sampai) - new Date(q.dari)) / 86_400_000 <= 366, { path: ['dari'], message: 'Rentang maksimal 366 hari (periode surveilans 1 Jan–31 Des)' });

ppraSirsRouter.get('/line-list', requirePermission('ppra_sirs.ekspor'), validate({ query: lineListSchema }), async (req, res) => {
  const q = req.validQuery;
  const ll = await lineList(q);
  await audit(req, { aksi: 'EXPORT', entitas: 'ppra_line_list', entitasId: q.format, data: { dari: q.dari, sampai: q.sampai, dedup: q.dedup, baris: ll.rows.length } });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="amr-${q.format.toLowerCase()}-${q.dari}_${q.sampai}.csv"`);
  res.setHeader('X-Jumlah-Baris', String(ll.rows.length));
  return res.send(toCsv({ columns: ll.columns, rows: ll.rows }));
});

const laporanSchema = z
  .object({
    tahun: z.coerce.number({ error: 'Tahun wajib' }).int().min(2000, 'Tahun tidak valid').max(2100, 'Tahun tidak valid'),
    triwulan: z.coerce.number().int().min(1, 'Triwulan 1–4').max(4, 'Triwulan 1–4').optional(),
    bulan: z.coerce.number().int().min(1, 'Bulan 1–12').max(12, 'Bulan 1–12').optional(),
    format: z.enum(['json', 'csv']).default('json'),
  })
  .refine((q) => !(q.triwulan && q.bulan), { path: ['bulan'], message: 'Pilih triwulan ATAU bulan' });

ppraSirsRouter.get('/:kode', LIHAT, validate({ query: laporanSchema }), async (req, res) => {
  const kode = String(req.params.kode);
  if (!Object.hasOwn(LAPORAN_PPRA, kode)) throw BadRequest('Kode laporan PPRA tidak dikenal');
  const q = req.validQuery;
  const lap = await buildLaporanPpra(kode, periodePpra(q));
  if (q.format === 'csv') {
    if (!['ppra_sirs.ekspor', 'pelaporan.ekspor'].some((k) => hasPermission(req.user.izin, k))) throw Forbidden('Anda tidak memiliki izin ekspor laporan PPRA');
    await audit(req, { aksi: 'EXPORT', entitas: 'pelaporan_ppra', entitasId: kode, data: { periode: lap.periode.label } });
    const parts = [`${lap.judul} (${lap.sumber}) — ${lap.periode.label}`];
    for (const t of lap.tables) parts.push('', t.judul, toCsv({ columns: t.columns, rows: t.rows }).replace(/^﻿/, '').trimEnd());
    parts.push('', 'Catatan:', ...lap.catatan);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${kode.replaceAll('.', '_')}_${lap.periode.dari}_${lap.periode.sampai}.csv"`);
    return res.send(`﻿${parts.join('\r\n')}\r\n`);
  }
  return ok(res, lap);
});
