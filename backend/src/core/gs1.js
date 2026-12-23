/**
 * GS1 / UDI — sisi server (sumber kebenaran).
 *
 * Pengurai murni ada di ./standar/gs1.js (hasil sinkron dari frontend/src/lib/standar/gs1.ts,
 * sehingga pratinjau di browser dan keputusan server PERSIS sama). Berkas ini menambahkan:
 *  - zGtin()            : skema Zod isian GTIN master (menerima GTIN polos atau hasil pindai GS1)
 *  - cariBarangGtin()   : barang master berdasarkan GTIN-14
 *  - uraiDanCocokkan()  : urai hasil pindai + cocokkan barang (GTIN, atau kode internal bila bukan GS1)
 *
 * Penjelasan format & pemisah yang didukung: lihat kepala ./standar/gs1.js.
 */
import { z } from 'zod';
import { query, queryOne } from '../db/pool.js';
import { uraiGs1 } from './standar/gs1.js';

export * from './standar/gs1.js';

/** Kolom barang yang aman dikirim ke semua pengguna pemindai (tanpa harga beli). */
export const KOLOM_BARANG_GS1 = 'b.id, b.kode, b.nama, b.nama_generik, b.kekuatan, b.jenis, b.satuan, b.gtin, b.kfa_kode, b.high_alert, b.aktif';

/**
 * Isian GTIN master barang: '' / null → null; GTIN-8/12/13/14 atau string GS1 lengkap hasil pindai
 * (mis. DataMatrix kemasan) → GTIN-14. Tidak dikirim → tidak disentuh (aman untuk PATCH).
 */
export const zGtin = () =>
  z.preprocess(
    (v) => (v === '' || (typeof v === 'string' && v.trim() === '') ? null : v),
    z
      .string({ error: 'GTIN tidak valid' })
      .max(512, 'Terlalu panjang')
      .transform((v, ctx) => {
        const h = uraiGs1(v);
        if (h.gtin) return h.gtin;
        ctx.addIssue({ code: 'custom', message: h.galat.find((g) => g.kode !== 'BUKAN_GS1')?.pesan ?? 'Bukan GTIN — isi 8/12/13/14 digit barcode kemasan' });
        return z.NEVER;
      })
      .nullable()
      .optional(),
  );

/** Barang (belum dihapus) dengan GTIN-14 tersebut, atau null. */
export async function cariBarangGtin(gtin, conn) {
  if (!gtin) return null;
  return queryOne(`SELECT ${KOLOM_BARANG_GS1} FROM barang b WHERE b.gtin = ? AND b.deleted_at IS NULL`, [gtin], conn);
}

/**
 * Urai hasil pindai lalu cocokkan barang master.
 *  - GS1/GTIN dengan GTIN terbaca → cari barang.gtin.
 *  - Bukan GS1 → perlakuan lama: kode barang (tanpa beda huruf besar/kecil).
 * @returns {Promise<{ hasil: import('./standar/gs1.js').HasilGs1, barang: object|null, cocok_lewat: 'GTIN'|'KODE'|null }>}
 */
export async function uraiDanCocokkan(kode, conn) {
  const hasil = uraiGs1(kode);
  if (hasil.gtin) {
    const barang = await cariBarangGtin(hasil.gtin, conn);
    return { hasil, barang, cocok_lewat: barang ? 'GTIN' : null };
  }
  if (!hasil.gs1 && hasil.kode) {
    const rows = await query(`SELECT ${KOLOM_BARANG_GS1} FROM barang b WHERE b.kode = ? AND b.deleted_at IS NULL LIMIT 1`, [hasil.kode.slice(0, 30)], conn);
    return { hasil, barang: rows[0] ?? null, cocok_lewat: rows[0] ? 'KODE' : null };
  }
  return { hasil, barang: null, cocok_lewat: null };
}
