/**
 * Helper bersama modul logistik: hitungan uang, validasi gudang/unit, status.
 *
 * Aturan uang (agar tidak ada selisih sen):
 *  - harga satuan net  = bulat 2 desimal dari harga × (1 − diskon%)
 *  - subtotal baris    = bulat 2 desimal dari qty × harga net
 *  - PPN               = dibulatkan ke RUPIAH penuh dari DPP × tarif%
 *  - total             = DPP + PPN
 */
import { queryOne } from '../../db/pool.js';
import { BadRequest, NotFound } from '../../core/errors.js';

export const r2 = (n) => Math.round(Number(n) * 100) / 100;

/** Harga satuan setelah diskon baris. */
export const hargaNet = (harga, diskonPersen = 0) => r2(Number(harga) * (1 - Number(diskonPersen) / 100));

/** Hitung DPP, PPN, total dari daftar { qty, hargaNet }. */
export function hitungTotal(lines, ppnPersen) {
  const subtotal = r2(lines.reduce((s, l) => s + r2(Number(l.qty) * Number(l.hargaNet)), 0));
  const ppn = Math.round((subtotal * Number(ppnPersen)) / 100);
  return { subtotal, ppn, total: r2(subtotal + ppn) };
}

/**
 * Nilai persediaan per JENIS barang (DPP + bagian PPN) untuk jurnal akuntansi, total = DPP + PPN persis.
 * PPN dibagi proporsional DPP; sisa pembulatan masuk ke kelompok terakhir.
 * @param {{ jenis:string, qty:number, hargaNet:number }[]} lines
 * @returns {{ jenis:string, nilai:number }[]}
 */
export function rincianPersediaan(lines, ppn) {
  const per = new Map();
  for (const l of lines) per.set(l.jenis, r2((per.get(l.jenis) ?? 0) + r2(Number(l.qty) * Number(l.hargaNet))));
  const dpp = r2([...per.values()].reduce((a, v) => a + v, 0));
  const out = [];
  let sisaPpn = Number(ppn);
  const entri = [...per.entries()];
  entri.forEach(([jenis, nilai], i) => {
    const bagian = i === entri.length - 1 ? sisaPpn : dpp > 0 ? Math.round((Number(ppn) * nilai) / dpp) : 0;
    sisaPpn = r2(sisaPpn - bagian);
    out.push({ jenis, nilai: r2(nilai + bagian) });
  });
  return out;
}

/** Tarif PPN yang diizinkan (UU HPP: 11% umum; 12% untuk barang tertentu sejak 2025; 0% untuk barang bebas PPN). */
export const PPN_DIIZINKAN = [0, 11, 12];

/** Gudang = unit jenis GUDANG (gudang umum) atau FARMASI (gudang/depo farmasi). */
export async function assertGudang(id, conn) {
  const g = await queryOne("SELECT id, kode, nama, jenis FROM unit WHERE id = ? AND jenis IN ('GUDANG','FARMASI') AND deleted_at IS NULL AND aktif = 1", [id], conn);
  if (!g) throw BadRequest('Gudang/depo tidak ditemukan atau bukan unit gudang');
  return g;
}

/** Unit apa pun yang aktif (unit pemohon / ruangan peminta). */
export async function assertUnit(id, conn) {
  const u = await queryOne('SELECT id, kode, nama, jenis FROM unit WHERE id = ? AND deleted_at IS NULL AND aktif = 1', [id], conn);
  if (!u) throw BadRequest('Unit tidak ditemukan');
  return u;
}

export async function assertPemasok(id, conn) {
  const p = await queryOne('SELECT id, kode, nama, termin_hari, aktif, izin_berlaku FROM pemasok WHERE id = ? AND deleted_at IS NULL', [id], conn);
  if (!p) throw NotFound('Pemasok');
  if (!p.aktif) throw BadRequest(`Pemasok ${p.nama} tidak aktif`);
  return p;
}

/** Barang aktif + jenisnya (untuk aturan batch/kedaluwarsa). */
export async function getBarang(id, conn) {
  const b = await queryOne('SELECT id, kode, nama, jenis, satuan, harga_beli, margin_persen FROM barang WHERE id = ? AND deleted_at IS NULL', [id], conn);
  if (!b) throw BadRequest(`Barang #${id} tidak ditemukan`);
  return b;
}

/** Barang medis wajib mencatat batch; obat wajib tanggal kedaluwarsa. */
export const BUTUH_BATCH = new Set(['OBAT', 'ALKES', 'BMHP']);
export const BUTUH_ED = new Set(['OBAT', 'BMHP']);

/** Tambah N hari ke tanggal 'YYYY-MM-DD'. */
export function tambahHari(tgl, hari) {
  const d = new Date(`${tgl}T00:00:00`);
  d.setDate(d.getDate() + Number(hari));
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Pengguna boleh bertindak untuk unit ini? (unit_ids NULL = semua unit) */
export const bolehUnit = (user, unitId) => user.izin.includes('*') || !Array.isArray(user.unitIds) || user.unitIds.includes(Number(unitId));
