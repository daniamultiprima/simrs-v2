"use client";

/**
 * Pencari pasien ringkas (No. RM / NIK / nama) untuk dialog admisi.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search, UserRound, X } from "lucide-react";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/use-debounce";
import { jenisKelamin } from "@/lib/format";
import type { Pasien } from "@/lib/types";
import { inputBase } from "@/components/ui/input";
import { cn } from "@/lib/cn";

export function PasienPicker({ value, onChange, invalid }: { value: Pasien | null; onChange: (p: Pasien | null) => void; invalid?: boolean }) {
  const [q, setQ] = useState("");
  const dq = useDebounce(q.trim(), 300);
  const { data, isFetching } = useQuery({
    queryKey: ["pasien-picker", dq],
    queryFn: ({ signal }) => api.get<Pasien[]>("/pasien", { q: dq, limit: 8 }, signal),
    enabled: dq.length >= 2 && !value,
  });

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-primary-300 bg-primary-soft px-3 py-2.5">
        <UserRound className="size-5 text-primary-700 dark:text-primary-300" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{value.nama}</p>
          <p className="text-xs text-muted">
            RM {value.no_rm} · {jenisKelamin(value.jenis_kelamin)} · {value.umur?.teks}
          </p>
        </div>
        <button type="button" onClick={() => onChange(null)} className="rounded p-1 text-subtle hover:bg-surface hover:text-fg" aria-label="Ganti pasien">
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-3 size-4 text-subtle" />
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          // Enter di kotak cari tidak mengirim form dialog; satu hasil tunggal (bukan pasien meninggal) langsung dipilih.
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (dq.length >= 2 && data?.length === 1 && !data[0].is_meninggal) onChange(data[0]);
        }}
        placeholder="Ketik No. RM, NIK, atau nama pasien (min. 2 huruf)"
        className={cn(inputBase, "h-10 pl-9", invalid && "border-danger")}
      />
      {isFetching && <Loader2 className="absolute right-3 top-3 size-4 animate-spin text-subtle" />}
      {dq.length >= 2 && data && (
        <ul className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-card">
          {data.length === 0 && <li className="px-3 py-4 text-center text-sm text-muted">Pasien tidak ditemukan</li>}
          {data.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onChange(p)}
                disabled={Boolean(p.is_meninggal)}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2 disabled:opacity-50"
              >
                <span className="tabular w-20 shrink-0 font-bold text-primary-700 dark:text-primary-300">{p.no_rm}</span>
                <span className="min-w-0 flex-1 truncate font-semibold">{p.nama}</span>
                <span className="text-xs text-muted">{p.umur?.teks}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
