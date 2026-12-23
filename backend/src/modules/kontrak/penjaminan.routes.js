/**
 * PENJAMINAN LANJUTAN — /api/v1/kontrak/penjaminan  (dipasang di kontrak/module.js)
 *
 *  JKN TERTUNDA (N1-09, SE Dirjen Keslan HK.02.02/D/539/2026)
 *   GET   /jkn-tertunda?status=&dari=&sampai=&jatuh_tempo=&q=   daftar / laporan kasus
 *   GET   /jkn-tertunda/ringkasan                               pengingat batas 3 bulan
 *   GET   /jkn-tertunda/kunjungan/:kid                          data JKN tertunda sebuah kunjungan (atau null)
 *   GET   /jkn-tertunda/:id
 *   POST  /jkn-tertunda                                         catat (kunjungan_id, tanggal_nonaktif, ...)
 *   PATCH /jkn-tertunda/:id                                     ubah data administrasi
 *   POST  /jkn-tertunda/:id/surat                               terbitkan No. surat keterangan untuk Dinsos
 *   GET   /jkn-tertunda/:id/surat                               data cetak surat
 *   POST  /jkn-tertunda/:id/aktif                               kepesertaan aktif kembali { tanggal_aktif }
 *   POST  /jkn-tertunda/:id/konversi                            ganti penjamin → JKN (+ data SEP backdate)
 *   POST  /jkn-tertunda/:id/tutup                               { status: TIDAK_AKTIF|BATAL, alasan }
 *
 *  KASUS KLL / KECELAKAAN KERJA (N2-03, N2-04)
 *   GET   /kasus?jenis=&status=&jatuh_tempo=&q=&pasien_id=   GET /kasus/ringkasan   GET /kasus/opsi?pasien_id=
 *   GET   /kasus/:id   POST /kasus   PATCH /kasus/:id
 *
 *  PLAFON BAWAAN MULTI-PENJAMIN (N2-03)
 *   GET   /plafon-cob   PUT /plafon-cob { items: [{ penjamin_id, jenis_kasus, plafon, keterangan }] }
 *
 *  ALAT BANTU KESEHATAN NON-INA-CBG (N2-06)
 *   GET   /alat-bantu/jenis[?semua=1]   POST /alat-bantu/jenis   PUT /alat-bantu/jenis/:id
 *   GET   /alat-bantu/pengaturan   PUT /alat-bantu/pengaturan   POST /alat-bantu/pengaturan/penjamin-khusus
 *   GET   /alat-bantu?status=&jenis_id=&dari=&sampai=&q=   GET /alat-bantu/pratinjau   GET /alat-bantu/riwayat/:pasienId
 *   GET   /alat-bantu/:id   POST /alat-bantu   POST /alat-bantu/:id/serahkan | /tolak | /batal
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { maskPribadi } from '../../core/mask.js';
import { BadRequest, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { assertAksesKunjungan, assertAksesPasien, guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import * as jkn from './jkn-tertunda.service.js';
import * as kasus from './kasus.service.js';
import * as ab from './alat-bantu.service.js';

// Surat jaminan / GL / laporan tahap I / laporan polisi (pindaian) & bukti status peserta.
registerLampiranEntitas('penjaminan_kasus', { lihat: ['penjaminan.lihat'], tulis: ['penjaminan.kelola'], tipe: ['image', 'pdf'] });
registerLampiranEntitas('jkn_tertunda', { lihat: ['penjaminan.lihat'], tulis: ['penjaminan.kelola'], tipe: ['image', 'pdf'] });

export const penjaminanRouter = Router();

const LIHAT = ['penjaminan.lihat', 'penjaminan.kelola'];
const KELOLA = 'penjaminan.kelola';
const ALAT = 'penjaminan.alat_bantu';
const alasanSchema = z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(5, 'Alasan minimal 5 karakter').max(255) });

/** Akses data per kunjungan (pembatasan unit, pasien rahasia, log akses RM). */
async function aksesKunjungan(req, kunjunganId, aksi) {
  const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) throw NotFound('Kunjungan');
  await assertAksesKunjungan(req.user, k, { aksi, req });
  return k;
}
const guardDari = (tabel) =>
  guardKunjungan('id', { resolve: async (req) => (await queryOne(`SELECT kunjungan_id FROM ${tabel} WHERE id = ?`, [Number(req.params.id)]))?.kunjungan_id });

// =============================================================================
// JKN TERTUNDA
// =============================================================================
const jknCreateSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  // No. kartu JKN (13 digit) atau NIK (16 digit, dicarikan No. kartunya); spasi/tanda hubung dibuang.
  no_kartu: z.preprocess(
    (v) => (typeof v === 'string' ? v.replace(/[\s.\-]/g, '') || undefined : v),
    z.string().regex(/^(\d{13}|\d{16})$/, 'Isi No. kartu JKN (13 digit) atau NIK (16 digit)').optional(),
  ),
  tanggal_nonaktif: zx.date('Tanggal nonaktif wajib diisi (YYYY-MM-DD)'),
  jenis_peserta: zx.optStr(80),
  keterangan_status: zx.optStr(150),
  dinsos_tujuan: zx.optStr(150),
  catatan: zx.optStr(500),
});
const jknUbahSchema = partialUpdate(jknCreateSchema.omit({ kunjungan_id: true, no_kartu: true }));

penjaminanRouter.get('/jkn-tertunda', requirePermission(...LIHAT, 'kasir.lihat'), async (req, res) => {
  const { rows, meta } = await jkn.list(req.query);
  return ok(res, maskPribadi(rows, req.user), meta);
});
penjaminanRouter.get('/jkn-tertunda/ringkasan', requirePermission(...LIHAT, 'kasir.lihat'), async (_req, res) => ok(res, await jkn.ringkasan()));
penjaminanRouter.get('/jkn-tertunda/kunjungan/:kid', requirePermission(...LIHAT, 'kasir.lihat', 'pendaftaran.lihat'), guardKunjungan('kid'), async (req, res) =>
  ok(res, await jkn.byKunjungan(paramId(req, 'kid'))),
);
penjaminanRouter.get('/jkn-tertunda/:id', requirePermission(...LIHAT, 'kasir.lihat'), guardDari('jkn_tertunda'), async (req, res) => ok(res, await jkn.get(paramId(req))));

penjaminanRouter.post('/jkn-tertunda', requirePermission(KELOLA), validate({ body: jknCreateSchema }), async (req, res) => {
  await aksesKunjungan(req, req.body.kunjungan_id, 'TULIS');
  const r = await jkn.create(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'jkn_tertunda', entitasId: r.id, data: { ...req.body, batas_layanan: r.batas_layanan } });
  return created(res, r);
});
penjaminanRouter.patch('/jkn-tertunda/:id', requirePermission(KELOLA), guardDari('jkn_tertunda'), validate({ body: jknUbahSchema }), async (req, res) => {
  const r = await jkn.update(paramId(req), req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'jkn_tertunda', entitasId: r.id, data: req.body });
  return ok(res, r);
});
penjaminanRouter.post('/jkn-tertunda/:id/surat', requirePermission(KELOLA), guardDari('jkn_tertunda'), validate({ body: z.object({ dinsos_tujuan: zx.optStr(150) }).default({}) }), async (req, res) => {
  const r = await jkn.terbitkanSurat(paramId(req), req.body ?? {}, req.user.id);
  if (r.baru) await audit(req, { aksi: 'CREATE', entitas: 'jkn_tertunda_surat', entitasId: r.id, data: { surat_no: r.surat_no, dinsos_tujuan: r.dinsos_tujuan } });
  return ok(res, r);
});
// Data cetak surat — identitas lengkap (NIK, No. kartu) wajib tampil pada surat resmi; akses tercatat (CETAK).
penjaminanRouter.get('/jkn-tertunda/:id/surat', requirePermission(...LIHAT), guardKunjungan('id', {
  aksi: 'CETAK',
  resolve: async (req) => (await queryOne('SELECT kunjungan_id FROM jkn_tertunda WHERE id = ?', [Number(req.params.id)]))?.kunjungan_id,
}), async (req, res) => ok(res, await jkn.dataSurat(paramId(req))));
penjaminanRouter.post('/jkn-tertunda/:id/aktif', requirePermission(KELOLA), guardDari('jkn_tertunda'), validate({ body: z.object({ tanggal_aktif: zx.date('Tanggal aktif wajib diisi') }) }), async (req, res) => {
  const r = await jkn.tandaiAktif(paramId(req), req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'jkn_tertunda', entitasId: r.id, data: { status: 'AKTIF_KEMBALI', tanggal_aktif: req.body.tanggal_aktif } });
  return ok(res, r);
});
penjaminanRouter.post(
  '/jkn-tertunda/:id/konversi',
  requirePermission(KELOLA),
  guardDari('jkn_tertunda'),
  validate({ body: z.object({ penjamin_id: zx.optId(), kelas_hak_id: zx.optId(), alasan: zx.optStr(255) }).default({}) }),
  async (req, res) => {
    // Konversi = ubah penjamin kunjungan → wajib juga berhak mengubah data pendaftaran.
    if (!hasPermission(req.user.izin, 'pendaftaran.ubah')) throw Forbidden('Konversi ke JKN mengubah penjamin kunjungan — memerlukan izin ubah pendaftaran');
    const r = await jkn.konversi(paramId(req), req.body ?? {}, req.user.id);
    await audit(req, { aksi: 'UPDATE', entitas: 'jkn_tertunda', entitasId: r.data.id, data: { status: 'DIKONVERSI', kunjungan_id: r.data.kunjungan_id, perubahan_jaminan: r.perubahan_jaminan } });
    return ok(res, r);
  },
);
penjaminanRouter.post(
  '/jkn-tertunda/:id/tutup',
  requirePermission(KELOLA),
  guardDari('jkn_tertunda'),
  validate({ body: alasanSchema.extend({ status: z.enum(['TIDAK_AKTIF', 'BATAL'], { error: 'Pilih status penutupan' }) }) }),
  async (req, res) => {
    const r = await jkn.tutup(paramId(req), req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'jkn_tertunda', entitasId: r.id, data: req.body });
    return ok(res, r);
  },
);

// =============================================================================
// KASUS KLL / KECELAKAAN KERJA
// =============================================================================
const kasusSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  kunjungan_id: zx.optId(),
  jenis: z.enum(['KLL', 'KK', 'KLL_KK'], { error: 'Jenis kasus wajib dipilih' }),
  tanggal_kejadian: zx.date('Tanggal kejadian wajib diisi'),
  lokasi: zx.optStr(255),
  kronologi: zx.optStr(1000),
  no_lp: zx.optStr(60),
  tanggal_lp: zx.optDate(),
  instansi_polisi: zx.optStr(150),
  no_gl_jr: zx.optStr(60),
  tanggal_gl_jr: zx.optDate(),
  program_kk: z.preprocess((v) => (v === '' ? null : v), z.enum(['BPJS_TK', 'TASPEN', 'ASABRI']).nullable().optional()),
  nama_perusahaan: zx.optStr(150),
  alamat_perusahaan: zx.optStr(255),
  no_kepesertaan: zx.optStr(40),
  no_laporan_tahap1: zx.optStr(60),
  tanggal_laporan_tahap1: zx.optDate(),
  no_surat_jaminan: zx.optStr(60),
  tanggal_surat_jaminan: zx.optDate(),
  tenggat_klaim: zx.optDate(),
  status: z.enum(['AKTIF', 'KLAIM_DIAJUKAN', 'SELESAI', 'DITOLAK', 'BATAL']).optional(),
  catatan: zx.optStr(500),
});

penjaminanRouter.get('/kasus', requirePermission(...LIHAT), async (req, res) => {
  const { rows, meta } = await kasus.list(req.query);
  return ok(res, maskPribadi(rows, req.user), meta);
});
penjaminanRouter.get('/kasus/ringkasan', requirePermission(...LIHAT), async (_req, res) => ok(res, await kasus.ringkasan()));
penjaminanRouter.get('/kasus/opsi', requirePermission(...LIHAT, 'pendaftaran.ubah'), async (req, res) => {
  const pid = Number(req.query.pasien_id);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw BadRequest('pasien_id wajib');
  return ok(res, await kasus.opsiPasien(pid));
});
penjaminanRouter.get('/kasus/:id', requirePermission(...LIHAT), async (req, res) => {
  const r = await kasus.get(paramId(req));
  await assertAksesPasien(req.user, r.pasien_id, { req });
  return ok(res, r);
});
penjaminanRouter.post('/kasus', requirePermission(KELOLA), validate({ body: kasusSchema }), async (req, res) => {
  await assertAksesPasien(req.user, req.body.pasien_id, { aksi: 'TULIS', req });
  const r = await kasus.create(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'penjaminan_kasus', entitasId: r.id, data: { ...req.body, no_kasus: r.no_kasus, tenggat_klaim: r.tenggat_klaim } });
  return created(res, r);
});
penjaminanRouter.patch('/kasus/:id', requirePermission(KELOLA), validate({ body: partialUpdate(kasusSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await kasus.get(id);
  await assertAksesPasien(req.user, lama.pasien_id, { aksi: 'TULIS', req });
  if (req.body.pasien_id) await assertAksesPasien(req.user, req.body.pasien_id, { aksi: 'TULIS', req });
  const r = await kasus.update(id, req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'penjaminan_kasus', entitasId: id, data: { perubahan: req.body, sebelum: r.sebelum } });
  return ok(res, r.sesudah);
});

// =============================================================================
// PLAFON BAWAAN MULTI-PENJAMIN
// =============================================================================
penjaminanRouter.get('/plafon-cob', requirePermission(...LIHAT, 'penjamin.kontrak', 'pendaftaran.ubah'), async (_req, res) =>
  ok(res, await query('SELECT c.*, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis FROM penjamin_plafon_cob c JOIN penjamin pj ON pj.id = c.penjamin_id ORDER BY pj.nama, c.jenis_kasus')),
);
const plafonCobSchema = z.object({
  items: z
    .array(z.object({ penjamin_id: zx.id('Penjamin wajib dipilih'), jenis_kasus: z.enum(['KLL', 'KK', 'LAINNYA']), plafon: zx.money(), keterangan: zx.optStr(255) }))
    .max(100)
    .refine((a) => new Set(a.map((x) => `${x.penjamin_id}|${x.jenis_kasus}`)).size === a.length, 'Satu penjamin & jenis kasus hanya boleh satu baris'),
});
penjaminanRouter.put('/plafon-cob', requirePermission('penjamin.kontrak', KELOLA), validate({ body: plafonCobSchema }), async (req, res) => {
  const ids = [...new Set(req.body.items.map((i) => i.penjamin_id))];
  if (ids.length) {
    const ada = await query('SELECT id FROM penjamin WHERE id IN (?) AND deleted_at IS NULL', [ids]);
    if (ada.length !== ids.length) throw BadRequest('Ada penjamin yang tidak ditemukan');
  }
  await transaction(async (conn) => {
    await query('DELETE FROM penjamin_plafon_cob', [], conn);
    for (const it of req.body.items) {
      await query('INSERT INTO penjamin_plafon_cob (penjamin_id, jenis_kasus, plafon, keterangan, updated_by) VALUES (?, ?, ?, ?, ?)', [it.penjamin_id, it.jenis_kasus, it.plafon, it.keterangan ?? null, req.user.id], conn);
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'penjamin_plafon_cob', data: req.body });
  return ok(res, req.body.items);
});

// =============================================================================
// ALAT BANTU KESEHATAN
// =============================================================================
const plafonKelas = z.object({ 1: zx.optNum(z.number().min(0).max(999_999_999)), 2: zx.optNum(z.number().min(0).max(999_999_999)), 3: zx.optNum(z.number().min(0).max(999_999_999)) });
const jenisSchema = z.object({
  kode: z.string({ error: 'Kode wajib diisi' }).trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, 'Kode 2–20 huruf besar/angka'),
  nama: zx.str(120, 'Nama wajib diisi'),
  kategori: z.enum(ab.KATEGORI, { error: 'Kategori wajib dipilih' }),
  frekuensi_bulan: zx.num(z.number().int('Harus bilangan bulat').min(1, 'Minimal 1 bulan').max(240, 'Maksimal 240 bulan')),
  syarat_resep_spesialis: zx.bool().default(true),
  spesialis_syarat: zx.optStr(150),
  syarat_lain: zx.optStr(500),
  aktif: zx.bool().default(true),
  plafon: plafonKelas.refine((p) => [p[1], p[2], p[3]].some((v) => v != null), 'Isi plafon minimal satu kelas'),
});
penjaminanRouter.get('/alat-bantu/jenis', requirePermission(...LIHAT, ALAT), async (req, res) => ok(res, await ab.daftarJenis({ semua: req.query.semua === '1' })));
penjaminanRouter.post('/alat-bantu/jenis', requirePermission(ALAT), validate({ body: jenisSchema }), async (req, res) => {
  const id = await ab.simpanJenis(null, req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'alat_bantu_jenis', entitasId: id, data: req.body });
  return created(res, (await ab.daftarJenis({ semua: true })).find((j) => j.id === id));
});
penjaminanRouter.put('/alat-bantu/jenis/:id', requirePermission(ALAT), validate({ body: jenisSchema }), async (req, res) => {
  const id = paramId(req);
  await ab.simpanJenis(id, req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'alat_bantu_jenis', entitasId: id, data: req.body });
  return ok(res, (await ab.daftarJenis({ semua: true })).find((j) => j.id === id));
});
penjaminanRouter.get('/alat-bantu/pengaturan', requirePermission(...LIHAT, ALAT), async (_req, res) => ok(res, await ab.getPengaturan()));
penjaminanRouter.put('/alat-bantu/pengaturan', requirePermission(ALAT), validate({ body: z.object({ penjamin_id: zx.id('Penjamin wajib dipilih') }) }), async (req, res) => {
  const r = await ab.setPengaturan(req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'alat_bantu_pengaturan', entitasId: 1, data: req.body });
  return ok(res, r);
});
penjaminanRouter.post('/alat-bantu/pengaturan/penjamin-khusus', requirePermission(ALAT), async (req, res) => {
  const r = await ab.buatPenjaminKhusus(req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'alat_bantu_pengaturan', entitasId: 1, data: { penjamin_id: r.penjamin_id, penjamin_khusus: true } });
  return ok(res, r);
});

penjaminanRouter.get('/alat-bantu', requirePermission(...LIHAT, ALAT), async (req, res) => {
  const { rows, meta } = await ab.list(req.query);
  return ok(res, maskPribadi(rows, req.user), meta);
});
const pratinjauSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  jenis_id: zx.id('Jenis alat wajib dipilih'),
  kelas_hak: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['1', '2', '3']).optional()),
  harga: zx.optNum(z.number().min(0).max(999_999_999)),
  tanggal_resep: zx.optDate(),
});
penjaminanRouter.get('/alat-bantu/pratinjau', requirePermission(ALAT), validate({ query: pratinjauSchema }), async (req, res) => {
  const q = req.validQuery ?? req.query;
  await aksesKunjungan(req, q.kunjungan_id, 'BACA');
  return ok(res, await ab.pratinjau(q));
});
penjaminanRouter.get('/alat-bantu/riwayat/:pasienId', requirePermission(...LIHAT, ALAT), async (req, res) => {
  const pid = paramId(req, 'pasienId');
  await assertAksesPasien(req.user, pid, { req });
  return ok(res, await ab.riwayatPasien(pid));
});
penjaminanRouter.get('/alat-bantu/:id', requirePermission(...LIHAT, ALAT), guardDari('alat_bantu_klaim'), async (req, res) => ok(res, await ab.get(paramId(req))));

const klaimSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  jenis_id: zx.id('Jenis alat wajib dipilih'),
  kelas_hak: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['1', '2', '3']).optional()),
  dokter_peresep_id: zx.optId(),
  tanggal_resep: zx.date('Tanggal resep wajib diisi'),
  spesifikasi: zx.optStr(500),
  harga: zx.num(z.number().positive('Harga harus lebih dari 0').max(999_999_999), 'Harga wajib diisi'),
});
penjaminanRouter.post('/alat-bantu', requirePermission(ALAT), validate({ body: klaimSchema }), async (req, res) => {
  await aksesKunjungan(req, req.body.kunjungan_id, 'TULIS');
  const r = await ab.create(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'alat_bantu_klaim', entitasId: r.id, data: { ...req.body, no_klaim: r.no_klaim, nilai_klaim: r.nilai_klaim, selisih_pasien: r.selisih_pasien, tagihan_id: r.tagihan_id } });
  return created(res, r);
});
penjaminanRouter.post('/alat-bantu/:id/serahkan', requirePermission(ALAT), guardDari('alat_bantu_klaim'), validate({ body: z.object({ tanggal_serah: zx.date('Tanggal serah wajib diisi') }) }), async (req, res) => {
  const r = await ab.serahkan(paramId(req), req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'alat_bantu_klaim', entitasId: r.id, data: { status: 'DISERAHKAN', tanggal_serah: req.body.tanggal_serah } });
  return ok(res, r);
});
penjaminanRouter.post('/alat-bantu/:id/tolak', requirePermission(ALAT), guardDari('alat_bantu_klaim'), validate({ body: alasanSchema }), async (req, res) => {
  const r = await ab.tolak(paramId(req), req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'alat_bantu_klaim', entitasId: r.id, data: { status: 'DITOLAK', alasan: req.body.alasan } });
  return ok(res, r);
});
penjaminanRouter.post('/alat-bantu/:id/batal', requirePermission(ALAT), guardDari('alat_bantu_klaim'), validate({ body: alasanSchema }), async (req, res) => {
  const r = await ab.batal(paramId(req), req.body.alasan, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'alat_bantu_klaim', entitasId: r.id, data: { status: 'BATAL', alasan: req.body.alasan, tagihan_id: r.tagihan_id } });
  return ok(res, r);
});
