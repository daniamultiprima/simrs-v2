/**
 * PEMILIH OBAT DI FORMULIR RESEP — stok DEPO TUJUAN resep + obat pengganti.
 *
 * Dulu pemilih obat memakai /master/barang/options yang menampilkan stok_total = jumlah SEMUA gudang & depo,
 * TERMASUK batch kedaluwarsa → dokter melihat "stok 500" padahal depo rawat jalan kosong. Di sini:
 *  - stok_depo : stok LAYAK (qty > 0, belum kedaluwarsa) di depo yang akan menerima resep kunjungan ini
 *                (aturan yang sama dengan createResep: depo default per jenis kunjungan RJ/IGD/RI, Pengaturan → Sistem)
 *  - stok_lain : stok layak di depo/gudang LAIN → farmasi masih bisa memenuhinya lewat transfer antar depo
 *  - pengganti : obat lain dengan zat aktif (nama_generik) sama yang stoknya ada di depo tujuan — generik dulu.
 * Peringatan "jumlah resep melebihi stok" di klien bersifat informasi; penyerahan obat tetap dijaga
 * stok.service (FEFO, tidak boleh minus) — lihat resep.service#serahkan.
 */
import { query, queryOne } from '../../db/pool.js';
import { NotFound } from '../../core/errors.js';
import { likeParam } from '../../core/http.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';

/**
 * Kolom stok layak (belum kedaluwarsa): di depo tujuan & di luar depo itu. Depo default jenis kunjungan belum
 * diatur → stok_depo = total layak semua depo (pemilih obat tetap berfungsi; kirim resep akan meminta depo).
 * Kembalian: [sql, params] untuk disisipkan di SELECT.
 */
const LAYAK = 's.barang_id = b.id AND s.qty > 0 AND (s.expired_at IS NULL OR s.expired_at >= CURDATE())';
function kolomStok(depo) {
  if (!depo) return [`(SELECT COALESCE(SUM(s.qty), 0) FROM stok s WHERE ${LAYAK}) AS stok_depo, 0 AS stok_lain`, []];
  return [
    `(SELECT COALESCE(SUM(s.qty), 0) FROM stok s WHERE ${LAYAK} AND s.unit_id = ?) AS stok_depo,
     (SELECT COALESCE(SUM(s.qty), 0) FROM stok s WHERE ${LAYAK} AND s.unit_id <> ?) AS stok_lain`,
    [depo.id, depo.id],
  ];
}

/** Kolom barang untuk pemilih obat (tanpa harga beli/margin — sama dengan redaksi /master/barang untuk dokter). */
const KOLOM = `b.id AS value, CONCAT(b.nama, IF(b.kekuatan IS NULL, '', CONCAT(' ', b.kekuatan))) AS label,
  b.kode, b.nama, b.nama_generik, b.kategori_generik, b.jenis, b.bentuk, b.kekuatan, b.satuan, b.golongan,
  b.is_fornas, b.is_kronis, b.high_alert, b.lasa, b.nama_tallman, b.aware, b.harga_jual`;

const JENIS = ['OBAT', 'ALKES', 'BMHP'];

const angka = (r) => ({ ...r, ...('harga_jual' in r ? { harga_jual: r.harga_jual == null ? null : Number(r.harga_jual) } : {}), stok_depo: Number(r.stok_depo ?? 0), stok_lain: Number(r.stok_lain ?? 0) });

/** Depo farmasi yang akan menerima resep kunjungan ini (sama dengan createResep tanpa depo_id). */
export async function depoResep(kunjunganId) {
  const k = await queryOne('SELECT id, jenis FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) throw NotFound('Kunjungan');
  const sistem = await getSetting('sistem');
  const depoId = { RJ: sistem.depo_rj_id, IGD: sistem.depo_igd_id, RI: sistem.depo_ri_id }[k.jenis];
  if (!depoId) return null;
  return (await queryOne("SELECT id, nama FROM unit WHERE id = ? AND jenis = 'FARMASI' AND deleted_at IS NULL", [depoId])) ?? null;
}

const TANPA_DEPO = { id: null, nama: 'semua depo (depo default belum diatur)' };

/** Opsi pemilih obat: pencarian per kata seperti /master/barang/options, stok depo tujuan, yang ada stok di atas. */
export async function opsiObat({ kunjunganId, q, jenis }) {
  const depo = await depoResep(kunjunganId);
  const [stokSql, stokParams] = kolomStok(depo);
  const where = ['b.deleted_at IS NULL', 'b.aktif = 1'];
  const params = [];
  const jenisList = (Array.isArray(jenis) ? jenis : jenis ? String(jenis).split(',') : JENIS).filter((j) => JENIS.includes(j));
  where.push('b.jenis IN (?)');
  params.push(jenisList.length ? jenisList : JENIS);
  const kata = String(q ?? '').trim().slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 5);
  for (const k of kata) {
    where.push('(b.kode LIKE ? OR b.nama LIKE ? OR b.nama_generik LIKE ? OR b.gtin LIKE ? OR b.kekuatan LIKE ?)');
    params.push(...Array(5).fill(likeParam(k)));
  }
  const rows = await query(
    `SELECT ${KOLOM}, ${stokSql}
       FROM barang b WHERE ${where.join(' AND ')}
      ORDER BY (stok_depo > 0) DESC, label ASC LIMIT 50`,
    [...stokParams, ...params],
  );
  const d = depo ?? TANPA_DEPO;
  return rows.map((r) => ({ ...angka(r), depo_id: d.id, depo_nama: d.nama }));
}

/** Stok depo tujuan untuk obat yang sudah dipilih (resep favorit / resep sebelumnya / pemeriksaan ulang). */
export async function stokObat({ kunjunganId, ids }) {
  const depo = await depoResep(kunjunganId);
  const unik = [...new Set(ids)].slice(0, 100);
  if (!unik.length) return { depo: depo ?? TANPA_DEPO, items: [] };
  const [stokSql, stokParams] = kolomStok(depo);
  const rows = await query(`SELECT b.id AS barang_id, ${stokSql} FROM barang b WHERE b.id IN (?)`, [...stokParams, unik]);
  return { depo: depo ?? TANPA_DEPO, items: rows.map(angka) };
}

const URUT_KATEGORI = "FIELD(b.kategori_generik, 'GENERIK', 'GENERIK_BERMEREK', 'PATEN')";
const NORMAL = (kol) => `LOWER(REPLACE(REPLACE(TRIM(${kol}), ' ', ''), '-', ''))`;

/**
 * Obat pengganti: zat aktif (nama_generik) sama, aktif, stok layak ADA di depo tujuan. Urutan: kekuatan &
 * bentuk sama dulu, lalu generik → generik bermerek → paten, lalu stok terbanyak. Barang tanpa nama
 * generik tidak punya pengganti.
 */
export async function penggantiObat({ kunjunganId, barangId }) {
  const depo = await depoResep(kunjunganId);
  const asal = await queryOne('SELECT id, nama, nama_generik, kekuatan, bentuk, jenis FROM barang WHERE id = ? AND deleted_at IS NULL', [barangId]);
  if (!asal) throw NotFound('Obat');
  if (!asal.nama_generik?.trim()) return { depo: depo ?? TANPA_DEPO, asal, items: [] };
  const [stokSql, stokParams] = kolomStok(depo);
  const rows = await query(
    `SELECT ${KOLOM}, ${stokSql},
            (b.kekuatan <=> ?) AS kekuatan_sama, (b.bentuk <=> ?) AS bentuk_sama
       FROM barang b
      WHERE b.deleted_at IS NULL AND b.aktif = 1 AND b.id <> ? AND b.jenis = ?
        AND ${NORMAL('b.nama_generik')} = ${NORMAL('?')}
     HAVING stok_depo > 0
      ORDER BY kekuatan_sama DESC, bentuk_sama DESC, ${URUT_KATEGORI} = 0, ${URUT_KATEGORI}, stok_depo DESC, label ASC
      LIMIT 10`,
    [...stokParams, asal.kekuatan, asal.bentuk, asal.id, asal.jenis, asal.nama_generik],
  );
  return {
    depo: depo ?? TANPA_DEPO,
    asal: { id: asal.id, nama: asal.nama, nama_generik: asal.nama_generik, kekuatan: asal.kekuatan },
    items: rows.map((r) => ({ ...angka(r), kekuatan_sama: Boolean(Number(r.kekuatan_sama)), bentuk_sama: Boolean(Number(r.bentuk_sama)) })),
  };
}
