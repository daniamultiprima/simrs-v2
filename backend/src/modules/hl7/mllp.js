/**
 * MLLP (Minimal Lower Layer Protocol) — transport TCP pesan HL7 v2.
 * Bingkai: <VT 0x0B> pesan <FS 0x1C><CR 0x0D>  (HL7 v2.5.1 Implementation Guide, Appendix C).
 *
 * KEAMANAN:
 *  - Host tujuan diperiksa sebelum dihubungi (anti SSRF): alamat link-local/metadata, 0.0.0.0,
 *    multicast SELALU ditolak; alamat privat (LAN RS) diizinkan karena LIS/RIS berada di LAN.
 *    Port < 1024 ditolak (bukan port HL7; mencegah pemindaian layanan sistem).
 *  - Pendengar: ukuran pesan dibatasi, koneksi menganggur diputus, jumlah koneksi dibatasi,
 *    sumber dapat dibatasi daftar IP; galat per koneksi tidak pernah menjatuhkan proses.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { ipKind } from '../../core/url-guard.js';

export const VT = 0x0b;
export const FS = 0x1c;
export const CR = 0x0d;

/** Bungkus pesan ke bingkai MLLP. */
export const bingkaiMllp = (pesan) => Buffer.concat([Buffer.from([VT]), Buffer.from(String(pesan), 'utf8'), Buffer.from([FS, CR])]);

/**
 * Pengurai aliran MLLP (data TCP bisa terpotong / tergabung).
 * push(buf) → array pesan utuh. Lempar Error bila satu pesan melebihi `maksByte`.
 */
export class PenguraiMllp {
  constructor(maksByte = 1024 * 1024) {
    this.maks = maksByte;
    this.buf = Buffer.alloc(0);
  }

  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const out = [];
    for (;;) {
      const awal = this.buf.indexOf(VT);
      if (awal < 0) {
        this.buf = Buffer.alloc(0); // sampah di luar bingkai dibuang
        break;
      }
      if (awal > 0) this.buf = this.buf.subarray(awal);
      const akhir = this.buf.indexOf(FS);
      if (akhir < 0) {
        if (this.buf.length > this.maks) throw new Error(`Pesan MLLP melebihi batas ${Math.round(this.maks / 1024)} KB`);
        break;
      }
      if (akhir - 1 > this.maks) throw new Error(`Pesan MLLP melebihi batas ${Math.round(this.maks / 1024)} KB`);
      out.push(this.buf.subarray(1, akhir).toString('utf8'));
      const lewat = this.buf[akhir + 1] === CR ? akhir + 2 : akhir + 1;
      this.buf = this.buf.subarray(lewat);
    }
    return out;
  }
}

const RE_HOST = /^[A-Za-z0-9.-]{1,253}$|^\[?[0-9A-Fa-f:.]{2,45}\]?$/;

/**
 * Validasi host & port tujuan. Mengembalikan alamat IP hasil resolusi pertama.
 * @throws Error bila tidak aman / tidak valid
 */
export async function periksaTujuan(host, port) {
  const h = String(host ?? '').trim().replace(/^\[|\]$/g, '');
  if (!h || !RE_HOST.test(h)) throw new Error('Host HL7 tidak valid (isi nama host atau alamat IP saja)');
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error('Port HL7 harus 1024–65535');
  let alamat;
  try {
    alamat = net.isIP(h) ? [h] : (await dns.lookup(h, { all: true, verbatim: true })).map((a) => a.address);
  } catch {
    throw new Error(`Host ${h} tidak dapat di-resolve`);
  }
  if (!alamat.length) throw new Error(`Host ${h} tidak dapat di-resolve`);
  if (alamat.some((a) => ipKind(a) === 'terlarang')) throw new Error(`Host ${h} mengarah ke alamat terlarang`);
  return { host: alamat[0], port: p };
}

/**
 * Kirim satu pesan & tunggu satu balasan (ACK) berbingkai MLLP.
 * @returns {Promise<string>} teks balasan
 */
export async function kirimMllp({ host, port, pesan, timeoutMs = 10_000, maksByte = 256 * 1024 }) {
  const tujuan = await periksaTujuan(host, port);
  return new Promise((resolve, reject) => {
    const parser = new PenguraiMllp(maksByte);
    let selesai = false;
    const sock = net.connect({ host: tujuan.host, port: tujuan.port });
    const akhiri = (err, hasil) => {
      if (selesai) return;
      selesai = true;
      sock.destroy();
      if (err) reject(err);
      else resolve(hasil);
    };
    sock.setTimeout(timeoutMs, () => akhiri(Object.assign(new Error(`Tidak ada balasan dari ${host}:${port} dalam ${timeoutMs} ms`), { kode: 'TIMEOUT' })));
    sock.on('connect', () => sock.write(bingkaiMllp(pesan)));
    sock.on('data', (d) => {
      try {
        const msgs = parser.push(d);
        if (msgs.length) akhiri(null, msgs[0]);
      } catch (e) {
        akhiri(e);
      }
    });
    sock.on('error', (e) => akhiri(Object.assign(new Error(`Koneksi ke ${host}:${port} gagal: ${e.code ?? e.message}`), { kode: e.code ?? 'NET' })));
    sock.on('close', () => akhiri(Object.assign(new Error(`Koneksi ditutup ${host}:${port} sebelum ACK diterima`), { kode: 'CLOSED' })));
  });
}

/** Normalisasi IP sumber (::ffff:10.0.0.5 → 10.0.0.5). */
export const ipSumber = (s) => String(s ?? '').replace(/^::ffff:/i, '');

/** Daftar IP yang diizinkan dari teks "10.0.0.5, 10.0.0.6" (kosong = semua). */
export const daftarIp = (teks) =>
  String(teks ?? '')
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter((x) => net.isIP(x));

/**
 * Server TCP generik dengan pembatasan (dipakai MLLP & ASTM).
 * @param {{ izinkan?: string[], maksKoneksi?: number, idleMs?: number, onKoneksi: (sock: net.Socket, remote: string) => void, log?: (m:string)=>void }} o
 */
export function buatServerTcp({ izinkan = [], maksKoneksi = 20, idleMs = 120_000, onKoneksi, log = () => {} }) {
  const server = net.createServer({ pauseOnConnect: false }, (sock) => {
    const remoteIp = ipSumber(sock.remoteAddress);
    const remote = `${remoteIp}:${sock.remotePort}`;
    sock.on('error', () => {}); // galat koneksi tidak boleh menjatuhkan proses
    if (izinkan.length && !izinkan.includes(remoteIp)) {
      log(`koneksi ditolak dari ${remoteIp} (tidak ada di daftar IP diizinkan)`);
      sock.destroy();
      return;
    }
    sock.setTimeout(idleMs, () => sock.destroy());
    try {
      onKoneksi(sock, remote);
    } catch (e) {
      log(`galat koneksi: ${e.message}`);
      sock.destroy();
    }
  });
  server.maxConnections = maksKoneksi;
  server.on('error', (e) => log(`server galat: ${e.message}`));
  return server;
}

/**
 * Server MLLP: setiap pesan masuk diteruskan ke `onPesan(teks, remote)` yang mengembalikan
 * teks balasan (ACK). Balasan dikirim berurutan sesuai urutan pesan.
 */
export function buatServerMllp({ onPesan, maksByte = 1024 * 1024, ...opsi }) {
  return buatServerTcp({
    ...opsi,
    onKoneksi(sock, remote) {
      const parser = new PenguraiMllp(maksByte);
      let rantai = Promise.resolve();
      sock.on('data', (d) => {
        let msgs;
        try {
          msgs = parser.push(d);
        } catch (e) {
          opsi.log?.(`${remote}: ${e.message}`);
          sock.destroy();
          return;
        }
        for (const m of msgs) {
          rantai = rantai
            .then(() => onPesan(m, remote))
            .then((balas) => {
              if (balas && !sock.destroyed) sock.write(bingkaiMllp(balas));
            })
            .catch((e) => opsi.log?.(`${remote}: pemrosesan gagal: ${e.message}`));
        }
      });
    },
  });
}
