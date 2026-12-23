/**
 * ADAPTER GENERIK BRIDGING TPA / ASURANSI SWASTA HOST-TO-HOST (N3-05).
 *
 * ASUMSI (dicatat juga di laporan & migrasi 745): TPA di Indonesia (mis. AdMedika, Owlexa, dll.) TIDAK
 * menerbitkan API publik — spesifikasi diberikan kepada RS setelah PKS, dan berbeda antar-TPA. Karena itu
 * adapter ini TIDAK mengarang endpoint resmi siapa pun. SIMRS menetapkan KONTRAK ADAPTER GENERIK (JSON di
 * atas HTTPS) yang path, cara autentikasi, dan nama field respons-nya dikonfigurasi per SLOT KONEKSI
 * (Konsol Sistem → Integrasi → TPA_1 … TPA_6). TPA yang protokolnya berbeda (SOAP, berkas, portal)
 * memerlukan jembatan/middleware kecil yang menerjemahkan ke kontrak ini.
 *
 * KONTRAK (semua POST {base_url}{path_*}, Content-Type application/json):
 *   eligibilitas  { kode_provider, kode_payor, no_peserta, nama, tanggal_lahir, jenis_kelamin, jenis_layanan, tanggal_layanan }
 *                 → {resp_eligible} (true/"Y"/"ELIGIBLE"), {resp_ref}, {resp_plan}, {resp_sisa_limit}, {resp_pesan}
 *   gl_awal       { ref_rs, kode_provider, kode_payor, no_peserta, no_registrasi, jenis_layanan, tanggal_masuk,
 *                   kelas_rawat, dokter, diagnosa:[{kode,tipe}], estimasi_biaya, nilai_diajukan, bagian_pasien_estimasi }
 *   tambahan      { ref_rs, ref_gl, nilai_tambahan, total_biaya_berjalan, tanggungan_berjalan, alasan }
 *   final         { ref_rs, ref_gl, tanggal_pulang_rencana, total_tagihan, diskon, nilai_diajukan, bagian_pasien,
 *                   risk_sharing, rincian_per_kategori:[{sumber,nominal}], diagnosa:[...] }
 *   klaim         { ref_rs, ref_gl, ref_final, no_tagihan, tanggal_tagihan, total_tagihan, diskon, nilai_klaim,
 *                   bagian_pasien, item:[{sumber,deskripsi,qty,harga,subtotal}] }
 *   status        { ref_rs, ref_tpa }
 *   batal         { ref_rs, ref_gl, alasan }                                   (opsional)
 *   Respons keputusan: {resp_status} (dipetakan lewat daftar nilai setuju/tolak/menunggu), {resp_ref},
 *   {resp_nilai} (nilai disetujui), {resp_pesan}. Penolakan bisnis WAJIB dikirim sebagai HTTP 2xx dengan
 *   status tolak; HTTP non-2xx dianggap GAGAL KIRIM (dapat dikirim ulang dengan ref_rs baru).
 *   Autentikasi: API_KEY (header dapat diatur) | BEARER_LOGIN ({path_token} { username, password } → token di
 *   {resp_token}) | BASIC. Opsional: tanda tangan permintaan keluar X-RS-Timestamp + X-RS-Signature =
 *   hex(HMAC-SHA256(rahasia_tanda_tangan, timestamp + "." + body)).
 *
 * WEBHOOK MASUK: POST /api/v1/tpa/webhook/<SLOT>, header X-TPA-Timestamp (detik epoch) & X-TPA-Signature =
 *   hex(HMAC-SHA256(webhook_secret, timestamp + "." + body mentah)), toleransi 5 menit (anti replay).
 *   Body: {wh_event_id} (unik per event), {wh_ref_rs} (ref_rs SIMRS) + field keputusan seperti respons di atas.
 *
 * KEAMANAN: rahasia hanya dari brankas integrasi; URL diperiksa assertUrlAman (anti SSRF) saat dipakai —
 * host jaringan privat (VPN/leased line host-to-host) diizinkan, mode PROD wajib https; pengalihan HTTP
 * ditolak; batas waktu; ukuran respons dibatasi; log integrasi TANPA rahasia & tanpa data pribadi peserta.
 */
import crypto from 'node:crypto';
import { AppError } from '../../core/errors.js';
import { INTEGRASI_DEF, getIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { assertUrlAman, INTEGRASI_LOKAL } from '../../core/url-guard.js';
import { ambilField, petakanStatus, nilaiEligible } from './tpa.calc.js';

export const SLOT = ['TPA_1', 'TPA_2', 'TPA_3', 'TPA_4', 'TPA_5', 'TPA_6'];
export const OPERASI = ['eligibilitas', 'gl_awal', 'tambahan', 'final', 'klaim', 'status', 'batal'];
const MAKS_RESPON = 2 * 1024 * 1024;
const POLA_PATH = /^\/[A-Za-z0-9._~\-/{}]*$/;

for (const [i, kode] of SLOT.entries()) {
  INTEGRASI_DEF[kode] = {
    nama: `TPA / Asuransi swasta — koneksi ${i + 1}`,
    deskripsi:
      'Bridging host-to-host TPA (eligibilitas, GL/LOG awal, tambahan, LOG final, e-claim, status). Kontrak adapter generik SIMRS — path & field respons diatur sesuai dokumen teknis TPA (PKS). Pilih slot ini pada master TPA (menu Bridging TPA). NONAKTIF = kasus dicatat manual.',
    kategori: 'PENJAMIN',
    webhook_path: `/api/v1/tpa/webhook/${kode}`,
    fields: [
      { key: 'nama_tpa', label: 'Nama TPA (catatan)', type: 'text', placeholder: 'mis. TPA mitra' },
      { key: 'base_url', label: 'Base URL API / jembatan TPA', type: 'url', placeholder: 'https://h2h.tpa-mitra.co.id' },
      { key: 'kode_provider', label: 'Kode provider RS di TPA (bawaan)', type: 'text' },
      { key: 'auth', label: 'Autentikasi: API_KEY | BEARER_LOGIN | BASIC', type: 'text', placeholder: 'API_KEY' },
      { key: 'header_api_key', label: 'Nama header API key', type: 'text', placeholder: 'X-API-Key' },
      { key: 'username', label: 'Username (BEARER_LOGIN / BASIC)', type: 'text' },
      { key: 'path_token', label: 'Path login/token (BEARER_LOGIN)', type: 'text', placeholder: '/auth/token' },
      { key: 'resp_token', label: 'Field token pada respons login', type: 'text', placeholder: 'data.token' },
      { key: 'path_eligibilitas', label: 'Path eligibilitas', type: 'text', placeholder: '/eligibility' },
      { key: 'path_gl_awal', label: 'Path GL/LOG awal (pre-auth)', type: 'text', placeholder: '/guarantee/initial' },
      { key: 'path_tambahan', label: 'Path tambahan / top-up GL', type: 'text', placeholder: '/guarantee/additional' },
      { key: 'path_final', label: 'Path LOG final', type: 'text', placeholder: '/guarantee/final' },
      { key: 'path_klaim', label: 'Path kirim klaim (e-claim)', type: 'text', placeholder: '/claim' },
      { key: 'path_status', label: 'Path cek status', type: 'text', placeholder: '/status' },
      { key: 'path_batal', label: 'Path pembatalan GL (opsional)', type: 'text', placeholder: '/guarantee/cancel' },
      { key: 'resp_status', label: 'Field status keputusan', type: 'text', placeholder: 'data.status' },
      { key: 'resp_ref', label: 'Field nomor referensi TPA (No. GL/LOG/klaim)', type: 'text', placeholder: 'data.reference_no' },
      { key: 'resp_nilai', label: 'Field nilai disetujui', type: 'text', placeholder: 'data.approved_amount' },
      { key: 'resp_pesan', label: 'Field pesan/alasan', type: 'text', placeholder: 'data.remarks' },
      { key: 'resp_eligible', label: 'Field eligibilitas (true / Y / ELIGIBLE)', type: 'text', placeholder: 'data.eligible' },
      { key: 'resp_plan', label: 'Field plan/produk manfaat', type: 'text', placeholder: 'data.plan' },
      { key: 'resp_sisa_limit', label: 'Field sisa limit manfaat', type: 'text', placeholder: 'data.remaining_limit' },
      { key: 'status_setuju', label: 'Nilai status = DISETUJUI (pisahkan koma)', type: 'text', placeholder: 'APPROVED,A' },
      { key: 'status_tolak', label: 'Nilai status = DITOLAK (pisahkan koma)', type: 'text', placeholder: 'REJECTED,DECLINED,R' },
      { key: 'status_menunggu', label: 'Nilai status = MENUNGGU (pisahkan koma)', type: 'text', placeholder: 'PENDING,REVIEW,P' },
      { key: 'tambahan_kumulatif', label: 'Nilai disetujui pada TAMBAHAN = total GL kumulatif (bukan selisih)', type: 'bool' },
      { key: 'wh_event_id', label: 'Webhook: field ID event', type: 'text', placeholder: 'event_id' },
      { key: 'wh_ref_rs', label: 'Webhook: field ref_rs SIMRS', type: 'text', placeholder: 'ref_rs' },
      { key: 'batas_waktu_detik', label: 'Batas waktu panggilan (detik)', type: 'number', placeholder: '30' },
      { key: 'password', label: 'Password (BEARER_LOGIN / BASIC)', type: 'password', rahasia: true },
      { key: 'api_key', label: 'API key', type: 'password', rahasia: true },
      { key: 'rahasia_tanda_tangan', label: 'Rahasia tanda tangan permintaan keluar (opsional)', type: 'password', rahasia: true },
      { key: 'webhook_secret', label: 'Rahasia verifikasi webhook (HMAC)', type: 'password', rahasia: true },
    ],
  };
  // Host-to-host TPA lazim lewat VPN / leased line → alamat privat diizinkan (tetap ditolak: metadata/link-local).
  INTEGRASI_LOKAL.add(kode);
}

const PATH_BAWAAN = { resp_status: 'data.status', resp_ref: 'data.reference_no', resp_nilai: 'data.approved_amount', resp_pesan: 'data.remarks', resp_eligible: 'data.eligible', resp_plan: 'data.plan', resp_sisa_limit: 'data.remaining_limit', resp_token: 'data.token', wh_event_id: 'event_id', wh_ref_rs: 'ref_rs' };
export const kfg = (cfg, key) => {
  const v = cfg?.konfigurasi?.[key];
  return v === undefined || v === null || v === '' ? (PATH_BAWAAN[key] ?? '') : v;
};

/** URL operasi; null bila path operasi opsional tidak diisi. */
export function urlOperasi(cfg, operasi, { wajib = true } = {}) {
  const base = String(cfg.konfigurasi?.base_url ?? '').trim().replace(/\/+$/, '');
  const path = String(cfg.konfigurasi?.[`path_${operasi}`] ?? '').trim();
  if (!path) {
    if (wajib) throw new AppError(503, 'INTEGRASI_BELUM_LENGKAP', `Koneksi TPA ${cfg.kode}: path ${operasi} belum diisi di Konsol Integrasi`);
    return null;
  }
  if (!base) throw new AppError(503, 'INTEGRASI_BELUM_LENGKAP', `Koneksi TPA ${cfg.kode}: Base URL belum diisi`);
  if (!POLA_PATH.test(path) || path.includes('..')) throw new AppError(503, 'KONFIGURASI_SALAH', `Koneksi TPA ${cfg.kode}: path ${operasi} harus diawali "/" tanpa query`);
  return `${base}${path}`;
}

async function pastikanUrl(cfg, url) {
  if (cfg.mode === 'PROD' && !/^https:\/\//i.test(url)) throw new AppError(503, 'KONFIGURASI_SALAH', `Koneksi TPA ${cfg.kode}: mode PROD wajib https://`);
  try {
    await assertUrlAman(url, { label: `TPA ${cfg.kode}`, mode: cfg.mode, izinkanPrivat: true });
  } catch (err) {
    throw new AppError(503, 'KONFIGURASI_SALAH', err.message);
  }
}

const tokenCache = new Map(); // slot → { token, exp }

/** Panggilan HTTP mentah (dengan log). */
async function postJson(cfg, url, body, { label, ringkas, headers = {} }) {
  await pastikanUrl(cfg, url);
  const batas = Math.min(120, Math.max(5, Number(cfg.konfigurasi?.batas_waktu_detik) || 30)) * 1000;
  const teksBody = JSON.stringify(body);
  const h = { 'Content-Type': 'application/json', Accept: 'application/json', ...headers };
  if (cfg.rahasia?.rahasia_tanda_tangan) {
    const ts = String(Math.floor(Date.now() / 1000));
    h['X-RS-Timestamp'] = ts;
    h['X-RS-Signature'] = crypto.createHmac('sha256', cfg.rahasia.rahasia_tanda_tangan).update(`${ts}.${teksBody}`).digest('hex');
  }
  const mulai = Date.now();
  let res;
  let teks = '';
  try {
    res = await globalThis.fetch(url, { method: 'POST', headers: h, body: teksBody, signal: AbortSignal.timeout(batas), redirect: 'error' });
    teks = await res.text();
  } catch (err) {
    const pesan = err.name === 'TimeoutError' || err.name === 'AbortError' ? 'batas waktu habis' : err.message;
    await logIntegrasi({ kode: cfg.kode, method: 'POST', endpoint: url, statusHttp: 0, pesan: `${label}: ${pesan}`, durasiMs: Date.now() - mulai, request: ringkas });
    throw new AppError(502, 'TPA_TIDAK_TERHUBUNG', `TPA tidak dapat dihubungi (${label}: ${pesan})`);
  }
  if (teks.length > MAKS_RESPON) throw new AppError(502, 'TPA_GAGAL', 'Respons TPA terlalu besar');
  let json = null;
  try {
    json = teks ? JSON.parse(teks) : null;
  } catch {
    json = null;
  }
  const ringkasRespon = json && typeof json === 'object' ? { status: ambilField(json, kfg(cfg, 'resp_status')) ?? null, ref: ambilField(json, kfg(cfg, 'resp_ref')) ?? null } : null;
  await logIntegrasi({ kode: cfg.kode, method: 'POST', endpoint: url, statusHttp: res.status, kodeRespon: res.ok ? 'OK' : String(res.status), pesan: label, durasiMs: Date.now() - mulai, request: ringkas, response: ringkasRespon });
  if (!res.ok || !json || typeof json !== 'object') {
    const pesan = String((json && (json.message ?? json.error ?? ambilField(json, kfg(cfg, 'resp_pesan')))) ?? teks ?? '').replace(/\s+/g, ' ').slice(0, 160);
    throw new AppError(502, 'TPA_GAGAL', `TPA menolak permintaan (${label}, HTTP ${res.status})${pesan ? `: ${pesan}` : ''}`);
  }
  return json;
}

async function headerAuth(cfg) {
  const mode = String(cfg.konfigurasi?.auth || 'API_KEY').toUpperCase();
  if (mode === 'BASIC') {
    const u = String(cfg.konfigurasi?.username ?? '');
    return { Authorization: `Basic ${Buffer.from(`${u}:${cfg.rahasia?.password ?? ''}`).toString('base64')}` };
  }
  if (mode === 'BEARER_LOGIN') {
    const hit = tokenCache.get(cfg.kode);
    if (hit && hit.exp > Date.now() && hit.base === cfg.konfigurasi?.base_url) return { Authorization: `Bearer ${hit.token}` };
    const url = urlOperasi(cfg, 'token');
    const j = await postJson(cfg, url, { username: cfg.konfigurasi?.username ?? '', password: cfg.rahasia?.password ?? '' }, { label: 'login', ringkas: { username: cfg.konfigurasi?.username ?? '' } });
    const tok = ambilField(j, kfg(cfg, 'resp_token'));
    if (typeof tok !== 'string' || !tok) throw new AppError(502, 'TPA_GAGAL', 'Respons login TPA tidak berisi token');
    // Masa berlaku token tidak diketahui secara umum → simpan 10 menit; 401 berikutnya memaksa login ulang.
    tokenCache.set(cfg.kode, { token: tok, exp: Date.now() + 10 * 60_000, base: cfg.konfigurasi?.base_url });
    return { Authorization: `Bearer ${tok}` };
  }
  if (!cfg.rahasia?.api_key) return {};
  const nama = String(cfg.konfigurasi?.header_api_key || 'X-API-Key');
  if (!/^[A-Za-z0-9-]{1,60}$/.test(nama)) throw new AppError(503, 'KONFIGURASI_SALAH', 'Nama header API key tidak valid');
  return { [nama]: cfg.rahasia.api_key };
}

/**
 * Normalisasi respons keputusan TPA.
 * @returns {{ status:'DISETUJUI'|'DITOLAK'|'MENUNGGU', status_tpa:string|null, ref_tpa:string|null, nilai:number|null, pesan:string|null }}
 */
export function bacaKeputusan(cfg, json) {
  const statusAsli = ambilField(json, kfg(cfg, 'resp_status'));
  const nilaiRaw = ambilField(json, kfg(cfg, 'resp_nilai'));
  const nilai = nilaiRaw === undefined || nilaiRaw === null || nilaiRaw === '' || !Number.isFinite(Number(nilaiRaw)) ? null : Math.max(0, Math.round(Number(nilaiRaw)));
  const ref = ambilField(json, kfg(cfg, 'resp_ref'));
  const pesan = ambilField(json, kfg(cfg, 'resp_pesan'));
  return {
    status: petakanStatus(statusAsli, { setuju: cfg.konfigurasi?.status_setuju, tolak: cfg.konfigurasi?.status_tolak, menunggu: cfg.konfigurasi?.status_menunggu }),
    status_tpa: statusAsli == null ? null : String(statusAsli).slice(0, 40),
    ref_tpa: ref == null || ref === '' ? null : String(ref).slice(0, 80),
    nilai,
    pesan: pesan == null ? null : String(pesan).slice(0, 500),
  };
}

/**
 * Kirim satu operasi ke TPA.
 * @param {*} cfg getIntegrasi(slot)
 * @param {string} operasi salah satu OPERASI
 * @param {object} body
 * @param {object} ringkas ringkasan untuk log (TANPA data pribadi)
 */
export async function kirimOperasi(cfg, operasi, body, ringkas) {
  if (!OPERASI.includes(operasi)) throw new Error(`Operasi TPA tidak dikenal: ${operasi}`);
  const url = urlOperasi(cfg, operasi);
  const headers = await headerAuth(cfg);
  try {
    return await postJson(cfg, url, body, { label: operasi, ringkas, headers });
  } catch (err) {
    // Token kedaluwarsa (BEARER_LOGIN): buang cache & coba sekali lagi.
    if (err.code === 'TPA_GAGAL' && /HTTP 401/.test(err.message) && tokenCache.has(cfg.kode)) {
      tokenCache.delete(cfg.kode);
      return postJson(cfg, url, body, { label: operasi, ringkas, headers: await headerAuth(cfg) });
    }
    throw err;
  }
}

/** Hasil eligibilitas ternormalisasi. */
export function bacaEligibilitas(cfg, json) {
  const sisa = ambilField(json, kfg(cfg, 'resp_sisa_limit'));
  const plan = ambilField(json, kfg(cfg, 'resp_plan'));
  const ref = ambilField(json, kfg(cfg, 'resp_ref'));
  const pesan = ambilField(json, kfg(cfg, 'resp_pesan'));
  return {
    eligible: nilaiEligible(ambilField(json, kfg(cfg, 'resp_eligible'))),
    ref_tpa: ref == null || ref === '' ? null : String(ref).slice(0, 80),
    plan: plan == null || plan === '' ? null : String(typeof plan === 'object' ? JSON.stringify(plan) : plan).slice(0, 150),
    sisa_limit: sisa == null || sisa === '' || !Number.isFinite(Number(sisa)) ? null : Math.max(0, Math.round(Number(sisa))),
    pesan: pesan == null ? null : String(pesan).slice(0, 255),
  };
}

/**
 * Verifikasi webhook (HMAC-SHA256 atas "timestamp.body", toleransi 5 menit). Lempar 401 bila gagal.
 * @returns {object} body JSON
 */
export function verifikasiWebhook(cfg, { rawBody, headers, sekarang = Date.now() }) {
  const secret = cfg.rahasia?.webhook_secret;
  if (!secret) throw new AppError(503, 'INTEGRASI_BELUM_LENGKAP', 'Rahasia webhook TPA belum diisi');
  const ts = String(headers['x-tpa-timestamp'] ?? '');
  const sig = String(headers['x-tpa-signature'] ?? '').toLowerCase();
  if (!/^\d{9,11}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) throw new AppError(401, 'TANDA_TANGAN_SALAH', 'Header tanda tangan webhook tidak ada / tidak valid');
  if (Math.abs(sekarang / 1000 - Number(ts)) > 300) throw new AppError(401, 'TANDA_TANGAN_KEDALUWARSA', 'Timestamp webhook di luar toleransi 5 menit');
  const harap = crypto.createHmac('sha256', secret).update(`${ts}.`).update(rawBody).digest();
  const dapat = Buffer.from(sig, 'hex');
  if (dapat.length !== harap.length || !crypto.timingSafeEqual(dapat, harap)) throw new AppError(401, 'TANDA_TANGAN_SALAH', 'Tanda tangan webhook tidak cocok');
  let json;
  try {
    json = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new AppError(400, 'BAD_REQUEST', 'Body webhook bukan JSON');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new AppError(400, 'BAD_REQUEST', 'Body webhook harus objek JSON');
  return json;
}

for (const kode of SLOT) {
  registerTester(kode, async (cfg) => {
    if (!cfg.konfigurasi?.base_url) return { ok: false, pesan: 'Base URL belum diisi' };
    const kurang = ['eligibilitas', 'gl_awal', 'final', 'klaim'].filter((o) => !cfg.konfigurasi?.[`path_${o}`]);
    if (kurang.length) return { ok: false, pesan: `Path belum diisi: ${kurang.join(', ')}` };
    if (String(cfg.konfigurasi?.auth || 'API_KEY').toUpperCase() === 'BEARER_LOGIN') {
      await headerAuth({ ...cfg, kode });
      return { ok: true, pesan: 'Login TPA berhasil (token diterima). Operasi lain diuji saat transaksi pertama.' };
    }
    await pastikanUrl({ ...cfg, kode }, urlOperasi({ ...cfg, kode }, 'eligibilitas'));
    return { ok: true, pesan: 'Konfigurasi lengkap. Koneksi sebenarnya diuji saat cek eligibilitas pertama (butuh data peserta nyata).' };
  });
}

/** Ambil konfigurasi slot & pastikan aktif (503 INTEGRASI_NONAKTIF yang rapi). */
export async function slotAktif(slot) {
  const cfg = await getIntegrasi(slot);
  if (!cfg.aktif) {
    throw new AppError(503, 'INTEGRASI_NONAKTIF', `${INTEGRASI_DEF[slot]?.nama ?? slot} belum diaktifkan. Super Admin dapat mengisinya di Konsol Sistem → Integrasi, atau kosongkan slot pada master TPA untuk pencatatan manual.`);
  }
  return cfg;
}

/** Hanya untuk tes: kosongkan cache token. */
export function _resetTokenCache() {
  tokenCache.clear();
}
