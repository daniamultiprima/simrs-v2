/**
 * MODE INPUT SUSULAN (STARKES MRMIK 13.1) — data pelayanan saat downtime (formulir kertas) yang
 * diinput setelah SIMRS pulih harus dapat dibedakan dari input waktu-nyata.
 *
 * Selama mode aktif, setiap request yang MENGUBAH data membawa header
 *   X-Input-Susulan: k=<id kejadian>; w=<YYYY-MM-DDTHH:mm waktu asli>; a=<alasan (URI-encoded)>
 * yang dicatat backend (modules/downtime/susulan.js) pada setiap entri jejak audit.
 *
 * Disimpan per TAB (sessionStorage): tab lain tidak ikut menandai inputnya sebagai susulan.
 * File ini sengaja tanpa React & tanpa lib/api: diimpor lib/api, yang juga dipakai komponen server.
 * Hook reaktifnya ada di components/layout/downtime-banner.tsx (komponen klien).
 */
export type SesiSusulan = { kejadianId: number; noKejadian: string; waktuAsli: string; alasan: string };

const KUNCI = "simrs:input-susulan";
const EVENT = "simrs:input-susulan";

function baca(): SesiSusulan | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KUNCI);
    if (!raw) return null;
    const s = JSON.parse(raw) as SesiSusulan;
    return Number.isSafeInteger(s?.kejadianId) && s.kejadianId > 0 && typeof s.alasan === "string" ? s : null;
  } catch {
    return null;
  }
}

let cache: SesiSusulan | null | undefined;
/** Snapshot sesi saat ini (untuk useSyncExternalStore di komponen klien). */
export const ambilSesiSusulan = () => (cache === undefined ? (cache = baca()) : cache);

export function aturSesiSusulan(s: SesiSusulan | null) {
  cache = s;
  try {
    if (s) window.sessionStorage.setItem(KUNCI, JSON.stringify(s));
    else window.sessionStorage.removeItem(KUNCI);
  } catch {
    /* penyimpanan diblokir — mode tetap berlaku selama halaman terbuka */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Nilai header X-Input-Susulan, atau null bila mode tidak aktif. */
export function headerSusulan(): string | null {
  const s = ambilSesiSusulan();
  if (!s) return null;
  return [`k=${s.kejadianId}`, s.waktuAsli ? `w=${s.waktuAsli}` : null, `a=${encodeURIComponent(s.alasan)}`].filter(Boolean).join("; ");
}

/** Berlangganan perubahan sesi (untuk useSyncExternalStore di komponen klien). */
export function langgananSesiSusulan(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

