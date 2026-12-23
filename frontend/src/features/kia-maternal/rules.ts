/**
 * Hitungan klinis KIA maternal di form (cermin ringkas backend modules/kia-maternal/maternal.rules.js —
 * server tetap menghitung ulang & menjadi sumber kebenaran).
 *  - HPL Naegele = HPHT + 280 hari; UK dari HPL (HPL koreksi USG ikut terpakai).
 *  - Trimester Buku KIA dari minggu genap: TM1 ≤ 12, TM2 13–24, TM3 ≥ 25.
 *  - KF1 6 jam–2 hari, KF2 3–7, KF3 8–28, KF4 29–42 hari (Permenkes 21/2021 Ps. 21).
 */
export const HARI_KEHAMILAN = 280;
export const BATAS_LILA_KEK = 23.5;
export const BATAS_HB_ANEMIA = 11;

const RE = /^(\d{4})-(\d{2})-(\d{2})/;
const keUtc = (t?: string | null) => {
  const m = RE.exec(String(t ?? ""));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
};

export function tambahHari(tgl: string | null | undefined, n: number): string | null {
  const ms = keUtc(tgl);
  return Number.isNaN(ms) ? null : new Date(ms + n * 86_400_000).toISOString().slice(0, 10);
}
export function selisihHari(a?: string | null, b?: string | null): number | null {
  const x = keUtc(a);
  const y = keUtc(b);
  return Number.isNaN(x) || Number.isNaN(y) ? null : Math.round((y - x) / 86_400_000);
}
export const hplNaegele = (hpht?: string | null) => tambahHari(hpht, HARI_KEHAMILAN);

export type UsiaKehamilan = { minggu: number; hari: number; total_hari: number };
export function usiaKehamilan(hpl: string | null | undefined, tanggal: string | null | undefined): UsiaKehamilan | null {
  const d = selisihHari(tambahHari(hpl, -HARI_KEHAMILAN), tanggal);
  if (d === null || d < 0) return null;
  return { minggu: Math.floor(d / 7), hari: d % 7, total_hari: d };
}
export const trimester = (minggu: number | null | undefined) => (minggu === null || minggu === undefined || minggu < 0 ? null : minggu <= 12 ? 1 : minggu <= 24 ? 2 : 3);
export const teksUk = (uk: { minggu: number; hari: number } | null | undefined) => (uk ? `${uk.minggu} minggu${uk.hari ? ` ${uk.hari} hari` : ""}` : "-");

export type Peringatan = { kode: string; tingkat: "warning" | "danger"; pesan: string };

type NilaiAnc = { td_sistolik?: number | null; td_diastolik?: number | null; lila_cm?: number | null; hb?: number | null; djj?: number | null; protein_urin?: string | null };
const ada = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Peringatan langsung di form ANC: LiLA KEK, TD ≥ 140/90 (preeklampsia), Hb < 11 (anemia), DJJ. */
export function peringatanAnc(a: NilaiAnc): Peringatan[] {
  const out: Peringatan[] = [];
  const sis = a.td_sistolik;
  const dia = a.td_diastolik;
  const ht = (ada(sis) && sis >= 140) || (ada(dia) && dia >= 90);
  if ((ada(sis) && sis >= 160) || (ada(dia) && dia >= 110)) out.push({ kode: "HIPERTENSI_BERAT", tingkat: "danger", pesan: `TD ${sis ?? "-"}/${dia ?? "-"} ≥ 160/110 mmHg — hipertensi berat, waspada preeklampsia berat` });
  else if (ht) out.push({ kode: "HIPERTENSI", tingkat: "warning", pesan: `TD ${sis ?? "-"}/${dia ?? "-"} ≥ 140/90 mmHg — skrining preeklampsia (periksa protein urin)` });
  if (ht && ["POS1", "POS2", "POS3", "POS4"].includes(a.protein_urin ?? "")) out.push({ kode: "PREEKLAMPSIA", tingkat: "danger", pesan: "Hipertensi + proteinuria — curiga preeklampsia, tatalaksana/rujuk" });
  if (ada(a.lila_cm) && a.lila_cm < BATAS_LILA_KEK) out.push({ kode: "KEK", tingkat: "warning", pesan: `LiLA ${a.lila_cm} cm < ${BATAS_LILA_KEK} cm — Kurang Energi Kronis (KEK)` });
  if (ada(a.hb) && a.hb < 7) out.push({ kode: "ANEMIA_BERAT", tingkat: "danger", pesan: `Hb ${a.hb} g/dL < 7 — anemia berat` });
  else if (ada(a.hb) && a.hb < BATAS_HB_ANEMIA) out.push({ kode: "ANEMIA", tingkat: "warning", pesan: `Hb ${a.hb} g/dL < ${BATAS_HB_ANEMIA} — anemia pada kehamilan` });
  if (ada(a.djj) && (a.djj < 120 || a.djj > 160)) out.push({ kode: "DJJ", tingkat: "danger", pesan: `DJJ ${a.djj}/menit di luar 120–160` });
  return out;
}

export const JENDELA_KF = [
  { ke: 1, dari: 0, sampai: 2, label: "6 jam – 2 hari" },
  { ke: 2, dari: 3, sampai: 7, label: "3 – 7 hari" },
  { ke: 3, dari: 8, sampai: 28, label: "8 – 28 hari" },
  { ke: 4, dari: 29, sampai: 42, label: "29 – 42 hari" },
] as const;

const keMs = (w?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(w ?? ""));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) : NaN;
};

/** KF ke- dari waktu persalinan & waktu kunjungan ("YYYY-MM-DD HH:mm" / "YYYY-MM-DDTHH:mm"). */
export function kfKe(waktuPersalinan?: string | null, waktu?: string | null): { ke: number | null; hari: number | null; galat: string | null } {
  const a = keMs(waktuPersalinan);
  const b = keMs(waktu);
  if (Number.isNaN(a) || Number.isNaN(b)) return { ke: null, hari: null, galat: null };
  const hari = selisihHari(waktuPersalinan, waktu);
  if (b < a) return { ke: null, hari, galat: "Waktu kunjungan sebelum persalinan" };
  if (b - a < 6 * 3_600_000) return { ke: null, hari, galat: "KF1 paling cepat 6 jam pascasalin" };
  const j = JENDELA_KF.find((w) => hari !== null && hari >= w.dari && hari <= w.sampai);
  return j ? { ke: j.ke, hari, galat: null } : { ke: null, hari, galat: "Di luar masa nifas (> 42 hari)" };
}

type NilaiNifas = { td_sistolik?: number | null; td_diastolik?: number | null; suhu?: number | null; nadi?: number | null; perdarahan_ml?: number | null; epds_skor?: number | null; epds_menyakiti_diri?: boolean };
export function peringatanNifas(n: NilaiNifas): Peringatan[] {
  const out: Peringatan[] = [];
  if ((ada(n.td_sistolik) && n.td_sistolik >= 140) || (ada(n.td_diastolik) && n.td_diastolik >= 90)) out.push({ kode: "HIPERTENSI", tingkat: "warning", pesan: "TD ≥ 140/90 mmHg — waspada preeklampsia pascasalin" });
  if (ada(n.suhu) && n.suhu >= 38) out.push({ kode: "DEMAM", tingkat: "danger", pesan: `Suhu ${n.suhu} °C ≥ 38 — curiga infeksi nifas` });
  if (ada(n.nadi) && n.nadi > 100) out.push({ kode: "TAKIKARDIA", tingkat: "warning", pesan: `Nadi ${n.nadi}/menit > 100` });
  if (ada(n.perdarahan_ml) && n.perdarahan_ml >= 500) out.push({ kode: "HPP", tingkat: "danger", pesan: `Perdarahan ${n.perdarahan_ml} mL ≥ 500 — perdarahan pascasalin` });
  if (n.epds_menyakiti_diri) out.push({ kode: "EPDS_10", tingkat: "danger", pesan: "Ada pikiran menyakiti diri — evaluasi segera" });
  else if (ada(n.epds_skor) && n.epds_skor >= 13) out.push({ kode: "EPDS", tingkat: "warning", pesan: `EPDS ${n.epds_skor} ≥ 13 — kemungkinan depresi pascasalin` });
  return out;
}

export const nadaRisiko = (k?: string | null) => (k === "KRST" ? "danger" : k === "KRT" ? "warning" : "success") as "danger" | "warning" | "success";
