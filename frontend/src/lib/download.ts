/**
 * UNDUH BERKAS DARI API (ekspor server, templat impor, dll.) dengan cookie login.
 *
 *   await downloadFromApi("/ekspor/pasien", { format: "xlsx", q: "budi" });
 *
 * Nama berkas diambil dari header Content-Disposition server (mis. pasien-2026-11-04.xlsx).
 * Jika sesi kedaluwarsa (401) → refresh sekali lalu ulangi. Galat JSON dari server
 * diubah menjadi Error berpesan Bahasa Indonesia.
 */
import { perbaruiSesi } from "./api";

type Query = Record<string, string | number | boolean | null | undefined>;

function buildUrl(path: string, query?: Query) {
  const url = new URL(`/api/v1${path}`, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === "") continue;
    url.searchParams.set(k, String(v));
  }
  return url.pathname + url.search;
}

function filenameFrom(res: Response, fallback: string) {
  const cd = res.headers.get("Content-Disposition") ?? "";
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (star) return decodeURIComponent(star);
  return cd.match(/filename="?([^";]+)"?/i)?.[1] ?? fallback;
}

/** Simpan Blob sebagai berkas di perangkat pengguna. */
export function saveBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export async function downloadFromApi(path: string, query?: Query, fallbackName = "unduhan"): Promise<string> {
  const go = () => fetch(buildUrl(path, query), { credentials: "include", headers: { "X-Requested-With": "simrs" } });
  let res = await go();
  if (res.status === 401 && (await perbaruiSesi())) res = await go();
  if (!res.ok) {
    let msg = `Unduhan gagal (${res.status})`;
    try {
      const j = await res.json();
      msg = j?.error?.message ?? msg;
      const det = j?.error?.details;
      if (det && typeof det === "object") msg += `: ${Object.values(det as Record<string, string>).join(", ")}`;
    } catch {
      // bukan JSON
    }
    throw new Error(msg);
  }
  const name = filenameFrom(res, fallbackName);
  saveBlob(await res.blob(), name);
  return name;
}

/** Tanggal hari ini YYYY-MM-DD (zona lokal) — untuk nama berkas <modul>-<tanggal>. */
export function hariIni() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
