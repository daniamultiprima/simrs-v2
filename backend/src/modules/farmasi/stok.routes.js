/**
 * ENDPOINT STOK FARMASI  →  /api/v1/farmasi/stok
 *
 *   GET  /?depo_id=&q=&hampir_habis=1&hampir_expired=1   ringkasan stok per barang di depo
 *   GET  /batch?barang_id=&depo_id=                      rincian batch sebuah barang
 *   GET  /kartu?barang_id=&depo_id=&dari=&sampai=        kartu stok (riwayat mutasi + saldo berjalan)
 *   GET  /penerimaan?depo_id=                            daftar penerimaan barang
 *   POST /penerimaan                                     terima barang dari PBF/supplier
 *   POST /penyesuaian                                    stock opname (set stok = hitung fisik)
 *   POST /transfer                                       mutasi antar depo (FEFO)
 *   POST /rusak-expired                                  keluarkan barang rusak / kedaluwarsa
 */
import { emitEvent } from '../../core/events.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { keluarFEFO, masukBatch, kurangiBatch, setFisik, r2, assertEdBatchKonsisten } from './stok.service.js';
import { assertDepo as assertDepoPetugas, depoScope } from './akses-depo.js';

/** Angka format Indonesia untuk pesan galat (1.395,5). */
const fmtId = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

export const stokRouter = Router();

const qty = () => zx.num(z.number().positive('Jumlah harus lebih dari 0').max(1_000_000), 'Jumlah wajib diisi');
const batch = () => z.string().trim().min(1, 'No. batch wajib diisi').max(40).regex(/^[A-Za-z0-9._\-/]+$/, 'No. batch hanya huruf, angka, . _ - /');
/**
 * Jumlah ≥ 0 yang WAJIB diisi. z.coerce.number() mengubah null/"" menjadi 0 —
 * untuk opname itu berarti stok batch di-NOL-kan diam-diam bila isian klien tidak
 * valid (mis. "12,5" → NaN → JSON null). zx.num menolak null/"".
 */
const qtyWajib = (msg) => zx.num(z.number().min(0, 'Tidak boleh negatif').max(1_000_000), msg);

async function assertDepo(id, conn) {
  const d = await queryOne("SELECT id, nama FROM unit WHERE id = ? AND jenis = 'FARMASI' AND deleted_at IS NULL", [id], conn);
  if (!d) throw BadRequest('Depo farmasi tidak ditemukan');
  return d;
}

// ---- RINGKASAN STOK ----------------------------------------------------------
const listSchema = z.object({
  depo_id: zx.id('Depo wajib dipilih'),
  q: z.string().trim().max(100).optional(),
  hampir_habis: z.enum(['0', '1', 'true', 'false']).optional(),
  hampir_expired: z.enum(['0', '1', 'true', 'false']).optional(),
  jenis: z.enum(['OBAT', 'ALKES', 'BMHP']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

stokRouter.get('/', requirePermission('farmasi.stok', 'farmasi.lihat'), validate({ query: listSchema }), async (req, res) => {
  const q = req.validQuery;
  await assertDepoPetugas(req.user, q.depo_id); // KEAMANAN: petugas farmasi hanya depo penugasannya
  const paging = parsePaging(q, {});
  const where = ['b.deleted_at IS NULL', 'b.aktif = 1'];
  const params = [q.depo_id];
  if (paging.search) {
    where.push('(b.nama LIKE ? OR b.kode LIKE ? OR b.nama_generik LIKE ?)');
    const like = likeParam(paging.search);
    params.push(like, like, like);
  }
  if (q.jenis) {
    where.push('b.jenis = ?');
    params.push(q.jenis);
  } else {
    // Depo farmasi hanya mengelola sediaan farmasi, alkes & BMHP (Permenkes 72/2016) —
    // barang umum (ATK, linen, kebersihan, gizi) dikelola gudang umum/logistik.
    where.push("b.jenis IN ('OBAT', 'ALKES', 'BMHP')");
  }
  const having = [];
  if (q.hampir_habis === '1' || q.hampir_habis === 'true') having.push('stok_layak <= b.stok_minimum');
  if (q.hampir_expired === '1' || q.hampir_expired === 'true') having.push('(expired_terdekat <= DATE_ADD(CURDATE(), INTERVAL 90 DAY) OR stok_expired > 0)');

  const base = `
    SELECT b.id, b.kode, b.nama, b.nama_generik, b.kekuatan, b.satuan, b.jenis, b.golongan, b.stok_minimum, b.harga_beli, b.harga_jual,
           COALESCE(SUM(CASE WHEN s.expired_at IS NULL OR s.expired_at >= CURDATE() THEN s.qty END), 0) AS stok_layak,
           COALESCE(SUM(CASE WHEN s.expired_at < CURDATE() THEN s.qty END), 0) AS stok_expired,
           MIN(CASE WHEN s.qty > 0 AND s.expired_at >= CURDATE() THEN s.expired_at END) AS expired_terdekat,
           COUNT(CASE WHEN s.qty > 0 THEN 1 END) AS jumlah_batch
      FROM barang b LEFT JOIN stok s ON s.barang_id = b.id AND s.unit_id = ?
     WHERE ${where.join(' AND ')}
     GROUP BY b.id
     ${having.length ? `HAVING ${having.join(' AND ')}` : ''}`;

  const [rows, count] = await Promise.all([
    query(`${base} ORDER BY b.nama LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM (${base}) x`, params),
  ]);
  for (const r of rows) {
    r.flag_habis = Number(r.stok_layak) <= Number(r.stok_minimum);
    r.flag_expired = Number(r.stok_expired) > 0;
    r.flag_hampir_expired = Boolean(r.expired_terdekat) && new Date(r.expired_terdekat) <= new Date(Date.now() + 90 * 86_400_000);
  }
  return ok(res, rows, pageMeta(paging, count.total));
});

stokRouter.get('/batch', requirePermission('farmasi.stok', 'farmasi.lihat'), validate({ query: z.object({ barang_id: zx.id(), depo_id: zx.id() }) }), async (req, res) => {
  await assertDepoPetugas(req.user, req.validQuery.depo_id);
  const rows = await query(
    `SELECT id, no_batch, expired_at, qty, harga_beli, updated_at, (expired_at IS NOT NULL AND expired_at < CURDATE()) AS is_expired
       FROM stok WHERE barang_id = ? AND unit_id = ? AND qty > 0
      ORDER BY expired_at IS NULL, expired_at, id`,
    [req.validQuery.barang_id, req.validQuery.depo_id],
  );
  return ok(res, rows);
});

// ---- KARTU STOK ----------------------------------------------------------------
const kartuSchema = z.object({ barang_id: zx.id(), depo_id: zx.id(), dari: zx.optDate(), sampai: zx.optDate() });

stokRouter.get('/kartu', requirePermission('farmasi.stok', 'farmasi.lihat'), validate({ query: kartuSchema }), async (req, res) => {
  const { barang_id, depo_id, dari, sampai } = req.validQuery;
  await assertDepoPetugas(req.user, depo_id);
  // Batas tanggal hanya dipakai jika diisi (DATE_ADD pada tanggal maksimum MySQL menghasilkan NULL).
  const awal = dari ?? '1970-01-01';
  const filter = ['x.created_at >= ?'];
  const fparams = [awal];
  if (sampai) {
    filter.push('x.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    fparams.push(sampai);
  }
  // Saldo berjalan per barang (semua batch) = saldo awal (semua mutasi sebelum `awal`) + kumulatif
  // mutasi dalam rentang, urut (created_at, id). PERFORMA: dulu window function dihitung atas
  // SELURUH riwayat barang (puluhan ribu baris) baru difilter; kini hanya baris dalam rentang yang
  // dibaca, dan saldo dihitung mundur dari total rentang (SUM lewat indeks penutup idx_mutasi_kartu).
  // Hasil identik: baris sebelum `awal` selalu mendahului baris rentang dalam urutan (created_at, id).
  const kondisi = filter.map((f) => f.replaceAll('x.', 'm.')).join(' AND ');
  const [rows, saldoAwal, totalRentang] = await Promise.all([
    query(
      `SELECT m.id, m.no_batch, m.jenis, m.qty, m.saldo_akhir AS saldo_batch, m.ref_tipe, m.ref_id, m.keterangan, m.created_at,
              u.nama AS oleh
         FROM stok_mutasi m LEFT JOIN pengguna u ON u.id = m.created_by
        WHERE m.barang_id = ? AND m.unit_id = ? AND ${kondisi}
        ORDER BY m.created_at DESC, m.id DESC LIMIT 1000`,
      [barang_id, depo_id, ...fparams],
    ),
    queryOne('SELECT COALESCE(SUM(qty), 0) AS qty FROM stok_mutasi WHERE barang_id = ? AND unit_id = ? AND created_at < ?', [barang_id, depo_id, awal]),
    queryOne(`SELECT COALESCE(SUM(m.qty), 0) AS qty FROM stok_mutasi m WHERE m.barang_id = ? AND m.unit_id = ? AND ${kondisi}`, [barang_id, depo_id, ...fparams]),
  ]);
  // Hitung dalam sen (bilangan bulat) agar bebas derau float; kolom qty DECIMAL(12,2).
  const sen = (v) => Math.round(Number(v) * 100);
  let saldo = sen(saldoAwal.qty) + sen(totalRentang.qty);
  for (const r of rows) {
    r.saldo = saldo / 100;
    saldo -= sen(r.qty);
  }
  const barang = await queryOne('SELECT id, kode, nama, kekuatan, satuan FROM barang WHERE id = ?', [barang_id]);
  return ok(res, { barang, saldo_awal: Number(saldoAwal.qty), rows });
});

// ---- PENERIMAAN BARANG ---------------------------------------------------------
const penerimaanSchema = z.object({
  depo_id: zx.id('Depo wajib dipilih'),
  // Tanggal terima = tanggal jurnal persediaan & hutang → tidak boleh di masa depan.
  tanggal: zx.dateLalu('Tanggal wajib diisi'),
  no_faktur: zx.optStr(60),
  supplier: zx.optStr(150),
  catatan: zx.optStr(255),
  update_harga: zx.bool().default(false),
  items: z
    .array(
      z.object({
        barang_id: zx.id('Barang wajib dipilih'),
        no_batch: batch(),
        // Barang yang sudah kedaluwarsa tidak boleh diterima masuk persediaan.
        // Bandingkan dengan tanggal HARI INI zona RS (Asia/Jakarta), bukan tanggal UTC.
        expired_at: zx.optDate().refine((d) => !d || d >= formatDate(), 'Tanggal kedaluwarsa sudah lewat'),
        qty: qty(),
        harga_beli: zx.money().default(0),
      }),
    )
    .min(1, 'Minimal satu barang')
    .max(200),
});

stokRouter.get('/penerimaan', requirePermission('farmasi.stok'), async (req, res) => {
  const paging = parsePaging(req.query, {});
  const params = [];
  let where = 'WHERE 1=1';
  if (req.query.depo_id) {
    const depoId = Number(req.query.depo_id);
    if (!Number.isSafeInteger(depoId) || depoId <= 0) throw BadRequest('depo_id tidak valid');
    where += ' AND p.depo_id = ?';
    params.push(depoId);
    await assertDepoPetugas(req.user, depoId);
  }
  const scope = await depoScope(req.user);
  if (scope) {
    where += scope.length ? ' AND p.depo_id IN (?)' : ' AND 0 = 1';
    if (scope.length) params.push(scope);
  }
  const [rows, count] = await Promise.all([
    query(
      `SELECT p.*, u.nama AS depo_nama, (SELECT COUNT(*) FROM penerimaan_barang_item i WHERE i.penerimaan_id = p.id) AS jumlah_item
         FROM penerimaan_barang p JOIN unit u ON u.id = p.depo_id ${where} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM penerimaan_barang p ${where}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

stokRouter.post('/penerimaan', requirePermission('farmasi.stok'), validate({ body: penerimaanSchema }), async (req, res) => {
  const b = req.body;
  await assertDepoPetugas(req.user, b.depo_id);
  const result = await transaction(async (conn) => {
    await assertDepo(b.depo_id, conn);
    const ids = [...new Set(b.items.map((i) => i.barang_id))];
    const found = await query('SELECT id, nama, jenis FROM barang WHERE id IN (?) AND deleted_at IS NULL', [ids], conn);
    if (found.length !== ids.length) throw BadRequest('Ada barang yang tidak ditemukan');
    // Obat & BMHP wajib bertanggal kedaluwarsa (sama dengan batch baru saat opname) — batch tanpa ED dianggap
    // tidak pernah kedaluwarsa sehingga FEFO & peringatan ED tidak berlaku (QA3). Batch yang sudah tercatat
    // ber-ED di depo boleh tanpa isian (ED diambil dari stok yang ada).
    const jenisBrg = new Map(found.map((x) => [x.id, x]));
    for (const [i, it] of b.items.entries()) {
      const brg = jenisBrg.get(it.barang_id);
      if (it.expired_at || !['OBAT', 'BMHP'].includes(brg.jenis)) continue;
      const ada = await queryOne('SELECT expired_at FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ? AND expired_at IS NOT NULL LIMIT 1', [it.barang_id, b.depo_id, it.no_batch], conn);
      if (ada) {
        it.expired_at = ada.expired_at;
        continue;
      }
      throw new AppError(422, 'VALIDATION_ERROR', `Tanggal kedaluwarsa ${brg.nama} (batch ${it.no_batch}) wajib diisi`, { [`items.${i}.expired_at`]: 'Tanggal kedaluwarsa wajib diisi untuk obat & BMHP' });
    }
    await assertEdBatchKonsisten(conn, b.depo_id, b.items);

    const no = await nextDailyNo(conn, 'TRM');
    const total = b.items.reduce((s, i) => s + r2(i.qty) * i.harga_beli, 0);
    const h = await query(
      'INSERT INTO penerimaan_barang (no_penerimaan, depo_id, tanggal, no_faktur, supplier, total, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [no, b.depo_id, b.tanggal, b.no_faktur ?? null, b.supplier ?? null, r2(total), b.catatan ?? null, req.user.id],
      conn,
    );
    for (const it of b.items) {
      await query(
        'INSERT INTO penerimaan_barang_item (penerimaan_id, barang_id, no_batch, expired_at, qty, harga_beli) VALUES (?, ?, ?, ?, ?, ?)',
        [h.insertId, it.barang_id, it.no_batch, it.expired_at ?? null, r2(it.qty), it.harga_beli],
        conn,
      );
      await masukBatch(conn, {
        barangId: it.barang_id, unitId: b.depo_id, noBatch: it.no_batch, expiredAt: it.expired_at ?? null, qty: it.qty, hargaBeli: it.harga_beli,
        jenis: 'MASUK', refTipe: 'PENERIMAAN', refId: h.insertId, keterangan: `Penerimaan ${no}${b.no_faktur ? ` / faktur ${b.no_faktur}` : ''}`, userId: req.user.id,
      });
      if (b.update_harga && it.harga_beli > 0) {
        // Harga jual dihitung ulang dari margin barang (jika margin diatur).
        await query(
          'UPDATE barang SET harga_beli = ?, harga_jual = IF(margin_persen > 0, ROUND(? * (1 + margin_persen / 100)), harga_jual) WHERE id = ?',
          [it.harga_beli, it.harga_beli, it.barang_id],
          conn,
        );
      }
    }
    return { id: h.insertId, no_penerimaan: no };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'penerimaan_barang', entitasId: result.id, data: { ...b, items: b.items.length } });
  emitEvent('stok.penerimaan', { penerimaanId: result.id });
  return created(res, result);
});

// ---- STOCK OPNAME --------------------------------------------------------------
const penyesuaianSchema = z.object({
  depo_id: zx.id(),
  barang_id: zx.id(),
  no_batch: batch(),
  expired_at: zx.optDate(),
  qty_fisik: qtyWajib('Jumlah fisik wajib diisi'),
  alasan: zx.str(255, 'Alasan wajib diisi'),
});

stokRouter.post('/penyesuaian', requirePermission('farmasi.stok'), validate({ body: penyesuaianSchema }), async (req, res) => {
  const b = req.body;
  await assertDepoPetugas(req.user, b.depo_id);
  const out = await transaction(async (conn) => {
    await assertDepo(b.depo_id, conn);
    // Batch BARU yang ditemukan saat opname: obat/BMHP wajib tanggal kedaluwarsa agar FEFO
    // & pemantauan ED tetap benar (batch tanpa ED dianggap tidak pernah kedaluwarsa).
    const ada = await queryOne('SELECT id FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [b.barang_id, b.depo_id, b.no_batch], conn);
    if (!ada && b.qty_fisik > 0) {
      const brg = await queryOne('SELECT jenis FROM barang WHERE id = ? AND deleted_at IS NULL', [b.barang_id], conn);
      if (!brg) throw BadRequest('Barang tidak ditemukan');
      if (['OBAT', 'BMHP'].includes(brg.jenis) && !b.expired_at) throw new AppError(400, 'VALIDATION', 'Batch baru: tanggal kedaluwarsa wajib diisi', { expired_at: 'Tanggal kedaluwarsa wajib diisi untuk batch baru' });
    }
    return setFisik(conn, { barangId: b.barang_id, unitId: b.depo_id, noBatch: b.no_batch, expiredAt: b.expired_at ?? null, qtyFisik: b.qty_fisik, keterangan: `Opname: ${b.alasan}`, userId: req.user.id });
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok', entitasId: `${b.barang_id}/${b.depo_id}/${b.no_batch}`, data: { ...b, ...out } });
  return ok(res, out);
});

// ---- TRANSFER ANTAR DEPO ---------------------------------------------------------
const transferSchema = z
  .object({
    dari_depo_id: zx.id('Depo asal wajib dipilih'),
    ke_depo_id: zx.id('Depo tujuan wajib dipilih'),
    catatan: zx.optStr(200),
    items: z.array(z.object({ barang_id: zx.id(), qty: qty() })).min(1).max(200),
  })
  .refine((d) => d.dari_depo_id !== d.ke_depo_id, { path: ['ke_depo_id'], message: 'Depo tujuan harus berbeda dari depo asal' });

stokRouter.post('/transfer', requirePermission('farmasi.stok'), validate({ body: transferSchema }), async (req, res) => {
  const b = req.body;
  // Depo ASAL wajib depo penugasan; depo tujuan boleh depo mana pun (distribusi gudang → depo).
  await assertDepoPetugas(req.user, b.dari_depo_id);
  const out = await transaction(async (conn) => {
    const asal = await assertDepo(b.dari_depo_id, conn);
    const tujuan = await assertDepo(b.ke_depo_id, conn);
    const no = await nextDailyNo(conn, 'TRF');
    const kurang = [];
    // Urutkan per barang agar urutan penguncian konsisten (mencegah deadlock).
    const items = [...b.items].sort((x, y) => x.barang_id - y.barang_id);
    for (const it of items) {
      const res1 = await keluarFEFO(conn, {
        barangId: it.barang_id, unitId: asal.id, qty: it.qty, jenis: 'TRANSFER_KELUAR', refTipe: 'TRANSFER', keterangan: `${no} → ${tujuan.nama}`, userId: req.user.id,
      });
      if (res1.kurang > 0) {
        const bar = await queryOne('SELECT nama FROM barang WHERE id = ?', [it.barang_id], conn);
        kurang.push(`${bar?.nama ?? it.barang_id} (butuh ${fmtId(it.qty)}, tersedia ${fmtId(res1.tersedia)})`);
        continue;
      }
      for (const a of res1.alokasi) {
        await masukBatch(conn, {
          barangId: it.barang_id, unitId: tujuan.id, noBatch: a.noBatch, expiredAt: a.expiredAt, qty: a.qty, hargaBeli: a.hargaBeli,
          jenis: 'TRANSFER_MASUK', refTipe: 'TRANSFER', keterangan: `${no} ← ${asal.nama}${b.catatan ? ` | ${b.catatan}` : ''}`, userId: req.user.id,
        });
      }
    }
    if (kurang.length) throw new AppError(409, 'STOK_KURANG', `Stok depo asal tidak cukup: ${kurang.join('; ')}`);
    return { no_transfer: no };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'stok_transfer', entitasId: out.no_transfer, data: b });
  return created(res, out);
});

// ---- RUSAK / KEDALUWARSA -----------------------------------------------------------
const rusakSchema = z.object({ depo_id: zx.id(), barang_id: zx.id(), no_batch: batch(), qty: qty(), alasan: zx.str(255, 'Alasan wajib diisi') });

stokRouter.post('/rusak-expired', requirePermission('farmasi.stok'), validate({ body: rusakSchema }), async (req, res) => {
  const b = req.body;
  await assertDepoPetugas(req.user, b.depo_id);
  const out = await transaction(async (conn) => {
    await assertDepo(b.depo_id, conn);
    return kurangiBatch(conn, { barangId: b.barang_id, unitId: b.depo_id, noBatch: b.no_batch, qty: b.qty, jenis: 'RUSAK_EXPIRED', refTipe: 'PEMUSNAHAN', keterangan: b.alasan, userId: req.user.id });
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok', entitasId: `${b.barang_id}/${b.depo_id}/${b.no_batch}`, data: { ...b, jenis: 'RUSAK_EXPIRED' } });
  return ok(res, out);
});
