/**
 * API SATUSEHAT RME (N3-17) — /api/v1/satusehat-rme: riwayat lintas fasyankes (baca-saja, atas
 * persetujuan pasien), persetujuan, KYC SATUSEHAT Mobile, log akses.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const RESOURCE = ["Encounter", "Condition", "AllergyIntolerance", "MedicationRequest", "MedicationStatement", "Immunization", "Composition"] as const;
export type ResourceRiwayat = (typeof RESOURCE)[number];

export type Persetujuan = {
  id: number;
  pasien_id: number;
  status: "AKTIF" | "DICABUT";
  cara: "TERTULIS" | "ELEKTRONIK_TTD" | "LISAN_DISAKSIKAN";
  ruang_lingkup: ResourceRiwayat[];
  berlaku_sampai: string;
  keterangan: string;
  created_at: string;
  dicabut_at: string | null;
  alasan_cabut: string | null;
  berlaku: boolean;
  dicatat_oleh: string;
  dicabut_oleh: string | null;
  /** Penerusan ke Consent API SATUSEHAT (OPTIN saat dicatat, OPTOUT saat dicabut). */
  ss_consent_status?: "TERKIRIM" | "GAGAL" | "DILEWATI" | null;
  ss_consent_id?: string | null;
  ss_consent_pesan?: string | null;
  ss_optout_status?: "TERKIRIM" | "GAGAL" | "DILEWATI" | null;
  ss_optout_pesan?: string | null;
  no_rm?: string;
  pasien_nama?: string;
};

export type StatusRiwayat = {
  siap: boolean;
  kendala: string[];
  ihs_number: string | null;
  persetujuan: Persetujuan | null;
  resource: ResourceRiwayat[];
  label_resource: Record<ResourceRiwayat, string>;
  dasar_akses: string | null;
};

export type EntriRiwayat = {
  resourceType: ResourceRiwayat;
  id: string;
  tanggal: string | null;
  judul: string | null;
  kode: { system: string | null; code: string | null; display: string | null } | null;
  status: string | null;
  encounter: string | null;
  sumber: "RS_INI" | "FASYANKES_LAIN";
  rincian: Record<string, unknown>;
};

export type HasilRiwayat = {
  sumber: string;
  dibaca_at: string;
  ihs_number: string;
  persetujuan_id: number;
  status: "BERHASIL" | "SEBAGIAN" | "GAGAL";
  hasil: Partial<Record<ResourceRiwayat, { entri: EntriRiwayat[]; total?: number; terpotong?: boolean; disembunyikan?: number; galat?: string }>>;
};

export type StatusModul = {
  aktif: boolean;
  satusehat_aktif: boolean;
  riwayat_aktif: boolean;
  dasar_akses: string | null;
  resource: ResourceRiwayat[];
  label_resource: Record<ResourceRiwayat, string>;
  masa_persetujuan_hari: number;
  kyc_aktif: boolean;
  kyc_mode: "JSON" | "TERENKRIPSI";
  mode: "DEV" | "PROD";
};

export type LogAkses = { id: number; pasien_id: number; kunjungan_id: number | null; resource: string[] | null; jumlah: Record<string, number | null> | null; status: string; pesan: string | null; ip: string | null; created_at: string; no_rm: string; pasien_nama: string; pengguna_nama: string; no_registrasi: string | null };
export type LogKyc = { id: number; jenis: "URL_VALIDASI" | "KODE_VERIFIKASI"; pasien_id: number | null; nik_samaran: string | null; ihs_number: string | null; status: "BERHASIL" | "GAGAL"; kedaluwarsa_at: string | null; http_status: number | null; pesan: string | null; created_at: string; no_rm: string | null; pasien_nama: string | null; pengguna_nama: string };

export const CARA_PERSETUJUAN: Record<Persetujuan["cara"], string> = {
  TERTULIS: "Formulir tertulis bertanda tangan",
  ELEKTRONIK_TTD: "Formulir elektronik bertanda tangan",
  LISAN_DISAKSIKAN: "Lisan, disaksikan petugas",
};

const B = "/satusehat-rme";
export function useStatusModul() {
  return useQuery({ queryKey: ["satusehat-rme", "status"], queryFn: () => api.get<StatusModul>(`${B}/status`) });
}
export function useStatusRiwayat(kunjunganId: number) {
  return useQuery({ queryKey: ["satusehat-rme", "riwayat-status", kunjunganId], queryFn: () => api.get<StatusRiwayat>(`${B}/kunjungan/${kunjunganId}/riwayat/status`) });
}
export function usePersetujuanPasien(pasienId: number | null) {
  return useQuery({ queryKey: ["satusehat-rme", "persetujuan-pasien", pasienId], queryFn: () => api.get<{ berlaku: Persetujuan | null; riwayat: Persetujuan[] }>(`${B}/pasien/${pasienId}/persetujuan`), enabled: Boolean(pasienId) });
}
export function usePersetujuanList(p: Record<string, string | number>, enabled = true) {
  return useQuery({ queryKey: ["satusehat-rme", "persetujuan", p], queryFn: ({ signal }) => api.list<Persetujuan>(`${B}/persetujuan`, p, signal), placeholderData: keepPreviousData, enabled });
}
export function useLogAkses(p: Record<string, string | number>, enabled = true) {
  return useQuery({ queryKey: ["satusehat-rme", "log-akses", p], queryFn: ({ signal }) => api.list<LogAkses>(`${B}/log/akses`, p, signal), placeholderData: keepPreviousData, enabled });
}
export function useLogKyc(p: Record<string, string | number>, enabled = true) {
  return useQuery({ queryKey: ["satusehat-rme", "log-kyc", p], queryFn: ({ signal }) => api.list<LogKyc>(`${B}/log/kyc`, p, signal), placeholderData: keepPreviousData, enabled });
}
export function useSsRmeAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post<unknown>(`${B}${path}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["satusehat-rme"] }),
  });
}
/** Baca riwayat (aksi eksplisit — setiap pembacaan dicatat di log akses). */
export const bacaRiwayat = (kunjunganId: number, resource: ResourceRiwayat[]) => api.get<HasilRiwayat>(`${B}/kunjungan/${kunjunganId}/riwayat`, { resource: resource.join(",") });
