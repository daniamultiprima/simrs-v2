/**
 * Hook data ALERGI TERSTRUKTUR (backend /api/v1/alergi, migrasi 650 — P1-09).
 *
 * Sumber kebenaran alergi = baris `pasien_alergi` (zat berkode KFA/ATC/SNOMED, kategori, jenis,
 * kritikalitas, reaksi, keparahan, status klinis & verifikasi) + kajian NKA. Kolom `pasien.alergi`
 * hanya ringkasan turunan (dihitung ulang server setiap perubahan).
 *
 * Izin: alergi.lihat (lihat) · alergi.catat (tambah/ubah/NKA) · alergi.verifikasi (konfirmasi,
 * sangkal, salah input, nonaktif). Baris tidak pernah dihapus.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type KategoriAlergi = "OBAT" | "MAKANAN" | "LINGKUNGAN" | "BIOLOGIS";
export type JenisAlergi = "ALERGI" | "INTOLERANSI";
export type SistemKode = "KFA" | "ATC" | "SNOMED" | "KEMKES";
export type Keparahan = "RINGAN" | "SEDANG" | "BERAT";
export type Kritikalitas = "RENDAH" | "TINGGI" | "TIDAK_DAPAT_DINILAI";
export type StatusKlinis = "AKTIF" | "TIDAK_AKTIF" | "SEMBUH";
export type StatusVerifikasi = "BELUM_TERKONFIRMASI" | "TERKONFIRMASI" | "DISANGKAL" | "SALAH_INPUT";
export type SumberAlergi = "PASIEN" | "KELUARGA" | "RUJUKAN" | "REKAM_MEDIS" | "PETUGAS" | "MESO" | "MIGRASI" | "IMPOR";

export type AlergiItem = {
  id: number;
  pasien_id: number;
  kategori: KategoriAlergi;
  jenis: JenisAlergi;
  nama_zat: string;
  alergen_id: number | null;
  barang_id: number | null;
  kode_sistem: SistemKode | null;
  kode: string | null;
  kode_display: string | null;
  kelas_silang: string | null;
  reaksi: string | null;
  manifestasi_kode: string | null;
  manifestasi_display: string | null;
  keparahan: Keparahan | null;
  kritikalitas: Kritikalitas | null;
  status_klinis: StatusKlinis;
  status_verifikasi: StatusVerifikasi;
  onset_tanggal: string | null;
  onset_teks: string | null;
  sumber: SumberAlergi;
  catatan: string | null;
  kunjungan_id: number | null;
  dicatat_oleh: number | null;
  diverifikasi_oleh: number | null;
  diverifikasi_at: string | null;
  alasan_ubah_status: string | null;
  created_at: string;
  updated_at: string;
  alergen_nama: string | null;
  barang_nama: string | null;
  barang_kfa: string | null;
  dicatat_nama: string | null;
  diverifikasi_nama: string | null;
};

export type KajianNka = {
  pasien_id: number;
  status: "TIDAK_ADA";
  sumber: SumberAlergi;
  dikaji_oleh: number | null;
  dikaji_at: string;
  dikaji_nama: string | null;
};

export type AlergiPasien = {
  pasien: { id: number; no_rm: string; nama: string; alergi: string | null } | null;
  kajian: KajianNka | null;
  items: AlergiItem[];
  ringkasan: { berlaku: number; belum_terverifikasi: number; belum_berkode: number; kritis: number };
};

export type AlergenRef = { id: number; kategori: KategoriAlergi; sistem: SistemKode; kode: string; display: string; nama: string; kelas_silang: string | null };
export type Manifestasi = { kode: string; display: string; nama: string };
export type ReferensiAlergi = { alergen: AlergenRef[]; manifestasi: Manifestasi[] };

/** Isian tambah/ubah (POST /alergi/pasien/:pid · PATCH /alergi/:id). */
export type AlergiInput = {
  kategori?: KategoriAlergi;
  jenis?: JenisAlergi;
  nama_zat?: string | null;
  alergen_id?: number | null;
  barang_id?: number | null;
  kode_sistem?: SistemKode | null;
  kode?: string | null;
  kode_display?: string | null;
  reaksi?: string | null;
  manifestasi_kode?: string | null;
  manifestasi_display?: string | null;
  keparahan?: Keparahan | null;
  kritikalitas?: Kritikalitas | null;
  status_verifikasi?: "BELUM_TERKONFIRMASI" | "TERKONFIRMASI";
  onset_tanggal?: string | null;
  onset_teks?: string | null;
  sumber?: Exclude<SumberAlergi, "MIGRASI" | "IMPOR">;
  catatan?: string | null;
  kunjungan_id?: number | null;
};
export type StatusInput = { status_klinis?: StatusKlinis; status_verifikasi?: Exclude<StatusVerifikasi, "BELUM_TERKONFIRMASI">; alasan?: string };

// ---- Label -------------------------------------------------------------------------
export const KATEGORI_ALERGI: { value: KategoriAlergi; label: string }[] = [
  { value: "OBAT", label: "Obat" },
  { value: "MAKANAN", label: "Makanan" },
  { value: "LINGKUNGAN", label: "Lingkungan" },
  { value: "BIOLOGIS", label: "Biologis (vaksin/darah/serum)" },
];
export const LABEL_KATEGORI: Record<KategoriAlergi, string> = { OBAT: "Obat", MAKANAN: "Makanan", LINGKUNGAN: "Lingkungan", BIOLOGIS: "Biologis" };
export const LABEL_KEPARAHAN: Record<Keparahan, string> = { RINGAN: "Ringan", SEDANG: "Sedang", BERAT: "Berat" };
export const LABEL_KRITIKALITAS: Record<Kritikalitas, string> = { RENDAH: "Rendah", TINGGI: "Tinggi", TIDAK_DAPAT_DINILAI: "Tidak dapat dinilai" };
export const LABEL_SUMBER: Record<SumberAlergi, string> = {
  PASIEN: "Pasien", KELUARGA: "Keluarga", RUJUKAN: "Surat rujukan", REKAM_MEDIS: "Rekam medis lama", PETUGAS: "Petugas", MESO: "Laporan MESO", MIGRASI: "Migrasi data lama", IMPOR: "Impor",
};
export const SUMBER_INPUT = (["PASIEN", "KELUARGA", "RUJUKAN", "REKAM_MEDIS", "PETUGAS"] as const).map((v) => ({ value: v, label: LABEL_SUMBER[v] }));
export const STATUS_VERIFIKASI: Record<StatusVerifikasi, { label: string; tone: Tone }> = {
  BELUM_TERKONFIRMASI: { label: "Belum terverifikasi", tone: "warning" },
  TERKONFIRMASI: { label: "Terkonfirmasi", tone: "danger" },
  DISANGKAL: { label: "Disangkal", tone: "neutral" },
  SALAH_INPUT: { label: "Salah input", tone: "neutral" },
};
export const STATUS_KLINIS: Record<StatusKlinis, { label: string; tone: Tone }> = {
  AKTIF: { label: "Aktif", tone: "danger" },
  TIDAK_AKTIF: { label: "Tidak aktif", tone: "neutral" },
  SEMBUH: { label: "Sembuh", tone: "success" },
};

/** Sama dengan backend alergiBerlaku: dipakai CDSS & ringkasan. */
export const alergiBerlaku = (a: Pick<AlergiItem, "status_klinis" | "status_verifikasi">) =>
  a.status_klinis === "AKTIF" && (a.status_verifikasi === "BELUM_TERKONFIRMASI" || a.status_verifikasi === "TERKONFIRMASI");
export const alergiKritis = (a: Pick<AlergiItem, "kritikalitas" | "keparahan">) => a.kritikalitas === "TINGGI" || a.keparahan === "BERAT";

/** Teks pendek satu alergi untuk banner: "Amoxicillin (urtikaria)". */
export const teksAlergi = (a: AlergiItem) => {
  const reaksi = a.reaksi || a.manifestasi_display?.replace(/\s*\((disorder|finding)\)$/i, "");
  return reaksi ? `${a.nama_zat} (${reaksi})` : a.nama_zat;
};

// ---- Query --------------------------------------------------------------------------
export const alergiKeys = {
  all: ["alergi"] as const,
  pasien: (pid: number) => ["alergi", "pasien", pid] as const,
  referensi: (q: string, kategori: string) => ["alergi", "referensi", q, kategori] as const,
};

export function useAlergiPasien(pasienId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: alergiKeys.pasien(pasienId ?? 0),
    queryFn: ({ signal }) => api.get<AlergiPasien>(`/alergi/pasien/${pasienId}`, undefined, signal),
    enabled: Boolean(pasienId) && enabled,
    staleTime: 30_000,
  });
}

export function useReferensiAlergi(q: string, kategori: string, enabled = true) {
  return useQuery({
    queryKey: alergiKeys.referensi(q, kategori),
    queryFn: ({ signal }) => api.get<ReferensiAlergi>("/alergi/referensi", { q: q || undefined, kategori: kategori || undefined }, signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/**
 * Mutasi alergi: semua endpoint mengembalikan data alergi pasien terbaru → langsung dipasang ke cache.
 * Ringkasan `pasien.alergi` ikut berubah → detail pasien & kepala kunjungan (banner lama) dimuat ulang.
 */
function useAlergiMutation<V>(pasienId: number, fn: (v: V) => Promise<AlergiPasien>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      qc.setQueryData(alergiKeys.pasien(pasienId), data);
      qc.invalidateQueries({ queryKey: ["pasien", "detail", pasienId] });
      qc.invalidateQueries({ queryKey: ["kunjungan", "detail"] });
      // CDSS resep membaca alergi terstruktur di server → peringatan resep dihitung ulang.
      qc.invalidateQueries({ queryKey: ["cdss"] });
    },
  });
}

export const useTambahAlergi = (pasienId: number) => useAlergiMutation(pasienId, (body: AlergiInput) => api.post<AlergiPasien>(`/alergi/pasien/${pasienId}`, body));
export const useUbahAlergi = (pasienId: number) => useAlergiMutation(pasienId, (v: { id: number; body: AlergiInput }) => api.patch<AlergiPasien>(`/alergi/${v.id}`, v.body));
export const useStatusAlergi = (pasienId: number) => useAlergiMutation(pasienId, (v: { id: number; body: StatusInput }) => api.post<AlergiPasien>(`/alergi/${v.id}/status`, v.body));
export const useTidakAdaAlergi = (pasienId: number) =>
  useAlergiMutation(pasienId, (body: { sumber: "PASIEN" | "KELUARGA" | "RUJUKAN" | "REKAM_MEDIS" | "PETUGAS" }) => api.post<AlergiPasien>(`/alergi/pasien/${pasienId}/tidak-ada`, body));

/** Jejak audit satu baris alergi (izin audit.lihat). Backend membatasi rentang 92 hari. */
export type JejakAudit = { id: number; pengguna_id: number | null; aksi: string; entitas: string; entitas_id: string | null; data: unknown; ip: string | null; created_at: string; pengguna_nama: string | null; pengguna_username: string | null };
export function useJejakAlergi(id: number | null, dari: string, sampai: string) {
  return useQuery({
    queryKey: ["alergi", "audit", id, dari, sampai],
    queryFn: ({ signal }) => api.list<JejakAudit>("/audit", { entitas: "pasien_alergi", entitas_id: String(id), dari, sampai, limit: 100 }, signal),
    enabled: Boolean(id),
  });
}
