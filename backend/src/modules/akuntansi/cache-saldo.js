/**
 * CACHE AGREGAT JURNAL (neraca saldo, laba rugi, posisi keuangan, buku besar, ringkasan).
 *
 * Laporan keuangan menjumlahkan SELURUH riwayat jurnal_detail (±1,7 jt baris pada 3 tahun data
 * RS tipe B) → 2–8 dtk per laporan, padahal hasilnya hanya berubah bila ada jurnal baru/berubah.
 * Hasil agregat di-cache dengan SIDIK JARI data jurnal yang dibaca dari DB setiap permintaan:
 *   MAX(jurnal.id) · MAX(jurnal.updated_at) · MAX(jurnal_detail.id) · MAX(akun.updated_at)
 * (semua lewat indeks → < 1 ms). Setiap jalur tulis jurnal (buat, ubah DRAFT + ganti baris,
 * ajukan/setujui/tolak/batal, pembalik, tutup buku) mengubah salah satu nilai itu, sehingga
 * cache otomatis tidak terpakai lagi — juga lintas proses/server.
 *
 * Pengaman balapan: transaksi yang masih berjalan saat sidik jari dibaca bisa commit SETELAHNYA
 * dengan id/waktu yang lebih kecil. Karena itu hasil TIDAK disimpan bila perubahan jurnal
 * terakhir < 5 dtk yang lalu (sistem sedang menulis), dan setiap entri kedaluwarsa 2 menit.
 */
import { queryOne } from '../../db/pool.js';

const TTL_MS = 120_000;
const TENANG_DETIK = 5;
const MAKS_ENTRI = 200;
const cache = new Map(); // kunci → { sidik, exp, nilai }

async function sidikJari() {
  const r = await queryOne(
    `SELECT (SELECT MAX(id) FROM jurnal) AS mj, (SELECT MAX(updated_at) FROM jurnal) AS mu,
            (SELECT MAX(id) FROM jurnal_detail) AS md, (SELECT MAX(updated_at) FROM akun) AS ma,
            TIMESTAMPDIFF(SECOND, (SELECT MAX(updated_at) FROM jurnal), NOW()) AS diam`,
  );
  return { sidik: `${r.mj}|${r.mu}|${r.md}|${r.ma}`, tenang: r.diam == null || Number(r.diam) >= TENANG_DETIK };
}

/**
 * Jalankan `hitung` atau kembalikan hasil cache yang sidik jarinya masih sama.
 * Nilai yang dikembalikan dibagikan antar-pemanggil → pemanggil TIDAK boleh mengubahnya.
 * @template T
 * @param {string} kunci
 * @param {() => Promise<T>} hitung
 * @returns {Promise<T>}
 */
export async function denganCacheJurnal(kunci, hitung) {
  const { sidik, tenang } = await sidikJari();
  const c = cache.get(kunci);
  if (c && c.sidik === sidik && c.exp > Date.now()) return c.nilai;
  const nilai = await hitung();
  if (tenang) {
    if (cache.size >= MAKS_ENTRI) cache.delete(cache.keys().next().value);
    cache.set(kunci, { sidik, exp: Date.now() + TTL_MS, nilai });
  }
  return nilai;
}

/** Kosongkan cache (mis. untuk uji). */
export function kosongkanCacheJurnal() {
  cache.clear();
}
