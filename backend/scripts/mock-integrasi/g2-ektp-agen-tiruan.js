#!/usr/bin/env node
/**
 * AGEN PEMBACA KTP-el TIRUAN (protokol simrs-ektp/1) — HANYA UNTUK PENGEMBANGAN / QA.
 * Bukan pembaca kartu sungguhan: data penduduk di bawah PALSU, tidak ada SAM.
 *
 *   node scripts/mock-integrasi/g2-ektp-agen-tiruan.js [--port 9733] [--kunci <kunci HMAC>] [--origin http://localhost:3000] [--tanpa-chip]
 *
 * Isi di Konsol Sistem → Integrasi → EKTP_PEMBACA: agen_url ws://127.0.0.1:9733/ektp, kunci_agen = --kunci.
 * Server WebSocket minimal (RFC 6455: handshake, frame teks bermasker dari klien, ping/close) dengan
 * node:http + node:crypto agar tidak menambah dependensi. Protokol pesan: lihat
 * src/modules/dukcapil/baca-identitas.js.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tandaTanganAgen } from '../../src/modules/dukcapil/identitas.js';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Data contoh (PALSU) — NIK lolos struktur: 3174 01 410190 0001 (P, 01-01-1990). */
export const DATA_CONTOH = {
  nik: '3174014101900001',
  nama: 'SITI AMINAH TIRUAN',
  tempat_lahir: 'JAKARTA',
  tanggal_lahir: '01-01-1990',
  jenis_kelamin: 'PEREMPUAN',
  golongan_darah: 'O',
  alamat: 'JL. CONTOH NO. 1',
  rt: '005',
  rw: '012',
  kelurahan: 'TEBET TIMUR',
  kecamatan: 'TEBET',
  kabupaten: 'KOTA ADM. JAKARTA SELATAN',
  provinsi: 'DKI JAKARTA',
  agama: 'ISLAM',
  status_perkawinan: 'KAWIN',
  pekerjaan: 'KARYAWAN SWASTA',
  kewarganegaraan: 'WNI',
};

function bingkai(teks) {
  const data = Buffer.from(teks, 'utf8');
  const n = data.length;
  const kepala = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : null;
  if (!kepala) throw new Error('Pesan terlalu besar');
  return Buffer.concat([kepala, data]);
}

/** Urai frame dari klien (bermasker). @returns {{ op:number, isi:Buffer, panjang:number } | null} */
function uraiBingkai(buf) {
  if (buf.length < 2) return null;
  const op = buf[0] & 0x0f;
  const bermasker = (buf[1] & 0x80) !== 0;
  let n = buf[1] & 0x7f;
  let i = 2;
  if (n === 126) {
    if (buf.length < 4) return null;
    n = buf.readUInt16BE(2);
    i = 4;
  } else if (n === 127) {
    if (buf.length < 10) return null;
    n = Number(buf.readBigUInt64BE(2));
    i = 10;
  }
  const masker = bermasker ? buf.subarray(i, i + 4) : null;
  if (bermasker) i += 4;
  if (buf.length < i + n) return null;
  const isi = Buffer.from(buf.subarray(i, i + n));
  if (masker) for (let j = 0; j < isi.length; j++) isi[j] ^= masker[j % 4];
  return { op, isi, panjang: i + n };
}

/**
 * Jalankan agen tiruan.
 * @param {{ port?:number, kunci?:string|null, origin?:string|null, verifikasiChip?:boolean, data?:object, galat?:string|null }} o
 * @returns {Promise<{ port:number, url:string, tutup:()=>Promise<void> }>}
 */
export async function agenEktpTiruan(o = {}) {
  const opsi = { kunci: null, origin: null, verifikasiChip: true, data: DATA_CONTOH, galat: null, ...o };
  const soket = new Set();
  const server = http.createServer((_req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain' });
    res.end('Gunakan WebSocket');
  });
  server.on('upgrade', (req, sock) => {
    const kunciWs = req.headers['sec-websocket-key'];
    if (!kunciWs || !String(req.url).startsWith('/ektp') || (opsi.origin && req.headers.origin !== opsi.origin)) {
      sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const terima = crypto.createHash('sha1').update(kunciWs + GUID).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${terima}\r\n\r\n`);
    soket.add(sock);
    sock.on('close', () => soket.delete(sock));
    sock.on('error', () => soket.delete(sock));
    const kirim = (obj) => sock.writable && sock.write(bingkai(JSON.stringify(obj)));
    kirim({ tipe: 'halo', protokol: 'simrs-ektp/1', perangkat: 'Pembaca KTP-el TIRUAN', sam: opsi.verifikasiChip });
    let sisa = Buffer.alloc(0);
    sock.on('data', (potong) => {
      sisa = Buffer.concat([sisa, potong]);
      for (;;) {
        const f = uraiBingkai(sisa);
        if (!f) break;
        sisa = sisa.subarray(f.panjang);
        if (f.op === 0x8) {
          sock.end(Buffer.from([0x88, 0]));
          return;
        }
        if (f.op === 0x9) {
          sock.write(Buffer.concat([Buffer.from([0x8a, f.isi.length]), f.isi]));
          continue;
        }
        if (f.op !== 0x1) continue;
        let m;
        try {
          m = JSON.parse(f.isi.toString('utf8'));
        } catch {
          continue;
        }
        if (m?.tipe !== 'baca') continue;
        kirim({ tipe: 'status', id: m.id, pesan: 'Tempelkan KTP-el pada pembaca…' });
        setTimeout(() => {
          if (opsi.galat) return kirim({ tipe: 'galat', id: m.id, kode: opsi.galat, pesan: 'Kartu tidak terbaca (tiruan)' });
          const waktu = Date.now();
          const hasil = { tipe: 'hasil', id: m.id, waktu, verifikasi_chip: opsi.verifikasiChip, data: opsi.data };
          if (opsi.kunci) hasil.tanda_tangan = tandaTanganAgen(opsi.kunci, { waktu, verifikasi_chip: opsi.verifikasiChip, data: opsi.data });
          kirim(hasil);
        }, 150);
      }
    });
  });
  const port = await new Promise((r) => server.listen(opsi.port ?? 0, '127.0.0.1', () => r(server.address().port)));
  return {
    port,
    url: `ws://127.0.0.1:${port}/ektp`,
    tutup: () =>
      new Promise((r) => {
        for (const s of soket) s.destroy();
        server.close(() => r());
      }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (n, d) => {
    const i = process.argv.indexOf(`--${n}`);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const a = await agenEktpTiruan({ port: Number(arg('port', 9733)), kunci: arg('kunci', null), origin: arg('origin', null), verifikasiChip: !process.argv.includes('--tanpa-chip') });
  console.log(`Agen KTP-el TIRUAN berjalan di ${a.url}${process.argv.includes('--tanpa-chip') ? ' (tanpa verifikasi chip)' : ''}`);
}
