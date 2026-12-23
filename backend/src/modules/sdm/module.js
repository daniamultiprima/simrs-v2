/**
 * MODUL SDM & KEPEGAWAIAN (non-PNS) — /api/v1/sdm
 *
 *   /sdm/dashboard          ringkasan SDM
 *   /sdm/pegawai/*          data pegawai (pegawai.js)
 *   /sdm/master/*           jabatan, grade, shift, hari libur, jenis cuti (master.js)
 *   /sdm/kredensial/*       STR/SIP & kewenangan klinis (kredensial.js)
 *   /sdm/jadwal/*           jadwal dinas & tukar dinas (jadwal.js)
 *   /sdm/presensi/*         presensi (presensi.js)
 *   /sdm/cuti/*  /sdm/lembur/*   pengajuan & persetujuan (pengajuan.js)
 *   /sdm/diklat/*  /sdm/penilaian/*   pengembangan (pengembangan.js)
 *   /sdm/saya/*             layanan mandiri pegawai (saya.js)
 *   /sdm/oppe/*             OPPE per DPJP — evaluasi praktik profesional berkelanjutan (oppe.js, N2-18)
 */
import { Router } from 'express';
import { query } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { pegawaiRouter } from './pegawai.js';
import { masterSdmRouter } from './master.js';
import { kredensialRouter } from './kredensial.js';
import { jadwalRouter } from './jadwal.js';
import { presensiRouter } from './presensi.js';
import { cutiRouter, lemburRouter } from './pengajuan.js';
import { diklatRouter, penilaianRouter } from './pengembangan.js';
import { sayaRouter } from './saya.js';
import { oppeRouter } from './oppe.js';
import { ymd } from './common.js';

// Dokumen pegawai (ijazah, STR/SIP, sertifikat, foto) disimpan lewat modul lampiran generik.
registerLampiranEntitas('pegawai', { lihat: ['sdm.lihat', 'sdm.kelola'], tulis: ['sdm.kelola'], tipe: ['image', 'pdf'] });

const router = Router();
router.use(requireAuth);

router.get('/dashboard', requirePermission('sdm.lihat'), async (_req, res) => {
  const hariIni = ymd(new Date());
  const [status, unit, kred, cuti, lembur, tukar, hadir, jadwal, cutiHariIni] = await Promise.all([
    query("SELECT status_kepegawaian AS label, COUNT(*) AS n FROM sdm_pegawai WHERE aktif = 1 AND deleted_at IS NULL GROUP BY status_kepegawaian ORDER BY n DESC"),
    query("SELECT COALESCE(u.nama, '(tanpa unit)') AS label, COUNT(*) AS n FROM sdm_pegawai p LEFT JOIN unit u ON u.id = p.unit_id WHERE p.aktif = 1 AND p.deleted_at IS NULL GROUP BY u.nama ORDER BY n DESC LIMIT 12"),
    query(
      `SELECT SUM(k.berlaku_sampai < CURDATE()) AS kedaluwarsa, SUM(k.berlaku_sampai BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 90 DAY)) AS segera
         FROM sdm_kredensial k JOIN sdm_pegawai p ON p.id = k.pegawai_id WHERE k.deleted_at IS NULL AND p.aktif = 1 AND k.berlaku_sampai IS NOT NULL`,
    ),
    query("SELECT COUNT(*) AS n FROM sdm_cuti WHERE status = 'DIAJUKAN'"),
    query("SELECT COUNT(*) AS n FROM sdm_lembur WHERE status = 'DIAJUKAN'"),
    query("SELECT COUNT(*) AS n FROM sdm_tukar_dinas WHERE status = 'DIAJUKAN'"),
    query('SELECT COUNT(*) AS hadir, SUM(terlambat_menit > 0) AS terlambat FROM sdm_presensi WHERE tanggal = ? AND jam_masuk IS NOT NULL', [hariIni]),
    query('SELECT COUNT(DISTINCT j.pegawai_id) AS n FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id WHERE j.tanggal = ? AND s.is_libur = 0', [hariIni]),
    query("SELECT COUNT(*) AS n FROM sdm_cuti WHERE status = 'DISETUJUI' AND ? BETWEEN tanggal_mulai AND tanggal_selesai", [hariIni]),
  ]);
  const total = status.reduce((s, r) => s + Number(r.n), 0);
  return ok(res, {
    total_pegawai: total,
    per_status: status.map((r) => ({ label: r.label, n: Number(r.n) })),
    per_unit: unit.map((r) => ({ label: r.label, n: Number(r.n) })),
    kredensial: { kedaluwarsa: Number(kred[0]?.kedaluwarsa ?? 0), segera: Number(kred[0]?.segera ?? 0) },
    menunggu: { cuti: Number(cuti[0].n), lembur: Number(lembur[0].n), tukar: Number(tukar[0].n) },
    presensi_hari_ini: { terjadwal: Number(jadwal[0].n), hadir: Number(hadir[0].hadir ?? 0), terlambat: Number(hadir[0].terlambat ?? 0), cuti: Number(cutiHariIni[0].n) },
  });
});

router.use('/pegawai', pegawaiRouter);
router.use('/master', masterSdmRouter);
router.use('/kredensial', kredensialRouter);
router.use('/jadwal', jadwalRouter);
router.use('/presensi', presensiRouter);
router.use('/cuti', cutiRouter);
router.use('/lembur', lemburRouter);
router.use('/diklat', diklatRouter);
router.use('/penilaian', penilaianRouter);
router.use('/saya', sayaRouter);
router.use('/oppe', oppeRouter);

export default { prefix: '/sdm', router };
