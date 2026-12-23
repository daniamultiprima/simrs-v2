"use client";

/**
 * I18N PORTAL PASIEN (N3-18) — Bahasa Indonesia (bawaan) & Inggris untuk pasien WNA.
 *
 *   const { t, tanggal, rupiah } = usePortalI18n();
 *   t("Hasil MCU", "MCU results")                         → teks sesuai bahasa aktif
 *   t("Antrean hari ini: {kode}", undefined, { kode })     → terjemahan dari kamus (i18n-kamus.ts)
 *
 * Aturan `t(teksIndonesia, en?, vars?)`:
 *  - bahasa "id" → teks Indonesia;
 *  - bahasa "en" → argumen `en` bila ada, lalu kamus (kunci = teks Indonesia persis),
 *    lalu teks Indonesia apa adanya (tidak pernah kosong);
 *  - placeholder `{nama}` diganti dari `vars` untuk kedua bahasa.
 *
 * Pilihan bahasa disimpan di localStorage (`portal_bahasa`, dibungkus try/catch — mode privat/
 * penyimpanan diblokir tetap berfungsi); tanpa pilihan tersimpan, bawaan dari `navigator.language`
 * (en* → en, selain itu id). Dibaca lewat useSyncExternalStore: render server selalu "id",
 * klien menyesuaikan setelah hidrasi tanpa galat hidrasi.
 *
 * Format tanggal/angka/rupiah memakai Intl dengan locale id-ID / en-GB. Mata uang tetap IDR.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { ApiError, errorMessage } from "@/lib/api";
import { rincianGalat } from "@/lib/umpan-balik";
import { parseDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { KAMUS_EN } from "./i18n-kamus";

export type BahasaPortal = "id" | "en";

const KUNCI = "portal_bahasa";
const EVENT = "portal:bahasa";

function bacaTersimpan(): BahasaPortal | null {
  try {
    const v = window.localStorage.getItem(KUNCI);
    return v === "en" || v === "id" ? v : null;
  } catch {
    return null;
  }
}

/** Bahasa dari setelan browser (hanya dipakai bila belum pernah memilih). */
function bahasaBrowser(): BahasaPortal {
  try {
    return /^en\b/i.test(window.navigator.language ?? "") ? "en" : "id";
  } catch {
    return "id";
  }
}

// Cadangan di memori bila localStorage tidak bisa ditulis (pilihan tetap berlaku selama tab terbuka).
let pilihanMemori: BahasaPortal | null = null;

const snapshot = (): BahasaPortal => pilihanMemori ?? bacaTersimpan() ?? bahasaBrowser();
const snapshotServer = (): BahasaPortal => "id";
function berlangganan(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === KUNCI) cb();
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

function simpanBahasa(b: BahasaPortal) {
  pilihanMemori = b;
  try {
    window.localStorage.setItem(KUNCI, b);
  } catch {
    // penyimpanan diblokir → cukup di memori
  }
  window.dispatchEvent(new Event(EVENT));
}

type Nilai = string | Date | null | undefined;
type Vars = Record<string, string | number>;

export type PortalI18n = {
  bahasa: BahasaPortal;
  setBahasa: (b: BahasaPortal) => void;
  /** Locale Intl aktif: "id-ID" | "en-GB". */
  locale: "id-ID" | "en-GB";
  t: (teks: string, en?: string, vars?: Vars) => string;
  /** "17 Nov 2026" */
  tanggal: (v: Nilai, fallback?: string) => string;
  /** "17 November 2026" */
  tanggalPanjang: (v: Nilai, fallback?: string) => string;
  /** "Selasa, 17 November 2026" / "Tuesday, 17 November 2026" */
  tanggalHari: (v: Nilai, fallback?: string) => string;
  /** "17 Nov 2026, 14.05" / "17 Nov 2026, 14:05" */
  tanggalJam: (v: Nilai, fallback?: string) => string;
  /** "14.05" / "14:05" */
  jam: (v: Nilai, fallback?: string) => string;
  angka: (n: number | string | null | undefined, digits?: number) => string;
  rupiah: (n: number | string | null | undefined) => string;
  /** Pesan galat (ApiError/Error) — diterjemahkan bila teksnya dikenal kamus, selain itu apa adanya. */
  galat: (e: unknown) => string;
  /** Padanan `toastGagal` (lib/umpan-balik) untuk portal: pesan utama diterjemahkan; galat per kolom diteruskan ke form. */
  toastGagal: (e: unknown, o?: { judul?: string; setFields?: (f: Record<string, string>) => void }) => void;
};

/** Pola pesan server yang memuat nilai (tidak bisa dicocokkan persis lewat kamus). */
const POLA_EN: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^(.+) tidak ditemukan$/, (m) => `${KAMUS_EN[m[1]] ?? m[1]} not found`],
  [/^Tunggu (\d+) detik sebelum meminta kode baru\.?$/, (m) => `Please wait ${m[1]} seconds before requesting a new code.`],
  [/^Masih ada (\d+) permintaan yang diproses\..*$/, (m) => `You still have ${m[1]} request(s) in progress. Please wait until they are completed before submitting another.`],
];

/** Terjemahan pesan server ke bahasa Inggris (null bila tidak dikenal). */
export function terjemahPesanServer(pesan: string): string | null {
  const p = pesan.trim();
  if (KAMUS_EN[p]) return KAMUS_EN[p];
  for (const [re, f] of POLA_EN) {
    const m = re.exec(p);
    if (m) return f(m);
  }
  return null;
}

const ganti = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : m)) : s);

/** Bangun objek i18n untuk satu bahasa (murni — dipakai provider & bawaan tanpa provider). */
function buatI18n(bahasa: BahasaPortal, setBahasa: (b: BahasaPortal) => void): PortalI18n {
  const locale = bahasa === "en" ? "en-GB" : "id-ID";
  const fTgl = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const fTglPanjang = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" });
  const fTglHari = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const fJam = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  const fRupiah = new Intl.NumberFormat(locale, { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const fmt = (f: Intl.DateTimeFormat) => (v: Nilai, fallback = "-") => {
    const d = parseDate(v);
    return d && !Number.isNaN(d.getTime()) ? f.format(d) : fallback;
  };
  const tanggal = fmt(fTgl);
  const jam = fmt(fJam);
  const galat = (e: unknown) => {
    const pesan = errorMessage(e);
    return bahasa === "en" ? (terjemahPesanServer(pesan) ?? pesan) : pesan;
  };
  return {
    bahasa,
    setBahasa,
    locale,
    t: (teks, en, vars) => ganti(bahasa === "en" ? (en ?? KAMUS_EN[teks] ?? teks) : teks, vars),
    tanggal,
    tanggalPanjang: fmt(fTglPanjang),
    tanggalHari: fmt(fTglHari),
    jam,
    tanggalJam: (v, fallback = "-") => {
      const d = parseDate(v);
      return d && !Number.isNaN(d.getTime()) ? `${tanggal(d)}, ${jam(d)}` : fallback;
    },
    angka: (n, digits = 0) => {
      const v = Number(n ?? 0);
      return Number.isFinite(v) ? v.toLocaleString(locale, { maximumFractionDigits: digits }) : "0";
    },
    rupiah: (n) => {
      const v = Number(n ?? 0);
      return fRupiah.format(Number.isFinite(v) ? v : 0);
    },
    galat,
    toastGagal: (e, o = {}) => {
      if (e instanceof ApiError && e.fields && o.setFields) o.setFields(e.fields);
      const pesan = galat(e);
      // Rincian per kolom berasal dari validasi server (Bahasa Indonesia) — tetap ditampilkan agar jelas kolom mana.
      const rinci = rincianGalat(e, { kecuali: errorMessage(e) });
      toast.error(o.judul ? `${o.judul}: ${pesan}` : pesan, rinci ? { description: rinci, classNames: { description: "whitespace-pre-line" } } : undefined);
    },
  };
}

const Ctx = createContext<PortalI18n | null>(null);
// Komponen portal yang dirender di luar provider (mis. uji/cetak) tetap berfungsi dalam Bahasa Indonesia.
const BAWAAN = buatI18n("id", () => undefined);

export function PortalI18nProvider({ children }: { children: ReactNode }) {
  const bahasa = useSyncExternalStore(berlangganan, snapshot, snapshotServer);
  const setBahasa = useCallback((b: BahasaPortal) => simpanBahasa(b), []);
  const nilai = useMemo(() => buatI18n(bahasa, setBahasa), [bahasa, setBahasa]);

  // Atribut lang dokumen mengikuti pilihan (pembaca layar & tanda hubung otomatis).
  useEffect(() => {
    document.documentElement.lang = bahasa;
    return () => {
      document.documentElement.lang = "id";
    };
  }, [bahasa]);

  return <Ctx.Provider value={nilai}>{children}</Ctx.Provider>;
}

export function usePortalI18n(): PortalI18n {
  return useContext(Ctx) ?? BAWAAN;
}

/** Pemilih bahasa ringkas (ID / EN) — dipasang di header portal & halaman masuk. */
export function PemilihBahasa({ className }: { className?: string }) {
  const { bahasa, setBahasa, t } = usePortalI18n();
  const opsi: { kode: BahasaPortal; label: string; nama: string }[] = [
    { kode: "id", label: "ID", nama: "Bahasa Indonesia" },
    { kode: "en", label: "EN", nama: "English" },
  ];
  return (
    <div role="group" aria-label={t("Pilih bahasa", "Choose language")} className={cn("inline-flex shrink-0 rounded-lg border border-border bg-surface p-0.5", className)}>
      {opsi.map((o) => (
        <button
          key={o.kode}
          type="button"
          lang={o.kode}
          aria-pressed={bahasa === o.kode}
          aria-label={o.nama}
          title={o.nama}
          onClick={() => setBahasa(o.kode)}
          className={cn(
            "h-7 min-w-9 rounded-md px-2 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-primary-500",
            bahasa === o.kode ? "bg-primary-600 text-white" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
