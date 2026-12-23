/**
 * API CLIENT — satu-satunya pintu frontend untuk bicara ke backend.
 *
 * Fitur:
 *  - Otomatis mengirim cookie login (httpOnly) & header keamanan CSRF
 *  - Jika access token kedaluwarsa (401), otomatis refresh SEKALI lalu ulangi
 *    request. Beberapa request yang gagal bersamaan hanya memicu satu refresh.
 *  - Error backend diubah menjadi `ApiError` dengan pesan Bahasa Indonesia
 *    dan detail per-field (untuk ditampilkan di form).
 *
 * Contoh:
 *   const pasien = await api.get<Pasien[]>('/pasien', { q: 'budi' })
 *   await api.post('/pasien', data)
 */

import { siarkanSesi } from "./sesi-tab";
import { headerSusulan } from "./input-susulan";

export type ApiMeta = { page: number; limit: number; total: number; totalPages: number };
export type ApiList<T> = { data: T[]; meta: ApiMeta };

export class ApiError extends Error {
  status: number;
  code: string;
  /** Pesan error per field, mis. { nik: "NIK harus 16 digit" } */
  fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    if (details && typeof details === "object" && !Array.isArray(details)) {
      this.fields = details as Record<string, string>;
    }
  }
}

const BASE = "/api/v1";

type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>;

function buildUrl(path: string, query?: Query) {
  const url = new URL(`${BASE}${path}`, typeof window === "undefined" ? "http://localhost" : window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v)) v.forEach((item) => url.searchParams.append(k, String(item)));
      else url.searchParams.set(k, String(v));
    }
  }
  return url.pathname + url.search;
}

/**
 * Hasil refresh sesi:
 *  - "ok"       → token baru terpasang, ulangi request
 *  - "habis"    → server menolak (401/403): sesi benar-benar berakhir → ke login
 *  - "gangguan" → jaringan putus / server 5xx / proxy error: JANGAN keluarkan pengguna
 *                 (bisa saja hanya Wi-Fi putus sebentar) — biarkan request gagal biasa.
 */
type HasilRefresh = "ok" | "habis" | "gangguan";

// Satu promise refresh bersama → mencegah "refresh storm".
let refreshing: Promise<HasilRefresh> | null = null;

async function refreshSession(): Promise<HasilRefresh> {
  if (!refreshing) {
    refreshing = fetch(`${BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "X-Requested-With": "simrs" },
    })
      .then((r): HasilRefresh => (r.ok ? "ok" : r.status === 401 || r.status === 403 ? "habis" : "gangguan"))
      .catch((): HasilRefresh => "gangguan")
      .finally(() => {
        setTimeout(() => (refreshing = null), 0);
      });
  }
  return refreshing;
}

/**
 * Perbarui sesi memakai promise refresh BERSAMA (untuk fetch/XHR di luar `api`,
 * mis. unduh berkas & lampiran). Jangan memanggil /auth/refresh sendiri: beberapa
 * refresh paralel dengan token yang sama memboroskan sesi & bisa dianggap pencurian.
 * @returns true bila sesi berhasil diperbarui.
 */
export async function perbaruiSesi(): Promise<boolean> {
  return (await refreshSession()) === "ok";
}

/**
 * Hapus cookie penanda sesi (bukan httpOnly — hanya petunjuk untuk proxy).
 * Wajib saat sesi habis: bila tertinggal, proxy & halaman bisa saling melempar
 * (dashboard ⇄ login) tanpa henti.
 */
export function clearSessionMarker() {
  if (typeof document === "undefined") return;
  document.cookie = "simrs_session=; Max-Age=0; path=/; SameSite=Lax";
}

/** Endpoint auth yang TIDAK boleh memicu refresh otomatis (mencegah putaran tak berujung). */
const TANPA_REFRESH = ["/auth/login", "/auth/refresh", "/auth/logout"];

/** Dipanggil saat sesi benar-benar habis → arahkan ke halaman login. */
function onSessionExpired() {
  if (typeof window === "undefined") return;
  clearSessionMarker();
  siarkanSesi("keluar");
  if (window.location.pathname.startsWith("/login")) return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = `/login?next=${next}&expired=1`;
}

type RequestOptions = {
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
  /** Kembalikan { data, meta } utuh (untuk daftar berpaginasi). */
  withMeta?: boolean;
  /** KEAMANAN: kunci idempotensi — kirim ulang dengan kunci sama tidak diproses dua kali. */
  idempotencyKey?: string;
};

/** Opsi tambahan untuk api.post/put/patch. */
export type MutationOptions = { idempotencyKey?: string };

/** Buat kunci idempotensi acak (dipakai sekali per "niat", mis. satu kali klik Bayar). */
export function newIdempotencyKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Event global untuk penanganan error keamanan di satu tempat:
 *  - "simrs:akses-rahasia" → tampilkan dialog akses darurat (break-the-glass)
 */
export const RAHASIA_EVENT = "simrs:akses-rahasia";

const PESAN_JARINGAN = "Server tidak dapat dihubungi. Periksa koneksi.";

async function request<T>(method: string, path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const isForm = typeof FormData !== "undefined" && opts.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      credentials: "include",
      signal: opts.signal,
      headers: {
        "X-Requested-With": "simrs",
        Accept: "application/json",
        ...(opts.body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
        ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
        // Mode input susulan (pasca-downtime): request yang MENGUBAH data ditandai — lib/input-susulan.ts.
        ...(method !== "GET" && headerSusulan() ? { "X-Input-Susulan": headerSusulan() as string } : {}),
      },
      body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
    });
  } catch (e) {
    // Pembatalan (pindah halaman / query dibatalkan React Query) diteruskan apa adanya.
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    // fetch() melempar TypeError ("Failed to fetch") saat jaringan putus → pesan ramah.
    throw new ApiError(0, "NETWORK_ERROR", PESAN_JARINGAN);
  }

  // Token kedaluwarsa → refresh lalu ulangi sekali. Termasuk /auth/me (pemeriksa
  // sesi AppShell): tanpa ini, tab yang ditinggal berjam-jam selalu dianggap
  // "belum login" walau refresh token masih berlaku.
  if (res.status === 401 && !retried && !TANPA_REFRESH.some((p) => path.startsWith(p))) {
    const hasil = await refreshSession();
    if (hasil === "ok") return request<T>(method, path, opts, true);
    if (hasil === "gangguan") throw new ApiError(0, "NETWORK_ERROR", PESAN_JARINGAN);
    onSessionExpired();
  }

  let json: { success?: boolean; data?: unknown; meta?: ApiMeta; error?: { code: string; message: string; details?: unknown } } | null = null;
  try {
    json = await res.json();
  } catch {
    // respons bukan JSON (mis. server mati / proxy error)
  }

  if (!res.ok || !json?.success) {
    const err = json?.error;
    if (typeof window !== "undefined" && err?.code) {
      // KEAMANAN: akun wajib 2FA tetapi belum mendaftar → arahkan ke halaman pendaftaran.
      if (err.code === "WAJIB_2FA" && !window.location.pathname.startsWith("/akun/keamanan")) {
        window.location.href = "/akun/keamanan?wajib=1";
      }
      // KEAMANAN: rekam medis rahasia → tawarkan akses darurat (break-the-glass).
      if (err.code === "RAHASIA") window.dispatchEvent(new CustomEvent(RAHASIA_EVENT, { detail: err.details ?? {} }));
    }
    throw new ApiError(
      res.status,
      err?.code ?? "NETWORK_ERROR",
      err?.message ?? (res.status >= 500 || res.status === 0 ? PESAN_JARINGAN : `Permintaan gagal (${res.status})`),
      err?.details,
    );
  }

  return (opts.withMeta ? { data: json.data, meta: json.meta } : json.data) as T;
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>("GET", path, { query, signal }),
  list: <T>(path: string, query?: Query, signal?: AbortSignal) => request<ApiList<T>>("GET", path, { query, signal, withMeta: true }),
  post: <T>(path: string, body?: unknown, o?: MutationOptions) => request<T>("POST", path, { body: body ?? {}, ...o }),
  put: <T>(path: string, body?: unknown, o?: MutationOptions) => request<T>("PUT", path, { body: body ?? {}, ...o }),
  patch: <T>(path: string, body?: unknown, o?: MutationOptions) => request<T>("PATCH", path, { body: body ?? {}, ...o }),
  /** DELETE; `body` opsional (mis. { alasan } untuk hapus data klinis/surat). */
  delete: <T>(path: string, body?: unknown) => request<T>("DELETE", path, body === undefined ? {} : { body }),
  upload: <T>(path: string, form: FormData) => request<T>("POST", path, { body: form }),
};

/** Ambil pesan error yang ramah dari error apa pun. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Terjadi kesalahan";
}
