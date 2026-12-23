/**
 * permintaan barang unit & PEMAKAIAN BMHP DI UNIT.
 *
 * Alur: DRAFT → DIAJUKAN (oleh pembuat) → DISETUJUI / DITOLAK (atasan / kepala unit,
 * berjenjang) → DIDISTRIBUSI (petugas gudang: stok dipindah FEFO dari gudang ke
 * unit peminta) → DITERIMA (unit peminta konfirmasi; kekurangan terima
 * dikembalikan otomatis ke gudang).
 *
 * Stok ruangan disimpan di tabel `stok` dengan unit_id = unit peminta, sehingga
 * pemakaian BMHP di ruangan juga tercatat di kartu stok (jenis KELUAR, ref PEMAKAIAN).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { assertCanApprove } from '../../core/hierarki.js';
import { formatDate } from '../../utils/date.js';
import { keluarFEFO, masukBatch } from '../farmasi/stok.service.js';
import { r2, assertGudang, assertUnit, getBarang, bolehUnit } from './logistik.common.js';

/** Angka format Indonesia untuk pesan galat (1.395,5). */
const fmtId = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

export async function getPermintaanUnit(id, conn) {
  const a = await queryOne(
    `SELECT a.*, u.nama AS unit_nama, g.nama AS gudang_nama, c.nama AS pemohon_nama, d.nama AS pemutus_nama, ds.nama AS distributor_nama, t.nama AS penerima_nama
       FROM logistik_permintaan_unit a JOIN unit u ON u.id = a.unit_peminta_id JOIN unit g ON g.id = a.gudang_id
       JOIN pengguna c ON c.id = a.created_by LEFT JOIN pengguna d ON d.id = a.diputus_by
       LEFT JOIN pengguna ds ON ds.id = a.didistribusi_by LEFT JOIN pengguna t ON t.id = a.diterima_by
      WHERE a.id = ?`,
    [id],
    conn,
  );
  if (!a) throw NotFound('Permintaan barang');
  a.items = await query(
    `SELECT i.*, b.kode, b.nama, b.satuan, b.jenis,
            (SELECT COALESCE(SUM(s.qty),0) FROM stok s WHERE s.barang_id = i.barang_id AND s.unit_id = ? AND (s.expired_at IS NULL OR s.expired_at >= CURDATE())) AS stok_gudang
       FROM logistik_permintaan_unit_item i JOIN barang b ON b.id = i.barang_id WHERE i.permintaan_id = ? ORDER BY i.id`,
    [a.gudang_id, id],
    conn,
  );
  return a;
}

export async function buatPermintaanUnit(b, user) {
  return transaction(async (conn) => {
    const unit = await assertUnit(b.unit_peminta_id, conn);
    const gudang = await assertGudang(b.gudang_id, conn);
    if (unit.id === gudang.id) throw BadRequest('Unit peminta tidak boleh sama dengan gudang');
    if (!bolehUnit(user, unit.id)) throw Forbidden('Anda tidak memiliki akses ke unit peminta ini');
    const no = await nextDailyNo(conn, 'PBU');
    const r = await query(
      'INSERT INTO logistik_permintaan_unit (no_permintaan, unit_peminta_id, gudang_id, tanggal, keperluan, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [no, unit.id, gudang.id, formatDate(), b.keperluan ?? null, user.id],
      conn,
    );
    const seen = new Set();
    for (const it of b.items) {
      if (seen.has(it.barang_id)) throw BadRequest('Barang yang sama tidak boleh muncul dua kali');
      seen.add(it.barang_id);
      await getBarang(it.barang_id, conn);
      await query('INSERT INTO logistik_permintaan_unit_item (permintaan_id, barang_id, qty_minta, catatan) VALUES (?, ?, ?, ?)', [r.insertId, it.barang_id, r2(it.qty), it.catatan ?? null], conn);
    }
    if (b.ajukan) await query("UPDATE logistik_permintaan_unit SET status = 'DIAJUKAN', diajukan_at = NOW() WHERE id = ?", [r.insertId], conn);
    return { id: r.insertId, no_permintaan: no };
  });
}

async function lock(conn, id) {
  const a = await queryOne('SELECT * FROM logistik_permintaan_unit WHERE id = ? FOR UPDATE', [id], conn);
  if (!a) throw NotFound('Permintaan barang');
  return a;
}

export async function ajukanPermintaanUnit(id, user) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (a.created_by !== user.id) throw Forbidden('Hanya pembuat permintaan yang dapat mengajukannya');
    if (a.status !== 'DRAFT') throw Conflict(`Permintaan berstatus ${a.status}`);
    await query("UPDATE logistik_permintaan_unit SET status = 'DIAJUKAN', diajukan_at = NOW() WHERE id = ?", [id], conn);
  });
}

/** Setujui (boleh mengurangi jumlah per barang) atau tolak — oleh atasan/kepala unit. */
export async function putuskanPermintaanUnit(id, { setuju, catatan, items = [] }, user) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (a.status !== 'DIAJUKAN') throw Conflict(`Permintaan berstatus ${a.status}, tidak menunggu persetujuan`);
    await assertCanApprove(user, a.created_by, 'logistik.setujui');
    if (!setuju) {
      if (!catatan) throw BadRequest('Alasan penolakan wajib diisi');
      await query("UPDATE logistik_permintaan_unit SET status = 'DITOLAK', diputus_by = ?, diputus_at = NOW(), catatan_putusan = ? WHERE id = ?", [user.id, catatan, id], conn);
      return;
    }
    const override = new Map(items.map((i) => [i.id, r2(i.qty_setuju)]));
    const rows = await query('SELECT id, qty_minta FROM logistik_permintaan_unit_item WHERE permintaan_id = ?', [id], conn);
    for (const r of rows) {
      const q = override.has(r.id) ? override.get(r.id) : Number(r.qty_minta);
      if (q < 0 || q > Number(r.qty_minta)) throw BadRequest('Jumlah disetujui harus 0 s.d. jumlah diminta');
      await query('UPDATE logistik_permintaan_unit_item SET qty_setuju = ? WHERE id = ?', [q, r.id], conn);
    }
    await query("UPDATE logistik_permintaan_unit SET status = 'DISETUJUI', diputus_by = ?, diputus_at = NOW(), catatan_putusan = ? WHERE id = ?", [user.id, catatan ?? null, id], conn);
  });
}

/**
 * Distribusi oleh gudang: pindahkan stok FEFO dari gudang ke unit peminta,
 * batch yang sama (TRANSFER_KELUAR di gudang, TRANSFER_MASUK di unit).
 * Bila stok tidak cukup untuk SATU barang pun, seluruh distribusi dibatalkan.
 */
export async function distribusiPermintaanUnit(id, { items = [] }, user) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (a.status !== 'DISETUJUI') throw Conflict(`Permintaan berstatus ${a.status} — hanya yang disetujui bisa didistribusikan`);
    // Petugas yang dibatasi unit (pengguna.unit_ids) hanya boleh mengeluarkan stok dari gudangnya sendiri.
    if (!bolehUnit(user, a.gudang_id)) throw Forbidden('Anda tidak memiliki akses ke gudang ini');
    const unit = await assertUnit(a.unit_peminta_id, conn);
    const override = new Map(items.map((i) => [i.id, r2(i.qty_kirim)]));
    const rows = (await query('SELECT i.id, i.barang_id, i.qty_setuju, b.nama FROM logistik_permintaan_unit_item i JOIN barang b ON b.id = i.barang_id WHERE i.permintaan_id = ?', [id], conn))
      .sort((x, y) => x.barang_id - y.barang_id); // urutan kunci konsisten → cegah deadlock
    const kurang = [];
    for (const r of rows) {
      const kirim = override.has(r.id) ? override.get(r.id) : Number(r.qty_setuju ?? 0);
      if (kirim < 0 || kirim > Number(r.qty_setuju ?? 0)) throw BadRequest(`${r.nama}: jumlah kirim harus 0 s.d. jumlah disetujui`);
      await query('UPDATE logistik_permintaan_unit_item SET qty_kirim = ? WHERE id = ?', [kirim, r.id], conn);
      if (kirim === 0) continue;
      const out = await keluarFEFO(conn, { barangId: r.barang_id, unitId: a.gudang_id, qty: kirim, jenis: 'TRANSFER_KELUAR', refTipe: 'PERMINTAAN_UNIT', refId: id, keterangan: `${a.no_permintaan} → ${unit.nama}`, userId: user.id });
      if (out.kurang > 0) {
        kurang.push(`${r.nama} (butuh ${fmtId(kirim)}, tersedia ${fmtId(out.tersedia)})`);
        continue;
      }
      for (const al of out.alokasi) {
        await masukBatch(conn, { barangId: r.barang_id, unitId: unit.id, noBatch: al.noBatch, expiredAt: al.expiredAt, qty: al.qty, hargaBeli: al.hargaBeli, jenis: 'TRANSFER_MASUK', refTipe: 'PERMINTAAN_UNIT', refId: id, keterangan: `${a.no_permintaan} dari gudang`, userId: user.id });
      }
    }
    if (kurang.length) throw Conflict(`Stok gudang tidak cukup: ${kurang.join('; ')}`);
    await query("UPDATE logistik_permintaan_unit SET status = 'DIDISTRIBUSI', didistribusi_by = ?, didistribusi_at = NOW() WHERE id = ?", [user.id, id], conn);
  });
}

/**
 * Konfirmasi terima oleh unit peminta. Bila jumlah diterima < dikirim
 * (mis. ada yang tertinggal/rusak di jalan → dicatat), selisih dikembalikan ke gudang.
 */
export async function terimaPermintaanUnit(id, { items = [] }, user) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (a.status !== 'DIDISTRIBUSI') throw Conflict(`Permintaan berstatus ${a.status} — belum didistribusikan`);
    if (!bolehUnit(user, a.unit_peminta_id)) throw Forbidden('Anda tidak memiliki akses ke unit peminta ini');
    const override = new Map(items.map((i) => [i.id, r2(i.qty_terima)]));
    const rows = (await query('SELECT i.id, i.barang_id, i.qty_kirim, b.nama FROM logistik_permintaan_unit_item i JOIN barang b ON b.id = i.barang_id WHERE i.permintaan_id = ?', [id], conn)).sort((x, y) => x.barang_id - y.barang_id);
    for (const r of rows) {
      const kirim = Number(r.qty_kirim ?? 0);
      const terima = override.has(r.id) ? override.get(r.id) : kirim;
      if (terima < 0 || terima > kirim) throw BadRequest(`${r.nama}: jumlah diterima harus 0 s.d. jumlah dikirim`);
      await query('UPDATE logistik_permintaan_unit_item SET qty_terima = ? WHERE id = ?', [terima, r.id], conn);
      const selisih = r2(kirim - terima);
      if (selisih > 0) {
        const out = await keluarFEFO(conn, { barangId: r.barang_id, unitId: a.unit_peminta_id, qty: selisih, jenis: 'TRANSFER_KELUAR', refTipe: 'PERMINTAAN_UNIT', refId: id, keterangan: `${a.no_permintaan} selisih terima → kembali ke gudang`, userId: user.id });
        if (out.kurang > 0) throw Conflict(`${r.nama}: stok unit sudah terpakai, selisih tidak bisa dikembalikan`);
        for (const al of out.alokasi) {
          await masukBatch(conn, { barangId: r.barang_id, unitId: a.gudang_id, noBatch: al.noBatch, expiredAt: al.expiredAt, qty: al.qty, hargaBeli: al.hargaBeli, jenis: 'TRANSFER_MASUK', refTipe: 'PERMINTAAN_UNIT', refId: id, keterangan: `${a.no_permintaan} selisih terima`, userId: user.id });
        }
      }
    }
    await query("UPDATE logistik_permintaan_unit SET status = 'DITERIMA', diterima_by = ?, diterima_at = NOW() WHERE id = ?", [user.id, id], conn);
  });
}

export async function batalPermintaanUnit(id, user) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (!['DRAFT', 'DIAJUKAN', 'DISETUJUI'].includes(a.status)) throw Conflict(`Permintaan berstatus ${a.status}, tidak bisa dibatalkan`);
    if (a.created_by !== user.id && !user.izin.includes('*')) throw Forbidden('Hanya pembuat permintaan yang dapat membatalkannya');
    await query("UPDATE logistik_permintaan_unit SET status = 'BATAL' WHERE id = ?", [id], conn);
  });
}

/** Catat pemakaian BMHP/barang di unit (stok unit berkurang FEFO). */
export async function catatPemakaian({ unit_id, items, keterangan }, user) {
  return transaction(async (conn) => {
    const unit = await assertUnit(unit_id, conn);
    if (!bolehUnit(user, unit.id)) throw Forbidden('Anda tidak memiliki akses ke unit ini');
    const no = await nextDailyNo(conn, 'PMK');
    const kurang = [];
    for (const it of [...items].sort((x, y) => x.barang_id - y.barang_id)) {
      const barang = await getBarang(it.barang_id, conn);
      const out = await keluarFEFO(conn, { barangId: barang.id, unitId: unit.id, qty: it.qty, jenis: 'KELUAR', refTipe: 'PEMAKAIAN', keterangan: `${no}${keterangan ? ` · ${keterangan}` : ''}`, userId: user.id });
      if (out.kurang > 0) kurang.push(`${barang.nama} (butuh ${fmtId(it.qty)}, tersedia ${fmtId(out.tersedia)})`);
    }
    if (kurang.length) throw Conflict(`Stok unit tidak cukup: ${kurang.join('; ')}`);
    return { no_pemakaian: no };
  });
}
