/**
 * BERITA ACARA KELENGKAPAN BERKAS & DENDA KETERLAMBATAN BAYAR — /api/v1/klaim/ba (N2-02).
 *
 *   GET    /                         daftar BA + jatuh tempo + estimasi denda (dari, sampai, q; format=csv → laporan)
 *   GET    /kandidat                 klaim terkirim yang belum masuk BA (jenis_rawat, dari, sampai, q)
 *   POST   /                         { no_ba, tgl_ba, jenis_rawat, periode?, keterangan?, kunjungan_ids?, no_sep? }
 *   GET    /:baId                    rincian per klaim (hari terlambat, denda)
 *   PATCH  /:baId                    { no_ba?, tgl_ba?, jenis_rawat?, periode?, keterangan?, denda_diterima?, tgl_denda_diterima? }
 *   DELETE /:baId                    hanya bila kosong
 *   POST   /:baId/klaim              { kunjungan_ids?, no_sep? }
 *   DELETE /:baId/klaim/:kunjunganId
 * Izin: lihat = klaim.lihat/kelola; ubah = klaim.kelola. Data per klaim tanpa rincian klinis.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, ValidationError } from '../../core/errors.js';
import { csvLine } from '../../core/spreadsheet.js';
import { zx } from '../../core/crud.js';
import { transaction } from '../../db/pool.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import * as D from './denda.js';

const router = Router();
const parse = (schema, data) => {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};
const TGL = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format YYYY-MM-DD');
const LIHAT = ['klaim.lihat', 'klaim.kelola'];
const NO_SEP = z.array(z.string().trim().min(5).max(30)).max(1000);
const IDS = z.array(z.coerce.number().int().positive()).max(1000);

const baSchema = z.object({
  no_ba: z.string().trim().min(3, 'Nomor BA minimal 3 karakter').max(60),
  tgl_ba: TGL,
  jenis_rawat: z.enum(['RJ', 'RI', 'SEMUA']).default('SEMUA'),
  periode: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Format YYYY-MM').nullable().optional()),
  keterangan: zx.optStr(500),
});

router.get('/', requirePermission(...LIHAT), async (req, res) => {
  const q = parse(z.object({ dari: TGL.optional(), sampai: TGL.optional(), q: z.string().max(100).optional(), format: z.enum(['json', 'csv']).optional() }), req.query);
  const r = await D.daftarBa(q);
  if (q.format !== 'csv') return ok(res, r);
  // Laporan denda (CSV) — satu baris per BA.
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="laporan-denda-keterlambatan-bpjs.csv"');
  const head = ['No. BA', 'Tanggal BA', 'Jenis rawat', 'Periode', 'Jatuh tempo', 'Jumlah klaim', 'Dasar nominal', 'Klaim terlambat', 'Belum dibayar', 'Estimasi denda', 'Denda diterima', 'Selisih'];
  const rows = r.rows.map((b) => [b.no_ba, String(b.tgl_ba).slice(0, 10), b.jenis_rawat, b.periode ?? '', b.jatuh_tempo, b.jumlah_klaim, b.nilai_dasar, b.klaim_terlambat, b.belum_dibayar, b.estimasi_denda, b.denda_diterima, b.selisih_denda]);
  const cat = `Aturan: jatuh tempo ${r.pengaturan.jatuh_tempo_hari} hari ${r.pengaturan.jenis_hari.toLowerCase()}, ${r.pengaturan.persen_per_bulan}%/bulan, metode ${r.pengaturan.metode} (Perpres 82/2018 — dapat dikonfigurasi)`;
  return res.send(`﻿${csvLine(head)}${rows.map((x) => csvLine(x)).join('')}${csvLine([cat])}`);
});

router.get('/kandidat', requirePermission(...LIHAT), async (req, res) => {
  const q = parse(z.object({ jenis_rawat: z.enum(['RJ', 'RI', 'SEMUA']).optional(), dari: TGL.optional(), sampai: TGL.optional(), q: z.string().max(100).optional() }), req.query);
  return ok(res, await D.kandidat(q));
});

router.post('/', requirePermission('klaim.kelola'), async (req, res) => {
  const d = parse(baSchema.extend({ kunjungan_ids: IDS.default([]), no_sep: NO_SEP.default([]) }), req.body);
  const id = await transaction(async (conn) => {
    const baru = await D.buatBa(conn, d, req.user.id);
    if (d.kunjungan_ids.length || d.no_sep.length) await D.tautKlaim(conn, baru, d, req.user.id);
    return baru;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'klaim_ba', entitasId: id, data: d });
  return ok(res, await D.detailBa(id));
});

router.get('/:baId', requirePermission(...LIHAT), async (req, res) => ok(res, await D.detailBa(paramId(req, 'baId'))));

router.patch('/:baId', requirePermission('klaim.kelola'), async (req, res) => {
  const id = paramId(req, 'baId');
  const d = parse(
    z.object({
      no_ba: z.string().trim().min(3).max(60).optional(),
      tgl_ba: TGL.optional(),
      jenis_rawat: z.enum(['RJ', 'RI', 'SEMUA']).optional(),
      periode: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Format YYYY-MM').nullable().optional()),
      keterangan: zx.optStr(500),
      denda_diterima: zx.optNum(z.number().min(0).max(999_999_999_999)),
      tgl_denda_diterima: z.preprocess((v) => (v === '' ? null : v), TGL.nullable().optional()),
    }),
    req.body,
  );
  if (d.jenis_rawat) {
    // Mengubah jenis rawat tidak boleh membuat klaim yang sudah tertaut menjadi tidak sesuai.
    const cek = await D.detailBa(id);
    if (d.jenis_rawat === 'RI' && cek.items.some((r) => r.jenis !== 'RI')) throw BadRequest('BA memuat klaim rawat jalan — jenis rawat tidak bisa diubah ke RI');
    if (d.jenis_rawat === 'RJ' && cek.items.some((r) => r.jenis === 'RI')) throw BadRequest('BA memuat klaim rawat inap — jenis rawat tidak bisa diubah ke RJ');
  }
  await transaction((conn) => D.ubahBa(conn, id, d));
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_ba', entitasId: id, data: d });
  return ok(res, await D.detailBa(id));
});

router.delete('/:baId', requirePermission('klaim.kelola'), async (req, res) => {
  const id = paramId(req, 'baId');
  await transaction((conn) => D.hapusBa(conn, id));
  await audit(req, { aksi: 'DELETE', entitas: 'klaim_ba', entitasId: id });
  return ok(res, { ok: true });
});

router.post('/:baId/klaim', requirePermission('klaim.kelola'), async (req, res) => {
  const id = paramId(req, 'baId');
  const d = parse(z.object({ kunjungan_ids: IDS.default([]), no_sep: NO_SEP.default([]) }), req.body);
  const r = await transaction((conn) => D.tautKlaim(conn, id, d, req.user.id));
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_ba', entitasId: id, data: { aksi: 'tautkan', ...d } });
  return ok(res, { ...r, ba: await D.detailBa(id) });
});

router.delete('/:baId/klaim/:kunjunganId', requirePermission('klaim.kelola'), async (req, res) => {
  const id = paramId(req, 'baId');
  const kid = paramId(req, 'kunjunganId');
  await transaction((conn) => D.lepasKlaim(conn, id, kid, req.user.id));
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_ba', entitasId: id, data: { aksi: 'lepas', kunjungan_id: kid } });
  return ok(res, await D.detailBa(id));
});

export default router;
