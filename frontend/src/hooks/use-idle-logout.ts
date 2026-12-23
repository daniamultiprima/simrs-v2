"use client";

/**
 * Logout otomatis bila komputer ditinggal (tidak ada aktivitas) selama N menit.
 * N diatur Super Admin: Konsol Sistem → Keamanan → "Logout otomatis".
 * Penting di RS: layar RME tidak boleh terbuka saat petugas meninggalkan meja.
 *
 * MULTI-TAB: semua tab memakai sesi (cookie) yang sama, jadi logout dari satu tab
 * mengeluarkan semua tab. Waktu aktivitas terakhir karena itu dibagi lewat
 * localStorage — tab yang diam TIDAK boleh mengeluarkan petugas yang sedang aktif
 * bekerja di tab lain.
 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AllSettings } from "@/lib/types";
import { useAuth } from "./use-auth";

const EVENTS = ["mousemove", "mousedown", "keydown", "touchstart", "scroll"] as const;
const AKTIVITAS_KEY = "simrs-aktivitas-terakhir";

function bacaAktivitasBersama(): number {
  try {
    return Number(localStorage.getItem(AKTIVITAS_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function useIdleLogout(enabled: boolean) {
  const { logout } = useAuth();
  const { data } = useQuery({
    queryKey: ["pengaturan", "all"],
    queryFn: () => api.get<AllSettings>("/pengaturan"),
    staleTime: 5 * 60_000,
    enabled,
  });
  const menit = data?.keamanan?.logout_idle_menit ?? 0;

  useEffect(() => {
    if (!enabled || !menit) return;
    const batasMs = menit * 60_000;
    let timer: ReturnType<typeof setTimeout>;
    let lokal = Date.now();
    let terakhirTulis = 0;

    const jadwalkan = (tundaMs: number) => {
      clearTimeout(timer);
      timer = setTimeout(cek, Math.max(1_000, tundaMs));
    };
    // Saat batas waktu tercapai: periksa aktivitas tab lain sebelum benar-benar keluar.
    const cek = () => {
      const terakhir = Math.max(lokal, bacaAktivitasBersama());
      const sisa = terakhir + batasMs - Date.now();
      if (sisa > 0) jadwalkan(sisa);
      else void logout();
    };
    const aktif = () => {
      lokal = Date.now();
      // Tulis ke localStorage paling sering tiap 5 detik (mousemove sangat sering).
      if (lokal - terakhirTulis > 5_000) {
        terakhirTulis = lokal;
        try {
          localStorage.setItem(AKTIVITAS_KEY, String(lokal));
        } catch {
          /* localStorage diblokir — tetap berjalan per tab */
        }
      }
      jadwalkan(batasMs);
    };

    EVENTS.forEach((e) => window.addEventListener(e, aktif, { passive: true }));
    aktif();
    return () => {
      clearTimeout(timer);
      EVENTS.forEach((e) => window.removeEventListener(e, aktif));
    };
  }, [enabled, menit, logout]);
}
