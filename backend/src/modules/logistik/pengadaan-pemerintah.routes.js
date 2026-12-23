/**
 * PENGADAAN & ASET PEMERINTAH (N3-19)  →  /api/v1/logistik/pemerintah
 *
 *  INAPROC / e-Katalog v6 (izin pengadaan_pemerintah.inaproc; proses juga logistik.beli)
 *   GET  /inaproc/kolom                         daftar field yang dikenali
 *   GET/POST /inaproc/profil  PATCH/DELETE /inaproc/profil/:id      profil pemetaan judul kolom
 *   GET/POST /inaproc/peta-produk  PATCH/DELETE /inaproc/peta-produk/:id   produk katalog → barang (+ faktor)
 *   GET/POST /inaproc/peta-penyedia  PATCH/DELETE /inaproc/peta-penyedia/:id  penyedia → pemasok
 *   GET  /inaproc/templat?format=csv|xlsx       contoh berkas sesuai profil bawaan
 *   POST /inaproc/periksa   multipart: berkas, profil_id, ppn_persen, harga_termasuk_ppn  → pratinjau
 *   POST /inaproc/proses    multipart: + gudang_id, paket (JSON array no. paket), tanggal_kirim → PO DRAFT
 *   GET  /inaproc/riwayat?q&page                paket yang sudah diimpor (+ PO)
 *   GET  /inaproc/impor?page                    riwayat berkas yang diproses
 *
 *  BMN — SAKTI / SIMAK-BMN (izin pengadaan_pemerintah.bmn; membaca aset juga aset.lihat/aset.kelola/akuntansi.lihat)
 *   GET  /bmn/aset?q&status&kelompok&bmn=ada|belum&page    GET /bmn/aset/:asetId
 *   PUT  /bmn/aset/:asetId     DELETE /bmn/aset/:asetId    GET /bmn/nup-berikut?kode_barang=
 *   POST /bmn/mutasi           DELETE /bmn/mutasi/:id
 *   GET  /bmn/kode-transaksi   PUT /bmn/kode-transaksi/:jenis
 *   GET  /bmn/kelengkapan?tanggal=
 *   GET  /bmn/ekspor/aset?tanggal&format=csv|xlsx&kode_satker=
 *   GET  /bmn/ekspor/mutasi?dari&sampai&format&kode_satker=
 *   GET  /bmn/impor/templat?format=   POST /bmn/impor  multipart: berkas, uji
 *
 * Asumsi format berkas: lihat kepala inaproc.service.js & bmn.service.js.
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { csvLine, xlsxBuffer } from '../../core/spreadsheet.js';
import { validTanggal } from '../../core/standar/index.js';
import { formatIssues, validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { getBentuk } from '../blu/sap.peta.js';
import { formatDate } from '../../utils/date.js';
import { PPN_DIIZINKAN } from './logistik.common.js';
import * as ina from './inaproc.service.js';
import * as bmn from './bmn.service.js';

export const pengadaanPemerintahRouter = Router();
const router = pengadaanPemerintahRouter;
router.use(requireAuth);

/** Semua kelompok izin wajib terpenuhi (tiap kelompok = salah satu izin). */
const wajibSemua = (...kelompok) => (req, _res, next) =>
  kelompok.every((g) => g.some((c) => hasPermission(req.user.izin, c))) ? next() : next(Forbidden());

const INA_LIHAT = requirePermission('pengadaan_pemerintah.inaproc', 'pengadaan_pemerintah.lihat');
const INA_KELOLA = requirePermission('pengadaan_pemerintah.inaproc');
const INA_PROSES = wajibSemua(['pengadaan_pemerintah.inaproc'], ['logistik.beli']);
const BACA_ASET = ['aset.lihat', 'aset.kelola', 'akuntansi.lihat'];
const BMN_LIHAT = wajibSemua(['pengadaan_pemerintah.bmn', 'pengadaan_pemerintah.lihat'], BACA_ASET);
const BMN_KELOLA = wajibSemua(['pengadaan_pemerintah.bmn'], BACA_ASET);

// ---- Unggahan berkas (memori, maks 5 MB, CSV/XLSX) -------------------------------------
const MAKS_MB = 5;
const unggah = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAKS_MB * 1024 * 1024, files: 1, fields: 12 },
  fileFilter: (_req, file, cb) => (/\.(csv|txt|tsv|xlsx)$/i.test(file.originalname) ? cb(null, true) : cb(BadRequest('Format berkas harus .xlsx atau .csv'))),
}).single('berkas');
const terimaBerkas = (req, res, next) =>
  unggah(req, res, (e) => {
    if (e?.code === 'LIMIT_FILE_SIZE') return next(BadRequest(`Ukuran berkas maksimal ${MAKS_MB} MB`));
    if (e) return next(e);
    if (!req.file?.buffer?.length) return next(ValidationError({ berkas: 'Pilih berkas CSV / XLSX' }));
    next();
  });
const namaBerkas = (req) => String(req.file.originalname ?? 'berkas').replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_').slice(0, 200);

const parse = (schema, data) => {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};

const ppnSchema = zx.num(z.number().refine((v) => PPN_DIIZINKAN.includes(v), `PPN harus ${PPN_DIIZINKAN.join('/')}%`));
const boolForm = (bawaan) => z.preprocess((v) => (v === undefined || v === '' ? bawaan : v === true || v === 'true' || v === '1'), z.boolean());

// =============================================================================
// INAPROC — profil pemetaan kolom
// =============================================================================
router.get('/inaproc/kolom', INA_LIHAT, (_req, res) => ok(res, ina.KOLOM_INAPROC));

const aliasSchema = z.array(z.string().trim().min(1).max(80, 'Alias maksimal 80 karakter')).max(15, 'Maksimal 15 alias per kolom');
const kolomProfilSchema = z
  .object(Object.fromEntries(ina.KUNCI_KOLOM.map((k) => [k, aliasSchema.default([])])))
  .superRefine((v, ctx) => {
    for (const k of ina.KOLOM_INAPROC.filter((x) => x.wajib)) if (!v[k.key]?.length) ctx.addIssue({ code: 'custom', path: [k.key], message: `${k.label}: minimal satu nama kolom` });
  });
const profilSchema = z.object({ nama: zx.str(80, 'Nama profil wajib diisi'), kolom: kolomProfilSchema, catatan: zx.optStr(255) });

const muatProfil = (p) => ({ ...p, kolom: typeof p.kolom === 'string' ? JSON.parse(p.kolom) : p.kolom, bawaan: Boolean(p.bawaan) });

router.get('/inaproc/profil', INA_LIHAT, async (_req, res) => {
  const rows = await query('SELECT * FROM inaproc_profil ORDER BY bawaan DESC, nama');
  return ok(res, rows.map(muatProfil));
});

router.post('/inaproc/profil', INA_KELOLA, validate({ body: profilSchema }), async (req, res) => {
  const dup = await queryOne('SELECT id FROM inaproc_profil WHERE nama = ?', [req.body.nama]);
  if (dup) throw Conflict('Nama profil sudah dipakai');
  const r = await query('INSERT INTO inaproc_profil (nama, kolom, catatan, created_by) VALUES (?, ?, ?, ?)', [req.body.nama, JSON.stringify(req.body.kolom), req.body.catatan ?? null, req.user.id]);
  await audit(req, { aksi: 'CREATE', entitas: 'inaproc_profil', entitasId: r.insertId, data: req.body });
  return created(res, muatProfil(await queryOne('SELECT * FROM inaproc_profil WHERE id = ?', [r.insertId])));
});

router.patch('/inaproc/profil/:id', INA_KELOLA, validate({ body: partialUpdate(profilSchema) }), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM inaproc_profil WHERE id = ?', [id]);
  if (!cur) throw NotFound('Profil pemetaan');
  const b = req.body;
  if (b.nama && b.nama !== cur.nama && (await queryOne('SELECT id FROM inaproc_profil WHERE nama = ? AND id <> ?', [b.nama, id]))) throw Conflict('Nama profil sudah dipakai');
  const ubah = { nama: b.nama, kolom: b.kolom === undefined ? undefined : JSON.stringify(b.kolom), catatan: b.catatan === undefined ? undefined : (b.catatan ?? null) };
  const cols = Object.keys(ubah).filter((k) => ubah[k] !== undefined);
  if (cols.length) {
    await query(`UPDATE inaproc_profil SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => ubah[c]), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'inaproc_profil', entitasId: id, data: b });
  }
  return ok(res, muatProfil(await queryOne('SELECT * FROM inaproc_profil WHERE id = ?', [id])));
});

router.delete('/inaproc/profil/:id', INA_KELOLA, async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM inaproc_profil WHERE id = ?', [id]);
  if (!cur) throw NotFound('Profil pemetaan');
  if (cur.bawaan) throw Conflict('Profil bawaan tidak dapat dihapus (boleh diubah)');
  await query('DELETE FROM inaproc_profil WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'inaproc_profil', entitasId: id, data: { nama: cur.nama } });
  return ok(res, { id });
});

// =============================================================================
// INAPROC — pemetaan produk & penyedia
// =============================================================================
const kodeProdukSchema = z.string().trim().min(1, 'ID/kode produk wajib diisi').max(80).refine((s) => !/^[=+\-@]/.test(s), 'Tidak boleh diawali = + - @');
const produkSchema = z.object({
  kode_produk: kodeProdukSchema,
  penyedia: zx.optStr(200),
  barang_id: zx.id('Barang wajib dipilih'),
  faktor: zx.num(z.number().positive('Faktor harus > 0').max(100_000)).default(1),
  nama_produk: zx.optStr(255),
  catatan: zx.optStr(255),
});

async function assertBarangAktif(id) {
  const b = await queryOne('SELECT id, nama, aktif FROM barang WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!b) throw ValidationError({ barang_id: 'Barang tidak ditemukan' });
  if (!Number(b.aktif)) throw ValidationError({ barang_id: `Barang ${b.nama} tidak aktif` });
}

const PRODUK_SELECT = `SELECT m.*, b.kode AS barang_kode, b.nama AS barang_nama, b.satuan AS barang_satuan, b.jenis AS barang_jenis
  FROM inaproc_peta_produk m JOIN barang b ON b.id = m.barang_id`;

router.get('/inaproc/peta-produk', INA_LIHAT, async (req, res) => {
  const paging = parsePaging(req.query);
  const where = ['1=1'];
  const params = [];
  if (paging.search) {
    where.push('(m.kode_produk LIKE ? OR m.nama_produk LIKE ? OR b.nama LIKE ? OR m.penyedia_kunci LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`${PRODUK_SELECT} ${w} ORDER BY m.kode_produk, m.penyedia_kunci LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM inaproc_peta_produk m JOIN barang b ON b.id = m.barang_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

router.post('/inaproc/peta-produk', INA_KELOLA, validate({ body: produkSchema }), async (req, res) => {
  const b = req.body;
  const kunci = ina.kunciPenyedia(b.penyedia);
  await assertBarangAktif(b.barang_id);
  await ina.assertProdukUnik(b.kode_produk, kunci);
  const r = await query(
    'INSERT INTO inaproc_peta_produk (kode_produk, penyedia_kunci, barang_id, faktor, nama_produk, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [b.kode_produk, kunci, b.barang_id, b.faktor, b.nama_produk ?? null, b.catatan ?? null, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'inaproc_peta_produk', entitasId: r.insertId, data: { ...b, penyedia_kunci: kunci } });
  return created(res, await queryOne(`${PRODUK_SELECT} WHERE m.id = ?`, [r.insertId]));
});

router.patch('/inaproc/peta-produk/:id', INA_KELOLA, validate({ body: partialUpdate(produkSchema) }), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM inaproc_peta_produk WHERE id = ?', [id]);
  if (!cur) throw NotFound('Pemetaan produk');
  const b = req.body;
  const kode = b.kode_produk ?? cur.kode_produk;
  const kunci = b.penyedia === undefined ? cur.penyedia_kunci : ina.kunciPenyedia(b.penyedia);
  if (b.barang_id) await assertBarangAktif(b.barang_id);
  await ina.assertProdukUnik(kode, kunci, id);
  await query('UPDATE inaproc_peta_produk SET kode_produk = ?, penyedia_kunci = ?, barang_id = ?, faktor = ?, nama_produk = ?, catatan = ? WHERE id = ?', [
    kode, kunci, b.barang_id ?? cur.barang_id, b.faktor ?? cur.faktor,
    b.nama_produk === undefined ? cur.nama_produk : (b.nama_produk ?? null), b.catatan === undefined ? cur.catatan : (b.catatan ?? null), id,
  ]);
  await audit(req, { aksi: 'UPDATE', entitas: 'inaproc_peta_produk', entitasId: id, data: b });
  return ok(res, await queryOne(`${PRODUK_SELECT} WHERE m.id = ?`, [id]));
});

router.delete('/inaproc/peta-produk/:id', INA_KELOLA, async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT kode_produk, penyedia_kunci FROM inaproc_peta_produk WHERE id = ?', [id]);
  if (!cur) throw NotFound('Pemetaan produk');
  await query('DELETE FROM inaproc_peta_produk WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'inaproc_peta_produk', entitasId: id, data: cur });
  return ok(res, { id });
});

const penyediaSchema = z.object({ penyedia_nama: zx.str(200, 'Nama penyedia wajib diisi'), pemasok_id: zx.id('Pemasok wajib dipilih') });
const PENYEDIA_SELECT = 'SELECT pp.*, ps.kode AS pemasok_kode, ps.nama AS pemasok_nama FROM inaproc_peta_penyedia pp JOIN pemasok ps ON ps.id = pp.pemasok_id';

async function assertPemasokAktif(id) {
  const p = await queryOne('SELECT id, nama, aktif FROM pemasok WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!p) throw ValidationError({ pemasok_id: 'Pemasok tidak ditemukan' });
  if (!Number(p.aktif)) throw ValidationError({ pemasok_id: `Pemasok ${p.nama} tidak aktif` });
}

router.get('/inaproc/peta-penyedia', INA_LIHAT, async (req, res) => {
  const paging = parsePaging(req.query);
  const where = ['1=1'];
  const params = [];
  if (paging.search) {
    where.push('(pp.penyedia_nama LIKE ? OR ps.nama LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`${PENYEDIA_SELECT} ${w} ORDER BY pp.penyedia_nama LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM inaproc_peta_penyedia pp JOIN pemasok ps ON ps.id = pp.pemasok_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

router.post('/inaproc/peta-penyedia', INA_KELOLA, validate({ body: penyediaSchema }), async (req, res) => {
  const kunci = ina.kunciPenyedia(req.body.penyedia_nama);
  if (!kunci) throw ValidationError({ penyedia_nama: 'Nama penyedia harus berisi huruf/angka' });
  await assertPemasokAktif(req.body.pemasok_id);
  if (await queryOne('SELECT id FROM inaproc_peta_penyedia WHERE penyedia_kunci = ?', [kunci])) throw Conflict(`Penyedia "${req.body.penyedia_nama}" sudah dipetakan — ubah pemetaan tersebut`);
  const r = await query('INSERT INTO inaproc_peta_penyedia (penyedia_kunci, penyedia_nama, pemasok_id, created_by) VALUES (?, ?, ?, ?)', [kunci, req.body.penyedia_nama, req.body.pemasok_id, req.user.id]);
  await audit(req, { aksi: 'CREATE', entitas: 'inaproc_peta_penyedia', entitasId: r.insertId, data: req.body });
  return created(res, await queryOne(`${PENYEDIA_SELECT} WHERE pp.id = ?`, [r.insertId]));
});

router.patch('/inaproc/peta-penyedia/:id', INA_KELOLA, validate({ body: partialUpdate(penyediaSchema) }), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM inaproc_peta_penyedia WHERE id = ?', [id]);
  if (!cur) throw NotFound('Pemetaan penyedia');
  const nama = req.body.penyedia_nama ?? cur.penyedia_nama;
  const kunci = ina.kunciPenyedia(nama);
  if (!kunci) throw ValidationError({ penyedia_nama: 'Nama penyedia harus berisi huruf/angka' });
  if (await queryOne('SELECT id FROM inaproc_peta_penyedia WHERE penyedia_kunci = ? AND id <> ?', [kunci, id])) throw Conflict(`Penyedia "${nama}" sudah dipetakan`);
  if (req.body.pemasok_id) await assertPemasokAktif(req.body.pemasok_id);
  await query('UPDATE inaproc_peta_penyedia SET penyedia_kunci = ?, penyedia_nama = ?, pemasok_id = ? WHERE id = ?', [kunci, nama, req.body.pemasok_id ?? cur.pemasok_id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'inaproc_peta_penyedia', entitasId: id, data: req.body });
  return ok(res, await queryOne(`${PENYEDIA_SELECT} WHERE pp.id = ?`, [id]));
});

router.delete('/inaproc/peta-penyedia/:id', INA_KELOLA, async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT penyedia_nama, pemasok_id FROM inaproc_peta_penyedia WHERE id = ?', [id]);
  if (!cur) throw NotFound('Pemetaan penyedia');
  await query('DELETE FROM inaproc_peta_penyedia WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'inaproc_peta_penyedia', entitasId: id, data: cur });
  return ok(res, { id });
});

// =============================================================================
// INAPROC — templat, periksa, proses, riwayat
// =============================================================================
const kirimTabel = async (res, { nama, format, judul, subjudul, kolom, baris }) => {
  res.setHeader('Cache-Control', 'no-store');
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nama}.csv"`);
    return res.send(`﻿${csvLine(kolom.map((k) => k.header))}${baris.map((b) => csvLine(b)).join('')}`);
  }
  const buf = await xlsxBuffer({ sheetName: nama.slice(0, 31), title: judul, subtitle: subjudul, columns: kolom, autoFilter: true }, baris);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${nama}.xlsx"`);
  return res.send(buf);
};
const formatQ = (v) => (v === 'csv' ? 'csv' : 'xlsx');

router.get('/inaproc/templat', INA_LIHAT, async (req, res) => {
  const p = await queryOne('SELECT kolom FROM inaproc_profil WHERE bawaan = 1 ORDER BY id LIMIT 1');
  const kolomProfil = p ? (typeof p.kolom === 'string' ? JSON.parse(p.kolom) : p.kolom) : {};
  const kolom = ina.KOLOM_INAPROC.filter((k) => kolomProfil[k.key]?.length).map((k) => ({ header: kolomProfil[k.key][0], width: 20, format: 'text' }));
  const contoh = { no_paket: 'EPURCH-2026-000123', tanggal: formatDate(), penyedia: 'PT Contoh Medika', kode_produk: 'PRD-998877', nama_produk: 'Contoh produk', qty: '10', satuan: 'box', harga_satuan: '150000', ongkir: '0', total: '1500000' };
  const baris = [ina.KOLOM_INAPROC.filter((k) => kolomProfil[k.key]?.length).map((k) => contoh[k.key])];
  return kirimTabel(res, { nama: `contoh-pesanan-ekatalog`, format: formatQ(req.query.format), kolom, baris });
});

const periksaSchema = z.object({ profil_id: zx.id('Profil pemetaan wajib dipilih'), ppn_persen: ppnSchema.default(11), harga_termasuk_ppn: boolForm(true) });

router.post('/inaproc/periksa', INA_KELOLA, terimaBerkas, async (req, res) => {
  const o = parse(periksaSchema, req.body);
  const r = await ina.periksa({ buffer: req.file.buffer, namaBerkas: namaBerkas(req), profilId: o.profil_id, ppn_persen: o.ppn_persen, harga_termasuk_ppn: o.harga_termasuk_ppn });
  return ok(res, r);
});

const prosesSchema = periksaSchema.extend({
  gudang_id: zx.id('Gudang tujuan wajib dipilih'),
  tanggal_kirim: zx.optDate(),
  paket: z.preprocess((v) => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  }, z.array(z.string().trim().min(1).max(80), { error: 'Pilih paket yang akan dibuat PO' }).min(1, 'Pilih minimal satu paket').max(200, 'Maksimal 200 paket per proses')),
});

router.post('/inaproc/proses', INA_PROSES, terimaBerkas, async (req, res) => {
  const o = parse(prosesSchema, req.body);
  const r = await ina.proses(
    { buffer: req.file.buffer, namaBerkas: namaBerkas(req), profilId: o.profil_id, gudang_id: o.gudang_id, ppn_persen: o.ppn_persen, harga_termasuk_ppn: o.harga_termasuk_ppn, paket: [...new Set(o.paket)], tanggal_kirim: o.tanggal_kirim ?? null },
    req.user,
  );
  await audit(req, { aksi: 'IMPOR', entitas: 'inaproc_impor', entitasId: r.impor_id, data: { berkas: r.nama_berkas, berhasil: r.berhasil, gagal: r.gagal, po: r.hasil.filter((h) => h.no_po).map((h) => h.no_po) } });
  return ok(res, r);
});

router.get('/inaproc/riwayat', INA_LIHAT, async (req, res) => {
  const paging = parsePaging(req.query);
  const where = ['ip.po_id IS NOT NULL'];
  const params = [];
  if (paging.search) {
    where.push('(ip.no_paket LIKE ? OR ip.penyedia_nama LIKE ? OR po.no_po LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = 'inaproc_paket ip JOIN logistik_po po ON po.id = ip.po_id JOIN pemasok ps ON ps.id = po.pemasok_id LEFT JOIN pengguna u ON u.id = ip.created_by';
  const [rows, c] = await Promise.all([
    query(
      `SELECT ip.id, ip.no_paket, ip.penyedia_nama, ip.tanggal_paket, ip.jumlah_baris, ip.total_katalog, ip.ongkir, ip.created_at,
              po.id AS po_id, po.no_po, po.status AS po_status, po.total AS po_total, ps.nama AS pemasok_nama, u.nama AS diimpor_oleh
         FROM ${from} ${w} ORDER BY ip.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM ${from} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

router.get('/inaproc/impor', INA_LIHAT, async (req, res) => {
  const paging = parsePaging(req.query);
  const [rows, c] = await Promise.all([
    query(
      `SELECT i.id, i.nama_berkas, i.ppn_persen, i.harga_termasuk_ppn, i.jumlah_paket, i.berhasil, i.gagal, i.hasil, i.created_at,
              g.nama AS gudang_nama, p.nama AS profil_nama, u.nama AS pengguna_nama
         FROM inaproc_impor i JOIN unit g ON g.id = i.gudang_id LEFT JOIN inaproc_profil p ON p.id = i.profil_id LEFT JOIN pengguna u ON u.id = i.created_by
        ORDER BY i.id DESC LIMIT ? OFFSET ?`,
      [paging.limit, paging.offset],
    ),
    queryOne('SELECT COUNT(*) AS total FROM inaproc_impor'),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

// =============================================================================
// BMN — data per aset
// =============================================================================
const STATUS_ASET = ['AKTIF', 'DILEPAS'];
const KELOMPOK_ASET = ['TANAH', 'GEDUNG', 'ALAT_MEDIS', 'ALAT_NON_MEDIS', 'KENDARAAN', 'INVENTARIS', 'TAKBERWUJUD'];

router.get('/bmn/aset', BMN_LIHAT, async (req, res) => {
  const paging = parsePaging(req.query);
  const status = STATUS_ASET.includes(String(req.query.status)) ? String(req.query.status) : null;
  const kelompok = KELOMPOK_ASET.includes(String(req.query.kelompok)) ? String(req.query.kelompok) : null;
  const filterBmn = ['ada', 'belum'].includes(String(req.query.bmn)) ? String(req.query.bmn) : null;
  const r = await bmn.daftarAset({ q: paging.search, status, kelompok, bmn: filterBmn, paging });
  return ok(res, r.rows, { ...pageMeta(paging, r.total), belum_bmn: r.belum });
});

router.get('/bmn/aset/:asetId', BMN_LIHAT, async (req, res) => ok(res, await bmn.detailAset(paramId(req, 'asetId'))));

const teksOpsional = (n) => zx.optStr(n).refine((s) => s == null || !/^[=+\-@]/.test(s), 'Tidak boleh diawali = + - @');
const bmnSchema = z.object({
  kode_barang: z.string({ error: 'Kode barang wajib diisi' }).trim().refine((s) => Boolean(bmn.normalKodeBarang(s)), 'Kode barang BMN harus 10 digit (golongan 1–8), mis. 3.05.01.04.001'),
  nup: zx.optNum(z.number().int('NUP harus bilangan bulat').min(1, 'NUP minimal 1').max(999_999, 'NUP maksimal 999999')),
  kondisi: z.enum(['B', 'RR', 'RB'], { error: 'Kondisi B / RR / RB' }).optional(),
  kode_lokasi: teksOpsional(40),
  ruang: teksOpsional(120),
  merk_tipe: teksOpsional(150),
  keterangan: teksOpsional(255),
});

router.put('/bmn/aset/:asetId', BMN_KELOLA, validate({ body: bmnSchema }), async (req, res) => {
  const asetId = paramId(req, 'asetId');
  const r = await bmn.simpanBmn(asetId, req.body, req.user.id);
  await audit(req, { aksi: r.baru ? 'CREATE' : 'UPDATE', entitas: 'bmn_aset', entitasId: asetId, data: { ...req.body, kode_barang: r.kode_barang, nup: r.nup } });
  return ok(res, { ...(await bmn.detailAset(asetId)), peringatan: r.peringatan });
});

router.delete('/bmn/aset/:asetId', BMN_KELOLA, async (req, res) => {
  const asetId = paramId(req, 'asetId');
  await bmn.hapusBmn(asetId);
  await audit(req, { aksi: 'DELETE', entitas: 'bmn_aset', entitasId: asetId, data: null });
  return ok(res, { aset_id: asetId });
});

router.get('/bmn/nup-berikut', BMN_LIHAT, async (req, res) => {
  const kode = bmn.normalKodeBarang(req.query.kode_barang);
  if (!kode) throw ValidationError({ kode_barang: 'Kode barang BMN harus 10 digit (golongan 1–8)' });
  return ok(res, { kode_barang: kode, nup: await bmn.nupBerikut(kode) });
});

// ---- Mutasi ---------------------------------------------------------------------------
const mutasiSchema = z.object({
  aset_id: zx.id('Aset wajib dipilih'),
  jenis: z.enum(bmn.JENIS_MUTASI_MANUAL, { error: 'Jenis mutasi tidak valid' }),
  tanggal: zx.date(),
  nilai: zx.optNum(z.number().min(-999_999_999_999).max(999_999_999_999)),
  kondisi_baru: z.enum(['B', 'RR', 'RB']).nullable().optional(),
  lokasi_baru: teksOpsional(40),
  ruang_baru: teksOpsional(120),
  no_dokumen: teksOpsional(80),
  keterangan: teksOpsional(255),
});

router.post('/bmn/mutasi', BMN_KELOLA, validate({ body: mutasiSchema }), async (req, res) => {
  const r = await bmn.catatMutasi(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'bmn_mutasi', entitasId: r.id, data: req.body });
  return created(res, await bmn.detailAset(req.body.aset_id));
});

router.delete('/bmn/mutasi/:id', BMN_KELOLA, async (req, res) => {
  const m = await bmn.hapusMutasi(paramId(req));
  await audit(req, { aksi: 'DELETE', entitas: 'bmn_mutasi', entitasId: m.id, data: { aset_id: m.aset_id, jenis: m.jenis, tanggal: m.tanggal } });
  return ok(res, await bmn.detailAset(m.aset_id));
});

// ---- Kode transaksi -------------------------------------------------------------------
router.get('/bmn/kode-transaksi', BMN_LIHAT, async (_req, res) => ok(res, await bmn.kodeTransaksi()));

router.put(
  '/bmn/kode-transaksi/:jenis',
  BMN_KELOLA,
  validate({ body: z.object({ kode: z.string().trim().regex(/^\d{0,5}$/, 'Kode transaksi berupa angka (maks 5 digit) atau kosong'), uraian: zx.str(150, 'Uraian wajib diisi') }) }),
  async (req, res) => {
    const jenis = String(req.params.jenis);
    if (!bmn.JENIS_TRANSAKSI.includes(jenis)) throw NotFound('Jenis transaksi');
    await query(
      'INSERT INTO bmn_kode_transaksi (jenis, kode, uraian, updated_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE kode = VALUES(kode), uraian = VALUES(uraian), updated_by = VALUES(updated_by)',
      [jenis, req.body.kode, req.body.uraian, req.user.id],
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'bmn_kode_transaksi', entitasId: null, data: { jenis, ...req.body } });
    return ok(res, await bmn.kodeTransaksi());
  },
);

// ---- Kelengkapan & ekspor -----------------------------------------------------------------
const tglQ = (v, nama) => {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !validTanggal(s)) throw ValidationError({ [nama]: 'Format tanggal YYYY-MM-DD' });
  return s;
};

router.get('/bmn/kelengkapan', BMN_LIHAT, async (req, res) => {
  const tanggal = req.query.tanggal ? tglQ(req.query.tanggal, 'tanggal') : formatDate();
  return ok(res, await bmn.kelengkapan(tanggal));
});

/** Kode & nama satker: parameter (bila diisi) atau Laporan SAP → Pengaturan. Kosong → 422. */
async function satker(req) {
  const b = await getBentuk();
  const q = typeof req.query.kode_satker === 'string' ? req.query.kode_satker.trim() : '';
  if (q && !/^[0-9A-Za-z.\-]{1,40}$/.test(q)) throw ValidationError({ kode_satker: 'Kode satker hanya angka/huruf/titik (maks 40)' });
  const kode = q || String(b.kode_satker ?? '').trim();
  if (!kode) throw new AppError(422, 'KODE_SATKER_KOSONG', 'Kode satker belum diisi. Isi di Laporan SAP → Pengaturan (bentuk BLU) atau masukkan kode satker saat mengekspor.', { kode_satker: 'Wajib diisi' });
  let nama = String(b.nama_satker ?? '').trim();
  if (!nama) nama = (await getAllSettings().catch(() => null))?.rumah_sakit?.nama ?? '';
  return { kode, nama };
}

router.get('/bmn/ekspor/aset', BMN_LIHAT, async (req, res) => {
  const tanggal = req.query.tanggal ? tglQ(req.query.tanggal, 'tanggal') : formatDate();
  const s = await satker(req);
  const rows = await bmn.barisEksporAset(tanggal);
  if (!rows.length) throw new AppError(404, 'NOT_FOUND', 'Tidak ada aset tercatat pada tanggal tersebut');
  const kolom = [
    { header: 'kode_satker', width: 16, format: 'text' }, { header: 'nama_satker', width: 30, format: 'text' }, { header: 'kode_barang', width: 16, format: 'text' },
    { header: 'nup', width: 8, format: 'number' }, { header: 'nama_barang', width: 36, format: 'text' }, { header: 'merk_tipe', width: 24, format: 'text' },
    { header: 'tanggal_perolehan', width: 14, format: 'date' }, { header: 'nilai_perolehan', width: 18, format: 'rupiah' }, { header: 'kondisi', width: 8, format: 'text' },
    { header: 'kode_lokasi', width: 14, format: 'text' }, { header: 'ruang', width: 22, format: 'text' }, { header: 'kode_aset_simrs', width: 16, format: 'text' }, { header: 'keterangan', width: 30, format: 'text' },
  ];
  const baris = rows.map((r) => [s.kode, s.nama, r.kode_barang, Number(r.nup), r.nama, r.merk_tipe, String(r.tanggal_perolehan).slice(0, 10), r.nilai, r.kondisi, r.kode_lokasi, r.ruang, r.aset_kode, r.keterangan]);
  await audit(req, { aksi: 'PRINT', entitas: 'ekspor_bmn_aset', entitasId: null, data: { tanggal, kode_satker: s.kode, baris: rows.length, format: formatQ(req.query.format) } });
  return kirimTabel(res, { nama: `bmn-aset-${tanggal}`, format: formatQ(req.query.format), judul: 'DAFTAR BARANG MILIK NEGARA (ASET TETAP)', subjudul: [`${s.nama} · kode satker ${s.kode}`, `Posisi ${tanggal} — sesuaikan urutan kolom dengan templat unggah SAKTI / SIMAK-BMN.`], kolom, baris });
});

router.get('/bmn/ekspor/mutasi', BMN_LIHAT, async (req, res) => {
  const dari = tglQ(req.query.dari, 'dari');
  const sampai = tglQ(req.query.sampai, 'sampai');
  if (sampai < dari) throw ValidationError({ sampai: 'Tanggal akhir sebelum tanggal awal' });
  if ((Date.parse(sampai) - Date.parse(dari)) / 86_400_000 > 366) throw ValidationError({ sampai: 'Rentang maksimal 1 tahun' });
  const s = await satker(req);
  const [rows, kodeTr] = await Promise.all([bmn.barisEksporMutasi(dari, sampai), bmn.kodeTransaksi()]);
  if (!rows.length) throw new AppError(404, 'NOT_FOUND', 'Tidak ada mutasi BMN pada periode tersebut');
  const kt = new Map(kodeTr.map((k) => [k.jenis, k]));
  const kolom = [
    { header: 'kode_satker', width: 16, format: 'text' }, { header: 'kode_transaksi', width: 10, format: 'text' }, { header: 'uraian_transaksi', width: 28, format: 'text' },
    { header: 'tanggal', width: 12, format: 'date' }, { header: 'kode_barang', width: 16, format: 'text' }, { header: 'nup', width: 8, format: 'number' },
    { header: 'nama_barang', width: 34, format: 'text' }, { header: 'nilai', width: 18, format: 'rupiah' }, { header: 'kondisi', width: 8, format: 'text' },
    { header: 'lokasi_asal', width: 20, format: 'text' }, { header: 'lokasi_tujuan', width: 20, format: 'text' }, { header: 'no_dokumen', width: 18, format: 'text' },
    { header: 'kode_aset_simrs', width: 16, format: 'text' }, { header: 'keterangan', width: 30, format: 'text' },
  ];
  const baris = rows.map((r) => [s.kode, kt.get(r.jenis)?.kode ?? '', kt.get(r.jenis)?.uraian ?? r.jenis, r.tanggal, r.kode_barang, Number(r.nup), r.nama, r.nilai, r.kondisi, r.lokasi_asal, r.lokasi_tujuan, r.no_dokumen, r.aset_kode, r.keterangan]);
  await audit(req, { aksi: 'PRINT', entitas: 'ekspor_bmn_mutasi', entitasId: null, data: { dari, sampai, kode_satker: s.kode, baris: rows.length, format: formatQ(req.query.format) } });
  return kirimTabel(res, { nama: `bmn-mutasi-${dari}-${sampai}`, format: formatQ(req.query.format), judul: 'TRANSAKSI / MUTASI BARANG MILIK NEGARA', subjudul: [`${s.nama} · kode satker ${s.kode}`, `Periode ${dari} s.d. ${sampai} — kode transaksi mengikuti pengaturan "Kode transaksi" (asumsi, sesuaikan dengan referensi SAKTI/SIMAK-BMN).`], kolom, baris });
});

// ---- Impor pemetaan --------------------------------------------------------------------
router.get('/bmn/impor/templat', BMN_KELOLA, async (req, res) => {
  const kolom = bmn.KOLOM_IMPOR.map((k) => ({ header: k.key, width: 20, format: 'text' }));
  const contoh = await queryOne('SELECT kode FROM aset_tetap ORDER BY id LIMIT 1');
  return kirimTabel(res, { nama: 'templat-pemetaan-bmn', format: formatQ(req.query.format), kolom, baris: [[contoh?.kode ?? 'AST-0001', '3.05.01.04.001', '', 'B', '', 'Ruang Poli Umum', '', '']] });
});

router.post('/bmn/impor', BMN_KELOLA, terimaBerkas, async (req, res) => {
  const o = parse(z.object({ uji: boolForm(false) }), req.body);
  const r = await bmn.imporPemetaan(req.file.buffer, namaBerkas(req), { uji: o.uji }, req.user.id);
  await audit(req, { aksi: o.uji ? 'IMPOR_UJI' : 'IMPOR', entitas: 'bmn_aset', entitasId: null, data: { berkas: r.nama_berkas, total: r.total, tambah: r.tambah, ubah: r.ubah } });
  return ok(res, r);
});
