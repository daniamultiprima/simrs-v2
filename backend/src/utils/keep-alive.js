/**
 * Batas koneksi keep-alive server HTTP API.
 *
 * Frontend (rewrites Next.js) & reverse proxy memakai ulang koneksi keep-alive ke API.
 * Batas bawaan Node (keepAliveTimeout 5 dtk) lebih pendek dari batas idle proxy: server
 * menutup socket tepat saat proxy mengirim request berikutnya → "ECONNRESET / socket hang up"
 * → HTTP 500 acak di browser (termasuk POST pembayaran). Server harus menahan koneksi idle
 * LEBIH LAMA dari proxy (konvensi umum 65 dtk; headersTimeout sedikit di atasnya).
 */
export const KEEP_ALIVE_MS = 65_000;

/** @param {import('node:http').Server} server */
export function aturKeepAlive(server) {
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = KEEP_ALIVE_MS + 1_000;
  return server;
}
