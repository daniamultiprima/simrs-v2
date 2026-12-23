/**
 * PAKET LAYANAN — /api/v1/paket
 *
 *   GET    /paket?q=&jenis=&aktif=&page=        daftar paket
 *   GET    /paket/options?jenis=&q=             untuk combobox
 *   GET    /paket/:id                           detail + isi + total tarif
 *   POST   /paket                               buat (paket.kelola)
 *   PATCH  /paket/:id                           ubah (item diganti utuh bila dikirim)
 *   DELETE /paket/:id                           nonaktifkan / hapus lunak
 *   POST   /paket/:id/terapkan                  terapkan ke kunjungan { kunjungan_id, units?, prioritas? }
 *   GET    /paket/kunjungan/:kid                riwayat penerapan paket pada kunjungan
 *   POST   /paket/penerapan/:id/batal           batalkan penerapan { alasan }
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { getKunjungan, assertAksesKunjungan } from '../kunjungan/kunjungan.helpers.js';
import * as service from './paket.service.js';

const router = Router();
router.use(requireAuth);

const itemSchema = z.object({ layanan_id: zx.id(), qty: zx.num(z.number().positive().max(100)).default(1) });
const paketSchema = z
  .object({
    kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9._-]{2,30}$/, 'Kode 2–30 karakter: huruf, angka, titik, strip'),
    nama: zx.str(150),
    jenis: z.enum(['UMUM', 'MCU']).default('UMUM'),
    mode_tagih: z.enum(['PER_ITEM', 'PAKET']).default('PER_ITEM'),
    harga_paket: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(999_999_999).nullable()),
    deskripsi: zx.optStr(500),
    aktif: zx.bool().default(true),
    items: z.array(itemSchema).min(1, 'Paket minimal berisi satu layanan').max(80),
  })
  .refine((d) => d.mode_tagih !== 'PAKET' || d.harga_paket != null, { path: ['harga_paket'], message: 'Harga paket wajib diisi untuk mode tarif paket' });

const patchSchema = z.object({
  nama: zx.str(150).optional(),
  jenis: z.enum(['UMUM', 'MCU']).optional(),
  mode_tagih: z.enum(['PER_ITEM', 'PAKET']).optional(),
  harga_paket: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).max(999_999_999).nullable().optional()),
  deskripsi: zx.optStr(500),
  aktif: zx.bool().optional(),
  items: z.array(itemSchema).min(1).max(80).optional(),
});

const lihat = requirePermission('paket.lihat', 'paket.kelola', 'paket.terapkan', 'rme.tulis', 'mcu.lihat');

router.get('/', lihat, async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { nama: 'p.nama', kode: 'p.kode' }, defaultSort: 'p.nama', defaultDir: 'ASC' });
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.kode LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  if (['UMUM', 'MCU'].includes(String(req.query.jenis))) {
    where.push('p.jenis = ?');
    params.push(String(req.query.jenis));
  }
  if (req.query.aktif === 'true' || req.query.aktif === 'false') {
    where.push('p.aktif = ?');
    params.push(req.query.aktif === 'true' ? 1 : 0);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT p.*, (SELECT COUNT(*) FROM paket_layanan_item pi WHERE pi.paket_id = p.id) AS jumlah_item,
              (SELECT COALESCE(SUM(pi.qty * (SELECT tl.total FROM tarif_layanan tl WHERE tl.layanan_id = pi.layanan_id AND tl.kelas_id IS NULL
                         AND tl.berlaku_mulai <= CURDATE() ORDER BY tl.berlaku_mulai DESC LIMIT 1)), 0)
                 FROM paket_layanan_item pi WHERE pi.paket_id = p.id) AS total_item
         FROM paket_layanan p ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM paket_layanan p ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

router.get('/options', lihat, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const params = [likeParam(q), likeParam(q)];
  let jenis = '';
  if (['UMUM', 'MCU'].includes(String(req.query.jenis))) {
    jenis = ' AND jenis = ?';
    params.push(String(req.query.jenis));
  }
  const rows = await query(
    `SELECT id AS value, CONCAT(nama, ' (', kode, ')') AS label, id, kode, nama, jenis, mode_tagih, harga_paket
       FROM paket_layanan WHERE deleted_at IS NULL AND aktif = 1 AND (nama LIKE ? OR kode LIKE ?)${jenis} ORDER BY nama LIMIT 50`,
    params,
  );
  return ok(res, rows);
});

router.get('/kunjungan/:kid', lihat, async (req, res) => {
  const kid = paramId(req, 'kid');
  await assertAksesKunjungan(req.user, await getKunjungan(kid), { aksi: 'BACA', req });
  return ok(res, await service.penerapanKunjungan(kid));
});

router.get('/:id', lihat, async (req, res) => ok(res, await service.getPaket(paramId(req))));

router.post('/', requirePermission('paket.kelola'), validate({ body: paketSchema }), async (req, res) => {
  const b = req.body;
  if (await queryOne('SELECT id FROM paket_layanan WHERE kode = ?', [b.kode])) throw Conflict(`Kode paket "${b.kode}" sudah dipakai`);
  const id = await transaction(async (conn) => {
    const r = await query(
      'INSERT INTO paket_layanan (kode, nama, jenis, mode_tagih, harga_paket, deskripsi, aktif) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [b.kode, b.nama, b.jenis, b.mode_tagih, b.harga_paket, b.deskripsi ?? null, b.aktif ? 1 : 0],
      conn,
    );
    await service.simpanItems(conn, r.insertId, b.items);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'paket_layanan', entitasId: id, data: b });
  return created(res, await service.getPaket(id));
});

router.patch('/:id', requirePermission('paket.kelola'), validate({ body: patchSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const cur = await queryOne('SELECT * FROM paket_layanan WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!cur) throw NotFound('Paket layanan');
    const mode = b.mode_tagih ?? cur.mode_tagih;
    const harga = b.harga_paket !== undefined ? b.harga_paket : cur.harga_paket;
    if (mode === 'PAKET' && harga == null) throw BadRequest('Harga paket wajib diisi untuk mode tarif paket');
    const map = { nama: b.nama, jenis: b.jenis, mode_tagih: b.mode_tagih, harga_paket: b.harga_paket, deskripsi: b.deskripsi, aktif: b.aktif === undefined ? undefined : b.aktif ? 1 : 0 };
    const entries = Object.entries(map).filter(([, v]) => v !== undefined);
    if (entries.length) await query(`UPDATE paket_layanan SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id], conn);
    if (b.items) await service.simpanItems(conn, id, b.items);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'paket_layanan', entitasId: id, data: b });
  return ok(res, await service.getPaket(id));
});

router.delete('/:id', requirePermission('paket.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE paket_layanan SET deleted_at = NOW(), aktif = 0 WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Paket layanan');
  await audit(req, { aksi: 'DELETE', entitas: 'paket_layanan', entitasId: id });
  return ok(res, { id });
});

const terapkanSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  // partialRecord: zod 4 `z.record(z.enum(...))` mewajibkan SEMUA kunci, padahal paket
  // sering hanya berisi sebagian jenis penunjang (mis. hanya LAB) → selalu 422.
  units: z.partialRecord(z.enum(['LAB', 'RADIOLOGI', 'PA', 'MIKRO', 'ENDOSKOPI']), z.coerce.number().int().positive()).default({}),
  prioritas: z.enum(['RUTIN', 'CITO']).default('RUTIN'),
  catatan: zx.optStr(200),
});

router.post('/:id/terapkan', validate({ body: terapkanSchema }), async (req, res) => {
  if (!['paket.terapkan', 'rme.tulis'].some((c) => hasPermission(req.user.izin, c))) throw Forbidden();
  const kunjungan = await getKunjungan(req.body.kunjungan_id);
  await assertAksesKunjungan(req.user, kunjungan, { aksi: 'TULIS', req });
  const hasil = await service.terapkanPaket({ paketId: paramId(req), kunjunganId: kunjungan.id, user: req.user, units: req.body.units, prioritas: req.body.prioritas, catatan: req.body.catatan });
  await audit(req, { aksi: 'CREATE', entitas: 'paket_penerapan', entitasId: hasil.id, data: { paket_id: paramId(req), kunjungan_id: kunjungan.id } });
  return created(res, hasil);
});

router.post('/penerapan/:id/batal', validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  if (!['paket.terapkan', 'rme.tulis', 'paket.kelola'].some((c) => hasPermission(req.user.izin, c))) throw Forbidden();
  const id = paramId(req);
  const pp = await queryOne('SELECT kunjungan_id FROM paket_penerapan WHERE id = ?', [id]);
  if (!pp) throw NotFound('Penerapan paket');
  await assertAksesKunjungan(req.user, await getKunjungan(pp.kunjungan_id), { aksi: 'TULIS', req });
  const hasil = await service.batalPenerapan(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'paket_penerapan', entitasId: id, data: { batal: true, alasan: req.body.alasan } });
  return ok(res, hasil);
});

export default { prefix: '/paket', router };
