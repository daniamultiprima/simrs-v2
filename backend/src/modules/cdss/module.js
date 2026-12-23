/**
 * CDSS OBAT — /api/v1/cdss
 *
 *   POST   /cek-resep                      { kunjungan_id, items:[{ barang_id, qty, signa, racikan_grup? }] } → peringatan
 *                                           (+ dosis_ditahan: dosis > maksimum akan ditahan saat kirim — kebijakan KFT)
 *   GET    /interaksi?q=&level=&page=       daftar aturan interaksi
 *   POST   /interaksi   PATCH /interaksi/:id   DELETE /interaksi/:id
 *   GET    /dosis?q=    POST /dosis   PATCH /dosis/:id   DELETE /dosis/:id
 *   GET    /barang?q=&page=                 atribut keamanan obat (kelas terapi, high-alert)
 *   PATCH  /barang/:id                      { kelas_terapi, high_alert }
 *   GET    /override?page=                  log override peringatan oleh dokter
 *
 * Pengelolaan aturan: izin cdss.kelola (apoteker / Komite Farmasi & Terapi).
 * Pemeriksaan resep: siapa pun yang boleh menulis resep / membaca RME.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { maskPribadi } from '../../core/mask.js';
import { cekResep, beratBadanTerakhir, invalidateRules, normZat, dosisMelebihiMaks } from './cdss.service.js';
import { cekKeselamatanResep, kebijakan } from '../farmasi-klinis/keselamatan.service.js';

const router = Router();
router.use(requireAuth);

const itemSchema = z.object({
  barang_id: zx.id('Obat wajib dipilih'),
  qty: zx.optNum(z.number().positive()),
  signa: z.string().trim().max(100).optional().default(''),
  racikan_grup: zx.optStr(10),
  indikasi: zx.optStr(255),
});

router.post(
  '/cek-resep',
  requirePermission('farmasi.resep', 'rme.lihat', 'farmasi.telaah'),
  validate({ body: z.object({ kunjungan_id: zx.id(), items: z.array(itemSchema).min(1).max(50) }) }),
  async (req, res) => {
    const k = await kunjunganAkses(req, req.body.kunjungan_id, 'BACA');
    const hasil = await cekResep({
      items: req.body.items,
      kunjunganId: k.id,
      pasien: { id: k.pasien_id, alergi: k.alergi, tanggal_lahir: k.tanggal_lahir },
      beratBadanKg: await beratBadanTerakhir(k.id),
    });
    // Keselamatan obat (formularium RS, PPRA, LASA) — sama dengan pemeriksaan saat resep dikirim.
    const aman = await cekKeselamatanResep({ items: req.body.items.map((i) => ({ ...i, qty: i.qty ?? 0 })), kunjungan: k, user: req.user });
    const LEVEL = { INFO: 0, PERINGATAN: 1, MAYOR: 2, KONTRAINDIKASI: 3 };
    const peringatan = [...hasil.peringatan, ...aman.peringatan].sort((a, b) => LEVEL[b.level] - LEVEL[a.level]);
    // [Kebijakan KFT] dosis melebihi maksimum ditahan server saat resep dikirim (409 DOSIS_MELEBIHI_MAKS) →
    // klien wajib meminta alasan klinis (cdss_alasan ≥ 10 karakter) sebelum mengirim.
    const dosisDitahan = (await kebijakan()).cdss_tahan_dosis_maks && dosisMelebihiMaks(hasil.peringatan).length > 0;
    return ok(res, { ...hasil, peringatan, blokir: hasil.blokir || aman.peringatan.some((p) => p.blokir), dosis_ditahan: dosisDitahan, ppra: aman.ppra });
  },
);

// ---- Aturan interaksi --------------------------------------------------------
const LEVEL = ['MINOR', 'MODERAT', 'MAYOR', 'KONTRAINDIKASI'];
const interaksiSchema = z.object({
  zat_a: zx.str(80, 'Zat aktif A wajib diisi'),
  zat_b: zx.str(80, 'Zat aktif B wajib diisi'),
  level: z.enum(LEVEL, { error: 'Level tidak valid' }),
  keterangan: zx.str(255, 'Keterangan wajib diisi'),
  rekomendasi: zx.optStr(255),
  aktif: zx.bool().default(true),
});

/** Simpan pasangan dalam urutan alfabet (aturan tabel: zat_a < zat_b). */
function urutPasangan(d) {
  if (d.zat_a === undefined && d.zat_b === undefined) return d;
  const a = normZat(d.zat_a);
  const b = normZat(d.zat_b);
  if (a === b) throw ValidationError({ zat_b: 'Zat A dan B tidak boleh sama' });
  return { ...d, zat_a: a < b ? a : b, zat_b: a < b ? b : a };
}

router.get('/interaksi', requirePermission('cdss.kelola', 'farmasi.telaah'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { zat: 'zat_a', level: 'level' }, defaultSort: 'zat_a', defaultDir: 'ASC' });
  const where = ['1=1'];
  const params = [];
  if (paging.search) {
    where.push('(zat_a LIKE ? OR zat_b LIKE ? OR keterangan LIKE ?)');
    params.push(likeParam(paging.search.toLowerCase()), likeParam(paging.search.toLowerCase()), likeParam(paging.search));
  }
  if (LEVEL.includes(String(req.query.level))) {
    where.push('level = ?');
    params.push(String(req.query.level));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`SELECT * FROM cdss_interaksi ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM cdss_interaksi ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

router.post('/interaksi', requirePermission('cdss.kelola'), validate({ body: interaksiSchema }), async (req, res) => {
  const d = urutPasangan(req.body);
  const r = await query('INSERT INTO cdss_interaksi (zat_a, zat_b, level, keterangan, rekomendasi, aktif) VALUES (?, ?, ?, ?, ?, ?)', [d.zat_a, d.zat_b, d.level, d.keterangan, d.rekomendasi ?? null, d.aktif ? 1 : 0]);
  invalidateRules();
  await audit(req, { aksi: 'CREATE', entitas: 'cdss_interaksi', entitasId: r.insertId, data: d });
  return created(res, await queryOne('SELECT * FROM cdss_interaksi WHERE id = ?', [r.insertId]));
});

router.patch('/interaksi/:id', requirePermission('cdss.kelola'), validate({ body: partialUpdate(interaksiSchema) }), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM cdss_interaksi WHERE id = ?', [id]);
  if (!cur) throw NotFound('Aturan interaksi');
  const d = req.body.zat_a !== undefined || req.body.zat_b !== undefined ? urutPasangan({ ...req.body, zat_a: req.body.zat_a ?? cur.zat_a, zat_b: req.body.zat_b ?? cur.zat_b }) : req.body;
  const entries = Object.entries(d).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (entries.length) await query(`UPDATE cdss_interaksi SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  invalidateRules();
  await audit(req, { aksi: 'UPDATE', entitas: 'cdss_interaksi', entitasId: id, data: d });
  return ok(res, await queryOne('SELECT * FROM cdss_interaksi WHERE id = ?', [id]));
});

router.delete('/interaksi/:id', requirePermission('cdss.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM cdss_interaksi WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Aturan interaksi');
  invalidateRules();
  await audit(req, { aksi: 'DELETE', entitas: 'cdss_interaksi', entitasId: id });
  return ok(res, { id });
});

// ---- Dosis maksimum -------------------------------------------------------------
const dosisSchema = z.object({
  zat: zx.str(80, 'Zat aktif wajib diisi'),
  maks_sekali_mg: zx.optNum(z.number().positive()),
  maks_harian_mg: zx.optNum(z.number().positive()),
  anak_maks_mg_kg_hari: zx.optNum(z.number().positive()),
  keterangan: zx.optStr(255),
  aktif: zx.bool().default(true),
});

router.get('/dosis', requirePermission('cdss.kelola', 'farmasi.telaah'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const rows = await query(`SELECT * FROM cdss_dosis ${q ? 'WHERE zat LIKE ?' : ''} ORDER BY zat LIMIT 500`, q ? [likeParam(q.toLowerCase())] : []);
  return ok(res, rows);
});

router.post('/dosis', requirePermission('cdss.kelola'), validate({ body: dosisSchema }), async (req, res) => {
  const d = { ...req.body, zat: normZat(req.body.zat) };
  const r = await query('INSERT INTO cdss_dosis (zat, maks_sekali_mg, maks_harian_mg, anak_maks_mg_kg_hari, keterangan, aktif) VALUES (?, ?, ?, ?, ?, ?)', [d.zat, d.maks_sekali_mg ?? null, d.maks_harian_mg ?? null, d.anak_maks_mg_kg_hari ?? null, d.keterangan ?? null, d.aktif ? 1 : 0]);
  invalidateRules();
  await audit(req, { aksi: 'CREATE', entitas: 'cdss_dosis', entitasId: r.insertId, data: d });
  return created(res, await queryOne('SELECT * FROM cdss_dosis WHERE id = ?', [r.insertId]));
});

router.patch('/dosis/:id', requirePermission('cdss.kelola'), validate({ body: partialUpdate(dosisSchema) }), async (req, res) => {
  const id = paramId(req);
  const d = { ...req.body, ...(req.body.zat !== undefined ? { zat: normZat(req.body.zat) } : {}) };
  const entries = Object.entries(d).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (!entries.length) return ok(res, await queryOne('SELECT * FROM cdss_dosis WHERE id = ?', [id]));
  const r = await query(`UPDATE cdss_dosis SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  if (!r.affectedRows) throw NotFound('Aturan dosis');
  invalidateRules();
  await audit(req, { aksi: 'UPDATE', entitas: 'cdss_dosis', entitasId: id, data: d });
  return ok(res, await queryOne('SELECT * FROM cdss_dosis WHERE id = ?', [id]));
});

router.delete('/dosis/:id', requirePermission('cdss.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM cdss_dosis WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Aturan dosis');
  invalidateRules();
  await audit(req, { aksi: 'DELETE', entitas: 'cdss_dosis', entitasId: id });
  return ok(res, { id });
});

// ---- Atribut keamanan obat (kelas terapi & high-alert) ---------------------------
router.get('/barang', requirePermission('cdss.kelola'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'nama', defaultDir: 'ASC' });
  const where = ["deleted_at IS NULL", "jenis = 'OBAT'"];
  const params = [];
  if (paging.search) {
    where.push('(nama LIKE ? OR nama_generik LIKE ? OR kelas_terapi LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  if (req.query.tanpa_kelas === 'true') where.push('kelas_terapi IS NULL');
  if (req.query.high_alert === 'true') where.push('high_alert = 1');
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`SELECT id, kode, nama, nama_generik, kekuatan, golongan, kelas_terapi, high_alert FROM barang ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM barang ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

router.patch(
  '/barang/:id',
  requirePermission('cdss.kelola'),
  validate({ body: z.object({ kelas_terapi: zx.optStr(80), high_alert: zx.bool().optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const sets = [];
    const params = [];
    if (req.body.kelas_terapi !== undefined) {
      sets.push('kelas_terapi = ?');
      params.push(req.body.kelas_terapi);
    }
    if (req.body.high_alert !== undefined) {
      sets.push('high_alert = ?');
      params.push(req.body.high_alert ? 1 : 0);
    }
    if (sets.length) {
      const r = await query(`UPDATE barang SET ${sets.join(', ')} WHERE id = ? AND deleted_at IS NULL`, [...params, id]);
      if (!r.affectedRows) throw NotFound('Obat');
      invalidateRules();
      await audit(req, { aksi: 'UPDATE', entitas: 'barang', entitasId: id, data: req.body });
    }
    return ok(res, await queryOne('SELECT id, kode, nama, nama_generik, kekuatan, golongan, kelas_terapi, high_alert FROM barang WHERE id = ?', [id]));
  },
);

// ---- Log override -----------------------------------------------------------------
router.get('/override', requirePermission('cdss.kelola'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'o.id', defaultDir: 'DESC' });
  const [rows, c] = await Promise.all([
    query(
      `SELECT o.*, u.nama AS pengguna_nama, k.no_registrasi, p.nama AS pasien_nama, p.no_rm, r.no_resep
         FROM cdss_override o
         JOIN pengguna u ON u.id = o.pengguna_id
         LEFT JOIN kunjungan k ON k.id = o.kunjungan_id
         LEFT JOIN pasien p ON p.id = k.pasien_id
         LEFT JOIN resep r ON r.id = o.resep_id
        ${paging.orderSql} LIMIT ? OFFSET ?`,
      [paging.limit, paging.offset],
    ),
    queryOne('SELECT COUNT(*) AS total FROM cdss_override'),
  ]);
  return ok(res, maskPribadi(rows, req.user), pageMeta(paging, c.total));
});

export default { prefix: '/cdss', router };
