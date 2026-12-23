/**
 * ADAPTER SOCKET.IO OPSIONAL UNTUK MULTI-INSTANS (N2-32).
 *
 * Bawaan (tanpa konfigurasi) = adapter memori bawaan Socket.IO → perilaku SAMA seperti sekarang
 * (satu instans API). Untuk menjalankan beberapa instans API di belakang load balancer, event
 * realtime yang dikirim instans A harus sampai ke klien yang tersambung ke instans B — pasang
 * Redis adapter (pub/sub):
 *
 *   SOCKET_ADAPTER=redis
 *   REDIS_URL=redis://:password@10.0.0.5:6379/0      (rediss:// untuk TLS)
 *   REDIS_PREFIKS=simrs-rsud                         (opsional; bawaan "simrs:<DB_NAME>")
 *
 * Paket `@socket.io/redis-adapter` & `redis` adalah optionalDependencies (terpasang oleh
 * `npm ci`). Bila SOCKET_ADAPTER=redis tetapi paket/Redis tidak tersedia, server MENOLAK start
 * (salah konfigurasi harus kelihatan, bukan diam-diam realtime terbelah antar instans).
 *
 * Catatan multi-instans:
 *  - Load balancer wajib "sticky session" (mis. nginx `ip_hash` / cookie) karena transport
 *    polling Socket.IO mengirim beberapa request HTTP untuk satu sesi; atau batasi klien ke
 *    websocket saja.
 *  - putuskanSesi() (logout/cabut sesi) memakai io.fetchSockets() → lintas instans lewat adapter.
 *  - Pemeriksaan sesi berkala memakai io.local (per instans).
 */
import { env } from '../config/env.js';

/** @type {{ jenis: 'memori'|'redis', terhubung: boolean, galat: string|null, prefiks?: string }} */
const status = { jenis: 'memori', terhubung: true, galat: null };
let penutup = null;

/** Baca konfigurasi adapter dari env (fungsi murni — diuji). */
export function konfigurasiAdapter(e = process.env) {
  const jenis = String(e.SOCKET_ADAPTER ?? '').trim().toLowerCase();
  if (!jenis || jenis === 'memori' || jenis === 'memory') return { jenis: 'memori' };
  if (jenis !== 'redis') throw new Error(`SOCKET_ADAPTER "${jenis}" tidak dikenal (pilihan: memori, redis)`);
  const url = String(e.REDIS_URL ?? '').trim();
  if (!/^rediss?:\/\/.+/i.test(url)) throw new Error('SOCKET_ADAPTER=redis memerlukan REDIS_URL (redis://… atau rediss://…)');
  const prefiks = String(e.REDIS_PREFIKS ?? '').trim() || `simrs:${env.DB_NAME}`;
  if (!/^[A-Za-z0-9:_.-]{1,60}$/.test(prefiks)) throw new Error('REDIS_PREFIKS hanya huruf, angka, : _ . - (maks. 60)');
  return { jenis: 'redis', url, prefiks };
}

/**
 * Pasang adapter pada instans Socket.IO. Melempar bila konfigurasi salah / Redis tak terjangkau.
 * @param {import('socket.io').Server} io
 */
export async function pasangAdapter(io, { batasMs = 15_000, e = process.env } = {}) {
  const cfg = konfigurasiAdapter(e);
  if (cfg.jenis === 'memori') return { ...status };

  let createClient;
  let createAdapter;
  try {
    ({ createClient } = await import('redis'));
    ({ createAdapter } = await import('@socket.io/redis-adapter'));
  } catch {
    throw new Error('Paket "redis" & "@socket.io/redis-adapter" belum terpasang — jalankan npm ci (optionalDependencies)');
  }
  let terakhirLog = 0;
  const catatGalat = (err) => {
    status.terhubung = false;
    status.galat = String(err?.message ?? err).slice(0, 200);
    if (Date.now() - terakhirLog > 60_000) {
      terakhirLog = Date.now();
      console.error('[socket.io redis]', status.galat);
    }
  };
  const opsi = { url: cfg.url, socket: { connectTimeout: 10_000, reconnectStrategy: (n) => Math.min(500 * (n + 1), 5_000) } };
  const pub = createClient(opsi);
  const sub = pub.duplicate();
  for (const c of [pub, sub]) {
    c.on('error', catatGalat);
    c.on('ready', () => {
      if (pub.isReady && sub.isReady) Object.assign(status, { terhubung: true, galat: null });
    });
  }
  // node-redis terus mencoba ulang tanpa batas → tanpa batas waktu server bisa menggantung saat
  // start. Gagal tersambung dalam batasMs = galat (server menolak start dengan pesan jelas).
  let timer;
  try {
    await Promise.race([
      Promise.all([pub.connect(), sub.connect()]),
      new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error(`Redis ${new URL(cfg.url).host} tidak tersambung dalam ${batasMs} ms${status.galat ? ` (${status.galat})` : ''}`)), batasMs);
      }),
    ]);
  } catch (err) {
    await Promise.allSettled([pub.disconnect(), sub.disconnect()]);
    throw err;
  } finally {
    clearTimeout(timer);
  }
  io.adapter(createAdapter(pub, sub, { key: cfg.prefiks, requestsTimeout: 5_000 }));
  Object.assign(status, { jenis: 'redis', terhubung: true, galat: null, prefiks: cfg.prefiks });
  penutup = async () => {
    await Promise.allSettled([pub.quit(), sub.quit()]);
  };
  console.log(`✅ Socket.IO memakai Redis adapter (prefiks ${cfg.prefiks}) — siap multi-instans`);
  return { ...status };
}

/** Status adapter (untuk /health/ready & metrik). */
export function statusAdapter() {
  return { ...status };
}

/** Tutup koneksi Redis (shutdown). */
export async function tutupAdapter() {
  const f = penutup;
  penutup = null;
  if (f) await f();
}
