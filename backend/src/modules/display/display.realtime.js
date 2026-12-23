/**
 * REALTIME LAYAR INFORMASI — cache mikro + siaran "segarkan" ke TV.
 *
 * Alur: modul pelayanan mengirim event internal SETELAH commit (core/events.js)
 *   bed.berubah · jadwal.berubah · kehadiran.berubah · jadwal.master ·
 *   resep.status · resep.diserahkan · kunjungan.* · display.berubah
 * → modul ini membuang cache topik terkait lalu mengirim
 *   socket room `display:<topik>`  event 'display:refresh'  { topik, at }
 * → layar TV memuat ulang data publiknya (endpoint /display/publik/*).
 *
 * Payload socket SENGAJA hanya berisi nama topik & waktu (tanpa data pasien),
 * karena room display boleh diikuti tanpa login.
 *
 * Cache mikro: puluhan TV yang memuat ulang bersamaan cukup dilayani satu query.
 */
import { onEvent } from '../../core/events.js';
import { emitTo } from '../../realtime/socket.js';

export const TOPIK = ['kamar', 'jadwal', 'farmasi', 'info', 'igd'];

// ---- Cache mikro ------------------------------------------------------------
const store = new Map(); // key → { at, ttl, promise }

/**
 * Ambil dari cache (bila masih segar) atau jalankan fn.
 * @template T
 * @param {string} key   diawali nama topik, mis. "kamar:1,2"
 * @param {number} ttlMs
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export function cached(key, ttlMs, fn) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.promise;
  const promise = Promise.resolve().then(fn);
  store.set(key, { at: Date.now(), ttl: ttlMs, promise });
  promise.catch(() => store.delete(key));
  // Batasi ukuran (kombinasi filter unit dari URL bisa banyak).
  if (store.size > 300) {
    const now = Date.now();
    for (const [k, v] of store) if (now - v.at >= v.ttl) store.delete(k);
    if (store.size > 300) store.clear();
  }
  return promise;
}

/** Buang cache sebuah topik (semua kombinasi filternya). */
export function invalidate(topik) {
  for (const k of store.keys()) if (k === topik || k.startsWith(`${topik}:`)) store.delete(k);
}

// ---- Siaran ke layar (debounce per topik) -------------------------------------
const timers = new Map();

/**
 * Kabarkan ke layar bahwa data `topik` berubah. Di-debounce 800 ms agar
 * rentetan perubahan (mis. pindah kamar = 2 bed) cukup satu siaran.
 * @param {string} topik
 */
export function kabarkan(topik) {
  if (!TOPIK.includes(topik)) return;
  invalidate(topik);
  if (timers.has(topik)) return;
  const t = setTimeout(() => {
    timers.delete(topik);
    invalidate(topik);
    emitTo(`display:${topik}`, 'display:refresh', { topik, at: new Date().toISOString() });
  }, 800);
  t.unref?.();
  timers.set(topik, t);
}

/** Perintahkan semua layar memuat ulang halaman (mis. setelah ganti profil/tema). */
export function muatUlangSemua(kode = null) {
  emitTo('display:semua', 'display:muat-ulang', { kode: kode ?? null, at: new Date().toISOString() });
}

// ---- Pendengar event internal -----------------------------------------------
onEvent('bed.berubah', () => kabarkan('kamar'));
onEvent('jadwal.berubah', () => kabarkan('jadwal'));
onEvent('kehadiran.berubah', () => kabarkan('jadwal'));
onEvent('jadwal.master', () => kabarkan('jadwal'));
onEvent('resep.status', () => kabarkan('farmasi'));
onEvent('resep.diserahkan', () => kabarkan('farmasi'));
for (const ev of ['kunjungan.dibuat', 'kunjungan.dimulai', 'kunjungan.selesai', 'kunjungan.batal']) {
  onEvent(ev, (p) => {
    kabarkan('igd');
    // Pendaftaran rawat jalan memakai kuota dokter → sisa kuota di layar jadwal berubah.
    if (!p?.jenis || p.jenis === 'RJ') kabarkan('jadwal');
  });
}
// Event generik untuk modul lain: emitEvent('display.berubah', { topik: 'kamar' })
onEvent('display.berubah', (p) => kabarkan(String(p?.topik ?? '')));
