/**
 * FORMULARIUM RS & ATRIBUT KESELAMATAN OBAT (P1-10) + ATURAN SERAH OBAT (P2-20)
 * — dipasang di /api/v1/farmasi-klinis
 *
 *   GET    /obat?q=&aware=&lasa=1&status=&antibiotik=1&page=&limit=   obat + atribut keselamatan + status formularium
 *   PATCH  /obat/:id                     LASA, tall-man, ATC, kelas alergi, AWaRe, DDD, high-alert
 *   GET    /formularium?q=&status=       daftar formularium RS (untuk cetak & pencarian)
 *   PUT    /formularium/:barangId        tetapkan status + restriksi (upsert)
 *   DELETE /formularium/:barangId        keluarkan dari daftar formularium
 *   GET    /lasa   POST /lasa   DELETE /lasa/:id                       pasangan obat LASA
 *   GET    /kebijakan   PUT /kebijakan                                 kebijakan PPRA & formularium
 *   GET    /serah-obat  PUT /serah-obat/:penjaminId                    syarat serah obat per penjamin
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { validAtc } from '../../core/standar/klinis.js';
import { kelasDariAtc } from '../alergi/alergi.rules.js';
import { invalidateKebijakan, kebijakan, KEBIJAKAN_BAWAAN } from './keselamatan.service.js';
import { SYARAT } from './serah-obat.service.js';
import { tallmanCocok } from './farmasi-klinis.rules.js';

export const formulariumRouter = Router();

const LIHAT = ['formularium.lihat', 'formularium.kelola', 'ppra.lihat', 'ppra.kelola', 'cdss.kelola', 'farmasi.telaah', 'farmasi.resep'];
const KELOLA_OBAT = ['formularium.kelola', 'ppra.kelola', 'cdss.kelola'];
const enumOpt = (list) => z.preprocess((v) => (v === '' ? null : v), z.enum(list).nullable().optional());
const strList = (max) => z.preprocess((v) => (v === '' || v === null ? null : v), z.array(z.string().trim().min(1).max(60)).max(max).nullable().optional());

// ---- Obat & atribut keselamatan ----------------------------------------------
formulariumRouter.get('/obat', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { nama: 'b.nama', kode: 'b.kode', atc: 'b.atc_kode' }, defaultSort: 'b.nama', defaultDir: 'ASC' });
  const where = ["b.deleted_at IS NULL", "b.jenis = 'OBAT'"];
  const params = [];
  if (paging.search) {
    where.push('(b.nama LIKE ? OR b.nama_generik LIKE ? OR b.kode LIKE ? OR b.atc_kode LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  if (['ACCESS', 'WATCH', 'RESERVE'].includes(String(req.query.aware))) {
    where.push('b.aware = ?');
    params.push(String(req.query.aware));
  }
  if (req.query.lasa === '1') where.push('b.lasa = 1');
  if (req.query.antibiotik === '1') where.push("(b.aware IS NOT NULL OR b.atc_kode LIKE 'J01%')");
  if (['FORMULARIUM', 'RESTRIKSI', 'NON_FORMULARIUM'].includes(String(req.query.status))) {
    where.push('f.status = ?');
    params.push(String(req.query.status));
  } else if (req.query.status === 'BELUM') where.push('f.id IS NULL');
  const from = 'FROM barang b LEFT JOIN formularium_rs f ON f.barang_id = b.id';
  const [rows, total] = await Promise.all([
    query(
      `SELECT b.id, b.kode, b.nama, b.nama_generik, b.bentuk, b.kekuatan, b.satuan, b.golongan, b.is_fornas, b.high_alert, b.lasa, b.nama_tallman,
              b.atc_kode, b.kelas_alergi, b.aware, b.ddd_nilai, b.ddd_satuan, b.ddd_rute, b.kandungan_ddd, b.kfa_kode, b.aktif,
              f.status AS formularium_status, f.restriksi_spesialis, f.restriksi_indikasi, f.restriksi_icd, f.maks_qty_resep, f.maks_hari, f.hanya_layanan, f.catatan AS formularium_catatan
         ${from} WHERE ${where.join(' AND ')} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS n ${from} WHERE ${where.join(' AND ')}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, kelas_alergi_efektif: r.kelas_alergi || kelasDariAtc(r.atc_kode) })), pageMeta(paging, total.n));
});

const obatSchema = z.object({
  lasa: zx.bool().optional(),
  high_alert: zx.bool().optional(),
  nama_tallman: zx.optStr(200),
  atc_kode: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().refine(validAtc, 'Kode ATC WHO tidak valid (mis. J01CA04)').nullable().optional()),
  kelas_alergi: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(/^[A-Z0-9_]{2,40}$/, 'Huruf kapital/angka/garis bawah').nullable().optional()),
  aware: enumOpt(['ACCESS', 'WATCH', 'RESERVE']),
  ddd_nilai: zx.optNum(z.number().positive('DDD harus > 0').max(100_000)),
  ddd_satuan: enumOpt(['g', 'mg', 'mcg', 'MU', 'U', 'TU', 'mmol', 'ml', 'UD']),
  ddd_rute: enumOpt(['O', 'P', 'R', 'Inhal', 'N', 'SL', 'TD', 'V']),
  kandungan_ddd: zx.optNum(z.number().positive().max(1_000_000)),
});

formulariumRouter.patch('/obat/:id', requirePermission(...KELOLA_OBAT), validate({ body: obatSchema }), async (req, res) => {
  const id = paramId(req);
  const b = await queryOne("SELECT * FROM barang WHERE id = ? AND deleted_at IS NULL AND jenis = 'OBAT'", [id]);
  if (!b) throw NotFound('Obat');
  const d = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  // Tall-man: hanya beda kapitalisasi dari nama (mis. hidrOKSIzin) — mencegah nama tampilan menyimpang.
  if (d.nama_tallman && !tallmanCocok(d.nama_tallman, b.nama)) {
    throw ValidationError({ nama_tallman: 'Nama tall-man harus sama dengan nama obat, hanya berbeda huruf kapital (mis. hidrOKSIzin)' });
  }
  const akhir = { ...b, ...d };
  if (akhir.ddd_nilai != null && !akhir.ddd_satuan) throw ValidationError({ ddd_satuan: 'Satuan DDD wajib diisi' });
  if (akhir.ddd_nilai != null && !akhir.ddd_rute) throw ValidationError({ ddd_rute: 'Rute DDD wajib diisi (O/P/...)' });
  const cols = Object.keys(d);
  if (cols.length) {
    await query(`UPDATE barang SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => (typeof d[c] === 'boolean' ? (d[c] ? 1 : 0) : d[c])), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'barang_keselamatan', entitasId: id, data: d });
  }
  return ok(res, await queryOne('SELECT id, kode, nama, lasa, nama_tallman, high_alert, atc_kode, kelas_alergi, aware, ddd_nilai, ddd_satuan, ddd_rute, kandungan_ddd FROM barang WHERE id = ?', [id]));
});

// ---- Formularium RS ----------------------------------------------------------
formulariumRouter.get('/formularium', requirePermission(...LIHAT), async (req, res) => {
  const where = ['b.deleted_at IS NULL'];
  const params = [];
  if (['FORMULARIUM', 'RESTRIKSI', 'NON_FORMULARIUM'].includes(String(req.query.status))) {
    where.push('f.status = ?');
    params.push(String(req.query.status));
  }
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  if (q) {
    where.push('(b.nama LIKE ? OR b.nama_generik LIKE ? OR b.kode LIKE ?)');
    params.push(likeParam(q), likeParam(q), likeParam(q));
  }
  const rows = await query(
    `SELECT f.*, b.kode, b.nama, b.nama_generik, b.bentuk, b.kekuatan, b.satuan, b.golongan, b.is_fornas, b.kelas_terapi, b.aware, b.lasa, b.nama_tallman, b.high_alert, b.atc_kode
       FROM formularium_rs f JOIN barang b ON b.id = f.barang_id
      WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(b.kelas_terapi, 'zzz'), b.nama LIMIT 2000`,
    params,
  );
  return ok(res, rows);
});

const formSchema = z
  .object({
    status: z.enum(['FORMULARIUM', 'RESTRIKSI', 'NON_FORMULARIUM'], { error: 'Status wajib dipilih' }),
    restriksi_spesialis: strList(20),
    restriksi_indikasi: zx.optStr(500),
    restriksi_icd: z.preprocess(
      (v) => (v === '' || v === null ? null : Array.isArray(v) ? v.map((x) => String(x).trim().toUpperCase()).filter(Boolean) : v),
      z.array(z.string().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'Awalan ICD-10 mis. A41 atau J18.9')).max(50).nullable().optional(),
    ),
    maks_qty_resep: zx.optNum(z.number().positive().max(100_000)),
    maks_hari: zx.optNum(z.number().int().positive().max(365)),
    hanya_layanan: z.preprocess((v) => (v === '' || v === null ? null : v), z.array(z.enum(['RJ', 'IGD', 'RI'])).max(3).nullable().optional()),
    catatan: zx.optStr(500),
    sk_nomor: zx.optStr(80),
    berlaku_mulai: zx.optDate(),
  })
  .superRefine((b, ctx) => {
    if (b.status !== 'RESTRIKSI') return;
    const ada = (b.restriksi_spesialis?.length ?? 0) + (b.restriksi_icd?.length ?? 0) + (b.hanya_layanan?.length ?? 0) + (b.restriksi_indikasi ? 1 : 0) + (b.maks_qty_resep ? 1 : 0);
    if (!ada) ctx.addIssue({ code: 'custom', path: ['restriksi_indikasi'], message: 'Status RESTRIKSI wajib memiliki minimal satu aturan restriksi' });
  });

formulariumRouter.put('/formularium/:barangId', requirePermission('formularium.kelola'), validate({ body: formSchema }), async (req, res) => {
  const barangId = paramId(req, 'barangId');
  const b = await queryOne("SELECT id, jenis FROM barang WHERE id = ? AND deleted_at IS NULL", [barangId]);
  if (!b) throw NotFound('Obat');
  if (b.jenis !== 'OBAT') throw ValidationError({ status: 'Formularium hanya untuk obat' });
  const d = req.body;
  const isRes = d.status === 'RESTRIKSI';
  const vals = {
    status: d.status,
    restriksi_spesialis: isRes && d.restriksi_spesialis?.length ? JSON.stringify(d.restriksi_spesialis) : null,
    restriksi_indikasi: isRes ? (d.restriksi_indikasi ?? null) : null,
    restriksi_icd: isRes && d.restriksi_icd?.length ? JSON.stringify(d.restriksi_icd) : null,
    maks_qty_resep: isRes ? (d.maks_qty_resep ?? null) : null,
    maks_hari: isRes ? (d.maks_hari ?? null) : null,
    hanya_layanan: isRes && d.hanya_layanan?.length ? JSON.stringify(d.hanya_layanan) : null,
    catatan: d.catatan ?? null,
    sk_nomor: d.sk_nomor ?? null,
    berlaku_mulai: d.berlaku_mulai ?? null,
  };
  const cols = Object.keys(vals);
  await query(
    `INSERT INTO formularium_rs (barang_id, ${cols.join(', ')}, updated_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)
     ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c} = VALUES(${c})`).join(', ')}, updated_by = VALUES(updated_by)`,
    [barangId, ...cols.map((c) => vals[c]), req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'formularium_rs', entitasId: barangId, data: vals });
  return ok(res, await queryOne('SELECT * FROM formularium_rs WHERE barang_id = ?', [barangId]));
});

formulariumRouter.delete('/formularium/:barangId', requirePermission('formularium.kelola'), async (req, res) => {
  const barangId = paramId(req, 'barangId');
  const r = await query('DELETE FROM formularium_rs WHERE barang_id = ?', [barangId]);
  if (!r.affectedRows) throw NotFound('Data formularium');
  await audit(req, { aksi: 'DELETE', entitas: 'formularium_rs', entitasId: barangId });
  return ok(res, { barang_id: barangId });
});

// ---- Pasangan LASA ----------------------------------------------------------------
formulariumRouter.get('/lasa', requirePermission(...LIHAT, 'emar.lihat'), async (_req, res) => {
  const rows = await query(
    `SELECT l.*, ba.nama AS nama_a, ba.nama_tallman AS tallman_a, ba.kekuatan AS kekuatan_a, bb.nama AS nama_b, bb.nama_tallman AS tallman_b, bb.kekuatan AS kekuatan_b
       FROM barang_lasa l JOIN barang ba ON ba.id = l.barang_a JOIN barang bb ON bb.id = l.barang_b ORDER BY ba.nama, bb.nama`,
  );
  return ok(res, rows);
});

formulariumRouter.post(
  '/lasa',
  requirePermission('formularium.kelola', 'cdss.kelola'),
  validate({ body: z.object({ barang_a: zx.id('Obat pertama wajib dipilih'), barang_b: zx.id('Obat kedua wajib dipilih'), jenis: z.enum(['NAMA_MIRIP', 'UCAPAN_MIRIP', 'KEMASAN_MIRIP']).default('NAMA_MIRIP'), catatan: zx.optStr(255) }) }),
  async (req, res) => {
    let { barang_a: a, barang_b: b } = req.body;
    if (a === b) throw ValidationError({ barang_b: 'Pilih dua obat yang berbeda' });
    if (a > b) [a, b] = [b, a];
    const id = await transaction(async (conn) => {
      const n = await query("SELECT id FROM barang WHERE id IN (?, ?) AND deleted_at IS NULL AND jenis = 'OBAT'", [a, b], conn);
      if (n.length !== 2) throw ValidationError({ barang_b: 'Obat tidak ditemukan' });
      const ada = await queryOne('SELECT id FROM barang_lasa WHERE barang_a = ? AND barang_b = ?', [a, b], conn);
      if (ada) throw Conflict('Pasangan LASA ini sudah tercatat');
      const r = await query('INSERT INTO barang_lasa (barang_a, barang_b, jenis, catatan, created_by) VALUES (?, ?, ?, ?, ?)', [a, b, req.body.jenis, req.body.catatan ?? null, req.user.id], conn);
      // Kedua obat otomatis ditandai LASA.
      await query('UPDATE barang SET lasa = 1 WHERE id IN (?, ?)', [a, b], conn);
      return r.insertId;
    });
    await audit(req, { aksi: 'CREATE', entitas: 'barang_lasa', entitasId: id, data: { barang_a: a, barang_b: b, jenis: req.body.jenis } });
    return ok(res, await queryOne('SELECT * FROM barang_lasa WHERE id = ?', [id]));
  },
);

formulariumRouter.delete('/lasa/:id', requirePermission('formularium.kelola', 'cdss.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM barang_lasa WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Pasangan LASA');
  await audit(req, { aksi: 'DELETE', entitas: 'barang_lasa', entitasId: id });
  return ok(res, { id });
});

// ---- Kebijakan -------------------------------------------------------------------
formulariumRouter.get('/kebijakan', requirePermission(...LIHAT, 'ppra.ajukan', 'ppra.setujui'), async (_req, res) => ok(res, await kebijakan()));

formulariumRouter.put(
  '/kebijakan',
  requirePermission('formularium.kelola', 'ppra.kelola'),
  validate({ body: z.object({ ppra_watch_wajib_setuju: zx.bool().optional(), ppra_darurat_izinkan: zx.bool().optional(), formularium_ketat: zx.bool().optional(), cdss_tahan_dosis_maks: zx.bool().optional() }) }),
  async (req, res) => {
    for (const [k, v] of Object.entries(req.body)) {
      if (v === undefined || !(k in KEBIJAKAN_BAWAAN)) continue;
      await query(
        'INSERT INTO farmasi_kebijakan (kunci, nilai, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)',
        [k, JSON.stringify(v), req.user.id],
      );
    }
    invalidateKebijakan();
    await audit(req, { aksi: 'UPDATE', entitas: 'farmasi_kebijakan', data: req.body });
    return ok(res, await kebijakan());
  },
);

// ---- Syarat serah obat per penjamin (P2-20) ----------------------------------------
formulariumRouter.get('/serah-obat', requirePermission(...LIHAT, 'pengaturan.ubah', 'kasir.lihat'), async (_req, res) => {
  const rows = await query('SELECT id, kode, nama, jenis, serah_obat_syarat, aktif FROM penjamin WHERE deleted_at IS NULL ORDER BY jenis, nama');
  return ok(res, rows);
});

formulariumRouter.put(
  '/serah-obat/:penjaminId',
  requirePermission('formularium.kelola', 'pengaturan.ubah'),
  validate({ body: z.object({ serah_obat_syarat: z.enum(SYARAT, { error: 'Syarat tidak valid' }) }) }),
  async (req, res) => {
    const id = paramId(req, 'penjaminId');
    const r = await query('UPDATE penjamin SET serah_obat_syarat = ? WHERE id = ? AND deleted_at IS NULL', [req.body.serah_obat_syarat, id]);
    if (!r.affectedRows) throw NotFound('Penjamin');
    await audit(req, { aksi: 'UPDATE', entitas: 'penjamin', entitasId: id, data: req.body });
    return ok(res, await queryOne('SELECT id, kode, nama, jenis, serah_obat_syarat FROM penjamin WHERE id = ?', [id]));
  },
);
