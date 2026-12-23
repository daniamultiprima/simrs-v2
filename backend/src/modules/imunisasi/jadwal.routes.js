/**
 * JADWAL IMUNISASI NASIONAL, DAFTAR JATUH TEMPO, RIWAYAT LUAR RS, KIPI, KARTU & PENGINGAT
 * (dipasang di router /api/v1/imunisasi SETELAH requireAuth — lihat module.js).
 *
 *   GET   /imunisasi/jadwal/definisi                 definisi jadwal (KMK 1098/2024 + IDAI opsional)
 *   PATCH /imunisasi/jadwal/definisi/:id             ubah parameter slot (master.kelola)
 *   GET   /imunisasi/jadwal/pengaturan               JE endemis, BIAS, IDAI, pengingat
 *   PUT   /imunisasi/jadwal/pengaturan               (master.kelola)
 *   GET   /imunisasi/jadwal/pasien/:id?idai=&je=&bias=   status jadwal anak (+ riwayat luar, KIPI)
 *   GET   /imunisasi/jadwal/worklist?dari=&sampai=&status=&unit_id=&usia_maks_bulan=&q=
 *   POST  /imunisasi/jadwal/pengingat/jalankan       antrikan pengingat sekarang ({ pasien_id? })
 *   GET   /imunisasi/jadwal/pengingat/pasien/:id     jejak pengingat seorang pasien
 *   GET   /imunisasi/kartu/:pasienId                 data kartu/sertifikat imunisasi (cetak)
 *   POST  /imunisasi/riwayat-luar                    catat imunisasi yang diberikan di luar RS
 *   DELETE /imunisasi/riwayat-luar/:id               hapus (soft) — alasan wajib
 *   GET   /imunisasi/kipi?dari=&sampai=&klasifikasi=&belum_dilaporkan=
 *   GET   /imunisasi/kipi/referensi                  kode gejala & kriteria serius
 *   GET   /imunisasi/:id/kipi                        KIPI suatu pemberian
 *   POST  /imunisasi/:id/kipi                        laporan KIPI terstruktur (Permenkes 12/2017)
 *   PATCH /imunisasi/kipi/:kipiId                    lengkapi (outcome, pelaporan) / batal
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { maskPribadi } from '../../core/mask.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { formatDate } from '../../utils/date.js';
import { BadRequest } from '../../core/errors.js';
import * as svc from './imunisasi.service.js';
import * as jdw from './jadwal.service.js';

export const jadwalRouter = Router();
const r = jadwalRouter;

const lihat = requirePermission('imunisasi.lihat', 'imunisasi.catat');
/** Jadwal & kartu juga dibuka dari RME / detail pasien (kartu JadwalImunisasiCard). */
const lihatJadwal = requirePermission('imunisasi.lihat', 'imunisasi.catat', 'rme.lihat');
const catat = requirePermission('imunisasi.catat');
const kelola = requirePermission('master.kelola');

const optBool = () => z.preprocess((v) => (v === '' || v === undefined ? undefined : v), zx.bool().optional());

// ---- Definisi & pengaturan -------------------------------------------------------
r.get('/jadwal/definisi', lihatJadwal, async (_req, res) => ok(res, await jdw.definisi()));

const hari = (maks = 9999) => z.coerce.number().int().min(0).max(maks);
const definisiSchema = z
  .object({
    label: zx.str(80).optional(),
    usia_rek_bulan: hari(240).optional(),
    usia_rek_hari: hari(366).optional(),
    usia_min_hari: hari().optional(),
    usia_maks_hari: z.preprocess((v) => (v === '' ? null : v), hari().nullable().optional()),
    interval_min_hari: z.preprocess((v) => (v === '' ? null : v), hari(3650).nullable().optional()),
    jendela_hari: z.coerce.number().int().min(1).max(3650).optional(),
    aktif: zx.bool().optional(),
    catatan: zx.optStr(255),
  })
  .refine((b) => b.usia_maks_hari == null || b.usia_min_hari == null || b.usia_maks_hari >= b.usia_min_hari, { message: 'Batas usia maksimal harus ≥ usia minimal', path: ['usia_maks_hari'] });
r.patch('/jadwal/definisi/:id', kelola, validate({ body: definisiSchema }), async (req, res) => {
  const row = await jdw.ubahDefinisi(paramId(req), req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'imunisasi_jadwal', entitasId: row.id, data: req.body });
  return ok(res, row);
});

r.get('/jadwal/pengaturan', lihatJadwal, async (_req, res) => ok(res, await jdw.pengaturan()));
const pengaturanSchema = z.object({
  je_endemis: zx.bool().optional(),
  sertakan_bias: zx.bool().optional(),
  sertakan_idai: zx.bool().optional(),
  pengingat_aktif: zx.bool().optional(),
  pengingat_hari_sebelum: z.coerce.number().int().min(0).max(30).optional(),
  pengingat_terlambat: zx.bool().optional(),
  usia_maks_bulan: z.coerce.number().int().min(1).max(216).optional(),
});
r.put('/jadwal/pengaturan', kelola, validate({ body: pengaturanSchema }), async (req, res) => {
  const out = await jdw.simpanPengaturan(req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'imunisasi_jadwal_pengaturan', entitasId: 1, data: req.body });
  return ok(res, out);
});

// ---- Status jadwal pasien ----------------------------------------------------------
const statusQuery = z.object({ idai: optBool(), je: optBool(), bias: optBool() });
r.get('/jadwal/pasien/:id', lihatJadwal, validate({ query: statusQuery }), async (req, res) => {
  const id = paramId(req);
  await assertAksesPasien(req.user, id, { req, sumber: 'Jadwal imunisasi' });
  const q = req.validQuery;
  const out = await jdw.statusPasien(id, { override: { sertakan_idai: q.idai, je_endemis: q.je, sertakan_bias: q.bias } });
  return ok(res, out);
});

// ---- Daftar kerja jatuh tempo -------------------------------------------------------
const worklistQuery = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  status: z.string().regex(/^[A-Z_,]*$/).optional(),
  unit_id: zx.optId(),
  usia_maks_bulan: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(216).optional()),
  q: z.string().trim().max(60).optional(),
});
r.get('/jadwal/worklist', lihat, validate({ query: worklistQuery }), async (req, res) => {
  const q = req.validQuery;
  const out = await jdw.worklist({
    dari: q.dari ?? undefined,
    sampai: q.sampai ?? undefined,
    status: q.status ? q.status.split(',').filter(Boolean) : undefined,
    unit_id: q.unit_id ?? null,
    usia_maks_bulan: q.usia_maks_bulan,
    q: q.q || null,
    bolehRahasia: hasPermission(req.user?.izin, 'akses.rahasia'),
  });
  return ok(res, { ...out, rows: maskPribadi(out.rows, req.user) });
});

// ---- Pengingat ----------------------------------------------------------------------
r.post('/jadwal/pengingat/jalankan', catat, validate({ body: z.object({ pasien_id: zx.optId() }) }), async (req, res) => {
  const pasienId = req.body.pasien_id ?? null;
  if (pasienId) await assertAksesPasien(req.user, pasienId, { req, sumber: 'Pengingat imunisasi', aksi: 'TULIS' });
  else if (!hasPermission(req.user?.izin, 'master.kelola')) throw BadRequest('Menjalankan pengingat untuk semua pasien memerlukan izin master.kelola — pilih satu pasien');
  const out = await jdw.prosesPengingat({ pasienIds: pasienId ? [pasienId] : null });
  await audit(req, { aksi: 'UPDATE', entitas: 'imunisasi_pengingat', entitasId: pasienId, data: out });
  return ok(res, out);
});
r.get('/jadwal/pengingat/pasien/:id', lihatJadwal, async (req, res) => {
  const id = paramId(req);
  await assertAksesPasien(req.user, id, { req, sumber: 'Pengingat imunisasi' });
  return ok(res, await jdw.daftarPengingat(id));
});

// ---- Kartu / sertifikat ---------------------------------------------------------------
r.get('/kartu/:pasienId', lihatJadwal, async (req, res) => {
  const id = paramId(req, 'pasienId');
  await assertAksesPasien(req.user, id, { req, sumber: 'Kartu imunisasi', aksi: 'CETAK' });
  const out = await jdw.kartu(id);
  await audit(req, { aksi: 'PRINT', entitas: 'kartu_imunisasi', entitasId: id, data: { dosis: out.dosis.length } });
  return ok(res, out);
});

// ---- Riwayat luar RS ------------------------------------------------------------------
const luarSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  vaksin_id: zx.id('Vaksin wajib dipilih'),
  dosis_ke: zx.num(z.number().int().min(1).max(10)),
  tanggal: zx.dateLalu('Tanggal imunisasi wajib diisi (YYYY-MM-DD)'),
  tempat: zx.optStr(120),
  sumber: z.enum(['BUKU_KIA', 'SATUSEHAT', 'SURAT_KETERANGAN', 'LAINNYA']).default('BUKU_KIA'),
  no_batch: zx.optStr(40),
  catatan: zx.optStr(255),
});
r.post('/riwayat-luar', catat, validate({ body: luarSchema }), async (req, res) => {
  await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Riwayat imunisasi luar RS', aksi: 'TULIS' });
  const row = await jdw.tambahRiwayatLuar(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'imunisasi_riwayat_luar', entitasId: row.id, data: req.body });
  return created(res, row);
});
r.delete('/riwayat-luar/:id', catat, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 5, 'Alasan minimal 5 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  const cur = await jdw.getRiwayatLuar(id);
  await assertAksesPasien(req.user, cur.pasien_id, { req, sumber: 'Riwayat imunisasi luar RS', aksi: 'TULIS' });
  await jdw.hapusRiwayatLuar(id, req.user);
  await audit(req, { aksi: 'DELETE', entitas: 'imunisasi_riwayat_luar', entitasId: id, data: { alasan: req.body.alasan, sebelum: cur } });
  return ok(res, { id });
});

// ---- KIPI ----------------------------------------------------------------------------
r.get('/kipi/referensi', lihatJadwal, (_req, res) => ok(res, { gejala: jdw.GEJALA_KIPI, kriteria_serius: jdw.KRITERIA_SERIUS, gejala_waspada: jdw.GEJALA_WASPADA }));

const kipiListQuery = z.object({ dari: zx.optDate(), sampai: zx.optDate(), klasifikasi: z.enum(['NON_SERIUS', 'SERIUS']).optional(), belum_dilaporkan: optBool() });
r.get('/kipi', lihat, validate({ query: kipiListQuery }), async (req, res) => {
  const q = req.validQuery;
  const sampai = q.sampai ?? formatDate();
  const dari = q.dari ?? formatDate(new Date(Date.now() - 90 * 86_400_000));
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  return ok(res, await jdw.daftarKipi({ dari, sampai, klasifikasi: q.klasifikasi, belum_dilaporkan: q.belum_dilaporkan }));
});

const GEJALA = Object.keys(jdw.GEJALA_KIPI);
const KRITERIA = Object.keys(jdw.KRITERIA_SERIUS);
const OUTCOME = ['SEMBUH', 'SEMBUH_GEJALA_SISA', 'MEMBAIK', 'BELUM_SEMBUH', 'MENINGGAL', 'TIDAK_DIKETAHUI'];
const TUJUAN = ['PUSKESMAS', 'DINKES_KAB_KOTA', 'DINKES_PROVINSI', 'KEAMANAN_VAKSIN', 'LAINNYA'];
const optDatetimeLalu = () => z.preprocess((v) => (v === '' ? null : v), zx.datetimeLalu().nullable().optional());
const kipiFields = {
  onset: zx.datetimeLalu('Waktu mulai gejala wajib diisi'),
  gejala: z.array(z.enum(GEJALA)).min(1, 'Pilih minimal satu gejala').max(GEJALA.length),
  gejala_lain: zx.optStr(255),
  suhu: zx.optNum(z.number().min(30, 'Suhu 30–45 °C').max(45, 'Suhu 30–45 °C')),
  klasifikasi: z.enum(['NON_SERIUS', 'SERIUS']),
  kriteria_serius: z.array(z.enum(KRITERIA)).max(KRITERIA.length).default([]),
  tindakan: zx.optStr(1000),
  outcome: z.enum(OUTCOME).default('BELUM_SEMBUH'),
  dilaporkan_ke: z.preprocess((v) => (v === '' ? null : v), z.enum(TUJUAN).nullable().optional()),
  dilaporkan_at: optDatetimeLalu(),
  no_laporan: zx.optStr(60),
  nakes_id: zx.optId(),
  catatan: zx.optStr(500),
};
const lainWajib = (b) => !(b.gejala ?? []).includes('LAINNYA') || Boolean(b.gejala_lain);
const kipiSchema = z.object(kipiFields).refine(lainWajib, { message: 'Jelaskan gejala lainnya', path: ['gejala_lain'] });
const kipiPatchSchema = z
  .object({ ...Object.fromEntries(Object.entries(kipiFields).map(([k, v]) => [k, v.optional()])), kriteria_serius: z.array(z.enum(KRITERIA)).max(KRITERIA.length).optional(), outcome: z.enum(OUTCOME).optional(), batal: zx.bool().optional() })
  .refine((b) => b.gejala === undefined || lainWajib(b), { message: 'Jelaskan gejala lainnya', path: ['gejala_lain'] });

r.get('/:id/kipi', lihatJadwal, async (req, res) => {
  const id = paramId(req);
  const cur = await svc.get(id);
  await assertAksesPasien(req.user, cur.pasien_id, { req, sumber: 'KIPI' });
  return ok(res, await jdw.kipiImunisasi(id));
});
r.post('/:id/kipi', catat, validate({ body: kipiSchema }), async (req, res) => {
  const id = paramId(req);
  const cur = await svc.get(id);
  await assertAksesPasien(req.user, cur.pasien_id, { req, sumber: 'KIPI', aksi: 'TULIS' });
  const row = await jdw.tambahKipi(id, req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'imunisasi_kipi', entitasId: row.id, data: req.body });
  return created(res, row);
});
r.patch('/kipi/:kipiId', catat, validate({ body: kipiPatchSchema }), async (req, res) => {
  const id = paramId(req, 'kipiId');
  const cur = await jdw.getKipi(id);
  await assertAksesPasien(req.user, cur.pasien_id, { req, sumber: 'KIPI', aksi: 'TULIS' });
  const row = await jdw.ubahKipi(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'imunisasi_kipi', entitasId: id, data: req.body });
  return ok(res, row);
});
