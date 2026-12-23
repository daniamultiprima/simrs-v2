/**
 * ADAPTER WHATSAPP BUSINESS PLATFORM — CLOUD API (Meta) — N2-31.
 *
 * Dipakai bila integrasi WHATSAPP_CLOUD aktif (Konsol Sistem → Integrasi); bila nonaktif, gateway
 * HTTP generik (integrasi WHATSAPP) tetap dipakai seperti sebelumnya.
 *
 * Spesifikasi resmi yang diikuti (developers.facebook.com/docs/whatsapp/cloud-api):
 *  - Kirim pesan  : POST https://graph.facebook.com/<versi>/<PHONE_NUMBER_ID>/messages
 *                   Authorization: Bearer <access token sistem>; body { messaging_product:'whatsapp', to, type, ... }
 *                   Respons { messages:[{ id:'wamid...' }] }.
 *  - Template HSM : type 'template' { name, language:{ code }, components:[{ type:'body', parameters:[{type:'text',text}] }] };
 *                   template AUTHENTICATION (kode OTP) wajib menyertakan komponen tombol URL indeks 0
 *                   berisi kode yang sama (tombol "salin kode").
 *  - Jendela layanan 24 jam: pesan bebas (text/interactive) hanya boleh dalam 24 jam sejak pesan terakhir
 *                   pengguna; di luar itu WAJIB template yang disetujui (galat 131047 bila dilanggar).
 *  - Interaktif   : type 'interactive' — button (maks 3 tombol, judul ≤ 20 karakter) atau
 *                   list (maks 10 baris, judul ≤ 24, deskripsi ≤ 72, teks tombol ≤ 20).
 *  - Webhook      : GET verifikasi (hub.mode=subscribe, hub.verify_token, hub.challenge);
 *                   POST bertanda tangan header X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(App Secret, body mentah).
 *                   entry[].changes[].value.statuses[] (sent/delivered/read/failed) & .messages[] (pesan masuk).
 *
 * Asumsi (dicatat juga di laporan): versi Graph API dapat diatur (bawaan v21.0); host API hanya boleh
 * diubah pada mode DEV (server tiruan pengujian) — mode PROD selalu graph.facebook.com.
 */
import crypto from 'node:crypto';
import { logIntegrasi, getIntegrasi } from '../../core/integrasi.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { teleponWa } from '../../core/standar/index.js';

export const KODE_INTEGRASI = 'WHATSAPP_CLOUD';
export const GRAPH_RESMI = 'https://graph.facebook.com';
export const VERSI_BAWAAN = 'v21.0';
export const JENDELA_MS = 24 * 3_600_000;

/** Galat Cloud API yang layak dicoba ulang (batas laju / sementara). */
const KODE_ULANG = new Set([4, 80007, 130429, 131016, 131048, 131056, 133004]);

const samarkanNo = (s) => {
  const d = String(s ?? '');
  return d.length > 6 ? `${d.slice(0, 4)}****${d.slice(-3)}` : '****';
};

/**
 * Normalisasi nomor → format `to` & wa_id Cloud API: E.164 tanpa "+" (6281234567890 / 60123456789).
 * Memakai standar telepon (core/standar teleponWa): "0812-…", "62812…", "+62 0812…", "0062812…",
 * "+60 12…" semuanya dikenali. wa_id berkode negara tanpa "+" (mis. "60123456789") juga diterima
 * (lihat catatan tabrakan 81…/82…/84… di bawah — beri "+" bila asalnya wa_id internasional).
 * Nomor tidak valid → null (JANGAN dikirim; pemanggil menandai gagal permanen / melewati).
 */
export function waId(hp) {
  const wa = teleponWa(hp);
  if (wa) return wa;
  // Digit murni 10–15 yang gagal sebagai nomor Indonesia → anggap sudah berkode negara (bentuk wa_id
  // Meta, mis. "60123456789", "8613800138000"). Awalan 0/62 yang gagal memang tidak valid.
  // Catatan: digit murni "81…/82…/84…" (Jepang/Korea/Vietnam) bertabrakan dengan HP Indonesia tanpa 0
  // → ditafsirkan Indonesia (sama dengan perilaku lama). Untuk wa_id masuk pakai waIdMasuk().
  const s = String(hp ?? '').trim();
  if (/^[1-9]\d{9,14}$/.test(s) && !s.startsWith('62')) return teleponWa(`+${s}`);
  return null;
}

/**
 * wa_id PENGIRIM pesan masuk (webhook Meta / gateway). Meta selalu mengirim nomor internasional tanpa
 * "+" → ditafsirkan sebagai E.164 (tidak ambigu untuk 81…/82…). Bentuk lokal "0812…" (sebagian gateway)
 * tetap dikenali. Tidak valid → null.
 */
export function waIdMasuk(from) {
  const s = String(from ?? '').trim();
  if (s.startsWith('0') && !s.startsWith('00')) return waId(s);
  const d = s.replace(/\D/g, '');
  if (!d) return null;
  return teleponWa(`+${s.startsWith('00') ? d.slice(2) : d}`);
}

/** Apakah waktu pesan terakhir pasien masih dalam jendela layanan 24 jam. */
export function dalamJendela(terakhirMasukAt, now = Date.now()) {
  if (!terakhirMasukAt) return false;
  const t = new Date(String(terakhirMasukAt).replace(' ', 'T')).getTime();
  return Number.isFinite(t) && now - t < JENDELA_MS - 60_000; // sisakan 1 menit agar tidak tepat di batas
}

let urlCache = { kunci: '', exp: 0 };
/** Basis URL API (dengan versi) yang aman dipakai. */
async function basisApi(cfg) {
  const k = cfg.konfigurasi ?? {};
  const versi = /^v\d{1,3}\.\d{1,2}$/.test(String(k.versi_api ?? '')) ? k.versi_api : VERSI_BAWAAN;
  let host = GRAPH_RESMI;
  if (cfg.mode !== 'PROD' && k.api_url) host = String(k.api_url).replace(/\/+$/, '');
  const kunci = `${cfg.mode}|${host}`;
  if (urlCache.kunci !== kunci || urlCache.exp < Date.now()) {
    await assertUrlAman(host, { label: 'URL API WhatsApp Cloud', mode: cfg.mode });
    urlCache = { kunci, exp: Date.now() + 5 * 60_000 };
  }
  return `${host}/${versi}`;
}

/** Galat dengan penanda permanen (tidak dicoba ulang otomatis). */
function galat(pesan, { permanen = false, kode = null } = {}) {
  return Object.assign(new Error(pesan), { permanen, kodeProvider: kode });
}

/**
 * Kirim satu pesan ke Cloud API.
 * @param {{ konfigurasi:any, rahasia:any, mode:string }} cfg
 * @param {Record<string, any>} body  body Cloud API (tanpa messaging_product)
 * @param {{ jenis?: string }} [opt]
 * @returns {Promise<{ msgId: string|null }>}
 */
export async function kirimCloud(cfg, body, { jenis = body.type } = {}) {
  const k = cfg.konfigurasi ?? {};
  if (!k.phone_number_id || !/^\d{5,30}$/.test(String(k.phone_number_id))) throw galat('Phone Number ID WhatsApp Cloud belum diisi', { permanen: true });
  if (!cfg.rahasia?.access_token) throw galat('Access token WhatsApp Cloud belum diisi', { permanen: true });
  const url = `${await basisApi(cfg)}/${k.phone_number_id}/messages`;
  const started = Date.now();
  let status = null;
  let kode = null;
  let pesanLog = `${jenis} ke ${samarkanNo(body.to)}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.rahasia.access_token}` },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...body }),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
    status = res.status;
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const e = json?.error ?? {};
      kode = e.code ?? res.status;
      const detail = e.error_data?.details ?? e.message ?? `HTTP ${res.status}`;
      pesanLog = `${pesanLog} — ${String(detail).slice(0, 200)}`;
      const ulang = res.status === 429 || res.status >= 500 || KODE_ULANG.has(Number(e.code));
      throw galat(`WhatsApp Cloud menolak (${kode}): ${String(detail).slice(0, 180)}`, { permanen: !ulang, kode });
    }
    const msgId = json?.messages?.[0]?.id ?? null;
    kode = 'OK';
    return { msgId };
  } catch (err) {
    if (err.permanen !== undefined) throw err;
    // Timeout / jaringan → boleh dicoba ulang.
    pesanLog = `${pesanLog} — ${err.message}`;
    throw galat(`WhatsApp Cloud tidak terjangkau: ${err.message}`, { permanen: false });
  } finally {
    // Isi pesan TIDAK dicatat (bisa berisi data kesehatan) — hanya jenis, tujuan tersamar & status.
    await logIntegrasi({ kode: KODE_INTEGRASI, method: 'POST', endpoint: `/${k.phone_number_id ?? '-'}/messages`, statusHttp: status, kodeRespon: kode, pesan: pesanLog, durasiMs: Date.now() - started });
  }
}

// ---- Pembentuk body -------------------------------------------------------------
const potong = (s, n) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export const bodyTeks = (to, teks) => ({ to: waId(to), type: 'text', text: { preview_url: false, body: potong(teks, 4096) } });

/**
 * Pesan template HSM.
 * @param {string} to
 * @param {{ nama:string, bahasa?:string|null, parameter:string[], kategori?:string|null }} t
 */
export function bodyTemplate(to, { nama, bahasa, parameter, kategori }) {
  const params = parameter.map((v) => ({ type: 'text', text: potong(v === null || v === undefined || v === '' ? '-' : v, 1024) }));
  const components = params.length ? [{ type: 'body', parameters: params }] : [];
  // Template autentikasi: tombol "salin kode" (URL indeks 0) berisi kode yang sama dengan parameter pertama.
  if (kategori === 'AUTHENTICATION' && params.length) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: params[0].text }] });
  return { to: waId(to), type: 'template', template: { name: nama, language: { code: bahasa || 'id' }, components } };
}

/** Tombol balasan cepat (maks 3). */
export function bodyTombol(to, teks, tombol) {
  return {
    to: waId(to),
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: potong(teks, 1024) },
      action: { buttons: tombol.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: potong(b.id, 256), title: potong(b.title, 20) } })) },
    },
  };
}

/** Daftar pilihan (maks 10 baris). */
export function bodyDaftar(to, teks, labelTombol, baris, judulSeksi = 'Pilihan') {
  return {
    to: waId(to),
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: potong(teks, 1024) },
      action: {
        button: potong(labelTombol, 20),
        sections: [{ title: potong(judulSeksi, 24), rows: baris.slice(0, 10).map((r) => ({ id: potong(r.id, 200), title: potong(r.title, 24), ...(r.description ? { description: potong(r.description, 72) } : {}) })) }],
      },
    },
  };
}

// ---- Webhook ----------------------------------------------------------------------
/** Verifikasi X-Hub-Signature-256 (HMAC-SHA256 App Secret atas body mentah). */
export function verifikasiTandaTangan(rawBody, header, appSecret) {
  if (!Buffer.isBuffer(rawBody) || !appSecret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const harap = Buffer.from(crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex'), 'hex');
  let dapat;
  try {
    dapat = Buffer.from(header.slice(7), 'hex');
  } catch {
    return false;
  }
  return dapat.length === harap.length && crypto.timingSafeEqual(dapat, harap);
}

const STATUS_MAP = { sent: 'SENT', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED' };

/**
 * Urai payload webhook → { statuses, messages }.
 * messages: { waId, nama, wamid, waktu, tipe, teks, pilihanId }
 */
export function uraiWebhook(body) {
  const statuses = [];
  const messages = [];
  if (body?.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) return { statuses, messages };
  for (const entry of body.entry.slice(0, 50)) {
    for (const ch of (Array.isArray(entry?.changes) ? entry.changes : []).slice(0, 50)) {
      const v = ch?.value;
      if (ch?.field !== 'messages' || !v) continue;
      for (const s of (Array.isArray(v.statuses) ? v.statuses : []).slice(0, 200)) {
        const st = STATUS_MAP[s?.status];
        if (!st || typeof s.id !== 'string') continue;
        const e = Array.isArray(s.errors) ? s.errors[0] : null;
        statuses.push({
          wamid: s.id.slice(0, 128),
          status: st,
          waktu: Number(s.timestamp) > 0 ? new Date(Number(s.timestamp) * 1000) : new Date(),
          error: e ? `${e.code ?? ''} ${e.title ?? e.message ?? ''}`.trim().slice(0, 255) : null,
        });
      }
      const kontak = new Map((Array.isArray(v.contacts) ? v.contacts : []).map((c) => [String(c?.wa_id ?? ''), String(c?.profile?.name ?? '').slice(0, 100)]));
      for (const m of (Array.isArray(v.messages) ? v.messages : []).slice(0, 100)) {
        if (typeof m?.from !== 'string' || typeof m?.id !== 'string') continue;
        let teks = null;
        let pilihanId = null;
        if (m.type === 'text') teks = String(m.text?.body ?? '');
        else if (m.type === 'interactive') {
          const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
          pilihanId = r?.id ? String(r.id).slice(0, 200) : null;
          teks = r?.title ? String(r.title) : null;
        } else if (m.type === 'button') {
          pilihanId = m.button?.payload ? String(m.button.payload).slice(0, 200) : null;
          teks = m.button?.text ? String(m.button.text) : null;
        }
        messages.push({
          waId: waIdMasuk(m.from),
          nama: kontak.get(m.from) ?? null,
          wamid: m.id.slice(0, 128),
          waktu: Number(m.timestamp) > 0 ? new Date(Number(m.timestamp) * 1000) : new Date(),
          tipe: String(m.type ?? 'unknown').slice(0, 20),
          teks: teks === null ? null : teks.slice(0, 4096),
          pilihanId,
        });
      }
    }
  }
  return { statuses, messages };
}

/** Konfigurasi Cloud API bila aktif (null bila nonaktif). */
export async function cloudAktif() {
  const cfg = await getIntegrasi(KODE_INTEGRASI);
  return cfg.aktif ? cfg : null;
}
