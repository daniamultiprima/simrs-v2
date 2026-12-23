"use client";

/**
 * KLIEN API PORTAL MCU KORPORAT (HR perusahaan) — TERPISAH dari lib/api.ts (klien petugas) & portal pasien:
 *  - tidak memanggil /auth/refresh petugas & tidak mengarahkan ke /login petugas;
 *  - sesi = cookie httpOnly `korporat_session` (path /api/v1/mcu-korporat/portal), tidak pernah di JS;
 *  - 401 → event KORPORAT_SESI_HABIS (aplikasi kembali ke halaman masuk).
 */
import { useQuery } from "@tanstack/react-query";
import { ApiError, type ApiMeta } from "@/lib/api";

const BASE = "/api/v1/mcu-korporat/portal";
export const KORPORAT_SESI_HABIS = "korporat:sesi-habis";

type Query = Record<string, string | number | undefined | null>;

function url(path: string, q?: Query) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q ?? {})) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return `${BASE}${path}${s ? `?${s}` : ""}`;
}

async function request<T>(method: string, path: string, body?: unknown, q?: Query, signal?: AbortSignal): Promise<{ data: T; meta?: ApiMeta }> {
  let res: Response;
  try {
    res = await fetch(url(path, q), {
      method,
      credentials: "include",
      cache: "no-store",
      signal,
      headers: { "X-Requested-With": "simrs", Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw e;
    throw new ApiError(0, "NETWORK_ERROR", "Tidak dapat terhubung. Periksa koneksi internet Anda.");
  }
  let json: { success?: boolean; data?: T; meta?: ApiMeta; error?: { code: string; message: string; details?: unknown } } | null = null;
  try {
    json = await res.json();
  } catch {
    // bukan JSON
  }
  if (res.status === 401 && !path.startsWith("/masuk") && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(KORPORAT_SESI_HABIS));
  if (!res.ok || !json?.success) {
    const err = json?.error;
    throw new ApiError(res.status, err?.code ?? "ERROR", err?.message ?? (res.status >= 500 ? "Layanan sedang sibuk. Coba beberapa saat lagi." : "Permintaan gagal"), err?.details);
  }
  return { data: json.data as T, meta: json.meta };
}

export const korporatApi = {
  get: async <T>(path: string, q?: Query, signal?: AbortSignal) => (await request<T>("GET", path, undefined, q, signal)).data,
  list: <T>(path: string, q?: Query, signal?: AbortSignal) => request<T[]>("GET", path, undefined, q, signal),
  post: async <T>(path: string, body: unknown = {}) => (await request<T>("POST", path, body)).data,
};

/** Query korporat — kunci selalu diawali "korporat", tidak diulang saat 4xx. */
export function useKorporatQuery<T>(key: (string | number | Query)[], path: string, q?: Query, opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["korporat", ...key],
    queryFn: ({ signal }) => korporatApi.get<T>(path, q, signal),
    retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
    staleTime: 15_000,
    ...opts,
  });
}

// ---- Tipe ---------------------------------------------------------------------
export type Hak = "PESERTA" | "PENGAJUAN" | "REKAP" | "TAGIHAN";
export type Kesimpulan = "FIT" | "FIT_CATATAN" | "TEMPORARY_UNFIT" | "UNFIT";
export type StatusMcu = "TERDAFTAR" | "PEMERIKSAAN" | "MENUNGGU_KESIMPULAN" | "SELESAI" | "BATAL";

export type Saya = {
  nama: string;
  email: string;
  hak: Hak[];
  harus_ganti_password: boolean;
  perusahaan: string;
  kode_perusahaan: string;
  jabatan: string | null;
  rs: { nama: string; alamat: string | null; kota: string | null; telepon: string | null; email: string | null; logo_url: string | null; kota_ttd: string | null; warna_kop: string | null };
};

export type PesertaHr = {
  id: number;
  no_mcu: string;
  tanggal: string;
  status: StatusMcu;
  batch: string | null;
  nip_karyawan: string | null;
  bagian: string | null;
  jabatan: string | null;
  nama: string;
  paket_nama: string;
  kesimpulan: Kesimpulan | null;
  disimpulkan_at: string | null;
  persetujuan_rinci: boolean;
};

export type PesertaDetailHr = PesertaHr & {
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  perusahaan: string;
  dokter_nama: string | null;
  rinci: {
    pos: Record<string, Record<string, string | number | boolean | null | string[]>>;
    catatan_kesimpulan: string | null;
    saran: string | null;
    penunjang: { no_order: string; jenis: string; status: string; waktu_selesai: string | null; ringkasan: string | null; jumlah_abnormal: number }[];
  } | null;
};

export type RekapBaris = { bagian: string; total: number; selesai: number; proses: number; fit: number; fit_catatan: number; temporary_unfit: number; unfit: number };
export type Rekap = { per_bagian: RekapBaris[]; total: RekapBaris };

export type StatusPengajuan = "DIAJUKAN" | "SELESAI" | "DITOLAK" | "DIBATALKAN";
export type Pengajuan = {
  id: number;
  no_pengajuan: string;
  paket_id: number;
  paket_nama: string;
  tanggal: string;
  batch: string | null;
  catatan: string | null;
  jumlah_peserta: number;
  status: StatusPengajuan;
  jumlah_berhasil: number | null;
  jumlah_gagal: number | null;
  alasan_tolak: string | null;
  diproses_at: string | null;
  created_at: string;
  pengaju_nama: string;
  perusahaan: string;
  baris?: Record<string, string | null>[];
  hasil?: { baris: number; ok: boolean; nama: string | null; no_mcu: string | null; pesan: string | null }[] | null;
};

export type Tagihan = { id: number; no_invoice: string; periode_dari: string; periode_sampai: string; total: number; dibayar: number; sisa: number; status: "DIKIRIM" | "SEBAGIAN" | "DIBAYAR"; jatuh_tempo: string | null; dikirim_at: string | null; jumlah_tagihan: number };
export type TagihanDetail = Omit<Tagihan, "jumlah_tagihan"> & {
  catatan: string | null;
  perusahaan: string;
  item_mcu: { peserta_id: number; nominal: number; no_tagihan: string; no_mcu: string; tanggal: string; nip_karyawan: string | null; bagian: string | null; paket_nama: string; nama: string }[];
  lainnya: { jumlah: number; nominal: number };
};

export const KESIMPULAN: Record<Kesimpulan, { label: string; cetak: string; tone: "success" | "info" | "warning" | "danger" }> = {
  FIT: { label: "Fit", cetak: "FIT — LAYAK KERJA", tone: "success" },
  FIT_CATATAN: { label: "Fit dengan catatan", cetak: "FIT DENGAN CATATAN", tone: "info" },
  TEMPORARY_UNFIT: { label: "Temporary unfit", cetak: "TEMPORARY UNFIT — SEMENTARA TIDAK LAYAK", tone: "warning" },
  UNFIT: { label: "Unfit", cetak: "UNFIT — TIDAK LAYAK", tone: "danger" },
};
export const STATUS_MCU: Record<StatusMcu, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }> = {
  TERDAFTAR: { label: "Terdaftar", tone: "neutral" },
  PEMERIKSAAN: { label: "Pemeriksaan", tone: "info" },
  MENUNGGU_KESIMPULAN: { label: "Menunggu kesimpulan", tone: "warning" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const STATUS_PENGAJUAN: Record<StatusPengajuan, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }> = {
  DIAJUKAN: { label: "Diajukan", tone: "warning" },
  SELESAI: { label: "Diproses", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};

/** Sel CSV bertanda kutip ganda bila perlu. */
const kutipCsv = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Buang pembungkus teks Excel `="…"` (dipakai templat untuk kolom identitas) dari nilai sel CSV. */
export const bukaTeksExcel = (v: string) => v.replace(/^="(.*)"$/, "$1");

/**
 * Unduh CSV (BOM UTF-8, pemisah koma) dengan perlindungan "formula injection".
 * `kolomTeks` = indeks kolom IDENTITAS (NIK, No. HP, NIP) yang ditulis sebagai `="…"` agar Excel
 * menyimpannya sebagai TEKS: tanpa itu NIK 16 digit dibulatkan (presisi Excel 15 digit →
 * 3201010101900001 tampil 3,20101E+15 dan tersimpan …900000) dan nol di depan No. HP hilang.
 */
export function unduhCsv(namaBerkas: string, header: string[], baris: (string | number | null | undefined)[][], kolomTeks: number[] = []) {
  const sel = (v: string | number | null | undefined, i: number) => {
    if (v === null || v === undefined) return "";
    let s = String(v);
    // Literal string di dalam formula (kutip digandakan) — aman dari formula injection.
    if (i >= 0 && kolomTeks.includes(i) && s !== "") return kutipCsv(`="${s.replace(/"/g, '""')}"`);
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+([.,]\d+)?$/.test(s)) s = `'${s}`;
    return kutipCsv(s);
  };
  const teks = `﻿${[header.map((h) => sel(h, -1)).join(","), ...baris.map((r) => r.map((v, i) => sel(v, i)).join(","))].join("\r\n")}\r\n`;
  const blob = new Blob([teks], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${namaBerkas}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
