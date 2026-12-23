/**
 * LAPISAN PENYEDIA AI GENERIK — model bahasa (LLM) & pengenalan suara (STT).
 *
 * Didaftarkan ke kerangka integrasi (Konsol Super Admin → Integrasi), NONAKTIF bawaan, kunci API di
 * brankas terenkripsi (core/vault.js) dan tidak pernah dikirim ke browser.
 *
 * AI_LLM — `penyedia`:
 *   OPENAI_COMPAT  POST {base_url}/chat/completions        (OpenAI Chat Completions; juga vLLM, LM Studio,
 *                  llama.cpp server, Ollama /v1, LocalAI). base_url SUDAH memuat "/v1".
 *                  Header Authorization: Bearer <api_key> (bila diisi). Token: usage.prompt_tokens/completion_tokens.
 *   ANTHROPIC      POST {base_url}/v1/messages             (Anthropic Messages API). Header x-api-key,
 *                  anthropic-version (bawaan 2023-06-01). Token: usage.input_tokens/output_tokens.
 *   OLLAMA         POST {base_url}/api/chat                (API asli Ollama, stream=false). Token:
 *                  prompt_eval_count/eval_count.
 * AI_STT — `penyedia`:
 *   OPENAI_COMPAT  POST {base_url}/audio/transcriptions     multipart (file, model, language, response_format)
 *                  — OpenAI Whisper API; juga faster-whisper-server/Speaches, vLLM, LocalAI (on-premise).
 *
 * LOKASI: host base_url di-resolve saat dipanggil. Semua alamat privat/loopback → ON_PREMISE; ada alamat
 * publik → EKSTERNAL (ditolak bila pengaturan "hanya on-premise" atau izin eksternal belum diberikan —
 * gerbang di gerbang.js). Alamat terlarang (metadata cloud, link-local) selalu ditolak (anti SSRF).
 *
 * ASUMSI: tidak ada spesifikasi nasional untuk AI di SIMRS; adapter mengikuti dokumentasi publik API di
 * atas. Model & versi API sepenuhnya dapat dikonfigurasi (tidak ada nama model tertanam).
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { INTEGRASI_DEF, getIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { INTEGRASI_LOKAL, ipKind } from '../../core/url-guard.js';
import { AppError } from '../../core/errors.js';

export const KODE_LLM = 'AI_LLM';
export const KODE_STT = 'AI_STT';
export const PENYEDIA_LLM = ['OPENAI_COMPAT', 'ANTHROPIC', 'OLLAMA'];
export const PENYEDIA_STT = ['OPENAI_COMPAT'];

INTEGRASI_DEF[KODE_LLM] = {
  nama: 'AI — Model Bahasa (LLM) untuk saran koding & draf dokumentasi',
  deskripsi:
    'Penyedia: OPENAI_COMPAT (OpenAI/vLLM/LM Studio/Ollama /v1), ANTHROPIC (Messages API) atau OLLAMA (API asli). Server lokal (on-premise) disarankan. Fitur AI hanya berjalan bila DPIA disetujui DPO & fitur diaktifkan di menu Layanan AI. Teks klinis selalu disamarkan (tanpa nama/NIK/No. RM/alamat).',
  kategori: 'AI',
  fields: [
    { key: 'penyedia', label: 'Jenis API: OPENAI_COMPAT | ANTHROPIC | OLLAMA', type: 'text', placeholder: 'OLLAMA' },
    { key: 'base_url', label: 'Base URL (OPENAI_COMPAT: sertakan /v1; ANTHROPIC: https://api.anthropic.com; OLLAMA: http://host:11434)', type: 'url', placeholder: 'http://192.168.10.50:11434' },
    { key: 'model', label: 'Nama model', type: 'text', placeholder: 'nama-model-di-server' },
    { key: 'maks_token', label: 'Maks. token keluaran per panggilan', type: 'number', placeholder: '1500' },
    { key: 'suhu', label: 'Temperature (0–1; disarankan 0–0,2)', type: 'text', placeholder: '0.1' },
    { key: 'timeout_ms', label: 'Batas waktu (ms)', type: 'number', placeholder: '90000' },
    { key: 'mode_json', label: 'Minta keluaran JSON (response_format/format json — matikan bila server tidak mendukung)', type: 'bool' },
    { key: 'versi_anthropic', label: 'Header anthropic-version (khusus ANTHROPIC)', type: 'text', placeholder: '2023-06-01' },
    { key: 'api_key', label: 'API key (kosongkan untuk server lokal tanpa kunci)', type: 'password', rahasia: true },
  ],
};

INTEGRASI_DEF[KODE_STT] = {
  nama: 'AI — Pengenalan Suara (STT) untuk AI scribe',
  deskripsi:
    'Transkripsi audio konsultasi (persetujuan pasien wajib). OPENAI_COMPAT: POST {base_url}/audio/transcriptions (Whisper API; faster-whisper-server/Speaches/vLLM untuk on-premise). Audio dihapus setelah transkripsi sesuai retensi.',
  kategori: 'AI',
  fields: [
    { key: 'penyedia', label: 'Jenis API: OPENAI_COMPAT', type: 'text', placeholder: 'OPENAI_COMPAT' },
    { key: 'base_url', label: 'Base URL (sertakan /v1)', type: 'url', placeholder: 'http://192.168.10.51:8000/v1' },
    { key: 'model', label: 'Nama model STT', type: 'text', placeholder: 'nama-model-whisper' },
    { key: 'bahasa', label: 'Kode bahasa (ISO 639-1)', type: 'text', placeholder: 'id' },
    { key: 'format_respons', label: 'response_format (verbose_json | json)', type: 'text', placeholder: 'verbose_json' },
    { key: 'timeout_ms', label: 'Batas waktu (ms)', type: 'number', placeholder: '180000' },
    { key: 'api_key', label: 'API key (kosongkan untuk server lokal tanpa kunci)', type: 'password', rahasia: true },
  ],
};
// Server AI on-premise lazimnya berada di jaringan lokal RS → alamat privat diizinkan juga pada mode PROD.
INTEGRASI_LOKAL.add(KODE_LLM);
INTEGRASI_LOKAL.add(KODE_STT);

const angka = (v, bawaan, min, maks) => {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(maks, Math.max(min, n)) : bawaan;
};
const potongSlash = (u) => String(u ?? '').trim().replace(/\/+$/, '');

/**
 * Golongkan lokasi penyedia dari URL dasarnya.
 * @returns {Promise<'ON_PREMISE'|'EKSTERNAL'>}
 */
export async function lokasiPenyedia(baseUrl) {
  let u;
  try {
    u = new URL(String(baseUrl));
  } catch {
    throw new AppError(503, 'AI_KONFIGURASI', 'Base URL penyedia AI tidak valid — periksa Konsol Sistem → Integrasi');
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new AppError(503, 'AI_KONFIGURASI', 'Base URL penyedia AI harus http(s) tanpa kredensial di URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  try {
    addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  } catch {
    throw new AppError(503, 'AI_TIDAK_TERJANGKAU', `Host penyedia AI "${host}" tidak dapat ditemukan`);
  }
  const jenis = addrs.map(ipKind);
  // KEAMANAN (anti SSRF / DNS rebinding): metadata cloud & link-local selalu ditolak saat dipanggil.
  if (jenis.includes('terlarang')) throw new AppError(503, 'AI_KONFIGURASI', 'Alamat penyedia AI tidak diizinkan');
  return jenis.every((j) => j === 'privat') ? 'ON_PREMISE' : 'EKSTERNAL';
}

/** Konfigurasi LLM yang sudah dinormalkan (tanpa rahasia ikut keluar dari server). */
export function normalLlm(cfg) {
  const k = cfg.konfigurasi ?? {};
  const penyedia = String(k.penyedia ?? '').trim().toUpperCase() || 'OPENAI_COMPAT';
  return {
    penyedia,
    baseUrl: potongSlash(k.base_url),
    model: String(k.model ?? '').trim(),
    maksToken: Math.round(angka(k.maks_token, 1500, 64, 8000)),
    suhu: angka(String(k.suhu ?? '').replace(',', '.'), 0.1, 0, 1),
    timeoutMs: Math.round(angka(k.timeout_ms, 90_000, 5_000, 300_000)),
    modeJson: Boolean(k.mode_json),
    versiAnthropic: String(k.versi_anthropic ?? '').trim() || '2023-06-01',
    apiKey: cfg.rahasia?.api_key ?? '',
  };
}

export function normalStt(cfg) {
  const k = cfg.konfigurasi ?? {};
  return {
    penyedia: String(k.penyedia ?? '').trim().toUpperCase() || 'OPENAI_COMPAT',
    baseUrl: potongSlash(k.base_url),
    model: String(k.model ?? '').trim(),
    bahasa: String(k.bahasa ?? '').trim().toLowerCase() || 'id',
    formatRespons: ['verbose_json', 'json'].includes(String(k.format_respons ?? '').trim()) ? String(k.format_respons).trim() : 'verbose_json',
    timeoutMs: Math.round(angka(k.timeout_ms, 180_000, 5_000, 600_000)),
    apiKey: cfg.rahasia?.api_key ?? '',
  };
}

function assertKonfigurasi(c, daftar, nama) {
  if (!daftar.includes(c.penyedia)) throw new AppError(503, 'AI_KONFIGURASI', `${nama}: jenis API "${c.penyedia}" tidak dikenal (pilihan: ${daftar.join(', ')})`);
  if (!c.baseUrl) throw new AppError(503, 'AI_KONFIGURASI', `${nama}: Base URL belum diisi`);
  if (!c.model) throw new AppError(503, 'AI_KONFIGURASI', `${nama}: nama model belum diisi`);
}

/** Ambil teks galat ringkas dari respons penyedia (tanpa menggemakan isi prompt). */
async function galatRespons(res) {
  let pesan = `HTTP ${res.status}`;
  try {
    const j = await res.json();
    const m = j?.error?.message ?? j?.error ?? j?.message ?? j?.detail;
    if (m) pesan += ` — ${String(typeof m === 'string' ? m : JSON.stringify(m)).slice(0, 200)}`;
  } catch {
    // bukan JSON
  }
  return pesan;
}

async function fetchDenganBatas(url, init, timeoutMs) {
  try {
    return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const habis = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new AppError(503, habis ? 'AI_TIMEOUT' : 'AI_TIDAK_TERJANGKAU', habis ? `Penyedia AI tidak merespons dalam ${Math.round(timeoutMs / 1000)} detik` : 'Penyedia AI tidak dapat dihubungi');
  }
}

/**
 * Panggil LLM. TIDAK melakukan gerbang DPIA/batas — pakai gerbang.panggilLlm() dari modul fitur.
 * @param {{ system: string, pesan: string, maksToken?: number, json?: boolean }} p
 * @param {{ penggunaId?: number|null }} [o]
 * @returns {Promise<{ teks: string, tokenMasuk: number, tokenKeluar: number, model: string, penyedia: string, lokasi: string }>}
 */
export async function panggilLlmMentah({ system, pesan, maksToken, json = false }, { penggunaId = null, cfgAktif = null } = {}) {
  const cfg = cfgAktif ?? (await getIntegrasi(KODE_LLM));
  const c = normalLlm(cfg);
  assertKonfigurasi(c, PENYEDIA_LLM, 'AI LLM');
  const lokasi = await lokasiPenyedia(c.baseUrl);
  const maks = Math.min(maksToken ?? c.maksToken, c.maksToken);
  let url;
  let headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let body;
  if (c.penyedia === 'OPENAI_COMPAT') {
    url = `${c.baseUrl}/chat/completions`;
    if (c.apiKey) headers.Authorization = `Bearer ${c.apiKey}`;
    body = { model: c.model, messages: [{ role: 'system', content: system }, { role: 'user', content: pesan }], temperature: c.suhu, max_tokens: maks, stream: false };
    if (json && c.modeJson) body.response_format = { type: 'json_object' };
  } else if (c.penyedia === 'ANTHROPIC') {
    url = `${c.baseUrl}/v1/messages`;
    headers = { ...headers, 'anthropic-version': c.versiAnthropic, ...(c.apiKey ? { 'x-api-key': c.apiKey } : {}) };
    body = { model: c.model, max_tokens: maks, temperature: c.suhu, system, messages: [{ role: 'user', content: pesan }] };
  } else {
    url = `${c.baseUrl}/api/chat`;
    if (c.apiKey) headers.Authorization = `Bearer ${c.apiKey}`;
    body = { model: c.model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: pesan }], options: { temperature: c.suhu, num_predict: maks } };
    if (json && c.modeJson) body.format = 'json';
  }
  const mulai = Date.now();
  let res;
  try {
    res = await fetchDenganBatas(url, { method: 'POST', headers, body: JSON.stringify(body) }, c.timeoutMs);
  } catch (err) {
    // Log integrasi: metadata saja — isi prompt (teks klinis) TIDAK pernah dicatat di sini.
    await logIntegrasi({ kode: KODE_LLM, method: 'POST', endpoint: url, kodeRespon: err.code, pesan: err.message, durasiMs: Date.now() - mulai, request: { model: c.model, penyedia: c.penyedia }, penggunaId });
    throw err;
  }
  if (!res.ok) {
    const pesanGalat = await galatRespons(res);
    await logIntegrasi({ kode: KODE_LLM, method: 'POST', endpoint: url, statusHttp: res.status, pesan: pesanGalat, durasiMs: Date.now() - mulai, request: { model: c.model, penyedia: c.penyedia }, penggunaId });
    throw new AppError(502, 'AI_PENYEDIA_GALAT', `Penyedia AI menolak permintaan (${pesanGalat})`);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new AppError(502, 'AI_PENYEDIA_GALAT', 'Respons penyedia AI bukan JSON');
  }
  let teks = '';
  let tokenMasuk = 0;
  let tokenKeluar = 0;
  if (c.penyedia === 'OPENAI_COMPAT') {
    teks = data?.choices?.[0]?.message?.content ?? '';
    tokenMasuk = Number(data?.usage?.prompt_tokens) || 0;
    tokenKeluar = Number(data?.usage?.completion_tokens) || 0;
  } else if (c.penyedia === 'ANTHROPIC') {
    teks = (Array.isArray(data?.content) ? data.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('');
    tokenMasuk = Number(data?.usage?.input_tokens) || 0;
    tokenKeluar = Number(data?.usage?.output_tokens) || 0;
  } else {
    teks = data?.message?.content ?? '';
    tokenMasuk = Number(data?.prompt_eval_count) || 0;
    tokenKeluar = Number(data?.eval_count) || 0;
  }
  if (typeof teks !== 'string') teks = String(teks ?? '');
  await logIntegrasi({ kode: KODE_LLM, method: 'POST', endpoint: url, statusHttp: res.status, kodeRespon: 'OK', durasiMs: Date.now() - mulai, request: { model: c.model, penyedia: c.penyedia }, response: { token_masuk: tokenMasuk, token_keluar: tokenKeluar }, penggunaId });
  return { teks, tokenMasuk, tokenKeluar, model: c.model, penyedia: c.penyedia, lokasi };
}

/**
 * Transkripsi audio. TIDAK melakukan gerbang — pakai gerbang.transkripsi().
 * @returns {Promise<{ teks: string, durasiDetik: number|null, model: string, penyedia: string, lokasi: string }>}
 */
export async function transkripsiMentah({ buffer, mime, namaFile }, { penggunaId = null, cfgAktif = null } = {}) {
  const cfg = cfgAktif ?? (await getIntegrasi(KODE_STT));
  const c = normalStt(cfg);
  assertKonfigurasi(c, PENYEDIA_STT, 'AI STT');
  const lokasi = await lokasiPenyedia(c.baseUrl);
  const url = `${c.baseUrl}/audio/transcriptions`;
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), namaFile);
  form.append('model', c.model);
  form.append('language', c.bahasa);
  form.append('response_format', c.formatRespons);
  form.append('temperature', '0');
  const headers = { Accept: 'application/json', ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) };
  const mulai = Date.now();
  let res;
  try {
    res = await fetchDenganBatas(url, { method: 'POST', headers, body: form }, c.timeoutMs);
  } catch (err) {
    await logIntegrasi({ kode: KODE_STT, method: 'POST', endpoint: url, kodeRespon: err.code, pesan: err.message, durasiMs: Date.now() - mulai, request: { model: c.model, ukuran: buffer.length }, penggunaId });
    throw err;
  }
  if (!res.ok) {
    const pesanGalat = await galatRespons(res);
    await logIntegrasi({ kode: KODE_STT, method: 'POST', endpoint: url, statusHttp: res.status, pesan: pesanGalat, durasiMs: Date.now() - mulai, request: { model: c.model, ukuran: buffer.length }, penggunaId });
    throw new AppError(502, 'AI_PENYEDIA_GALAT', `Layanan transkripsi menolak permintaan (${pesanGalat})`);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new AppError(502, 'AI_PENYEDIA_GALAT', 'Respons layanan transkripsi bukan JSON');
  }
  const teks = String(data?.text ?? '').trim();
  const durasi = Number(data?.duration);
  await logIntegrasi({ kode: KODE_STT, method: 'POST', endpoint: url, statusHttp: res.status, kodeRespon: 'OK', durasiMs: Date.now() - mulai, request: { model: c.model, ukuran: buffer.length }, response: { durasi: Number.isFinite(durasi) ? durasi : null }, penggunaId });
  return { teks, durasiDetik: Number.isFinite(durasi) ? Math.round(durasi) : null, model: c.model, penyedia: c.penyedia, lokasi };
}

/** WAV PCM 16-bit mono 16 kHz berisi hening (untuk uji koneksi STT tanpa data pasien). */
export function wavHening(detik = 0.5) {
  const sampel = Math.round(16000 * detik);
  const data = sampel * 2;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVE', 8, 'latin1');
  b.write('fmt ', 12, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(data, 40);
  return b;
}

// Uji koneksi dari Konsol — TANPA data pasien.
registerTester(KODE_LLM, async (cfg) => {
  const r = await panggilLlmMentah({ system: 'Anda adalah layanan uji koneksi.', pesan: 'Balas hanya dengan kata: OK', maksToken: 16 }, { cfgAktif: cfg });
  return { ok: true, pesan: `Terhubung (${r.lokasi === 'ON_PREMISE' ? 'on-premise' : 'EKSTERNAL'}) — model ${r.model}, balasan: ${r.teks.slice(0, 40) || '(kosong)'}` };
});
registerTester(KODE_STT, async (cfg) => {
  const r = await transkripsiMentah({ buffer: wavHening(), mime: 'audio/wav', namaFile: 'uji.wav' }, { cfgAktif: cfg });
  return { ok: true, pesan: `Terhubung (${r.lokasi === 'ON_PREMISE' ? 'on-premise' : 'EKSTERNAL'}) — model ${r.model}` };
});
