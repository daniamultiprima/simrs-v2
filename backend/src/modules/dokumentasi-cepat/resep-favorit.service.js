/**
 * RESEP FAVORIT PRIBADI & RESEP ULANG (N2-28).
 *
 * PENTING: modul ini HANYA menyediakan isian untuk formulir resep. Resep dikirim tetap lewat
 * POST /farmasi/resep (farmasi/resep.service.js#createResep) sehingga CDSS (alergi, interaksi,
 * duplikasi, dosis), formularium RS, LASA, PPRA, dan obat kronis JKN tetap diperiksa. Status obat
 * (aktif/terhapus) & stok total disertakan agar dokter melihat obat yang tidak bisa dipakai lagi;
 * obat nonaktif tidak boleh disimpan ke favorit baru.
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';

export const BATAS_FAVORIT = 100;

/** Kolom barang untuk mengisi pemilih obat di formulir resep (sama dengan /master/barang/options). */
const KOLOM_BARANG = `b.nama AS barang_nama, b.nama_generik, b.kategori_generik, b.kekuatan, b.satuan, b.high_alert, b.lasa, b.nama_tallman, b.aware, b.is_fornas, b.jenis AS barang_jenis,
  b.harga_jual, (b.aktif = 1 AND b.deleted_at IS NULL) AS barang_aktif,
  (SELECT COALESCE(SUM(s.qty), 0) FROM stok s WHERE s.barang_id = b.id) AS stok_total`;

const angka = (r) => ({
  ...r,
  qty: Number(r.qty),
  harga_jual: r.harga_jual == null ? null : Number(r.harga_jual),
  stok_total: Number(r.stok_total ?? 0),
  barang_aktif: Boolean(Number(r.barang_aktif)),
});

/** Validasi lintas-baris item favorit (racikan konsisten, obat aktif & jenis OBAT/BMHP/ALKES). */
export async function validasiItems(items, conn) {
  const e = {};
  const ids = [...new Set(items.map((i) => Number(i.barang_id)))];
  const barang = await query('SELECT id, nama, jenis, aktif, deleted_at FROM barang WHERE id IN (?)', [ids], conn);
  const byId = new Map(barang.map((b) => [Number(b.id), b]));
  items.forEach((it, i) => {
    const b = byId.get(Number(it.barang_id));
    if (!b) e[`items.${i}.barang_id`] = 'Obat tidak ditemukan';
    else if (!b.aktif || b.deleted_at) e[`items.${i}.barang_id`] = `${b.nama} sudah nonaktif — tidak bisa disimpan ke favorit`;
    else if (!['OBAT', 'BMHP', 'ALKES'].includes(b.jenis)) e[`items.${i}.barang_id`] = `${b.nama} bukan obat/BMHP/alkes`;
    if (it.racikan_grup && !it.racikan_jumlah) e[`items.${i}.racikan_jumlah`] = 'Jumlah bungkus racikan wajib diisi';
  });
  // Satu grup racikan = satu nama, satu jumlah bungkus, satu aturan pakai.
  const grup = new Map();
  for (const it of items.filter((x) => x.racikan_grup)) {
    const g = grup.get(it.racikan_grup);
    if (!g) grup.set(it.racikan_grup, it);
    else if (g.racikan_jumlah !== it.racikan_jumlah || g.signa !== it.signa || (g.racikan_nama ?? null) !== (it.racikan_nama ?? null)) {
      e.items = `Komponen racikan ${it.racikan_grup} harus memiliki nama, jumlah bungkus, dan aturan pakai yang sama`;
    }
  }
  if (Object.keys(e).length) throw ValidationError(e);
}

export async function daftar(userId) {
  const fav = await query(
    `SELECT f.*, (SELECT COUNT(*) FROM resep_favorit_item i WHERE i.favorit_id = f.id) AS jumlah_item
       FROM resep_favorit f WHERE f.pemilik_id = ? AND f.deleted_at IS NULL ORDER BY f.dipakai DESC, f.nama LIMIT ${BATAS_FAVORIT}`,
    [userId],
  );
  if (!fav.length) return [];
  const items = await query(
    `SELECT i.*, ${KOLOM_BARANG} FROM resep_favorit_item i JOIN barang b ON b.id = i.barang_id
      WHERE i.favorit_id IN (?) ORDER BY i.favorit_id, i.urutan, i.id`,
    [fav.map((f) => f.id)],
  );
  return fav.map((f) => {
    const isi = items.filter((i) => i.favorit_id === f.id).map(angka);
    return { ...f, jumlah_item: Number(f.jumlah_item), items: isi, item_nonaktif: isi.filter((i) => !i.barang_aktif).length };
  });
}

/** Favorit milik pengguna (404 bila bukan miliknya — tidak membocorkan keberadaan favorit orang lain). */
export async function getMilik(id, userId, conn) {
  const f = await queryOne('SELECT * FROM resep_favorit WHERE id = ? AND pemilik_id = ? AND deleted_at IS NULL', [id, userId], conn);
  if (!f) throw NotFound('Resep favorit');
  const items = await query(`SELECT i.*, ${KOLOM_BARANG} FROM resep_favorit_item i JOIN barang b ON b.id = i.barang_id WHERE i.favorit_id = ? ORDER BY i.urutan, i.id`, [id], conn);
  const isi = items.map(angka);
  return { ...f, items: isi, item_nonaktif: isi.filter((i) => !i.barang_aktif).length };
}

export async function assertNamaUnik(userId, nama, kecualiId = 0, conn) {
  const ada = await queryOne('SELECT id FROM resep_favorit WHERE pemilik_id = ? AND nama = ? AND deleted_at IS NULL AND id <> ?', [userId, nama, kecualiId], conn);
  if (ada) throw Conflict(`Resep favorit bernama "${nama}" sudah ada`);
}

export async function assertBatas(userId, conn) {
  const r = await queryOne('SELECT COUNT(*) AS n FROM resep_favorit WHERE pemilik_id = ? AND deleted_at IS NULL', [userId], conn);
  if (Number(r.n) >= BATAS_FAVORIT) throw Conflict(`Resep favorit sudah mencapai batas ${BATAS_FAVORIT}. Hapus favorit yang tidak dipakai.`);
}

export async function simpanItems(conn, favoritId, items) {
  await query('DELETE FROM resep_favorit_item WHERE favorit_id = ?', [favoritId], conn);
  for (const [i, it] of items.entries()) {
    await query(
      `INSERT INTO resep_favorit_item (favorit_id, urutan, barang_id, racikan_grup, racikan_nama, racikan_jumlah, qty, signa, rute, catatan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [favoritId, i, it.barang_id, it.racikan_grup ?? null, it.racikan_grup ? it.racikan_nama ?? null : null, it.racikan_grup ? it.racikan_jumlah ?? null : null, it.qty, it.signa, it.rute ?? null, it.catatan ?? null],
      conn,
    );
  }
}

export async function catatPakai(id) {
  await query('UPDATE resep_favorit SET dipakai = dipakai + 1, terakhir_dipakai_at = ? WHERE id = ?', [formatDateTime(), id]);
}

/**
 * Resep pasien dari kunjungan SEBELUMNYA (dan resep lain kunjungan ini) untuk "resep ulang".
 * Pengguna yang dibatasi unit hanya melihat resep dari kunjungan di unit kerjanya + kunjungan ini.
 */
export async function resepSebelumnya(user, k, { limit = 10 } = {}) {
  const params = [k.pasien_id];
  let filterUnit = '';
  if (isUnitRestricted(user)) {
    filterUnit = 'AND (kk.id = ? OR kk.unit_id IN (?))';
    params.push(k.id, user.unitIds.map(Number));
  }
  const resep = await query(
    `SELECT r.id, r.no_resep, r.kunjungan_id, r.waktu_resep, r.status, r.jenis, r.catatan, kk.no_registrasi, kk.jenis AS kunjungan_jenis,
            u.nama AS unit_nama, NULLIF(TRIM(CONCAT_WS(' ', NULLIF(n.gelar_depan,''), n.nama)), '') AS dokter_nama, (kk.id = ?) AS kunjungan_ini
       FROM resep r JOIN kunjungan kk ON kk.id = r.kunjungan_id JOIN unit u ON u.id = kk.unit_id LEFT JOIN nakes n ON n.id = r.dokter_id
      WHERE kk.pasien_id = ? AND r.status <> 'BATAL' AND kk.status <> 'BATAL' ${filterUnit}
      ORDER BY r.waktu_resep DESC, r.id DESC LIMIT ?`,
    [k.id, ...params, limit],
  );
  if (!resep.length) return [];
  const items = await query(
    `SELECT i.id, i.resep_id, i.barang_id, i.racikan_grup, i.racikan_nama, i.racikan_jumlah, i.qty, i.signa, i.rute, i.catatan, i.indikasi, i.kronis, ${KOLOM_BARANG}
       FROM resep_item i JOIN barang b ON b.id = i.barang_id WHERE i.resep_id IN (?) ORDER BY i.resep_id, i.id`,
    [resep.map((r) => r.id)],
  );
  return resep.map((r) => {
    const isi = items.filter((i) => i.resep_id === r.id).map((i) => ({ ...angka(i), kronis: Boolean(i.kronis) }));
    return { ...r, kunjungan_ini: Boolean(Number(r.kunjungan_ini)), items: isi, item_nonaktif: isi.filter((i) => !i.barang_aktif).length };
  });
}
