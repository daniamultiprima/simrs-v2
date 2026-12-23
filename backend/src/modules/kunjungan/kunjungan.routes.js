/**
 * Endpoint kunjungan:
 *   GET    /kunjungan                    daftar (default hari ini; filter jenis/unit/dokter/status/penjamin/q)
 *   GET    /kunjungan/ringkasan-hari-ini jumlah kunjungan hari ini per jenis & status
 *   GET    /kunjungan/dokter-tersedia    dokter praktik (RJ) / jaga (IGD) hari ini untuk wizard pendaftaran
 *   GET    /kunjungan/:id                detail lengkap
 *   POST   /kunjungan                    daftarkan kunjungan RJ / IGD
 *   PATCH  /kunjungan/:id                ubah data administrasi (penjamin, SEP, rujukan, dokter, unit)
 *   POST   /kunjungan/:id/mulai          mulai dilayani (DILAYANI)
 *   POST   /kunjungan/:id/pulang         selesai / pulang (SELESAI)
 *   POST   /kunjungan/:id/batal          batalkan (dengan alasan)
 *   GET    /kunjungan/:id/multi-penjamin urutan penjamin (COB) + plafon bawaan
 *   PUT    /kunjungan/:id/multi-penjamin { penjamin: [...], alasan } — lihat kunjungan.cob.js
 */
import { isUnitRestricted } from './kunjungan.helpers.js';
import { maskPribadi } from '../../core/mask.js';
import { guardKunjungan } from './kunjungan.helpers.js';
import { Router } from 'express';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { daftarSchema, pulangSchema, batalSchema, ubahSchema, listQuerySchema } from './kunjungan.schema.js';
import * as service from './kunjungan.service.js';
import { riwayatJaminan } from './kunjungan.penjamin.js';
import { z } from 'zod';
import { zx } from '../../core/crud.js';
import { getCob, simpanCob } from './kunjungan.cob.js';
import { dokterTersedia } from './kunjungan.dokter.js';

export const kunjunganRouter = Router();
kunjunganRouter.use(requireAuth);

/** Izin baca: petugas pendaftaran maupun tenaga medis di unit pelayanan. */
const BACA = ['pendaftaran.lihat', 'rawat_jalan.lihat', 'igd.lihat', 'rawat_inap.lihat', 'rme.lihat', 'kasir.lihat'];
const LAYANI = ['rawat_jalan.layani', 'igd.layani', 'rawat_inap.layani'];

kunjunganRouter.get('/', requirePermission(...BACA), validate({ query: listQuerySchema }), async (req, res) => {
  // KEAMANAN: pengguna yang dibatasi unit hanya melihat kunjungan unitnya.
  const scope = isUnitRestricted(req.user) ? { unitIdsScope: req.user.unitIds.map(Number) } : {};
  const { rows, meta } = await service.list({ ...req.validQuery, ...scope });
  return ok(res, maskPribadi(rows, req.user), meta);
});

kunjunganRouter.get('/ringkasan-hari-ini', requirePermission(...BACA, 'dashboard.lihat'), async (req, res) => {
  // ?tanggal=YYYY-MM-DD (opsional) — chip ringkasan di daftar kunjungan mengikuti tanggal yang sedang dilihat.
  const tanggal = typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal) ? req.query.tanggal : undefined;
  return ok(res, await service.ringkasanHariIni(tanggal));
});

// Dokter yang praktik / jaga hari ini untuk pemilih dokter di wizard pendaftaran (lihat kunjungan.dokter.js).
// Didaftarkan SEBELUM '/:id' agar tidak tertangkap sebagai id.
const dokterTersediaQuery = z.object({ jenis: z.enum(['RJ', 'IGD'], { error: 'Jenis harus RJ atau IGD' }).default('RJ') });
kunjunganRouter.get('/dokter-tersedia', requirePermission('pendaftaran.tambah', 'pendaftaran.ubah'), validate({ query: dokterTersediaQuery }), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return ok(res, await dokterTersedia(req.validQuery));
});

kunjunganRouter.get('/:id', requirePermission(...BACA), guardKunjungan('id'), async (req, res) => {
  return ok(res, await service.getById(paramId(req)));
});

kunjunganRouter.post('/', requirePermission('pendaftaran.tambah'), validate({ body: daftarSchema }), async (req, res) => {
  const r = await service.daftar(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'kunjungan', entitasId: r.id, data: { no_registrasi: r.no_registrasi, jenis: req.body.jenis, unit_id: req.body.unit_id } });
  return created(res, { ...(await service.getById(r.id)), antrean: r.antrean });
});

// KEAMANAN: aksi tulis juga tunduk pada pembatasan unit & pasien rahasia (sama dengan GET /:id).
kunjunganRouter.patch('/:id', requirePermission('pendaftaran.ubah'), guardKunjungan('id'), validate({ body: ubahSchema }), async (req, res) => {
  const id = paramId(req);
  const k = await service.ubah(id, req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: id, data: { ...req.body, ...(k.perubahan_jaminan ? { perubahan_jaminan: k.perubahan_jaminan } : {}) } });
  return ok(res, k);
});

// Riwayat perubahan penjamin / hak kelas / SEP (append-only) — dialog "Ubah Penjamin".
kunjunganRouter.get('/:id/riwayat-penjamin', requirePermission(...BACA), guardKunjungan('id'), async (req, res) => {
  return ok(res, await riwayatJaminan(paramId(req)));
});

kunjunganRouter.post('/:id/mulai', requirePermission(...LAYANI), guardKunjungan('id'), async (req, res) => {
  const id = paramId(req);
  await service.mulai(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: id, data: { status: 'DILAYANI' } });
  return ok(res, await service.getById(id));
});

kunjunganRouter.post('/:id/pulang', requirePermission(...LAYANI), guardKunjungan('id'), validate({ body: pulangSchema }), async (req, res) => {
  const id = paramId(req);
  await service.pulang(id, req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: id, data: { status: 'SELESAI', ...req.body } });
  return ok(res, await service.getById(id));
});

kunjunganRouter.post('/:id/batal', requirePermission('pendaftaran.batal'), guardKunjungan('id'), validate({ body: batalSchema }), async (req, res) => {
  const id = paramId(req);
  await service.batal(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await service.getById(id));
});

// ---- Multi-penjamin / COB berjenjang (N2-03) — lihat kunjungan.cob.js ----------------------
const cobSchema = z.object({
  penjamin: z
    .array(
      z.object({
        penjamin_id: zx.id('Penjamin wajib dipilih'),
        kasus_id: zx.optId(),
        // undefined = plafon bawaan penjamin; null = tanpa plafon
        plafon: zx.optNum(z.number().min(0, 'Tidak boleh negatif').max(999_999_999_999)),
        kecuali_selisih_kelas: zx.bool().optional(),
        no_jaminan: zx.optStr(60),
        tanggal_jaminan: zx.optDate(),
        keterangan: zx.optStr(255),
      }),
    )
    .max(9),
  alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(5, 'Alasan minimal 5 karakter').max(255),
});
kunjunganRouter.get('/:id/multi-penjamin', requirePermission(...BACA, 'penjaminan.lihat'), guardKunjungan('id'), async (req, res) => ok(res, await getCob(paramId(req))));
kunjunganRouter.put('/:id/multi-penjamin', requirePermission('pendaftaran.ubah', 'penjaminan.kelola'), guardKunjungan('id'), validate({ body: cobSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await simpanCob(id, req.body, req.user.id);
  if (r.berubah) await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan_penjamin_cob', entitasId: id, data: { sebelum: r.sebelum, sesudah: r.sesudah, alasan: req.body.alasan, riwayat_id: r.riwayat_id } });
  return ok(res, await getCob(id));
});
