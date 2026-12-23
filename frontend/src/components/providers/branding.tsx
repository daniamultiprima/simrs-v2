"use client";

/**
 * BRANDING PROVIDER — menerapkan identitas visual RS secara langsung.
 *
 * Render awal sudah membawa warna dari server (lihat app/layout.tsx), lalu
 * provider ini:
 *  1. Menyediakan data RS & branding ke seluruh komponen (useBranding()).
 *  2. Saat admin mengubah branding, cukup panggil `applyBranding(baru)` →
 *     warna, radius, font berubah seketika tanpa reload.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { PublicSettings } from "@/lib/types";
import { brandingVars } from "@/lib/branding";

type Ctx = PublicSettings & { applyBranding: (s: Partial<PublicSettings>) => void };
const BrandingContext = createContext<Ctx | null>(null);

export function BrandingProvider({ initial, children }: { initial: PublicSettings; children: ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings>(initial);

  const applyBranding = useCallback((next: Partial<PublicSettings>) => {
    setSettings((prev) => {
      const merged = { ...prev, ...next };
      // Terapkan langsung ke <html> agar seluruh halaman ikut berubah.
      for (const [k, v] of Object.entries(brandingVars(merged.branding))) {
        document.documentElement.style.setProperty(k, v);
      }
      return merged;
    });
  }, []);

  const value = useMemo(() => ({ ...settings, applyBranding }), [settings, applyBranding]);
  return <BrandingContext value={value}>{children}</BrandingContext>;
}

export function useBranding() {
  const ctx = useContext(BrandingContext);
  if (!ctx) throw new Error("useBranding harus dipakai di dalam <BrandingProvider>");
  return ctx;
}
