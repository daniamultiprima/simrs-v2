/**
 * DOKUMENTASI CEPAT (N2-28) — /api/v1/dokumentasi-cepat
 *
 * Templat & teks cepat CPPT (pribadi / unit):
 *   GET    /placeholder                         daftar placeholder aman {{...}}
 *   GET    /templat?jenis&lingkup&unit_id&q&aktif   kelola: pribadi saya + unit (boleh_ubah)
 *   GET    /templat/:id
 *   POST   /templat                             { jenis, lingkup, unit_id?, nama, singkatan?, profesi?, S/O/A/P/instruksi | isi, aktif }
 *   PATCH  /templat/:id                         (pemilik / pengelola unit)
 *   DELETE /templat/:id                         hapus lunak
 *   GET    /kunjungan/:kid/templat              templat aktif yang boleh dipakai pada kunjungan ini
 *   POST   /templat/:id/terapkan                { kunjungan_id } → teks dengan placeholder terisi
 * Salin-maju CPPT:
 *   GET    /kunjungan/:kid/cppt-sumber?penulis=saya   CPPT terakhir pasien (kunjungan ini & sebelumnya)
 *          → dipakai untuk mengisi form; penyimpanan tetap POST /rme/kunjungan/:kid/cppt
 *            dengan `disalin_dari_id` (+ `konfirmasi_salin` bila isi masih identik) — lihat rme/cppt.js.
 * Resep favorit & resep ulang (hanya MENGISI formulir; kirim tetap POST /farmasi/resep):
 *   GET    /resep-favorit                       milik saya (+ item & status obat)
 *   GET    /resep-favorit/:id
 *   POST   /resep-favorit                       { nama, catatan?, items[] }
 *   PATCH  /resep-favorit/:id
 *   DELETE /resep-favorit/:id
 *   POST   /resep-favorit/:id/pakai             catat pemakaian → item terbaru (obat nonaktif ditandai)
 *   GET    /kunjungan/:kid/resep-sebelumnya     resep pasien (kunjungan ini & sebelumnya) untuk resep ulang
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { hasPermission } from '../../config/permissions.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { PLACEHOLDER } from './placeholder.js';
import { sidikSoap } from './sidik.js';
import * as T from './templat.service.js';
import * as F from './resep-favorit.service.js';

const router = Router();
router.use(requireAuth);

const TULIS_CPPT = requirePermission('rme.tulis');
const TEMPLAT_AKSES = requirePermission('rme.tulis', T.IZIN_KELOLA_UNIT);
const RESEP = requirePermission('farmasi.resep');

// ---------------------------------------------------------------------------------------------
// Skema
// ---------------------------------------------------------------------------------------------
const teks = (max) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max, `Maksimal ${max} karakter`).nullable().optional());

const templatBase = z.object({
  jenis: z.enum(['TEMPLAT', 'TEKS_CEPAT'], { error: 'Jenis tidak valid' }).default('TEMPLAT'),
  lingkup: z.enum(['PRIBADI', 'UNIT'], { error: 'Pilih lingkup pribadi atau unit' }),
  unit_id: zx.optId(),
  nama: zx.str(100, 'Nama templat wajib diisi'),
  singkatan: z.preprocess(
    (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toLowerCase()) : v),
    z.string().regex(/^[a-z0-9_-]{2,30}$/, 'Kata kunci 2–30 karakter: huruf kecil, angka, - atau _').nullable().optional(),
  ),
  profesi: z.preprocess((v) => (v === '' ? null : v), z.enum(['DOKTER', 'PERAWAT', 'BIDAN', 'GIZI', 'APOTEKER', 'FISIOTERAPIS', 'LAINNYA']).nullable().optional()),
  subjective: teks(5000),
  objective: teks(5000),
  assessment: teks(5000),
  plan: teks(5000),
  instruksi: teks(5000),
  isi: teks(2000),
  aktif: zx.bool().default(true),
});
const templatPatch = partialUpdate(templatBase.omit({ jenis: true, lingkup: true, unit_id: true }));

const listTemplatQuery = z.object({
  jenis: z.enum(['TEMPLAT', 'TEKS_CEPAT']).optional(),
  lingkup: z.enum(['PRIBADI', 'UNIT']).optional(),
  unit_id: zx.optId(),
  q: z.string().trim().max(100).optional(),
  aktif: zx.bool().optional(),
});

const favItem = z.object({
  barang_id: zx.id('Obat wajib dipilih'),
  qty: zx.num(z.number().positive('Jumlah harus lebih dari 0').max(10_000), 'Jumlah wajib diisi'),
  signa: zx.str(100, 'Aturan pakai wajib diisi'),
  rute: zx.optStr(30),
  catatan: zx.optStr(255),
  racikan_grup: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^R\d{1,2}$/, 'Kode racikan R1, R2, ...').nullable().optional()),
  racikan_nama: zx.optStr(100),
  racikan_jumlah: zx.optNum(z.number().int().positive().max(1000)),
});
const favBase = z.object({
  nama: zx.str(100, 'Nama resep favorit wajib diisi'),
  catatan: zx.optStr(400),
  items: z.array(favItem).min(1, 'Minimal satu obat').max(50, 'Maksimal 50 item'),
});
const favPatch = partialUpdate(favBase);

// ---------------------------------------------------------------------------------------------
// Templat & teks cepat CPPT
// ---------------------------------------------------------------------------------------------
router.get('/placeholder', TEMPLAT_AKSES, (_req, res) => ok(res, Object.entries(PLACEHOLDER).map(([kode, label]) => ({ kode, label, sintaks: `{{${kode}}}` }))));

router.get('/templat', TEMPLAT_AKSES, validate({ query: listTemplatQuery }), async (req, res) => ok(res, await T.daftarKelola(req.user, req.validQuery)));

router.get('/templat/:id', TEMPLAT_AKSES, async (req, res) => {
  const t = await T.getTemplat(paramId(req));
  // Templat pribadi orang lain → 404 (keberadaannya tidak dibocorkan). Templat unit: unit kerja saya.
  if (t.lingkup === 'PRIBADI' && Number(t.pemilik_id) !== Number(req.user.id)) throw NotFound('Templat');
  if (t.lingkup === 'UNIT' && isUnitRestricted(req.user) && !req.user.unitIds.map(Number).includes(Number(t.unit_id))) throw Forbidden('Templat unit lain');
  return ok(res, { ...t, boleh_ubah: T.bolehUbah(req.user, t) });
});

router.post('/templat', TEMPLAT_AKSES, validate({ body: templatBase }), async (req, res) => {
  const d = req.body;
  if (d.lingkup === 'PRIBADI') {
    if (!hasPermission(req.user.izin, 'rme.tulis')) throw Forbidden('Templat pribadi memerlukan izin menulis RME');
    d.unit_id = null;
  } else {
    if (!d.unit_id) throw ValidationError({ unit_id: 'Unit wajib dipilih untuk templat unit' });
    if (!T.bolehKelolaUnit(req.user, d.unit_id)) throw Forbidden('Anda tidak berwenang menyusun templat untuk unit ini');
    const u = await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [d.unit_id]);
    if (!u) throw ValidationError({ unit_id: 'Unit tidak ditemukan' });
  }
  if (d.jenis === 'TEMPLAT') d.isi = null;
  else for (const k of ['subjective', 'objective', 'assessment', 'plan', 'instruksi']) d[k] = null;
  T.validasiIsi(d);
  const pemilikId = d.lingkup === 'PRIBADI' ? req.user.id : null;
  const id = await transaction(async (conn) => {
    // Kunci baris pengguna/unit agar dua permintaan bersamaan tidak lolos pemeriksaan unik/batas bersama-sama.
    if (pemilikId) await queryOne('SELECT id FROM pengguna WHERE id = ? FOR UPDATE', [pemilikId], conn);
    else await queryOne('SELECT id FROM unit WHERE id = ? FOR UPDATE', [d.unit_id], conn);
    await T.assertBatas({ lingkup: d.lingkup, pemilik_id: pemilikId, unit_id: d.unit_id }, conn);
    if (d.jenis === 'TEKS_CEPAT') await T.assertSingkatanUnik({ lingkup: d.lingkup, pemilik_id: pemilikId, unit_id: d.unit_id, singkatan: d.singkatan }, conn);
    const r = await query(
      `INSERT INTO templat_cppt (jenis, lingkup, pemilik_id, unit_id, nama, singkatan, profesi, subjective, objective, assessment, plan, instruksi, isi, aktif, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [d.jenis, d.lingkup, pemilikId, d.lingkup === 'UNIT' ? d.unit_id : null, d.nama, d.jenis === 'TEKS_CEPAT' ? d.singkatan : null, d.profesi ?? null,
        d.subjective ?? null, d.objective ?? null, d.assessment ?? null, d.plan ?? null, d.instruksi ?? null, d.isi ?? null, d.aktif ? 1 : 0, req.user.id, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'templat_cppt', entitasId: id, data: { jenis: d.jenis, lingkup: d.lingkup, unit_id: d.unit_id ?? null, nama: d.nama } });
  return created(res, await T.getTemplat(id));
});

router.patch('/templat/:id', TEMPLAT_AKSES, validate({ body: templatPatch }), async (req, res) => {
  const id = paramId(req);
  const lama = await T.getTemplat(id);
  if (!T.bolehUbah(req.user, lama)) {
    if (lama.lingkup === 'PRIBADI') throw NotFound('Templat');
    throw Forbidden('Anda tidak berwenang mengubah templat unit ini');
  }
  const b = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  if (lama.jenis === 'TEMPLAT') delete b.isi;
  else for (const k of ['subjective', 'objective', 'assessment', 'plan', 'instruksi']) delete b[k];
  if (lama.jenis === 'TEMPLAT') delete b.singkatan;
  const gabung = { ...lama, ...b };
  T.validasiIsi(gabung);
  const cols = ['nama', 'singkatan', 'profesi', 'subjective', 'objective', 'assessment', 'plan', 'instruksi', 'isi', 'aktif'].filter((c) => b[c] !== undefined);
  if (cols.length) {
    await transaction(async (conn) => {
      if (b.singkatan !== undefined) await T.assertSingkatanUnik({ lingkup: lama.lingkup, pemilik_id: lama.pemilik_id, unit_id: lama.unit_id, singkatan: gabung.singkatan, kecualiId: id }, conn);
      await query(`UPDATE templat_cppt SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ? AND deleted_at IS NULL`, [
        ...cols.map((c) => (c === 'aktif' ? (b.aktif ? 1 : 0) : b[c])),
        req.user.id,
        id,
      ], conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'templat_cppt', entitasId: id, data: { sebelum: Object.fromEntries(cols.map((c) => [c, lama[c]])), sesudah: Object.fromEntries(cols.map((c) => [c, b[c]])) } });
  }
  const t = await T.getTemplat(id);
  return ok(res, { ...t, boleh_ubah: true });
});

router.delete('/templat/:id', TEMPLAT_AKSES, async (req, res) => {
  const id = paramId(req);
  const lama = await T.getTemplat(id);
  if (!T.bolehUbah(req.user, lama)) {
    if (lama.lingkup === 'PRIBADI') throw NotFound('Templat');
    throw Forbidden('Anda tidak berwenang menghapus templat unit ini');
  }
  await query('UPDATE templat_cppt SET deleted_at = NOW(), aktif = 0, updated_by = ? WHERE id = ? AND deleted_at IS NULL', [req.user.id, id]);
  await audit(req, { aksi: 'DELETE', entitas: 'templat_cppt', entitasId: id, data: { nama: lama.nama, lingkup: lama.lingkup } });
  return ok(res, { id });
});

router.get('/kunjungan/:kid/templat', TULIS_CPPT, async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  return ok(res, await T.daftarUntukKunjungan(req.user, k));
});

router.post('/templat/:id/terapkan', TULIS_CPPT, validate({ body: z.object({ kunjungan_id: zx.id('Kunjungan wajib dipilih') }) }), async (req, res) => {
  const k = await kunjunganAkses(req, req.body.kunjungan_id, 'TULIS');
  return ok(res, await T.terapkan(req.user, paramId(req), k));
});

// ---------------------------------------------------------------------------------------------
// Salin-maju CPPT
// ---------------------------------------------------------------------------------------------
router.get('/kunjungan/:kid/cppt-sumber', TULIS_CPPT, validate({ query: z.object({ penulis: z.enum(['saya', 'semua']).default('semua') }) }), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const where = ['kk.pasien_id = ?', 'c.deleted_at IS NULL', "kk.status <> 'BATAL'"];
  const params = [k.id, k.pasien_id];
  if (isUnitRestricted(req.user)) {
    // Kunjungan lain pasien ini hanya dari unit kerja pengguna (aturan akses kunjungan per unit).
    where.push('(kk.id = ? OR kk.unit_id IN (?))');
    params.push(k.id, req.user.unitIds.map(Number));
  }
  if (req.validQuery.penulis === 'saya') {
    if (!req.user.nakesId) return ok(res, []);
    where.push('c.penulis_id = ?');
    params.push(req.user.nakesId);
  }
  const rows = await query(
    `SELECT c.id, c.kunjungan_id, c.waktu, c.profesi, c.subjective, c.objective, c.assessment, c.plan, c.instruksi, c.is_verified, c.tbak,
            ${NAMA_NAKES_SQL('pn')} AS penulis_nama, kk.no_registrasi, kk.jenis AS kunjungan_jenis, u.nama AS unit_nama, (kk.id = ?) AS kunjungan_ini
       FROM cppt c JOIN kunjungan kk ON kk.id = c.kunjungan_id JOIN unit u ON u.id = kk.unit_id JOIN nakes pn ON pn.id = c.penulis_id
      WHERE ${where.join(' AND ')} ORDER BY c.waktu DESC, c.id DESC LIMIT 20`,
    params,
  );
  return ok(res, rows.map((r) => ({ ...r, kunjungan_ini: Boolean(Number(r.kunjungan_ini)), sidik: sidikSoap(r) })));
});

// ---------------------------------------------------------------------------------------------
// Resep favorit & resep ulang
// ---------------------------------------------------------------------------------------------
router.get('/resep-favorit', RESEP, async (req, res) => ok(res, await F.daftar(req.user.id)));
router.get('/resep-favorit/:id', RESEP, async (req, res) => ok(res, await F.getMilik(paramId(req), req.user.id)));

router.post('/resep-favorit', RESEP, validate({ body: favBase }), async (req, res) => {
  const d = req.body;
  await F.validasiItems(d.items);
  const id = await transaction(async (conn) => {
    await queryOne('SELECT id FROM pengguna WHERE id = ? FOR UPDATE', [req.user.id], conn);
    await F.assertBatas(req.user.id, conn);
    await F.assertNamaUnik(req.user.id, d.nama, 0, conn);
    const r = await query('INSERT INTO resep_favorit (pemilik_id, nama, catatan) VALUES (?, ?, ?)', [req.user.id, d.nama, d.catatan ?? null], conn);
    await F.simpanItems(conn, r.insertId, d.items);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'resep_favorit', entitasId: id, data: { nama: d.nama, items: d.items.length } });
  return created(res, await F.getMilik(id, req.user.id));
});

router.patch('/resep-favorit/:id', RESEP, validate({ body: favPatch }), async (req, res) => {
  const id = paramId(req);
  const d = req.body;
  const lama = await F.getMilik(id, req.user.id);
  if (d.items) await F.validasiItems(d.items);
  await transaction(async (conn) => {
    if (d.nama !== undefined && d.nama !== lama.nama) await F.assertNamaUnik(req.user.id, d.nama, id, conn);
    const cols = ['nama', 'catatan'].filter((c) => d[c] !== undefined);
    if (cols.length) await query(`UPDATE resep_favorit SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => d[c]), id], conn);
    if (d.items) await F.simpanItems(conn, id, d.items);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'resep_favorit', entitasId: id, data: { nama: d.nama, catatan: d.catatan, items: d.items?.length } });
  return ok(res, await F.getMilik(id, req.user.id));
});

router.delete('/resep-favorit/:id', RESEP, async (req, res) => {
  const id = paramId(req);
  const lama = await F.getMilik(id, req.user.id);
  await query('UPDATE resep_favorit SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'resep_favorit', entitasId: id, data: { nama: lama.nama } });
  return ok(res, { id });
});

router.post('/resep-favorit/:id/pakai', RESEP, async (req, res) => {
  const id = paramId(req);
  const f = await F.getMilik(id, req.user.id);
  await F.catatPakai(id);
  return ok(res, f);
});

router.get('/kunjungan/:kid/resep-sebelumnya', RESEP, async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  return ok(res, await F.resepSebelumnya(req.user, k));
});

export default { prefix: '/dokumentasi-cepat', router };
