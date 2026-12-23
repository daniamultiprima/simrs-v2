/**
 * ODONTOGRAM — /api/v1/odontogram
 *
 *   GET    /odontogram/referensi                 kode kondisi, permukaan, saran ICD
 *   GET    /odontogram/saran?gigi=&kondisi=      saran ICD-10 / ICD-9-CM untuk satu gigi
 *   GET    /odontogram/pasien/:pid/riwayat       daftar snapshot odontogram pasien (per kunjungan)
 *   GET    /odontogram/kunjungan/:kid            snapshot kunjungan (+ "dasar" dari kunjungan sebelumnya bila belum ada)
 *   PUT    /odontogram/kunjungan/:kid            simpan snapshot kunjungan (DMF-T/def-t dihitung server)
 *   GET    /odontogram/pemeriksaan/:id           detail (untuk cetak)
 *   POST   /odontogram/pemeriksaan/:id/final     kunci snapshot
 *   POST   /odontogram/pemeriksaan/:id/tindakan  tindakan per gigi (+ tagihan bila layanan dipilih)
 *   DELETE /odontogram/tindakan/:id              batalkan tindakan (+ item tagihan)
 *
 * Izin: odontogram.lihat (baca) · odontogram.tulis (isi & tindakan).
 * Akses pasien rahasia / pembatasan unit mengikuti aturan RME (assertAksesKunjungan).
 */
import { Router } from 'express';
import { z } from 'zod';
import { queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesKunjungan, assertAksesPasien, paramKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { KONDISI, LABEL_PERMUKAAN, PERMUKAAN, SARAN_KODE, isGigiValid, permukaanGigi, saranKode } from './odontogram.kode.js';
import * as svc from './odontogram.service.js';

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('odontogram.lihat', 'odontogram.tulis');
const tulis = requirePermission('odontogram.tulis');

router.param('kid', paramKunjungan());

/** Akses berdasarkan id pemeriksaan → kunjungannya. */
async function aksesPemeriksaan(req, id, aksi) {
  const o = await queryOne('SELECT o.kunjungan_id, k.pasien_id, k.unit_id FROM odonto_pemeriksaan o JOIN kunjungan k ON k.id = o.kunjungan_id WHERE o.id = ?', [id]);
  if (!o) throw NotFound('Pemeriksaan odontogram');
  await assertAksesKunjungan(req.user, { id: o.kunjungan_id, pasien_id: o.pasien_id, unit_id: o.unit_id }, { aksi, req });
}

router.get('/referensi', lihat, (_req, res) =>
  ok(res, {
    kondisi: Object.entries(KONDISI).map(([kode, v]) => ({ kode, ...v })),
    permukaan: PERMUKAAN.map((kode) => ({ kode, label: LABEL_PERMUKAAN[kode] })),
    saran: SARAN_KODE,
  }),
);

router.get('/saran', lihat, validate({ query: z.object({ gigi: z.coerce.number().int().refine(isGigiValid, 'Nomor gigi tidak sah'), kondisi: z.string().max(5) }) }), (req, res) =>
  ok(res, { permukaan: permukaanGigi(req.validQuery.gigi), saran: saranKode(req.validQuery.gigi, req.validQuery.kondisi) }),
);

router.get('/pasien/:pid/riwayat', lihat, async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Riwayat odontogram' });
  return ok(res, await svc.riwayatPasien(pid));
});

router.get('/kunjungan/:kid', lihat, async (req, res) => ok(res, await svc.getByKunjungan(paramId(req, 'kid'))));

const kodeK = z.string().trim().max(5);
const gigiSchema = z.object({
  gigi: zx.num(z.number().int()),
  kondisi: kodeK.nullable().optional(),
  permukaan: z.record(z.string().max(1), kodeK).nullable().optional(),
  catatan: zx.optStr(255),
});
const simpanSchema = z.object({
  dokter_id: zx.optId(),
  gigi: z.array(gigiSchema).max(52).default([]),
  oklusi: z.enum(['NORMAL_BITE', 'CROSS_BITE', 'STEEP_BITE']).nullable().optional(),
  torus_palatinus: z.enum(['TIDAK_ADA', 'KECIL', 'SEDANG', 'BESAR', 'MULTIPEL']).nullable().optional(),
  torus_mandibularis: z.enum(['TIDAK_ADA', 'SISI_KIRI', 'SISI_KANAN', 'KEDUA_SISI']).nullable().optional(),
  palatum: z.enum(['DALAM', 'SEDANG', 'RENDAH']).nullable().optional(),
  diastema: zx.optStr(255),
  gigi_anomali: zx.optStr(255),
  lain_lain: zx.optStr(2000),
  foto_jumlah: zx.optNum(z.number().int().min(0).max(50)),
  foto_jenis: zx.optStr(60),
  rontgen_jumlah: zx.optNum(z.number().int().min(0).max(50)),
  rontgen_jenis: zx.optStr(60),
});

router.put('/kunjungan/:kid', tulis, validate({ body: simpanSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const id = await svc.simpan(kid, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'odonto_pemeriksaan', entitasId: id, data: { kunjungan_id: kid, jumlah_gigi: req.body.gigi.length } });
  return ok(res, await svc.getPemeriksaan(id));
});

router.get('/pemeriksaan/:id', lihat, async (req, res) => {
  const id = paramId(req);
  await aksesPemeriksaan(req, id, 'BACA');
  return ok(res, await svc.getPemeriksaan(id));
});

router.post('/pemeriksaan/:id/final', tulis, async (req, res) => {
  const id = paramId(req);
  await aksesPemeriksaan(req, id, 'TULIS');
  await svc.finalkan(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'odonto_pemeriksaan', entitasId: id, data: { status: 'FINAL' } });
  return ok(res, await svc.getPemeriksaan(id));
});

const kodeIcd = (re, msg) => z.preprocess((v) => (v === '' ? null : v), z.string().trim().toUpperCase().regex(re, msg).nullable().optional());
const tindakanSchema = z
  .object({
    gigi: zx.optNum(z.number().int().refine(isGigiValid, 'Nomor gigi tidak sah (FDI)')),
    permukaan: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toUpperCase().regex(/^[MDOIBVPL]{1,5}$/, 'Permukaan hanya huruf M/D/O/I/B/V/P/L').nullable().optional()),
    icd10_kode: kodeIcd(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'Format ICD-10 mis. K02.1'),
    icd9_kode: kodeIcd(/^\d{2}(\.\d{1,2})?$/, 'Format ICD-9-CM mis. 23.2'),
    tindakan: zx.str(255, 'Nama tindakan wajib diisi'),
    layanan_id: zx.optId(),
    keterangan: zx.optStr(255),
  })
  .refine((b) => !b.permukaan || (b.gigi && [...b.permukaan].every((p) => permukaanGigi(b.gigi).includes(p))), { message: 'Permukaan tidak sesuai dengan gigi yang dipilih', path: ['permukaan'] });

router.post('/pemeriksaan/:id/tindakan', tulis, validate({ body: tindakanSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesPemeriksaan(req, id, 'TULIS');
  const tid = await svc.tambahTindakan(id, req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'odonto_tindakan', entitasId: tid, data: req.body });
  return created(res, await svc.getPemeriksaan(id));
});

router.delete('/tindakan/:id', tulis, async (req, res) => {
  const id = paramId(req);
  const t = await queryOne('SELECT pemeriksaan_id FROM odonto_tindakan WHERE id = ?', [id]);
  if (!t) throw NotFound('Tindakan gigi');
  await aksesPemeriksaan(req, t.pemeriksaan_id, 'TULIS');
  const row = await svc.batalTindakan(id);
  await audit(req, { aksi: 'DELETE', entitas: 'odonto_tindakan', entitasId: id, data: { data_lama: row } });
  return ok(res, await svc.getPemeriksaan(t.pemeriksaan_id));
});

export default { prefix: '/odontogram', router };
