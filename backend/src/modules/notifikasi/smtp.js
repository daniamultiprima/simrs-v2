/**
 * KLIEN SMTP MINIMAL (tanpa library) — cukup untuk mengirim email teks UTF-8.
 *
 * Protokol: greeting 220 → EHLO → [STARTTLS → EHLO] → [AUTH LOGIN] → MAIL FROM
 *           → RCPT TO → DATA → isi (base64, aman dari "dot-stuffing") → QUIT
 *
 * Mode TLS:
 *   secure=true  → TLS langsung sejak awal (umumnya port 465)
 *   port 587     → STARTTLS WAJIB (gagal bila server tidak menawarkan)
 *   port lain    → STARTTLS dipakai bila ditawarkan server (port 25 relay internal biasanya tidak)
 *
 * Keamanan:
 *   - Alamat & subjek ditolak bila mengandung CR/LF (cegah header injection)
 *   - Sertifikat TLS diverifikasi (rejectUnauthorized) kecuali `tlsInsecure` diset eksplisit
 *   - Password tidak pernah dicatat
 */
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { ipKind } from '../../core/url-guard.js';

const TIMEOUT_MS = 15_000;
const CRLF = '\r\n';

function assertHeaderSafe(label, v) {
  if (/[\r\n]/.test(String(v ?? ''))) throw new Error(`${label} tidak boleh mengandung baris baru`);
}

const addr = (s) => {
  const m = /<([^>]+)>/.exec(String(s));
  return (m ? m[1] : String(s)).trim();
};

/** Subjek UTF-8 sesuai RFC 2047. */
const encodeWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

/** Body base64 per 76 karakter. */
const b64lines = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{1,76}/g, (l) => `${l}${CRLF}`);

/** Bungkus socket dengan pembaca balasan SMTP (multi-baris "250-..." diakhiri "250 ..."). */
function wrap(socket) {
  let buf = '';
  let waiter = null;
  const lines = [];
  const onData = (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), lines: lines.splice(0) };
        const w = waiter;
        waiter = null;
        w?.resolve(reply);
      }
    }
  };
  socket.on('data', onData);
  const read = () =>
    new Promise((resolve, reject) => {
      // Listener 'error' dilepas setiap balasan diterima (tanpa ini listener menumpuk per perintah
      // → peringatan MaxListenersExceeded & penolakan promise yang sudah selesai).
      const onError = (e) => {
        clearTimeout(t);
        waiter = null;
        reject(e);
      };
      const t = setTimeout(() => {
        socket.off('error', onError);
        waiter = null;
        reject(new Error('SMTP: waktu habis menunggu balasan server'));
      }, TIMEOUT_MS);
      waiter = {
        resolve: (r) => {
          clearTimeout(t);
          socket.off('error', onError);
          resolve(r);
        },
      };
      socket.once('error', onError);
    });
  return {
    read,
    async cmd(line, expect) {
      socket.write(`${line}${CRLF}`);
      const r = await read();
      if (expect && !expect.includes(r.code)) {
        // Jangan bocorkan isi perintah AUTH di pesan error.
        const what = line.startsWith('AUTH') || /^[A-Za-z0-9+/=]+$/.test(line) ? 'AUTH' : line.split(' ')[0];
        throw new Error(`SMTP ${what} ditolak (${r.code}): ${r.lines.join(' ').slice(0, 160)}`);
      }
      return r;
    },
    detach: () => socket.off('data', onData),
  };
}

/**
 * KEAMANAN (anti SSRF): host SMTP diisi Super Admin. Alamat metadata cloud / link-local /
 * 0.0.0.0 / multicast selalu ditolak; koneksi dibuat ke IP hasil resolusi yang sudah diperiksa
 * (mencegah DNS rebinding antara pemeriksaan & koneksi). Relay internal (IP privat) tetap boleh.
 */
export async function resolveHostAman(host) {
  const h = String(host ?? '').trim().replace(/^\[|\]$/g, '');
  if (!h || /[\s/@]/.test(h)) throw new Error('Host SMTP tidak valid');
  let addrs;
  try {
    addrs = net.isIP(h) ? [h] : (await dns.lookup(h, { all: true, verbatim: true })).map((a) => a.address);
  } catch {
    throw new Error(`SMTP: nama host "${h}" tidak dapat ditemukan`);
  }
  if (!addrs.length) throw new Error(`SMTP: nama host "${h}" tidak dapat ditemukan`);
  for (const ip of addrs) if (ipKind(ip) === 'terlarang') throw new Error(`SMTP: alamat ${ip} tidak diizinkan`);
  return addrs[0];
}

async function connect({ host, port, secure, tlsInsecure }) {
  const ip = await resolveHostAman(host);
  return new Promise((resolve, reject) => {
    // servername = nama host asli → SNI & verifikasi sertifikat tetap terhadap nama host.
    const opts = { host: ip, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: !tlsInsecure };
    const socket = secure ? tls.connect(opts) : net.connect({ host: ip, port });
    const t = setTimeout(() => {
      socket.destroy();
      reject(new Error('SMTP: tidak dapat terhubung (timeout)'));
    }, TIMEOUT_MS);
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      clearTimeout(t);
      resolve(socket);
    });
    socket.once('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

function upgradeTls(socket, { host, tlsInsecure }) {
  return new Promise((resolve, reject) => {
    // Batas waktu jabat tangan TLS (tanpa ini koneksi bisa menggantung selamanya).
    const t = setTimeout(() => {
      s.destroy();
      reject(new Error('SMTP: jabat tangan TLS (STARTTLS) melebihi batas waktu'));
    }, TIMEOUT_MS);
    const s = tls.connect({ socket, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: !tlsInsecure }, () => {
      clearTimeout(t);
      resolve(s);
    });
    s.once('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

/**
 * Kirim satu email teks.
 * @param {{ host:string, port?:number, secure?:boolean, user?:string, password?:string, from:string, tlsInsecure?:boolean }} cfg
 * @param {{ to:string, subject:string, text:string }} msg
 * @param {{ onlyVerify?: boolean }} [opts] onlyVerify=true → hanya uji koneksi & login lalu QUIT
 */
export async function sendMail(cfg, msg, opts = {}) {
  const port = Number(cfg.port || (cfg.secure ? 465 : 587));
  if (!cfg.host) throw new Error('Host SMTP belum diisi');
  if (!opts.onlyVerify) {
    for (const [k, v] of [['Penerima', msg.to], ['Pengirim', cfg.from], ['Subjek', msg.subject]]) assertHeaderSafe(k, v);
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(addr(msg.to))) throw new Error('Alamat email penerima tidak valid');
  }

  let socket = await connect({ host: cfg.host, port, secure: Boolean(cfg.secure), tlsInsecure: cfg.tlsInsecure });
  let s = wrap(socket);
  try {
    const greet = await s.read();
    if (greet.code !== 220) throw new Error(`SMTP: sapaan server tidak valid (${greet.code})`);
    const helo = os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'simrs.local';
    let ehlo = await s.cmd(`EHLO ${helo}`, [250]);

    if (!cfg.secure) {
      const canStartTls = ehlo.lines.some((l) => /STARTTLS/i.test(l));
      if (port === 587 && !canStartTls) throw new Error('SMTP port 587 wajib STARTTLS, tetapi server tidak menawarkannya');
      if (canStartTls) {
        await s.cmd('STARTTLS', [220]);
        s.detach();
        socket = await upgradeTls(socket, { host: cfg.host, tlsInsecure: cfg.tlsInsecure });
        s = wrap(socket);
        ehlo = await s.cmd(`EHLO ${helo}`, [250]);
      }
    }

    if (cfg.user) {
      await s.cmd('AUTH LOGIN', [334]);
      await s.cmd(Buffer.from(String(cfg.user)).toString('base64'), [334]);
      await s.cmd(Buffer.from(String(cfg.password ?? '')).toString('base64'), [235]);
    }
    if (opts.onlyVerify) {
      await s.cmd('QUIT', [221]).catch(() => {});
      return { ok: true };
    }

    await s.cmd(`MAIL FROM:<${addr(cfg.from)}>`, [250]);
    await s.cmd(`RCPT TO:<${addr(msg.to)}>`, [250, 251]);
    await s.cmd('DATA', [354]);
    const messageId = `<${crypto.randomUUID()}@${(addr(cfg.from).split('@')[1] ?? 'simrs.local').replace(/[^A-Za-z0-9.-]/g, '')}>`;
    const headers = [
      `From: ${cfg.from}`,
      `To: ${msg.to}`,
      `Subject: ${encodeWord(msg.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${messageId}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
    ].join(CRLF);
    socket.write(`${headers}${CRLF}${CRLF}${b64lines(msg.text)}`);
    await s.cmd('.', [250]);
    await s.cmd('QUIT', [221]).catch(() => {});
    return { ok: true, messageId };
  } finally {
    socket.destroy();
  }
}
