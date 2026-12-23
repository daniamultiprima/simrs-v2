/**
 * PENGKAJIAN REKAM MEDIS (audit sampel RM berkala/tahunan) — /api/v1/pengkajian-rm
 * Dasar: STARKES KMK 1596/2024 MRMIK 12; isi minimal RM Permenkes 24/2022.
 *
 *   GET    /instrumen                      butir instrumen kuantitatif & kualitatif           (lihat)
 *   GET    /populasi?periode_dari=&periode_sampai=&jenis=RJ,RI&unit_ids=&sertakan_rahasia=
 *                                          ukuran kerangka sampel + saran Slovin               (kelola)
 *   GET    /tren                           skor per putaran (tren antar periode)              (lihat)
 *   GET    /                               daftar putaran + progres & skor                    (lihat)
 *   POST   /                               buat putaran + ambil sampel (seed tersimpan)        (kelola)
 *   GET    /:id                            header + daftar sampel (nama pasien = inisial)      (lihat)
 *   GET    /:id/laporan                    rekap per unit / DPJP / jenis / butir               (lihat)
 *   POST   /:id/ambil-ulang                ambil ulang sampel (belum ada yang dikaji)          (kelola)
 *   POST   /:id/selesai                    tutup putaran + kesimpulan/RTL (semua sampel dikaji) (kelola)
 *   DELETE /:id                            hapus putaran tanpa hasil                          (kelola)
 *   GET    /sampel/:sid                    detail RM sampel + saran otomatis — cek akses kunjungan
 *                                          (unit/rahasia/BTG) & TERCATAT di log akses RM       (kaji)
 *   PUT    /sampel/:sid                    simpan instrumen { kuantitatif, kualitatif, catatan, selesai } (kaji)
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { instrumenSaatIni, NILAI_KUANTITATIF } from './instrumen.js';
import * as svc from './pengkajian.service.js';

const router = Router();
router.use(requireAuth);

const lihat = requirePermission('pengkajian_rm.lihat', 'pengkajian_rm.kaji', 'pengkajian_rm.kelola');
const kaji = requirePermission('pengkajian_rm.kaji');
const kelola = requirePermission('pengkajian_rm.kelola');

const JENIS = z.enum(['RJ', 'IGD', 'RI']);
const METODE = z.enum(['ACAK', 'STRATA_UNIT', 'STRATA_DPJP', 'STRATA_JENIS']);
/** Daftar dari query string "RJ,RI" atau array JSON. */
const daftarQs = (item) => z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v), z.array(item));

const kerangka = {
  periode_dari: zx.date('Tanggal awal periode wajib diisi'),
  periode_sampai: zx.date('Tanggal akhir periode wajib diisi'),
  jenis_kunjungan: daftarQs(JENIS).pipe(z.array(JENIS).min(1, 'Pilih minimal satu jenis kunjungan').max(3)),
  unit_ids: daftarQs(z.coerce.number().int().positive()).pipe(z.array(z.number()).max(200)).nullable().optional(),
  sertakan_rahasia: zx.bool().default(false),
};
function cekPeriode(b) {
  if (b.periode_sampai < b.periode_dari) throw BadRequest('Tanggal akhir periode sebelum tanggal awal');
  const hari = (Date.parse(b.periode_sampai) - Date.parse(b.periode_dari)) / 86_400_000;
  if (hari > 731) throw BadRequest('Rentang periode maksimal 2 tahun');
}

const buatSchema = z
  .object({
    judul: zx.str(150, 'Judul pengkajian wajib diisi'),
    ...kerangka,
    metode: METODE.default('ACAK'),
    besar_sampel: zx.num(z.number().int().min(1, 'Minimal 1').max(2000, 'Maksimal 2.000 rekam medis'), 'Besar sampel wajib diisi'),
    seed: zx.optNum(z.number().int().min(1).max(2 ** 31 - 2)),
    catatan: zx.optStr(1000),
  })
  .strict();

router.get('/instrumen', lihat, (_req, res) => ok(res, instrumenSaatIni()));

router.get('/populasi', kelola, validate({ query: z.object(kerangka) }), async (req, res) => {
  cekPeriode(req.validQuery);
  return ok(res, await svc.pratinjauPopulasi(req.validQuery));
});

router.get('/tren', lihat, async (_req, res) => ok(res, await svc.tren()));

router.get('/', lihat, async (req, res) => {
  const status = ['BERJALAN', 'SELESAI'].includes(String(req.query.status)) ? String(req.query.status) : null;
  const tahun = /^\d{4}$/.test(String(req.query.tahun ?? '')) ? Number(req.query.tahun) : null;
  return ok(res, await svc.daftar({ status, tahun }));
});

router.post('/', kelola, validate({ body: buatSchema }), async (req, res) => {
  cekPeriode(req.body);
  const out = await svc.buatPengkajian(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'rm_pengkajian', entitasId: out.id, data: { ...req.body, seed: out.seed, populasi: out.populasi, sampel: out.sampel } });
  return created(res, out);
});

// ---- Sampel (sebelum /:id agar "sampel" tidak dibaca sebagai id) --------------------------
const kajiSchema = z
  .object({
    kuantitatif: z.record(z.string().regex(/^[A-Z_]{2,40}$/), z.enum(NILAI_KUANTITATIF)).default({}),
    kualitatif: z.record(z.string().regex(/^[A-Z_]{2,40}$/), z.number().int().min(1).max(4).nullable()).default({}),
    catatan: zx.optStr(2000),
    selesai: zx.bool().default(false),
  })
  .strict();

async function aksesSampel(req, aksi) {
  const { s } = await svc.getSampelRingkas(paramId(req, 'sid'));
  // Pengkaji membuka isi rekam medis → aturan akses klinis (unit, pasien rahasia, BTG) + log akses RM.
  await assertAksesKunjungan(req.user, { id: s.kunjungan_id, pasien_id: s.pasien_id }, { aksi, req, sumber: 'Pengkajian RM' });
  return s;
}

router.get('/sampel/:sid', kaji, async (req, res) => {
  await aksesSampel(req, 'BACA');
  return ok(res, await svc.detailSampel(paramId(req, 'sid')));
});

router.put('/sampel/:sid', kaji, validate({ body: kajiSchema }), async (req, res) => {
  const s = await aksesSampel(req, 'TULIS');
  const out = await svc.simpanKaji(s.id, req.body, req.user.id);
  // Audit tanpa isi catatan bebas (bisa memuat data klinis).
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_pengkajian_sampel', entitasId: s.id, data: { pengkajian_id: s.pengkajian_id, kunjungan_id: s.kunjungan_id, ...out } });
  return ok(res, out);
});

// ---- Putaran ------------------------------------------------------------------------------
router.get('/:id', lihat, async (req, res) => {
  const id = paramId(req);
  const [h, sampel] = await Promise.all([svc.getHeader(id), svc.daftarSampel(id)]);
  return ok(res, { ...h, sampel });
});

router.get('/:id/laporan', lihat, async (req, res) => ok(res, await svc.laporan(paramId(req))));

router.post(
  '/:id/ambil-ulang',
  kelola,
  validate({ body: z.object({ seed: zx.optNum(z.number().int().min(1).max(2 ** 31 - 2)), besar_sampel: zx.optNum(z.number().int().min(1).max(2000)) }).strict() }),
  async (req, res) => {
    const id = paramId(req);
    const out = await svc.ambilUlang(id, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'rm_pengkajian', entitasId: id, data: { ambil_ulang: true, ...out } });
    return ok(res, out);
  },
);

router.post('/:id/selesai', kelola, validate({ body: z.object({ kesimpulan: zx.str(5000, 'Kesimpulan & rencana tindak lanjut wajib diisi') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const out = await svc.tutup(id, req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_pengkajian', entitasId: id, data: { status: 'SELESAI' } });
  return ok(res, out);
});

router.delete('/:id', kelola, async (req, res) => {
  const id = paramId(req);
  const out = await svc.hapus(id);
  await audit(req, { aksi: 'DELETE', entitas: 'rm_pengkajian', entitasId: id });
  return ok(res, out);
});

export default { prefix: '/pengkajian-rm', router };
