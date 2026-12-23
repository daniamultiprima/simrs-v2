/* eslint-disable */
/**
 * SERVICE WORKER APLIKASI PETUGAS (PWA) — N2-30.
 *
 * KEAMANAN & PRIVASI (UU 27/2022 PDP, Permenkes 24/2022):
 *  - Yang di-cache HANYA aset statis ber-hash yang tidak memuat data pasien: /_next/static/*, ikon, font.
 *  - TIDAK PERNAH di-cache: /api/*, /files/* (berkas/lampiran pasien), /cetak/*, /socket.io/*, halaman HTML
 *    (berisi data pasien setelah render), permintaan non-GET, dan respons lintas origin.
 *  - Navigasi saat luring → halaman "Anda sedang luring" statis (dibangkitkan di sini, tanpa data).
 *  - Cache versi lama dihapus saat aktivasi; logout tidak meninggalkan data pasien di cache karena
 *    memang tidak pernah disimpan.
 *  - Push: isi notifikasi dari server sudah minimal (tanpa nama/No. RM/diagnosis); klik notifikasi hanya
 *    membuka tautan RELATIF di origin aplikasi ini (halaman tetap menuntut login & izin).
 *
 * Mode pengembangan: didaftarkan dengan ?cache=0 → caching aset dimatikan (berkas dev tidak ber-hash),
 * push & halaman luring tetap aktif.
 */
const VERSI = "simrs-petugas-v1";
const CACHE_ASET = `${VERSI}-aset`;
const CACHE_AKTIF = new URL(self.location.href).searchParams.get("cache") !== "0";

const BOLEH_CACHE = [/^\/_next\/static\//, /^\/favicon\.ico$/, /^\/[^/]+\.(?:svg|png|ico|webp|woff2?)$/];
const JANGAN = [/^\/api\//, /^\/files\//, /^\/cetak\//, /^\/socket\.io\//, /^\/portal\//];

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const kunci = await caches.keys();
      // Hapus cache versi lama milik SW ini (dan seluruh cache bila caching dimatikan).
      await Promise.all(kunci.filter((k) => k.startsWith("simrs-petugas-") && (k !== CACHE_ASET || !CACHE_AKTIF)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

function halamanLuring() {
  const html =
    '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>Luring — SIMRS</title><style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f8fafc;color:#0f172a}" +
    "main{max-width:24rem;padding:1.5rem;text-align:center}button{margin-top:1rem;padding:.6rem 1.2rem;border-radius:.5rem;border:0;background:#0e7c86;color:#fff;font-size:1rem}</style></head>" +
    "<body><main><h1>Anda sedang luring</h1><p>SIMRS membutuhkan koneksi ke server rumah sakit. Data pasien tidak disimpan di perangkat ini.</p>" +
    '<button onclick="location.reload()">Coba lagi</button></main></body></html>';
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (JANGAN.some((r) => r.test(url.pathname))) return; // langsung ke jaringan, tanpa cache

  // Navigasi halaman: selalu jaringan (HTML berisi data pasien tidak pernah di-cache); luring → halaman statis.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => halamanLuring()));
    return;
  }

  if (!CACHE_AKTIF || !BOLEH_CACHE.some((r) => r.test(url.pathname))) return;
  // Aset statis ber-hash: cache-first.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_ASET);
      const ada = await cache.match(req);
      if (ada) return ada;
      const res = await fetch(req);
      // Simpan hanya respons sukses, dasar (same-origin), dan tidak bertanda no-store.
      if (res.ok && res.type === "basic" && !/no-store|private/i.test(res.headers.get("Cache-Control") || "")) {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    })(),
  );
});

// ---- Web Push ----------------------------------------------------------------------------------
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: "SIMRS", body: event.data ? event.data.text() : "" };
  }
  const judul = String(d.title || "SIMRS").slice(0, 80);
  const opsi = {
    body: String(d.body || "").slice(0, 200),
    tag: d.tag ? String(d.tag).slice(0, 64) : undefined,
    renotify: Boolean(d.tag),
    requireInteraction: Boolean(d.urgent),
    icon: "/favicon.ico",
    badge: "/favicon.ico",
    data: { url: typeof d.url === "string" && d.url.startsWith("/") && !d.url.startsWith("//") ? d.url : "/pasien-saya" },
    vibrate: d.urgent ? [200, 100, 200, 100, 400] : undefined,
  };
  event.waitUntil(self.registration.showNotification(judul, opsi));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const tujuan = new URL(event.notification.data?.url || "/pasien-saya", self.location.origin);
  if (tujuan.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const semua = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const ada = semua.find((c) => new URL(c.url).origin === self.location.origin);
      if (ada) {
        await ada.focus();
        if ("navigate" in ada) return ada.navigate(tujuan.href).catch(() => self.clients.openWindow(tujuan.href));
        return undefined;
      }
      return self.clients.openWindow(tujuan.href);
    })(),
  );
});

// Langganan diganti peramban (kunci kedaluwarsa): beri tahu tab terbuka agar menyinkronkan ulang.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((cs) => cs.forEach((c) => c.postMessage({ tipe: "push-sinkron" }))),
  );
});
