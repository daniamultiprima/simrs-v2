/**
 * API ODONTOGRAM — /api/v1/odontogram
 * Satu snapshot per kunjungan; riwayat per pasien tidak pernah ditimpa.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { GigiData } from "./kode";

export type Tindakan = {
  id: number;
  gigi: number | null;
  permukaan: string | null;
  icd10_kode: string | null;
  icd10_nama: string | null;
  icd9_kode: string | null;
  icd9_nama: string | null;
  tindakan: string;
  layanan_id: number | null;
  layanan_nama: string | null;
  tindakan_id: number | null;
  keterangan: string | null;
  dibatalkan_at: string | null;
  created_at: string;
};

export type InfoOdonto = {
  oklusi: string | null;
  torus_palatinus: string | null;
  torus_mandibularis: string | null;
  palatum: string | null;
  diastema: string | null;
  gigi_anomali: string | null;
  lain_lain?: string | null;
  foto_jumlah?: number | null;
  foto_jenis?: string | null;
  rontgen_jumlah?: number | null;
  rontgen_jenis?: string | null;
};

export type Pemeriksaan = InfoOdonto & {
  id: number;
  pasien_id: number;
  kunjungan_id: number;
  dokter_id: number | null;
  dokter_nama: string | null;
  dokter_sip: string | null;
  tanggal: string;
  dasar_id: number | null;
  status: "DRAFT" | "FINAL";
  final_at: string | null;
  d_tetap: number;
  m_tetap: number;
  f_tetap: number;
  d_sulung: number;
  e_sulung: number;
  f_sulung: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  nik: string | null;
  no_registrasi: string;
  unit_nama: string;
  gigi: GigiData[];
  tindakan: Tindakan[];
};

export type Dasar = InfoOdonto & { id: number; tanggal: string; no_registrasi: string; gigi: GigiData[] };
export type RiwayatOdonto = { id: number; kunjungan_id: number; tanggal: string; status: "DRAFT" | "FINAL"; d_tetap: number; m_tetap: number; f_tetap: number; d_sulung: number; e_sulung: number; f_sulung: number; no_registrasi: string; unit_nama: string; dokter_nama: string | null; jumlah_tindakan: number };
export type Saran = { icd10: string; nama: string; icd9: string | null; tindakan: string | null };

export type SimpanInput = InfoOdonto & { gigi: GigiData[] };
export type TindakanInput = { gigi: number | null; permukaan: string | null; icd10_kode: string | null; icd9_kode: string | null; tindakan: string; layanan_id: number | null; keterangan: string | null };

export const odontoKeys = {
  all: ["odontogram"] as const,
  kunjungan: (kid: number) => ["odontogram", "kunjungan", kid] as const,
  pemeriksaan: (id: number) => ["odontogram", "pemeriksaan", id] as const,
  riwayat: (pid: number) => ["odontogram", "riwayat", pid] as const,
  saran: (g: number, k: string) => ["odontogram", "saran", g, k] as const,
};

export function useOdontoKunjungan(kid: number) {
  return useQuery({ queryKey: odontoKeys.kunjungan(kid), queryFn: () => api.get<{ pemeriksaan: Pemeriksaan | null; dasar: Dasar | null }>(`/odontogram/kunjungan/${kid}`) });
}
export function usePemeriksaan(id: number | null) {
  return useQuery({ queryKey: odontoKeys.pemeriksaan(id ?? 0), queryFn: () => api.get<Pemeriksaan>(`/odontogram/pemeriksaan/${id}`), enabled: Boolean(id) });
}
export function useRiwayatOdonto(pid: number | null) {
  return useQuery({ queryKey: odontoKeys.riwayat(pid ?? 0), queryFn: () => api.get<RiwayatOdonto[]>(`/odontogram/pasien/${pid}/riwayat`), enabled: Boolean(pid) });
}
export function useSaran(gigi: number | null, kondisi: string | null) {
  return useQuery({
    queryKey: odontoKeys.saran(gigi ?? 0, kondisi ?? ""),
    queryFn: () => api.get<{ permukaan: string[]; saran: Saran[] }>("/odontogram/saran", { gigi: gigi!, kondisi: kondisi! }),
    enabled: Boolean(gigi && kondisi),
    staleTime: Infinity,
  });
}

/** Mutasi generik odontogram — menyegarkan seluruh cache odontogram. */
export function useOdontoAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<Pemeriksaan>(path, body) : api[method]<Pemeriksaan>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: odontoKeys.all }),
  });
}
