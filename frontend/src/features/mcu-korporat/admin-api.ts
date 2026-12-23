/**
 * API PETUGAS — PORTAL MCU KORPORAT (/api/v1/mcu-korporat/admin). Login petugas, izin mcu_korporat.*.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Hak, Pengajuan } from "./korporat-api";

export type AkunKorporat = {
  id: number;
  penjamin_id: number;
  penjamin_kode: string;
  penjamin_nama: string;
  penjamin_jenis: string;
  nama_tampilan: string | null;
  kontak_nama: string | null;
  kontak_email: string | null;
  catatan: string | null;
  aktif: number | boolean;
  jumlah_pengguna: number;
  jumlah_pengguna_aktif: number;
  pengajuan_menunggu: number;
  created_at: string;
};

export type PenggunaHr = {
  id: number;
  akun_id: number;
  nama: string;
  email: string;
  no_hp: string | null;
  jabatan: string | null;
  hak: Hak[] | string;
  kanal_otp: "EMAIL" | "WA";
  harus_ganti_password: number | boolean;
  password_diubah_at: string | null;
  gagal_login: number;
  terkunci: number | boolean;
  login_terakhir_at: string | null;
  aktif: number | boolean;
  password_sementara?: string;
};

export type KandidatAkun = { id: number; kode: string; nama: string; jenis: string; jumlah_kontrak_mcu: number };
export type LogHr = { id: number; aksi: string; data: Record<string, unknown> | null; ip: string | null; created_at: string };
export type PersetujuanRiwayat = { rinci: boolean; riwayat: { id: number; rinci: number | boolean; cara: "TERTULIS" | "PORTAL_PASIEN"; keterangan: string | null; created_at: string; dicatat_oleh: string | null }[] };
export type PengajuanAdmin = Pengajuan & { akun_id: number; penjamin_id?: number; pengaju_email: string };

export const HAK_LABEL: Record<Hak, string> = { PESERTA: "Peserta & hasil", PENGAJUAN: "Pengajuan peserta", REKAP: "Rekap departemen", TAGIHAN: "Tagihan" };
export const hakArray = (h: PenggunaHr["hak"]): Hak[] => (Array.isArray(h) ? h : (() => { try { return JSON.parse(h) as Hak[]; } catch { return []; } })());

const BASE = "/mcu-korporat/admin";
export const korpKeys = { all: ["mcu-korporat"] as const };

export function useAkunList(p: Record<string, string | number>) {
  return useQuery({ queryKey: ["mcu-korporat", "akun", p], queryFn: ({ signal }) => api.list<AkunKorporat>(`${BASE}/akun`, p, signal), placeholderData: keepPreviousData });
}
export function useKandidat(enabled: boolean) {
  return useQuery({ queryKey: ["mcu-korporat", "kandidat"], queryFn: () => api.get<KandidatAkun[]>(`${BASE}/akun/kandidat`), enabled });
}
export function usePenggunaHr(akunId: number | null) {
  return useQuery({ queryKey: ["mcu-korporat", "pengguna", akunId], queryFn: () => api.get<PenggunaHr[]>(`${BASE}/akun/${akunId}/pengguna`), enabled: Boolean(akunId) });
}
export function useLogHr(akunId: number | null, page: number) {
  return useQuery({ queryKey: ["mcu-korporat", "log", akunId, page], queryFn: ({ signal }) => api.list<LogHr>(`${BASE}/akun/${akunId}/log`, { page, limit: 20 }, signal), enabled: Boolean(akunId), placeholderData: keepPreviousData });
}
export function usePengajuanList(p: Record<string, string | number>) {
  return useQuery({ queryKey: ["mcu-korporat", "pengajuan", p], queryFn: ({ signal }) => api.list<PengajuanAdmin>(`${BASE}/pengajuan`, p, signal), placeholderData: keepPreviousData });
}
export function usePengajuan(id: number | null) {
  return useQuery({ queryKey: ["mcu-korporat", "pengajuan-detail", id], queryFn: () => api.get<PengajuanAdmin>(`${BASE}/pengajuan/${id}`), enabled: Boolean(id) });
}
export function usePersetujuanMcu(pesertaId: number | null, enabled = true) {
  return useQuery({ queryKey: ["mcu-korporat", "persetujuan", pesertaId], queryFn: () => api.get<PersetujuanRiwayat>(`${BASE}/peserta/${pesertaId}/persetujuan`), enabled: Boolean(pesertaId) && enabled });
}

export function useKorpAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch"; path: string; body?: unknown }) => api[method]<unknown>(`${BASE}${path}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: korpKeys.all });
      qc.invalidateQueries({ queryKey: ["mcu"] });
    },
  });
}
