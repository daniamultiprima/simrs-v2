/**
 * Cermin aturan murni backend modules/kia-neonatal/bbl.rules.js untuk kalkulator di layar
 * (PJB oksimetri, Kramer, Ballard, umur & jendela KN). Backend tetap sumber kebenaran saat menyimpan.
 */

const RE_WAKTU = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/;

/** "YYYY-MM-DD[ HH:mm[:ss]]" → ms (komponen dibaca sebagai UTC agar selisih bebas zona). */
export function waktuMs(s: string | null | undefined): number | null {
  const m = String(s ?? "").match(RE_WAKTU);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}

export function umurJam(lahir: string | null | undefined, waktu: string | null | undefined): number | null {
  const a = waktuMs(lahir);
  const b = waktuMs(waktu);
  return a === null || b === null ? null : Math.floor((b - a) / 3_600_000);
}

/** Umur ringkas: "30 jam" / "3 hari 4 jam". */
export function teksUmur(jam: number | null | undefined): string {
  if (jam === null || jam === undefined) return "-";
  if (jam < 0) return "sebelum lahir";
  if (jam < 72) return `${jam} jam`;
  const h = Math.floor(jam / 24);
  return `${h} hari${jam % 24 ? ` ${jam % 24} jam` : ""}`;
}

export const JENDELA_KN = [
  { ke: 1, label: "KN1", rentang: "6 jam – 2 hari", dariJam: 6, sampaiJam: 72 },
  { ke: 2, label: "KN2", rentang: "hari 3 – 7", dariJam: 72, sampaiJam: 8 * 24 },
  { ke: 3, label: "KN3", rentang: "hari 8 – 28", dariJam: 8 * 24, sampaiJam: 29 * 24 },
] as const;

export function knKe(jam: number | null): number | null {
  if (jam === null || !Number.isFinite(jam)) return null;
  return JENDELA_KN.find((w) => jam >= w.dariJam && jam < w.sampaiJam)?.ke ?? null;
}

// -----------------------------------------------------------------------------
// PJB kritis — oksimetri (tangan kanan + kaki)
// -----------------------------------------------------------------------------
export const PJB_MAKS_PERCOBAAN = 3;
export type HasilPjb = { hasil: "LULUS" | "ULANG" | "GAGAL"; selisih: number; pesan: string };

export function evaluasiPjb(tangan: number | "" | null, kaki: number | "" | null, percobaan = 1): HasilPjb | null {
  if (tangan === "" || kaki === "" || tangan === null || kaki === null) return null;
  if (!Number.isFinite(tangan) || !Number.isFinite(kaki) || tangan < 0 || tangan > 100 || kaki < 0 || kaki > 100) return null;
  const selisih = Math.round(Math.abs(tangan - kaki) * 10) / 10;
  if (tangan < 90 || kaki < 90) return { hasil: "GAGAL", selisih, pesan: "SpO₂ < 90% — GAGAL: evaluasi dokter & ekokardiografi / rujuk" };
  if ((tangan >= 95 || kaki >= 95) && selisih <= 3) return { hasil: "LULUS", selisih, pesan: "Lulus (≥ 95% dan selisih ≤ 3%)" };
  if (percobaan >= PJB_MAKS_PERCOBAAN) return { hasil: "GAGAL", selisih, pesan: `Masih zona ulang pada pemeriksaan ke-${percobaan} — GAGAL: evaluasi dokter & ekokardiografi / rujuk` };
  return { hasil: "ULANG", selisih, pesan: `Zona ulang — ulangi ±1 jam lagi (pemeriksaan ke-${percobaan + 1} dari ${PJB_MAKS_PERCOBAAN})` };
}

// -----------------------------------------------------------------------------
// Kramer
// -----------------------------------------------------------------------------
export const ZONA_KRAMER = [
  { zona: 1, area: "Kepala dan leher", perkiraan: 5, rentang: "4–8" },
  { zona: 2, area: "Badan atas (di atas pusar)", perkiraan: 9, rentang: "5–12" },
  { zona: 3, area: "Badan bawah sampai paha (pusar–lutut)", perkiraan: 12, rentang: "8–16" },
  { zona: 4, area: "Lengan dan tungkai bawah lutut", perkiraan: 15, rentang: "11–18" },
  { zona: 5, area: "Telapak tangan dan telapak kaki", perkiraan: 16, rentang: "> 15" },
] as const;

export type KlasifikasiKramer = "TIDAK_KUNING" | "RINGAN" | "PERIKSA" | "BERAT" | "BERKEPANJANGAN";
export function perkiraanKramer(zona: number | null, jam: number | null): { klasifikasi: KlasifikasiKramer; pesan: string; perkiraan: number | null; rentang: string | null } | null {
  if (zona === null || !Number.isInteger(zona) || zona < 0 || zona > 5) return null;
  if (zona === 0) return { klasifikasi: "TIDAK_KUNING", pesan: "Tidak tampak kuning", perkiraan: null, rentang: null };
  const d = ZONA_KRAMER[zona - 1];
  if (zona === 5 || (jam !== null && jam < 24)) {
    return { klasifikasi: "BERAT", pesan: jam !== null && jam < 24 ? "Kuning muncul < 24 jam — patologis: periksa bilirubin segera / rujuk" : "Kuning sampai telapak — ikterus berat: periksa bilirubin segera / rujuk", perkiraan: d.perkiraan, rentang: d.rentang };
  }
  if (jam !== null && jam >= 14 * 24) return { klasifikasi: "BERKEPANJANGAN", pesan: "Kuning > 14 hari — evaluasi penyebab", perkiraan: d.perkiraan, rentang: d.rentang };
  if (zona >= 3) return { klasifikasi: "PERIKSA", pesan: "Periksa bilirubin serum / transkutan untuk konfirmasi", perkiraan: d.perkiraan, rentang: d.rentang };
  return { klasifikasi: "RINGAN", pesan: "Pantau; ulangi penilaian, cukupi ASI", perkiraan: d.perkiraan, rentang: d.rentang };
}

// -----------------------------------------------------------------------------
// New Ballard Score — 12 butir dengan deskripsi singkat per skor
// -----------------------------------------------------------------------------
export type ItemBallard = { key: string; label: string; kelompok: "neuromuskular" | "fisik"; opsi: { skor: number; teks: string }[] };
const o = (min: number, teks: string[]) => teks.map((t, i) => ({ skor: min + i, teks: t }));

export const ITEM_BALLARD: ItemBallard[] = [
  { key: "postur", label: "Postur", kelompok: "neuromuskular", opsi: o(0, ["Lengan & tungkai ekstensi", "Mulai fleksi pinggul & lutut, lengan ekstensi", "Fleksi tungkai lebih kuat, lengan ekstensi", "Lengan sedikit fleksi, tungkai fleksi & abduksi", "Fleksi penuh lengan & tungkai"]) },
  { key: "jendela_persegi", label: "Jendela persegi (pergelangan)", kelompok: "neuromuskular", opsi: o(-1, ["> 90°", "90°", "60°", "45°", "30°", "0°"]) },
  { key: "rekoil_lengan", label: "Rekoil lengan", kelompok: "neuromuskular", opsi: o(0, ["180°", "140–180°", "110–140°", "90–110°", "< 90°"]) },
  { key: "sudut_popliteal", label: "Sudut popliteal", kelompok: "neuromuskular", opsi: o(-1, ["180°", "160°", "140°", "120°", "100°", "90°", "< 90°"]) },
  { key: "tanda_selempang", label: "Tanda selempang (scarf sign)", kelompok: "neuromuskular", opsi: o(-1, ["Siku melewati aksila kontralateral", "Siku di garis aksila anterior kontralateral", "Siku melewati garis tengah", "Siku di garis tengah", "Siku belum mencapai garis tengah", "Siku di garis aksila ipsilateral"]) },
  { key: "tumit_telinga", label: "Tumit ke telinga", kelompok: "neuromuskular", opsi: o(-1, ["Tumit mencapai telinga", "Hampir mencapai telinga", "Setinggi dagu–hidung", "Setinggi dada", "Setinggi pusar", "Lutut fleksi, tumit jauh"]) },
  { key: "kulit", label: "Kulit", kelompok: "fisik", opsi: o(-1, ["Lengket, rapuh, transparan", "Gelatinosa, merah, tembus pandang", "Licin, merah muda, vena tampak", "Mengelupas superfisial / ruam, sedikit vena", "Pecah-pecah, area pucat, vena jarang", "Seperti perkamen, pecah dalam, tanpa vena", "Seperti kulit, pecah-pecah, keriput"]) },
  { key: "lanugo", label: "Lanugo", kelompok: "fisik", opsi: o(-1, ["Tidak ada", "Jarang", "Banyak", "Menipis", "Area botak", "Sebagian besar botak"]) },
  { key: "permukaan_plantar", label: "Permukaan plantar", kelompok: "fisik", opsi: o(-2, ["Tumit–ibu jari < 40 mm", "Tumit–ibu jari 40–50 mm", "> 50 mm, tanpa garis", "Garis merah samar", "Hanya garis transversal anterior", "Garis 2/3 anterior", "Garis seluruh telapak"]) },
  { key: "payudara", label: "Payudara", kelompok: "fisik", opsi: o(-1, ["Tidak teraba", "Hampir tidak teraba", "Areola datar, tanpa tonjolan", "Areola berbintik, tonjolan 1–2 mm", "Areola menonjol, tonjolan 3–4 mm", "Areola penuh, tonjolan 5–10 mm"]) },
  { key: "mata_telinga", label: "Mata / telinga", kelompok: "fisik", opsi: o(-2, ["Kelopak menyatu erat", "Kelopak menyatu longgar", "Kelopak terbuka, pinna datar tetap terlipat", "Pinna sedikit melengkung, lunak, rekoil lambat", "Pinna melengkung baik, lunak, siap rekoil", "Terbentuk & kokoh, rekoil segera", "Kartilago tebal, telinga kaku"]) },
  { key: "genital", label: "Genital", kelompok: "fisik", opsi: o(-1, ["L: skrotum datar licin · P: klitoris menonjol, labia datar", "L: skrotum kosong, rugae samar · P: klitoris menonjol, labia minora kecil", "L: testis di kanal atas, rugae jarang · P: klitoris menonjol, minora membesar", "L: testis turun, sedikit rugae · P: mayora & minora sama menonjol", "L: testis di bawah, rugae baik · P: mayora besar, minora kecil", "L: testis pendulus, rugae dalam · P: mayora menutupi klitoris & minora"]) },
];

export const ballardKeGestasi = (skor: number) => Math.round((24 + 0.4 * Math.max(-10, Math.min(50, skor))) * 10) / 10;

export function hitungBallard(nilai: Record<string, number | undefined>) {
  let neuromuskular = 0;
  let fisik = 0;
  let terisi = 0;
  for (const it of ITEM_BALLARD) {
    const v = nilai[it.key];
    if (v === undefined) continue;
    terisi += 1;
    if (it.kelompok === "neuromuskular") neuromuskular += v;
    else fisik += v;
  }
  const lengkap = terisi === ITEM_BALLARD.length;
  const total = neuromuskular + fisik;
  return { lengkap, terisi, neuromuskular, fisik, total, gestasi: lengkap ? ballardKeGestasi(total) : null };
}

/** Tanda bahaya otomatis dari TTV (sama dengan backend). */
export function tandaBahayaOtomatis(suhu: number | "", napas: number | ""): string[] {
  const out: string[] = [];
  if (suhu !== "" && Number.isFinite(suhu)) {
    if (suhu >= 37.5) out.push("demam");
    if (suhu < 35.5) out.push("hipotermi");
  }
  if (napas !== "" && Number.isFinite(napas)) {
    if (napas >= 60) out.push("napas_cepat");
    if (napas < 30) out.push("napas_lambat");
  }
  return out;
}

/** "YYYY-MM-DD HH:mm:ss" ↔ <input type="datetime-local"> */
export const keInputWaktu = (w: string | null | undefined) => (w ? w.slice(0, 16).replace(" ", "T") : "");
export const dariInputWaktu = (v: string) => (v ? `${v.replace("T", " ").slice(0, 16)}:00` : null);
