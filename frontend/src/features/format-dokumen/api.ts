"use client";

/** API Format Dokumen & Ekspor (backend modules/format-dokumen). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { hapusCacheFormatEkspor, type FormatDokumen, type FormatDokumenNilai, type FormatEkspor, type Kertas, type KomponenCetak } from "@/lib/format-dokumen";

export type DefDokumen = {
  kode: string;
  nama: string;
  kategori: string;
  rute: string[];
  komponen: KomponenCetak;
  kertas: string | null;
  orientasi: "potret" | "lanskap";
  kop: boolean;
  judul: string;
  ttd: string[];
  bagian: { kode: string; label: string; bawaan: boolean }[];
  salinan: number;
  label: { jumlah: number; maks?: number } | null;
  catatan: string;
};

export type DefEkspor = { kode: string; nama: string; kategori: string; sumber: "semua" | "server" | "laporan" | "klien"; awalan: string[]; kolom: { key: string; header: string }[] | null };

export type Registri = {
  kertas: Record<string, Kertas>;
  font: string[];
  placeholder_dokumen: Record<string, string>;
  placeholder_ekspor: Record<string, string>;
  format_tanggal: string[];
  format_angka: string[];
  format_rupiah: string[];
  dokumen: DefDokumen[];
  ekspor: DefEkspor[];
};

type Status = { diubah: boolean; versi: number; updated_at: string | null; updated_by_nama: string | null };
export type Daftar = {
  dokumen: (Pick<DefDokumen, "kode" | "nama" | "kategori" | "komponen"> & Status)[];
  ekspor: (Pick<DefEkspor, "kode" | "nama" | "kategori" | "sumber"> & Status)[];
};

export type DetailDokumen = { definisi: DefDokumen; bawaan: FormatDokumenNilai; override: Partial<FormatDokumenNilai>; efektif: FormatDokumen; versi: number; updated_at: string | null; updated_by_nama: string | null };
export type DetailEkspor = { definisi: DefEkspor; bawaan: FormatEkspor; override: Partial<FormatEkspor>; efektif: FormatEkspor; versi: number; updated_at: string | null; updated_by_nama: string | null };

const KEY = ["format-dokumen"] as const;

export const useRegistri = () => useQuery({ queryKey: [...KEY, "registri"], queryFn: () => api.get<Registri>("/format-dokumen/registri"), staleTime: 10 * 60_000 });
export const useDaftarFormat = () => useQuery({ queryKey: [...KEY, "daftar"], queryFn: () => api.get<Daftar>("/format-dokumen") });
export const useDetailDokumen = (kode: string | null) =>
  useQuery({ queryKey: [...KEY, "dokumen", kode], queryFn: () => api.get<DetailDokumen>(`/format-dokumen/dokumen/${encodeURIComponent(kode!)}`), enabled: Boolean(kode) });
export const useDetailEkspor = (kode: string | null) =>
  useQuery({ queryKey: [...KEY, "ekspor", kode], queryFn: () => api.get<DetailEkspor>(`/format-dokumen/ekspor/${encodeURIComponent(kode!)}`), enabled: Boolean(kode) });

export function useSimpanFormat(jenis: "dokumen" | "ekspor") {
  const qc = useQueryClient();
  const segarkan = () => {
    hapusCacheFormatEkspor();
    return qc.invalidateQueries({ queryKey: KEY });
  };
  return {
    simpan: useMutation({
      mutationFn: ({ kode, nilai, versi }: { kode: string; nilai: object; versi: number }) => api.put<DetailDokumen | DetailEkspor>(`/format-dokumen/${jenis}/${encodeURIComponent(kode)}`, { nilai, versi }),
      onSuccess: segarkan,
    }),
    reset: useMutation({ mutationFn: (kode: string) => api.delete<DetailDokumen | DetailEkspor>(`/format-dokumen/${jenis}/${encodeURIComponent(kode)}`), onSuccess: segarkan }),
  };
}

// ---------------------------------------------------------------------------
const objek = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Selisih nilai terhadap bawaan (hanya field berbeda) — padanan backend `selisih`. */
export function selisih(dasar: unknown, nilai: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!objek(nilai)) return out;
  for (const [k, v] of Object.entries(nilai)) {
    const d = objek(dasar) ? dasar[k] : undefined;
    if (objek(v) && objek(d)) {
      const s = selisih(d, v);
      if (Object.keys(s).length) out[k] = s;
    } else if (JSON.stringify(d) !== JSON.stringify(v)) out[k] = v;
  }
  return out;
}

export const KUNCI_NILAI_DOKUMEN: (keyof FormatDokumenNilai)[] = [
  "kertas", "orientasi", "kustom_lebar", "kustom_tinggi", "margin", "font", "ukuran_font", "tampilkan_kop", "tampilkan_logo", "tampilkan_logo_kanan",
  "tampilkan_judul", "tampilkan_qr", "tampilkan_footer", "teks_footer", "nomor_halaman", "watermark", "judul", "baris_header", "baris_footer", "ttd", "salinan", "bagian", "label",
];

export function ambilNilai(e: FormatDokumen): FormatDokumenNilai {
  return Object.fromEntries(KUNCI_NILAI_DOKUMEN.map((k) => [k, structuredClone(e[k])])) as FormatDokumenNilai;
}
