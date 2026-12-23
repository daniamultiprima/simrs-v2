"use client";

/**
 * Data pengguna yang sedang login + pengecekan izin.
 *
 *   const { user, can } = useAuth();
 *   {can("pasien.tambah") && <Button>Tambah</Button>}
 *
 * Catatan: menyembunyikan tombol hanya untuk kenyamanan. Keamanan sebenarnya
 * tetap di backend (setiap endpoint memeriksa izin).
 */
import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api, clearSessionMarker } from "@/lib/api";
import { resetSocket } from "@/hooks/use-socket";
import { siarkanSesi } from "@/lib/sesi-tab";
import type { CurrentUser } from "@/lib/types";

export const ME_KEY = ["auth", "me"] as const;

export function useAuth() {
  const qc = useQueryClient();
  const router = useRouter();
  const { data: user, isLoading, error, refetch } = useQuery({
    queryKey: ME_KEY,
    queryFn: () => api.get<CurrentUser>("/auth/me"),
    staleTime: 5 * 60_000,
    retry: false,
  });

  /** Punya izin? Mendukung beberapa kode (cukup salah satu). */
  const can = useCallback(
    (...codes: string[]) => {
      if (!user) return false;
      if (user.izin.includes("*")) return true;
      return codes.some((c) => user.izin.includes(c));
    },
    [user],
  );

  const logout = useCallback(async () => {
    try {
      // N2-30: cabut langganan notifikasi push perangkat ini selagi sesi masih berlaku (maks 3 detik, tidak pernah gagal).
      await import("@/features/aplikasi-petugas/push-klien").then((m) => m.cabutPushPerangkat()).catch(() => undefined);
      await api.post("/auth/logout");
    } finally {
      clearSessionMarker(); // pastikan penanda sesi hilang walau request logout gagal (jaringan)
      siarkanSesi("keluar"); // tab lain ikut keluar (tidak menampilkan data pengguna ini lagi)
      resetSocket(); // koneksi realtime lama membawa identitas pengguna ini
      qc.clear();
      router.replace("/login");
    }
  }, [qc, router]);

  return { user, isLoading, error, refetch, can, logout };
}
