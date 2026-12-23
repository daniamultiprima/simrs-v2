/**
 * API PELAPORAN PROGRAM & SURVEILANS — /api/v1/surveilans
 * Notifikasi kasus (SITB, SIHA, W1, MPDN), rekap mingguan SKDR (W2), ekspor ASPAK & SIPNAP.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiMeta } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Program = "SITB" | "SIHA" | "W1" | "MPDN";
export type StatusKasus = "DRAFT" | "SIAP" | "PROSES" | "TERKIRIM" | "DILAPORKAN_MANUAL" | "GAGAL" | "DIABAIKAN";
export type FieldDef = { key: string; label: string; type: "date" | "datetime" | "select" | "text" | "textarea" | "number"; wajib?: boolean; options?: { value: string; label: string }[] };

export type Kasus = {
  id: number;
  program: Program;
  pasien_id: number;
  kunjungan_id: number | null;
  icd10_kode: string | null;
  icd10_nama: string | null;
  pemicu: string;
  status: StatusKasus;
  data: Record<string, string | number> | null;
  id_eksternal: string | null;
  batas_lapor_at: string | null;
  /** Tenggat lapor (jam) yang berlaku saat notifikasi dibuat — Permenkes 1/2026 + SE P2P (dengue 3 jam). */
  tenggat_jam: number | null;
  dasar_tenggat: string | null;
  terdeteksi_at: string | null;
  skdr_kode: string | null;
  skdr_nama: string | null;
  /** Menit menuju tenggat (negatif = lewat) untuk kasus yang belum dilaporkan. */
  sisa_menit: number | null;
  /** Kasus yang sudah dilaporkan: 1 tepat waktu, 0 terlambat. */
  tepat_waktu: number | null;
  percobaan: number;
  coba_lagi_at: string | null;
  pesan: string | null;
  diverifikasi_nama: string | null;
  diverifikasi_at: string | null;
  dikirim_at: string | null;
  created_at: string;
  no_rm: string;
  pasien_nama: string;
  nik: string | null;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string | null;
  no_registrasi: string | null;
  unit_nama: string | null;
};
export type Ringkas = { program: Program; status: StatusKasus; n: number };

export type PenyakitSkdr = { id: number; kode: string; nama: string; icd_pola: string; segera: number; tenggat_jam: number | null; dasar_tenggat: string | null; urutan: number; aktif: number };

export type BarisKepatuhan = {
  program: "W1" | "MPDN";
  skdr_kode: string | null;
  penyakit: string;
  tenggat_jam: number | null;
  tenggat_berubah: boolean;
  dasar_tenggat: string | null;
  total: number;
  tepat: number;
  terlambat: number;
  belum_lewat: number;
  berjalan: number;
  persen_tepat: number | null;
  rerata_menit_lapor: number | null;
};
export type Kepatuhan = {
  periode: { dari: string; sampai: string };
  baris: BarisKepatuhan[];
  total: Omit<BarisKepatuhan, "program" | "skdr_kode" | "penyakit" | "tenggat_jam" | "tenggat_berubah" | "dasar_tenggat" | "rerata_menit_lapor">;
  tidak_tepat: {
    id: number;
    program: string;
    status: StatusKasus;
    skdr_kode: string | null;
    skdr_nama: string | null;
    icd10_kode: string | null;
    terdeteksi_at: string;
    batas_lapor_at: string;
    dikirim_at: string | null;
    tenggat_jam: number;
    lewat_menit: number;
    no_rm: string;
    pasien_nama: string;
    unit_nama: string | null;
  }[];
};

/** "2 j 15 mnt lagi" / "lewat 1 j 5 mnt" dari selisih menit menuju tenggat. */
export function teksSisa(menit: number): string {
  const m = Math.abs(menit);
  const j = Math.floor(m / 60);
  const d = Math.floor(j / 24);
  const isi = d >= 2 ? `${d} hari ${j % 24} j` : j ? `${j} j ${m % 60} mnt` : `${m} mnt`;
  return menit < 0 ? `lewat ${isi}` : `${isi} lagi`;
}
export type StatusSkdr = "DRAFT" | "FINAL" | "PROSES" | "TERKIRIM" | "DILAPORKAN_MANUAL" | "GAGAL";
export type LaporanSkdr = {
  id: number;
  tahun: number;
  minggu: number;
  tanggal_awal: string;
  tanggal_akhir: string;
  data: Record<string, { kasus: number; rincian?: Record<string, number>; dikoreksi?: boolean }>;
  total_kunjungan: number;
  status: StatusSkdr;
  pesan: string | null;
  difinalkan_nama?: string | null;
  difinalkan_at?: string | null;
  dikirim_at: string | null;
  penyakit: PenyakitSkdr[];
};

export const LABEL_PROGRAM: Record<Program, string> = {
  SITB: "SITB — Tuberkulosis",
  SIHA: "SIHA — HIV & IMS",
  W1: "W1 — Penyakit potensial KLB (tenggat per penyakit)",
  MPDN: "MPDN — Kematian ibu & perinatal",
};
export const STATUS_KASUS: Record<StatusKasus, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "warning" },
  SIAP: { label: "Siap dikirim", tone: "info" },
  PROSES: { label: "Sedang dikirim", tone: "info" },
  TERKIRIM: { label: "Terkirim", tone: "success" },
  DILAPORKAN_MANUAL: { label: "Dilaporkan manual", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DIABAIKAN: { label: "Diabaikan", tone: "neutral" },
};
export const STATUS_SKDR: Record<StatusSkdr, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "warning" },
  FINAL: { label: "Final", tone: "info" },
  PROSES: { label: "Sedang dikirim", tone: "info" },
  TERKIRIM: { label: "Terkirim", tone: "success" },
  DILAPORKAN_MANUAL: { label: "Dilaporkan manual", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
};

export const survKeys = {
  all: ["surveilans"] as const,
  kasus: (p: Record<string, unknown>) => ["surveilans", "kasus", p] as const,
  detail: (id: number) => ["surveilans", "detail", id] as const,
  formulir: ["surveilans", "formulir"] as const,
  skdr: (tahun: number) => ["surveilans", "skdr", tahun] as const,
  skdrMinggu: (t: number, m: number) => ["surveilans", "skdr", t, m] as const,
  penyakit: ["surveilans", "penyakit"] as const,
  kepatuhan: (p: Record<string, unknown>) => ["surveilans", "kepatuhan", p] as const,
};

export function useFormulir() {
  return useQuery({ queryKey: survKeys.formulir, queryFn: () => api.get<{ formulir: Partial<Record<Program, FieldDef[]>>; integrasi_aktif: Record<Program, boolean> }>("/surveilans/formulir"), staleTime: 60_000 });
}
export function useKasusList(p: { program?: string; status?: string; q?: string; tenggat?: string; page?: number }) {
  return useQuery({
    queryKey: survKeys.kasus(p),
    queryFn: async ({ signal }) => {
      const r = await api.list<unknown>("/surveilans/kasus", { program: p.program || undefined, status: p.status || undefined, q: p.q || undefined, tenggat: p.tenggat || undefined, page: p.page ?? 1 }, signal);
      return { ...(r.data as unknown as { rows: Kasus[]; ringkas: Ringkas[]; tenggat: { lewat: number; segera: number } }), meta: r.meta as ApiMeta };
    },
    placeholderData: keepPreviousData,
  });
}
export function useKasus(id: number | null) {
  return useQuery({ queryKey: survKeys.detail(id ?? 0), queryFn: () => api.get<Kasus>(`/surveilans/kasus/${id}`), enabled: Boolean(id) });
}
export function useSkdrList(tahun: number) {
  return useQuery({ queryKey: survKeys.skdr(tahun), queryFn: () => api.get<Omit<LaporanSkdr, "data" | "penyakit">[]>("/surveilans/skdr", { tahun }) });
}
export function useSkdr(tahun: number, minggu: number | null) {
  return useQuery({ queryKey: survKeys.skdrMinggu(tahun, minggu ?? 0), queryFn: () => api.get<LaporanSkdr>(`/surveilans/skdr/${tahun}/${minggu}`), enabled: Boolean(minggu), retry: false });
}
export function useKepatuhan(p: { dari: string; sampai: string; program?: string }) {
  return useQuery({
    queryKey: survKeys.kepatuhan(p),
    queryFn: () => api.get<Kepatuhan>("/surveilans/kepatuhan", { dari: p.dari, sampai: p.sampai, program: p.program || undefined }),
    enabled: Boolean(p.dari && p.sampai && p.sampai >= p.dari),
  });
}
export function usePenyakitSkdr() {
  return useQuery({ queryKey: survKeys.penyakit, queryFn: () => api.get<PenyakitSkdr[]>("/surveilans/skdr/penyakit") });
}

/** Mutasi generik — menyegarkan semua cache surveilans. */
export function useSurvAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "put"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: survKeys.all }),
  });
}
