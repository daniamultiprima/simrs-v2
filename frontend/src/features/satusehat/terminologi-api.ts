/**
 * Hook data MASTER TERMINOLOGI (subset SNOMED CT / LOINC / Kemkes) & DATA KLINIS
 * BERKODE per kunjungan (keluhan utama, prognosis, kondisi pulang, edukasi).
 * Backend: backend/src/modules/satusehat/terminologi.routes.js
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Subset =
  | "KELUHAN"
  | "PROGNOSIS"
  | "KONDISI_PULANG"
  | "EDUKASI"
  | "TINDAK_LANJUT"
  | "DIET"
  | "TRIASE"
  | "TRANSPORTASI"
  | "RIWAYAT_KELUARGA"
  | "TUJUAN"
  | "RISIKO"
  | "RISIKO_LUARAN";
export type SistemKode = "SNOMED" | "LOINC" | "KEMKES" | "KPTL";

export const SUBSET_LABEL: Record<Subset, { label: string; bantuan: string }> = {
  KELUHAN: { label: "Keluhan / temuan klinis", bantuan: "Condition keluhan utama & penyerta — SNOMED CT < 404684003 |Clinical finding|." },
  PROGNOSIS: { label: "Prognosis", bantuan: "ClinicalImpression.prognosisCodeableConcept (Playbook RJ §23)." },
  KONDISI_PULANG: { label: "Kondisi saat pulang", bantuan: "Condition problem-list-item (Playbook RJ §26)." },
  EDUKASI: { label: "Topik edukasi", bantuan: "Procedure edukasi — dikirim bersama KPTL 10913 (Playbook RJ §21)." },
  TINDAK_LANJUT: { label: "Rencana tindak lanjut", bantuan: "ServiceRequest rawat inap / kontrol / rujukan / SPRI (Playbook RJ §24)." },
  DIET: { label: "Jenis diet", bantuan: "NutritionOrder.oralDiet.type — isi Kode lokal = kode referensi DIET agar order diet gizi terpetakan." },
  TRIASE: { label: "Kategori triase (CTAS)", bantuan: "Observation LOINC 75910-0 — Kode lokal = level triase 1–5 / DOA." },
  TRANSPORTASI: { label: "Sarana transportasi kedatangan", bantuan: "Observation LOINC 74286-6 (IGD)." },
  RIWAYAT_KELUARGA: { label: "Riwayat penyakit keluarga", bantuan: "FamilyMemberHistory.condition — SNOMED CT < 416471007 |Family history of clinical finding| (Playbook RI §3)." },
  TUJUAN: { label: "Tujuan perawatan", bantuan: "Goal.description — SNOMED CT < 404684003 |Clinical finding| (Playbook RI §7)." },
  RISIKO: { label: "Jenis penilaian risiko", bantuan: "RiskAssessment.code — SNOMED CT < 225338004 |Risk assessment| (Playbook RI §14)." },
  RISIKO_LUARAN: { label: "Luaran risiko (penyakit)", bantuan: "RiskAssessment.prediction.outcome — SNOMED CT < 64572001 |Disease| (Playbook RI §14)." },
};

export type Terminologi = {
  id: number;
  subset: Subset;
  sistem: SistemKode;
  kode: string;
  display: string;
  nama: string;
  sinonim: string | null;
  kode_lokal: string;
  urutan: number;
  aktif: number;
  sumber: string | null;
};

export function useTerminologi(params: { subset?: string; q?: string; page?: number; aktif?: string }) {
  return useQuery({
    queryKey: ["satusehat", "terminologi", params],
    queryFn: () => api.list<Terminologi>("/satusehat/terminologi", { ...params, limit: 50 }),
    placeholderData: keepPreviousData,
  });
}
export function useSubsetTerminologi() {
  return useQuery({
    queryKey: ["satusehat", "terminologi", "subset"],
    queryFn: () => api.get<{ subset: Subset; jumlah: number; aktif: number }[]>("/satusehat/terminologi/subset"),
  });
}
export function useTerminologiMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: number; body: Record<string, unknown> }) =>
      id ? api.patch(`/satusehat/terminologi/${id}`, body) : api.post("/satusehat/terminologi", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["satusehat", "terminologi"] }),
  });
}

// ---- Data klinis berkode per kunjungan --------------------------------------
export type JenisTerkode =
  | "KELUHAN_UTAMA"
  | "KELUHAN_PENYERTA"
  | "PROGNOSIS"
  | "KONDISI_PULANG"
  | "EDUKASI"
  | "RIWAYAT_KELUARGA"
  | "TUJUAN_PERAWATAN"
  | "PENILAIAN_RISIKO";
export const JENIS_TERKODE: Record<JenisTerkode, { label: string; subset: Subset; tunggal: boolean; teks: string }> = {
  KELUHAN_UTAMA: { label: "Keluhan utama", subset: "KELUHAN", tunggal: true, teks: "Keluhan dengan kata-kata pasien (mis. BAB cair 6x sejak kemarin)" },
  KELUHAN_PENYERTA: { label: "Keluhan penyerta", subset: "KELUHAN", tunggal: false, teks: "Keterangan (opsional)" },
  PROGNOSIS: { label: "Prognosis", subset: "PROGNOSIS", tunggal: true, teks: "Ringkasan pertimbangan prognosis (opsional)" },
  KONDISI_PULANG: { label: "Kondisi saat pulang", subset: "KONDISI_PULANG", tunggal: true, teks: "Keterangan (opsional)" },
  EDUKASI: { label: "Edukasi", subset: "EDUKASI", tunggal: false, teks: "Materi / sasaran edukasi (mis. pasien & istri; oralit)" },
  // Playbook Rawat Inap v6.0 lanjutan (fase KLINIS_LANJUT).
  RIWAYAT_KELUARGA: { label: "Riwayat penyakit keluarga", subset: "RIWAYAT_KELUARGA", tunggal: false, teks: "Keterangan (mis. ayah, sejak usia 50 th)" },
  TUJUAN_PERAWATAN: { label: "Tujuan perawatan", subset: "TUJUAN", tunggal: false, teks: "Target terukur (opsional)" },
  PENILAIAN_RISIKO: { label: "Penilaian risiko", subset: "RISIKO", tunggal: false, teks: "Skor / instrumen (mis. Padua 5)" },
};

/** Tingkat risiko kualitatif (risk-probability FHIR). */
export const RISIKO_KUALITATIF: Record<string, string> = {
  negligible: "Dapat diabaikan",
  low: "Rendah",
  moderate: "Sedang",
  high: "Tinggi",
  certain: "Pasti",
};

export type Terkode = {
  id: number;
  jenis: JenisTerkode;
  sistem: SistemKode;
  kode: string;
  display: string;
  teks: string | null;
  luaran_kode?: string | null;
  luaran_display?: string | null;
  kualitatif?: string | null;
  waktu: string;
  nakes_nama: string | null;
  satusehat_id: string | null;
};

const terkodeKey = (kid: number) => ["rme", "kunjungan", kid, "terkode"] as const;

export function useTerkode(kunjunganId: number) {
  return useQuery({ queryKey: terkodeKey(kunjunganId), queryFn: () => api.get<Terkode[]>(`/satusehat/klinis/kunjungan/${kunjunganId}`) });
}
export function useTerkodeMutations(kunjunganId: number) {
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: terkodeKey(kunjunganId) });
  return {
    tambah: useMutation({
      mutationFn: (body: { jenis: JenisTerkode; terminologi_id: number; teks?: string | null; luaran_terminologi_id?: number | null; kualitatif?: string | null }) => api.post(`/satusehat/klinis/kunjungan/${kunjunganId}`, body),
      onSuccess,
    }),
    hapus: useMutation({ mutationFn: (id: number) => api.delete(`/satusehat/klinis/kunjungan/${kunjunganId}/${id}`), onSuccess }),
  };
}
