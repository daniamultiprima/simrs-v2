/**
 * OBSERVABILITAS (N2-33): cek kesehatan mendalam, endpoint metrik Prometheus terlindungi,
 * dan ringkasan antrean integrasi / pekerja latar.
 *
 *   GET /health          (sudah ada) hidup — tanpa cek DB, untuk liveness probe
 *   GET /health/live     alias liveness
 *   GET /health/ready    siap melayani: DB menjawab ≤ 3 dtk (+ adapter Redis tersambung bila
 *                        dipakai) → 200, selain itu 503. Tanpa data sensitif.
 *   GET /metrics         format teks Prometheus. NONAKTIF (404) sampai dikonfigurasi:
 *                          METRICS_TOKEN=<acak ≥ 24 karakter>   → header Authorization: Bearer <token>
 *                          METRICS_IZIN_IP=10.0.0.5,10.1.0.0/16 → alamat TCP pengakses (bukan
 *                                                                  X-Forwarded-For) harus cocok
 *                        Bila keduanya diisi, salah satu cukup. Scrape langsung ke port backend
 *                        (bukan lewat Next.js/reverse proxy publik).
 *
 * Antrean yang dipantau (umur tertua = sejak item JATUH TEMPO tetapi belum diproses — ukuran
 * "macet", bukan sekadar lama menunggu jadwal coba ulang):
 *   satusehat, bpjs_antrean (TaskID), notifikasi (WA/email), hl7_keluar, siem.
 */
import crypto from 'node:crypto';
import net from 'node:net';
import { pool, query, queryOne } from '../db/pool.js';
import { daftarkanKolektor, middlewareMetrik, renderMetrik } from './metrik.js';
import { statusPekerjaDb } from './pekerja.js';
import { getIntegrasi } from './integrasi.js';
import { securityLog } from '../middlewares/request-context.js';

export { middlewareMetrik };

// ---- Antrean ---------------------------------------------------------------------------------
/**
 * Definisi antrean: SQL mengembalikan { tertunda, tertua_detik, gagal_24j }.
 * `integrasi` = kode integrasi yang harus aktif agar antrean dinilai alert (antrean menumpuk
 * wajar bila integrasinya memang belum diaktifkan).
 */
const ADA_KODE_BOOKING = `(EXISTS (SELECT 1 FROM antrean a WHERE a.id = kw.antrean_id AND a.kode_booking IS NOT NULL)
     OR EXISTS (SELECT 1 FROM antrean ak WHERE ak.kunjungan_id = kw.kunjungan_id AND ak.kode_booking IS NOT NULL))`;
export const ANTREAN = [
  {
    kode: 'satusehat',
    label: 'SATUSEHAT',
    integrasi: ['SATUSEHAT'],
    sql: `SELECT (SELECT COUNT(*) FROM satusehat_antrian WHERE status IN ('PENDING','PROSES')) AS tertunda,
                 (SELECT TIMESTAMPDIFF(SECOND, MIN(next_attempt_at), NOW()) FROM satusehat_antrian WHERE status = 'PENDING' AND next_attempt_at <= NOW()) AS tertua_detik,
                 (SELECT COUNT(*) FROM satusehat_antrian WHERE status = 'GAGAL' AND updated_at >= NOW() - INTERVAL 1 DAY) AS gagal_24j`,
  },
  {
    kode: 'bpjs_antrean',
    label: 'BPJS Antrean (TaskID)',
    integrasi: ['BPJS_ANTREAN'],
    // Hanya TaskID yang memang dikirim pekerja (punya kode booking — sama dengan bpjs.antrean.js#prosesAntreanTask).
    // Tanpa syarat ini, kunjungan yang tidak dilaporkan (telekonsultasi, dibuat sebelum integrasi aktif) terhitung "macet".
    sql: `SELECT (SELECT COUNT(*) FROM kunjungan_waktu kw WHERE kw.terkirim_bpjs = 0 AND kw.waktu >= NOW() - INTERVAL 3 DAY AND kw.percobaan < 10 AND ${ADA_KODE_BOOKING}) AS tertunda,
                 (SELECT TIMESTAMPDIFF(SECOND, MIN(kw.waktu), NOW()) FROM kunjungan_waktu kw WHERE kw.terkirim_bpjs = 0 AND kw.waktu >= NOW() - INTERVAL 3 DAY AND kw.percobaan < 10 AND ${ADA_KODE_BOOKING}) AS tertua_detik,
                 (SELECT COUNT(*) FROM kunjungan_waktu kw WHERE kw.terkirim_bpjs = 0 AND kw.waktu >= NOW() - INTERVAL 1 DAY AND kw.percobaan >= 10) AS gagal_24j`,
  },
  {
    kode: 'notifikasi',
    label: 'Notifikasi WA/Email',
    integrasi: ['SMTP', 'WHATSAPP', 'WHATSAPP_CLOUD'],
    sql: `SELECT (SELECT COUNT(*) FROM notifikasi_antrian WHERE status = 'PENDING') AS tertunda,
                 (SELECT TIMESTAMPDIFF(SECOND, MIN(kirim_setelah), NOW()) FROM notifikasi_antrian WHERE status = 'PENDING' AND kirim_setelah <= NOW()) AS tertua_detik,
                 (SELECT COUNT(*) FROM notifikasi_antrian WHERE status = 'GAGAL' AND created_at >= NOW() - INTERVAL 1 DAY) AS gagal_24j`,
  },
  {
    kode: 'hl7_keluar',
    label: 'HL7 keluar (LIS/RIS)',
    integrasi: ['HL7_GATEWAY'],
    sql: `SELECT (SELECT COUNT(*) FROM hl7_pesan WHERE arah = 'KELUAR' AND status IN ('PENDING','PROSES')) AS tertunda,
                 (SELECT TIMESTAMPDIFF(SECOND, MIN(next_attempt_at), NOW()) FROM hl7_pesan WHERE arah = 'KELUAR' AND status = 'PENDING' AND next_attempt_at <= NOW()) AS tertua_detik,
                 (SELECT COUNT(*) FROM hl7_pesan WHERE arah = 'KELUAR' AND status IN ('GAGAL','DITOLAK') AND created_at >= NOW() - INTERVAL 1 DAY) AS gagal_24j`,
  },
  {
    kode: 'siem',
    label: 'Penerusan log SIEM',
    integrasi: ['SIEM'],
    sql: `SELECT (SELECT COUNT(*) FROM siem_antrian WHERE status = 'PENDING') AS tertunda,
                 (SELECT TIMESTAMPDIFF(SECOND, MIN(next_attempt_at), NOW()) FROM siem_antrian WHERE status = 'PENDING' AND next_attempt_at <= NOW()) AS tertua_detik,
                 (SELECT COUNT(*) FROM siem_antrian WHERE status = 'GAGAL' AND updated_at >= NOW() - INTERVAL 1 DAY) AS gagal_24j`,
  },
];

const TTL_ANTREAN_MS = 30_000;
let cacheAntrean = null;
let memuatAntrean = null;

/**
 * Ringkasan semua antrean (cache 30 dtk, single-flight — aman di-scrape sering).
 * Antrean yang tabelnya belum ada (migrasi belum jalan) → tersedia=false.
 */
export async function ringkasanAntrean({ segar = false } = {}) {
  if (!segar && cacheAntrean && Date.now() - cacheAntrean.at < TTL_ANTREAN_MS) return cacheAntrean.data;
  memuatAntrean ??= (async () => {
    const data = [];
    for (const a of ANTREAN) {
      let aktif = false;
      for (const k of a.integrasi) {
        try {
          if ((await getIntegrasi(k)).aktif) aktif = true;
        } catch {
          /* integrasi tidak terbaca → dianggap nonaktif */
        }
      }
      try {
        const r = await queryOne(a.sql);
        data.push({
          kode: a.kode,
          label: a.label,
          tersedia: true,
          integrasi_aktif: aktif,
          tertunda: Number(r?.tertunda ?? 0),
          tertua_detik: r?.tertua_detik == null ? 0 : Math.max(0, Number(r.tertua_detik)),
          gagal_24j: Number(r?.gagal_24j ?? 0),
        });
      } catch (err) {
        data.push({ kode: a.kode, label: a.label, tersedia: false, integrasi_aktif: aktif, galat: err.code === 'ER_NO_SUCH_TABLE' ? 'Tabel belum ada' : 'Gagal dibaca' });
      }
    }
    cacheAntrean = { at: Date.now(), data };
    return data;
  })().finally(() => {
    memuatAntrean = null;
  });
  return memuatAntrean;
}

// ---- Kesiapan ----------------------------------------------------------------------------
const BATAS_PING_MS = 3_000;

/** Ping DB dengan batas waktu. */
export async function pingDb() {
  const mulai = Date.now();
  let timer;
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error(`DB tidak menjawab dalam ${BATAS_PING_MS} ms`)), BATAS_PING_MS);
      }),
    ]);
    return { ok: true, ms: Date.now() - mulai };
  } catch (err) {
    return { ok: false, ms: Date.now() - mulai, galat: err.code ?? 'DB_GAGAL' };
  } finally {
    clearTimeout(timer);
  }
}

/** Status kesiapan untuk /health/ready (tanpa detail sensitif). */
export async function statusKesiapan() {
  const db = await pingDb();
  const { statusAdapter } = await import('../realtime/adapter.js');
  const adapter = statusAdapter();
  // Siap = database menjawab. Redis (adapter realtime) terputus TIDAK membuat instans "tidak siap":
  // API tetap melayani, hanya siaran realtime lintas instans yang terganggu (status "terganggu") —
  // bila dijadikan syarat, Redis mati akan mengeluarkan SEMUA instans dari load balancer.
  const realtimeOk = adapter.jenis === 'memori' || adapter.terhubung;
  return {
    status: !db.ok ? 'tidak_siap' : realtimeOk ? 'siap' : 'terganggu',
    time: new Date().toISOString(),
    cek: {
      database: { ok: db.ok, ms: db.ms, ...(db.ok ? {} : { galat: db.galat }) },
      realtime: { adapter: adapter.jenis, ok: realtimeOk },
    },
  };
}

// ---- Proteksi /metrics -------------------------------------------------------------------
/** Konfigurasi akses metrik dari env (fungsi murni — diuji). */
export function konfigurasiMetrik(e = process.env) {
  const token = String(e.METRICS_TOKEN ?? '').trim();
  if (token && token.length < 24) throw new Error('METRICS_TOKEN minimal 24 karakter acak');
  const daftar = String(e.METRICS_IZIN_IP ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const blok = new net.BlockList();
  for (const d of daftar) {
    const [ip, pre] = d.split('/');
    const tipe = net.isIPv4(ip) ? 'ipv4' : net.isIPv6(ip) ? 'ipv6' : null;
    if (!tipe) throw new Error(`METRICS_IZIN_IP: "${d}" bukan alamat IP/CIDR`);
    if (pre == null) blok.addAddress(ip, tipe);
    else {
      const p = Number(pre);
      if (!Number.isInteger(p) || p < 0 || p > (tipe === 'ipv4' ? 32 : 128)) throw new Error(`METRICS_IZIN_IP: prefiks "${d}" tidak valid`);
      blok.addSubnet(ip, p, tipe);
    }
  }
  return { aktif: Boolean(token || daftar.length), token: token || null, adaIp: daftar.length > 0, blok };
}

/** Apakah alamat TCP termasuk daftar izin (IPv4-mapped IPv6 dinormalkan). */
export function ipDiizinkan(cfg, alamat) {
  if (!cfg.adaIp || !alamat) return false;
  let a = String(alamat);
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (m) a = m[1];
  const tipe = net.isIPv4(a) ? 'ipv4' : net.isIPv6(a) ? 'ipv6' : null;
  return tipe ? cfg.blok.check(a, tipe) : false;
}

function tokenCocok(cfg, header) {
  if (!cfg.token) return false;
  const m = /^Bearer\s+(.+)$/i.exec(String(header ?? ''));
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1].trim()).digest();
  const b = crypto.createHash('sha256').update(cfg.token).digest();
  return crypto.timingSafeEqual(a, b);
}

let cfgMetrik = null;
function ambilCfgMetrik() {
  if (!cfgMetrik) {
    try {
      cfgMetrik = konfigurasiMetrik();
    } catch (err) {
      console.error(`❌ Konfigurasi metrik tidak valid: ${err.message} — /metrics dinonaktifkan`);
      cfgMetrik = { aktif: false, token: null, adaIp: false, blok: new net.BlockList() };
    }
  }
  return cfgMetrik;
}

/** Pasang rute /health/live, /health/ready, /metrics pada app Express. */
export function pasangRuteObservabilitas(app) {
  app.get('/health/live', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
  app.get('/health/ready', async (_req, res) => {
    const s = await statusKesiapan();
    res.set('Cache-Control', 'no-store');
    res.status(s.status === 'tidak_siap' ? 503 : 200).json(s);
  });
  app.get('/metrics', async (req, res) => {
    const cfg = ambilCfgMetrik();
    res.set('Cache-Control', 'no-store');
    if (!cfg.aktif) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Endpoint metrik belum diaktifkan (METRICS_TOKEN / METRICS_IZIN_IP)' } });
    // KEAMANAN: alamat TCP asli, BUKAN req.ip (X-Forwarded-For bisa dipalsukan klien langsung).
    const bolehIp = ipDiizinkan(cfg, req.socket?.remoteAddress);
    if (!bolehIp && !tokenCocok(cfg, req.get('authorization'))) {
      securityLog('METRIK_DITOLAK', req, {}, { throttleKey: `metrik:${req.socket?.remoteAddress}` });
      if (cfg.token) res.set('WWW-Authenticate', 'Bearer realm="metrics"');
      return res.status(cfg.token ? 401 : 403).json({ success: false, error: { code: cfg.token ? 'UNAUTHORIZED' : 'FORBIDDEN', message: 'Akses metrik ditolak' } });
    }
    res.type('text/plain; version=0.0.4; charset=utf-8').send(await renderMetrik());
  });
}

// ---- Kolektor tambahan -------------------------------------------------------------------
daftarkanKolektor(async () => {
  const data = await ringkasanAntrean();
  const ada = data.filter((a) => a.tersedia);
  return [
    { nama: 'simrs_antrean_tertunda', tipe: 'gauge', bantuan: 'Item antrean integrasi yang belum terkirim', sampel: ada.map((a) => ({ labels: { antrean: a.kode }, nilai: a.tertunda })) },
    {
      nama: 'simrs_antrean_umur_tertua_detik',
      tipe: 'gauge',
      bantuan: 'Umur item jatuh tempo tertua yang belum diproses (detik) — ukuran antrean macet',
      sampel: ada.map((a) => ({ labels: { antrean: a.kode }, nilai: a.tertua_detik })),
    },
    { nama: 'simrs_antrean_gagal_24j', tipe: 'gauge', bantuan: 'Item antrean berstatus gagal permanen dalam 24 jam', sampel: ada.map((a) => ({ labels: { antrean: a.kode }, nilai: a.gagal_24j })) },
    { nama: 'simrs_integrasi_aktif', tipe: 'gauge', bantuan: 'Integrasi pemilik antrean aktif (1) atau tidak (0)', sampel: data.map((a) => ({ labels: { antrean: a.kode }, nilai: a.integrasi_aktif ? 1 : 0 })) },
  ];
});

daftarkanKolektor(async () => {
  let rows = [];
  try {
    rows = await statusPekerjaDb();
  } catch (err) {
    if (err.code === 'ER_NO_SUCH_TABLE') return [];
    throw err;
  }
  return [
    {
      nama: 'simrs_pekerja_terakhir_sukses_timestamp_seconds',
      tipe: 'gauge',
      bantuan: 'Waktu (epoch detik) putaran pekerja latar terakhir yang sukses (lintas instans)',
      sampel: rows.map((r) => ({ labels: { pekerja: r.nama }, nilai: Number(r.sukses_epoch ?? 0) })),
    },
    { nama: 'simrs_pekerja_gagal_beruntun', tipe: 'gauge', bantuan: 'Putaran pekerja yang gagal berturut-turut', sampel: rows.map((r) => ({ labels: { pekerja: r.nama }, nilai: Number(r.gagal_beruntun) })) },
    { nama: 'simrs_pekerja_durasi_detik', tipe: 'gauge', bantuan: 'Durasi putaran pekerja terakhir (detik)', sampel: rows.map((r) => ({ labels: { pekerja: r.nama }, nilai: Number(r.durasi_ms ?? 0) / 1000 })) },
    { nama: 'simrs_pekerja_interval_detik', tipe: 'gauge', bantuan: 'Jadwal putaran pekerja (detik)', sampel: rows.filter((r) => r.interval_detik).map((r) => ({ labels: { pekerja: r.nama }, nilai: Number(r.interval_detik) })) },
  ];
});

daftarkanKolektor(async () => {
  const db = await pingDb();
  const { getIo } = await import('../realtime/socket.js');
  const { statusAdapter } = await import('../realtime/adapter.js');
  const io = getIo();
  const ad = statusAdapter();
  let alert = [];
  try {
    alert = await query("SELECT kode, tingkat FROM observabilitas_alert WHERE status = 'AKTIF'");
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
  }
  return [
    { nama: 'simrs_db_up', tipe: 'gauge', bantuan: 'Database menjawab ping (1/0)', sampel: [{ nilai: db.ok ? 1 : 0 }] },
    { nama: 'simrs_db_ping_detik', tipe: 'gauge', bantuan: 'Latensi ping database (detik)', sampel: [{ nilai: db.ms / 1000 }] },
    { nama: 'simrs_socketio_koneksi', tipe: 'gauge', bantuan: 'Koneksi Socket.IO di instans ini', sampel: [{ nilai: io ? io.of('/').sockets.size : 0 }] },
    { nama: 'simrs_socketio_adapter_terhubung', tipe: 'gauge', bantuan: 'Adapter realtime terhubung (memori selalu 1)', sampel: [{ labels: { adapter: ad.jenis }, nilai: ad.terhubung ? 1 : 0 }] },
    { nama: 'simrs_alert_aktif', tipe: 'gauge', bantuan: 'Alert observabilitas yang sedang aktif', sampel: alert.map((a) => ({ labels: { kode: a.kode, tingkat: a.tingkat }, nilai: 1 })) },
  ];
});
