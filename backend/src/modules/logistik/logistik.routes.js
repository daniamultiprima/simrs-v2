/**
 * ENDPOINT LOGISTIK & PENGADAAN  →  /api/v1/logistik
 *
 *  Ringkasan & persetujuan
 *   GET  /ringkasan                         angka dashboard logistik
 *   GET  /persetujuan                       PR & permintaan unit yang menunggu persetujuan SAYA
 *  Master
 *   /pemasok  (CRUD generik)                pemasok / PBF
 *   GET/POST /barang-umum, PATCH /barang-umum/:id   barang non-medis (ATK, linen, bahan gizi, ...)
 *   PATCH /barang/:id/perencanaan           kelas VEN & lead time barang apa pun
 *  Pengadaan
 *   GET/POST /pr  GET/PATCH /pr/:id  POST /pr/:id/{ajukan|putuskan|batal}
 *   GET/POST /po  GET /po/:id        POST /po/:id/{terbitkan|batal}
 *   GET/POST /penerimaan  GET /penerimaan/:id
 *   GET /faktur                             hutang pemasok (dari penerimaan)
 *   GET/POST /retur  GET /retur/:id
 *  Gudang & unit
 *   GET/POST /permintaan-unit  GET /permintaan-unit/:id  POST /permintaan-unit/:id/{ajukan|putuskan|distribusi|terima|batal}
 *   GET /gudang/stok  GET /gudang/batch  GET /gudang/kartu  POST /gudang/opname  POST /gudang/pemakaian
 *   GET /perencanaan                        saran pemesanan + ABC/VEN
 */
import { Router } from 'express';
import { z } from 'zod';
import { zs } from '../../core/standar/skema.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Forbidden, NotFound } from '../../core/errors.js';
import { assertCanApprove } from '../../core/hierarki.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { setFisik } from '../farmasi/stok.service.js';
import { assertDepoBilaFarmasi } from '../farmasi/akses-depo.js';
import * as pengadaan from './pengadaan.service.js';
import * as amp from './permintaan-unit.service.js';
import { laporanPerencanaan } from './perencanaan.service.js';
import { PPN_DIIZINKAN, assertUnit, bolehUnit } from './logistik.common.js';
import { formatDate } from '../../utils/date.js';

/** Skema master pemasok — dipakai juga oleh Impor Data (modules/impor). */
export const pemasokSchema = z.object({
  kode: zx.str(20),
  nama: zx.str(150),
  kategori: z.enum(['PBF_OBAT', 'PBF_ALKES', 'UMUM', 'JASA']).default('UMUM'),
  // NPWP badan → 16 digit ("0" + 15 digit lama, PMK 112/2022).
  npwp: zs.npwp(),
  alamat: zx.optStr(255),
  kota: zx.optStr(80),
  telepon: zs.telepon(),
  email: zs.email(),
  kontak_nama: zx.optStr(120),
  bank_nama: zx.optStr(60),
  bank_rekening: zx.rekening(), // disimpan digit saja, 5–20 digit
  bank_atas_nama: zx.optStr(120),
  termin_hari: zx.num(z.number().int().min(0).max(365)).default(30),
  no_izin: zx.optStr(80),
  izin_berlaku: zx.optDate(),
  aktif: zx.bool().default(true),
});

export const logistikRouter = Router();

// ---- Master pemasok (CRUD generik) -------------------------------------------
logistikRouter.use(
  '/pemasok',
  createCrudRouter({
    table: 'pemasok',
    label: 'Pemasok',
    permission: 'logistik.pemasok',
    // KEAMANAN: rekening bank & NPWP pemasok (vektor penipuan pembayaran) — hanya pengguna logistik/utang.
    lihat: ['logistik.lihat', 'logistik.beli', 'logistik.terima', 'logistik.gudang', 'hutang.lihat', 'hutang.kelola', 'alat.kelola'],
    schema: pemasokSchema,
    // Penanda izin pemasok (PBF) kedaluwarsa / segera berakhir.
    columns: `t.*, CASE WHEN t.izin_berlaku IS NULL THEN NULL WHEN t.izin_berlaku < CURDATE() THEN 'KEDALUWARSA'
                        WHEN t.izin_berlaku <= DATE_ADD(CURDATE(), INTERVAL 60 DAY) THEN 'SEGERA' ELSE 'BERLAKU' END AS status_izin`,
    searchable: ['t.kode', 't.nama', 't.kota'],
    sortable: { kode: 't.kode', nama: 't.nama' },
    defaultSort: 't.nama ASC',
    filters: { kategori: 't.kategori', aktif: 't.aktif' },
  }),
);

logistikRouter.use(requireAuth);

const qty = () => zx.num(z.number().positive('Jumlah harus lebih dari 0').max(10_000_000), 'Jumlah wajib diisi');
const uang = () => zx.num(z.number().min(0, 'Tidak boleh negatif').max(999_999_999_999));
const batch = () => z.string().trim().max(40).regex(/^[A-Za-z0-9._\-/]*$/, 'No. batch hanya huruf, angka, . _ - /').optional();

// =============================================================================
// BARANG UMUM (non-medis) & PARAMETER PERENCANAAN
// =============================================================================
const barangUmumSchema = z.object({
  kode: zx.str(30),
  nama: zx.str(200),
  jenis: z.enum(['NON_MEDIS', 'LINEN', 'GIZI']).default('NON_MEDIS'),
  kategori_umum: zx.optStr(60),
  satuan: zx.str(20),
  harga_beli: uang().default(0),
  stok_minimum: zx.numOr(0, z.number().int().min(0)), // kosong = tanpa stok minimum
  lead_time_hari: zx.num(z.number().int().min(0).max(365)).default(7),
  kelas_ven: z.enum(['V', 'E', 'N']).nullable().optional(),
  aktif: zx.bool().default(true),
});

logistikRouter.get('/barang-umum', requirePermission('logistik.lihat', 'logistik.pemasok', 'logistik.minta'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { nama: 'b.nama', kode: 'b.kode' }, defaultSort: 'b.nama', defaultDir: 'ASC' });
  const where = ["b.deleted_at IS NULL", "b.jenis IN ('NON_MEDIS','LINEN','GIZI')"];
  const params = [];
  if (paging.search) {
    where.push('(b.nama LIKE ? OR b.kode LIKE ? OR b.kategori_umum LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  if (req.query.jenis) {
    where.push('b.jenis = ?');
    params.push(String(req.query.jenis));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT b.*, (SELECT COALESCE(SUM(s.qty),0) FROM stok s WHERE s.barang_id = b.id) AS stok_total FROM barang b ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM barang b ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

logistikRouter.post('/barang-umum', requirePermission('logistik.pemasok'), validate({ body: barangUmumSchema }), async (req, res) => {
  const b = req.body;
  const r = await query(
    `INSERT INTO barang (kode, nama, jenis, kategori_umum, satuan, harga_beli, harga_jual, stok_minimum, lead_time_hari, kelas_ven, aktif)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [b.kode, b.nama, b.jenis, b.kategori_umum ?? null, b.satuan, b.harga_beli, b.harga_beli, b.stok_minimum, b.lead_time_hari, b.kelas_ven ?? null, b.aktif ? 1 : 0],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'barang', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM barang WHERE id = ?', [r.insertId]));
});

logistikRouter.patch('/barang-umum/:id', requirePermission('logistik.pemasok'), validate({ body: partialUpdate(barangUmumSchema) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne("SELECT id FROM barang WHERE id = ? AND deleted_at IS NULL AND jenis IN ('NON_MEDIS','LINEN','GIZI')", [id]);
  if (!row) throw NotFound('Barang umum');
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (entries.length) {
    await query(`UPDATE barang SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'barang', entitasId: id, data: req.body });
  }
  return ok(res, await queryOne('SELECT * FROM barang WHERE id = ?', [id]));
});

logistikRouter.patch(
  '/barang/:id/perencanaan',
  requirePermission('logistik.pemasok', 'logistik.gudang'),
  validate({ body: z.object({ kelas_ven: z.enum(['V', 'E', 'N']).nullable().optional(), lead_time_hari: zx.num(z.number().int().min(0).max(365)).optional(), stok_minimum: zx.num(z.number().int().min(0)).optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
    if (!entries.length) throw BadRequest('Tidak ada perubahan');
    const r = await query(`UPDATE barang SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ? AND deleted_at IS NULL`, [...entries.map(([, v]) => v), id]);
    if (!r.affectedRows) throw NotFound('Barang');
    await audit(req, { aksi: 'UPDATE', entitas: 'barang', entitasId: id, data: req.body });
    return ok(res, await queryOne('SELECT id, kelas_ven, lead_time_hari, stok_minimum FROM barang WHERE id = ?', [id]));
  },
);

/** Opsi gudang (GUDANG + FARMASI) untuk dropdown — pengguna modul logistik / stok farmasi. */
const IZIN_GUDANG_OPTIONS = ['logistik.lihat', 'logistik.minta', 'logistik.setujui', 'logistik.beli', 'logistik.terima', 'logistik.gudang', 'logistik.pemasok', 'farmasi.stok'];
logistikRouter.get('/gudang/options', requirePermission(...IZIN_GUDANG_OPTIONS), async (_req, res) => {
  return ok(res, await query("SELECT id AS value, nama AS label, jenis FROM unit WHERE jenis IN ('GUDANG','FARMASI') AND aktif = 1 AND deleted_at IS NULL ORDER BY jenis DESC, nama"));
});

// =============================================================================
// PERMINTAAN PEMBELIAN (PR)
// =============================================================================
const prItem = z.object({ barang_id: zx.id('Barang wajib dipilih'), qty: qty(), harga_perkiraan: uang().optional(), catatan: zx.optStr(255) });
const prSchema = z.object({
  unit_id: zx.id('Unit pemohon wajib dipilih'),
  gudang_id: zx.id('Gudang tujuan wajib dipilih'),
  // Tanggal kebutuhan tidak boleh sebelum hari ini (zona RS) — PR untuk kebutuhan yang sudah lewat tidak bermakna.
  dibutuhkan_tgl: zx.optDate().refine((d) => !d || d >= formatDate(), 'Tanggal dibutuhkan tidak boleh sebelum hari ini'),
  justifikasi: zx.str(500, 'Justifikasi kebutuhan wajib diisi'),
  items: z.array(prItem).min(1, 'Minimal satu barang').max(200),
});

/** Parameter query ID opsional; tidak valid → 400 (bukan NaN masuk SQL → 500). */
function idQuery(v, nama) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw BadRequest(`${nama} tidak valid`);
  return n;
}

const listQuery = (req) => ({
  paging: parsePaging(req.query, { defaultSort: 'x.id', defaultDir: 'DESC' }),
  status: typeof req.query.status === 'string' && req.query.status ? req.query.status.split(',').slice(0, 8) : null,
});

logistikRouter.get('/pr', requirePermission('logistik.lihat', 'logistik.minta', 'logistik.setujui', 'logistik.beli'), async (req, res) => {
  const { paging, status } = listQuery(req);
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('x.status IN (?)');
    params.push(status);
  }
  if (paging.search) {
    where.push('(x.no_pr LIKE ? OR u.nama LIKE ? OR x.justifikasi LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  if (req.query.saya === 'true') {
    where.push('x.created_by = ?');
    params.push(req.user.id);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT x.id, x.no_pr, x.tanggal, x.dibutuhkan_tgl, x.status, x.justifikasi, u.nama AS unit_nama, g.nama AS gudang_nama, c.nama AS pemohon_nama,
              (SELECT COUNT(*) FROM logistik_pr_item i WHERE i.pr_id = x.id) AS jumlah_item,
              (SELECT COALESCE(SUM(i.qty * i.harga_perkiraan),0) FROM logistik_pr_item i WHERE i.pr_id = x.id) AS estimasi_total
         FROM logistik_pr x JOIN unit u ON u.id = x.unit_id JOIN unit g ON g.id = x.gudang_id JOIN pengguna c ON c.id = x.created_by
        ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM logistik_pr x JOIN unit u ON u.id = x.unit_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

logistikRouter.get('/pr/:id', requirePermission('logistik.lihat', 'logistik.minta', 'logistik.setujui', 'logistik.beli'), async (req, res) => ok(res, await pengadaan.getPR(paramId(req))));

logistikRouter.post('/pr', requirePermission('logistik.minta'), validate({ body: prSchema }), async (req, res) => {
  const r = await pengadaan.buatPR(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'logistik_pr', entitasId: r.id, data: { no: r.no_pr, items: req.body.items.length } });
  return created(res, await pengadaan.getPR(r.id));
});

logistikRouter.patch('/pr/:id', requirePermission('logistik.minta'), validate({ body: partialUpdate(prSchema) }), async (req, res) => {
  const id = paramId(req);
  await pengadaan.ubahPR(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'logistik_pr', entitasId: id });
  return ok(res, await pengadaan.getPR(id));
});

logistikRouter.post('/pr/:id/ajukan', requirePermission('logistik.minta'), async (req, res) => {
  const id = paramId(req);
  await pengadaan.ajukanPR(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'logistik_pr', entitasId: id, data: { status: 'DIAJUKAN' } });
  return ok(res, await pengadaan.getPR(id));
});

const putusanSchema = z.object({ setuju: zx.bool(), catatan: zx.optStr(255) });
logistikRouter.post('/pr/:id/putuskan', requireAuth, validate({ body: putusanSchema }), async (req, res) => {
  // Izin dicek di service (atasan pemohon ATAU level lebih tinggi + logistik.setujui).
  const id = paramId(req);
  await pengadaan.putuskanPR(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'logistik_pr', entitasId: id, data: { setuju: req.body.setuju, catatan: req.body.catatan } });
  return ok(res, await pengadaan.getPR(id));
});

logistikRouter.post('/pr/:id/batal', requirePermission('logistik.minta'), async (req, res) => {
  const id = paramId(req);
  await pengadaan.batalPR(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'logistik_pr', entitasId: id, data: { status: 'BATAL' } });
  return ok(res, await pengadaan.getPR(id));
});

// =============================================================================
// PURCHASE ORDER
// =============================================================================
const poSchema = z.object({
  pr_id: zx.optId(),
  pemasok_id: zx.id('Pemasok wajib dipilih'),
  gudang_id: zx.id('Gudang tujuan wajib dipilih'),
  tanggal_kirim: zx.optDate(),
  termin_hari: zx.num(z.number().int().min(0).max(365)).optional(),
  ppn_persen: zx.num(z.number().refine((v) => PPN_DIIZINKAN.includes(v), `PPN harus ${PPN_DIIZINKAN.join('/')}%`)).default(11),
  catatan: zx.optStr(500),
  items: z.array(z.object({ barang_id: zx.id(), qty: qty(), harga: uang(), diskon_persen: zx.numOr(0, z.number().min(0).max(100)) })).min(1).max(200),
});

logistikRouter.get('/po', requirePermission('logistik.lihat', 'logistik.beli', 'logistik.terima'), async (req, res) => {
  const { paging, status } = listQuery(req);
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('x.status IN (?)');
    params.push(status);
  }
  if (req.query.pemasok_id) {
    where.push('x.pemasok_id = ?');
    params.push(idQuery(req.query.pemasok_id, 'pemasok_id'));
  }
  if (paging.search) {
    where.push('(x.no_po LIKE ? OR p.nama LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT x.id, x.no_po, x.tanggal, x.tanggal_kirim, x.status, x.total, x.ppn_persen, p.nama AS pemasok_nama, g.nama AS gudang_nama, pr.no_pr,
              (SELECT COUNT(*) FROM logistik_po_item i WHERE i.po_id = x.id) AS jumlah_item,
              (SELECT COALESCE(SUM(i.qty_diterima) / NULLIF(SUM(i.qty),0), 0) FROM logistik_po_item i WHERE i.po_id = x.id) AS progres
         FROM logistik_po x JOIN pemasok p ON p.id = x.pemasok_id JOIN unit g ON g.id = x.gudang_id LEFT JOIN logistik_pr pr ON pr.id = x.pr_id
        ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM logistik_po x JOIN pemasok p ON p.id = x.pemasok_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

logistikRouter.get('/po/:id', requirePermission('logistik.lihat', 'logistik.beli', 'logistik.terima'), async (req, res) => ok(res, await pengadaan.getPO(paramId(req))));

logistikRouter.post('/po', requirePermission('logistik.beli'), validate({ body: poSchema }), async (req, res) => {
  const r = await pengadaan.buatPO(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'logistik_po', entitasId: r.id, data: { no: r.no_po, pr_id: req.body.pr_id ?? null } });
  return created(res, await pengadaan.getPO(r.id));
});

logistikRouter.post('/po/:id/terbitkan', requirePermission('logistik.beli'), async (req, res) => {
  const id = paramId(req);
  const r = await pengadaan.terbitkanPO(id, req.user);
  if (r?.menunggu_persetujuan) {
    await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: r.pengajuan_id, data: { jenis: 'PO_LOGISTIK', po_id: id } });
    return res.status(202).json({ success: true, data: { ...(await pengadaan.getPO(id)), persetujuan: r } });
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'logistik_po', entitasId: id, data: { status: 'DITERBITKAN' } });
  return ok(res, await pengadaan.getPO(id));
});

logistikRouter.post('/po/:id/batal', requirePermission('logistik.beli'), async (req, res) => {
  const id = paramId(req);
  await pengadaan.batalPO(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'logistik_po', entitasId: id, data: { status: 'BATAL' } });
  return ok(res, await pengadaan.getPO(id));
});

// =============================================================================
// PENERIMAAN, FAKTUR, RETUR
// =============================================================================
const grnSchema = z.object({
  po_id: zx.id('PO wajib dipilih'),
  no_faktur: zx.str(60, 'No. faktur wajib diisi'),
  tanggal_faktur: zx.optDate(),
  // Tanggal terima = tanggal jurnal persediaan & hutang → tidak boleh di masa depan (zona RS).
  tanggal: zx.optDate().refine((d) => !d || d <= formatDate(), 'Tanggal terima tidak boleh melebihi hari ini'),
  no_surat_jalan: zx.optStr(60),
  catatan: zx.optStr(255),
  items: z.array(z.object({ po_item_id: zx.id(), qty: qty(), no_batch: batch(), expired_at: zx.optDate() })).min(1).max(200),
});

logistikRouter.get('/penerimaan', requirePermission('logistik.lihat', 'logistik.terima'), async (req, res) => {
  const { paging } = listQuery(req);
  const where = ['1=1'];
  const params = [];
  if (paging.search) {
    where.push('(x.no_penerimaan LIKE ? OR p.nama LIKE ? OR po.no_po LIKE ? OR f.no_faktur LIKE ?)');
    for (let i = 0; i < 4; i++) params.push(likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const base = 'FROM logistik_penerimaan x JOIN pemasok p ON p.id = x.pemasok_id JOIN logistik_po po ON po.id = x.po_id JOIN unit g ON g.id = x.gudang_id LEFT JOIN faktur_pemasok f ON f.penerimaan_id = x.id';
  const [rows, count] = await Promise.all([
    query(`SELECT x.id, x.no_penerimaan, x.tanggal, x.total, p.nama AS pemasok_nama, po.no_po, g.nama AS gudang_nama, f.no_faktur, f.jatuh_tempo, f.status AS status_faktur ${base} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total ${base} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

logistikRouter.get('/penerimaan/:id', requirePermission('logistik.lihat', 'logistik.terima'), async (req, res) => ok(res, await pengadaan.getPenerimaan(paramId(req))));

logistikRouter.post('/penerimaan', requirePermission('logistik.terima'), validate({ body: grnSchema }), async (req, res) => {
  const r = await pengadaan.terimaBarang(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'logistik_penerimaan', entitasId: r.id, data: { no: r.no_penerimaan, po_id: req.body.po_id, total: r.total } });
  return created(res, await pengadaan.getPenerimaan(r.id));
});

logistikRouter.get('/faktur', requirePermission('logistik.lihat', 'logistik.terima'), async (req, res) => {
  const { paging } = listQuery(req);
  const where = ['1=1'];
  const params = [];
  if (req.query.status) {
    where.push('f.status IN (?)');
    params.push(String(req.query.status).split(','));
  }
  if (req.query.jatuh_tempo_hari) {
    where.push("f.status <> 'LUNAS' AND f.jatuh_tempo <= DATE_ADD(CURDATE(), INTERVAL ? DAY)");
    params.push(Math.min(365, Number(req.query.jatuh_tempo_hari) || 0));
  }
  if (paging.search) {
    where.push('(f.no_faktur LIKE ? OR p.nama LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const base = 'FROM faktur_pemasok f JOIN pemasok p ON p.id = f.pemasok_id JOIN logistik_penerimaan g ON g.id = f.penerimaan_id';
  const [rows, count] = await Promise.all([
    query(
      `SELECT f.*, p.nama AS pemasok_nama, g.no_penerimaan, (f.total - f.retur_total - f.dibayar) AS sisa, DATEDIFF(f.jatuh_tempo, CURDATE()) AS hari_ke_jatuh_tempo
         ${base} ${w} ORDER BY f.jatuh_tempo ASC, f.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${base} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

const returSchema = z.object({
  penerimaan_id: zx.id(),
  alasan: zx.str(255, 'Alasan retur wajib diisi'),
  items: z.array(z.object({ penerimaan_item_id: zx.id(), qty: qty() })).min(1).max(200),
});

logistikRouter.get('/retur', requirePermission('logistik.lihat', 'logistik.terima'), async (req, res) => {
  const { paging } = listQuery(req);
  const params = [];
  let w = '';
  if (paging.search) {
    w = 'WHERE (x.no_retur LIKE ? OR p.nama LIKE ? OR g.no_penerimaan LIKE ?)';
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  const base = 'FROM logistik_retur x JOIN pemasok p ON p.id = x.pemasok_id JOIN logistik_penerimaan g ON g.id = x.penerimaan_id';
  const [rows, count] = await Promise.all([
    query(`SELECT x.*, p.nama AS pemasok_nama, g.no_penerimaan ${base} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total ${base} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

logistikRouter.get('/retur/:id', requirePermission('logistik.lihat', 'logistik.terima'), async (req, res) => {
  const id = paramId(req);
  const r = await queryOne(
    `SELECT x.*, p.nama AS pemasok_nama, p.alamat AS pemasok_alamat, g.no_penerimaan, g.tanggal AS tanggal_penerimaan, po.no_po, f.no_faktur, u.nama AS gudang_nama, c.nama AS dibuat_nama
       FROM logistik_retur x JOIN pemasok p ON p.id = x.pemasok_id JOIN logistik_penerimaan g ON g.id = x.penerimaan_id JOIN logistik_po po ON po.id = g.po_id
       JOIN unit u ON u.id = x.gudang_id LEFT JOIN faktur_pemasok f ON f.penerimaan_id = g.id LEFT JOIN pengguna c ON c.id = x.created_by WHERE x.id = ?`,
    [id],
  );
  if (!r) throw NotFound('Retur');
  r.items = await query('SELECT i.*, b.kode, b.nama, b.satuan, pi.expired_at FROM logistik_retur_item i JOIN barang b ON b.id = i.barang_id LEFT JOIN logistik_penerimaan_item pi ON pi.id = i.penerimaan_item_id WHERE i.retur_id = ? ORDER BY i.id', [id]);
  return ok(res, r);
});

logistikRouter.post('/retur', requirePermission('logistik.terima'), validate({ body: returSchema }), async (req, res) => {
  const r = await pengadaan.returPemasok(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'logistik_retur', entitasId: r.id, data: { no: r.no_retur, total: r.total } });
  return created(res, r);
});

// =============================================================================
// PERMINTAAN UNIT (permintaan barang unit)
// =============================================================================
const ampSchema = z.object({
  unit_peminta_id: zx.id('Unit peminta wajib dipilih'),
  gudang_id: zx.id('Gudang wajib dipilih'),
  keperluan: zx.optStr(255),
  ajukan: zx.bool().default(false),
  items: z.array(z.object({ barang_id: zx.id(), qty: qty(), catatan: zx.optStr(255) })).min(1).max(200),
});

logistikRouter.get('/permintaan-unit', requirePermission('logistik.lihat', 'logistik.minta', 'logistik.gudang', 'logistik.setujui'), async (req, res) => {
  const { paging, status } = listQuery(req);
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('x.status IN (?)');
    params.push(status);
  }
  for (const [qk, col] of [['unit_id', 'x.unit_peminta_id'], ['gudang_id', 'x.gudang_id']]) {
    if (req.query[qk]) {
      where.push(`${col} = ?`);
      params.push(idQuery(req.query[qk], qk));
    }
  }
  if (paging.search) {
    where.push('(x.no_permintaan LIKE ? OR u.nama LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const base = 'FROM logistik_permintaan_unit x JOIN unit u ON u.id = x.unit_peminta_id JOIN unit g ON g.id = x.gudang_id JOIN pengguna c ON c.id = x.created_by';
  const [rows, count] = await Promise.all([
    query(
      `SELECT x.id, x.no_permintaan, x.tanggal, x.status, x.keperluan, u.nama AS unit_nama, g.nama AS gudang_nama, c.nama AS pemohon_nama,
              (SELECT COUNT(*) FROM logistik_permintaan_unit_item i WHERE i.permintaan_id = x.id) AS jumlah_item
         ${base} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${base} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

logistikRouter.get('/permintaan-unit/:id', requirePermission('logistik.lihat', 'logistik.minta', 'logistik.gudang', 'logistik.setujui'), async (req, res) => ok(res, await amp.getPermintaanUnit(paramId(req))));

logistikRouter.post('/permintaan-unit', requirePermission('logistik.minta'), validate({ body: ampSchema }), async (req, res) => {
  const r = await amp.buatPermintaanUnit(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'logistik_permintaan_unit', entitasId: r.id, data: { no: r.no_permintaan } });
  return created(res, await amp.getPermintaanUnit(r.id));
});

const ampAction = (fn, perm, schema, label) => [
  ...(perm ? [requirePermission(...perm)] : []),
  ...(schema ? [validate({ body: schema })] : []),
  async (req, res) => {
    const id = paramId(req);
    await fn(id, req.body ?? {}, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'logistik_permintaan_unit', entitasId: id, data: { aksi: label, ...(req.body ?? {}) } });
    return ok(res, await amp.getPermintaanUnit(id));
  },
];

logistikRouter.post('/permintaan-unit/:id/ajukan', ...ampAction((id, _b, u) => amp.ajukanPermintaanUnit(id, u), ['logistik.minta'], null, 'ajukan'));
logistikRouter.post(
  '/permintaan-unit/:id/putuskan',
  ...ampAction(amp.putuskanPermintaanUnit, null, z.object({ setuju: zx.bool(), catatan: zx.optStr(255), items: z.array(z.object({ id: zx.id(), qty_setuju: zx.num(z.number().min(0)) })).optional() }), 'putuskan'),
);
logistikRouter.post('/permintaan-unit/:id/distribusi', ...ampAction(amp.distribusiPermintaanUnit, ['logistik.gudang'], z.object({ items: z.array(z.object({ id: zx.id(), qty_kirim: zx.num(z.number().min(0)) })).optional() }), 'distribusi'));
logistikRouter.post('/permintaan-unit/:id/terima', ...ampAction(amp.terimaPermintaanUnit, ['logistik.minta', 'logistik.gudang'], z.object({ items: z.array(z.object({ id: zx.id(), qty_terima: zx.num(z.number().min(0)) })).optional() }), 'terima'));
logistikRouter.post('/permintaan-unit/:id/batal', ...ampAction((id, _b, u) => amp.batalPermintaanUnit(id, u), ['logistik.minta'], null, 'batal'));

// =============================================================================
// GUDANG & STOK UNIT
// =============================================================================
const stokQuery = z.object({
  unit_id: zx.id('Gudang / unit wajib dipilih'),
  q: z.string().trim().max(100).optional(),
  jenis: z.string().max(20).optional(),
  hampir_habis: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

logistikRouter.get('/gudang/stok', requirePermission('logistik.gudang', 'logistik.lihat', 'logistik.minta'), validate({ query: stokQuery }), async (req, res) => {
  const q = req.validQuery;
  await assertDepoBilaFarmasi(req.user, q.unit_id); // KEAMANAN: depo farmasi hanya depo penugasan
  const paging = parsePaging(q, {});
  const params = [q.unit_id];
  const extra = [];
  if (paging.search) {
    extra.push('(b.nama LIKE ? OR b.kode LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  if (q.jenis) {
    extra.push('b.jenis = ?');
    params.push(q.jenis);
  }
  const having = q.hampir_habis === 'true' ? 'AND x.qty_layak <= b.stok_minimum' : '';
  const sql = `
    FROM (SELECT s.barang_id, SUM(s.qty) AS qty_total,
                 SUM(CASE WHEN s.expired_at IS NULL OR s.expired_at >= CURDATE() THEN s.qty ELSE 0 END) AS qty_layak,
                 MIN(CASE WHEN s.qty > 0 THEN s.expired_at END) AS expired_terdekat,
                 SUM(s.qty * s.harga_beli) AS nilai
            FROM stok s WHERE s.unit_id = ? GROUP BY s.barang_id) x
    JOIN barang b ON b.id = x.barang_id
    WHERE b.deleted_at IS NULL AND x.qty_total > 0 ${extra.length ? `AND ${extra.join(' AND ')}` : ''} ${having}`;
  const [rows, count] = await Promise.all([
    query(`SELECT b.id, b.kode, b.nama, b.satuan, b.jenis, b.kategori_umum, b.stok_minimum, x.qty_total, x.qty_layak, x.expired_terdekat, ROUND(x.nilai) AS nilai,
                  (x.qty_layak <= b.stok_minimum) AS flag_habis ${sql} ORDER BY b.nama LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total, COALESCE(ROUND(SUM(x.nilai)),0) AS nilai_total ${sql}`, params),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), nilai_total: count.nilai_total });
});

logistikRouter.get('/gudang/batch', requirePermission('logistik.gudang', 'logistik.lihat', 'logistik.minta'), validate({ query: z.object({ barang_id: zx.id(), unit_id: zx.id() }) }), async (req, res) => {
  await assertDepoBilaFarmasi(req.user, req.validQuery.unit_id);
  const rows = await query(
    `SELECT id, no_batch, expired_at, qty, harga_beli, (expired_at IS NOT NULL AND expired_at < CURDATE()) AS is_expired
       FROM stok WHERE barang_id = ? AND unit_id = ? AND qty > 0 ORDER BY expired_at IS NULL, expired_at, id`,
    [req.validQuery.barang_id, req.validQuery.unit_id],
  );
  return ok(res, rows);
});

const kartuQuery = z.object({ barang_id: zx.id(), unit_id: zx.id(), dari: zx.optDate(), sampai: zx.optDate() });
logistikRouter.get('/gudang/kartu', requirePermission('logistik.gudang', 'logistik.lihat'), validate({ query: kartuQuery }), async (req, res) => {
  const { barang_id, unit_id, dari, sampai } = req.validQuery;
  await assertDepoBilaFarmasi(req.user, unit_id);
  const awal = dari ?? '1970-01-01';
  const saldoAwal = await queryOne('SELECT COALESCE(SUM(qty),0) AS s FROM stok_mutasi WHERE barang_id = ? AND unit_id = ? AND created_at < ?', [barang_id, unit_id, awal]);
  const params = [barang_id, unit_id, awal];
  let batasAkhir = '';
  if (sampai) {
    batasAkhir = 'AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY)';
    params.push(sampai);
  }
  const rows = await query(
    `SELECT m.id, m.no_batch, m.jenis, m.qty, m.ref_tipe, m.keterangan, m.created_at, u.nama AS oleh
       FROM stok_mutasi m LEFT JOIN pengguna u ON u.id = m.created_by
      WHERE m.barang_id = ? AND m.unit_id = ? AND m.created_at >= ? ${batasAkhir}
      ORDER BY m.created_at, m.id LIMIT 2000`,
    params,
  );
  let saldo = Number(saldoAwal.s);
  const out = rows.map((r) => {
    saldo = Math.round((saldo + Number(r.qty)) * 100) / 100;
    return { ...r, saldo };
  });
  const barang = await queryOne('SELECT kode, nama, satuan FROM barang WHERE id = ?', [barang_id]);
  return ok(res, { barang, saldo_awal: Number(saldoAwal.s), rows: out });
});

const opnameSchema = z.object({
  unit_id: zx.id(),
  barang_id: zx.id(),
  no_batch: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._\-/]+$/, 'No. batch hanya huruf, angka, . _ - /').default('-'),
  expired_at: zx.optDate(),
  // null/"" ditolak — z.coerce.number() akan mengubahnya menjadi 0 dan stok batch ter-nol-kan diam-diam.
  qty_fisik: zx.num(z.number().min(0).max(10_000_000), 'Jumlah fisik wajib diisi'),
  alasan: zx.str(255, 'Keterangan opname wajib diisi'),
});
logistikRouter.post('/gudang/opname', requirePermission('logistik.gudang'), validate({ body: opnameSchema }), async (req, res) => {
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    await assertUnit(b.unit_id, conn);
    if (!bolehUnit(req.user, b.unit_id)) throw Forbidden('Anda tidak memiliki akses ke gudang / unit ini');
    await assertDepoBilaFarmasi(req.user, b.unit_id, conn);
    return setFisik(conn, { barangId: b.barang_id, unitId: b.unit_id, noBatch: b.no_batch, expiredAt: b.expired_at ?? null, qtyFisik: b.qty_fisik, keterangan: `Opname: ${b.alasan}`, userId: req.user.id });
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_opname', entitasId: b.barang_id, data: { ...b, ...hasil } });
  return ok(res, hasil);
});

const pemakaianSchema = z.object({ unit_id: zx.id(), keterangan: zx.optStr(200), items: z.array(z.object({ barang_id: zx.id(), qty: qty() })).min(1).max(100) });
logistikRouter.post('/gudang/pemakaian', requirePermission('logistik.minta', 'logistik.gudang'), validate({ body: pemakaianSchema }), async (req, res) => {
  await assertDepoBilaFarmasi(req.user, req.body.unit_id);
  const r = await amp.catatPemakaian(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'pemakaian_unit', entitasId: req.body.unit_id, data: { no: r.no_pemakaian, items: req.body.items } });
  return created(res, r);
});

// =============================================================================
// PERENCANAAN
// =============================================================================
const rencanaQuery = z.object({
  gudang_id: zx.id('Gudang wajib dipilih'),
  bulan: z.coerce.number().int().min(1).max(12).default(3),
  safety_hari: z.coerce.number().int().min(0).max(180).default(7),
  review_hari: z.coerce.number().int().min(1).max(180).default(30),
  hanya_saran: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(100).optional(),
});
logistikRouter.get('/perencanaan', requirePermission('logistik.lihat', 'logistik.beli'), validate({ query: rencanaQuery }), async (req, res) => {
  const q = req.validQuery;
  return ok(res, await laporanPerencanaan({ gudangId: q.gudang_id, bulan: q.bulan, safetyHari: q.safety_hari, reviewHari: q.review_hari, hanyaSaran: q.hanya_saran === 'true', q: q.q }));
});

// =============================================================================
// PERSETUJUAN & RINGKASAN
// =============================================================================
logistikRouter.get('/persetujuan', async (req, res) => {
  const [prs, amps] = await Promise.all([
    query(
      `SELECT 'PR' AS tipe, x.id, x.no_pr AS nomor, x.tanggal, x.justifikasi AS keterangan, x.created_by, u.nama AS unit_nama, c.nama AS pemohon_nama, x.diajukan_at,
              (SELECT COALESCE(SUM(i.qty * i.harga_perkiraan),0) FROM logistik_pr_item i WHERE i.pr_id = x.id) AS nilai
         FROM logistik_pr x JOIN unit u ON u.id = x.unit_id JOIN pengguna c ON c.id = x.created_by WHERE x.status = 'DIAJUKAN' ORDER BY x.diajukan_at LIMIT 200`,
    ),
    query(
      `SELECT 'PERMINTAAN_UNIT' AS tipe, x.id, x.no_permintaan AS nomor, x.tanggal, x.keperluan AS keterangan, x.created_by, u.nama AS unit_nama, c.nama AS pemohon_nama, x.diajukan_at, NULL AS nilai
         FROM logistik_permintaan_unit x JOIN unit u ON u.id = x.unit_peminta_id JOIN pengguna c ON c.id = x.created_by WHERE x.status = 'DIAJUKAN' ORDER BY x.diajukan_at LIMIT 200`,
    ),
  ]);
  // Saring hanya yang boleh diputuskan pengguna ini (aturan sama dengan saat memutuskan).
  const out = [];
  for (const row of [...prs, ...amps]) {
    try {
      await assertCanApprove(req.user, row.created_by, 'logistik.setujui');
      out.push(row);
    } catch {
      /* bukan wewenang pengguna ini */
    }
  }
  return ok(res, out);
});

logistikRouter.get('/ringkasan', requirePermission('logistik.lihat'), async (_req, res) => {
  const [[pr], [po], [faktur], [amp], [stok], [alat]] = await Promise.all([
    query("SELECT SUM(status = 'DIAJUKAN') AS menunggu, SUM(status = 'DISETUJUI') AS siap_po FROM logistik_pr"),
    query("SELECT COUNT(*) AS terbuka, COALESCE(SUM(total),0) AS nilai FROM logistik_po WHERE status IN ('DITERBITKAN','SEBAGIAN')"),
    query(
      `SELECT SUM(jatuh_tempo < CURDATE()) AS lewat, SUM(jatuh_tempo BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)) AS minggu_ini,
              COALESCE(SUM(total - retur_total - dibayar),0) AS sisa_hutang FROM faktur_pemasok WHERE status <> 'LUNAS'`,
    ),
    query("SELECT SUM(status = 'DIAJUKAN') AS menunggu_setuju, SUM(status = 'DISETUJUI') AS menunggu_distribusi FROM logistik_permintaan_unit"),
    query(
      `SELECT COUNT(*) AS di_bawah_minimum FROM (
         SELECT b.id FROM barang b JOIN stok s ON s.barang_id = b.id JOIN unit u ON u.id = s.unit_id AND u.jenis = 'GUDANG'
          WHERE b.deleted_at IS NULL AND b.stok_minimum > 0
          GROUP BY b.id, b.stok_minimum HAVING SUM(CASE WHEN s.expired_at IS NULL OR s.expired_at >= CURDATE() THEN s.qty ELSE 0 END) <= b.stok_minimum) z`,
    ),
    query(
      `SELECT (SELECT COUNT(*) FROM alat_perbaikan WHERE status NOT IN ('SELESAI','TIDAK_BISA_DIPERBAIKI')) AS wo_terbuka,
              (SELECT COUNT(*) FROM alat a WHERE a.deleted_at IS NULL AND a.status <> 'DIHAPUS' AND a.wajib_kalibrasi = 1
                 -- Sama dengan filter /alat?kalibrasi=jatuh_tempo: mengikuti kalibrasi TERAKHIR (TIDAK_LAIK = jatuh tempo).
                 AND COALESCE((SELECT IF(k.hasil = 'LAIK', k.berlaku_sampai, '1970-01-01') FROM alat_kalibrasi k
                                WHERE k.alat_id = a.id ORDER BY k.tanggal DESC, k.id DESC LIMIT 1), '1970-01-01') <= DATE_ADD(CURDATE(), INTERVAL 30 DAY)) AS kalibrasi_jatuh_tempo`,
    ),
  ]);
  const n = (v) => Number(v ?? 0);
  return ok(res, {
    pr_menunggu: n(pr.menunggu), pr_siap_po: n(pr.siap_po),
    po_terbuka: n(po.terbuka), po_nilai: n(po.nilai),
    faktur_lewat_tempo: n(faktur.lewat), faktur_minggu_ini: n(faktur.minggu_ini), sisa_hutang: n(faktur.sisa_hutang),
    permintaan_unit_menunggu_setuju: n(amp.menunggu_setuju), permintaan_unit_menunggu_distribusi: n(amp.menunggu_distribusi),
    stok_di_bawah_minimum: n(stok.di_bawah_minimum),
    wo_terbuka: n(alat.wo_terbuka), kalibrasi_jatuh_tempo: n(alat.kalibrasi_jatuh_tempo),
  });
});
