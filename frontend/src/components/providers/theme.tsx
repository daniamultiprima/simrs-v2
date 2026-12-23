"use client";

/**
 * TEMA TERANG / GELAP.
 * Pilihan pengguna disimpan di localStorage ("simrs-theme"). Jika belum
 * memilih, mengikuti pengaturan RS (tema_default) atau sistem operasi.
 *
 * Script kecil THEME_INIT_SCRIPT dijalankan di <head> SEBELUM halaman tampil
 * agar tidak ada "kedipan" putih saat mode gelap.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import { THEME_KEY as KEY, type ThemeChoice } from "@/lib/theme";

export type { ThemeChoice };

type Ctx = { choice: ThemeChoice; isDark: boolean; setChoice: (c: ThemeChoice) => void };
const ThemeContext = createContext<Ctx | null>(null);

function resolveDark(choice: ThemeChoice) {
  return choice === "gelap" || (choice === "sistem" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export function ThemeProvider({ fallback, children }: { fallback: ThemeChoice; children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(fallback);
  const [isDark, setIsDark] = useState(false);

  // Baca pilihan tersimpan setelah mount (localStorage hanya ada di browser).
  useEffect(() => {
    let stored: ThemeChoice | null = null;
    try {
      stored = localStorage.getItem(KEY) as ThemeChoice | null;
    } catch {
      /* private mode */
    }
    const c = stored ?? fallback;
    setChoiceState(c);
    setIsDark(resolveDark(c));
  }, [fallback]);

  // Ikuti perubahan tema OS saat memilih "sistem".
  useEffect(() => {
    if (choice !== "sistem") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      setIsDark(mq.matches);
      document.documentElement.classList.toggle("dark", mq.matches);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [choice]);

  const setChoice = useCallback((c: ThemeChoice) => {
    setChoiceState(c);
    try {
      localStorage.setItem(KEY, c);
    } catch {
      /* abaikan */
    }
    const dark = resolveDark(c);
    setIsDark(dark);
    document.documentElement.classList.toggle("dark", dark);
  }, []);

  return <ThemeContext value={{ choice, isDark, setChoice }}>{children}</ThemeContext>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme harus dipakai di dalam <ThemeProvider>");
  return ctx;
}
