/**
 * Endpoint LAPORAN  →  /api/v1/laporan/<nama>?dari=YYYY-MM-DD&sampai=YYYY-MM-DD[&format=csv]
 *
 *   /kunjungan       ?group=tanggal|unit|penjamin|jenis|dokter &jenis=RJ|IGD|RI
 *   /morbiditas      ?jenis= &limit=10        (10/20 besar penyakit, format RL 4)
 *   /kematian
 *   /indikator-ri    ?unit_id=                (BOR, ALOS, TOI, BTO, NDR, GDR)
 *   /pendapatan      ?group=sumber|unit|penjamin|tanggal
 *   /obat            ?unit_id=
 *   /pasien-baru
 *   /waktu-tunggu
 *
 * format=csv → unduh file CSV (UTF-8 + BOM agar Excel membaca huruf dengan benar).
 * Ekspor membutuhkan izin `laporan.ekspor`.
 */
import { Router } from 'express';
import { ok } from '../../core/http.js';
import { BadRequest, NotFound, Forbidden } from '../../core/errors.js';
import { audit } from '../../core/audit.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { REPORTS } from './laporan.service.js';
import { eksporEfektifDari } from '../format-dokumen/format.service.js';
import { namaBerkas, terapkanKolom } from '../format-dokumen/format.inti.js';
import { bolehLaporan, bolehNilaiUang, kategoriLaporan, tanpaNilaiUang } from './laporan.akses.js';

export const laporanRouter = Router();
laporanRouter.use(requireAuth, requirePermission('laporan.lihat'));

/** Escape satu sel CSV: bungkus tanda kutip jika berisi pemisah/kutip/baris baru. */
function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  // Cegah "CSV injection": sel yang diawali = + - @ dieksekusi sebagai rumus oleh Excel.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(report, sep = ',', fx = null) {
  // Format Dokumen & Ekspor: susunan/judul kolom & pemisah mengikuti pengaturan RS.
  const cols = fx ? terapkanKolom(report.columns.map((c) => ({ ...c, header: c.label })), fx).map((c) => ({ ...c, label: c.header })) : report.columns;
  const lines = [cols.map((c) => csvCell(c.label)).join(sep)];
  for (const row of report.rows) lines.push(cols.map((c) => csvCell(row[c.key])).join(sep));
  return `﻿${lines.join('\r\n')}\r\n`;
}

// Hanya laporan yang boleh dibuka peran ini (laporan.<kategori>) — frontend menyembunyikan sisanya.
laporanRouter.get('/', (req, res) => ok(res, Object.keys(REPORTS).filter((n) => bolehLaporan(req.user, n))));
laporanRouter.get('/akses', (req, res) =>
  ok(res, { laporan: Object.keys(REPORTS).filter((n) => bolehLaporan(req.user, n)).map((n) => ({ nama: n, kategori: kategoriLaporan(n) })), nilai_uang: bolehNilaiUang(req.user) }),
);

laporanRouter.get('/:nama', async (req, res) => {
  // Object.hasOwn: cegah nama seperti "constructor"/"__proto__" memanggil fungsi bawaan Object.
  const fn = Object.hasOwn(REPORTS, req.params.nama) ? REPORTS[req.params.nama] : null;
  if (!fn) throw NotFound('Laporan');
  // KEAMANAN: laporan per peran — mis. kasir hanya laporan kasir, bukan pendapatan/klinis.
  if (!bolehLaporan(req.user, req.params.nama)) {
    throw Object.assign(Forbidden(`Laporan ini memerlukan izin "laporan.${kategoriLaporan(req.params.nama)}"`), { code: 'LAPORAN_TIDAK_DIIZINKAN' });
  }
  // unit_id dipakai sebagai Number(...) di query; nilai ganda/non-angka (?unit_id=1&unit_id=2) → NaN → error SQL 500.
  const unitId = req.query.unit_id;
  if (unitId !== undefined && unitId !== '' && !/^[1-9]\d{0,15}$/.test(String(unitId))) throw BadRequest('Unit tidak valid');
  let report = await fn(req.query);
  // Nilai rupiah pada laporan non-keuangan hanya untuk pemilik laporan.keuangan.
  if (!['keuangan', 'kasir'].includes(kategoriLaporan(req.params.nama)) && !bolehNilaiUang(req.user)) report = tanpaNilaiUang(report);

  if (req.query.format === 'csv') {
    if (!hasPermission(req.user.izin, 'laporan.ekspor')) throw Forbidden('Anda tidak memiliki izin ekspor laporan');
    await audit(req, { aksi: 'EXPORT', entitas: 'laporan', entitasId: req.params.nama, data: { periode: report.periode } });
    const fx = await eksporEfektifDari(`laporan-${req.params.nama}`);
    const sep = req.query.pemisah === 'titikkoma' ? ';' : req.query.pemisah === 'koma' ? ',' : fx.pemisah_csv;
    const p = report.periode ?? {};
    const filename = `${namaBerkas(fx.nama_berkas, { berkas: `${req.params.nama}_${p.dari}_${p.sampai}`, modul: `laporan-${req.params.nama}`, judul: report.judul, dari: p.dari, sampai: p.sampai, pengguna: req.user.username })}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(toCsv(report, sep, fx));
  }
  return ok(res, report);
});
