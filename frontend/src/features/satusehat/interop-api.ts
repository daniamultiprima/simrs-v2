/**
 * Hook data SATUSEHAT interoperabilitas lanjutan (paket B3): status fase SANDBOX, Kefarmasian (N2-15),
 * Klaim BPJS via SATUSEHAT (N2-16b), master faskes (Master Sarana Index), mapping KPTL.
 * Backend: backend/src/modules/satusehat-interop/module.js
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const interopKeys = { all: ["satusehat-interop"] as const };

export type KodeFase = "rujukan" | "kefarmasian" | "tte" | "klaim";
export type Fase = { label: string; playbook: string; versi: string; sandbox: boolean; gap: string; dikonfigurasi: boolean; aktif: boolean };
export type StatusInterop = {
  satusehat_aktif: boolean;
  lanjut_aktif: boolean;
  mode: "DEV" | "PROD";
  organization_id: string | null;
  org_bpjs: string | null;
  kefarmasian_otomatis: boolean;
  klaim_otomatis: boolean;
  tautan_resep: { homepage: string | null; emergensi: string | null; konfirmasi: string | null };
  fase: Record<KodeFase, Fase>;
};
export function useStatusInterop() {
  return useQuery({ queryKey: [...interopKeys.all, "status"], queryFn: () => api.get<StatusInterop>("/satusehat-interop/status"), staleTime: 60_000 });
}

export function useInteropMutation<TArgs, TRes = unknown>(fn: (args: TArgs) => Promise<TRes>, extraKeys: readonly unknown[][] = []) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: interopKeys.all });
      for (const k of extraKeys) qc.invalidateQueries({ queryKey: k });
    },
  });
}

// ---- Kefarmasian --------------------------------------------------------------------------------
export type StatusAntrian = "PENDING" | "PROSES" | "TERKIRIM" | "GAGAL" | "DILEWATI";
export const STATUS_ANTRIAN: Record<StatusAntrian, { label: string; tone: "warning" | "info" | "success" | "danger" | "neutral" }> = {
  PENDING: { label: "Menunggu", tone: "warning" },
  PROSES: { label: "Diproses", tone: "info" },
  TERKIRIM: { label: "Terkirim", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DILEWATI: { label: "Dilewati", tone: "neutral" },
};
export type ResepDokumenRow = {
  id: number;
  resep_id: number;
  kunjungan_id: number;
  status: StatusAntrian;
  document_reference_id: string | null;
  nomor_resep_nasional: string | null;
  attempts: number;
  next_attempt_at: string;
  prasyarat: string[] | null;
  catatan: string[] | null;
  last_error: string | null;
  terkirim_at: string | null;
  updated_at: string;
  no_resep: string;
  waktu_resep: string;
  no_registrasi: string;
  pasien_nama: string;
  no_rm: string;
};
export function useKefarmasian(params: { status?: string; q?: string; page?: number }) {
  return useQuery({ queryKey: [...interopKeys.all, "kefarmasian", params], queryFn: () => api.list<ResepDokumenRow>("/satusehat-interop/kefarmasian", params), placeholderData: keepPreviousData });
}
export type ResepDetail = {
  dokumen: (ResepDokumenRow & { last_payload: unknown; last_response: unknown }) | null;
  pratinjau: { missing: string[]; warnings: string[]; resource: unknown };
};
export function useResepDetail(resepId: number | null) {
  return useQuery({ queryKey: [...interopKeys.all, "kefarmasian", "resep", resepId], queryFn: () => api.get<ResepDetail>(`/satusehat-interop/kefarmasian/resep/${resepId}`), enabled: Boolean(resepId) });
}

// ---- Klaim BPJS ---------------------------------------------------------------------------------
export type StatusKlaim = "PENDING" | "PROSES" | "AKUN" | "TAGIHAN" | "SELESAI" | "GAGAL" | "DILEWATI";
export const STATUS_KLAIM: Record<StatusKlaim, { label: string; tone: "warning" | "info" | "success" | "danger" | "neutral" | "primary" }> = {
  PENDING: { label: "Menunggu", tone: "warning" },
  PROSES: { label: "Diproses", tone: "info" },
  AKUN: { label: "Account terkirim", tone: "primary" },
  TAGIHAN: { label: "ChargeItem terkirim", tone: "info" },
  SELESAI: { label: "Invoice terkirim", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DILEWATI: { label: "Dilewati", tone: "neutral" },
};
export type ClaimResponseRingkas = {
  id: string | null;
  status: string | null;
  outcome: string | null;
  disposisi: string | null;
  dibuat: string | null;
  total: { kategori: string | null; nilai: number }[];
  pembayaran: number | null;
  excess: number;
  items: { urutan: number | null; excess: number; disetujui: number }[];
} | null;
export type KlaimRow = {
  kunjungan_id: number;
  status: StatusKlaim;
  coverage_id: string | null;
  account_id: string | null;
  invoice_id: string | null;
  invoice_total: string | null;
  no_sep_satusehat: string | null;
  eligibility_id: string | null;
  attempts: number;
  prasyarat: string[] | null;
  catatan: string[] | null;
  last_error: string | null;
  claim_response: ClaimResponseRingkas;
  updated_at: string;
  no_registrasi: string;
  jenis: string;
  kunjungan_status: string;
  no_sep: string | null;
  pasien_nama: string;
  no_rm: string;
  jumlah_chargeitem: number;
};
export function useKlaimList(params: { status?: string; q?: string; page?: number }, enabled = true) {
  return useQuery({ queryKey: [...interopKeys.all, "klaim", params], queryFn: () => api.list<KlaimRow>("/satusehat-interop/klaim", params), placeholderData: keepPreviousData, enabled });
}
export type KlaimDetail = {
  kunjungan: {
    id: number;
    no_registrasi: string;
    jenis: string;
    status: string;
    no_kartu: string | null;
    no_sep: string | null;
    no_rujukan: string | null;
    perujuk: string | null;
    waktu_daftar: string;
    penjamin_nama: string;
    pasien_nama: string;
    no_rm: string;
    unit_nama: string;
    no_tagihan: string | null;
    tagihan_status: string | null;
    tagihan_total: string | null;
  };
  encounter_id: string | null;
  klaim: (Omit<KlaimRow, "no_registrasi" | "jenis" | "kunjungan_status" | "pasien_nama" | "no_rm" | "jumlah_chargeitem" | "no_sep" | "no_sep_satusehat"> & { no_sep: string | null; eligibility_resp_id: string | null; claim_response_at: string | null }) | null;
  items: { id: number; sumber: string; deskripsi: string; qty: number; harga: number; dihapus: boolean; kode: { kodeSistem: "KPTL" | "KFA"; kode: string; display: string } | null; chargeitem_id: string | null; dibatalkan: boolean; perlu_update: boolean }[];
};
export function useKlaimDetail(kid: number | null) {
  return useQuery({ queryKey: [...interopKeys.all, "klaim", "detail", kid], queryFn: () => api.get<KlaimDetail>(`/satusehat-interop/klaim/${kid}`), enabled: Boolean(kid) });
}

// ---- Master faskes & KPTL --------------------------------------------------------------------------
export type Faskes = {
  id: number;
  org_id: string;
  kode_sarana: string | null;
  kode_bpjs: string | null;
  nama: string;
  jenis_sarana: string | null;
  jenis_nama: string | null;
  subjenis_nama: string | null;
  kelas: string | null;
  strata: string | null;
  alamat: string | null;
  provinsi: string | null;
  kabkota: string | null;
  telp: string | null;
  sumber: "MSI" | "REKOMENDASI" | "MANUAL";
  aktif: number;
  synced_at: string | null;
};
export type FaskesMsi = Omit<Faskes, "id" | "kode_bpjs" | "strata" | "sumber" | "aktif" | "synced_at"> & { operasional: boolean | null; status_aktif: boolean | null };
export function useFaskes(params: { q?: string; page?: number; aktif?: string }) {
  return useQuery({ queryKey: [...interopKeys.all, "faskes", params], queryFn: () => api.list<Faskes>("/satusehat-interop/faskes", params), placeholderData: keepPreviousData });
}
export const JENIS_SARANA: Record<string, string> = { "101": "Praktik mandiri", "102": "Puskesmas", "103": "Klinik", "104": "Rumah sakit" };

export type KptlRow = { id: number; kode: string; nama: string; kategori: string; icd9_kode: string | null; kptl_kode: string | null };
export function useMappingKptl(params: { q?: string; belum?: boolean; page?: number }) {
  return useQuery({ queryKey: [...interopKeys.all, "kptl", params], queryFn: () => api.list<KptlRow>("/satusehat-interop/mapping-kptl", { ...params, belum: params.belum ? "true" : undefined }), placeholderData: keepPreviousData });
}
