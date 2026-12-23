/**
 * KLIEN HTTP SATUSEHAT (Kemenkes) — OAuth2 + FHIR R4.
 *
 *  - Token client_credentials di-cache sampai 60 detik sebelum kedaluwarsa
 *  - 429 / 5xx / gangguan jaringan → dicoba ulang (backoff 1s, 3s). POST (tidak idempoten)
 *    hanya diulang langsung bila pasti belum diproses server (401/429/503); gangguan
 *    jaringan/5xx lain pada POST diserahkan ke worker (yang mencari Encounter dulu)
 *    agar resource tidak terbuat ganda setelah timeout.
 *  - 4xx lain (data ditolak) → langsung dilempar dengan pesan OperationOutcome
 *  - Redirect ditolak (anti SSRF lewat pengalihan ke alamat internal).
 *  - Setiap panggilan dicatat di integrasi_log TANPA token/rahasia dan tanpa data
 *    pribadi: NIK di URL disamarkan, body request/response diringkas (resourceType/id).
 */
import { AppError } from '../../core/errors.js';
import { getIntegrasi, logIntegrasi, requireIntegrasi } from '../../core/integrasi.js';

const KODE = 'SATUSEHAT';
const TIMEOUT_MS = 20_000;
const tokenCache = new Map(); // key: auth_url|client_id → { token, exp }
const tokenInflight = new Map(); // key → Promise<token> (cegah permintaan token ganda bersamaan)

/** Error dari SATUSEHAT; `retryable` = boleh dicoba ulang otomatis. */
export class SatusehatError extends AppError {
  constructor(status, message, { retryable = false, body = null } = {}) {
    super(status >= 500 || status === 0 ? 502 : status === 429 ? 429 : 422, 'SATUSEHAT_ERROR', message);
    this.httpStatus = status;
    this.retryable = retryable;
    this.body = body;
  }
}

/** Ringkas pesan OperationOutcome agar mudah dibaca petugas. */
export function outcomeMessage(body) {
  const issues = body?.issue ?? body?.entry?.flatMap((e) => e?.response?.outcome?.issue ?? []) ?? [];
  if (Array.isArray(issues) && issues.length) {
    return issues
      .slice(0, 5)
      .map((i) => [i.details?.text, i.diagnostics, i.expression?.join?.(', ')].filter(Boolean).join(' — '))
      .filter(Boolean)
      .join(' | ');
  }
  return body?.message ?? body?.error_description ?? body?.error ?? null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, init) {
  const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { message: text.slice(0, 300) };
  }
  return { status: res.status, body };
}

/** Ambil access token (cache). */
export async function getToken(cfg, { force = false } = {}) {
  const { auth_url: authUrl, client_id: clientId } = cfg.konfigurasi;
  const secret = cfg.rahasia.client_secret;
  if (!authUrl || !clientId || !secret) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Auth URL, Client ID, dan Client Secret SATUSEHAT belum lengkap');
  const key = `${authUrl}|${clientId}`;
  const hit = tokenCache.get(key);
  if (!force && hit && hit.exp > Date.now()) return hit.token;
  if (!force && tokenInflight.has(key)) return tokenInflight.get(key);
  const p = mintaToken(authUrl, clientId, secret, key).finally(() => tokenInflight.delete(key));
  tokenInflight.set(key, p);
  return p;
}

async function mintaToken(authUrl, clientId, secret, key) {
  const started = Date.now();
  const url = `${String(authUrl).replace(/\/$/, '')}/accesstoken?grant_type=client_credentials`;
  let r;
  try {
    r = await fetchJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: secret }).toString(),
    });
  } catch (err) {
    await logIntegrasi({ kode: KODE, method: 'POST', endpoint: 'oauth2/accesstoken', statusHttp: 0, pesan: err.message, durasiMs: Date.now() - started });
    throw new SatusehatError(0, `Tidak bisa terhubung ke server SATUSEHAT: ${err.message}`, { retryable: true });
  }
  await logIntegrasi({ kode: KODE, method: 'POST', endpoint: 'oauth2/accesstoken', statusHttp: r.status, kodeRespon: r.status, pesan: r.status === 200 ? 'token OK' : outcomeMessage(r.body), durasiMs: Date.now() - started });
  if (r.status !== 200 || !r.body?.access_token) {
    throw new SatusehatError(r.status, `Gagal mendapatkan token SATUSEHAT: ${outcomeMessage(r.body) ?? r.status}`, { retryable: r.status >= 500 || r.status === 429 });
  }
  const ttl = Math.max(60, Number(r.body.expires_in ?? 3599) - 60) * 1000;
  tokenCache.set(key, { token: r.body.access_token, exp: Date.now() + ttl });
  return r.body.access_token;
}

/** Hapus cache token (mis. setelah kredensial diganti). */
export function clearTokenCache() {
  tokenCache.clear();
  tokenInflight.clear();
}

// ---- Log tanpa data pribadi -------------------------------------------------
/** Samarkan NIK / nomor 16 digit di URL (mis. Patient?identifier=…/nik|3201…). */
export const samarkanUrl = (s) => String(s ?? '').replace(/(\d{4})\d{8}(\d{4})/g, '$1••••••••$2');

/**
 * Ringkas body FHIR untuk integrasi_log: hanya resourceType/id/status (tanpa nama, NIK,
 * diagnosis, dsb.). OperationOutcome disimpan utuh (dibutuhkan untuk menelusuri penolakan).
 */
export function ringkasLog(body) {
  if (body == null || typeof body !== 'object') return body ?? null;
  if (body.resourceType === 'OperationOutcome') return body;
  if (body.resourceType === 'Bundle') {
    const entry = (body.entry ?? []).slice(0, 50).map((e) =>
      Object.fromEntries(
        Object.entries({
          resourceType: e?.resource?.resourceType,
          id: e?.resource?.id,
          status: e?.response?.status,
          location: e?.response?.location,
          outcome: e?.response?.outcome?.issue ? e.response.outcome : undefined,
        }).filter(([, v]) => v !== undefined),
      ),
    );
    return { resourceType: 'Bundle', type: body.type, total: body.total, entry, jumlah_entry: body.entry?.length ?? 0 };
  }
  if (body.resourceType) return { resourceType: body.resourceType, id: body.id, status: body.status };
  // Respons non-FHIR (KFA, pesan galat): bukan data pasien — simpan ringkas.
  return body;
}

/**
 * Panggil FHIR API.
 * @param {'GET'|'POST'|'PUT'|'PATCH'} method
 * @param {string} path  mis. "/Patient?identifier=..." atau "" (root untuk Bundle)
 * @param {any} [body]
 * @param {{ cfg?: any, penggunaId?: number, baseOverride?: string }} [opts]
 */
export async function fhirRequest(method, path, body, opts = {}) {
  const cfg = opts.cfg ?? (await requireIntegrasi(KODE));
  const base = String(opts.baseOverride ?? cfg.konfigurasi.base_url ?? '').replace(/\/$/, '');
  if (!base) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'FHIR Base URL SATUSEHAT belum diisi');
  const url = `${base}${path}`;

  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(attempt === 1 ? 1000 : 3000);
    const started = Date.now();
    let r;
    let terkirim = false; // permintaan FHIR (bukan token) sudah dilepas ke jaringan
    try {
      const token = await getToken(cfg, { force: attempt > 0 && lastErr?.httpStatus === 401 });
      terkirim = true;
      r = await fetchJson(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': opts.contentType ?? 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      if (err instanceof SatusehatError && !err.retryable) throw err;
      // Kesalahan konfigurasi (mis. kredensial belum lengkap) bukan gangguan jaringan → jangan diulang.
      if (err instanceof AppError && !(err instanceof SatusehatError)) throw err;
      lastErr = err instanceof SatusehatError ? err : new SatusehatError(0, `Gangguan jaringan ke SATUSEHAT: ${err.message}`, { retryable: true });
      await logIntegrasi({ kode: KODE, method, endpoint: samarkanUrl(path || '/'), statusHttp: 0, pesan: lastErr.message, durasiMs: Date.now() - started, penggunaId: opts.penggunaId });
      // POST bisa saja sudah diproses server sebelum koneksi putus → jangan diulang di sini.
      if (method === 'POST' && terkirim) throw lastErr;
      continue;
    }
    const msg = r.status < 300 ? 'OK' : outcomeMessage(r.body);
    await logIntegrasi({
      kode: KODE,
      method,
      endpoint: samarkanUrl(path || '/').slice(0, 300),
      statusHttp: r.status,
      kodeRespon: r.status,
      pesan: msg,
      durasiMs: Date.now() - started,
      request: ringkasLog(body),
      response: ringkasLog(r.body),
      penggunaId: opts.penggunaId,
    });
    if (r.status < 300) return r.body;
    const retryable = r.status === 429 || r.status >= 500 || r.status === 401;
    lastErr = new SatusehatError(r.status, `SATUSEHAT menolak (${r.status}): ${msg ?? 'tanpa pesan'}`, { retryable, body: r.body });
    if (!retryable) throw lastErr;
    // POST: hanya diulang langsung bila pasti belum diproses (401 token, 429 batas, 503 sibuk).
    if (method === 'POST' && ![401, 429, 503].includes(r.status)) throw lastErr;
  }
  throw lastErr;
}

/** Konfigurasi aktif (untuk modul lain yang perlu Organization ID). */
export async function getConfig() {
  return getIntegrasi(KODE);
}
