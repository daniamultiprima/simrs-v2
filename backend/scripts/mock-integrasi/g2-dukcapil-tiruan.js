#!/usr/bin/env node
/**
 * LAYANAN DUKCAPIL TIRUAN (verifikasi wajah & QR IKD) — HANYA UNTUK PENGEMBANGAN / QA.
 * Kontrak MENGIKUTI KONFIGURASI BAWAAN adapter SIMRS (lihat src/modules/dukcapil/konfigurasi.js) —
 * BUKAN spesifikasi resmi Dukcapil (tidak dipublikasikan; diperoleh lewat PKS).
 *
 *   node scripts/mock-integrasi/g2-dukcapil-tiruan.js [--port 4995]
 *
 * Konsol Integrasi (mode DEV):
 *   DUKCAPIL_FACE  base_url http://127.0.0.1:4995  path_verifikasi /face/verify  auth BEARER token tiruan-face
 *                  resp_skor score  resp_cocok match  skor_maks 100
 *   DUKCAPIL_IKD   mode_ikd LAYANAN  base_url http://127.0.0.1:4995  path_verifikasi /ikd/verify  auth BEARER token tiruan-face
 *
 * Perilaku wajah: NIK pada daftar `skor` → skor itu; NIK lain → 404 "NIK tidak ditemukan".
 * Foto dicek berupa base64 JPEG/PNG; foto TIDAK disimpan — hanya ukurannya direkam untuk pemeriksaan uji.
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';

function bacaJson(req) {
  return new Promise((resolve) => {
    const c = [];
    req.on('data', (d) => c.push(d));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(c).toString('utf8')));
      } catch {
        resolve(null);
      }
    });
  });
}
const kirim = (res, status, obj) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};

/**
 * @param {{ port?:number, token?:string, skor?:Record<string, number>, ikd?:Record<string, object>, lambatMs?:number }} o
 */
export async function layananDukcapilTiruan(o = {}) {
  const opsi = { token: 'tiruan-face', skor: {}, ikd: {}, lambatMs: 0, ...o };
  const rekaman = [];
  const server = http.createServer(async (req, res) => {
    const body = await bacaJson(req);
    const authOk = req.headers.authorization === `Bearer ${opsi.token}`;
    const catat = { path: req.url, auth: authOk, kunci: body ? Object.keys(body).sort() : [] };
    if (body?.image) catat.foto_byte = Buffer.from(String(body.image), 'base64').length;
    rekaman.push(catat);
    if (opsi.lambatMs) await new Promise((r) => setTimeout(r, opsi.lambatMs));
    if (!authOk) return kirim(res, 401, { message: 'Token tidak sah' });
    if (req.method === 'POST' && req.url === '/face/verify') {
      const nik = String(body?.nik ?? '');
      const img = Buffer.from(String(body?.image ?? ''), 'base64');
      const gambar = (img[0] === 0xff && img[1] === 0xd8) || (img[0] === 0x89 && img[1] === 0x50);
      if (!gambar) return kirim(res, 400, { message: 'Format foto tidak dikenali' });
      if (!(nik in opsi.skor)) return kirim(res, 404, { message: 'NIK tidak ditemukan' });
      const s = opsi.skor[nik];
      return kirim(res, 200, { score: s, match: s >= 80 });
    }
    if (req.method === 'POST' && req.url === '/ikd/verify') {
      const d = opsi.ikd[String(body?.qr ?? '')];
      if (!d) return kirim(res, 422, { message: 'QR IKD tidak sah atau kedaluwarsa' });
      return kirim(res, 200, { data: d });
    }
    return kirim(res, 404, { message: 'Tidak dikenal' });
  });
  const port = await new Promise((r) => server.listen(opsi.port ?? 0, '127.0.0.1', () => r(server.address().port)));
  return { port, url: `http://127.0.0.1:${port}`, rekaman, opsi, tutup: () => new Promise((r) => server.close(() => r())) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--port');
  const l = await layananDukcapilTiruan({ port: i > 0 ? Number(process.argv[i + 1]) : 4995, skor: { '3174014101900001': 92.5 }, ikd: { 'IKD-TOKEN-TIRUAN-0001': { NIK: '3174014101900001', NAMA_LGKP: 'SITI AMINAH TIRUAN', TGL_LHR: '01-01-1990', JENIS_KLMIN: 'PEREMPUAN' } } });
  console.log(`Layanan Dukcapil TIRUAN di ${l.url} (token Bearer: tiruan-face)`);
}
