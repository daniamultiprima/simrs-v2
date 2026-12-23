"use client";

/**
 * Data pengguna & peran (React Query).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Pengguna = {
  id: number;
  username: string;
  nama: string;
  email: string | null;
  no_hp: string | null;
  peran_id: number;
  peran_nama: string;
  nakes_id: number | null;
  nakes_nama: string | null;
  unit_ids: number[] | null;
  atasan_id: number | null;
  atasan_nama: string | null;
  izin_tambah: string[] | null;
  izin_kurang: string[] | null;
  menu_sembunyi: string[] | null;
  peran_level: number;
  aktif: number;
  login_terakhir: string | null;
  created_at: string;
  /** Dihitung server: apakah aktor boleh mengelola pengguna ini (hierarki). */
  bisa_dikelola: boolean;
};

export type Peran = {
  id: number;
  kode: string;
  nama: string;
  deskripsi: string | null;
  level: number;
  izin: string[];
  /** null = menu otomatis dari izin; array = hanya menu ini yang tampil. */
  menu: string[] | null;
  is_sistem: number;
  jumlah_pengguna: number;
  bisa_dikelola: boolean;
  /** Seluruh izin peran ini juga dimiliki aktor → boleh ditetapkan ke pengguna (Super Admin selalu true). */
  bisa_ditetapkan?: boolean;
};

export type IzinModul = { modul: string; label: string; grup: string; aksi: { kode: string; aksi: string }[] };

export type MenuKatalogGroup = { kode: string; label: string; items: { kode: string; label: string; izin: string[] | null }[] };

/** Tangga (hierarki) peran. */
export const LEVELS = [
  { level: 100, label: "Super Admin", hint: "Pemilik sistem: konsol, kredensial, menu" },
  { level: 80, label: "Admin RS", hint: "Master data, pengguna, pengaturan RS" },
  { level: 60, label: "Kepala Unit / Manajemen", hint: "Pemantauan, verifikasi & persetujuan" },
  { level: 40, label: "Staf", hint: "Petugas pelayanan & administrasi" },
  { level: 20, label: "Terbatas", hint: "Akses minimal (magang, auditor)" },
] as const;

export function levelLabel(level: number) {
  return LEVELS.find((l) => level >= l.level)?.label ?? "Terbatas";
}

export function levelTone(level: number): "danger" | "warning" | "info" | "primary" | "neutral" {
  return level >= 100 ? "danger" : level >= 80 ? "warning" : level >= 60 ? "info" : level >= 40 ? "primary" : "neutral";
}

export function usePenggunaList(params: { q?: string; page?: number; peran_id?: string }) {
  return useQuery({
    queryKey: ["pengguna", "list", params],
    queryFn: ({ signal }) => api.list<Pengguna>("/pengguna", { ...params, limit: 20 }, signal),
    placeholderData: keepPreviousData,
  });
}

export function usePeranList() {
  return useQuery({ queryKey: ["peran", "list"], queryFn: () => api.get<Peran[]>("/peran") });
}

export function useIzinKatalog() {
  return useQuery({ queryKey: ["peran", "izin"], queryFn: () => api.get<IzinModul[]>("/peran/izin"), staleTime: Infinity });
}

/** Mutasi umum yang otomatis menyegarkan daftar pengguna & peran. */
export function useAksesMutation<TVars>(fn: (vars: TVars) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pengguna"] });
      qc.invalidateQueries({ queryKey: ["peran"] });
    },
  });
}

export function useMenuKatalog() {
  return useQuery({ queryKey: ["peran", "menu-katalog"], queryFn: () => api.get<MenuKatalogGroup[]>("/peran/menu-katalog"), staleTime: 60_000 });
}

/**
 * Hitung menu yang akan terlihat (pratinjau) — logika sama dengan server
 * (modules/sistem/menu.service.js): izin efektif ∧ menu peran − menu disembunyikan.
 */
export function previewMenu(katalog: MenuKatalogGroup[] | undefined, izin: string[], peranMenu: string[] | null, sembunyi: string[]) {
  if (!katalog) return [];
  const all = izin.includes("*");
  const hidden = new Set(sembunyi);
  const role = peranMenu ? new Set(peranMenu) : null;
  return katalog
    .map((g) => ({
      ...g,
      items: g.items.filter((m) => {
        if (hidden.has(m.kode)) return false;
        if (role && !role.has(m.kode) && !all) return false;
        const req = m.izin ?? [];
        return all || req.length === 0 || req.some((c) => izin.includes(c));
      }),
    }))
    .filter((g) => g.items.length && !hidden.has(g.kode));
}

/** Izin efektif = izin peran + tambahan − dicabut (sama dengan server). */
export function effectiveIzin(peranIzin: string[], tambah: string[], kurang: string[], allCodes: string[]) {
  const minus = new Set(kurang);
  if (peranIzin.includes("*")) return minus.size ? allCodes.filter((c) => !minus.has(c)) : ["*"];
  return [...new Set([...peranIzin, ...tambah])].filter((c) => !minus.has(c));
}
