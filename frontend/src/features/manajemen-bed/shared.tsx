"use client";

/** Komponen kecil yang dipakai bersama tab-tab Manajemen Bed. */
import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { umur } from "@/lib/format";
import { Select } from "@/components/ui/input";
import type { UnitOkupansi } from "./api";

/** Pilihan ruang rawat — dari papan okupansi (sudah mengikuti pembatasan unit pengguna). */
export function UnitSelect({ units, value, onChange, placeholder = "Semua ruang", className, ...rest }: { units: UnitOkupansi[] | undefined; value: string; onChange: (v: string) => void; placeholder?: string; className?: string; "aria-label"?: string }) {
  return (
    <Select
      aria-label={rest["aria-label"] ?? "Ruang"}
      className={className}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      options={(units ?? []).map((u) => ({ value: String(u.unit_id), label: u.unit_nama }))}
    />
  );
}

/** Sel identitas pasien (nama, No. RM, JK, umur) — pasien rahasia tampil tersamar dari server. */
export function PasienCell({ nama, noRm, jk, lahir, rahasia, extra }: { nama: string; noRm: string | null; jk: string | null; lahir: string | null; rahasia?: boolean; extra?: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 truncate font-bold">
        {rahasia && <ShieldAlert className="size-3.5 shrink-0 text-warning" aria-label="Pasien rahasia" />}
        {nama}
      </p>
      <p className="truncate text-xs text-muted">
        {[noRm ? `RM ${noRm}` : null, jk, lahir ? umur(lahir) : null].filter(Boolean).join(" · ")}
        {extra}
      </p>
    </div>
  );
}

/** Baris filter responsif di atas tabel. */
export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:flex-wrap sm:items-center">{children}</div>;
}
