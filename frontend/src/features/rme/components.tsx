"use client";

/**
 * Komponen kecil yang dipakai berulang di modul RME.
 */
import { useEffect, useState } from "react";
import { Badge, type Tone } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import type { News2Risiko } from "./types";
import { TEKS_SAMD } from "@/components/samd/penanda-alat-bantu";

const NEWS2: Record<News2Risiko, { label: string; tone: Tone }> = {
  RENDAH: { label: "Risiko rendah", tone: "success" },
  RENDAH_SEDANG: { label: "Rendah-sedang", tone: "warning" },
  SEDANG: { label: "Risiko sedang", tone: "warning" },
  TINGGI: { label: "Risiko tinggi", tone: "danger" },
};

/** Badge skor NEWS2 + kategori risiko. */
export function News2Badge({ skor, risiko, compact }: { skor: number | null | undefined; risiko: News2Risiko | null | undefined; compact?: boolean }) {
  if (skor === null || skor === undefined || !risiko) return <Badge>NEWS2 -</Badge>;
  const r = NEWS2[risiko];
  return (
    <span title={`Skor peringatan dini (EWS/NEWS2) — ${TEKS_SAMD} (KMK 951/2026)`}>
      <Badge tone={r.tone} dot>
        NEWS2 {skor}
        {!compact && ` · ${r.label}`}
      </Badge>
    </span>
  );
}

/** Garis warna triase di sisi kiri kartu pasien IGD. */
export const TRIASE_STRIPE: Record<number, string> = {
  1: "bg-red-600",
  2: "bg-orange-500",
  3: "bg-yellow-400",
  4: "bg-green-600",
  5: "bg-slate-400",
};

/** Waktu sekarang yang diperbarui tiap `ms` (untuk menghitung lama tunggu). */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** "12 mnt", "1 j 05 mnt" */
export function durasi(fromIso: string | null | undefined, now: number) {
  if (!fromIso) return "-";
  const m = fromIso.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return "-";
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  if (mins < 60) return `${mins} mnt`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h} j ${String(mins % 60).padStart(2, "0")} mnt`;
  return `${Math.floor(h / 24)} hari`;
}

/** Ingat pilihan (mis. unit kerja) per pengguna di localStorage. */
export function useRemembered(key: string) {
  const read = () => {
    try {
      return localStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  };
  const write = (v: string) => {
    try {
      if (v) localStorage.setItem(key, v);
      else localStorage.removeItem(key);
    } catch {
      /* abaikan */
    }
  };
  return { read, write };
}

/** Label kecil di atas nilai (dipakai di header pasien). */
export function Meta({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-subtle">{label}</p>
      <p className="truncate text-sm font-semibold text-fg">{children}</p>
    </div>
  );
}

export const PROFESI_TONE: Record<string, Tone> = {
  DOKTER: "primary",
  PERAWAT: "info",
  BIDAN: "accent",
  APOTEKER: "success",
  NUTRISIONIS: "warning",
};
