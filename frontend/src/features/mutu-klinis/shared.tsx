"use client";

/**
 * Bantuan bersama halaman paket C2 (luaran & audit klinis, OPPE, PPRA SIRS, dosis radiasi, pendidikan,
 * penelitian): hook mutasi generik, filter periode, label status.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** Mutasi generik — menyegarkan semua cache berawalan `kunci`. */
export function useAksi(kunci: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "put" | "delete"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: [kunci] }),
  });
}

export type Opsi = { value: string; label: string };
export const opsiDari = (m: Record<string, string | { label: string }>): Opsi[] => Object.entries(m).map(([value, v]) => ({ value, label: typeof v === "string" ? v : v.label }));

/** Tanggal YYYY-MM-DD awal bulan berjalan. */
export const awalBulan = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

/** Dua input tanggal (dari–sampai) untuk baris filter. */
export function FilterPeriode({ dari, sampai, onChange }: { dari: string; sampai: string; onChange: (v: { dari: string; sampai: string }) => void }) {
  return (
    <>
      <Field label="Dari" className="w-40">
        <Input type="date" value={dari} max={sampai || undefined} onChange={(e) => onChange({ dari: e.target.value, sampai })} />
      </Field>
      <Field label="Sampai" className="w-40">
        <Input type="date" value={sampai} min={dari || undefined} onChange={(e) => onChange({ dari, sampai: e.target.value })} />
      </Field>
    </>
  );
}

/** Persen dengan 2 desimal ("-" bila null). */
export const pct = (v: number | null | undefined) => (v == null ? "-" : `${Number(v).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`);

export const STATUS_OPPE_IND: Record<string, { label: string; tone: Tone }> = {
  BAIK: { label: "Baik", tone: "success" },
  PERHATIAN: { label: "Perhatian", tone: "warning" },
  KRITIS: { label: "Kritis", tone: "danger" },
  DATA_KURANG: { label: "Data kurang", tone: "neutral" },
  INFO: { label: "Info", tone: "info" },
};
export const REKOMENDASI_OPPE: Record<string, { label: string; tone: Tone }> = {
  LANJUT: { label: "Lanjutkan kewenangan", tone: "success" },
  PEMANTAUAN: { label: "Pemantauan", tone: "warning" },
  FPPE: { label: "FPPE (evaluasi terfokus)", tone: "danger" },
  REVIEW_KEWENANGAN: { label: "Tinjau kewenangan klinis", tone: "danger" },
};
export const STATUS_OPPE: Record<string, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  REVIU: { label: "Rapat Komite", tone: "warning" },
  FINAL: { label: "Final", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const STATUS_AUDIT: Record<string, { label: string; tone: Tone }> = {
  PERENCANAAN: { label: "Perencanaan", tone: "info" },
  PENGUMPULAN: { label: "Pengumpulan data", tone: "warning" },
  ANALISIS: { label: "Analisis", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
