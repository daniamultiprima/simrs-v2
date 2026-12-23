"use client";

/**
 * Pilih kunjungan AKTIF (dicari dari No. RM / nama / No. registrasi).
 * Dipakai saat menjadwalkan operasi atau membuat consent dari luar RME.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import { api } from "@/lib/api";
import type { Kunjungan } from "@/lib/types";
import { useDebounce } from "@/hooks/use-debounce";
import { cn } from "@/lib/cn";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export function KunjunganPicker({ value, onChange }: { value: Kunjungan | null; onChange: (k: Kunjungan | null) => void }) {
  const [q, setQ] = useState("");
  const dq = useDebounce(q, 250);
  const { data, isFetching } = useQuery({
    queryKey: ["kunjungan-picker", dq],
    queryFn: ({ signal }) => api.get<Kunjungan[]>("/kunjungan", { aktif: "true", q: dq, limit: 8 }, signal),
    enabled: dq.length >= 2,
  });

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-primary-300 bg-primary-soft px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold">{value.pasien_nama}</p>
          <p className="text-xs text-muted">
            RM {value.no_rm} · {value.no_registrasi} · {value.unit_nama}
          </p>
        </div>
        <button type="button" onClick={() => onChange(null)} className="text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300">
          Ganti
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Input leading={<Search />} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
        // Enter di kotak cari tidak mengirim form dialog; satu hasil tunggal langsung dipilih (pemindai RM).
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (data?.length === 1) onChange(data[0]);
      }} placeholder="Ketik No. RM / nama / No. registrasi (min. 2 huruf)" />
      {dq.length >= 2 && (
        <ul className="max-h-60 overflow-y-auto rounded-xl border border-border">
          {isFetching && <li className="px-3 py-2 text-sm text-muted">Mencari…</li>}
          {!isFetching && !data?.length && <li className="px-3 py-2 text-sm text-muted">Tidak ada kunjungan aktif yang cocok</li>}
          {data?.map((k) => (
            <li key={k.id}>
              <button type="button" onClick={() => onChange(k)} className={cn("flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2")}>
                <Check className="size-4 opacity-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{k.pasien_nama}</span>
                  <span className="text-xs text-muted">
                    RM {k.no_rm} · {k.no_registrasi} · {k.unit_nama}
                  </span>
                </span>
                <Badge tone={k.jenis === "IGD" ? "danger" : k.jenis === "RI" ? "info" : "primary"}>{k.jenis}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
