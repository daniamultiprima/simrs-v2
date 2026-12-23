/**
 * DASHBOARD DIREKSI (BI)  →  /api/v1/bi   (dipasang otomatis) — backlog P2-11.
 *
 *   GET  /bi/ringkasan?dari&sampai          KPI: kunjungan, BOR/ALOS/TOI/BTO/NDR/GDR, pendapatan*, klaim & proksi CMI*
 *   GET  /bi/tren?dari&sampai               deret harian kunjungan, BOR, pendapatan* · penerimaan*
 *   GET  /bi/rincian?jenis&dimensi&dari&sampai   drill-down per UNIT / PENJAMIN / DPJP / GRUP
 *                                           jenis: kunjungan | rawat_inap | pendapatan* | penerimaan* | klaim*
 *   GET  /bi/piutang-umur                   umur piutang (0–30, 31–60, 61–90, > 90 hari) per penjamin*
 *   GET  /bi/kepatuhan?dari&sampai          indikator kepatuhan regulasi (TTE resume, berkas klaim, SATUSEHAT, SIP, INM)
 *   GET  /bi/status                         riwayat perhitungan data mart
 *   POST /bi/hitung-ulang {dari, sampai}    hitung ulang data mart (bi.kelola, maks 400 hari)
 *
 * Izin: bi.lihat. (*) Angka rupiah hanya untuk pemegang laporan.keuangan (laporan/laporan.akses.js):
 * tanpa izin itu field rupiah tidak dikirim & drill-down rupiah ditolak 403.
 *
 * Data mart (bi_agregat_harian) dihitung otomatis: saat server start (tabel kosong → 13 bulan terakhir,
 * selain itu 35 hari), tiap 15 menit (kemarin & hari ini), dan tiap 6 jam (35 hari terakhir —
 * menangkap koreksi data mundur seperti pulang/koding klaim yang terlambat). Tidak berjalan di NODE_ENV=test.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Forbidden } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { jadwalkanPekerja, jalankanPekerja } from '../../core/pekerja.js';
import { validTanggal } from '../../core/standar/index.js';
import { bolehNilaiUang } from '../laporan/laporan.akses.js';
import { hitungUlang, kepatuhan, MAKS_HARI_HITUNG, MAKS_HARI_PERIODE, rincian, RINCIAN, ringkasan, selisihHari, tambahHari, tren, umurPiutang } from './bi.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('bi.lihat');
const KELOLA = requirePermission('bi.kelola');

/** Periode dari query (bawaan: awal bulan ini s.d. hari ini), maks 366 hari. */
function periode(q) {
  const hariIni = formatDate();
  const tgl = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && validTanggal(v) ? v : null);
  const dari = q.dari === undefined ? `${hariIni.slice(0, 8)}01` : tgl(q.dari);
  const sampai = q.sampai === undefined ? hariIni : tgl(q.sampai);
  if (!dari || !sampai) throw BadRequest('Tanggal harus berformat YYYY-MM-DD');
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if (selisihHari(dari, sampai) + 1 > MAKS_HARI_PERIODE) throw BadRequest(`Periode maksimal ${MAKS_HARI_PERIODE} hari`);
  return { dari, sampai };
}

router.get('/ringkasan', LIHAT, async (req, res) => ok(res, await ringkasan({ ...periode(req.query), uang: bolehNilaiUang(req.user) })));

router.get('/tren', LIHAT, async (req, res) => ok(res, await tren({ ...periode(req.query), uang: bolehNilaiUang(req.user) })));

router.get('/rincian', LIHAT, async (req, res) => {
  const jenis = String(req.query.jenis ?? '');
  const dimensi = String(req.query.dimensi ?? '');
  const def = Object.hasOwn(RINCIAN, jenis) ? RINCIAN[jenis] : null;
  if (!def) throw BadRequest('Jenis rincian tidak dikenal');
  if (!def.dimensi.includes(dimensi)) throw BadRequest(`Dimensi untuk ${jenis}: ${def.dimensi.join(', ')}`);
  if (def.uang && !bolehNilaiUang(req.user)) throw Forbidden('Rincian rupiah memerlukan izin laporan keuangan');
  ok(res, { jenis, dimensi, rows: await rincian({ jenis, dimensi, ...periode(req.query) }) });
});

router.get('/piutang-umur', LIHAT, async (req, res) => {
  if (!bolehNilaiUang(req.user)) throw Forbidden('Umur piutang memerlukan izin laporan keuangan');
  ok(res, await umurPiutang());
});

router.get('/kepatuhan', LIHAT, async (req, res) => ok(res, await kepatuhan(periode(req.query))));

router.get('/status', LIHAT, async (_req, res) => {
  const [log, cakupan] = await Promise.all([
    query(
      `SELECT l.id, DATE_FORMAT(l.dari, '%Y-%m-%d') AS dari, DATE_FORMAT(l.sampai, '%Y-%m-%d') AS sampai, l.sumber, l.baris, l.durasi_ms, l.status, l.pesan, l.created_at, pg.nama AS pengguna_nama
         FROM bi_hitung_log l LEFT JOIN pengguna pg ON pg.id = l.pengguna_id ORDER BY l.id DESC LIMIT 20`,
    ),
    queryOne("SELECT DATE_FORMAT(MIN(tanggal), '%Y-%m-%d') AS dari, DATE_FORMAT(MAX(tanggal), '%Y-%m-%d') AS sampai, COUNT(*) AS baris FROM bi_agregat_harian"),
  ]);
  ok(res, { cakupan: { ...cakupan, baris: Number(cakupan?.baris ?? 0) }, log });
});

const hitungSchema = z.object({ dari: zx.date(), sampai: zx.date() }).strict();
router.post('/hitung-ulang', KELOLA, validate({ body: hitungSchema }), async (req, res) => {
  const { dari, sampai } = req.body;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if (selisihHari(dari, sampai) + 1 > MAKS_HARI_HITUNG) throw BadRequest(`Rentang hitung ulang maksimal ${MAKS_HARI_HITUNG} hari`);
  if (sampai > formatDate()) throw BadRequest('Tanggal akhir tidak boleh melebihi hari ini');
  const out = await hitungUlang({ dari, sampai, sumber: 'MANUAL', penggunaId: req.user.id });
  await audit(req, { aksi: 'SYNC', entitas: 'bi_agregat_harian', entitasId: `${dari}..${sampai}`, data: out });
  ok(res, { dari, sampai, ...out });
});

// ---- Jadwal otomatis ---------------------------------------------------------------------
// Ber-kunci lintas instans (core/pekerja.js, N2-32); hitungUlang tetap mengunci agregatnya sendiri.
if (process.env.NODE_ENV !== 'test') {
  const hitung = (hari) => {
    const sampai = formatDate();
    return hitungUlang({ dari: tambahHari(sampai, -(hari - 1)), sampai, sumber: 'JADWAL' });
  };
  const awal = setTimeout(
    () =>
      void jalankanPekerja('bi-agregat-awal', async () => {
        const ada = await queryOne('SELECT 1 AS ada FROM bi_agregat_harian LIMIT 1');
        return hitung(ada ? 35 : 397);
      }),
    30_000,
  );
  awal.unref?.();
  jadwalkanPekerja('bi-agregat-15m', 15 * 60_000, () => hitung(2));
  jadwalkanPekerja('bi-agregat-6j', 6 * 60 * 60_000, () => hitung(35));
}

export default { prefix: '/bi', router };
