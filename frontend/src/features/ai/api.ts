"use client";

/**
 * LAYANAN AI — hook data (/api/v1/ai). Keluaran AI = SARAN: tidak pernah tersimpan otomatis ke RME/klaim.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";


export type KodeFiturAi = "KODING" | "SCRIBE" | "RINGKASAN_PULANG";
export type StatusFitur = { label: string; aktif: boolean; siap: boolean; alasan: string | null };
export type StatusPenyedia = { aktif: boolean; penyedia: string; model: string | null; lokasi: "ON_PREMISE" | "EKSTERNAL" | null; galat: string | null };
export type StatusDpia = { ok: boolean; alasan: string | null; dpia: { id: number; no_dpia: string; versi: number; judul: string; status: string; tinjau_berikut: string | null } | null };
export type StatusAi = {
  fitur: Record<KodeFiturAi, StatusFitur>;
  dpia: StatusDpia;
  llm: StatusPenyedia;
  stt: StatusPenyedia;
  hanya_on_premise: boolean;
  izinkan_eksternal: boolean;
  penanda: string;
};

/** Status kesiapan fitur AI (tanpa rahasia). Hanya diambil bila pengguna punya salah satu izin AI. */
export function useStatusAi(aktif = true) {
  return useQuery({ queryKey: ["ai", "status"], queryFn: () => api.get<StatusAi>("/ai/status"), enabled: aktif, staleTime: 60_000, retry: false });
}

// ---- Saran koding -----------------------------------------------------------------------------
export type KeputusanKode = "MENUNGGU" | "DITERIMA" | "DITOLAK" | "TIDAK_VALID";
export type ItemSaranKoding = {
  id: number;
  jenis: "ICD10" | "ICD9CM";
  kode: string;
  kode_mentah: string | null;
  nama: string | null;
  tipe: "PRIMER" | "SEKUNDER" | "KOMPLIKASI" | "PENYEBAB_LUAR" | null;
  alasan: string | null;
  keyakinan: string | number | null;
  valid: number;
  galat_validasi: string | null;
  peringatan: string[] | null;
  im: number | null;
  keputusan: KeputusanKode;
  alasan_koder: string | null;
  diputus_nama: string | null;
  diputus_at: string | null;
};
export type SaranKoding = {
  id: number;
  kunjungan_id: number;
  model: string | null;
  idrg: number;
  jumlah_valid: number;
  jumlah_ditolak_sistem: number;
  catatan_ai: string | null;
  dibuat_nama: string | null;
  created_at: string;
  items: ItemSaranKoding[];
  penanda: string;
};

export function useSaranKoding(kid: number, aktif = true) {
  return useQuery({ queryKey: ["ai", "koding", kid], queryFn: () => api.get<SaranKoding | null>(`/ai/koding/${kid}`), enabled: aktif && kid > 0 });
}

export function useSaranKodingMutations(kid: number) {
  const qc = useQueryClient();
  const segarkan = () => qc.invalidateQueries({ queryKey: ["ai", "koding", kid] });
  return {
    buat: useMutation({ mutationFn: () => api.post<SaranKoding>(`/ai/koding/${kid}`), onSuccess: segarkan }),
    putuskan: useMutation({
      mutationFn: ({ id, ...b }: { id: number; keputusan: "DITERIMA" | "DITOLAK"; alasan?: string }) => api.post<ItemSaranKoding>(`/ai/koding/item/${id}/putuskan`, b),
      onSuccess: segarkan,
    }),
  };
}

// ---- Scribe & ringkasan pulang ----------------------------------------------------------------
export type PersetujuanRekam = {
  id: number;
  kunjungan_id: number;
  pemberi: "PASIEN" | "WALI";
  nama_pemberi: string;
  hubungan: string | null;
  metode: "LISAN_DISAKSIKAN" | "TERTULIS";
  saksi: string | null;
  penjelasan_versi: string;
  dicatat_nama: string | null;
  created_at: string;
};
export type Transkripsi = {
  id: number;
  kunjungan_id: number;
  status: "DIPROSES" | "SELESAI" | "GAGAL";
  teks: string | null;
  durasi_detik: number | null;
  audio_tersimpan: boolean;
  audio_hapus_at: string | null;
  galat: string | null;
  penanda: string;
};
export type IsiSoap = { subjective: string; objective: string; assessment: string; plan: string; catatan_ai?: string };
export type IsiRingkasan = { indikasi_rawat: string; ringkasan_riwayat: string; perjalanan_penyakit: string; kondisi_pulang: string; instruksi_pulang: string; catatan_ai?: string };
export type DrafAi<T> = { id: number; jenis: "SOAP" | "RINGKASAN_PULANG"; kunjungan_id: number; isi: T; status: "DRAF" | "DITERAPKAN" | "DIBUANG"; created_at: string; penanda: string };

export function usePenjelasanRekam(aktif: boolean) {
  return useQuery({ queryKey: ["ai", "penjelasan-rekam"], queryFn: () => api.get<{ versi: string; teks: string; maks_mb: number }>("/ai/scribe/penjelasan"), enabled: aktif, staleTime: 3_600_000 });
}
export function usePersetujuanRekam(kid: number, aktif: boolean) {
  return useQuery({ queryKey: ["ai", "persetujuan", kid], queryFn: () => api.get<PersetujuanRekam[]>("/ai/scribe/persetujuan", { kunjungan_id: kid }), enabled: aktif && kid > 0 });
}

/** Tandai draf (dipakai/dibuang) — untuk evaluasi; kegagalan tidak mengganggu pengguna. */
export async function tandaiDraf(id: number, status: "DITERAPKAN" | "DIBUANG") {
  try {
    await api.post(`/ai/draf/${id}/status`, { status });
  } catch {
    // abaikan — penanda evaluasi saja
  }
}

// ---- Tata kelola ------------------------------------------------------------------------------
export type PengaturanAi = {
  dpia_id: number | null;
  hanya_on_premise: number;
  izinkan_eksternal: number;
  eksternal_dasar: string | null;
  eksternal_disetujui_nama: string | null;
  eksternal_disetujui_at: string | null;
  simpan_prompt: number;
  retensi_prompt_hari: number;
  retensi_audio_jam: number;
  batas_per_jam_pengguna: number;
  batas_token_harian: number;
  biaya_per_1k_masuk: string | number;
  biaya_per_1k_keluar: string | number;
  biaya_per_menit_audio: string | number;
  anggaran_bulanan: string | number;
  updated_at: string;
};
export type FiturAiRow = { kode: KodeFiturAi; label: string; aktif: number; diaktifkan_nama: string | null; diaktifkan_at: string | null; catatan: string | null };
export type DataPengaturanAi = {
  pengaturan: PengaturanAi;
  fitur: FiturAiRow[];
  dpia: StatusDpia;
  dpia_opsi: { id: number; no_dpia: string; versi: number; judul: string; status: string; pemicu: string[] }[];
};
export function usePengaturanAi() {
  return useQuery({ queryKey: ["ai", "pengaturan"], queryFn: () => api.get<DataPengaturanAi>("/ai/pengaturan") });
}

export type PanggilanAi = {
  id: number;
  fitur: KodeFiturAi;
  jenis: "LLM" | "STT";
  penyedia: string | null;
  model: string | null;
  lokasi: "ON_PREMISE" | "EKSTERNAL" | null;
  pengguna_nama: string | null;
  kunjungan_id: number | null;
  status: "OK" | "GAGAL" | "DITOLAK";
  kode_galat: string | null;
  pesan_galat: string | null;
  token_masuk: number;
  token_keluar: number;
  detik_audio: number;
  biaya: string | number;
  durasi_ms: number | null;
  ada_prompt: boolean;
  created_at: string;
};

export type EvaluasiKoding = {
  periode: { dari: string; sampai: string };
  jumlah_kunjungan: number;
  per_jenis: { jenis: "ICD10" | "ICD9CM"; total: number; tidak_valid: number; diterima: number; ditolak: number; menunggu: number; persen_diterima: number | null; persen_tidak_valid: number | null }[];
  kalibrasi: { band: "TINGGI" | "SEDANG" | "RENDAH" | "TANPA"; diterima: number; ditolak: number; persen_diterima: number | null }[];
  kesesuaian_final: { klaim_dikoding: number; cakupan_persen: number | null; diterima_dipakai_persen: number | null };
  ditolak_teratas: { jenis: string; kode: string; nama: string | null; n: number }[];
};
