/**
 * PENERUSAN LOG KEAMANAN KE SIEM (N2-36, migrasi 721).
 *
 * Sumber peristiwa:
 *  1. securityLog() (middlewares/request-context.js): login gagal, 2FA, akses ditolak/401 beruntun,
 *     break-the-glass, paksa logout, reset 2FA, rantai audit rusak, unduh snapshot downtime,
 *     akses metrik ditolak, dst.
 *  2. (opsional, field "kirim_audit_akses") entri audit akses: LOGIN sukses, LOGOUT, dan perubahan
 *     entitas keamanan (pengguna, peran, integrasi, pengaturan, sesi, akses darurat, klien FHIR).
 *
 * Alur: peristiwa → MINIMISASI (whitelist field, tanpa data pasien; segmen path berisi ≥ 6 digit
 * disamarkan agar NIK/No. kartu di URL tidak ikut) → outbox `siem_antrian` (hanya bila integrasi
 * SIEM aktif) → pekerja `siem` (ber-kunci lintas instans, tiap 15 dtk, ≤ 200 item/putaran) →
 * dikirim sebagai:
 *   - SYSLOG_TLS : syslog RFC 5424 di atas TLS (RFC 5425, bawaan port 6514), framing octet-counting
 *   - SYSLOG_TCP : syslog RFC 5424 di atas TCP (RFC 6587 octet-counting, bawaan port 514) — mode
 *                  PROD hanya ke alamat jaringan lokal (tanpa enkripsi)
 *   - HTTP       : POST JSON {sumber, versi, events:[…]} ke webhook (Splunk HEC/Elastic/Wazuh/
 *                  Graylog HTTP input, dsb. lewat penyesuaian di sisi penerima), header
 *                  Authorization: Bearer <token> (opsional) dan X-Simrs-Signature:
 *                  sha256=HMAC_SHA256(secret, "<X-Simrs-Timestamp>.<body>") (opsional).
 * Gagal → coba ulang bertahap (1, 2, 4 … maks. 60 menit), GAGAL setelah 20 percobaan.
 *
 * ASUMSI (tidak ada spesifikasi SIEM nasional/BSSN yang mengikat format): pesan syslog memakai
 * facility 10 (security/authorization), APP-NAME = "simrs" (dapat diubah), MSGID = nama peristiwa,
 * STRUCTURED-DATA = "-" dan MSG = JSON ASCII (karakter non-ASCII di-escape \uXXXX sehingga tanpa
 * BOM tetap sah sebagai MSG-ANY). CA privat untuk TLS: env SIEM_CA_FILE (berkas PEM).
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';
import { INTEGRASI_DEF, getIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { INTEGRASI_LOKAL, assertUrlAman, ipKind } from '../../core/url-guard.js';
import { onAudit } from '../../core/audit.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { onSecurityLog } from '../../middlewares/request-context.js';

export const KODE = 'SIEM';

// ---- Registrasi integrasi (Konsol Super Admin → Integrasi) ----------------------------------
INTEGRASI_DEF[KODE] = {
  nama: 'SIEM — penerusan log keamanan',
  deskripsi:
    'Teruskan peristiwa keamanan (login gagal, akses ditolak, break-the-glass, dsb.) ke SIEM/SOC RS atau CSIRT: syslog RFC 5424 via TLS/TCP atau HTTP webhook. Tanpa data pasien. Protokol: SYSLOG_TLS | SYSLOG_TCP | HTTP.',
  kategori: 'KEAMANAN',
  fields: [
    { key: 'protokol', label: 'Protokol: SYSLOG_TLS | SYSLOG_TCP | HTTP', type: 'text', placeholder: 'SYSLOG_TLS' },
    { key: 'host', label: 'Host syslog (nama host / IP, tanpa port)', type: 'text', placeholder: 'siem.rs.local' },
    { key: 'port', label: 'Port syslog (TLS 6514 · TCP 514)', type: 'number', placeholder: '6514' },
    { key: 'url', label: 'URL webhook (protokol HTTP)', type: 'url', placeholder: 'https://siem.rs.local/ingest/simrs' },
    { key: 'app_name', label: 'APP-NAME syslog / nama sumber', type: 'text', placeholder: 'simrs' },
    { key: 'hostname', label: 'HOSTNAME syslog (kosong = nama server)', type: 'text' },
    { key: 'kirim_audit_akses', label: 'Ikut kirim login sukses/logout & perubahan akun, peran, integrasi', type: 'bool' },
    { key: 'tls_abaikan_sertifikat', label: 'TLS: abaikan validasi sertifikat (HANYA mode DEV)', type: 'bool' },
    { key: 'token', label: 'Token Bearer webhook (opsional)', type: 'password', rahasia: true },
    { key: 'hmac_secret', label: 'Secret tanda tangan HMAC webhook (opsional)', type: 'password', rahasia: true },
  ],
};
// SIEM/SOC lazimnya berada di jaringan internal RS.
INTEGRASI_LOKAL.add(KODE);

const PROTOKOL = new Set(['SYSLOG_TLS', 'SYSLOG_TCP', 'HTTP']);
const BATAS_WAKTU_MS = 10_000;
const MAKS_PERCOBAAN = 20;
const MAKS_PENDING = 50_000;
const BATCH = 200;
const FACILITY = 10; // security/authorization messages (RFC 5424 §6.2.1)

// ---- Minimisasi & format ----------------------------------------------------------------
/** Severity syslog per peristiwa (bawaan 5 = notice). */
export const TINGKAT_EVENT = {
  AUDIT_RUSAK: 2,
  SNAPSHOT_RUSAK: 3,
  LOGIN_GAGAL: 4,
  LOGIN_2FA_GAGAL: 4,
  BREAK_THE_GLASS: 4,
  '2FA_DINONAKTIFKAN': 4,
  METRIK_DITOLAK: 4,
  AKSES_ANOMALI: 4,
  AKSES_ADMIN_IP_DITOLAK: 4,
  LOGIN_ADMIN_IP_DITOLAK: 4,
  AKSES_DITOLAK: 5,
  TIDAK_TEROTENTIKASI: 5,
  PAKSA_LOGOUT: 5,
  RESET_2FA: 5,
  SNAPSHOT_DIUNDUH: 5,
  LOGIN_PERLU_2FA: 6,
  '2FA_DIAKTIFKAN': 6,
  AUDIT_LOGIN: 6,
  AUDIT_LOGOUT: 6,
};
export const tingkatEvent = (event) => TINGKAT_EVENT[event] ?? 5;

/** Field detail yang boleh diteruskan (selain field inti). */
const DETAIL_IZIN = ['username', 'code', 'target', 'snapshot_id', 'pasien_id', 'entitas', 'entitas_id', 'aksi'];

/** Samarkan segmen path yang memuat ≥ 6 digit berurutan (NIK, No. kartu, No. RM di URL). */
export function normalPath(p) {
  if (typeof p !== 'string') return null;
  return p
    .split('?')[0]
    .split('/')
    .map((s) => (/\d{6,}/.test(s) ? ':x' : s))
    .join('/')
    .slice(0, 200);
}

const skalar = (v) => (v == null ? null : typeof v === 'number' || typeof v === 'boolean' ? v : String(v).slice(0, 100));

/**
 * Bentuk payload SIEM yang sudah diminimalkan dari baris securityLog (fungsi murni).
 * Field di luar whitelist (no_rm, alasan bebas, pesan galat, dsb.) DIBUANG.
 */
export function minimalkan(line) {
  const out = {
    waktu: typeof line.t === 'string' ? line.t : new Date().toISOString(),
    event: String(line.event ?? 'TIDAK_DIKENAL').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 60),
    request_id: skalar(line.request_id),
    pengguna_id: skalar(line.pengguna_id),
    ip: skalar(line.ip),
    method: skalar(line.method),
    path: normalPath(line.path),
  };
  for (const k of DETAIL_IZIN) if (line[k] != null && typeof line[k] !== 'object') out[k] = skalar(line[k]);
  if (line.rusak && typeof line.rusak === 'object' && line.rusak.seq != null) out.rusak_seq = Number(line.rusak.seq);
  for (const k of Object.keys(out)) if (out[k] == null) delete out[k];
  return out;
}

/** JSON dengan karakter non-ASCII di-escape (aman sebagai MSG-ANY syslog). */
export function jsonAscii(obj) {
  return JSON.stringify(obj).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** PRINTUSASCII (33–126) dengan batas panjang; kosong → "-" (NILVALUE). */
export function tokenSyslog(v, maks) {
  const s = String(v ?? '')
    .replace(/[^\x21-\x7e]/g, '')
    .slice(0, maks);
  return s || '-';
}

/**
 * Satu pesan syslog RFC 5424 (tanpa framing).
 *   <PRI>1 TIMESTAMP HOSTNAME APP-NAME PROCID MSGID - MSG
 */
export function formatSyslog({ tingkat, waktuIso, hostname, appName, procId, msgId, msg }) {
  const pri = FACILITY * 8 + Math.min(7, Math.max(0, Number(tingkat) || 5));
  return `<${pri}>1 ${tokenSyslog(waktuIso, 32)} ${tokenSyslog(hostname, 255)} ${tokenSyslog(appName, 48)} ${tokenSyslog(procId, 128)} ${tokenSyslog(msgId, 32)} - ${msg}`;
}

/** Framing octet-counting (RFC 6587 §3.4.1 / RFC 5425 §4.3): "LEN SP MSG". */
export const bingkaiOktet = (pesan) => `${Buffer.byteLength(pesan, 'utf8')} ${pesan}`;

// ---- Antrian ----------------------------------------------------------------------------
let pendingCache = { n: 0, at: 0 };
async function pendingTerlalu() {
  if (Date.now() - pendingCache.at > 60_000) {
    const r = await queryOne("SELECT COUNT(*) AS n FROM siem_antrian WHERE status = 'PENDING'");
    pendingCache = { n: Number(r?.n ?? 0), at: Date.now() };
  }
  return pendingCache.n >= MAKS_PENDING;
}

let terakhirLog = 0;
function logSekali(pesan) {
  if (Date.now() - terakhirLog < 60_000) return;
  terakhirLog = Date.now();
  console.error(`[siem] ${pesan}`);
}

/** Masukkan satu peristiwa (sudah minimal) ke outbox bila SIEM aktif. @returns {Promise<boolean>} */
export async function antrikanPeristiwa(payload) {
  const cfg = await getIntegrasi(KODE);
  if (!cfg.aktif) return false;
  if (await pendingTerlalu()) {
    logSekali(`antrean penuh (≥ ${MAKS_PENDING} tertunda) — peristiwa ${payload.event} tidak diantrikan`);
    return false;
  }
  await query('INSERT INTO siem_antrian (waktu, waktu_iso, event, tingkat, payload) VALUES (NOW(3), ?, ?, ?, ?)', [
    String(payload.waktu).slice(0, 30),
    payload.event,
    tingkatEvent(payload.event),
    JSON.stringify(payload),
  ]);
  return true;
}

onSecurityLog((line) => {
  void antrikanPeristiwa(minimalkan(line)).catch((err) => {
    if (err.code !== 'ER_NO_SUCH_TABLE') logSekali(`gagal mengantrikan: ${err.message}`);
  });
});

/** Entitas audit yang relevan keamanan (diteruskan bila kirim_audit_akses dicentang). */
export const ENTITAS_AUDIT_KEAMANAN = new Set(['peran', 'integrasi', 'pengaturan', 'sesi', 'akses_darurat', 'fhir_klien', 'klien_fhir', 'pengguna_2fa']);
export function auditRelevan({ aksi, entitas }) {
  if (aksi === 'LOGIN_GAGAL') return false; // sudah lewat securityLog
  if (aksi === 'LOGIN' || aksi === 'LOGOUT') return true;
  return entitas === 'pengguna' || ENTITAS_AUDIT_KEAMANAN.has(entitas);
}

onAudit(async (req, entry) => {
  if (!auditRelevan(entry)) return;
  const cfg = await getIntegrasi(KODE);
  if (!cfg.aktif || cfg.konfigurasi.kirim_audit_akses !== true) return;
  await antrikanPeristiwa(
    minimalkan({
      t: new Date().toISOString(),
      event: `AUDIT_${entry.aksi}`,
      request_id: req?.id,
      pengguna_id: req?.user?.id ?? null,
      ip: req?.ip,
      method: req?.method,
      path: req?.originalUrl,
      aksi: entry.aksi,
      entitas: entry.entitas,
      entitas_id: entry.entitasId,
    }),
  ).catch((err) => {
    if (err.code !== 'ER_NO_SUCH_TABLE') logSekali(`gagal mengantrikan audit: ${err.message}`);
  });
});

// ---- Pengiriman -------------------------------------------------------------------------
/** Validasi & normalisasi konfigurasi (lempar Error berpesan jelas). */
export async function siapkanKonfigurasi(cfg) {
  const k = cfg.konfigurasi ?? {};
  const protokol = String(k.protokol || 'SYSLOG_TLS').trim().toUpperCase();
  if (!PROTOKOL.has(protokol)) throw new Error(`Protokol "${k.protokol}" tidak dikenal — isi SYSLOG_TLS, SYSLOG_TCP, atau HTTP`);
  const appName = tokenSyslog(k.app_name || 'simrs', 48);
  const hostname = tokenSyslog(k.hostname || os.hostname(), 255);
  if (protokol === 'HTTP') {
    if (!k.url) throw new Error('URL webhook belum diisi');
    await assertUrlAman(k.url, { label: 'URL webhook SIEM', mode: cfg.mode, izinkanPrivat: true });
    return { protokol, url: String(k.url), appName, hostname, token: cfg.rahasia?.token || null, hmac: cfg.rahasia?.hmac_secret || null };
  }
  const host = String(k.host ?? '').trim();
  if (!host) throw new Error('Host syslog belum diisi');
  if (!/^[A-Za-z0-9.-]+$|^\[?[0-9A-Fa-f:.]+\]?$/.test(host)) throw new Error('Host syslog: isi nama host atau alamat IP saja');
  const bersih = host.replace(/^\[|\]$/g, '');
  const port = Number(k.port) || (protokol === 'SYSLOG_TLS' ? 6514 : 514);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port syslog harus 1–65535');
  // KEAMANAN (anti SSRF): tolak metadata/link-local; host privat diizinkan (SIEM internal).
  await assertUrlAman(`https://${bersih.includes(':') ? `[${bersih}]` : bersih}`, { label: 'Host syslog', mode: cfg.mode, izinkanPrivat: true });
  if (protokol === 'SYSLOG_TCP' && cfg.mode === 'PROD') {
    let ips = [bersih];
    if (!net.isIP(bersih)) {
      const dns = await import('node:dns/promises');
      ips = (await dns.lookup(bersih, { all: true })).map((x) => x.address);
    }
    for (const ip of ips) {
      if (ipKind(ip) !== 'privat') throw new Error('SYSLOG_TCP (tanpa enkripsi) pada mode PROD hanya ke alamat jaringan lokal — gunakan SYSLOG_TLS');
    }
  }
  const abaikan = k.tls_abaikan_sertifikat === true;
  if (abaikan && cfg.mode === 'PROD') throw new Error('Validasi sertifikat TLS tidak boleh diabaikan pada mode PROD');
  let ca;
  if (protokol === 'SYSLOG_TLS' && process.env.SIEM_CA_FILE) {
    try {
      ca = fs.readFileSync(process.env.SIEM_CA_FILE, 'utf8');
    } catch {
      throw new Error('SIEM_CA_FILE tidak dapat dibaca');
    }
  }
  return { protokol, host: bersih, port, appName, hostname, abaikan, ca };
}

/** Kirim sekumpulan pesan syslog (sudah diformat) dalam satu koneksi TCP/TLS. */
export function kirimSyslog(k, pesan) {
  return new Promise((resolve, reject) => {
    let selesai = false;
    const akhiri = (err) => {
      if (selesai) return;
      selesai = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolve(pesan.length);
    };
    const opsi = { host: k.host, port: k.port };
    const sock =
      k.protokol === 'SYSLOG_TLS'
        ? tls.connect({ ...opsi, servername: net.isIP(k.host) ? undefined : k.host, rejectUnauthorized: !k.abaikan, ca: k.ca, minVersion: 'TLSv1.2' })
        : net.connect(opsi);
    const timer = setTimeout(() => akhiri(new Error(`Tidak ada jawaban dari ${k.host}:${k.port} dalam ${BATAS_WAKTU_MS} ms`)), BATAS_WAKTU_MS);
    sock.once('error', (err) => akhiri(err));
    sock.once(k.protokol === 'SYSLOG_TLS' ? 'secureConnect' : 'connect', () => {
      sock.end(pesan.map(bingkaiOktet).join(''), 'utf8', () => akhiri(null));
    });
  });
}

/** Kirim sekumpulan peristiwa ke webhook HTTP. */
export async function kirimHttp(k, events) {
  const body = JSON.stringify({ sumber: k.appName, host: k.hostname, versi: 1, events });
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'SIMRS-SIEM/1', 'X-Simrs-Timestamp': ts };
  if (k.token) headers.Authorization = `Bearer ${k.token}`;
  if (k.hmac) headers['X-Simrs-Signature'] = `sha256=${crypto.createHmac('sha256', k.hmac).update(`${ts}.${body}`).digest('hex')}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), BATAS_WAKTU_MS);
  try {
    const res = await fetch(k.url, { method: 'POST', headers, body, signal: ctrl.signal, redirect: 'error' });
    if (!res.ok) throw new Error(`Webhook SIEM menjawab HTTP ${res.status}`);
    await res.arrayBuffer().catch(() => null);
    return events.length;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Webhook SIEM tidak menjawab dalam ${BATAS_WAKTU_MS} ms`);
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/** Kirim baris antrean (payload JSON + metadata) sesuai protokol. */
async function kirimBaris(k, rows) {
  const events = rows.map((r) => ({ ...(typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload), tingkat: Number(r.tingkat), id: Number(r.id) }));
  if (k.protokol === 'HTTP') return kirimHttp(k, events);
  return kirimSyslog(
    k,
    events.map((e) => formatSyslog({ tingkat: e.tingkat, waktuIso: e.waktu, hostname: k.hostname, appName: k.appName, procId: process.pid, msgId: e.event, msg: jsonAscii(e) })),
  );
}

let bersihTerakhir = 0;

/** Satu putaran pekerja: kirim ≤ BATCH item jatuh tempo. Dipanggil di bawah kunci `siem`. */
export async function prosesSiem(limit = BATCH) {
  const cfg = await getIntegrasi(KODE);
  if (Date.now() - bersihTerakhir > 3600_000) {
    bersihTerakhir = Date.now();
    await query("DELETE FROM siem_antrian WHERE status = 'TERKIRIM' AND updated_at < NOW() - INTERVAL 7 DAY LIMIT 5000");
    await query("DELETE FROM siem_antrian WHERE status = 'GAGAL' AND updated_at < NOW() - INTERVAL 30 DAY LIMIT 5000");
  }
  if (!cfg.aktif) return { terkirim: 0 };
  await query("UPDATE siem_antrian SET status = 'PENDING' WHERE status = 'PROSES' AND updated_at < NOW() - INTERVAL 10 MINUTE");
  const rows = await query("SELECT id, tingkat, payload, percobaan FROM siem_antrian WHERE status = 'PENDING' AND next_attempt_at <= NOW() ORDER BY id LIMIT ?", [limit]);
  if (!rows.length) return { terkirim: 0 };
  const ids = rows.map((r) => r.id);
  await query("UPDATE siem_antrian SET status = 'PROSES' WHERE id IN (?) AND status = 'PENDING'", [ids]);
  const mulai = Date.now();
  try {
    const k = await siapkanKonfigurasi(cfg);
    await kirimBaris(k, rows);
    await query("UPDATE siem_antrian SET status = 'TERKIRIM', terkirim_at = NOW(), last_error = NULL, percobaan = percobaan + 1 WHERE id IN (?)", [ids]);
    return { terkirim: rows.length };
  } catch (err) {
    const pesan = String(err.message ?? err).slice(0, 500);
    // Backoff per baris: 2^percobaan menit (maks. 60), GAGAL setelah MAKS_PERCOBAAN.
    await query(
      `UPDATE siem_antrian SET percobaan = percobaan + 1, last_error = ?,
              status = IF(percobaan >= ?, 'GAGAL', 'PENDING'),
              next_attempt_at = NOW() + INTERVAL LEAST(POW(2, LEAST(percobaan - 1, 6)), 60) MINUTE
        WHERE id IN (?)`,
      [pesan, MAKS_PERCOBAAN, ids],
    );
    await logIntegrasi({ kode: KODE, method: 'KIRIM', endpoint: String(cfg.konfigurasi?.protokol ?? 'SYSLOG_TLS'), kodeRespon: 'GAGAL', pesan, durasiMs: Date.now() - mulai });
    throw new Error(`Pengiriman SIEM gagal: ${pesan}`);
  }
}

// Uji koneksi dari Konsol → Integrasi: kirim satu peristiwa SIEM_UJI langsung (tanpa antrean).
registerTester(KODE, async (cfg) => {
  const k = await siapkanKonfigurasi(cfg);
  const e = { waktu: new Date().toISOString(), event: 'SIEM_UJI', tingkat: 6, id: 0, pesan: 'Uji koneksi dari Konsol Super Admin SIMRS' };
  if (k.protokol === 'HTTP') await kirimHttp(k, [e]);
  else await kirimSyslog(k, [formatSyslog({ tingkat: 6, waktuIso: e.waktu, hostname: k.hostname, appName: k.appName, procId: process.pid, msgId: e.event, msg: jsonAscii(e) })]);
  return { ok: true, pesan: `Peristiwa uji terkirim via ${k.protokol} ke ${k.protokol === 'HTTP' ? new URL(k.url).host : `${k.host}:${k.port}`}` };
});

if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('siem', 15_000, () => prosesSiem());
