/**
 * PEMAKAIAN BMHP / ALKES PER PASIEN — /api/v1/bmhp
 * (pengganti "penggunaan alkes" & "retur alkes" v1)
 *
 *   GET    /stok?unit_id=&q=            BMHP/alkes yang tersedia di unit (stok > 0)
 *   GET    /kunjungan/:kid/unit-stok    unit asal stok yang relevan + bawaan (poli → depo default bila poli tanpa stok)
 *   GET    /kunjungan/:kid               daftar pemakaian
 *   POST   /kunjungan/:kid               { unit_id?, items:[{ barang_id, qty, catatan? }] }
 *   POST   /:id/retur                    { qty, alasan } — kembalikan yang tidak terpakai
 *
 * Dalam SATU transaksi: potong stok unit (FEFO) + kartu stok + item tagihan.
 * Jika stok kurang → seluruh pemakaian dibatalkan (tidak ada data setengah jadi).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDateTime } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { addItem, upsertItemByRef, removeItemByRef } from '../billing/billing.core.js';
import { keluarFEFO, masukBatch, r2 } from '../farmasi/stok.service.js';
import { kunjunganAkses, nakesPelaku, assertUnitDiizinkan } from '../klinis-common/akses.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';

const router = Router();
router.use(requireAuth);

const JENIS_BMHP = ['BMHP', 'ALKES'];

router.get('/stok', requirePermission('bmhp.pakai', 'rme.lihat'), async (req, res) => {
  const unitId = Number(req.query.unit_id);
  if (!unitId) throw BadRequest('Pilih unit asal stok');
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  // Per kata: "spuit 3" menemukan "Spuit 3 cc", "kasa steril" menemukan "Kasa Steril 16 x 16 cm".
  const kata = q.split(/\s+/).filter(Boolean).slice(0, 5);
  const rows = await query(
    `SELECT b.id AS value, CONCAT(b.nama, ' — stok ', TRIM(TRAILING '.00' FROM SUM(s.qty)), ' ', b.satuan) AS label,
            b.id, b.kode, b.nama, b.satuan, b.harga_jual, b.jenis, SUM(s.qty) AS stok
       FROM barang b JOIN stok s ON s.barang_id = b.id AND s.unit_id = ? AND s.qty > 0 AND (s.expired_at IS NULL OR s.expired_at >= CURDATE())
      WHERE b.deleted_at IS NULL AND b.aktif = 1 AND b.jenis IN (?) ${kata.map(() => 'AND (b.nama LIKE ? OR b.kode LIKE ?)').join(' ')}
      GROUP BY b.id ORDER BY b.nama LIMIT 50`,
    [unitId, JENIS_BMHP, ...kata.flatMap((w) => [likeParam(w), likeParam(w)])],
  );
  return ok(res, rows);
});

/** Depo farmasi default per jenis kunjungan (Pengaturan → Sistem: depo_rj_id / depo_igd_id / depo_ri_id). */
async function depoDefault(jenis) {
  const s = (await getSetting('sistem')) ?? {};
  const id = { RJ: s.depo_rj_id, IGD: s.depo_igd_id, RI: s.depo_ri_id }[jenis];
  return id ? Number(id) : null;
}

/**
 * GET /bmhp/kunjungan/:kid/unit-stok — unit asal stok BMHP untuk kunjungan ini + unit bawaan.
 *
 * Poli rawat jalan umumnya TIDAK menyimpan stok BMHP sendiri (stok ada di Depo Farmasi RJ), sehingga
 * memakai unit pelayanan sebagai unit asal stok membuat daftar barang selalu kosong. Bawaan:
 * unit pelayanan bila punya stok BMHP/alkes, selain itu depo default jenis kunjungan (Pengaturan → Sistem),
 * selain itu unit kerja pengguna yang punya stok.
 */
router.get('/kunjungan/:kid/unit-stok', requirePermission('bmhp.pakai', 'rme.lihat'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const depo = await depoDefault(k.jenis);
  const unitSaya = Array.isArray(req.user.unitIds) ? req.user.unitIds.map(Number).filter(Boolean) : [];
  // Depo default belum diatur → tawarkan depo farmasi yang ada (bukan gudang) agar daftar barang tidak kosong.
  const depoLain = depo ? [] : (await query("SELECT id FROM unit WHERE jenis = 'FARMASI' AND aktif = 1 AND deleted_at IS NULL AND nama NOT LIKE '%gudang%' ORDER BY nama LIMIT 10")).map((u) => Number(u.id));
  const kandidat = [...new Set([Number(k.unit_id), depo, ...unitSaya, ...depoLain].filter(Boolean))];
  const rows = await query(
    `SELECT u.id, u.nama, u.jenis,
            (SELECT COUNT(DISTINCT s.barang_id) FROM stok s JOIN barang b ON b.id = s.barang_id
              WHERE s.unit_id = u.id AND s.qty > 0 AND (s.expired_at IS NULL OR s.expired_at >= CURDATE())
                AND b.deleted_at IS NULL AND b.aktif = 1 AND b.jenis IN (?)) AS jumlah_item
       FROM unit u WHERE u.id IN (?) AND u.deleted_at IS NULL`,
    [JENIS_BMHP, kandidat],
  );
  const peran = (id) => (id === Number(k.unit_id) ? 'UNIT_LAYANAN' : id === depo ? 'DEPO_DEFAULT' : unitSaya.includes(id) ? 'UNIT_SAYA' : 'DEPO_LAIN');
  const units = kandidat
    .map((id) => rows.find((r) => Number(r.id) === id))
    .filter(Boolean)
    .map((r) => ({ id: Number(r.id), nama: r.nama, jenis: r.jenis, jumlah_item: Number(r.jumlah_item), peran: peran(Number(r.id)) }))
    // Unit kerja pengguna / depo lain tanpa stok BMHP tidak relevan sebagai pilihan.
    .filter((u) => ['UNIT_LAYANAN', 'DEPO_DEFAULT'].includes(u.peran) || u.jumlah_item > 0);
  const bawaan = units.find((u) => u.peran === 'UNIT_LAYANAN' && u.jumlah_item > 0) ?? units.find((u) => u.peran === 'DEPO_DEFAULT' && u.jumlah_item > 0) ?? units.find((u) => u.jumlah_item > 0) ?? units.find((u) => u.peran === 'UNIT_LAYANAN');
  return ok(res, { default_unit_id: bawaan?.id ?? Number(k.unit_id), depo_default_id: depo, units });
});

const SELECT = `
  SELECT bp.*, b.kode AS barang_kode, b.nama AS barang_nama, b.satuan, u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS petugas_nama,
         (bp.qty - bp.qty_retur) AS qty_bersih
    FROM bmhp_pemakaian bp
    JOIN barang b ON b.id = bp.barang_id
    JOIN unit u ON u.id = bp.unit_id
    LEFT JOIN nakes n ON n.id = bp.petugas_id`;

router.get('/kunjungan/:kid', requirePermission('bmhp.pakai', 'rme.lihat'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const rows = await query(`${SELECT} WHERE bp.kunjungan_id = ? ORDER BY bp.waktu DESC, bp.id DESC`, [k.id]);
  const total = rows.reduce((s, r) => s + Number(r.qty_bersih) * Number(r.harga), 0);
  return ok(res, { items: rows, total: Math.round(total) });
});

const pakaiSchema = z.object({
  unit_id: zx.optId(),
  petugas_id: zx.optId(),
  waktu: zx.datetime().optional(),
  items: z
    .array(z.object({ barang_id: zx.id('Barang wajib dipilih'), qty: zx.num(z.number().positive('Jumlah harus > 0').max(10_000)), catatan: zx.optStr(255) }))
    .min(1, 'Minimal satu barang')
    .max(30),
});

router.post('/kunjungan/:kid', requirePermission('bmhp.pakai'), validate({ body: pakaiSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  const out = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, kid, 'TULIS', conn);
    const unitId = b.unit_id ?? k.unit_id;
    // KEAMANAN: stok unit lain hanya boleh dipotong oleh pengguna yang bertugas di unit tersebut —
    // kecuali depo default jenis kunjungan ini (Pengaturan → Sistem), sumber stok BMHP resmi poli/IGD/ruangan.
    if (Number(unitId) !== Number(k.unit_id) && Number(unitId) !== (await depoDefault(k.jenis))) assertUnitDiizinkan(req.user, unitId);
    if (!(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [unitId], conn))) throw BadRequest('Unit asal stok tidak ditemukan');
    const petugasId = nakesPelaku(req, b.petugas_id);
    const waktu = b.waktu ?? formatDateTime();
    const ids = [...new Set(b.items.map((i) => i.barang_id))];
    const barang = new Map((await query('SELECT id, kode, nama, satuan, harga_jual, jenis FROM barang WHERE id IN (?) AND deleted_at IS NULL', [ids], conn)).map((x) => [x.id, x]));
    const kurang = [];
    const dibuat = [];
    for (const it of b.items) {
      const brg = barang.get(it.barang_id);
      if (!brg) throw NotFound(`Barang #${it.barang_id}`);
      if (!JENIS_BMHP.includes(brg.jenis)) throw BadRequest(`${brg.nama} bukan BMHP/alkes — obat diberikan melalui resep`);
      const r = await query(
        'INSERT INTO bmhp_pemakaian (kunjungan_id, unit_id, barang_id, qty, harga, waktu, petugas_id, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [k.id, unitId, brg.id, r2(it.qty), brg.harga_jual, waktu, petugasId, it.catatan ?? null, req.user.id],
        conn,
      );
      const fefo = await keluarFEFO(conn, { barangId: brg.id, unitId, qty: it.qty, refTipe: 'BMHP', refId: r.insertId, keterangan: `Pemakaian ${k.no_registrasi}`, userId: req.user.id });
      if (fefo.kurang > 0) {
        kurang.push(`${brg.nama} (tersedia ${fefo.tersedia} ${brg.satuan})`);
        continue;
      }
      await addItem(conn, { kunjunganId: k.id, sumber: 'OBAT', refTipe: 'bmhp', refId: r.insertId, deskripsi: `BMHP: ${brg.nama}`, unitId, qty: r2(it.qty), harga: Number(brg.harga_jual), waktu });
      dibuat.push(r.insertId);
    }
    if (kurang.length) throw new AppError(409, 'STOK_KURANG', `Stok tidak cukup: ${kurang.join(', ')}`, { kurang });
    return { k, dibuat };
  });
  emitTo(`kunjungan:${out.k.id}`, 'rme:update', { kunjunganId: out.k.id, tipe: 'bmhp' });
  await audit(req, { aksi: 'CREATE', entitas: 'bmhp_pemakaian', entitasId: kid, data: { items: b.items } });
  return created(res, { ids: out.dibuat });
});

router.post(
  '/:id/retur',
  requirePermission('bmhp.pakai'),
  validate({ body: z.object({ qty: zx.num(z.number().positive('Jumlah retur harus > 0')), alasan: zx.str(255, 'Alasan retur wajib diisi') }) }),
  async (req, res) => {
    const id = paramId(req);
    const out = await transaction(async (conn) => {
      const row = await queryOne('SELECT * FROM bmhp_pemakaian WHERE id = ? FOR UPDATE', [id], conn);
      if (!row) throw NotFound('Pemakaian BMHP');
      const k = await kunjunganAkses(req, row.kunjungan_id, 'TULIS', conn);
      const sisa = r2(Number(row.qty) - Number(row.qty_retur));
      const qty = r2(req.body.qty);
      if (qty > sisa) throw Conflict(`Jumlah retur melebihi yang terpakai (sisa ${sisa})`);

      // Kembalikan ke batch asal (mutasi KELUAR ref BMHP), dari yang paling akhir dipotong.
      const mutasi = await query("SELECT no_batch, -qty AS qty FROM stok_mutasi WHERE ref_tipe = 'BMHP' AND ref_id = ? AND jenis = 'KELUAR' ORDER BY id DESC", [id], conn);
      const sudahRetur = await query("SELECT no_batch, SUM(qty) AS qty FROM stok_mutasi WHERE ref_tipe = 'BMHP_RETUR' AND ref_id = ? GROUP BY no_batch", [id], conn);
      const sudahMap = new Map(sudahRetur.map((m) => [m.no_batch, Number(m.qty)]));
      let butuh = qty;
      for (const m of mutasi) {
        if (butuh <= 0) break;
        const bisa = r2(Number(m.qty) - (sudahMap.get(m.no_batch) ?? 0));
        if (bisa <= 0) continue;
        const ambil = r2(Math.min(bisa, butuh));
        const st = await queryOne('SELECT expired_at, harga_beli FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ?', [row.barang_id, row.unit_id, m.no_batch], conn);
        await masukBatch(conn, { barangId: row.barang_id, unitId: row.unit_id, noBatch: m.no_batch, expiredAt: st?.expired_at ?? null, qty: ambil, hargaBeli: st?.harga_beli ?? 0, jenis: 'RETUR', refTipe: 'BMHP_RETUR', refId: id, keterangan: `Retur pemakaian: ${req.body.alasan}`, userId: req.user.id });
        sudahMap.set(m.no_batch, (sudahMap.get(m.no_batch) ?? 0) + ambil);
        butuh = r2(butuh - ambil);
      }
      // Jejak batch tidak lengkap → jangan menaikkan qty_retur tanpa stok benar-benar kembali.
      if (butuh > 0) throw Conflict(`Jejak batch pemakaian tidak lengkap — ${butuh} tidak dapat dikembalikan ke stok`);
      const baruRetur = r2(Number(row.qty_retur) + qty);
      await query('UPDATE bmhp_pemakaian SET qty_retur = ? WHERE id = ?', [baruRetur, id], conn);
      const bersih = r2(Number(row.qty) - baruRetur);
      const brg = await queryOne('SELECT nama FROM barang WHERE id = ?', [row.barang_id], conn);
      if (bersih > 0) await upsertItemByRef(conn, { kunjunganId: k.id, sumber: 'OBAT', refTipe: 'bmhp', refId: id, deskripsi: `BMHP: ${brg.nama}`, unitId: row.unit_id, qty: bersih, harga: Number(row.harga) });
      else await removeItemByRef(conn, 'bmhp', id);
      return k;
    });
    emitTo(`kunjungan:${out.id}`, 'rme:update', { kunjunganId: out.id, tipe: 'bmhp' });
    await audit(req, { aksi: 'UPDATE', entitas: 'bmhp_pemakaian', entitasId: id, data: { retur: req.body } });
    return ok(res, { id });
  },
);

export default { prefix: '/bmhp', router };
