/**
 * Hook SATUSEHAT Rujukan (N1-10, Playbook Rujukan Pasien v6.1 — SANDBOX).
 * Backend: backend/src/modules/rujukan/satusehat.routes.js
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type TipePerawatan = "RAWAT_JALAN" | "RAWAT_INAP" | "RAWAT_DARURAT" | "MATERNAL" | "NEONATAL";
export type ReferensiRujukan = {
  tipe_perawatan: { kode: TipePerawatan; label: string; alur: "RJ" | "PERSETUJUAN"; snomed: string }[];
  kelompok_layanan: { code: string; display: string }[];
  transportasi: { kode: string; label: string; display: string }[];
};
export type StatusSs = "DRAFT" | "KRITERIA" | "KANDIDAT" | "MENUNGGU_PERSETUJUAN" | "DISETUJUI" | "DITOLAK_TUJUAN" | "TERKIRIM" | "GAGAL";
export const STATUS_SS: Record<StatusSs, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" | "primary" }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  KRITERIA: { label: "Kriteria rujukan", tone: "info" },
  KANDIDAT: { label: "Kandidat tersedia", tone: "primary" },
  MENUNGGU_PERSETUJUAN: { label: "Menunggu persetujuan", tone: "warning" },
  DISETUJUI: { label: "Disetujui faskes tujuan", tone: "success" },
  DITOLAK_TUJUAN: { label: "Ditolak semua tujuan", tone: "danger" },
  TERKIRIM: { label: "Terkirim", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
};

/** Item Questionnaire FHIR (subset yang dipakai SATUSEHAT Rujukan). */
export type QItem = {
  linkId: string;
  text?: string;
  type: "group" | "display" | "boolean" | "decimal" | "integer" | "date" | "string" | "text" | "choice" | "open-choice" | string;
  required?: boolean;
  repeats?: boolean;
  answerOption?: Record<string, unknown>[];
  item?: QItem[];
};
export type Questionnaire = { id?: string; url?: string; title?: string; item?: QItem[] };

const NILAI = ["valueBoolean", "valueDecimal", "valueInteger", "valueDate", "valueDateTime", "valueTime", "valueString", "valueUri", "valueCoding", "valueQuantity", "valueReference"];
/** Kunci answerOption — HARUS sama dengan kunciOpsi() di backend builders/rujukan.js. */
export function kunciOpsi(opt: Record<string, unknown>): string {
  const c = opt.valueCoding as { system?: string; code?: string } | undefined;
  if (c) return `${c.system ?? ""}|${c.code ?? ""}`;
  for (const k of NILAI) if (opt[k] !== undefined) return `${k}:${typeof opt[k] === "object" ? JSON.stringify(opt[k]) : String(opt[k])}`;
  return "";
}
export function labelOpsi(opt: Record<string, unknown>): string {
  const c = opt.valueCoding as { display?: string; code?: string } | undefined;
  if (c) return c.display ?? c.code ?? "";
  for (const k of NILAI) if (opt[k] !== undefined) return typeof opt[k] === "object" ? JSON.stringify(opt[k]) : String(opt[k]);
  return "";
}

export type Kandidat = {
  id: number;
  org_id: string;
  nama: string | null;
  jarak: string | null;
  jarak_satuan: string | null;
  strata: string | null;
  kode_bpjs: string | null;
  tempat_tidur: unknown;
  task_tugas_id: string | null;
  status: "KANDIDAT" | "MENUNGGU" | "DITERIMA" | "DITOLAK" | "DIPILIH";
  catatan: string | null;
};
export type StatusRujukanSs = {
  rujukan: { id: number; no_rujukan: string; arah: "KELUAR" | "MASUK"; jenis: "RUJUKAN" | "RUJUK_BALIK"; status: string; faskes_nama: string; faskes_tipe: string; diagnosa_kode: string | null; kunjungan_id: number | null; satusehat_id: string | null };
  satusehat: {
    tipe_perawatan: TipePerawatan;
    kelompok_layanan: string | null;
    org_tujuan: string | null;
    nama_tujuan: string | null;
    jenis_nakes: string | null;
    transportasi: string | null;
    no_ambulans: string | null;
    status: StatusSs;
    nomor_rujukan: string | null;
    task_pra_id: string | null;
    task_cari_id: string | null;
    service_request_id: string | null;
    careplan_id: string | null;
    kriteria: { kriteria: Questionnaire | null; area: Questionnaire | null } | null;
    jawaban: { kriteria?: Record<string, unknown>; area?: Record<string, unknown> } | null;
    pesan: string | null;
    updated_at: string;
  } | null;
  kandidat: Kandidat[];
  saran: { tipe_perawatan: TipePerawatan; kelompok_layanan: string | null };
  prasyarat: string[];
};

export const rujukanSsKeys = { all: ["rujukan"] as const };

export function useReferensiRujukanSs() {
  return useQuery({ queryKey: ["rujukan", "satusehat", "referensi"], queryFn: () => api.get<ReferensiRujukan>("/rujukan/satusehat/referensi"), staleTime: Infinity });
}
export function useStatusRujukanSs(id: number | null) {
  return useQuery({ queryKey: ["rujukan", "satusehat", id], queryFn: () => api.get<StatusRujukanSs>(`/rujukan/satusehat/${id}`), enabled: Boolean(id) });
}
export function useAksiRujukanSs(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ langkah, body }: { langkah: string; body?: Record<string, unknown> }) => api.post<StatusRujukanSs>(`/rujukan/satusehat/${id}/${langkah}`, body ?? {}),
    onSuccess: (data) => {
      qc.setQueryData(["rujukan", "satusehat", id], data);
      qc.invalidateQueries({ queryKey: ["rujukan", "list"] });
    },
  });
}

// ---- Rujukan masuk ----------------------------------------------------------------------------
export type StatusMasuk = "BARU" | "DITUNDA" | "DITERIMA" | "DITOLAK" | "DIDAFTARKAN";
export const STATUS_MASUK: Record<StatusMasuk, { label: string; tone: "warning" | "info" | "success" | "danger" | "primary" }> = {
  BARU: { label: "Baru", tone: "warning" },
  DITUNDA: { label: "Ditunda (stabilisasi)", tone: "info" },
  DITERIMA: { label: "Diterima", tone: "primary" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIDAFTARKAN: { label: "Didaftarkan", tone: "success" },
};
export type RujukanMasuk = {
  id: number;
  sumber: "TASK" | "SERVICE_REQUEST";
  task_id: string | null;
  service_request_id: string | null;
  nomor_rujukan: string | null;
  org_perujuk: string | null;
  nama_perujuk: string | null;
  pasien_ihs: string | null;
  pasien_id: number | null;
  tipe_perawatan: TipePerawatan | null;
  diagnosis: { reference: string | null; display: string | null }[] | null;
  ringkasan: { judul?: string | null; deskripsi?: string | null; kategori?: string[]; catatan?: string | null; rujuk_balik?: boolean } | null;
  status: StatusMasuk;
  alasan: string | null;
  stabilisasi: string | null;
  respon_terkirim: number;
  respon_error: string | null;
  rujukan_id: number | null;
  kunjungan_id: number | null;
  encounter_ok_at: string | null;
  diputuskan_at: string | null;
  created_at: string;
  pasien_nama: string | null;
  no_rm: string | null;
  no_registrasi: string | null;
};
export function useRujukanMasuk(params: { status?: string; q?: string; page?: number }) {
  return useQuery({ queryKey: ["rujukan", "masuk", params], queryFn: () => api.list<RujukanMasuk>("/rujukan/satusehat/masuk", params), placeholderData: keepPreviousData });
}
export function useAksiMasuk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) => api.post<unknown>(`/rujukan/satusehat/masuk${path}`, body ?? {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rujukan"] }),
  });
}
