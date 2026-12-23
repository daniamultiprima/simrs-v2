"use client";

/**
 * NOTIFIKASI STAF (lonceng topbar) — /api/v1/notif-staf (hanya milik pengguna yang login).
 * Realtime: room `unit:pengguna-<id>` event `notif:baru` → cache dimuat ulang (lihat notif-bell.tsx).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type TingkatNotif = "INFO" | "PENTING" | "KRITIS";

export type NotifStaf = {
  id: number;
  jenis: string;
  tingkat: TingkatNotif;
  judul: string;
  pesan: string | null;
  tautan: string | null;
  dibaca_at: string | null;
  created_at: string;
};

export type DaftarNotif = { items: NotifStaf[]; belum_dibaca: number };

export const notifStafKeys = {
  semua: ["notif-staf"] as const,
  daftar: (belum: boolean) => ["notif-staf", "daftar", belum] as const,
};

export function useNotifStaf(opts: { belum?: boolean; enabled?: boolean } = {}) {
  const belum = Boolean(opts.belum);
  return useQuery({
    queryKey: notifStafKeys.daftar(belum),
    queryFn: ({ signal }) => api.get<DaftarNotif>("/notif-staf", { limit: 20, belum: belum ? 1 : undefined }, signal),
    enabled: opts.enabled ?? true,
    staleTime: 30_000,
    // Cadangan bila koneksi realtime terputus (proxy RS memblokir websocket/polling lama).
    refetchInterval: 120_000,
  });
}

/** Tandai satu / semua dibaca — cache daftar diperbarui langsung (tanpa menunggu muat ulang). */
export function useBacaNotif() {
  const qc = useQueryClient();
  const tandai = (id: number | "semua") =>
    qc.setQueriesData<DaftarNotif>({ queryKey: notifStafKeys.semua }, (lama) => {
      if (!lama) return lama;
      const kini = new Date().toISOString();
      const items = lama.items.map((n) => (id === "semua" || n.id === id ? { ...n, dibaca_at: n.dibaca_at ?? kini } : n));
      return { items, belum_dibaca: id === "semua" ? 0 : Math.max(0, lama.belum_dibaca - (lama.items.some((n) => n.id === id && !n.dibaca_at) ? 1 : 0)) };
    });
  const satu = useMutation({
    mutationFn: (id: number) => api.post<{ belum_dibaca: number }>(`/notif-staf/${id}/baca`),
    onMutate: (id) => tandai(id),
    onSettled: () => qc.invalidateQueries({ queryKey: notifStafKeys.semua }),
  });
  const semua = useMutation({
    mutationFn: () => api.post<{ ditandai: number }>("/notif-staf/baca-semua"),
    onMutate: () => tandai("semua"),
    onSettled: () => qc.invalidateQueries({ queryKey: notifStafKeys.semua }),
  });
  return { satu, semua };
}
