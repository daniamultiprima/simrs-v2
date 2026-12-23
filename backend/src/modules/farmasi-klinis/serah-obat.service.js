/**
 * ATURAN "SERAH OBAT SETELAH LUNAS" PER PENJAMIN (P2-20, ANALISIS-GAP-2026 A9).
 *
 * penjamin.serah_obat_syarat:
 *   BEBAS               obat diserahkan langsung, ditagih saat diserahkan (perilaku lama)
 *   LUNAS               obat DITAGIHKAN saat DISIAPKAN → pasien membayar di kasir → baru boleh diserahkan
 *   LUNAS_ATAU_DEPOSIT  sama, tetapi sisa tagihan yang tertutup saldo deposit pasien juga boleh
 *
 * Berlaku untuk resep RAWAT_JALAN, IGD, PULANG (obat pulang) dan BEBAS (penjualan bebas/resep luar).
 * Resep RAWAT_INAP tidak terkena (obat masuk tagihan berjalan & deposit rawat inap).
 * Stok tetap dipotong saat DISERAHKAN (FEFO); retur setelah serah tetap mengoreksi tagihan.
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict } from '../../core/errors.js';
import { addItem, removeItemByRef } from '../billing/billing.core.js';
import { hitung } from '../billing/billing.service.js';
import { saldoDeposit } from '../billing/deposit.service.js';
import { qtyDitagih } from '../kontrak/kontrak.calc.js';

export const JENIS_BERLAKU = ['RAWAT_JALAN', 'IGD', 'PULANG', 'BEBAS'];
export const SYARAT = ['BEBAS', 'LUNAS', 'LUNAS_ATAU_DEPOSIT'];

/** Penjamin & syarat untuk resep (kunjungan → penjamin kunjungan; bebas → penjamin tagihan resep). */
async function syaratResep(r, conn) {
  if (!JENIS_BERLAKU.includes(r.jenis)) return null;
  const row = r.kunjungan_id
    ? await queryOne('SELECT pj.id, pj.nama, pj.serah_obat_syarat AS syarat FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.id = ?', [r.kunjungan_id], conn)
    : await queryOne('SELECT pj.id, pj.nama, pj.serah_obat_syarat AS syarat FROM tagihan t JOIN penjamin pj ON pj.id = t.penjamin_id WHERE t.resep_id = ?', [r.id], conn);
  if (!row || row.syarat === 'BEBAS') return null;
  return row;
}

/** Apakah resep ini harus ditagihkan saat DISIAPKAN. */
export async function perluTagihDimuka(conn, r) {
  return Boolean(await syaratResep(r, conn));
}

/** Tagihkan item obat (qty diberikan) saat resep DISIAPKAN. `tagihResepBebas` dari resep.service. */
export async function tagihDimuka(conn, r, { tagihResepBebas }) {
  const items = await query(
    'SELECT ri.*, b.nama, b.kekuatan FROM resep_item ri JOIN barang b ON b.id = ri.barang_id WHERE ri.resep_id = ? ORDER BY ri.id',
    [r.id],
    conn,
  );
  for (const it of items) {
    const qty = Number(it.qty_diberikan ?? it.qty);
    if (qty <= 0) continue;
    const nama = `${it.nama}${it.kekuatan ? ` ${it.kekuatan}` : ''}`;
    if (r.kunjungan_id) {
      const qtyTagih = qtyDitagih(it, qty);
      if (qtyTagih > 0) await addItem(conn, { kunjunganId: r.kunjungan_id, sumber: 'OBAT', refTipe: 'resep_item', refId: it.id, deskripsi: `${nama} (${r.no_resep})${it.kronis ? ' [kronis: 7 hari]' : ''}`, unitId: r.depo_id, qty: qtyTagih, harga: it.harga });
    } else {
      await tagihResepBebas(conn, r, it, nama, qty);
    }
  }
  await query('UPDATE resep SET tagih_dimuka = 1 WHERE id = ?', [r.id], conn);
}

/** Batalkan tagihan obat yang sudah ditagihkan di muka (resep dibatalkan sebelum diserahkan). */
export async function batalTagihDimuka(conn, r) {
  const t = await queryOne(`SELECT id, status, dibayar FROM tagihan WHERE ${r.kunjungan_id ? 'kunjungan_id' : 'resep_id'} = ? FOR UPDATE`, [r.kunjungan_id ?? r.id], conn);
  if (t && Number(t.dibayar) > 0 && t.status !== 'TERBUKA') {
    throw Conflict('Obat resep ini sudah dibayar — minta kasir membuka kembali tagihan / memproses pengembalian dana sebelum membatalkan resep');
  }
  const items = await query('SELECT id FROM resep_item WHERE resep_id = ?', [r.id], conn);
  for (const it of items) await removeItemByRef(conn, 'resep_item', it.id);
}

/**
 * Syarat penyerahan resep. null = tidak ada syarat (boleh langsung).
 * @returns {Promise<null|{ syarat:string, penjamin:string, boleh:boolean, sisa:number, saldo_deposit?:number, pesan:string, sudah_ditagih:boolean }>}
 */
export async function cekSyaratSerah(r, conn) {
  const s = await syaratResep(r, conn);
  if (!s) return null;
  const base = { syarat: s.syarat, penjamin: s.nama, sudah_ditagih: Boolean(r.tagih_dimuka) };
  // Resep disiapkan sebelum aturan diaktifkan → obat belum ditagih → ikut alur lama (ditagih saat serah).
  if (!r.tagih_dimuka) {
    return { ...base, boleh: true, sisa: 0, pesan: ['DIKIRIM', 'DITELAAH'].includes(r.status) ? 'Obat akan ditagihkan saat disiapkan; serahkan setelah pasien membayar di kasir' : 'Obat ditagih saat diserahkan' };
  }
  const t = await queryOne(`SELECT * FROM tagihan WHERE ${r.kunjungan_id ? 'kunjungan_id' : 'resep_id'} = ?`, [r.kunjungan_id ?? r.id], conn);
  if (!t) return { ...base, boleh: false, sisa: 0, pesan: 'Tagihan obat tidak ditemukan' };
  const h = hitung(t);
  if (t.status === 'LUNAS' || (t.status === 'FINAL' && h.sisa <= 0)) return { ...base, boleh: true, sisa: 0, pesan: 'Tagihan lunas — obat boleh diserahkan' };
  if (s.syarat === 'LUNAS_ATAU_DEPOSIT' && r.pasien_id) {
    const dep = await saldoDeposit(r.pasien_id, conn);
    const sisa = t.status === 'TERBUKA' ? h.neto - h.dibayar : h.sisa;
    if (dep.saldo >= sisa) return { ...base, boleh: true, sisa, saldo_deposit: dep.saldo, pesan: 'Sisa tagihan tertutup deposit pasien' };
    return { ...base, boleh: false, sisa, saldo_deposit: dep.saldo, pesan: `Obat belum boleh diserahkan: sisa tagihan Rp ${sisa.toLocaleString('id-ID')} melebihi saldo deposit Rp ${dep.saldo.toLocaleString('id-ID')}. Arahkan pasien ke kasir.` };
  }
  const sisa = t.status === 'TERBUKA' ? h.neto - h.dibayar : h.sisa;
  return { ...base, boleh: false, sisa, pesan: `Obat diserahkan setelah tagihan lunas (aturan penjamin ${s.nama}). Sisa tagihan Rp ${sisa.toLocaleString('id-ID')} — arahkan pasien ke kasir.` };
}
