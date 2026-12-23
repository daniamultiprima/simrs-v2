"use client";

/**
 * Daftar peringatan CDSS (alergi, interaksi, duplikasi, dosis) — dipakai di
 * panel resep & dialog konfirmasi override. Diurutkan dari yang paling berat.
 */
import { AlertOctagon, AlertTriangle, Info, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import type { Peringatan } from "./api";
import { PenandaAlatBantu } from "@/components/samd/penanda-alat-bantu";

const URUT = { KONTRAINDIKASI: 0, MAYOR: 1, PERINGATAN: 2, INFO: 3 } as const;
const GAYA = {
  KONTRAINDIKASI: { cls: "border-danger/40 bg-danger-soft text-danger", icon: AlertOctagon, label: "Kontraindikasi" },
  MAYOR: { cls: "border-danger/25 bg-danger-soft/60 text-danger", icon: ShieldAlert, label: "Mayor" },
  PERINGATAN: { cls: "border-warning/30 bg-warning-soft text-warning", icon: AlertTriangle, label: "Peringatan" },
  INFO: { cls: "border-info/25 bg-info-soft text-info", icon: Info, label: "Info" },
};
const JENIS = { ALERGI: "Alergi", INTERAKSI: "Interaksi", DUPLIKASI: "Duplikasi terapi", DOSIS: "Dosis" };

export function CdssAlerts({ items, className, compact }: { items: Peringatan[]; className?: string; compact?: boolean }) {
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => (URUT[a.level] ?? 9) - (URUT[b.level] ?? 9));
  return (
    <ul className={cn("space-y-2", className)} aria-label="Peringatan keamanan obat">
      {sorted.map((p, i) => {
        const g = GAYA[p.level] ?? GAYA.INFO;
        const Icon = g.icon;
        return (
          <li key={i} className={cn("flex gap-2.5 rounded-lg border px-3 py-2 text-sm", g.cls)} role={p.level === "KONTRAINDIKASI" ? "alert" : undefined}>
            <Icon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 text-fg">
              <p>
                <b className="mr-1">{g.label} · {JENIS[p.jenis] ?? p.jenis}:</b>
                {p.pesan}
              </p>
              {!compact && p.rekomendasi && <p className="mt-0.5 text-xs text-muted">Saran: {p.rekomendasi}</p>}
            </div>
          </li>
        );
      })}
      {/* KMK 951/2026 (SaMD) — docs/SAMD.md */}
      <li className="list-none">
        <PenandaAlatBantu fitur="CDSS" />
      </li>
    </ul>
  );
}
