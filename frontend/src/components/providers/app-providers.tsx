"use client";

/**
 * Semua provider global dikumpulkan di sini supaya layout tetap bersih.
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import * as Tooltip from "@radix-ui/react-tooltip";
import { ApiError } from "@/lib/api";
import type { PublicSettings } from "@/lib/types";
import { BrandingProvider } from "./branding";
import { ThemeProvider, type ThemeChoice } from "./theme";
import { config as zodConfig } from "zod/v4/core";
import zodLocaleId from "zod/v4/locales/id.js";

// Pesan validasi Zod bawaan berbahasa Inggris → lokal Indonesia (sama dengan backend).
// PERFORMA: impor HANYA locale "id" — `z.locales.id()` menarik SELURUH locale Zod (±60 KB gzip)
// ke bundle root yang dimuat setiap halaman. Konfigurasi global Zod bersifat bersama
// (globalThis), jadi skema `z` di form tetap memakai pesan Indonesia.
zodConfig(zodLocaleId());

/**
 * Data referensi yang jarang berubah (agama/pekerjaan/…, wilayah Kemendagri, opsi unit/
 * layanan/penjamin). staleTime tiap hook sudah panjang (10–60 menit), tetapi gcTime
 * bawaan React Query hanya 5 menit → cache terbuang lebih dulu dan dropdown memuat ulang
 * setiap kembali ke form. gcTime disamakan agar data yang masih "segar" benar-benar dipakai ulang.
 */
const CACHE_REFERENSI: { key: string[]; gcTime: number }[] = [
  { key: ["referensi"], gcTime: 60 * 60_000 },
  { key: ["wilayah"], gcTime: 60 * 60_000 },
  { key: ["wilayah-chain"], gcTime: 60 * 60_000 },
  { key: ["unit", "options"], gcTime: 30 * 60_000 },
  { key: ["unit-options"], gcTime: 30 * 60_000 },
  { key: ["layanan-options"], gcTime: 30 * 60_000 },
  { key: ["penjamin-opts"], gcTime: 30 * 60_000 },
];

function makeQueryClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        // Data dianggap segar 30 detik → navigasi bolak-balik terasa instan.
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Jangan ulangi request yang memang ditolak (401/403/404/422).
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
      mutations: { retry: false },
    },
  });
  for (const { key, gcTime } of CACHE_REFERENSI) client.setQueryDefaults(key, { gcTime });
  return client;
}

export function AppProviders({ settings, children }: { settings: PublicSettings; children: ReactNode }) {
  // useState memastikan QueryClient dibuat sekali per tab browser.
  const [client] = useState(makeQueryClient);

  return (
    <QueryClientProvider client={client}>
      <BrandingProvider initial={settings}>
        <ThemeProvider fallback={(settings.branding.tema_default ?? "sistem") as ThemeChoice}>
          <Tooltip.Provider delayDuration={300}>
            {children}
            <Toaster position="top-right" richColors closeButton toastOptions={{ duration: 4000 }} />
          </Tooltip.Provider>
        </ThemeProvider>
      </BrandingProvider>
    </QueryClientProvider>
  );
}
