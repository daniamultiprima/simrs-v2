/**
 * JAM LAYAR TV — zona waktu Asia/Jakarta (WIB), dikoreksi dengan jam server.
 *
 * Jam internal TV/mini-PC sering meleset. Setiap respons /display/publik/*
 * membawa `server_time` (waktu RS), selisihnya disimpan di sini sehingga jam
 * di layar mengikuti server.
 */

let selisihMs = 0;

/** "2026-11-04 10:15:30" (WIB) → simpan selisih terhadap jam perangkat. */
export function catatWaktuServer(s: string | null | undefined) {
  if (!s) return;
  const t = Date.parse(`${s.replace(" ", "T")}+07:00`);
  if (Number.isFinite(t)) {
    const d = t - Date.now();
    // Abaikan selisih < 2 detik (latensi jaringan).
    selisihMs = Math.abs(d) < 2_000 ? 0 : d;
  }
}

export const sekarang = () => new Date(Date.now() + selisihMs);

const fmtJam = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtDetik = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", second: "2-digit" });
const fmtTanggal = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtJamAngka = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", hour12: false });
const fmtHari = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" });

/** "10.15" */
export const jamWib = (d: Date) => fmtJam.format(d).replace(":", ".");
/** "05" */
export const detikWib = (d: Date) => fmtDetik.format(d).padStart(2, "0");
/** "Rabu, 4 November 2026" */
export const tanggalWib = (d: Date) => fmtTanggal.format(d);
/** Jam 0–23 di WIB (untuk tema otomatis siang/malam). */
export const jamAngkaWib = (d: Date) => Number(fmtJamAngka.format(d)) % 24;
/** "2026-11-04" di WIB (deteksi ganti hari → muat ulang halaman). */
export const hariWib = (d: Date) => fmtHari.format(d);

/** "2026-11-04 10:15:30" → "10.15" (string waktu RS dari backend). */
export function jamDari(s: string | null | undefined) {
  const m = s?.match(/(\d{2}):(\d{2})/);
  return m ? `${m[1]}.${m[2]}` : "—";
}
