/**
 * Endpoint DASHBOARD  →  GET /api/v1/dashboard/ringkasan
 *
 * Semua angka beranda dalam SATU request (query paralel, semua dibatasi
 * rentang tanggal yang memakai indeks) agar beranda terbuka cepat.
 * Angka keuangan hanya dikirim ke pengguna yang berhak (kasir/laporan).
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate } from '../../utils/date.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth, requirePermission('dashboard.lihat'));

dashboardRouter.get('/ringkasan', async (req, res) => {
  const today = formatDate();
  const d14 = new Date();
  d14.setDate(d14.getDate() - 13);
  const start14 = formatDate(d14);
  const monthStart = `${today.slice(0, 8)}01`;
  // Penerimaan kas hari ini: kasir & pemilik laporan keuangan/kasir saja (bukan semua pemegang laporan.lihat).
  const bolehUang = ['kasir.lihat', 'laporan.keuangan', 'laporan.kasir'].some((c) => hasPermission(req.user.izin, c));

  const [perJenis, riAktif, bed, series, topDx, penjamin, antrean, uang] = await Promise.all([
    // Kunjungan hari ini per jenis & status
    query(
      `SELECT jenis,
              COUNT(*) AS total,
              SUM(status IN ('TERDAFTAR','MENUNGGU','TRIASE')) AS menunggu,
              SUM(status = 'DILAYANI') AS dilayani,
              SUM(status = 'SELESAI') AS selesai,
              SUM(is_pasien_baru = 1) AS baru
         FROM kunjungan
        WHERE waktu_daftar >= ? AND waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY) AND status <> 'BATAL'
        GROUP BY jenis`,
      [today, today],
    ),
    // Pasien rawat inap yang masih dirawat (tidak dibatasi tanggal masuk)
    queryOne("SELECT COUNT(*) AS n FROM kunjungan WHERE jenis = 'RI' AND status IN ('MENUNGGU','DILAYANI')"),
    queryOne(
      `SELECT COUNT(*) AS total, SUM(tt.status = 'TERISI') AS terisi, SUM(tt.status = 'KOSONG') AS kosong,
              SUM(tt.status = 'DIBERSIHKAN') AS dibersihkan
         FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
        WHERE tt.aktif = 1 AND km.aktif = 1 AND u.jenis IN (${SQL_JENIS_RAWAT})`,
    ),
    query(
      `SELECT DATE(waktu_daftar) AS tanggal, jenis, COUNT(*) AS n
         FROM kunjungan
        WHERE waktu_daftar >= ? AND waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY) AND status <> 'BATAL'
        GROUP BY tanggal, jenis`,
      [start14, today],
    ),
    query(
      `SELECT d.icd10_kode AS kode, i.nama, COUNT(*) AS n
         FROM diagnosa d JOIN kunjungan k ON k.id = d.kunjungan_id JOIN icd10 i ON i.kode = d.icd10_kode
        WHERE d.tipe = 'PRIMER' AND k.waktu_daftar >= ? AND k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY)
        GROUP BY d.icd10_kode, i.nama ORDER BY n DESC LIMIT 5`,
      [monthStart, today],
    ),
    query(
      `SELECT pj.nama, pj.jenis, COUNT(*) AS n
         FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id
        WHERE k.waktu_daftar >= ? AND k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY) AND k.status <> 'BATAL'
        GROUP BY pj.id, pj.nama, pj.jenis ORDER BY n DESC`,
      [today, today],
    ),
    queryOne("SELECT COUNT(*) AS n FROM antrean WHERE tanggal = ? AND status IN ('MENUNGGU','DIPANGGIL')", [today]),
    bolehUang
      ? queryOne(
          `SELECT COALESCE(ROUND(SUM(jumlah)), 0) AS diterima, COUNT(*) AS transaksi
             FROM pembayaran WHERE dibatalkan_at IS NULL AND waktu >= ? AND waktu < DATE_ADD(?, INTERVAL 1 DAY)`,
          [today, today],
        )
      : Promise.resolve(null),
  ]);

  // Lengkapi deret 14 hari (hari tanpa kunjungan tetap muncul dengan 0).
  const days = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(d14);
    d.setDate(d14.getDate() + i);
    const tgl = formatDate(d);
    const pick = (j) => Number(series.find((s) => String(s.tanggal).slice(0, 10) === tgl && s.jenis === j)?.n ?? 0);
    days.push({ tanggal: tgl, RJ: pick('RJ'), IGD: pick('IGD'), RI: pick('RI') });
  }

  const jenis = Object.fromEntries(
    ['RJ', 'IGD', 'RI'].map((j) => {
      const r = perJenis.find((x) => x.jenis === j);
      return [j, { total: Number(r?.total ?? 0), menunggu: Number(r?.menunggu ?? 0), dilayani: Number(r?.dilayani ?? 0), selesai: Number(r?.selesai ?? 0), baru: Number(r?.baru ?? 0) }];
    }),
  );

  return ok(res, {
    tanggal: today,
    kunjungan: jenis,
    total_hari_ini: Object.values(jenis).reduce((a, j) => a + j.total, 0),
    menunggu: Object.values(jenis).reduce((a, j) => a + j.menunggu, 0),
    dilayani: Object.values(jenis).reduce((a, j) => a + j.dilayani, 0),
    antrean_aktif: Number(antrean.n),
    ri_aktif: Number(riAktif.n),
    bed: { total: Number(bed.total ?? 0), terisi: Number(bed.terisi ?? 0), kosong: Number(bed.kosong ?? 0), dibersihkan: Number(bed.dibersihkan ?? 0) },
    tren_14_hari: days,
    top_diagnosa: topDx.map((d) => ({ ...d, n: Number(d.n) })),
    penjamin: penjamin.map((p) => ({ ...p, n: Number(p.n) })),
    pendapatan: uang ? { diterima: Number(uang.diterima), transaksi: Number(uang.transaksi) } : null,
  });
});
