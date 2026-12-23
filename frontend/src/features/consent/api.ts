/**
 * Hook data modul Persetujuan (consent) — backend /api/v1/consent.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type JenisConsent = "GENERAL" | "INFORMED" | "PENOLAKAN" | "ANESTESI" | "TRANSFUSI";
export type ConsentTemplate = { id: number; kode: string; nama: string; jenis: JenisConsent; isi: string; fields: { key: string; label: string; wajib: boolean }[]; aktif: number };

export type Consent = {
  id: number;
  token: string;
  template_id: number;
  template_nama: string;
  template_fields: ConsentTemplate["fields"];
  jenis: JenisConsent;
  kunjungan_id: number | null;
  no_registrasi: string | null;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  pasien_tanggal_lahir: string | null;
  judul: string;
  data: Record<string, string>;
  isi_snapshot?: string;
  status: "DRAFT" | "DITANDATANGANI" | "DIBATALKAN";
  keputusan: "SETUJU" | "MENOLAK";
  penanda_tangan_nama: string | null;
  penanda_tangan_hubungan: string | null;
  saksi1_nama: string | null;
  saksi2_nama: string | null;
  dokter_id: number | null;
  dokter_nama: string | null;
  ditandatangani_at: string | null;
  alasan_batal: string | null;
  created_at: string;
  ttd: { pasien: string | null; saksi1: string | null; saksi2: string | null; dokter: string | null };
  pasien_status_kawin?: string | null;
  /** Kecakapan pasien menandatangani sendiri (batas usia dewasa dari pengaturan, kecuali sudah menikah). */
  kecakapan?: { umur_tahun: number | null; batas_usia: number; menikah: boolean; belum_dewasa: boolean; keterangan: string | null };
};

export const JENIS_LABEL: Record<JenisConsent, string> = {
  GENERAL: "Persetujuan Umum",
  INFORMED: "Persetujuan Tindakan",
  PENOLAKAN: "Penolakan Tindakan",
  ANESTESI: "Persetujuan Anestesi",
  TRANSFUSI: "Persetujuan Transfusi",
};

export function useConsentTemplates() {
  return useQuery({ queryKey: ["consent", "template"], queryFn: () => api.get<ConsentTemplate[]>("/consent/template"), staleTime: 5 * 60_000 });
}

export function useConsentList(params: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: ["consent", "list", params], queryFn: ({ signal }) => api.get<Consent[]>("/consent", params, signal) });
}

export function useConsent(id: number | null) {
  return useQuery({ queryKey: ["consent", "detail", id], queryFn: () => api.get<Consent>(`/consent/${id}`), enabled: Boolean(id) });
}

export function useGeneralConsentStatus(pasienId?: number | null, kunjunganId?: number | null) {
  return useQuery({
    queryKey: ["consent", "status", pasienId, kunjunganId],
    queryFn: () => api.get<{ general: { ada: boolean; consent_id: number | null; ditandatangani_at: string | null; aturan: string } }>("/consent/status", { pasien_id: pasienId ?? undefined, kunjungan_id: kunjunganId ?? undefined }),
    enabled: Boolean(pasienId),
  });
}

export function useConsentMutation<V>(fn: (v: V) => Promise<Consent>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (c) => {
      qc.setQueryData(["consent", "detail", c.id], c);
      qc.invalidateQueries({ queryKey: ["consent"] });
    },
  });
}
