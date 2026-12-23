/**
 * TINDAKAN / LAYANAN yang diberikan → otomatis menjadi item tagihan.
 *
 *   GET    /rme/kunjungan/:kid/tindakan
 *   POST   /rme/kunjungan/:kid/tindakan   { layanan_id, qty?, pelaksana_id?, waktu?, catatan? }
 *   DELETE /rme/tindakan/:id              { alasan }
 *
 * Pencatatan tindakan & item tagihan terjadi dalam SATU transaksi:
 * tidak mungkin tindakan tercatat tanpa tagihan (kebocoran pendapatan) atau
 * sebaliknya. Tarif di-snapshot saat dicatat agar perubahan tarif di masa
 * depan tidak mengubah tagihan lama.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getTarif } from '../master/tarif.service.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { addItem, removeItemByRef } from '../billing/billing.core.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { alasanSchema, notifyRme, now } from './rme.common.js';

const tindakanSchema = z.object({
  layanan_id: zx.id('Tindakan wajib dipilih'),
  qty: zx.num(z.number().positive('Jumlah harus lebih dari 0').max(1000)).default(1),
  pelaksana_id: zx.optId(),
  waktu: zx.datetimeLalu().optional(),
  catatan: zx.optStr(255),
});

/** Kategori layanan → sumber item tagihan. */
const SUMBER = { LAB: 'LAB', RADIOLOGI: 'RADIOLOGI', ADMINISTRASI: 'ADMINISTRASI', KAMAR: 'KAMAR' };

const SELECT = `
  SELECT t.*, l.kode AS layanan_kode, l.nama AS layanan_nama, l.kategori, u.nama AS unit_nama,
         ${NAMA_NAKES_SQL('n')} AS pelaksana_nama, (t.qty * t.tarif) AS subtotal
    FROM tindakan t
    JOIN layanan l ON l.id = t.layanan_id
    JOIN unit u ON u.id = t.unit_id
    LEFT JOIN nakes n ON n.id = t.pelaksana_id`;

export const tindakanRouter = Router();

/**
 * Kode layanan administrasi yang SUDAH otomatis ditagihkan saat pendaftaran/admisi (Pengaturan → Sistem:
 * layanan_admin_rj / _igd / _ri, lihat kunjungan.service tambahBiayaAdmin & rawat-inap admit).
 */
async function kodeAdminOtomatis() {
  const s = (await getSetting('sistem')) ?? {};
  return [s.layanan_admin_rj, s.layanan_admin_igd, s.layanan_admin_ri].filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());
}

/**
 * Kategori yang TIDAK dicatat dari tab Tindakan:
 *  - ADMINISTRASI : biaya admin ditagihkan otomatis saat pendaftaran/admisi;
 *  - KAMAR        : akomodasi dihitung otomatis per hari (rawat-inap hitung kamar).
 * Lab/radiologi/PA/mikro tetap boleh (mis. GDS stik bedside), walau jalur utamanya order penunjang.
 */
const KATEGORI_OTOMATIS = ['ADMINISTRASI', 'KAMAR'];

/**
 * GET /rme/kunjungan/:kid/tindakan/layanan?q= — pilihan layanan untuk tab Tindakan (Combobox).
 * Tanpa layanan yang ditagihkan otomatis (administrasi, kamar, kode admin dari pengaturan) dan tanpa layanan
 * khusus unit lain (POST akan menolaknya). Tarif = tarif berlaku untuk kelas kunjungan (fallback semua kelas).
 */
tindakanRouter.get('/kunjungan/:kid/tindakan/layanan', requirePermission('rme.lihat', 'rme.tulis'), async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await queryOne('SELECT id, unit_id, kelas_id FROM kunjungan WHERE id = ?', [kid]);
  if (!k) throw NotFound('Kunjungan');
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const where = ['l.deleted_at IS NULL', 'l.aktif = 1', 'l.kategori NOT IN (?)', '(l.unit_id IS NULL OR l.unit_id = ?)'];
  const params = [KATEGORI_OTOMATIS, k.unit_id];
  const kodeAdmin = await kodeAdminOtomatis();
  if (kodeAdmin.length) {
    where.push('l.kode NOT IN (?)');
    params.push(kodeAdmin);
  }
  for (const kata of q.split(/\s+/).filter(Boolean).slice(0, 5)) {
    where.push('(l.kode LIKE ? OR l.nama LIKE ?)');
    params.push(likeParam(kata), likeParam(kata));
  }
  const rows = await query(
    `SELECT l.id AS value, CONCAT(l.kode, ' — ', l.nama) AS label, l.kode, l.nama, l.kategori, l.unit_id,
            (SELECT tl.total FROM tarif_layanan tl
              WHERE tl.layanan_id = l.id AND (tl.kelas_id <=> ? OR tl.kelas_id IS NULL) AND tl.berlaku_mulai <= CURDATE()
              ORDER BY tl.kelas_id IS NULL, tl.berlaku_mulai DESC LIMIT 1) AS tarif
       FROM layanan l
      WHERE ${where.join(' AND ')}
      ORDER BY (l.unit_id IS NOT NULL) DESC, l.nama ASC LIMIT 50`,
    [k.kelas_id ?? null, ...params],
  );
  return ok(res, rows.map((r) => ({ ...r, tarif: r.tarif == null ? null : Number(r.tarif) })));
});

tindakanRouter.get('/kunjungan/:kid/tindakan', requirePermission('rme.lihat'), async (req, res) => {
  const rows = await query(`${SELECT} WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu DESC, t.id DESC`, [paramId(req, 'kid')]);
  return ok(res, rows);
});

tindakanRouter.post('/kunjungan/:kid/tindakan', requirePermission('rme.tulis'), validate({ body: tindakanSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  const waktu = b.waktu ?? now();

  const { id, k } = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(kid, conn);
    const layanan = await queryOne('SELECT id, kode, nama, kategori, aktif, unit_id FROM layanan WHERE id = ? AND deleted_at IS NULL', [b.layanan_id], conn);
    if (!layanan || !layanan.aktif) throw NotFound('Layanan / tindakan');
    // Biaya administrasi kunjungan sudah ditagihkan otomatis saat pendaftaran/admisi → cegah tagihan ganda.
    if ((await kodeAdminOtomatis()).includes(layanan.kode)) {
      const sudah = await queryOne(
        `SELECT ti.id FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id
          WHERE tg.kunjungan_id = ? AND ti.ref_tipe IN ('kunjungan_admin','admin_kunjungan') AND ti.deleted_at IS NULL LIMIT 1`,
        [kid],
        conn,
      );
      if (sudah) throw Conflict(`"${layanan.nama}" sudah otomatis masuk tagihan saat pendaftaran`);
    }
    if (layanan.unit_id && Number(layanan.unit_id) !== Number(k.unit_id)) {
      throw Conflict(`"${layanan.nama}" hanya dapat dicatat di unit tertentu`);
    }
    const { tarif } = await getTarif(b.layanan_id, k.kelas_id, waktu.slice(0, 10), conn);
    const pelaksana = b.pelaksana_id ?? req.user.nakesId ?? k.dokter_id ?? null;

    const r = await query(
      'INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [kid, b.layanan_id, k.unit_id, waktu, b.qty, tarif, pelaksana, b.catatan ?? null, req.user.id],
      conn,
    );
    await addItem(conn, {
      kunjunganId: kid,
      sumber: SUMBER[layanan.kategori] ?? 'TINDAKAN',
      refTipe: 'tindakan',
      refId: r.insertId,
      deskripsi: layanan.nama,
      unitId: k.unit_id,
      qty: b.qty,
      harga: tarif,
      waktu,
    });
    return { id: r.insertId, k };
  });

  notifyRme(k, 'tindakan');
  await audit(req, { aksi: 'CREATE', entitas: 'tindakan', entitasId: id, data: { kunjungan_id: kid, ...b } });
  return created(res, await queryOne(`${SELECT} WHERE t.id = ?`, [id]));
});

tindakanRouter.delete('/tindakan/:id', requirePermission('rme.tulis'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const k = await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM tindakan WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Tindakan');
    const kunj = await assertKunjunganAktif(row.kunjungan_id, conn);
    // Gagal dengan pesan jelas bila tagihan sudah difinalkan kasir.
    await removeItemByRef(conn, 'tindakan', id);
    await query("UPDATE tindakan SET deleted_at = NOW(), catatan = LEFT(CONCAT(COALESCE(catatan, ''), ' [BATAL: ', ?, ']'), 255) WHERE id = ?", [req.body.alasan, id], conn);
    await audit(req, { aksi: 'DELETE', entitas: 'tindakan', entitasId: id, data: { alasan: req.body.alasan } }, conn);
    return kunj;
  });
  notifyRme(k, 'tindakan');
  return ok(res, { id });
});
