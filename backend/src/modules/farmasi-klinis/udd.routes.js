/**
 * UNIT DOSE DISPENSING (UDD) RAWAT INAP — terintegrasi eMAR (P2-07) — /api/v1/farmasi-klinis/udd
 *
 * Satu dosis siap-pakai disiapkan per JADWAL eMAR (Permenkes 72/2016: sistem distribusi dosis unit).
 *   GET  /?unit_id=&tanggal=          jadwal eMAR ruangan + status UDD per dosis
 *   POST /siapkan   { unit_id, tanggal, emar_ids? }  buat dosis UDD (DISIAPKAN) — udd.siapkan
 *   POST /kirim     { ids }           kirim ke ruangan (DIKIRIM) — udd.siapkan
 *   POST /terima    { ids }           perawat menerima (DITERIMA) — udd.terima
 *   GET  /retur?unit_id=              dosis yang tidak diberikan (eMAR TIDAK_DIBERIKAN/DITOLAK/DIHENTIKAN) atau dikembalikan
 *   POST /kembalikan { ids }          perawat mengembalikan dosis tidak terpakai (DIKEMBALIKAN) — udd.terima
 *   POST /retur     { ids }           farmasi menerima kembali → retur resep (stok + tagihan dikoreksi) — udd.siapkan
 *   GET  /label?unit_id=&tanggal=     data label per dosis (cetak /cetak/udd-label)
 * Status pemberian dibaca dari eMAR (tidak diduplikasi). Dosis yang sudah DIBERIKAN tidak bisa diretur.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertRuangFarmasiKlinis } from '../klinis-common/akses.js';
import { maskPribadi } from '../../core/mask.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';
import { parseSigna } from '../emar/signa.js';
import { retur as returResep } from '../farmasi/resep.service.js';
import { dosisUdd } from './farmasi-klinis.rules.js';

export const uddRouter = Router();
const LIHAT = ['udd.lihat', 'udd.siapkan', 'udd.terima', 'emar.lihat'];
const tgl = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : formatDate());
const idsSchema = z.object({ ids: z.array(zx.id()).min(1, 'Pilih minimal satu dosis').max(500) });
const tidakDiberikan = "('TIDAK_DIBERIKAN','DITOLAK_PASIEN','DIHENTIKAN')";

async function unitWajib(req, unitId) {
  if (!unitId) throw ValidationError({ unit_id: 'Pilih ruangan' });
  await assertRuangFarmasiKlinis(req.user, unitId);
}
const kabari = (unitId) => emitTo(`unit:${unitId}`, 'emar:update', { udd: true });

const SELECT = `
  SELECT e.id AS emar_id, e.kunjungan_id, e.resep_item_id, e.barang_id, e.nama_obat, e.dosis, e.rute, e.signa, e.waktu_jadwal, e.status AS emar_status,
         e.is_high_alert, b.lasa, b.nama_tallman, b.satuan, b.kode AS barang_kode, p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, p.alergi,
         CONCAT(km.nama, ' / ', tt.kode) AS bed_nama, ud.id AS udd_id, ud.status AS udd_status, ud.qty AS udd_qty, ud.disiapkan_at, ud.dikirim_at, ud.diterima_at,
         ri.signa AS resep_signa
    FROM emar e
    JOIN kunjungan k ON k.id = e.kunjungan_id
    JOIN pasien p ON p.id = k.pasien_id
    JOIN barang b ON b.id = e.barang_id
    LEFT JOIN resep_item ri ON ri.id = e.resep_item_id
    LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
    LEFT JOIN kamar km ON km.id = tt.kamar_id
    LEFT JOIN udd_dosis ud ON ud.emar_id = e.id`;

uddRouter.get('/', requirePermission(...LIHAT), async (req, res) => {
  const unitId = Number(req.query.unit_id) || null;
  await unitWajib(req, unitId);
  const tanggal = tgl(req.query.tanggal);
  const rows = await query(
    `${SELECT} WHERE k.unit_id = ? AND k.jenis = 'RI' AND e.is_prn = 0 AND e.waktu_jadwal >= ? AND e.waktu_jadwal < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY e.waktu_jadwal, bed_nama, e.id`,
    [unitId, tanggal, tanggal],
  );
  const ringkas = { total: rows.length, belum: 0, DISIAPKAN: 0, DIKIRIM: 0, DITERIMA: 0, DIKEMBALIKAN: 0, DIRETUR: 0 };
  for (const r of rows) {
    if (!r.udd_status) ringkas.belum++;
    else if (r.udd_status in ringkas) ringkas[r.udd_status]++;
  }
  return ok(res, maskPribadi(rows, req.user), { tanggal, ringkas });
});

uddRouter.post('/siapkan', requirePermission('udd.siapkan'), validate({ body: z.object({ unit_id: zx.id('Pilih ruangan'), tanggal: zx.date(), emar_ids: z.array(zx.id()).max(500).optional() }) }), async (req, res) => {
  const { unit_id: unitId, tanggal, emar_ids: emarIds } = req.body;
  await unitWajib(req, unitId);
  const dibuat = await transaction(async (conn) => {
    const rows = await query(
      `SELECT e.id, e.kunjungan_id, e.resep_item_id, e.barang_id, e.dosis, e.waktu_jadwal, ri.signa AS resep_signa
         FROM emar e JOIN kunjungan k ON k.id = e.kunjungan_id LEFT JOIN resep_item ri ON ri.id = e.resep_item_id
         LEFT JOIN udd_dosis ud ON ud.emar_id = e.id
        WHERE k.unit_id = ? AND k.jenis = 'RI' AND e.is_prn = 0 AND e.status = 'DIJADWALKAN' AND ud.id IS NULL
          AND e.waktu_jadwal >= ? AND e.waktu_jadwal < DATE_ADD(?, INTERVAL 1 DAY) ${emarIds?.length ? 'AND e.id IN (?)' : ''}
        FOR UPDATE`,
      [unitId, tanggal, tanggal, ...(emarIds?.length ? [emarIds] : [])],
      conn,
    );
    const waktu = formatDateTime();
    for (const e of rows) {
      const qty = parseSigna(e.resep_signa ?? '').jumlahPerDosis ?? dosisUdd(e.dosis) ?? 1;
      await query(
        `INSERT INTO udd_dosis (emar_id, kunjungan_id, resep_item_id, barang_id, unit_id, waktu_jadwal, qty, status, disiapkan_oleh, disiapkan_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'DISIAPKAN', ?, ?)`,
        [e.id, e.kunjungan_id, e.resep_item_id, e.barang_id, unitId, e.waktu_jadwal, qty, req.user.id, waktu],
        conn,
      );
    }
    return rows.length;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'udd_dosis', data: { unit_id: unitId, tanggal, jumlah: dibuat } });
  kabari(unitId);
  return ok(res, { dibuat });
});

/** Ubah status massal dengan prasyarat status asal; semua id harus memenuhi (atomik). */
async function ubahStatus(req, ids, { dari, ke, set, syaratEmar }) {
  return transaction(async (conn) => {
    const rows = await query(
      `SELECT ud.id, ud.status, ud.unit_id, e.status AS emar_status FROM udd_dosis ud JOIN emar e ON e.id = ud.emar_id WHERE ud.id IN (?) FOR UPDATE`,
      [ids],
      conn,
    );
    if (rows.length !== ids.length) throw ValidationError({ ids: 'Sebagian dosis tidak ditemukan' });
    for (const r of rows) {
      await assertRuangFarmasiKlinis(req.user, r.unit_id, conn);
      if (!dari.includes(r.status)) throw Conflict(`Dosis #${r.id} berstatus ${r.status}, tidak bisa diubah ke ${ke}`);
      if (syaratEmar && !syaratEmar(r.emar_status)) throw Conflict(`Dosis #${r.id}: status pemberian eMAR ${r.emar_status} — tidak bisa ${ke.toLowerCase()}`);
    }
    await query(`UPDATE udd_dosis SET status = ?, ${set} WHERE id IN (?)`, [ke, req.user.id, ids], conn);
    return rows;
  });
}

uddRouter.post('/kirim', requirePermission('udd.siapkan'), validate({ body: idsSchema }), async (req, res) => {
  const rows = await ubahStatus(req, req.body.ids, { dari: ['DISIAPKAN'], ke: 'DIKIRIM', set: 'dikirim_oleh = ?, dikirim_at = NOW()' });
  await audit(req, { aksi: 'UPDATE', entitas: 'udd_dosis', data: { status: 'DIKIRIM', ids: req.body.ids } });
  kabari(rows[0].unit_id);
  return ok(res, { diubah: rows.length });
});

uddRouter.post('/terima', requirePermission('udd.terima'), validate({ body: idsSchema }), async (req, res) => {
  const rows = await ubahStatus(req, req.body.ids, { dari: ['DIKIRIM'], ke: 'DITERIMA', set: 'diterima_oleh = ?, diterima_at = NOW()' });
  await audit(req, { aksi: 'UPDATE', entitas: 'udd_dosis', data: { status: 'DITERIMA', ids: req.body.ids } });
  kabari(rows[0].unit_id);
  return ok(res, { diubah: rows.length });
});

uddRouter.get('/retur', requirePermission(...LIHAT), async (req, res) => {
  const unitId = Number(req.query.unit_id) || null;
  await unitWajib(req, unitId);
  const rows = await query(
    `${SELECT} WHERE ud.unit_id = ? AND (ud.status = 'DIKEMBALIKAN' OR (ud.status IN ('DIKIRIM','DITERIMA') AND e.status IN ${tidakDiberikan}))
      ORDER BY ud.status = 'DIKEMBALIKAN' DESC, e.waktu_jadwal`,
    [unitId],
  );
  return ok(res, maskPribadi(rows, req.user));
});

uddRouter.post('/kembalikan', requirePermission('udd.terima', 'udd.siapkan'), validate({ body: idsSchema }), async (req, res) => {
  // diretur_oleh dipakai untuk pengembali pertama; farmasi tercatat lagi saat retur.
  const rows = await ubahStatus(req, req.body.ids, {
    dari: ['DIKIRIM', 'DITERIMA'],
    ke: 'DIKEMBALIKAN',
    set: 'diretur_oleh = ?, dikembalikan_at = NOW()',
    syaratEmar: (s) => ['TIDAK_DIBERIKAN', 'DITOLAK_PASIEN', 'DIHENTIKAN'].includes(s),
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'udd_dosis', data: { status: 'DIKEMBALIKAN', ids: req.body.ids } });
  kabari(rows[0].unit_id);
  return ok(res, { diubah: rows.length });
});

uddRouter.post('/retur', requirePermission('udd.siapkan'), validate({ body: idsSchema }), async (req, res) => {
  const ids = req.body.ids;
  // 1) Klaim baris (DIKEMBALIKAN → DIRETUR) agar dua petugas tidak meretur dosis yang sama.
  const rows = await ubahStatus(req, ids, { dari: ['DIKEMBALIKAN'], ke: 'DIRETUR', set: 'diretur_oleh = ?, diretur_at = NOW()', syaratEmar: (s) => s !== 'DIBERIKAN' });
  // 2) Retur resep per resep (stok kembali ke batch asal + tagihan disesuaikan — resep.service#retur).
  const detail = await query(
    `SELECT ud.id, ud.qty, ud.resep_item_id, ri.resep_id FROM udd_dosis ud LEFT JOIN resep_item ri ON ri.id = ud.resep_item_id WHERE ud.id IN (?)`,
    [ids],
  );
  const perResep = new Map();
  for (const d of detail) {
    if (!d.resep_id) continue; // jadwal manual tanpa resep → tidak ada stok/tagihan untuk dikoreksi
    const m = perResep.get(d.resep_id) ?? new Map();
    m.set(d.resep_item_id, (m.get(d.resep_item_id) ?? 0) + Number(d.qty));
    perResep.set(d.resep_id, m);
  }
  const selesai = [];
  try {
    for (const [resepId, items] of perResep) {
      await returResep(resepId, [...items].map(([id, qty]) => ({ id, qty: Math.round(qty * 100) / 100 })), req.user);
      selesai.push(resepId);
    }
  } catch (err) {
    // Kembalikan klaim untuk resep yang gagal (yang sudah sukses tetap DIRETUR).
    const gagal = detail.filter((d) => d.resep_id && !selesai.includes(d.resep_id)).map((d) => d.id);
    if (gagal.length) await query("UPDATE udd_dosis SET status = 'DIKEMBALIKAN', diretur_at = NULL WHERE id IN (?)", [gagal]);
    throw err;
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'udd_dosis', data: { status: 'DIRETUR', ids, resep: selesai } });
  kabari(rows[0].unit_id);
  return ok(res, { diretur: rows.length, resep: selesai.length });
});

uddRouter.get('/label', requirePermission(...LIHAT), async (req, res) => {
  const unitId = Number(req.query.unit_id) || null;
  await unitWajib(req, unitId);
  const tanggal = tgl(req.query.tanggal);
  const rows = await query(
    `${SELECT} WHERE ud.unit_id = ? AND ud.status IN ('DISIAPKAN','DIKIRIM') AND ud.waktu_jadwal >= ? AND ud.waktu_jadwal < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY bed_nama, e.waktu_jadwal`,
    [unitId, tanggal, tanggal],
  );
  const unit = await queryOne('SELECT nama FROM unit WHERE id = ?', [unitId]);
  return ok(res, { unit: unit?.nama ?? null, tanggal, items: rows });
});
