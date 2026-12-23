/**
 * ADAPTER EDC / ECR (Electronic Cash Register) KASIR — N3-11.
 *
 * ASUMSI (dicatat juga di laporan): protokol ECR tiap bank/vendor EDC (BCA, Mandiri, BRI, BNI, Ingenico,
 * Verifone, PAX …) bersifat PROPRIETER dan tidak dipublikasikan; kabel serial/USB/LAN ke terminal biasanya
 * dijembatani perangkat lunak "ECR bridge" dari bank/vendor. SIMRS memakai kontrak JSON umum yang dapat
 * dikonfigurasi per terminal, sehingga RS cukup memasang/mengatur jembatan sesuai kontrak ini:
 *
 *   HTTP_JSON : POST http://<host>:<port><path>   (Authorization: Bearer <token> bila diisi)
 *   TCP_JSON  : satu baris JSON + "\n" ke <host>:<port>, balasan satu baris JSON
 *   Permintaan: { "command":"SALE", "trx_id":"ECR-…", "amount":150000, "payment_type":"DEBIT|CREDIT|QRIS",
 *                 "merchant_id":"…", "terminal_id":"…" }      ·  uji: { "command":"ECHO" }
 *   Balasan   : { "status":"APPROVED|DECLINED|CANCELLED|ERROR", "approval_code":"123456", "rrn":"…",
 *                 "card_no":"5264********1234", "message":"…" }
 *
 * KEAMANAN: terminal/jembatan HARUS berada di jaringan lokal RS (alamat privat/loopback; publik & metadata
 * ditolak — anti SSRF); PAN kartu tidak pernah disimpan utuh (disamarkan menyisakan 4 digit terakhir);
 * batas waktu = waktu tunggu pasien tap/gesek kartu.
 * Status hasil:
 *   DISETUJUI — approval code diterima → pembayaran dicatat otomatis lewat jalur kasir.
 *   DITOLAK   — terminal menolak / dibatalkan pasien.
 *   GAGAL     — tidak dapat terhubung SEBELUM permintaan terkirim (pasti tidak ada transaksi).
 *   TIDAK_PASTI — koneksi putus / batas waktu SETELAH permintaan terkirim → kasir wajib cek struk terminal
 *                 lalu konfirmasi manual (approval code) atau batalkan.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from '../../core/errors.js';
import { ipKind } from '../../core/url-guard.js';

export class EdcGagal extends Error {
  constructor(pesan, { pasti = true } = {}) {
    super(pesan);
    this.pasti = pasti; // true = pasti tidak ada transaksi (GAGAL); false = TIDAK_PASTI
  }
}

/** Samarkan nomor kartu: deret ≥ 10 digit → hanya 4 digit terakhir terlihat. */
export function samarkanKartu(v) {
  const s = String(v ?? '').replace(/[^\d*Xx\s-]/g, '').trim();
  if (!s) return null;
  const digit = s.replace(/\D/g, '');
  if (digit.length >= 10) return `${'*'.repeat(Math.max(0, digit.length - 4))}${digit.slice(-4)}`.slice(-19);
  return s.slice(0, 30);
}

/** Tafsirkan balasan terminal. */
export function tafsirBalasan(j) {
  const status = String(j?.status ?? '').toUpperCase();
  const approval = String(j?.approval_code ?? '').trim();
  if (status === 'APPROVED') {
    if (!/^[A-Za-z0-9]{2,12}$/.test(approval)) return { status: 'TIDAK_PASTI', pesan: 'Terminal menyetujui tetapi tidak mengirim kode approval yang sah' };
    return { status: 'DISETUJUI', approval_code: approval, rrn: j?.rrn ? String(j.rrn).replace(/[^\w-]/g, '').slice(0, 30) || null : null, kartu: samarkanKartu(j?.card_no), pesan: j?.message ? String(j.message).slice(0, 200) : null };
  }
  if (['DECLINED', 'CANCELLED', 'CANCELED', 'REJECTED'].includes(status)) return { status: 'DITOLAK', pesan: String(j?.message ?? status).slice(0, 200) };
  return { status: 'TIDAK_PASTI', pesan: `Balasan terminal tidak dikenal: ${String(j?.message ?? status ?? '-').slice(0, 150)}` };
}

/** Pastikan host terminal berada di jaringan lokal RS. */
export async function assertHostLokal(host) {
  const h = String(host ?? '').trim().replace(/^\[|\]$/g, '');
  if (!/^[A-Za-z0-9.:-]{1,100}$/.test(h)) throw new AppError(422, 'VALIDATION_ERROR', 'Host terminal tidak valid', { host: 'Isi IP / nama host tanpa http:// dan port' });
  let addrs;
  try {
    addrs = net.isIP(h) ? [h] : (await dns.lookup(h, { all: true })).map((a) => a.address);
  } catch {
    throw new AppError(422, 'VALIDATION_ERROR', `Host terminal "${h}" tidak dapat ditemukan`, { host: 'Tidak ditemukan' });
  }
  for (const ip of addrs) {
    if (ipKind(ip) !== 'privat') throw new AppError(422, 'VALIDATION_ERROR', `Terminal EDC harus berada di jaringan lokal RS (alamat ${ip} tidak diizinkan)`, { host: 'Harus alamat jaringan lokal' });
  }
  return h;
}

async function viaHttp(t, payload, batasMs) {
  const path = t.path && /^\/[A-Za-z0-9._~\-/]*$/.test(t.path) ? t.path : '/ecr';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), batasMs);
  let terkirim = false;
  try {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (t.token) headers.Authorization = `Bearer ${t.token}`;
    const p = globalThis.fetch(`http://${t.host.includes(':') ? `[${t.host}]` : t.host}:${t.port}${path}`, { method: 'POST', headers, body: JSON.stringify(payload), signal: ctrl.signal, redirect: 'error' });
    terkirim = true;
    const res = await p;
    const teks = await res.text();
    if (teks.length > 64 * 1024) throw new EdcGagal('Balasan terminal terlalu besar', { pasti: false });
    let j;
    try {
      j = JSON.parse(teks);
    } catch {
      throw new EdcGagal(`Balasan terminal bukan JSON (HTTP ${res.status})`, { pasti: false });
    }
    return j;
  } catch (err) {
    if (err instanceof EdcGagal) throw err;
    const kode = err.cause?.code ?? err.code;
    // Koneksi ditolak / host tidak terjangkau → permintaan belum diterima terminal.
    if (['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND'].includes(kode)) throw new EdcGagal(`Terminal tidak dapat dihubungi (${kode})`);
    throw new EdcGagal(err.name === 'AbortError' ? 'Batas waktu menunggu terminal habis' : `Koneksi ke terminal terputus: ${err.message}`, { pasti: !terkirim });
  } finally {
    clearTimeout(timer);
  }
}

function viaTcp(t, payload, batasMs) {
  return new Promise((resolve, reject) => {
    let terhubung = false;
    let buf = '';
    let selesai = false;
    const s = net.createConnection({ host: t.host, port: t.port });
    const akhiri = (fn) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(timer);
      s.destroy();
      fn();
    };
    const timer = setTimeout(() => akhiri(() => reject(new EdcGagal('Batas waktu menunggu terminal habis', { pasti: !terhubung }))), batasMs);
    s.setEncoding('utf8');
    s.on('connect', () => {
      terhubung = true;
      s.write(`${JSON.stringify(payload)}\n`);
    });
    s.on('data', (d) => {
      buf += d;
      if (buf.length > 64 * 1024) return akhiri(() => reject(new EdcGagal('Balasan terminal terlalu besar', { pasti: false })));
      const i = buf.indexOf('\n');
      if (i < 0) return undefined;
      const baris = buf.slice(0, i).trim();
      return akhiri(() => {
        try {
          resolve(JSON.parse(baris));
        } catch {
          reject(new EdcGagal('Balasan terminal bukan JSON', { pasti: false }));
        }
      });
    });
    s.on('error', (err) => akhiri(() => reject(new EdcGagal(terhubung ? `Koneksi ke terminal terputus: ${err.message}` : `Terminal tidak dapat dihubungi (${err.code ?? err.message})`, { pasti: !terhubung }))));
    s.on('close', () => akhiri(() => reject(new EdcGagal('Terminal menutup koneksi tanpa balasan', { pasti: !terhubung }))));
  });
}

/**
 * Kirim perintah ke terminal.
 * @param {{ protokol:'HTTP_JSON'|'TCP_JSON', host:string, port:number, path?:string|null, token?:string|null, batas_waktu_detik:number }} t
 */
export async function kirimPerintah(t, payload) {
  await assertHostLokal(t.host);
  const batasMs = Math.min(300, Math.max(10, Number(t.batas_waktu_detik) || 120)) * 1000;
  return t.protokol === 'TCP_JSON' ? viaTcp(t, payload, batasMs) : viaHttp(t, payload, batasMs);
}

export const JENIS_BAYAR = { DEBIT: 'DEBIT', KREDIT: 'CREDIT', QRIS: 'QRIS' };
