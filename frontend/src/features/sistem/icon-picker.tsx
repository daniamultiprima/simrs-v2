"use client";

/**
 * PEMILIH IKON — cari di antara ±1.600 ikon lucide berdasarkan nama.
 * Hanya 60 hasil pertama yang dirender agar tetap ringan; ikon dimuat lazy.
 */
import { useMemo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { iconNames } from "lucide-react/dynamic";
import { Search } from "lucide-react";
import { MenuIcon } from "@/components/layout/menu-icon";
import { cn } from "@/lib/cn";

/** Kata kunci Indonesia → nama ikon yang relevan (bantu pencarian). */
const SINONIM: Record<string, string[]> = {
  pasien: ["user", "users", "contact"],
  dokter: ["stethoscope", "user-round"],
  obat: ["pill", "tablets", "syringe"],
  uang: ["wallet", "banknote", "credit-card", "coins"],
  kamar: ["bed", "bed-double", "bed-single"],
  lab: ["flask-conical", "test-tube", "microscope"],
  laporan: ["chart-column", "file-chart-column", "clipboard-list"],
  surat: ["file-text", "mail", "scroll-text"],
  gedung: ["hospital", "building", "building-2"],
  antrean: ["list-ordered", "ticket", "users-round"],
};

export function IconPicker({ value, onChange }: { value: string | null; onChange: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return iconNames.slice(0, 60);
    const syn = Object.entries(SINONIM).filter(([k]) => k.includes(term)).flatMap(([, v]) => v);
    const match = iconNames.filter((n) => n.includes(term));
    return [...new Set([...syn, ...match])].slice(0, 60);
  }, [q]);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-surface hover:bg-surface-2" title={value ?? "Pilih ikon"} aria-label="Pilih ikon">
          <MenuIcon name={value} className="size-4" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className="z-[60] w-80 rounded-xl border border-border bg-surface p-3 shadow-pop">
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari ikon (mis. pill, bed, obat)..." className="h-9 w-full rounded-lg border border-border-strong bg-surface pl-8 pr-3 text-sm outline-none focus:border-primary-500" />
          </div>
          <div className="scrollbar-thin grid max-h-64 grid-cols-8 gap-1 overflow-y-auto">
            {results.map((name) => (
              <button
                key={name}
                type="button"
                title={name}
                onClick={() => {
                  onChange(name);
                  setOpen(false);
                }}
                className={cn("grid size-8 place-items-center rounded-md hover:bg-primary-soft", value === name && "bg-primary-600 text-white hover:bg-primary-600")}
              >
                <MenuIcon name={name} className="size-4" />
              </button>
            ))}
          </div>
          {results.length === 0 && <p className="py-4 text-center text-sm text-muted">Ikon tidak ditemukan</p>}
          <p className="mt-2 truncate text-xs text-subtle">Terpilih: {value ?? "—"}</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
