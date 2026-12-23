/**
 * USE CASE PROGRAM SATUSEHAT (paket B2) — /api/v1/satusehat-usecase
 *
 *   GET  /                      daftar use case (playbook, lingkungan, aktif) + rekap status antrean per fase
 *   PUT  /:kode {aktif}         aktif/nonaktifkan use case (playbook sandbox nonaktif bawaan)
 *   POST /pindai {dari,sampai}  antrekan fase use case untuk kunjungan berdata pada rentang (data lama)
 *
 * Pemicu otomatis (tidak pernah menggagalkan pelayanan — core/events menangkap galat):
 *   kunjungan.selesai        → fase yang datanya ada (SMPK, KIA, KELAHIRAN, GIGI, MCU, PROGRAM, REGISTRI)
 *   odontogram.final         → GIGI
 *   surveilans.diverifikasi  → PROGRAM (SITB/SIHA)
 *   diagnosa.dibuat          → kandidat registri KJSU (modules/registri-kjsu)
 * Izin: lihat satusehat.lihat · ubah sakelar satusehat.mapping · pindai satusehat.kirim.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { FASE_USECASE, KODE_USECASE, USECASE } from '../satusehat/builders/usecase-dasar.js';
import { antrekan, faseBerdata } from './usecase.service.js';

onEvent('kunjungan.selesai', async ({ kunjunganId }) => {
  const fases = await faseBerdata(kunjunganId);
  if (fases.length) await antrekan(kunjunganId, fases);
});
// Laporan USG obstetri difinalkan SETELAH kunjungan selesai → kirim susulan (sebelum selesai: ikut deteksi saat pulang).
onEvent('usg.final', async ({ kunjunganId }) => {
  if (!kunjunganId) return;
  const k = await queryOne('SELECT status FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (k?.status === 'SELESAI') await antrekan(kunjunganId, ['KIA_LANJUT']);
});
onEvent('odontogram.final', async ({ kunjunganId }) => {
  if (kunjunganId) await antrekan(kunjunganId, ['GIGI']);
});
onEvent('surveilans.diverifikasi', async ({ kunjunganId, program }) => {
  if (kunjunganId && ['SITB', 'SIHA'].includes(program)) await antrekan(kunjunganId, ['PROGRAM']);
});

const router = Router();
router.use(requireAuth);

router.get('/', requirePermission('satusehat.lihat', 'satusehat.kirim', 'satusehat.mapping'), async (_req, res) => {
  const [aktif, rekap] = await Promise.all([
    query('SELECT kode, aktif, updated_at FROM satusehat_usecase'),
    query('SELECT resource AS fase, status, COUNT(*) AS jumlah FROM satusehat_antrian WHERE resource IN (?) GROUP BY resource, status', [FASE_USECASE]),
  ]);
  const map = new Map(aktif.map((r) => [r.kode, r]));
  const perFase = {};
  for (const r of rekap) (perFase[r.fase] ??= {})[r.status] = Number(r.jumlah);
  ok(res, {
    usecase: USECASE.map((u) => ({ ...u, aktif: Boolean(Number(map.get(u.kode)?.aktif ?? 0)), diubah_at: map.get(u.kode)?.updated_at ?? null })),
    antrean: FASE_USECASE.map((fase) => ({ fase, status: perFase[fase] ?? {} })),
  });
});

router.put('/:kode', requirePermission('satusehat.mapping'), validate({ body: z.object({ aktif: zx.bool() }) }), async (req, res) => {
  const kode = String(req.params.kode).toUpperCase();
  if (!KODE_USECASE.includes(kode)) throw NotFound('Use case');
  await query('INSERT INTO satusehat_usecase (kode, aktif, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), updated_by = VALUES(updated_by)', [kode, req.body.aktif ? 1 : 0, req.user.id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'satusehat_usecase', entitasId: null, data: { kode, aktif: req.body.aktif } });
  ok(res, { kode, aktif: req.body.aktif });
});

const pindaiSchema = z
  .object({ dari: zx.date('Tanggal awal wajib diisi'), sampai: zx.date('Tanggal akhir wajib diisi'), fase: z.enum(FASE_USECASE).optional() })
  .refine((b) => b.sampai >= b.dari, { path: ['sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
  .refine((b) => (new Date(b.sampai) - new Date(b.dari)) / 86_400_000 <= 31, { path: ['sampai'], message: 'Rentang pindai maksimal 31 hari' });

router.post('/pindai', requirePermission('satusehat.kirim'), validate({ body: pindaiSchema }), async (req, res) => {
  const { dari, sampai, fase } = req.body;
  const kunjungan = await query(
    "SELECT id FROM kunjungan WHERE status = 'SELESAI' AND waktu_selesai >= ? AND waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY) ORDER BY id LIMIT 5000",
    [dari, sampai],
  );
  if (kunjungan.length >= 5000) throw ValidationError({ sampai: 'Terlalu banyak kunjungan (> 5000) — persempit rentang tanggal' });
  let diantrekan = 0;
  for (const k of kunjungan) {
    const fases = (await faseBerdata(k.id)).filter((f) => !fase || f === fase);
    if (fases.length && (await antrekan(k.id, fases, { proses: false }))) diantrekan += 1;
  }
  await audit(req, { aksi: 'SEND', entitas: 'satusehat_usecase', entitasId: null, data: { dari, sampai, fase: fase ?? 'SEMUA', kunjungan: diantrekan } });
  ok(res, { diperiksa: kunjungan.length, diantrekan, pesan: `${diantrekan} kunjungan diantrekan — dikirim worker SATUSEHAT bertahap` });
});

export default { prefix: '/satusehat-usecase', router };
