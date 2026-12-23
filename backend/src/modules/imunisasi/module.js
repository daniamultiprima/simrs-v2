/**
 * IMUNISASI — /api/v1/imunisasi
 *
 *   Master vaksin : /imunisasi/vaksin (CRUD, izin master.kelola; kode KFA wajib untuk SATUSEHAT)
 *   GET    /imunisasi?dari=&sampai=&status=&q=       daftar pemberian
 *   GET    /imunisasi/pasien/:id                    riwayat imunisasi pasien
 *   POST   /imunisasi                               catat pemberian (→ antre lapor SATUSEHAT/ASIK)
 *   POST   /imunisasi/:id/kirim | manual | batal
 *   GET    /imunisasi/ekspor?dari=&sampai=           daftar untuk input manual ASIK
 *   Jadwal nasional (KMK 1098/2024), daftar jatuh tempo, riwayat luar RS, KIPI terstruktur,
 *   kartu imunisasi & pengingat → jadwal.routes.js (migrasi 807)
 *
 * Otomatis: setiap pencatatan (event imunisasi.dicatat) langsung dicoba kirim; worker
 * 5 menit mengirim ulang yang antre/gagal (mis. menunggu Encounter terkirim).
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { BadRequest } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { maskPribadi } from '../../core/mask.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { formatDate } from '../../utils/date.js';
import * as svc from './imunisasi.service.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { jadwalRouter } from './jadwal.routes.js';
import { klaimPengingatHarian, prosesPengingat } from './jadwal.service.js';

onEvent('imunisasi.dicatat', ({ imunisasiId }) => svc.kirim(imunisasiId));
// Ber-kunci lintas instans (core/pekerja.js, N2-32).
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('imunisasi', 5 * 60 * 1000, () => svc.runWorkerOnce());
// Pengingat jatuh tempo (WA/email, izin notifikasi pasien ditegakkan antrikan()): dicek tiap jam,
// berjalan SEKALI sehari pada jam 08.00–19.59 (klaim atomik di imunisasi_jadwal_pengaturan).
if (process.env.NODE_ENV !== 'test') {
  jadwalkanPekerja('imunisasi-pengingat', 60 * 60 * 1000, async () => {
    const jam = new Date().getHours();
    if (jam < 8 || jam >= 20) return;
    try {
      if (await klaimPengingatHarian()) await prosesPengingat();
    } catch (e) {
      if (e.code !== 'ER_NO_SUCH_TABLE') throw e; // migrasi 807 belum dijalankan
    }
  });
}

const router = Router();

router.use(
  '/vaksin',
  createCrudRouter({
    table: 'imunisasi_vaksin',
    label: 'Vaksin',
    softDelete: false,
    permission: 'master.kelola',
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(120),
      kfa_kode: zs.kfa(), // KFA 8 digit (vaksin = produk 92 POV / 93 POA) — SATUSEHAT Immunization.vaccineCode
      program: zx.bool().default(true),
      rute: z.enum(['IM', 'SC', 'ID', 'ORAL', 'IN']).default('IM'),
      dosis_ml: zx.optNum(z.number().min(0).max(10)),
      dosis_maks: zx.num(z.number().int().min(1).max(10)).default(1),
      urutan: zx.numOr(0, z.number().int().min(0).max(999)),
      aktif: zx.bool().default(true),
    }),
    optionLabel: "CONCAT(t.nama, IF(t.kfa_kode IS NULL, ' (KFA belum diisi)', ''))",
    searchable: ['t.kode', 't.nama', 't.kfa_kode'],
    defaultSort: 't.urutan ASC',
    filters: { aktif: 't.aktif', program: 't.program' },
  }),
);

router.use(requireAuth);
const lihat = requirePermission('imunisasi.lihat', 'imunisasi.catat');
const catat = requirePermission('imunisasi.catat');

router.use(jadwalRouter);

const rentang = z.object({ dari: zx.optDate(), sampai: zx.optDate(), status: z.string().regex(/^[A-Z_,]*$/).optional(), q: z.string().trim().max(60).optional() });
const periode = (q) => {
  const sampai = q.sampai ?? formatDate();
  const dari = q.dari ?? formatDate(new Date(Date.now() - 30 * 86_400_000));
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  return { dari, sampai };
};

router.get('/', lihat, validate({ query: rentang }), async (req, res) => {
  const q = req.validQuery;
  return ok(res, maskPribadi(await svc.list({ ...q, ...periode(q) }), req.user));
});

router.get('/ekspor', lihat, validate({ query: rentang }), async (req, res) => {
  const { dari, sampai } = periode(req.validQuery);
  const rows = await svc.ekspor(dari, sampai);
  await audit(req, { aksi: 'EXPORT', entitas: 'imunisasi', data: { dari, sampai, baris: rows.length } });
  return ok(res, rows);
});

router.get('/pasien/:id', lihat, async (req, res) => {
  await assertAksesPasien(req.user, paramId(req), { req, sumber: 'Riwayat imunisasi' });
  return ok(res, maskPribadi(await svc.riwayatPasien(paramId(req)), req.user));
});

const catatSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  kunjungan_id: zx.optId(),
  vaksin_id: zx.id('Vaksin wajib dipilih'),
  dosis_ke: zx.num(z.number().int().min(1).max(10)),
  waktu: zx.datetimeLalu('Waktu pemberian wajib diisi'),
  no_batch: zx.str(40, 'Nomor batch wajib diisi'),
  kedaluwarsa: zx.optDate(),
  lokasi_suntik: zx.optStr(60),
  rute: z.enum(['IM', 'SC', 'ID', 'ORAL', 'IN']).optional(),
  dosis_ml: zx.optNum(z.number().min(0).max(10)),
  nakes_id: zx.optId(),
  kipi: zx.optStr(500),
  catatan: zx.optStr(255),
});
router.post('/', catat, validate({ body: catatSchema }), async (req, res) => {
  await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Pencatatan imunisasi', aksi: 'TULIS' });
  const row = await svc.catat(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'imunisasi', entitasId: row.id, data: req.body });
  return created(res, maskPribadi(row, req.user));
});

const aksi = (path, fn, schema) =>
  router.post(`/:id/${path}`, catat, ...(schema ? [validate({ body: schema })] : []), async (req, res) => {
    const id = paramId(req);
    const cur = await svc.get(id);
    await assertAksesPasien(req.user, cur.pasien_id, { req, sumber: 'Imunisasi', aksi: 'TULIS' });
    const row = await fn(id, req);
    await audit(req, { aksi: 'UPDATE', entitas: 'imunisasi', entitasId: id, data: { aksi: path, status_lapor: row.status_lapor } });
    return ok(res, maskPribadi(row, req.user));
  });
aksi('kirim', (id, req) => svc.kirim(id, { manual: true, penggunaId: req.user.id }));
aksi('manual', (id, req) => svc.tandaiManual(id, req.body.catatan), z.object({ catatan: zx.optStr(255) }));
aksi('batal', (id, req) => svc.batal(id, req.body.alasan), z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 5, 'Alasan minimal 5 karakter') }));

export default { prefix: '/imunisasi', router };
