/**
 * MANAJEMEN FASILITAS & KESELAMATAN (MFK) — /api/v1/mfk   (N2-17, migrasi 702)
 *
 *   GET  /dashboard           ringkasan MFK lintas fitur (izin mfk.lihat)
 *   /k3/…                     K3RS: KAK, tertusuk jarum/pajanan + PEP, PAK, laporan bulanan  → k3rs.routes.js
 *   /bencana/…                rencana penanggulangan bencana, simulasi, korban massal         → bencana.routes.js
 *   /b3/…, /utilitas/…        inventaris B3 & MSDS, log & jadwal utilitas                     → b3-utilitas.routes.js
 *   /icra/…                   ICRA renovasi/konstruksi + persetujuan PPI                      → icra.routes.js
 * Limbah B3 ada di modul tersendiri (/limbah-b3); vigilans alkes di /alat/vigilans.
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { k3Router } from './k3rs.routes.js';
import { bencanaRouter } from './bencana.routes.js';
import { b3UtilitasRouter, ringkasanB3, ringkasanUtilitas } from './b3-utilitas.routes.js';
import { icraRouter } from './icra.routes.js';
import { hariAntara } from './mfk.rules.js';
import { peringatan as peringatanLimbah } from '../limbah-b3/limbah.service.js';

const router = Router();
router.use(requireAuth);

router.get('/dashboard', requirePermission('mfk.lihat'), async (_req, res) => {
  const hariIni = formatDate();
  const awalBulan = `${hariIni.slice(0, 8)}01`;
  const [k3, pep, rencana, simulasi, kejadian, b3, utl, icra, limbah, vig] = await Promise.all([
    query(
      `SELECT jenis, COUNT(*) AS n FROM k3_insiden WHERE waktu_kejadian >= ? GROUP BY jenis`,
      [`${awalBulan} 00:00:00`],
    ),
    queryOne("SELECT COUNT(*) AS terlambat FROM k3_pep_jadwal WHERE status = 'TERJADWAL' AND tanggal_rencana < CURDATE()"),
    queryOne("SELECT id, judul, versi, tanggal_pengesahan, berlaku_sampai FROM bencana_rencana WHERE status = 'DISAHKAN' ORDER BY tanggal_pengesahan DESC LIMIT 1"),
    queryOne(
      `SELECT (SELECT MAX(DATE(waktu_pelaksanaan)) FROM bencana_simulasi WHERE status = 'TERLAKSANA') AS terakhir,
              (SELECT MIN(tanggal_rencana) FROM bencana_simulasi WHERE status = 'TERJADWAL' AND tanggal_rencana >= CURDATE()) AS berikut`,
    ),
    query("SELECT id, kode, nama, mulai_at, (SELECT COUNT(*) FROM bencana_korban b WHERE b.kejadian_id = k.id AND b.status_registrasi = 'TERDAFTAR') AS korban FROM bencana_kejadian k WHERE status = 'AKTIF'"),
    ringkasanB3(),
    ringkasanUtilitas(),
    query("SELECT status, COUNT(*) AS n FROM icra_proyek WHERE status IN ('DIAJUKAN','DISETUJUI','BERJALAN') GROUP BY status"),
    peringatanLimbah(),
    queryOne("SELECT COUNT(*) AS terbuka, SUM(batas_lapor_at < NOW()) AS lewat FROM alat_vigilans WHERE status IN ('DILAPORKAN','INVESTIGASI','SIAP_KIRIM')"),
  ]);
  const k3Map = Object.fromEntries(k3.map((r) => [r.jenis, Number(r.n)]));
  const icraMap = Object.fromEntries(icra.map((r) => [r.status, Number(r.n)]));
  // Permenkes 1/2026 Ps. 103 ayat (5): kegiatan kesiapsiagaan (termasuk simulasi) ≥ 1× setahun.
  const simulasiTerlambat = !simulasi?.terakhir || hariAntara(simulasi.terakhir, hariIni) > 365;
  return ok(res, {
    hari_ini: hariIni,
    k3: { bulan_ini: k3Map, total_bulan_ini: Object.values(k3Map).reduce((a, n) => a + n, 0), pep_terlambat: Number(pep?.terlambat ?? 0) },
    bencana: {
      rencana_berlaku: rencana ?? null,
      rencana_perlu_tinjau: rencana ? Boolean(rencana.berlaku_sampai && String(rencana.berlaku_sampai).slice(0, 10) < hariIni) : null,
      simulasi_terakhir: simulasi?.terakhir ?? null,
      simulasi_berikut: simulasi?.berikut ?? null,
      simulasi_terlambat: simulasiTerlambat,
      kejadian_aktif: kejadian.map((k) => ({ ...k, korban: Number(k.korban) })),
    },
    b3: { bahan_aktif: b3.bahan_aktif, inventaris: b3.inventaris, msds_bermasalah: b3.msds_bermasalah.length, melebihi_batas: b3.melebihi_batas.length, belum_dicek: b3.belum_dicek.length },
    utilitas: {
      jadwal_terlambat: utl.jadwal_terlambat.length,
      jadwal_hari_ini: utl.jadwal_hari_ini.length,
      abnormal_7_hari: utl.abnormal_7_hari.reduce((a, r) => a + r.n, 0),
      gangguan_30_hari: utl.gangguan_30_hari,
      uji_beban_genset_terakhir: utl.uji_beban_genset_terakhir?.waktu ?? null,
    },
    icra: { menunggu_ppi: icraMap.DIAJUKAN ?? 0, disetujui: icraMap.DISETUJUI ?? 0, berjalan: icraMap.BERJALAN ?? 0 },
    limbah: { izin_bermasalah: limbah.izin.length, simpan_lewat: limbah.simpan.filter((s) => s.status === 'LEWAT').length, simpan_segera: limbah.simpan.filter((s) => s.status === 'SEGERA').length },
    vigilans: { terbuka: Number(vig?.terbuka ?? 0), lewat_tenggat: Number(vig?.lewat ?? 0) },
  });
});

router.use(k3Router);
router.use(bencanaRouter);
router.use(b3UtilitasRouter);
router.use(icraRouter);

export default { prefix: '/mfk', router };
