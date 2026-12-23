/**
 * Endpoint pasien:
 *   GET    /pasien?q=...            cari pasien (No. RM / NIK / BPJS / nama / tgl lahir)
 *   GET    /pasien/:id              detail
 *   GET    /pasien/:id/riwayat      riwayat kunjungan
 *   POST   /pasien                  daftarkan pasien baru (No. RM otomatis)
 *   PATCH  /pasien/:id              ubah data
 *   DELETE /pasien/:id              hapus (hanya jika belum pernah berkunjung)
 */
import { maskPribadi } from '../../core/mask.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { pasienSchema, pasienUpdateSchema, pasienQuerySchema } from './pasien.schema.js';
import * as service from './pasien.service.js';
import { parseNik } from '../../core/standar/index.js';

export const pasienRouter = Router();
pasienRouter.use(requireAuth);

pasienRouter.get('/', requirePermission('pasien.lihat', 'pendaftaran.lihat'), validate({ query: pasienQuerySchema }), async (req, res) => {
  const { rows, meta } = await service.list(req.validQuery);
  // KEAMANAN: samarkan NIK/HP/alamat bagi yang tidak berhak (UU PDP).
  return ok(res, maskPribadi(rows, req.user), meta);
});

/**
 * GET /pasien/options?q=  → format { value, label } untuk <Combobox>.
 * Minimal 2 karakter agar tidak memuat seluruh data pasien.
 * (Harus didaftarkan SEBELUM '/:id' supaya "options" tidak dianggap ID.)
 */
pasienRouter.get('/options', requirePermission('pasien.lihat', 'pendaftaran.lihat', 'rme.lihat', 'farmasi.lihat', 'surat.lihat'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) return ok(res, []);
  const { rows } = await service.list({ q, limit: 15 }, { tanpaTotal: true });
  return ok(res, maskPribadi(rows, req.user).map((p) => ({ value: p.id, label: `${p.nama} — RM ${p.no_rm}`, ...p })));
});

/**
 * GET /pasien/cek-nik?nik=&tanggal_lahir=&jenis_kelamin=
 * Validasi struktur NIK + PERINGATAN (tgl lahir/JK tidak cocok, kode wilayah tidak ada di Kemendagri).
 * Tidak membuka data pasien lain (hanya menguraikan NIK yang dikirim).
 */
pasienRouter.get('/cek-nik', requirePermission('pasien.lihat', 'pendaftaran.lihat'), async (req, res) => {
  const nik = typeof req.query.nik === 'string' ? req.query.nik.replace(/\D/g, '').slice(0, 16) : '';
  const info = parseNik(nik);
  const peringatan = info.valid
    ? await service.peringatanPasien({ nik, tanggal_lahir: String(req.query.tanggal_lahir ?? '') || null, jenis_kelamin: String(req.query.jenis_kelamin ?? '') || null })
    : [];
  return ok(res, { ...info, peringatan });
});

pasienRouter.get('/:id', requirePermission('pasien.lihat', 'pendaftaran.lihat', 'rme.lihat'), async (req, res) => {
  // KEAMANAN: pasien rahasia + catat log akses data pasien.
  await assertAksesPasien(req.user, paramId(req), { req, sumber: 'Detail pasien' });
  return ok(res, await service.getById(paramId(req)));
});

// Dipakai juga oleh form surat & rujukan (memilih kunjungan terkait) dan halaman pendaftaran.
pasienRouter.get('/:id/riwayat', requirePermission('pasien.lihat', 'pendaftaran.lihat', 'rme.lihat', 'surat.tambah', 'rujukan.kelola'), async (req, res) => {
  await assertAksesPasien(req.user, paramId(req), { req, sumber: 'Riwayat kunjungan' }); // KEAMANAN
  return ok(res, await service.riwayat(paramId(req)));
});

pasienRouter.post('/', requirePermission('pasien.tambah'), validate({ body: pasienSchema }), async (req, res) => {
  const { id, no_rm } = await service.create(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'pasien', entitasId: id, data: { no_rm, nama: req.body.nama } });
  // Standar data: peringatan (tidak memblokir) mis. NIK tidak cocok dengan tanggal lahir/JK.
  const row = await service.getById(id);
  return created(res, { ...row, peringatan_standar: await service.peringatanPasien(row) });
});

pasienRouter.patch('/:id', requirePermission('pasien.ubah'), validate({ body: pasienUpdateSchema }), async (req, res) => {
  const id = paramId(req);
  await assertAksesPasien(req.user, id, { req, aksi: 'TULIS', sumber: 'Ubah data pasien' }); // KEAMANAN: pasien rahasia
  await service.update(id, req.body, { userId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'pasien', entitasId: id, data: req.body });
  const row = await service.getById(id);
  return ok(res, { ...row, peringatan_standar: await service.peringatanPasien(row) });
});

pasienRouter.delete('/:id', requirePermission('pasien.hapus'), async (req, res) => {
  const id = paramId(req);
  await service.remove(id);
  await audit(req, { aksi: 'DELETE', entitas: 'pasien', entitasId: id });
  return ok(res, { id });
});
