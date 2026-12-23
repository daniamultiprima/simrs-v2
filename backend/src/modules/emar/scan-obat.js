/**
 * "BENAR OBAT" DENGAN BARCODE (eMAR / BCMA) — N2-38.
 *
 * Hasil pindai kemasan obat dicocokkan dengan obat terjadwal:
 *  1. Kode internal lama (kode barang atau ID barang) → diterima seperti sebelumnya.
 *  2. Barcode GS1 (DataMatrix/GS1-128/QR GS1/Digital Link) atau GTIN polos (EAN-13 dst.)
 *     → GTIN harus sama dengan barang.gtin obat terjadwal; data lain harus terbaca benar;
 *     obat yang KEDALUWARSA pada tanggal pemberian DITOLAK.
 *     Batch/kedaluwarsa/seri hasil pindai dikembalikan untuk disimpan di emar (penelusuran recall).
 * Fungsi murni (tanpa DB) — diuji di tests/gs1-udi.test.js.
 */
import { uraiGs1, pesanGalatGs1, sudahKedaluwarsa } from '../../core/gs1.js';

/**
 * @param {string} scan       hasil pindai / ketik
 * @param {{ id:number, kode:string, gtin?:string|null }} barang obat terjadwal
 * @param {{ tanggal:string, namaObat:string, tahunSekarang?:number }} o tanggal pemberian (YYYY-MM-DD)
 * @returns {{ ok:true, gs1: null | { gtin:string, batch:string|null, kedaluwarsa:string|null, serial:string|null } } | { ok:false, pesan:string, kedaluwarsa?:boolean }}
 */
export function cocokScanObat(scan, barang, { tanggal, namaObat, tahunSekarang } = {}) {
  const s = String(scan ?? '').trim();
  if (s.toUpperCase() === String(barang.kode ?? '').toUpperCase() || s === String(barang.id)) return { ok: true, gs1: null };
  const h = uraiGs1(s, tahunSekarang ? { tahunSekarang } : {});
  if (!h.gs1) {
    if (h.galat[0]?.kode === 'HIBC') return { ok: false, pesan: h.galat[0].pesan };
    return { ok: false, pesan: `Obat yang dipindai tidak sesuai jadwal (${namaObat})` };
  }
  if (!h.gtin) return { ok: false, pesan: `Barcode obat tidak terbaca benar: ${pesanGalatGs1(h) ?? 'GTIN (01) tidak ada'}` };
  if (!barang.gtin) {
    return { ok: false, pesan: `GTIN ${h.gtin} belum terdaftar pada master ${namaObat} — minta farmasi melengkapi GTIN di master obat, atau pindai/ketik kode obat internal` };
  }
  if (h.gtin !== barang.gtin) return { ok: false, pesan: `Obat yang dipindai (GTIN ${h.gtin}) TIDAK sesuai jadwal (${namaObat}). Hentikan & periksa ulang.` };
  if (h.galat.length) return { ok: false, pesan: `Barcode obat tidak terbaca benar: ${pesanGalatGs1(h)}` };
  if (sudahKedaluwarsa(h.kedaluwarsa, tanggal)) {
    return { ok: false, kedaluwarsa: true, pesan: `OBAT KEDALUWARSA (${h.kedaluwarsa}${h.batch ? `, batch ${h.batch}` : ''}) — JANGAN diberikan. Ganti kemasan lain & laporkan ke farmasi.` };
  }
  return { ok: true, gs1: { gtin: h.gtin, batch: h.batch, kedaluwarsa: h.kedaluwarsa, serial: h.serial } };
}
