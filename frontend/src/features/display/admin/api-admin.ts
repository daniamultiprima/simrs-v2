/**
 * Hook admin Layar Informasi (Pengaturan → Layar Informasi (TV)).
 * Izin: layar_informasi.kelola atau pengaturan.ubah (diperiksa ulang di server).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import type { ID } from "@/lib/types";
import type { JenisLayar, JenisSlide, OpsiLayar, PengaturanLayar, WarnaSlide } from "../api";

export type Slide = {
  id: ID;
  judul: string;
  jenis: JenisSlide;
  isi: string | null;
  gambar_url: string | null;
  video_url: string | null;
  data: { layanan_ids: number[]; baris: { nama: string; harga: number | null; keterangan: string | null }[] } | null;
  warna: WarnaSlide;
  durasi_detik: number;
  layar: JenisLayar[] | null;
  urutan: number;
  aktif: number | boolean;
  mulai: string | null;
  selesai: string | null;
  updated_at: string;
};
export type SlideInput = Omit<Slide, "id" | "updated_at" | "aktif"> & { aktif: boolean };

export type ProfilLayar = { id: ID; kode: string; nama: string; jenis: JenisLayar; opsi: OpsiLayar; lokasi: string | null; aktif: number | boolean; updated_at: string };
export type ProfilInput = { kode: string; nama: string; jenis: JenisLayar; opsi: OpsiLayar; lokasi: string | null; aktif: boolean };

const K = ["display-admin"] as const;

export function useSlides() {
  return useQuery({ queryKey: [...K, "slide"], queryFn: ({ signal }) => api.get<Slide[]>("/display/admin/slide", undefined, signal) });
}
export function usePengaturanLayar() {
  return useQuery({ queryKey: [...K, "pengaturan"], queryFn: ({ signal }) => api.get<PengaturanLayar>("/display/admin/pengaturan", undefined, signal) });
}
export function useProfilList() {
  return useQuery({ queryKey: [...K, "profil"], queryFn: ({ signal }) => api.get<ProfilLayar[]>("/display/admin/profil", undefined, signal) });
}

function useMut<V, R = unknown>(fn: (v: V) => Promise<R>, sukses?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: K });
      if (sukses) toast.success(sukses);
    },
    onError: (e) => toastGagal(e),
  });
}

export const useSimpanSlide = () =>
  useMut(({ id, data }: { id?: ID; data: SlideInput }) => (id ? api.put<Slide>(`/display/admin/slide/${id}`, data) : api.post<Slide>("/display/admin/slide", data)), "Slide disimpan — layar TV diperbarui");
export const useHapusSlide = () => useMut((id: ID) => api.delete(`/display/admin/slide/${id}`), "Slide dihapus");
export const useUrutSlide = () => useMut((ids: ID[]) => api.put("/display/admin/slide-urutan", { ids }));
export const useSimpanPengaturan = () => useMut((data: PengaturanLayar) => api.put<PengaturanLayar>("/display/admin/pengaturan", data), "Pengaturan layar disimpan");
export const useSimpanProfil = () =>
  useMut(({ id, data }: { id?: ID; data: ProfilInput }) => (id ? api.put<ProfilLayar>(`/display/admin/profil/${id}`, data) : api.post<ProfilLayar>("/display/admin/profil", data)), "Profil layar disimpan");
export const useHapusProfil = () => useMut((id: ID) => api.delete(`/display/admin/profil/${id}`), "Profil layar dihapus");
export const useMuatUlangSemua = () => useMut(() => api.post("/display/admin/muat-ulang"), "Perintah muat ulang dikirim ke semua layar");

export async function unggahGambar(file: File) {
  const form = new FormData();
  form.append("file", file);
  return api.upload<{ url: string }>("/display/admin/gambar", form);
}

export const OPSI_KOSONG: OpsiLayar = { unit_ids: [], tema: "", interval_detik: null, panel: [], jenis_antrean: "POLI", suara: true, teks: "", skala: 1, rentang: "hari" };

export const JENIS_SLIDE_LABEL: Record<JenisSlide, string> = {
  PENGUMUMAN: "Pengumuman",
  EDUKASI: "Edukasi kesehatan",
  INFO_OBAT: "Info obat / farmasi",
  TARIF: "Tarif layanan",
  JAM_KUNJUNG: "Jam kunjung",
  GAMBAR: "Gambar / poster",
  VIDEO: "Video",
};
export const WARNA_LABEL: Record<WarnaSlide, string> = { BRAND: "Warna RS", INFO: "Biru (info)", SUKSES: "Hijau", PERINGATAN: "Kuning (peringatan)", BAHAYA: "Merah (penting)" };
