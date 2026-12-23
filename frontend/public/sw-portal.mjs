/* eslint-disable */
/**
 * SERVICE WORKER PORTAL PASIEN (PWA) — cakupan /portal/.
 * Membuat portal bisa dipasang di HP pasien (Android/Chrome: "Pasang aplikasi"; iOS: Tambah ke Layar Utama)
 * dan terbuka seperti aplikasi.
 *
 * KEAMANAN & PRIVASI (UU 27/2022 PDP, Permenkes 24/2022) — sama dengan SW aplikasi petugas:
 *  - Yang di-cache HANYA aset statis ber-hash tanpa data pasien: /_next/static/*, ikon portal, font.
 *  - TIDAK PERNAH di-cache: /api/*, /files/*, /socket.io/*, halaman HTML portal (berisi data pasien setelah
 *    masuk), permintaan non-GET, dan respons lintas origin. HP pasien bisa dipakai bersama keluarga.
 *  - Navigasi saat luring → halaman "Anda sedang luring" statis (dibangkitkan di sini, tanpa data).
 */
const VERSI = "simrs-portal-v1";
const CACHE_ASET = `${VERSI}-aset`;

const BOLEH_CACHE = [/^\/_next\/static\//, /^\/portal\/ikon\//, /^\/favicon\.ico$/];
const JANGAN = [/^\/api\//, /^\/files\//, /^\/socket\.io\//, /^\/cetak\//];

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const kunci = await caches.keys();
      await Promise.all(kunci.filter((k) => k.startsWith("simrs-portal-") && k !== CACHE_ASET).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

function halamanLuring() {
  const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sedang luring · Portal Pasien</title>
<style>body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f7f8;color:#1b2a30;display:grid;place-items:center;min-height:100vh;padding:24px;text-align:center}
.k{max-width:360px;background:#fff;border-radius:24px;padding:32px 24px;box-shadow:0 8px 30px rgba(0,0,0,.08)}h1{font-size:20px;margin:12px 0 8px}p{color:#5b6b71;line-height:1.5;margin:0 0 20px}
button{border:0;border-radius:14px;background:#0E7C86;color:#fff;font-weight:700;font-size:16px;padding:14px 20px;width:100%}</style></head>
<body><div class="k"><div style="font-size:44px">📶</div><h1>Anda sedang luring</h1>
<p>Portal pasien membutuhkan koneksi internet untuk menampilkan data Anda dengan aman. Periksa koneksi lalu coba lagi.</p>
<button onclick="location.reload()">Coba lagi</button></div></body></html>`;
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (JANGAN.some((r) => r.test(url.pathname))) return;

  // Navigasi halaman portal: selalu dari jaringan (data pasien), fallback halaman luring tanpa data.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => halamanLuring()));
    return;
  }

  // Aset statis ber-hash: cache-first.
  if (BOLEH_CACHE.some((r) => r.test(url.pathname))) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_ASET);
        const ada = await cache.match(req);
        if (ada) return ada;
        const res = await fetch(req);
        if (res.ok && res.type === "basic") cache.put(req, res.clone());
        return res;
      })(),
    );
  }
});
