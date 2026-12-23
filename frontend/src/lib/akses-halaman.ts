/**
 * IZIN HALAMAN — dipakai <PenjagaHalaman> (app-shell) agar halaman yang dibuka langsung lewat URL
 * oleh peran tanpa izin menampilkan "Anda tidak memiliki akses", bukan tabel kosong / "Gagal memuat" / 403.
 *
 * Sumber: src/config/akses-halaman.json — izin rute menu IDENTIK dengan menu backend
 * (backend/src/config/menus/*.js), diuji backend/tests/r2-sweep-akses-halaman.test.js.
 * Keamanan sebenarnya tetap di backend; ini hanya tampilan yang jujur.
 */
import data from "@/config/akses-halaman.json";

type Aturan = { pola: string[]; izin: string[]; dinamis: number };

const ATURAN: Aturan[] = Object.entries(data.halaman as Record<string, string[]>)
  .map(([rute, izin]) => {
    const pola = rute.split("/").filter(Boolean);
    return { pola, izin, dinamis: pola.filter((s) => s.startsWith("[")).length };
  })
  // Paling spesifik dulu: lebih banyak segmen, lalu lebih sedikit segmen dinamis ([id]).
  .sort((a, b) => b.pola.length - a.pola.length || a.dinamis - b.dinamis);

/**
 * Izin yang dibutuhkan untuk `pathname` (cukup salah satu), atau null bila halaman terbuka
 * untuk semua pengguna login. Rute tanpa entri mewarisi awalan terpanjang yang cocok.
 */
export function izinHalaman(pathname: string): string[] | null {
  const seg = pathname.split("?")[0].split("/").filter(Boolean);
  for (const a of ATURAN) {
    if (a.pola.length > seg.length) continue;
    if (a.pola.every((p, i) => p.startsWith("[") || p === seg[i])) return a.izin.length ? a.izin : null;
  }
  return null;
}
