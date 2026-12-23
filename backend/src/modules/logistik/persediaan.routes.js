/**
 * PERSEDIAAN — SESI STOCK OPNAME & BERITA ACARA PEMUSNAHAN (migrasi 830)  →  /api/v1/logistik/persediaan
 *
 *   GET  /unit-options                   gudang & depo yang boleh diakses (+ kelola)
 *   GET  /opname                         daftar sesi (unit_id, status)
 *   POST /opname                         buka sesi: saldo buku per batch DIBEKUKAN (unit_id, tanggal, jenis_barang?)
 *   GET  /opname/:id                     sesi + item (+ pergerakan stok sesudah snapshot per batch) + rekap nilai
 *   PATCH /opname/:id                    keterangan, saksi (penanda tangan BA)
 *   PUT  /opname/:id/hitung              isi hitung fisik { items:[{ item_id, qty_fisik|null, catatan? }] }
 *   POST /opname/:id/item                batch ditemukan saat hitung (tidak ada di snapshot)
 *   POST /opname/:id/ajukan              semua item wajib terhitung
 *   POST /opname/:id/kembalikan          peninjau mengembalikan untuk hitung ulang { alasan }
 *   POST /opname/:id/setujui             pengguna LAIN ber-izin persediaan.setujui → selisih diterapkan ke stok
 *   POST /opname/:id/batal               { alasan }
 *
 *   GET  /pemusnahan                     daftar BA (unit_id, status)
 *   GET  /pemusnahan/kandidat            batch ber-stok di unit (kedaluwarsa=1 → hanya yang lewat ED)
 *   POST /pemusnahan · PUT /pemusnahan/:id   susun / ubah draf
 *   GET  /pemusnahan/:id
 *   POST /pemusnahan/:id/ajukan · /kembalikan · /setujui · /batal
 *
 * Akses: menyusun/menghitung = farmasi.stok (depo farmasi) atau logistik.gudang (unit lain) + akses unit;
 * menyetujui = persediaan.setujui, bukan pembuat/pengaju. Jurnal dibuat otomatis oleh posting-stok dari kartu stok
 * (PENYESUAIAN ref OPNAME → selisih opname; RUSAK_EXPIRED → beban persediaan rusak/kedaluwarsa).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { assertDepoBilaFarmasi, depoScope } from '../farmasi/akses-depo.js';
import { kurangiBatch, terapkanSelisihOpname } from '../farmasi/stok.service.js';
import { BUTUH_ED, bolehUnit, getBarang } from './logistik.common.js';

export const persediaanRouter = Router();
persediaanRouter.use(requireAuth);

const LIHAT = ['farmasi.stok', 'farmasi.lihat', 'logistik.gudang', 'logistik.lihat', 'persediaan.setujui'];
const KELOLA = ['farmasi.stok', 'logistik.gudang'];
const punya = (user, izin) => user.izin.includes('*') || user.izin.includes(izin);
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const fmt = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));
const tanggalDari = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00`);

/**
 * Unit + cek akses. `kelola`: depo farmasi butuh farmasi.stok, unit lain logistik.gudang.
 * @returns {Promise<{id:number, nama:string, jenis:string}>}
 */
async function aksesUnit(user, unitId, { kelola = false } = {}, conn) {
  const u = await queryOne('SELECT id, kode, nama, jenis FROM unit WHERE id = ? AND deleted_at IS NULL', [unitId], conn);
  if (!u) throw BadRequest('Unit tidak ditemukan');
  if (!bolehUnit(user, unitId)) throw Forbidden('Anda tidak memiliki akses ke gudang / unit ini');
  await assertDepoBilaFarmasi(user, unitId, conn);
  if (kelola) {
    const izin = u.jenis === 'FARMASI' ? 'farmasi.stok' : 'logistik.gudang';
    if (!punya(user, izin)) throw Forbidden(`Butuh izin ${izin} untuk ${u.nama}`);
  }
  return u;
}

/** Peninjau: izin persediaan.setujui & bukan pembuat / pengaju (pemisahan tugas). */
function assertPeninjau(user, row, apa) {
  if (!punya(user, 'persediaan.setujui')) throw Forbidden('Butuh izin persediaan.setujui');
  if ([row.dibuat_oleh, row.diajukan_oleh].map(Number).includes(Number(user.id))) {
    throw Forbidden(`${apa} harus disetujui pengguna lain (bukan penyusun / pengaju)`);
  }
}

const saksiSchema = z
  .array(z.object({ nama: zx.str(100, 'Nama saksi wajib diisi'), jabatan: zx.optStr(100), instansi: zx.optStr(150), eksternal: zx.bool().optional() }).strict())
  .max(10);

/** Unit (gudang & depo farmasi) yang boleh diakses pengguna; `kelola` = boleh menyusun/menghitung. */
persediaanRouter.get('/unit-options', requirePermission(...LIHAT), async (req, res) => {
  const scope = await depoScope(req.user);
  const rows = await query("SELECT id AS value, nama AS label, jenis FROM unit WHERE jenis IN ('GUDANG','FARMASI') AND aktif = 1 AND deleted_at IS NULL ORDER BY jenis DESC, nama");
  const out = rows
    .filter((u) => bolehUnit(req.user, u.value) && (u.jenis !== 'FARMASI' || scope === null || scope.includes(Number(u.value))))
    .map((u) => ({ ...u, kelola: punya(req.user, u.jenis === 'FARMASI' ? 'farmasi.stok' : 'logistik.gudang') }));
  return ok(res, out);
});

// =============================================================================
// SESI STOCK OPNAME
// =============================================================================
async function sesiKunci(conn, id) {
  const s = await queryOne('SELECT * FROM stok_opname_sesi WHERE id = ? FOR UPDATE', [id], conn);
  if (!s) throw NotFound('Sesi opname');
  return s;
}
const harusStatus = (s, ...st) => {
  if (!st.includes(s.status)) throw Conflict(`Sesi ${s.no_sesi} berstatus ${s.status}`);
};

persediaanRouter.get('/opname', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 's.tanggal' }, defaultSort: 's.tanggal', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.unit_id) {
    where.push('s.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  if (req.query.status && req.query.status !== 'SEMUA') {
    where.push('s.status = ?');
    params.push(String(req.query.status));
  }
  if (paging.search) {
    where.push('(s.no_sesi LIKE ? OR u.nama LIKE ? OR s.keterangan LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  if (!req.user.izin.includes('*') && Array.isArray(req.user.unitIds)) {
    where.push('s.unit_id IN (?)');
    params.push(req.user.unitIds.length ? req.user.unitIds : [0]);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT s.*, u.nama AS unit_nama, ub.nama AS dibuat_nama,
              (SELECT COUNT(*) FROM stok_opname_item i WHERE i.sesi_id = s.id) AS jumlah_item,
              (SELECT COUNT(*) FROM stok_opname_item i WHERE i.sesi_id = s.id AND i.qty_fisik IS NOT NULL) AS terhitung,
              (SELECT COUNT(*) FROM stok_opname_item i WHERE i.sesi_id = s.id AND i.selisih <> 0) AS item_selisih,
              (SELECT COALESCE(SUM(i.selisih * i.harga), 0) FROM stok_opname_item i WHERE i.sesi_id = s.id AND i.selisih IS NOT NULL) AS nilai_selisih
         FROM stok_opname_sesi s JOIN unit u ON u.id = s.unit_id LEFT JOIN pengguna ub ON ub.id = s.dibuat_oleh
         ${w} ${paging.orderSql}, s.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM stok_opname_sesi s JOIN unit u ON u.id = s.unit_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

const bukaSchema = z
  .object({
    unit_id: zx.id('Unit wajib dipilih'),
    tanggal: zx.date(),
    jenis_barang: z.enum(['OBAT', 'ALKES', 'BMHP', 'NON_MEDIS', 'LINEN', 'GIZI']).nullable().optional(),
    keterangan: zx.optStr(255),
  })
  .strict();

persediaanRouter.post('/opname', requirePermission(...KELOLA), validate({ body: bukaSchema }), async (req, res) => {
  const b = req.body;
  if (b.tanggal > formatDate()) throw BadRequest('Tanggal opname tidak boleh melebihi hari ini');
  const hasil = await transaction(async (conn) => {
    const u = await aksesUnit(req.user, b.unit_id, { kelola: true }, conn);
    await queryOne('SELECT id FROM unit WHERE id = ? FOR UPDATE', [u.id], conn); // serialisasi pembukaan sesi per unit
    const aktif = await queryOne("SELECT no_sesi FROM stok_opname_sesi WHERE unit_id = ? AND status IN ('DIHITUNG','DIAJUKAN') LIMIT 1", [u.id], conn);
    if (aktif) throw Conflict(`${u.nama} masih punya sesi opname berjalan (${aktif.no_sesi}) — selesaikan atau batalkan dahulu`);
    const no = await nextDailyNo(conn, 'SOP', tanggalDari(b.tanggal));
    // Batas mutasi: id kartu stok terakhir (locking read → membaca data terbaru & menahan sisipan kartu stok baru
    // sampai snapshot selesai). Lebih tepat daripada jam (DATETIME per detik).
    const batas = await queryOne('SELECT COALESCE(MAX(id), 0) AS m FROM stok_mutasi FOR SHARE', [], conn);
    const ins = await query(
      'INSERT INTO stok_opname_sesi (no_sesi, unit_id, tanggal, cutoff_at, cutoff_mutasi_id, jenis_barang, keterangan, dibuat_oleh) VALUES (?, ?, ?, NOW(), ?, ?, ?, ?)',
      [no, u.id, b.tanggal, batas.m, b.jenis_barang ?? null, b.keterangan ?? null, req.user.id],
      conn,
    );
    // Snapshot saldo buku (batch ber-stok). INSERT … SELECT mengunci baris stok sumber (shared lock) sampai commit,
    // sehingga transaksi stok yang bersamaan menunggu dan tercatat SESUDAH cutoff.
    const snap = await query(
      `INSERT INTO stok_opname_item (sesi_id, barang_id, no_batch, expired_at, qty_buku, harga)
       SELECT ?, s.barang_id, s.no_batch, s.expired_at, s.qty, COALESCE(NULLIF(s.harga_beli, 0), b.harga_beli, 0)
         FROM stok s JOIN barang b ON b.id = s.barang_id
        WHERE s.unit_id = ? AND s.qty > 0 ${b.jenis_barang ? 'AND b.jenis = ?' : ''}
        ORDER BY b.nama, s.expired_at, s.no_batch`,
      [ins.insertId, u.id, ...(b.jenis_barang ? [b.jenis_barang] : [])],
      conn,
    );
    return { id: ins.insertId, no_sesi: no, jumlah_item: snap.affectedRows };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'stok_opname_sesi', entitasId: hasil.id, data: { ...b, jumlah_item: hasil.jumlah_item } });
  return created(res, hasil);
});

/** Pergerakan bersih kartu stok per batch sesudah snapshot (untuk peninjau). */
async function gerakSesudah(conn, s) {
  const rows = await query(
    `SELECT barang_id, no_batch, SUM(qty) AS qty, COUNT(*) AS n FROM stok_mutasi
      WHERE unit_id = ? AND id > ? GROUP BY barang_id, no_batch`,
    [s.unit_id, s.cutoff_mutasi_id],
    conn,
  );
  return new Map(rows.map((r) => [`${r.barang_id}|${r.no_batch}`, { qty: Number(r.qty), n: Number(r.n) }]));
}

persediaanRouter.get('/opname/:id', requirePermission(...LIHAT), async (req, res) => {
  const s = await queryOne(
    `SELECT s.*, u.nama AS unit_nama, u.jenis AS unit_jenis, ub.nama AS dibuat_nama, ua.nama AS diajukan_nama, up.nama AS diputus_nama
       FROM stok_opname_sesi s JOIN unit u ON u.id = s.unit_id LEFT JOIN pengguna ub ON ub.id = s.dibuat_oleh
       LEFT JOIN pengguna ua ON ua.id = s.diajukan_oleh LEFT JOIN pengguna up ON up.id = s.diputus_oleh WHERE s.id = ?`,
    [paramId(req)],
  );
  if (!s) throw NotFound('Sesi opname');
  await aksesUnit(req.user, s.unit_id);
  const items = await query(
    `SELECT i.*, b.kode, b.nama, b.satuan, b.jenis, b.golongan, uh.nama AS dihitung_nama
       FROM stok_opname_item i JOIN barang b ON b.id = i.barang_id LEFT JOIN pengguna uh ON uh.id = i.dihitung_oleh
      WHERE i.sesi_id = ? ORDER BY b.nama, i.expired_at, i.no_batch`,
    [s.id],
  );
  const gerak = s.status === 'DISETUJUI' || s.status === 'BATAL' ? new Map() : await gerakSesudah(undefined, s);
  const rekap = { jumlah_item: items.length, terhitung: 0, item_selisih: 0, nilai_buku: 0, nilai_fisik: 0, nilai_kurang: 0, nilai_lebih: 0, bergerak: 0 };
  for (const i of items) {
    const g = gerak.get(`${i.barang_id}|${i.no_batch}`);
    i.gerak_sesudah = g ? g.qty : 0;
    if (g) rekap.bergerak++;
    rekap.nilai_buku += Number(i.qty_buku) * Number(i.harga);
    if (i.qty_fisik == null) continue;
    rekap.terhitung++;
    rekap.nilai_fisik += Number(i.qty_fisik) * Number(i.harga);
    const nilai = Number(i.selisih) * Number(i.harga);
    if (Number(i.selisih)) rekap.item_selisih++;
    if (nilai < 0) rekap.nilai_kurang -= nilai;
    if (nilai > 0) rekap.nilai_lebih += nilai;
  }
  for (const k of ['nilai_buku', 'nilai_fisik', 'nilai_kurang', 'nilai_lebih']) rekap[k] = Math.round(rekap[k] * 100) / 100;
  return ok(res, { ...s, items, rekap });
});

persediaanRouter.patch('/opname/:id', requirePermission(...KELOLA), validate({ body: z.object({ keterangan: zx.optStr(255), saksi: saksiSchema.optional() }).strict() }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const s = await sesiKunci(conn, id);
    await aksesUnit(req.user, s.unit_id, { kelola: true }, conn);
    harusStatus(s, 'DIHITUNG', 'DIAJUKAN');
    const set = [];
    const p = [];
    if (req.body.keterangan !== undefined) {
      set.push('keterangan = ?');
      p.push(req.body.keterangan ?? null);
    }
    if (req.body.saksi !== undefined) {
      set.push('saksi = ?');
      p.push(JSON.stringify(req.body.saksi));
    }
    if (!set.length) throw BadRequest('Tidak ada perubahan');
    await query(`UPDATE stok_opname_sesi SET ${set.join(', ')} WHERE id = ?`, [...p, id], conn);
  });
  return ok(res, { id });
});

const hitungSchema = z
  .object({
    items: z
      .array(z.object({ item_id: zx.id(), qty_fisik: zx.optNum(z.number().min(0, 'Tidak boleh negatif').max(10_000_000)), catatan: zx.optStr(255) }).strict())
      .min(1)
      .max(1000),
  })
  .strict();

persediaanRouter.put('/opname/:id/hitung', requirePermission(...KELOLA), validate({ body: hitungSchema }), async (req, res) => {
  const id = paramId(req);
  const n = await transaction(async (conn) => {
    const s = await sesiKunci(conn, id);
    await aksesUnit(req.user, s.unit_id, { kelola: true }, conn);
    harusStatus(s, 'DIHITUNG');
    let jml = 0;
    for (const it of req.body.items) {
      // qty_fisik tidak dikirim → hanya catatan; null → kosongkan hitungan.
      const adaQty = it.qty_fisik !== undefined;
      const r = await query(
        `UPDATE stok_opname_item SET ${adaQty ? 'qty_fisik = ?, dihitung_oleh = ?, dihitung_at = NOW(),' : ''} catatan = COALESCE(?, catatan)
          WHERE id = ? AND sesi_id = ?`,
        [...(adaQty ? [it.qty_fisik == null ? null : r2(it.qty_fisik), req.user.id] : []), it.catatan ?? null, it.item_id, id],
        conn,
      );
      if (!r.affectedRows) throw NotFound(`Item #${it.item_id} pada sesi ini`);
      jml++;
    }
    return jml;
  });
  return ok(res, { diperbarui: n });
});

const itemBaruSchema = z
  .object({
    barang_id: zx.id('Barang wajib dipilih'),
    no_batch: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._\-/]+$/, 'No. batch hanya huruf, angka, . _ - /').default('-'),
    expired_at: zx.optDate(),
    qty_fisik: zx.num(z.number().min(0).max(10_000_000), 'Jumlah fisik wajib diisi'),
    catatan: zx.optStr(255),
  })
  .strict();

persediaanRouter.post('/opname/:id/item', requirePermission(...KELOLA), validate({ body: itemBaruSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    const s = await sesiKunci(conn, id);
    await aksesUnit(req.user, s.unit_id, { kelola: true }, conn);
    harusStatus(s, 'DIHITUNG');
    const brg = await getBarang(b.barang_id, conn);
    if (s.jenis_barang && brg.jenis !== s.jenis_barang) throw BadRequest(`Sesi ini hanya untuk barang ${s.jenis_barang}`);
    if (await queryOne('SELECT id FROM stok_opname_item WHERE sesi_id = ? AND barang_id = ? AND no_batch = ?', [id, b.barang_id, b.no_batch], conn)) {
      throw Conflict(`Batch ${b.no_batch} ${brg.nama} sudah ada di sesi ini — isi hitungannya di baris tersebut`);
    }
    const st = await queryOne('SELECT qty, expired_at, harga_beli FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [b.barang_id, s.unit_id, b.no_batch], conn);
    const ed = st?.expired_at ?? b.expired_at ?? null;
    if (!st && BUTUH_ED.has(brg.jenis) && !ed) throw BadRequest(`${brg.nama}: tanggal kedaluwarsa batch baru wajib diisi`);
    // Saldo buku saat snapshot = saldo sekarang − pergerakan sesudah snapshot (batch yang saat itu bersaldo 0 / belum ada).
    const g = await queryOne('SELECT COALESCE(SUM(qty), 0) AS q FROM stok_mutasi WHERE unit_id = ? AND barang_id = ? AND no_batch = ? AND id > ?', [s.unit_id, b.barang_id, b.no_batch, s.cutoff_mutasi_id], conn);
    const buku = Math.max(0, r2(Number(st?.qty ?? 0) - Number(g.q)));
    const hargaRef = st && Number(st.harga_beli) ? Number(st.harga_beli) : Number((await queryOne('SELECT harga_beli FROM stok WHERE barang_id = ? AND harga_beli > 0 ORDER BY id DESC LIMIT 1', [b.barang_id], conn))?.harga_beli ?? brg.harga_beli ?? 0);
    const ins = await query(
      `INSERT INTO stok_opname_item (sesi_id, barang_id, no_batch, expired_at, qty_buku, qty_fisik, harga, baru, catatan, dihitung_oleh, dihitung_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NOW())`,
      [id, b.barang_id, b.no_batch, ed, buku, r2(b.qty_fisik), hargaRef, b.catatan ?? null, req.user.id],
      conn,
    );
    return { id: ins.insertId, qty_buku: buku };
  });
  return created(res, hasil);
});

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict();

persediaanRouter.post('/opname/:id/ajukan', requirePermission(...KELOLA), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const s = await sesiKunci(conn, id);
    await aksesUnit(req.user, s.unit_id, { kelola: true }, conn);
    harusStatus(s, 'DIHITUNG');
    const r = await queryOne('SELECT COUNT(*) AS n, SUM(qty_fisik IS NULL) AS belum FROM stok_opname_item WHERE sesi_id = ?', [id], conn);
    if (!Number(r.n)) throw Conflict('Sesi tidak memuat item');
    if (Number(r.belum)) throw Conflict(`${r.belum} item belum dihitung — isi jumlah fisik (0 bila tidak ditemukan)`);
    await query("UPDATE stok_opname_sesi SET status = 'DIAJUKAN', diajukan_oleh = ?, diajukan_at = NOW(), catatan_review = NULL WHERE id = ?", [req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_opname_sesi', entitasId: id, data: { status: 'DIAJUKAN' } });
  return ok(res, { id, status: 'DIAJUKAN' });
});

persediaanRouter.post('/opname/:id/kembalikan', requirePermission('persediaan.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const s = await sesiKunci(conn, id);
    await aksesUnit(req.user, s.unit_id, {}, conn);
    harusStatus(s, 'DIAJUKAN');
    assertPeninjau(req.user, s, 'Sesi opname');
    await query("UPDATE stok_opname_sesi SET status = 'DIHITUNG', catatan_review = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?", [req.body.alasan, req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_opname_sesi', entitasId: id, data: { status: 'DIHITUNG', ...req.body } });
  return ok(res, { id, status: 'DIHITUNG' });
});

persediaanRouter.post('/opname/:id/setujui', requirePermission('persediaan.setujui'), validate({ body: z.object({ catatan: zx.optStr(255) }).strict() }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const s = await sesiKunci(conn, id);
    await aksesUnit(req.user, s.unit_id, {}, conn);
    harusStatus(s, 'DIAJUKAN');
    assertPeninjau(req.user, s, 'Sesi opname');
    const items = await query('SELECT i.*, b.nama FROM stok_opname_item i JOIN barang b ON b.id = i.barang_id WHERE i.sesi_id = ? AND i.selisih <> 0 ORDER BY i.id FOR UPDATE', [id], conn);
    let kurang = 0;
    let lebih = 0;
    for (const i of items) {
      try {
        const r = await terapkanSelisihOpname(conn, {
          barangId: i.barang_id,
          unitId: s.unit_id,
          noBatch: i.no_batch,
          expiredAt: i.expired_at,
          harga: i.harga,
          delta: i.selisih,
          refId: s.id,
          keterangan: `Opname ${s.no_sesi}: buku ${fmt(i.qty_buku)} → fisik ${fmt(i.qty_fisik)}${i.catatan ? ` (${i.catatan})` : ''}`,
          userId: req.user.id,
        });
        await query('UPDATE stok_opname_item SET mutasi_id = ? WHERE id = ?', [r.mutasiId, i.id], conn);
      } catch (e) {
        if (e?.status === 409) throw Conflict(`${i.nama}: ${e.message}`);
        throw e;
      }
      const v = Number(i.selisih) * Number(i.harga);
      if (v < 0) kurang -= v;
      else lebih += v;
    }
    await query("UPDATE stok_opname_sesi SET status = 'DISETUJUI', diputus_oleh = ?, diputus_at = NOW(), catatan_review = ? WHERE id = ?", [req.user.id, req.body.catatan ?? null, id], conn);
    return { id, no_sesi: s.no_sesi, disesuaikan: items.length, nilai_kurang: r2(kurang), nilai_lebih: r2(lebih) };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_opname_sesi', entitasId: id, data: { status: 'DISETUJUI', ...hasil } });
  return ok(res, hasil);
});

persediaanRouter.post('/opname/:id/batal', requirePermission(...KELOLA, 'persediaan.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const s = await sesiKunci(conn, id);
    await aksesUnit(req.user, s.unit_id, { kelola: !punya(req.user, 'persediaan.setujui') }, conn);
    harusStatus(s, 'DIHITUNG', 'DIAJUKAN');
    await query("UPDATE stok_opname_sesi SET status = 'BATAL', catatan_review = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?", [req.body.alasan, req.user.id, id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'stok_opname_sesi', entitasId: id, data: req.body });
  return ok(res, { id, status: 'BATAL' });
});

// =============================================================================
// BERITA ACARA PEMUSNAHAN
// =============================================================================
const GOL_KHUSUS = ['NARKOTIKA', 'PSIKOTROPIKA'];

async function bapKunci(conn, id) {
  const p = await queryOne('SELECT * FROM stok_pemusnahan WHERE id = ? FOR UPDATE', [id], conn);
  if (!p) throw NotFound('Berita acara pemusnahan');
  return p;
}
const bapStatus = (p, ...st) => {
  if (!st.includes(p.status)) throw Conflict(`BA ${p.no_ba} berstatus ${p.status}`);
};

persediaanRouter.get('/pemusnahan', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'p.tanggal' }, defaultSort: 'p.tanggal', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.unit_id) {
    where.push('p.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  if (req.query.status && req.query.status !== 'SEMUA') {
    where.push('p.status = ?');
    params.push(String(req.query.status));
  }
  if (paging.search) {
    where.push('(p.no_ba LIKE ? OR u.nama LIKE ? OR p.pihak_ketiga LIKE ? OR EXISTS (SELECT 1 FROM stok_pemusnahan_item i JOIN barang b ON b.id = i.barang_id WHERE i.pemusnahan_id = p.id AND b.nama LIKE ?))');
    const l = likeParam(paging.search);
    params.push(l, l, l, l);
  }
  if (!req.user.izin.includes('*') && Array.isArray(req.user.unitIds)) {
    where.push('p.unit_id IN (?)');
    params.push(req.user.unitIds.length ? req.user.unitIds : [0]);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT p.id, p.no_ba, p.unit_id, p.tanggal, p.metode, p.pihak_ketiga, p.status, p.created_at, u.nama AS unit_nama,
              (SELECT COUNT(*) FROM stok_pemusnahan_item i WHERE i.pemusnahan_id = p.id) AS jumlah_item,
              (SELECT COALESCE(SUM(i.qty * i.harga), 0) FROM stok_pemusnahan_item i WHERE i.pemusnahan_id = p.id) AS nilai,
              (SELECT COUNT(*) FROM stok_pemusnahan_item i JOIN barang b ON b.id = i.barang_id WHERE i.pemusnahan_id = p.id AND b.golongan IN ('NARKOTIKA','PSIKOTROPIKA')) AS item_khusus
         FROM stok_pemusnahan p JOIN unit u ON u.id = p.unit_id ${w} ${paging.orderSql}, p.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM stok_pemusnahan p JOIN unit u ON u.id = p.unit_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

persediaanRouter.get('/pemusnahan/kandidat', requirePermission(...KELOLA), async (req, res) => {
  const unitId = Number(req.query.unit_id);
  if (!Number.isSafeInteger(unitId) || unitId <= 0) throw BadRequest('unit_id wajib');
  await aksesUnit(req.user, unitId);
  const where = ['s.unit_id = ?', 's.qty > 0'];
  const params = [unitId];
  if (req.query.kedaluwarsa === '1') where.push('s.expired_at IS NOT NULL AND s.expired_at < CURDATE()');
  if (req.query.q) {
    where.push('(b.nama LIKE ? OR b.kode LIKE ? OR s.no_batch LIKE ?)');
    const l = likeParam(String(req.query.q));
    params.push(l, l, l);
  }
  // Saat mengubah draf: qty di BA itu sendiri tidak dihitung sebagai "sudah di BA lain".
  const kecuali = Number(req.query.kecuali_id) || 0;
  // Qty yang sudah masuk BA lain yang belum selesai (draf / diajukan) — tidak boleh dimusnahkan dua kali.
  const rows = await query(
    `SELECT s.barang_id, s.no_batch, s.expired_at, s.qty, COALESCE(NULLIF(s.harga_beli, 0), b.harga_beli, 0) AS harga,
            b.kode, b.nama, b.satuan, b.jenis, b.golongan, (s.expired_at IS NOT NULL AND s.expired_at < CURDATE()) AS kedaluwarsa,
            COALESCE((SELECT SUM(i.qty) FROM stok_pemusnahan_item i JOIN stok_pemusnahan p ON p.id = i.pemusnahan_id
                       WHERE p.unit_id = s.unit_id AND p.status IN ('DRAFT','DIAJUKAN') AND p.id <> ? AND i.barang_id = s.barang_id AND i.no_batch = s.no_batch), 0) AS dalam_ba
       FROM stok s JOIN barang b ON b.id = s.barang_id WHERE ${where.join(' AND ')}
      ORDER BY s.expired_at IS NULL, s.expired_at, b.nama LIMIT 300`,
    [kecuali, ...params],
  );
  return ok(res, rows);
});

const bapSchema = z
  .object({
    unit_id: zx.id('Unit wajib dipilih'),
    tanggal: zx.date(),
    metode: z.enum(['INSINERASI', 'DIHANCURKAN', 'DILARUTKAN', 'DIKEMBALIKAN_PBF', 'PIHAK_KETIGA', 'LAINNYA']),
    tempat: zx.optStr(150),
    pihak_ketiga: zx.optStr(150),
    saksi: saksiSchema,
    keterangan: zx.optStr(255),
    items: z
      .array(
        z
          .object({
            barang_id: zx.id(),
            no_batch: z.string().trim().min(1).max(40),
            qty: zx.num(z.number().positive('Jumlah harus > 0').max(10_000_000)),
            alasan: z.enum(['KEDALUWARSA', 'RUSAK', 'RECALL', 'LAINNYA']),
            keterangan: zx.optStr(255),
          })
          .strict(),
      )
      .min(1, 'Pilih minimal satu batch')
      .max(300),
  })
  .strict();

/** Validasi & simpan item BA (mengganti isi lama). */
async function simpanItemBap(conn, bapId, unitId, items) {
  const kunci = new Set();
  await query('DELETE FROM stok_pemusnahan_item WHERE pemusnahan_id = ?', [bapId], conn);
  for (const it of items) {
    const k = `${it.barang_id}|${it.no_batch}`;
    if (kunci.has(k)) throw BadRequest(`Batch ${it.no_batch} muncul dua kali`);
    kunci.add(k);
    const st = await queryOne(
      `SELECT s.qty, s.expired_at, COALESCE(NULLIF(s.harga_beli, 0), b.harga_beli, 0) AS harga, b.nama
         FROM stok s JOIN barang b ON b.id = s.barang_id WHERE s.barang_id = ? AND s.unit_id = ? AND s.no_batch = ?`,
      [it.barang_id, unitId, it.no_batch],
      conn,
    );
    if (!st) throw BadRequest(`Batch ${it.no_batch} tidak ada di unit ini`);
    const lain = await queryOne(
      `SELECT COALESCE(SUM(i.qty), 0) AS q FROM stok_pemusnahan_item i JOIN stok_pemusnahan p ON p.id = i.pemusnahan_id
        WHERE p.unit_id = ? AND p.id <> ? AND p.status IN ('DRAFT','DIAJUKAN') AND i.barang_id = ? AND i.no_batch = ?`,
      [unitId, bapId, it.barang_id, it.no_batch],
      conn,
    );
    const tersedia = r2(Number(st.qty) - Number(lain.q));
    if (r2(it.qty) > tersedia) throw Conflict(`${st.nama} batch ${it.no_batch}: stok ${fmt(st.qty)}${Number(lain.q) ? `, ${fmt(lain.q)} sudah di BA lain` : ''} — maksimal ${fmt(Math.max(0, tersedia))}`);
    if (it.alasan === 'KEDALUWARSA' && !(st.expired_at && String(st.expired_at instanceof Date ? formatDate(st.expired_at) : st.expired_at).slice(0, 10) < formatDate())) {
      throw BadRequest(`${st.nama} batch ${it.no_batch} belum kedaluwarsa — pilih alasan RUSAK / RECALL / LAINNYA`);
    }
    await query(
      'INSERT INTO stok_pemusnahan_item (pemusnahan_id, barang_id, no_batch, expired_at, qty, harga, alasan, keterangan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [bapId, it.barang_id, it.no_batch, st.expired_at, r2(it.qty), st.harga, it.alasan, it.keterangan ?? null],
      conn,
    );
  }
}

persediaanRouter.post('/pemusnahan', requirePermission(...KELOLA), validate({ body: bapSchema }), async (req, res) => {
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    const u = await aksesUnit(req.user, b.unit_id, { kelola: true }, conn);
    const no = await nextDailyNo(conn, 'BAP', tanggalDari(b.tanggal));
    const ins = await query(
      'INSERT INTO stok_pemusnahan (no_ba, unit_id, tanggal, metode, tempat, pihak_ketiga, saksi, keterangan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [no, u.id, b.tanggal, b.metode, b.tempat ?? null, b.pihak_ketiga ?? null, JSON.stringify(b.saksi), b.keterangan ?? null, req.user.id],
      conn,
    );
    await simpanItemBap(conn, ins.insertId, u.id, b.items);
    return { id: ins.insertId, no_ba: no };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'stok_pemusnahan', entitasId: hasil.id, data: { ...b } });
  return created(res, hasil);
});

persediaanRouter.put('/pemusnahan/:id', requirePermission(...KELOLA), validate({ body: bapSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const p = await bapKunci(conn, id);
    bapStatus(p, 'DRAFT');
    if (Number(b.unit_id) !== Number(p.unit_id)) throw BadRequest('Unit BA tidak bisa diubah — buat BA baru');
    await aksesUnit(req.user, p.unit_id, { kelola: true }, conn);
    await query(
      'UPDATE stok_pemusnahan SET tanggal = ?, metode = ?, tempat = ?, pihak_ketiga = ?, saksi = ?, keterangan = ? WHERE id = ?',
      [b.tanggal, b.metode, b.tempat ?? null, b.pihak_ketiga ?? null, JSON.stringify(b.saksi), b.keterangan ?? null, id],
      conn,
    );
    await simpanItemBap(conn, id, p.unit_id, b.items);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_pemusnahan', entitasId: id, data: b });
  return ok(res, { id });
});

persediaanRouter.get('/pemusnahan/:id', requirePermission(...LIHAT), async (req, res) => {
  const p = await queryOne(
    `SELECT p.*, u.nama AS unit_nama, u.jenis AS unit_jenis, ub.nama AS dibuat_nama, ua.nama AS diajukan_nama, up.nama AS diputus_nama
       FROM stok_pemusnahan p JOIN unit u ON u.id = p.unit_id LEFT JOIN pengguna ub ON ub.id = p.dibuat_oleh
       LEFT JOIN pengguna ua ON ua.id = p.diajukan_oleh LEFT JOIN pengguna up ON up.id = p.diputus_oleh WHERE p.id = ?`,
    [paramId(req)],
  );
  if (!p) throw NotFound('Berita acara pemusnahan');
  await aksesUnit(req.user, p.unit_id);
  p.items = await query(
    `SELECT i.*, b.kode, b.nama, b.satuan, b.jenis, b.golongan, s.qty AS stok_sekarang
       FROM stok_pemusnahan_item i JOIN barang b ON b.id = i.barang_id
       LEFT JOIN stok s ON s.barang_id = i.barang_id AND s.unit_id = ? AND s.no_batch = i.no_batch
      WHERE i.pemusnahan_id = ? ORDER BY b.nama, i.no_batch`,
    [p.unit_id, p.id],
  );
  p.nilai = r2(p.items.reduce((a, i) => a + Number(i.qty) * Number(i.harga), 0));
  p.ada_khusus = p.items.some((i) => GOL_KHUSUS.includes(i.golongan));
  return ok(res, p);
});

/** Syarat kelengkapan BA sebelum diajukan / disetujui. */
async function cekKelengkapan(conn, p) {
  const saksi = typeof p.saksi === 'string' ? JSON.parse(p.saksi) : (p.saksi ?? []);
  const khusus = await queryOne(
    `SELECT GROUP_CONCAT(DISTINCT b.nama ORDER BY b.nama SEPARATOR ', ') AS nama FROM stok_pemusnahan_item i JOIN barang b ON b.id = i.barang_id
      WHERE i.pemusnahan_id = ? AND b.golongan IN ('NARKOTIKA','PSIKOTROPIKA')`,
    [p.id],
    conn,
  );
  if (saksi.length < 2) throw Conflict('BA pemusnahan wajib disaksikan minimal 2 orang');
  if (khusus.nama && !saksi.some((x) => x.eksternal && x.instansi)) {
    throw Conflict(`Memuat narkotika/psikotropika (${khusus.nama}) — wajib disaksikan petugas Dinas Kesehatan kab/kota atau Balai POM (tandai saksi eksternal + instansinya)`);
  }
  if (['PIHAK_KETIGA', 'DIKEMBALIKAN_PBF'].includes(p.metode) && !p.pihak_ketiga) throw Conflict('Nama pihak ketiga / PBF wajib diisi untuk metode ini');
  const n = await queryOne('SELECT COUNT(*) AS n FROM stok_pemusnahan_item WHERE pemusnahan_id = ?', [p.id], conn);
  if (!Number(n.n)) throw Conflict('BA tidak memuat barang');
}

persediaanRouter.post('/pemusnahan/:id/ajukan', requirePermission(...KELOLA), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const p = await bapKunci(conn, id);
    await aksesUnit(req.user, p.unit_id, { kelola: true }, conn);
    bapStatus(p, 'DRAFT');
    await cekKelengkapan(conn, p);
    await query("UPDATE stok_pemusnahan SET status = 'DIAJUKAN', diajukan_oleh = ?, diajukan_at = NOW(), catatan_review = NULL WHERE id = ?", [req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_pemusnahan', entitasId: id, data: { status: 'DIAJUKAN' } });
  return ok(res, { id, status: 'DIAJUKAN' });
});

persediaanRouter.post('/pemusnahan/:id/kembalikan', requirePermission('persediaan.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const p = await bapKunci(conn, id);
    await aksesUnit(req.user, p.unit_id, {}, conn);
    bapStatus(p, 'DIAJUKAN');
    assertPeninjau(req.user, p, 'BA pemusnahan');
    await query("UPDATE stok_pemusnahan SET status = 'DRAFT', catatan_review = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?", [req.body.alasan, req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_pemusnahan', entitasId: id, data: { status: 'DRAFT', ...req.body } });
  return ok(res, { id, status: 'DRAFT' });
});

persediaanRouter.post('/pemusnahan/:id/setujui', requirePermission('persediaan.setujui'), validate({ body: z.object({ catatan: zx.optStr(255) }).strict() }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const p = await bapKunci(conn, id);
    await aksesUnit(req.user, p.unit_id, {}, conn);
    bapStatus(p, 'DIAJUKAN');
    assertPeninjau(req.user, p, 'BA pemusnahan');
    if (String(p.tanggal instanceof Date ? formatDate(p.tanggal) : p.tanggal).slice(0, 10) > formatDate()) throw Conflict('Pemusnahan belum dilaksanakan (tanggal BA di masa depan) — setujui setelah pelaksanaan');
    await cekKelengkapan(conn, p);
    const items = await query('SELECT i.*, b.nama FROM stok_pemusnahan_item i JOIN barang b ON b.id = i.barang_id WHERE i.pemusnahan_id = ? ORDER BY i.id FOR UPDATE', [id], conn);
    let nilai = 0;
    for (const i of items) {
      try {
        const r = await kurangiBatch(conn, {
          barangId: i.barang_id,
          unitId: p.unit_id,
          noBatch: i.no_batch,
          qty: i.qty,
          jenis: 'RUSAK_EXPIRED',
          refTipe: 'PEMUSNAHAN',
          refId: p.id,
          keterangan: `BA ${p.no_ba} (${i.alasan.toLowerCase()})${i.keterangan ? `: ${i.keterangan}` : ''}`,
          userId: req.user.id,
        });
        await query('UPDATE stok_pemusnahan_item SET mutasi_id = ? WHERE id = ?', [r.mutasiId, i.id], conn);
      } catch (e) {
        if (e?.status === 409) throw Conflict(`${i.nama}: ${e.message}`);
        throw e;
      }
      nilai += Number(i.qty) * Number(i.harga);
    }
    await query("UPDATE stok_pemusnahan SET status = 'DISETUJUI', diputus_oleh = ?, diputus_at = NOW(), catatan_review = ? WHERE id = ?", [req.user.id, req.body.catatan ?? null, id], conn);
    return { id, no_ba: p.no_ba, item: items.length, nilai: r2(nilai) };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'stok_pemusnahan', entitasId: id, data: { status: 'DISETUJUI', ...hasil } });
  return ok(res, hasil);
});

persediaanRouter.post('/pemusnahan/:id/batal', requirePermission(...KELOLA, 'persediaan.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const p = await bapKunci(conn, id);
    await aksesUnit(req.user, p.unit_id, { kelola: !punya(req.user, 'persediaan.setujui') }, conn);
    bapStatus(p, 'DRAFT', 'DIAJUKAN');
    await query("UPDATE stok_pemusnahan SET status = 'BATAL', catatan_review = ?, diputus_oleh = ?, diputus_at = NOW() WHERE id = ?", [req.body.alasan, req.user.id, id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'stok_pemusnahan', entitasId: id, data: req.body });
  return ok(res, { id, status: 'BATAL' });
});
