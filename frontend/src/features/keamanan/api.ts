/**
 * Hook data modul KEAMANAN (2FA, sesi, akses darurat, log akses RM, integritas audit).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiMeta } from "@/lib/api";

export type Status2fa = { aktif: boolean; diaktifkan_at: string | null; sisa_kode_pemulihan: number; mfa_aktif: boolean; wajib_2fa: boolean };
export type Sesi = { keluarga: number; user_agent: string | null; ip: string | null; is_2fa: number; last_used_at: string; expired_at: string; login_at: string; saat_ini?: boolean };
export type Btg = {
  id: number; pengguna_nama: string; username: string; no_rm: string; pasien_nama: string; alasan: string; ip: string | null;
  berlaku_sampai: string; created_at: string; ditinjau_at: string | null; peninjau_nama: string | null; catatan_tinjau: string | null; jumlah_akses: number;
};
export type AksesRm = {
  id: number; pengguna_nama: string; username: string; peran_nama: string; no_rm: string; pasien_nama: string; no_registrasi: string | null;
  aksi: string; sumber: string | null; is_btg: number; ip: string | null; created_at: string;
};
export type LoginLog = { id: number; aksi: "LOGIN" | "LOGIN_GAGAL"; data: Record<string, unknown> | null; ip: string | null; created_at: string; pengguna_nama: string | null; username: string | null };
export type Integritas = { ok: boolean; diperiksa: number; head_seq: number; belum_tersambung: number; rusak?: { seq: number; id: number | null; alasan: string } };
export type Ringkasan = { login_gagal_24jam: number; btg_belum_ditinjau: number; perangkat_aktif: number; admin_tanpa_2fa: number; audit_belum_tersambung: number; anomali_belum_ditinjau?: number };
export type JenisAnomali = "VOLUME_AKSES_RM" | "CETAK_MASSAL" | "BTG_BERULANG";
export type Anomali = {
  id: number; jenis: JenisAnomali; tingkat: "PERINGATAN" | "KRITIS"; pengguna_id: number; pengguna_nama: string; username: string; peran_nama: string;
  nilai: number; ambang: number; jendela_menit: number; mulai: string; selesai: string; ip_terakhir: string | null;
  status: "BARU" | "DITINJAU"; hasil_tinjau: "WAJAR" | "TINDAK_LANJUT" | null; catatan_tinjau: string | null; peninjau_nama: string | null; ditinjau_at: string | null; created_at: string;
};
export type StatusDeteksi = {
  aktif: boolean; ambang: { pasien_per_jam: number; cetak_per_jam: number; btg_per_hari: number };
  belum_ditinjau: number; belum_ditinjau_lebih_7_hari: number; temuan_30_hari: number;
};
export type AksesAnomali = { id: number; created_at: string; aksi: string; sumber: string | null; ip: string | null; no_rm: string; pasien_nama: string };
export type BackupStatus = { terakhir: string | null; file?: string; ukuran?: number; durasi_ms?: number; dikonfigurasi: boolean; pesan?: string; riwayat?: { waktu: string; file: string; ukuran: number; ok: boolean }[] };

export const keamananKeys = { all: ["keamanan"] as const };

// ---- 2FA & sesi saya ---------------------------------------------------------
export function useStatus2fa() {
  return useQuery({ queryKey: ["keamanan", "2fa"], queryFn: () => api.get<Status2fa>("/auth/2fa") });
}
export function useSesiSaya() {
  return useQuery({ queryKey: ["keamanan", "sesi-saya"], queryFn: () => api.get<Sesi[]>("/auth/sesi") });
}
export function useKeamananAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path, body }: { method: "post" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api.post<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keamananKeys.all }),
  });
}

// ---- Admin keamanan ----------------------------------------------------------
export function useRingkasanKeamanan() {
  return useQuery({ queryKey: ["keamanan", "ringkasan"], queryFn: () => api.get<Ringkasan>("/keamanan/ringkasan"), refetchInterval: 60_000 });
}
export function useBtgList(params: { status?: string; page?: number }) {
  return useQuery({ queryKey: ["keamanan", "btg", params], queryFn: () => api.list<Btg>("/keamanan/btg", params), placeholderData: keepPreviousData });
}
export function useAksesRm(params: Record<string, string | number | undefined>, enabled = true) {
  return useQuery({ queryKey: ["keamanan", "akses-rm", params], queryFn: () => api.list<AksesRm>("/keamanan/akses-rm", params), placeholderData: keepPreviousData, enabled });
}
export function useLoginLog(params: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: ["keamanan", "login", params], queryFn: () => api.list<LoginLog>("/keamanan/login-log", params), placeholderData: keepPreviousData });
}
export function useSesiPengguna(id: number | null) {
  return useQuery({ queryKey: ["keamanan", "sesi-pengguna", id], queryFn: () => api.get<Sesi[]>(`/keamanan/pengguna/${id}/sesi`), enabled: Boolean(id) });
}
export function useIntegritas(enabled: boolean) {
  return useQuery({ queryKey: ["keamanan", "integritas"], queryFn: () => api.get<Integritas>("/keamanan/integritas"), enabled, staleTime: 0 });
}
export function useAnomali(params: { status?: string; jenis?: string; page?: number }) {
  return useQuery({
    queryKey: ["keamanan", "anomali", params],
    queryFn: () => api.list<Anomali>("/keamanan/anomali", params) as Promise<{ data: Anomali[]; meta: ApiMeta & { deteksi?: StatusDeteksi } }>,
    placeholderData: keepPreviousData,
  });
}
export function useAksesAnomali(id: number | null) {
  return useQuery({ queryKey: ["keamanan", "anomali-akses", id], queryFn: () => api.get<AksesAnomali[]>(`/keamanan/anomali/${id}/akses`), enabled: Boolean(id) });
}
export function useBackupStatus() {
  return useQuery({ queryKey: ["keamanan", "backup"], queryFn: () => api.get<BackupStatus>("/keamanan/backup") });
}

/** Ringkas user-agent menjadi "Chrome · Windows". */
export function ringkasPerangkat(ua: string | null) {
  if (!ua) return "Perangkat tidak dikenal";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl|node/i.test(ua) ? "Skrip/API" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, os].filter(Boolean).join(" · ");
}
