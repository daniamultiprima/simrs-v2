"use client";

/**
 * FORMAT DOKUMEN & EKSPOR — konfigurasi per RS yang diatur Super Admin
 * (Pengaturan → Format Dokumen & Ekspor; backend modules/format-dokumen, registri config/dokumen/*.js).
 *
 *  - useFormatDokumen()   konfigurasi EFEKTIF dokumen cetak halaman ini (dikenali dari rute
 *                          /cetak/<kode>/..., atau `kode` eksplisit). null = dokumen tidak terdaftar
 *                          → komponen cetak memakai perilaku lamanya.
 *  - ambilFormatEkspor()  konfigurasi efektif ekspor (dikenali dari `kode` atau nama berkas bawaan).
 *  - FormatDokumenContext pratinjau di editor Super Admin menyuntikkan konfigurasi DRAF lewat context.
 *
 * Cache: TanStack Query (60 dtk) + cache backend yang dibersihkan saat disimpan; tab cetak baru
 * selalu memuat ulang → perubahan Super Admin langsung berlaku pada cetakan berikutnya.
 */
import { createContext, useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";

export type Margin = { atas: number; kanan: number; bawah: number; kiri: number };
export type BlokTtd = { asal: string; label: string; tampil: boolean };
export type FormatTtd = {
  tampil_kota_tanggal: boolean;
  kota: string;
  tampil_nama: boolean;
  tampil_nip: boolean;
  tampil_sip: boolean;
  tte_qr: boolean;
  blok: BlokTtd[];
  tambahan: { label: string; nama: string }[];
};

/** Field yang bisa diubah Super Admin (disimpan jarang = selisih dari bawaan). */
export type FormatDokumenNilai = {
  kertas: string;
  orientasi: "potret" | "lanskap";
  kustom_lebar: number;
  kustom_tinggi: number;
  margin: Margin;
  font: string;
  ukuran_font: number;
  tampilkan_kop: boolean;
  tampilkan_logo: boolean;
  tampilkan_logo_kanan: boolean;
  tampilkan_judul: boolean;
  tampilkan_qr: boolean;
  tampilkan_footer: boolean;
  teks_footer: string;
  nomor_halaman: boolean;
  watermark: string;
  judul: string;
  baris_header: string[];
  baris_footer: string[];
  ttd: FormatTtd;
  salinan: number;
  bagian: Record<string, boolean>;
  label: { jumlah: number } | null;
};

export type JenisKertas = "lembar" | "gulungan" | "label";
export type KomponenCetak = "PrintDocument" | "NarrowPrint" | "Layar";

/** Konfigurasi efektif (bawaan registri + pengaturan global `dokumen` + override). */
export type FormatDokumen = FormatDokumenNilai & {
  kode: string;
  nama: string;
  komponen: KomponenCetak;
  lebar_mm: number;
  tinggi_mm: number;
  jenis_kertas: JenisKertas;
  ukuran_font_bawaan: number;
  desain: { kertas: string; lebar_mm: number; tinggi_mm: number; jenis_kertas: JenisKertas };
};

export type Kertas = { nama: string; lebar: number; tinggi: number; jenis: JenisKertas | "kustom" };

export type FormatEkspor = {
  nama_berkas: string;
  judul: string;
  judul_sheet: string;
  header_identitas: boolean;
  header_periode: boolean;
  header_dicetak: boolean;
  header_filter: boolean;
  baris_tambahan: string[];
  kolom: { key: string; label: string; tampil: boolean }[];
  kolom_lain: "tampil" | "sembunyi";
  format_tanggal: string;
  format_angka: string;
  format_rupiah: string;
  bekukan_header: boolean;
  lebar_otomatis: boolean;
  filter_otomatis: boolean;
  baris_total: boolean;
  pemisah_csv: "," | ";";
  identitas_di_csv: boolean;
  desimal_csv: "titik" | "koma";
  orientasi_cetak: "potret" | "lanskap";
};

export type EksporEfektif = {
  kode: string;
  efektif: FormatEkspor;
  rs: { nama: string; nama_singkat: string; alamat: string; kode_rs: string };
  pengguna: { nama: string; username: string };
};

// =============================================================================
// DOKUMEN
// =============================================================================
/** undefined = tidak ada pratinjau (ambil dari server); null/objek = disuntikkan editor. */
export const FormatDokumenContext = createContext<FormatDokumen | null | undefined>(undefined);

const KUNCI_DRAF = "simrs:format-dokumen:draf";

/** Simpan draf konfigurasi untuk "Pratinjau dokumen nyata" (dibuka di tab baru dengan ?draf_format=1). */
export function simpanDrafFormat(cfg: FormatDokumen) {
  try {
    localStorage.setItem(KUNCI_DRAF, JSON.stringify({ cfg, t: Date.now() }));
  } catch {
    // penyimpanan diblokir → pratinjau nyata memakai format tersimpan
  }
}

function bacaDraf(kode: string | undefined): FormatDokumen | null {
  try {
    if (!new URLSearchParams(window.location.search).has("draf_format")) return null;
    const v = JSON.parse(localStorage.getItem(KUNCI_DRAF) ?? "null") as { cfg: FormatDokumen; t: number } | null;
    if (!v || Date.now() - v.t > 6 * 3600_000) return null;
    return !kode || v.cfg.kode === kode ? v.cfg : null;
  } catch {
    return null;
  }
}

export const FORMAT_DOKUMEN_KEY = ["format-dokumen", "efektif"] as const;

/**
 * Konfigurasi efektif dokumen cetak. Tanpa `kode`, dokumen dikenali dari rute halaman
 * (registri backend: pola rute → kode). `isLoading` true selama konfigurasi belum siap
 * (halaman cetak menunggu agar ukuran kertas tidak "meloncat" saat dicetak otomatis).
 */
export function useFormatDokumen(kode?: string): { data: FormatDokumen | null; isLoading: boolean; draf: boolean } {
  const ctx = useContext(FormatDokumenContext);
  const pathname = usePathname();
  const [draf, setDraf] = useState<FormatDokumen | null>(null);
  useEffect(() => {
    if (ctx !== undefined) return;
    const d = bacaDraf(kode);
    if (d) setDraf(d);
  }, [ctx, kode]);
  const q = useQuery({
    queryKey: [...FORMAT_DOKUMEN_KEY, kode ?? `rute:${pathname}`],
    queryFn: () => api.get<FormatDokumen | null>("/format-dokumen/dokumen/efektif", kode ? { kode } : { rute: pathname }),
    enabled: ctx === undefined,
    staleTime: 60_000,
    retry: false,
  });
  if (ctx !== undefined) return { data: ctx, isLoading: false, draf: false };
  if (draf) return { data: draf, isLoading: false, draf: true };
  // Galat (mis. backend lama tanpa modul ini) → anggap tidak terdaftar, cetak tetap jalan.
  return { data: q.data ?? null, isLoading: q.isLoading && !q.isError, draf: false };
}

/** Teks placeholder kop/kaki: {nama_rs} {alamat_rs} {tanggal} {petugas} ... */
export type KonteksPlaceholder = {
  rs?: { nama?: string; nama_singkat?: string; alamat?: string; kota?: string; telepon?: string; kode_rs?: string; direktur?: string };
  judul?: string;
  nomor?: string;
  petugas?: string;
  waktu?: Date;
};

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export function isiPlaceholder(teks: string, k: KonteksPlaceholder): string {
  const w = k.waktu ?? new Date();
  const nilai: Record<string, string> = {
    nama_rs: k.rs?.nama ?? "",
    nama_singkat_rs: k.rs?.nama_singkat || k.rs?.nama || "",
    alamat_rs: k.rs?.alamat ?? "",
    kota_rs: k.rs?.kota ?? "",
    telepon_rs: k.rs?.telepon ?? "",
    kode_rs: k.rs?.kode_rs ?? "",
    direktur: k.rs?.direktur ?? "",
    judul: k.judul ?? "",
    nomor: k.nomor ?? "",
    tanggal: `${w.getDate()} ${BULAN[w.getMonth()]} ${w.getFullYear()}`,
    jam: `${String(w.getHours()).padStart(2, "0")}.${String(w.getMinutes()).padStart(2, "0")}`,
    petugas: k.petugas ?? "",
  };
  return teks.replace(/\{(\w+)\}/g, (m, key: string) => (key in nilai ? nilai[key] : m));
}

/** Nilai @page size & margin dari konfigurasi (tinggi gulungan diisi pemanggil). */
export function cssHalaman(cfg: Pick<FormatDokumen, "lebar_mm" | "tinggi_mm" | "margin">, tinggiMm?: number | null, nomorHalaman = false, font = "") {
  const t = cfg.tinggi_mm || tinggiMm || 150;
  const m = cfg.margin;
  const nomor = nomorHalaman
    ? ` @bottom-right { content: "Halaman " counter(page) " dari " counter(pages); font-size: 8pt; color: #444;${font ? ` font-family: ${JSON.stringify(font)};` : ""} }`
    : "";
  return `@media print { @page { size: ${cfg.lebar_mm}mm ${t}mm; margin: ${m.atas}mm ${m.kanan}mm ${m.bawah}mm ${m.kiri}mm;${nomor} } }`;
}

/** Ukuran efektif (mm) dari kode kertas — dipakai pratinjau editor (sama dengan backend ukuranKertas). */
export function hitungUkuran(n: Pick<FormatDokumenNilai, "kertas" | "orientasi" | "kustom_lebar" | "kustom_tinggi">, katalog: Record<string, Kertas>) {
  const k = katalog[n.kertas] ?? katalog.A4;
  let lebar = k?.lebar ?? 210;
  let tinggi = k?.tinggi ?? 297;
  let jenis: JenisKertas = (k?.jenis as JenisKertas) ?? "lembar";
  if (n.kertas === "KUSTOM") {
    lebar = n.kustom_lebar;
    tinggi = n.kustom_tinggi;
    jenis = !tinggi ? "gulungan" : lebar >= 90 && tinggi >= 90 ? "lembar" : "label";
  }
  if (n.orientasi === "lanskap" && tinggi > 0) [lebar, tinggi] = [tinggi, lebar];
  return { lebar_mm: lebar, tinggi_mm: tinggi, jenis_kertas: jenis };
}

// =============================================================================
// EKSPOR
// =============================================================================
const cacheEkspor = new Map<string, { t: number; p: Promise<EksporEfektif | null> }>();

/** Konfigurasi ekspor efektif (cache 60 dtk per kode/berkas). Gagal → null (ekspor tetap jalan dengan format lama). */
export function ambilFormatEkspor(o: { kode?: string; berkas?: string }): Promise<EksporEfektif | null> {
  const kunci = `${o.kode ?? ""}|${o.berkas ?? ""}`;
  const ada = cacheEkspor.get(kunci);
  if (ada && Date.now() - ada.t < 60_000) return ada.p;
  const p = api.get<EksporEfektif>("/format-dokumen/ekspor/efektif", { kode: o.kode, berkas: o.berkas }).catch(() => null);
  cacheEkspor.set(kunci, { t: Date.now(), p });
  return p;
}

/** Kosongkan cache (setelah Super Admin menyimpan format ekspor di tab yang sama). */
export function hapusCacheFormatEkspor() {
  cacheEkspor.clear();
}

/** Terapkan aturan kolom (urutan, judul, sembunyikan) — padanan backend terapkanKolom. */
export function terapkanKolom<C extends { key: string; header: string }>(kolom: C[], cfg: Pick<FormatEkspor, "kolom" | "kolom_lain"> | null | undefined): C[] {
  const aturan = cfg?.kolom ?? [];
  if (!aturan.length) return kolom;
  const dipakai = new Set<C>();
  const out: C[] = [];
  for (const a of aturan) {
    const c = kolom.find((x) => x.key === a.key) ?? kolom.find((x) => x.header === a.key);
    if (!c || dipakai.has(c)) continue;
    dipakai.add(c);
    if (a.tampil === false) continue;
    out.push(a.label ? { ...c, header: a.label } : c);
  }
  if (cfg?.kolom_lain !== "sembunyi") for (const c of kolom) if (!dipakai.has(c)) out.push(c);
  return out.length ? out : kolom;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Pola nama berkas → nama aman (tanpa ekstensi) — padanan backend namaBerkas. */
export function namaBerkas(pola: string, ctx: { berkas: string; modul?: string; judul?: string; kode_rs?: string; rs?: string; pengguna?: string; waktu?: Date }) {
  const d = ctx.waktu ?? new Date();
  const tgl = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const nilai: Record<string, string> = {
    berkas: ctx.berkas,
    modul: ctx.modul ?? ctx.berkas,
    judul: ctx.judul ?? "",
    tanggal: tgl,
    tanggal_id: `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`,
    jam: `${pad(d.getHours())}${pad(d.getMinutes())}`,
    periode: "",
    kode_rs: ctx.kode_rs ?? "",
    rs: ctx.rs ?? "",
    pengguna: ctx.pengguna ?? "",
  };
  const s = (pola || "{berkas}")
    .replace(/\{(\w+)\}/g, (_m, k: string) => nilai[k] ?? "")
    .replace(/[^\w.-]+/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "");
  return s.slice(0, 150) || ctx.berkas.replace(/[^\w.-]+/g, "_");
}

/** Kode format sel Excel (ExcelJS numFmt) dari konfigurasi. */
export const FORMAT_TANGGAL_EXCEL: Record<string, string> = {
  "dd-mm-yyyy": "dd-mm-yyyy",
  "dd/mm/yyyy": "dd/mm/yyyy",
  "yyyy-mm-dd": "yyyy-mm-dd",
  "d mmmm yyyy": "[$-421]d mmmm yyyy",
  "d mmm yyyy": "[$-421]d mmm yyyy",
};
export const FORMAT_RUPIAH_EXCEL: Record<string, string> = {
  "Rp #,##0": '"Rp"#,##0;[Red]-"Rp"#,##0',
  "Rp #,##0.00": '"Rp"#,##0.00;[Red]-"Rp"#,##0.00',
  "#,##0": "#,##0;[Red]-#,##0",
  "#,##0.00": "#,##0.00;[Red]-#,##0.00",
};

/** "2026-11-04[ 08:30]" → teks sesuai format_tanggal (CSV & cetak tabel). */
export function teksTanggal(v: unknown, pola: string, denganJam = false): string {
  const s = v instanceof Date ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())} ${pad(v.getHours())}:${pad(v.getMinutes())}` : String(v ?? "");
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return s;
  const [, y, mo, d, h, mi] = m;
  const bln = BULAN[Number(mo) - 1];
  const t =
    ({ "dd-mm-yyyy": `${d}-${mo}-${y}`, "dd/mm/yyyy": `${d}/${mo}/${y}`, "yyyy-mm-dd": `${y}-${mo}-${d}`, "d mmmm yyyy": `${Number(d)} ${bln} ${y}`, "d mmm yyyy": `${Number(d)} ${bln.slice(0, 3)} ${y}` } as Record<string, string>)[pola] ??
    `${d}-${mo}-${y}`;
  return denganJam && h !== undefined ? `${t} ${h}:${mi}` : t;
}

/** Baris kepala (identitas RS, keterangan, dicetak oleh, baris tambahan) untuk ekspor di browser. */
export function barisKepala(fx: EksporEfektif | null, o: { judul?: string; subtitle?: string }): string[] {
  if (!fx) return o.subtitle ? [o.subtitle] : [];
  const e = fx.efektif;
  const rsSudahDiJudul = Boolean(fx.rs.nama && o.judul?.includes(fx.rs.nama));
  const isi = (t: string) =>
    t.replace(/\{(\w+)\}/g, (m, k: string) => (({ nama_rs: fx.rs.nama, alamat_rs: fx.rs.alamat, kode_rs: fx.rs.kode_rs, pengguna: fx.pengguna.nama, judul: o.judul ?? "", tanggal: teksTanggal(new Date(), "d mmmm yyyy") }) as Record<string, string>)[k] ?? m);
  return [
    e.header_identitas && fx.rs.nama && !rsSudahDiJudul ? [fx.rs.nama, fx.rs.alamat].filter(Boolean).join(" — ") : null,
    e.header_periode && o.subtitle ? o.subtitle : null,
    e.header_dicetak ? `Diekspor ${new Date().toLocaleString("id-ID")} oleh ${fx.pengguna.nama}` : null,
    ...e.baris_tambahan.map(isi),
  ].filter((x): x is string => Boolean(x));
}

/** Ingat kolom ekspor terakhir per kode (saran penyusun kolom di editor Super Admin, per browser). */
export function ingatKolomEkspor(kode: string, kolom: { key: string; header: string }[]) {
  try {
    const semua = JSON.parse(localStorage.getItem("simrs:kolom-ekspor") ?? "{}") as Record<string, { key: string; header: string }[]>;
    semua[kode] = kolom.slice(0, 100).map((c) => ({ key: c.key, header: c.header }));
    localStorage.setItem("simrs:kolom-ekspor", JSON.stringify(semua));
  } catch {
    // abaikan
  }
}

export function kolomEksporTerakhir(kode: string): { key: string; header: string }[] {
  try {
    return (JSON.parse(localStorage.getItem("simrs:kolom-ekspor") ?? "{}") as Record<string, { key: string; header: string }[]>)[kode] ?? [];
  } catch {
    return [];
  }
}
