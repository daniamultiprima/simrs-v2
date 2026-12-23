/**
 * WHATSAPP "SCAN QR" — GATEWAY TERTANAM (Baileys, TIDAK RESMI).
 *
 * Super Admin cukup menekan "Hubungkan" di Konsol → Integrasi lalu memindai QR dari WhatsApp di HP
 * (Perangkat tertaut → Tautkan perangkat). SIMRS lalu tampil sebagai "perangkat tertaut" nomor tsb dan
 * dapat mengirim/menerima pesan tanpa pihak ketiga.
 *
 * PERINGATAN: Baileys (@whiskeysockets/baileys) memakai protokol WhatsApp Web yang TIDAK resmi. WhatsApp
 * dapat memblokir nomor yang dipakai (terutama bila mengirim massal / ke nomor yang tidak menyimpan
 * kontak RS). Pakai nomor khusus RS; untuk produksi utamakan Cloud API resmi (wa-cloud.js).
 *
 * Siklus hidup (satu soket per proses — singleton):
 *   start()   → muat sesi (useMultiFileAuthState di folder sesi) → soket → QR (MENUNGGU_SCAN) / TERHUBUNG
 *   stop()    → tutup soket, sesi TETAP disimpan (mis. integrasi dinonaktifkan / server mati)
 *   logout()  → keluarkan perangkat tertaut dari WhatsApp + hapus folder sesi (wajib pindai ulang)
 *   status()  → { status, qr, qr_kedaluwarsa_at, nomor (tersamar), nama, terhubung_at, galat }
 * Putus sementara → sambung ulang dengan backoff eksponensial (2 dtk … 5 mnt). Logout dari HP (401) /
 * sesi rusak → folder sesi dihapus, status TERPUTUS (Super Admin memindai ulang).
 *
 * Folder sesi: env WA_BAILEYS_DIR, bawaan <UPLOAD_DIR>/../wa-baileys (mode 0700, di-.gitignore). Isinya
 * kunci enkripsi perangkat tertaut — SETARA PASSWORD WhatsApp RS; jangan disalin / di-commit.
 * Matikan per instans dengan env WA_BAILEYS=0 (mis. instans API kedua — satu sesi hanya boleh dipakai satu
 * proses; dua proses dengan sesi sama saling menendang, DisconnectReason 440 connectionReplaced).
 *
 * Isi pesan tidak pernah dicatat ke log (data kesehatan) — hanya tujuan tersamar & status.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { getIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { waId } from './wa-cloud.js';

export const KODE_BAILEYS = 'WHATSAPP_BAILEYS';
export const PROVIDER_BAILEYS = 'WA_BAILEYS';
export const PESAN_BELUM_TERHUBUNG = 'WhatsApp (scan QR) belum terhubung — minta Super Admin memindai QR';
export const JEDA_BAWAAN_MS = 3000;
export const MAKS_PER_MENIT_BAWAAN = 20;
const MAKS_MENUNGGU = 50; // pesan menunggu giliran di pembatas laju; lebih dari ini → coba lagi nanti
const BATAS_TEKS = 4096;

/** Galat dengan penanda permanen (sama dengan konvensi pekerja antrean notifikasi). */
const galat = (pesan, permanen = false) => Object.assign(new Error(pesan), { permanen });

// =============================================================================
// FUNGSI MURNI (diuji tanpa jaringan — tests/wa-baileys.test.js)
// =============================================================================
/** Folder sesi perangkat tertaut. */
export function folderSesi() {
  const d = String(process.env.WA_BAILEYS_DIR ?? '').trim();
  return d ? path.resolve(d) : path.resolve(env.UPLOAD_DIR, '..', 'wa-baileys');
}

/** Instans ini boleh menjalankan Baileys (env WA_BAILEYS=0 mematikannya). */
export const diizinkanInstans = () => String(process.env.WA_BAILEYS ?? '').trim() !== '0';

/** No HP (format apa pun) → JID personal "6281234567890@s.whatsapp.net"; tidak valid → null. */
export function jidDariTelepon(tujuan) {
  const wa = waId(tujuan);
  return wa && wa.length >= 9 && wa.length <= 15 ? `${wa}@s.whatsapp.net` : null;
}

/** Nomor akun tertaut tersamar: "6281234567890:12@s.whatsapp.net" → "+62812****890". */
export function samarkanJid(jid) {
  const d = String(jid ?? '').split('@')[0].split(':')[0].replace(/\D/g, '');
  if (!d) return null;
  return d.length > 8 ? `+${d.slice(0, 5)}****${d.slice(-3)}` : '+****';
}

/** Konfigurasi laju dari integrasi (dijepit ke rentang aman). */
export function konfigLaju(konfigurasi = {}) {
  const jeda = Number(konfigurasi?.jeda_kirim_ms);
  const maks = Number(konfigurasi?.maks_per_menit);
  return {
    jedaMs: Number.isFinite(jeda) && konfigurasi?.jeda_kirim_ms !== '' && konfigurasi?.jeda_kirim_ms !== null ? Math.min(Math.max(Math.round(jeda), 0), 60_000) : JEDA_BAWAAN_MS,
    maksPerMenit: Number.isFinite(maks) && maks > 0 ? Math.min(Math.round(maks), 120) : MAKS_PER_MENIT_BAWAAN,
  };
}

/**
 * Pembatas laju dalam proses: pesan dikirim BERURUTAN, berjarak ≥ jedaMs, dan ≤ maksPerMenit dalam
 * jendela geser 60 detik (mengurangi risiko nomor diblokir). `now`/`tidur` dapat diganti untuk uji.
 * @returns {{ jadwalkan: <T>(fn: () => Promise<T>, laju: { jedaMs:number, maksPerMenit:number }) => Promise<T>, menunggu: () => number }}
 */
export function buatPembatas({ now = Date.now, tidur = (ms) => new Promise((r) => setTimeout(r, ms)), maksMenunggu = MAKS_MENUNGGU } = {}) {
  let rantai = Promise.resolve();
  let terakhir = -Infinity;
  let antre = 0;
  const riwayat = [];
  function jadwalkan(fn, { jedaMs, maksPerMenit }) {
    if (antre >= maksMenunggu) return Promise.reject(galat('Antrean kirim WhatsApp (scan QR) penuh — dicoba lagi nanti'));
    antre += 1;
    const jalan = async () => {
      try {
        for (;;) {
          const t = now();
          while (riwayat.length && riwayat[0] <= t - 60_000) riwayat.shift();
          let tunggu = terakhir + jedaMs - t;
          if (maksPerMenit > 0 && riwayat.length >= maksPerMenit) tunggu = Math.max(tunggu, riwayat[0] + 60_000 - t);
          if (!(tunggu > 0)) break;
          await tidur(tunggu);
        }
        const t = now();
        terakhir = t;
        riwayat.push(t);
        return await fn();
      } finally {
        antre -= 1;
      }
    };
    const hasil = rantai.then(jalan, jalan);
    rantai = hasil.catch(() => {});
    return hasil;
  }
  return { jadwalkan, menunggu: () => antre };
}

const TIPE_MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', documentMessage: 'document', stickerMessage: 'sticker', locationMessage: 'location', contactMessage: 'contacts' };

/**
 * Pesan masuk Baileys (WAMessage) → bentuk chatbot { waId, nama, wamid, waktu, tipe, teks, pilihanId }
 * atau null bila harus diabaikan: pesan sendiri, grup, status/siaran, newsletter, pesan protokol/reaksi,
 * atau pengirim @lid tanpa nomor telepon (senderPn) — identifikasi pasien chatbot butuh nomor.
 */
export function uraiPesanMasuk(msg) {
  const key = msg?.key;
  if (!key || key.fromMe || !msg.message || typeof key.id !== 'string') return null;
  const jid = String(key.remoteJid ?? '');
  let nomor = null;
  if (jid.endsWith('@s.whatsapp.net')) nomor = jid;
  else if (jid.endsWith('@lid') && String(key.senderPn ?? '').endsWith('@s.whatsapp.net')) nomor = key.senderPn;
  else return null; // @g.us, status@broadcast, @broadcast, @newsletter, @lid tanpa nomor
  const digit = String(nomor).split('@')[0].split(':')[0];
  if (!/^\d{8,15}$/.test(digit)) return null;
  let m = msg.message;
  // Pesan sementara / sekali lihat membungkus isi aslinya.
  for (let i = 0; i < 3; i += 1) {
    const dalam = m?.ephemeralMessage?.message ?? m?.viewOnceMessage?.message ?? m?.viewOnceMessageV2?.message ?? m?.documentWithCaptionMessage?.message;
    if (!dalam) break;
    m = dalam;
  }
  let tipe = null;
  let teks = null;
  if (typeof m.conversation === 'string') [tipe, teks] = ['text', m.conversation];
  else if (typeof m.extendedTextMessage?.text === 'string') [tipe, teks] = ['text', m.extendedTextMessage.text];
  else {
    const k = Object.keys(TIPE_MEDIA).find((x) => m[x]);
    if (!k) return null; // protocolMessage, reactionMessage, senderKeyDistributionMessage, pollUpdate, …
    tipe = TIPE_MEDIA[k];
    const cap = m[k]?.caption;
    teks = typeof cap === 'string' && cap ? cap : null;
  }
  const ts = Number(typeof msg.messageTimestamp === 'object' && msg.messageTimestamp !== null ? msg.messageTimestamp.low ?? msg.messageTimestamp : msg.messageTimestamp);
  return {
    // Digit berkode negara; chatbot menormalkan lewat waIdMasuk (E.164, tidak ambigu).
    waId: digit,
    nama: msg.pushName ? String(msg.pushName).slice(0, 100) : null,
    wamid: `bl:${key.id}`.slice(0, 128),
    waktu: ts > 0 ? new Date(ts * 1000) : new Date(),
    tipe,
    teks: teks === null ? null : String(teks).slice(0, BATAS_TEKS),
    pilihanId: null,
  };
}

/** Status pesan keluar Baileys (proto WebMessageInfo.Status) → status penyedia notifikasi. */
export function statusPenyedia(kode) {
  const n = Number(kode);
  if (n === 0) return 'FAILED';
  if (n === 2) return 'SENT';
  if (n === 3) return 'DELIVERED';
  if (n === 4 || n === 5) return 'READ';
  return null;
}

/**
 * Keputusan setelah koneksi tertutup (kode DisconnectReason Baileys).
 * @returns {{ aksi: 'ULANG'|'ULANG_SEGERA'|'BERHENTI'|'HAPUS_SESI', pesan: string }}
 */
export function keputusanTutup(kode, { terdaftar, qrDitampilkan = true }) {
  switch (Number(kode)) {
    case 401:
      return { aksi: 'HAPUS_SESI', pesan: 'Perangkat dikeluarkan dari WhatsApp (logout dari HP) — pindai QR lagi' };
    case 500:
    case 411:
      return { aksi: 'HAPUS_SESI', pesan: 'Sesi WhatsApp rusak/tidak cocok — pindai QR lagi' };
    case 403:
      return { aksi: 'BERHENTI', pesan: 'Akses ditolak WhatsApp (nomor mungkin diblokir/dibatasi) — periksa nomor di HP' };
    case 440:
      return { aksi: 'BERHENTI', pesan: 'Sesi dipakai proses lain (instans API kedua?) — set WA_BAILEYS=0 di instans lain lalu Hubungkan lagi' };
    case 515:
      return { aksi: 'ULANG_SEGERA', pesan: 'Mulai ulang koneksi (normal setelah QR dipindai)' };
    default:
      // Belum pernah tertaut: QR tidak dipindai sampai habis (408 "QR refs attempts ended") → berhenti.
      if (!terdaftar) {
        return qrDitampilkan
          ? { aksi: 'BERHENTI', pesan: 'QR kedaluwarsa sebelum dipindai — klik Hubungkan untuk QR baru' }
          : { aksi: 'BERHENTI', pesan: `Tidak dapat terhubung ke server WhatsApp (${Number(kode) || 'jaringan'}) — periksa koneksi internet server lalu klik Hubungkan` };
      }
      return { aksi: 'ULANG', pesan: `Koneksi WhatsApp terputus (${Number(kode) || 'jaringan'}) — menyambung ulang` };
  }
}

/** Jeda sambung ulang ke-n (0-based): 2, 4, 8 … dtk, maks 5 menit, + jitter ≤ 1 dtk. */
export const jedaUlang = (n, acak = Math.random) => Math.min(2000 * 2 ** Math.min(n, 10), 300_000) + Math.floor(acak() * 1000);

// =============================================================================
// LOGGER SENYAP (Baileys mensyaratkan logger kompatibel pino)
// =============================================================================
let galatTerakhirLog = 0;
const logger = {
  level: 'error',
  child() {
    return logger;
  },
  trace() {},
  debug() {},
  info() {},
  warn() {},
  // Galat internal Baileys (mis. gagal dekripsi satu pesan) biasa terjadi; dicetak maks 1×/menit, ringkas.
  error(obj, msg) {
    if (Date.now() - galatTerakhirLog < 60_000) return;
    galatTerakhirLog = Date.now();
    const e = obj?.err ?? obj?.error ?? obj;
    console.warn('[wa-baileys]', String(msg ?? e?.message ?? (typeof obj === 'string' ? obj : 'galat internal')).slice(0, 200));
  },
};

// =============================================================================
// STATUS & SOKET (singleton per proses)
// =============================================================================
/** @type {{ status:'NONAKTIF'|'MENGHUBUNGKAN'|'MENUNGGU_SCAN'|'TERHUBUNG'|'TERPUTUS', qr:string|null, qr_kedaluwarsa_at:string|null, nomor:string|null, nama:string|null, terhubung_at:string|null, galat:string|null }} */
const st = { status: 'NONAKTIF', qr: null, qr_kedaluwarsa_at: null, nomor: null, nama: null, terhubung_at: null, galat: null };
let sock = null;
let generasi = 0;
let percobaanUlang = 0;
let timerUlang = null;
let memulai = null;
let jumlahQr = 0;
let versiWa = null;
const pengamat = new Set();
const pembatas = buatPembatas();
/** Cache keberadaan nomor (onWhatsApp) — kueri berulang ke WhatsApp memperbesar risiko blokir. */
const cacheAda = new Map();
/** Pesan terkirim terakhir (untuk permintaan kirim-ulang/retry receipt Baileys via getMessage). */
const terkirim = new Map();

function ubah(patch) {
  Object.assign(st, patch);
  for (const fn of pengamat) fn();
}

/** Status untuk Konsol (QR mentah hanya selama MENUNGGU_SCAN). */
export function status() {
  return {
    ...st,
    qr: st.status === 'MENUNGGU_SCAN' ? st.qr : null,
    qr_kedaluwarsa_at: st.status === 'MENUNGGU_SCAN' ? st.qr_kedaluwarsa_at : null,
    diizinkan: diizinkanInstans(),
  };
}

export const terhubung = () => st.status === 'TERHUBUNG' && Boolean(sock);

/** Tunggu sampai status berubah ke salah satu `target` (atau batas waktu). */
export function tungguStatus(target, ms = 8000) {
  if (target.includes(st.status)) return Promise.resolve(status());
  return new Promise((resolve) => {
    const selesai = () => {
      clearTimeout(t);
      pengamat.delete(cek);
      resolve(status());
    };
    const cek = () => target.includes(st.status) && selesai();
    const t = setTimeout(selesai, ms);
    pengamat.add(cek);
  });
}

async function adaSesi() {
  try {
    await fs.access(path.join(folderSesi(), 'creds.json'));
    return true;
  } catch {
    return false;
  }
}

async function siapkanFolder() {
  const dir = folderSesi();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700).catch(() => {}); // folder lama dengan izin longgar (tidak berlaku di Windows)
  return dir;
}

async function hapusSesi() {
  const dir = folderSesi();
  // Pengaman: jangan pernah menghapus folder akar / folder kerja.
  if (!dir || dir === path.parse(dir).root || dir === process.cwd()) return;
  await fs.rm(dir, { recursive: true, force: true }).catch((e) => console.warn('[wa-baileys] gagal menghapus sesi:', e.message));
}

const batasWaktu = (p, ms, pesan) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(galat(pesan)), ms).unref?.())]);

function tutupSoket(s) {
  if (!s) return;
  try {
    s.ev?.removeAllListeners?.();
  } catch {
    /* abaikan */
  }
  try {
    s.end?.(undefined);
  } catch {
    /* abaikan */
  }
}

/**
 * Mulai / lanjutkan koneksi. Sesi tersimpan → langsung TERHUBUNG; belum → QR (MENUNGGU_SCAN).
 * Tidak pernah melempar karena Baileys gagal dimuat — galat dicatat di status.
 */
export async function start() {
  if (!diizinkanInstans()) throw Object.assign(galat('WhatsApp scan QR dimatikan di instans ini (WA_BAILEYS=0)', true), { status: 409 });
  if (sock || memulai) return status();
  if (timerUlang) {
    clearTimeout(timerUlang);
    timerUlang = null;
  }
  const gen = ++generasi;
  jumlahQr = 0;
  ubah({ status: 'MENGHUBUNGKAN', qr: null, qr_kedaluwarsa_at: null, galat: null });
  memulai = (async () => {
    try {
      const B = await import('@whiskeysockets/baileys');
      const makeWASocket = B.makeWASocket ?? B.default;
      const dir = await siapkanFolder();
      const { state, saveCreds } = await B.useMultiFileAuthState(dir);
      if (gen !== generasi) return;
      if (!versiWa) {
        // Versi protokol WhatsApp Web terbaru (gagal → versi bawaan paket).
        const v = await batasWaktu(B.fetchLatestBaileysVersion({ timeout: 5000 }), 7000, 'timeout').catch(() => null);
        versiWa = Array.isArray(v?.version) ? v.version : null;
      }
      const s = makeWASocket({
        ...(versiWa ? { version: versiWa } : {}),
        auth: { creds: state.creds, keys: B.makeCacheableSignalKeyStore(state.keys, logger) },
        logger,
        browser: B.Browsers.ubuntu('Chrome'),
        printQRInTerminal: false,
        markOnlineOnConnect: false, // HP tetap menerima notifikasi
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false, // riwayat chat lama tidak diunduh (hemat memori, minim data)
        generateHighQualityLinkPreview: false,
        getMessage: async (key) => terkirim.get(key?.id) ?? undefined,
      });
      if (gen !== generasi) {
        tutupSoket(s);
        return;
      }
      sock = s;
      s.ev.on('creds.update', () => {
        saveCreds().catch((e) => console.warn('[wa-baileys] gagal menyimpan sesi:', e.message));
      });
      s.ev.on('connection.update', (u) => {
        if (gen !== generasi) return;
        if (u.qr) {
          jumlahQr += 1;
          // QR pertama berlaku ±60 dtk, berikutnya ±20 dtk (perilaku bawaan Baileys).
          ubah({ status: 'MENUNGGU_SCAN', qr: u.qr, qr_kedaluwarsa_at: new Date(Date.now() + (jumlahQr === 1 ? 60_000 : 20_000)).toISOString(), galat: null });
        }
        if (u.connection === 'open') {
          percobaanUlang = 0;
          const me = s.user ?? state.creds.me ?? {};
          ubah({ status: 'TERHUBUNG', qr: null, qr_kedaluwarsa_at: null, nomor: samarkanJid(me.id), nama: me.name ?? me.verifiedName ?? me.notify ?? null, terhubung_at: new Date().toISOString(), galat: null });
          void logIntegrasi({ kode: KODE_BAILEYS, method: 'WS', endpoint: 'koneksi', kodeRespon: 'OK', pesan: `Terhubung ${samarkanJid(me.id) ?? ''}` });
        }
        if (u.connection === 'close') void saatTutup(gen, s, u.lastDisconnect?.error, { terdaftar: Boolean(state.creds?.me?.id || state.creds?.registered), qrDitampilkan: jumlahQr > 0 });
      });
      s.ev.on('messages.upsert', (ev) => {
        if (gen !== generasi || ev?.type !== 'notify') return;
        for (const msg of ev.messages ?? []) void teruskanMasuk(msg);
      });
      s.ev.on('messages.update', (daftar) => {
        if (gen !== generasi) return;
        void terapkanStatusKeluar(daftar);
      });
    } catch (err) {
      if (gen !== generasi) return;
      console.warn('[wa-baileys] gagal memulai:', err.message);
      tutupSoket(sock);
      sock = null;
      ubah({ status: 'TERPUTUS', qr: null, galat: `Gagal memulai WhatsApp scan QR: ${String(err.message).slice(0, 200)}` });
    }
  })().finally(() => {
    memulai = null;
  });
  await memulai;
  return status();
}

async function saatTutup(gen, s, err, konteks) {
  if (gen !== generasi) return;
  const kode = err?.output?.statusCode ?? err?.data?.statusCode ?? null;
  const k = keputusanTutup(kode, konteks);
  tutupSoket(s);
  if (sock === s) sock = null;
  void logIntegrasi({ kode: KODE_BAILEYS, method: 'WS', endpoint: 'koneksi', kodeRespon: String(kode ?? 'TUTUP'), pesan: k.pesan });
  if (k.aksi === 'HAPUS_SESI') {
    generasi += 1;
    await hapusSesi();
    ubah({ status: 'TERPUTUS', qr: null, qr_kedaluwarsa_at: null, nomor: null, nama: null, terhubung_at: null, galat: k.pesan });
    return;
  }
  if (k.aksi === 'BERHENTI') {
    generasi += 1;
    ubah({ status: 'TERPUTUS', qr: null, qr_kedaluwarsa_at: null, galat: k.pesan });
    return;
  }
  const jeda = k.aksi === 'ULANG_SEGERA' ? 500 : jedaUlang(percobaanUlang++);
  ubah({ status: 'MENGHUBUNGKAN', qr: null, qr_kedaluwarsa_at: null, galat: k.aksi === 'ULANG' ? k.pesan : null });
  timerUlang = setTimeout(() => {
    timerUlang = null;
    if (gen !== generasi) return;
    start().catch((e) => ubah({ status: 'TERPUTUS', galat: e.message }));
  }, jeda);
  timerUlang.unref?.();
}

/** Tutup koneksi tanpa logout (sesi tetap tersimpan — tersambung lagi tanpa QR). */
export async function stop(alasan = null) {
  generasi += 1;
  if (timerUlang) {
    clearTimeout(timerUlang);
    timerUlang = null;
  }
  if (memulai) await memulai.catch(() => {});
  const s = sock;
  sock = null;
  tutupSoket(s);
  ubah({ status: 'NONAKTIF', qr: null, qr_kedaluwarsa_at: null, galat: alasan });
  return status();
}

/** Keluarkan perangkat tertaut dari WhatsApp & hapus sesi (Super Admin wajib memindai ulang). */
export async function logout() {
  if (memulai) await memulai.catch(() => {});
  const s = sock;
  if (s && st.status === 'TERHUBUNG') {
    generasi += 1; // penutupan 401 akibat logout ini tidak diproses lagi oleh saatTutup()
    try {
      await batasWaktu(s.logout(), 10_000, 'timeout logout');
    } catch (e) {
      console.warn('[wa-baileys] logout ke WhatsApp gagal (sesi lokal tetap dihapus):', e.message);
    }
  }
  await stop();
  await hapusSesi();
  cacheAda.clear();
  terkirim.clear();
  ubah({ status: 'NONAKTIF', nomor: null, nama: null, terhubung_at: null, galat: null });
  void logIntegrasi({ kode: KODE_BAILEYS, method: 'WS', endpoint: 'logout', kodeRespon: 'OK', pesan: 'Perangkat tertaut diputus & sesi dihapus' });
  return status();
}

// =============================================================================
// KIRIM
// =============================================================================
const TTL_ADA = 24 * 3_600_000;

async function cekTerdaftar(s, jid) {
  const c = cacheAda.get(jid);
  if (c && c.exp > Date.now()) return c.jid;
  if (typeof s.onWhatsApp !== 'function') return jid;
  let hasil;
  try {
    hasil = await batasWaktu(s.onWhatsApp(jid), 10_000, 'timeout');
  } catch {
    return jid; // pemeriksaan gagal (bukan "tidak terdaftar") → tetap dicoba kirim
  }
  if (!Array.isArray(hasil)) return jid;
  const ada = hasil.find((r) => r?.exists);
  const tujuan = ada ? (typeof ada.jid === 'string' && ada.jid.endsWith('@s.whatsapp.net') ? ada.jid : jid) : null;
  if (cacheAda.size > 2000) cacheAda.clear();
  cacheAda.set(jid, { jid: tujuan, exp: Date.now() + (tujuan ? TTL_ADA : 3_600_000) });
  return tujuan;
}

/**
 * Kirim teks lewat perangkat tertaut. Belum terhubung → galat SEMENTARA (antrean mencoba lagi);
 * nomor tidak valid / tidak terdaftar di WhatsApp → galat PERMANEN.
 * @param {string} tujuan
 * @param {string} isi
 * @param {{ konfigurasi?: Record<string, any> }} [cfg]  konfigurasi integrasi WHATSAPP_BAILEYS (jeda & batas/menit)
 * @returns {Promise<{ ok:true, provider:'WA_BAILEYS', msgId:string|null }>}
 */
export async function kirimTeks(tujuan, isi, cfg = {}) {
  const jid = jidDariTelepon(tujuan);
  if (!jid) throw galat('Nomor WhatsApp tidak valid', true);
  if (!terhubung()) throw galat(PESAN_BELUM_TERHUBUNG);
  return pembatas.jadwalkan(async () => {
    const s = sock;
    if (!s || st.status !== 'TERHUBUNG') throw galat(PESAN_BELUM_TERHUBUNG);
    const started = Date.now();
    let kode = 'GAGAL';
    let ket = '';
    try {
      const ke = await cekTerdaftar(s, jid);
      if (!ke) {
        kode = 'TIDAK_TERDAFTAR';
        throw galat('Nomor tidak terdaftar di WhatsApp', true);
      }
      let r;
      try {
        r = await batasWaktu(s.sendMessage(ke, { text: String(isi ?? '').slice(0, BATAS_TEKS) }), 20_000, 'Batas waktu kirim habis');
      } catch (e) {
        ket = ` — ${String(e.message).slice(0, 150)}`;
        throw galat(`WhatsApp (scan QR) gagal mengirim: ${String(e.message).slice(0, 180)}`);
      }
      const msgId = r?.key?.id ?? null;
      if (msgId && r?.message) {
        if (terkirim.size >= 200) terkirim.delete(terkirim.keys().next().value);
        terkirim.set(msgId, r.message);
      }
      kode = 'OK';
      return { ok: true, provider: PROVIDER_BAILEYS, msgId };
    } finally {
      await logIntegrasi({ kode: KODE_BAILEYS, method: 'WS', endpoint: 'kirim-pesan', kodeRespon: kode, pesan: `ke ${samarkanJid(jid)}${ket}`, durasiMs: Date.now() - started });
    }
  }, konfigLaju(cfg.konfigurasi));
}

// =============================================================================
// PESAN MASUK & STATUS KIRIM
// =============================================================================
async function teruskanMasuk(msg) {
  try {
    const m = uraiPesanMasuk(msg);
    if (!m) return;
    // Pesan masuk hanya diproses bila integrasi aktif & Cloud API resmi TIDAK aktif (sama dengan
    // webhook gateway generik) — balasan bot harus keluar dari nomor yang sama.
    const [cfg, cloud] = await Promise.all([getIntegrasi(KODE_BAILEYS), getIntegrasi('WHATSAPP_CLOUD')]);
    if (!cfg.aktif || cloud.aktif) return;
    const { terimaPesan } = await import('./chatbot.js');
    await terimaPesan(m);
  } catch (err) {
    console.error('[wa-baileys] proses pesan masuk gagal:', err.message);
  }
}

async function terapkanStatusKeluar(daftar) {
  try {
    const statuses = [];
    for (const u of Array.isArray(daftar) ? daftar.slice(0, 200) : []) {
      if (!u?.key?.fromMe || typeof u.key.id !== 'string' || u.update?.status === undefined || u.update?.status === null) continue;
      const s = statusPenyedia(u.update.status);
      if (s) statuses.push({ wamid: u.key.id.slice(0, 128), status: s, waktu: new Date(), error: s === 'FAILED' ? 'Gagal terkirim (WhatsApp scan QR)' : null });
    }
    if (!statuses.length) return;
    const { terapkanStatus } = await import('./wa.routes.js');
    await terapkanStatus(statuses);
  } catch (err) {
    console.error('[wa-baileys] status kirim gagal diterapkan:', err.message);
  }
}

// =============================================================================
// AUTO-START SAAT SERVER HIDUP & SINKRON SAKLAR "AKTIF"
// =============================================================================
let sinkronTimer = null;
let aktifTerakhir = null;

async function sinkron() {
  const aktif = (await getIntegrasi(KODE_BAILEYS)).aktif;
  const sebelumnya = aktifTerakhir;
  aktifTerakhir = aktif;
  if (sebelumnya === aktif) return;
  if (!aktif) {
    if (sebelumnya === true && (sock || memulai || timerUlang)) await stop('Integrasi dinonaktifkan');
    return;
  }
  // Aktif (saat boot / baru diaktifkan): sambungkan otomatis HANYA bila sesi sudah tertaut — QR tidak
  // dibuat tanpa Super Admin menekan "Hubungkan".
  if (!sock && !memulai && (await adaSesi())) await start();
}

/**
 * Dipanggil sekali saat modul notifikasi dimuat. Tidak memblokir boot & tidak pernah melempar.
 * Saklar "aktif" di Konsol diperiksa tiap 30 dtk: dinonaktifkan → soket ditutup (sesi disimpan);
 * diaktifkan kembali → tersambung otomatis bila sesi ada.
 */
export function mulaiOtomatis({ intervalMs = 30_000 } = {}) {
  // Proses uji (NODE_ENV=test / di bawah `node --test`) tidak pernah memakai sesi tertaut: soket kedua
  // dengan sesi yang sama akan menendang server yang sedang berjalan (440 connectionReplaced).
  if (sinkronTimer || process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT || !diizinkanInstans()) return;
  const jalan = () => sinkron().catch((e) => console.warn('[wa-baileys] sinkron status integrasi gagal:', e.message));
  setTimeout(jalan, 3000).unref?.();
  sinkronTimer = setInterval(jalan, intervalMs);
  sinkronTimer.unref?.();
}

// ---- Khusus pengujian unit (tanpa jaringan) --------------------------------------
/** Pasang soket tiruan & status (tests/wa-baileys.test.js). JANGAN dipakai di kode aplikasi. */
export function _ujiPasangSoket(s, statusBaru = s ? 'TERHUBUNG' : 'NONAKTIF') {
  sock = s;
  cacheAda.clear();
  ubah({ status: statusBaru });
}
