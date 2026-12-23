/**
 * Ambil file terproteksi (lampiran medis) sebagai Blob.
 *
 * File medis hanya bisa diunduh lewat endpoint yang memeriksa login, jadi
 * kita memakai fetch (cookie same-origin ikut terkirim). Jika access token
 * kedaluwarsa (401), sesi diperpanjang sekali lalu request diulang.
 */
import { perbaruiSesi } from "@/lib/api";

export async function fetchFileBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  const get = () => fetch(url, { credentials: "same-origin", signal });
  let res = await get();
  // Refresh BERSAMA: galeri memuat banyak berkas sekaligus → satu refresh saja.
  if (res.status === 401 && (await perbaruiSesi())) res = await get();
  if (!res.ok) {
    // Pesan server (mis. 503 "integrasi belum diaktifkan", 404 "Berkas fisik tidak ditemukan") lebih jelas dari kode status.
    let pesan: string | undefined;
    try {
      pesan = ((await res.json()) as { error?: { message?: string } })?.error?.message;
    } catch {
      /* bukan JSON */
    }
    throw new Error(pesan || (res.status === 403 ? "Anda tidak berhak membuka file ini" : res.status === 404 ? "File tidak ditemukan" : `Gagal memuat file (${res.status})`));
  }
  return res.blob();
}

/** Unduh Blob dengan nama tertentu. */
export function downloadBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/**
 * Cetak Blob (PDF/gambar) memakai iframe tersembunyi → dialog cetak bawaan browser.
 * Untuk gambar, dibungkus halaman HTML sederhana agar pas satu halaman.
 */
export function printBlob(blob: Blob) {
  const href = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const cleanup = () => setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(href);
  }, 60_000);
  if (blob.type.startsWith("image/")) {
    const doc = frame.contentDocument;
    if (!doc) return;
    doc.open();
    doc.write(`<!doctype html><html><head><style>@page{margin:10mm}html,body{margin:0;height:100%}img{max-width:100%;max-height:100%;object-fit:contain;display:block;margin:auto}</style></head><body><img id="i"></body></html>`);
    doc.close();
    const img = doc.getElementById("i") as HTMLImageElement;
    img.onload = () => {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      cleanup();
    };
    img.src = href;
  } else {
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } catch {
        window.open(href, "_blank", "noopener");
      }
      cleanup();
    };
    frame.src = href;
  }
}

/** "1,2 MB" */
export function formatBytes(n: number) {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toLocaleString("id-ID", { maximumFractionDigits: i ? 1 : 0 })} ${units[i]}`;
}
