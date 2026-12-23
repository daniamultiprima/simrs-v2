/**
 * LOGIKA MURNI PEMBAYARAN ONLINE (tanpa database) — mudah diuji unit.
 *
 * putuskan() adalah "penjaga gerbang" sebelum uang dicatat:
 *  - IDEMPOTEN: transaksi yang sudah tercatat (pembayaran_id terisi) tidak pernah dicatat ulang,
 *    berapa kali pun webhook/polling datang.
 *  - NOMINAL WAJIB SAMA persis dengan nominal yang dibuat server (rupiah bulat, IDR).
 *  - Tagihan harus masih FINAL & sisanya cukup. Bila tidak (mis. sudah dibayar tunai saat pasien
 *    juga membayar QRIS), dana tetap diakui diterima tetapi ditandai PERLU_TINJAU untuk refund /
 *    penyesuaian manual — TIDAK membuat pembayaran melebihi tagihan.
 */
import crypto from 'node:crypto';

export const STATUS_AKHIR = ['DIBAYAR', 'KEDALUWARSA', 'DIBATALKAN', 'GAGAL', 'PERLU_TINJAU'];
/** Batas nominal QRIS per transaksi (ketentuan QRIS; juga batas Xendit/Stripe). */
export const QRIS_MAKS = 10_000_000;

const rp = (n) => Math.round(Number(n ?? 0));

/** ID order unik, aman untuk semua provider (huruf besar, angka, tanda minus; ≤ 50 karakter). Tanpa data pasien. */
export function buatOrderId(tagihanId, now = Date.now()) {
  const acak = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `SIMRS-${Number(tagihanId)}-${now.toString(36).toUpperCase()}-${acak}`.slice(0, 50);
}

/** Pola order id buatan SIMRS (untuk menolak cepat webhook yang bukan milik kita). */
export const POLA_ORDER = /^SIMRS-\d{1,15}-[0-9A-Z]{4,12}-[0-9A-F]{12}$/;

/** Masa berlaku (menit) dari konfigurasi, dibatasi 5–1440. */
export function masaBerlaku(cfg, bawaan = 15) {
  const n = Number(cfg?.konfigurasi?.masa_berlaku_menit);
  return Math.min(1440, Math.max(5, Number.isFinite(n) && n > 0 ? Math.round(n) : bawaan));
}

/**
 * Putuskan tindakan atas hasil cek status provider.
 * @param {{ status:string, jumlah:number|string, pembayaran_id?:number|null }} trx  baris pembayaran_online
 * @param {{ status:string, jumlah?:number|null, mataUang?:string|null }} hasil       hasil getStatus() provider
 * @param {{ status:string, sisa:number } | null} tagihan                          kondisi tagihan terkini (terkunci)
 * @returns {{ aksi:'CATAT'|'TINJAU'|'UBAH_STATUS'|'ABAIKAN', status?:string, alasan?:string }}
 */
export function putuskan(trx, hasil, tagihan) {
  const jumlah = rp(trx.jumlah);
  if (trx.pembayaran_id || trx.status === 'DIBAYAR') {
    if (hasil.status === 'REFUND') return { aksi: 'TINJAU', alasan: 'Provider melaporkan refund/chargeback atas pembayaran yang sudah tercatat — sesuaikan kuitansi secara manual' };
    return { aksi: 'ABAIKAN', alasan: 'Sudah tercatat (duplikat diabaikan)' };
  }
  if (hasil.status === 'DIBAYAR') {
    if (hasil.jumlah == null || rp(hasil.jumlah) !== jumlah) {
      return { aksi: 'TINJAU', alasan: `Nominal dari provider (${hasil.jumlah ?? '-'}) tidak sama dengan nominal transaksi (${jumlah})` };
    }
    if (hasil.mataUang && hasil.mataUang !== 'IDR') return { aksi: 'TINJAU', alasan: `Mata uang ${hasil.mataUang} bukan IDR` };
    if (trx.status === 'PERLU_TINJAU') return { aksi: 'ABAIKAN', alasan: 'Menunggu tinjauan manual' };
    if (!tagihan || tagihan.status !== 'FINAL') {
      return { aksi: 'TINJAU', alasan: `Dana diterima tetapi tagihan berstatus ${tagihan?.status ?? 'tidak ditemukan'} — perlu refund/penyesuaian manual` };
    }
    if (rp(tagihan.sisa) < jumlah) {
      return { aksi: 'TINJAU', alasan: `Dana diterima ${jumlah} melebihi sisa tagihan ${rp(tagihan.sisa)} (kemungkinan sudah dibayar dengan cara lain) — perlu refund selisih` };
    }
    return { aksi: 'CATAT' };
  }
  if (trx.status !== 'MENUNGGU') return { aksi: 'ABAIKAN', alasan: `Status lokal ${trx.status}` };
  if (['KEDALUWARSA', 'DIBATALKAN', 'GAGAL'].includes(hasil.status)) return { aksi: 'UBAH_STATUS', status: hasil.status };
  return { aksi: 'ABAIKAN', alasan: 'Masih menunggu pembayaran' };
}
