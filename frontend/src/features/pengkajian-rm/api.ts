/**
 * API PENGKAJIAN REKAM MEDIS (audit sampel RM berkala — STARKES MRMIK 12) — /api/v1/pengkajian-rm
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type JenisKunjungan = "RJ" | "IGD" | "RI";
export type Metode = "ACAK" | "STRATA_UNIT" | "STRATA_DPJP" | "STRATA_JENIS";
export type NilaiKuan = "YA" | "TIDAK" | "NA";
export type ButirKuan = { kode: string; label: string; berlaku: JenisKunjungan[] };
export type ButirKual = { kode: string; label: string };
export type Instrumen = { versi: number; kuantitatif: ButirKuan[]; kualitatif: ButirKual[]; skor_maks: number };

export type Pengkajian = {
  id: number;
  no_pengkajian: string;
  judul: string;
  periode_dari: string;
  periode_sampai: string;
  jenis_kunjungan: JenisKunjungan[];
  unit_ids: number[] | null;
  metode: Metode;
  besar_sampel: number;
  seed: number;
  populasi: number;
  sertakan_rahasia: number;
  instrumen: Instrumen;
  status: "BERJALAN" | "SELESAI";
  catatan: string | null;
  kesimpulan: string | null;
  dibuat_nama: string | null;
  selesai_nama: string | null;
  selesai_at: string | null;
  created_at: string;
  jumlah_sampel: number;
  jumlah_dikaji: number;
  rata_kuantitatif: number | null;
  rata_kualitatif: number | null;
  persen_lengkap: number | null;
};

export type Sampel = {
  id: number;
  pengkajian_id: number;
  urutan: number;
  kunjungan_id: number;
  strata: string | null;
  jenis: JenisKunjungan;
  no_registrasi: string;
  no_rm: string;
  pasien_nama: string;
  unit_nama: string | null;
  dokter_nama: string | null;
  waktu_daftar: string;
  waktu_selesai: string | null;
  kuantitatif: Record<string, NilaiKuan> | null;
  kuantitatif_auto: Record<string, NilaiKuan> | null;
  kualitatif: Record<string, number | null> | null;
  skor_kuantitatif: number | null;
  skor_kualitatif: number | null;
  lengkap: number | null;
  catatan: string | null;
  status: "BELUM" | "SELESAI";
  pengkaji_nama: string | null;
  dikaji_at: string | null;
};
export type SampelDetail = Sampel & { saran: Record<string, NilaiKuan>; bukti: Record<string, string> };

export type RekapBaris = { jumlah: number; rata_kuantitatif: number | null; rata_kualitatif: number | null; persen_lengkap: number | null };
export type Laporan = {
  pengkajian: Pengkajian;
  ringkasan: { jumlah_sampel: number; jumlah_dikaji: number; rata_kuantitatif: number | null; rata_kualitatif: number | null; persen_lengkap: number | null };
  per_unit: (RekapBaris & { unit_nama: string })[];
  per_dpjp: (RekapBaris & { dokter_nama: string })[];
  per_jenis: (RekapBaris & { jenis: string })[];
  per_butir_kuantitatif: { kode: string; label: string; ya: number; tidak: number; na: number; persen_ya: number | null; kesesuaian_otomatis: number | null }[];
  per_butir_kualitatif: { kode: string; label: string; dinilai: number; rata_skor: number | null; persen: number | null; sebaran: number[] }[];
};
export type Tren = { id: number; no_pengkajian: string; judul: string; periode_dari: string; periode_sampai: string; status: string; jumlah_dikaji: number; rata_kuantitatif: number | null; rata_kualitatif: number | null; persen_lengkap: number | null };
export type Populasi = { populasi: number; saran_slovin_10: number; saran_slovin_5: number; per_jenis: { jenis: string; n: number }[]; per_unit: { unit: string; n: number }[] };

export const LABEL_METODE: Record<Metode, string> = {
  ACAK: "Acak sederhana",
  STRATA_UNIT: "Acak berstrata per unit",
  STRATA_DPJP: "Acak berstrata per DPJP",
  STRATA_JENIS: "Acak berstrata per jenis kunjungan",
};
export const LABEL_JENIS: Record<JenisKunjungan, string> = { RJ: "Rawat jalan", IGD: "Gawat darurat", RI: "Rawat inap" };
export const LABEL_SKOR: Record<number, string> = { 1: "1 · Buruk", 2: "2 · Kurang", 3: "3 · Baik", 4: "4 · Sangat baik" };
export const persen = (v: number | null | undefined) => (v == null ? "-" : `${v.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`);

export const prmKeys = { all: ["pengkajian-rm"] as const };

export function useDaftarPengkajian(status?: string) {
  return useQuery({ queryKey: [...prmKeys.all, "daftar", status], queryFn: () => api.get<Pengkajian[]>("/pengkajian-rm", { status: status || undefined }) });
}
export function usePengkajian(id: number | null) {
  return useQuery({ queryKey: [...prmKeys.all, "detail", id], queryFn: () => api.get<Pengkajian & { sampel: Sampel[] }>(`/pengkajian-rm/${id}`), enabled: Boolean(id) });
}
export function useSampel(sid: number | null) {
  // Membuka sampel = membuka isi RM (tercatat di log akses RM) → hanya saat dibuka, tanpa cache lama.
  return useQuery({ queryKey: [...prmKeys.all, "sampel", sid], queryFn: () => api.get<SampelDetail>(`/pengkajian-rm/sampel/${sid}`), enabled: Boolean(sid), gcTime: 0 });
}
export function useLaporan(id: number | null) {
  return useQuery({ queryKey: [...prmKeys.all, "laporan", id], queryFn: () => api.get<Laporan>(`/pengkajian-rm/${id}/laporan`), enabled: Boolean(id) });
}
export function useTren() {
  return useQuery({ queryKey: [...prmKeys.all, "tren"], queryFn: () => api.get<Tren[]>("/pengkajian-rm/tren") });
}

/** Mutasi generik — menyegarkan seluruh cache modul. */
export function usePrmAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: prmKeys.all }),
  });
}
