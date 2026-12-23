"use client";

/** Komponen & hook kecil yang dipakai bersama halaman CSSD (dan Ambulans untuk opsi unit). */
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { tanggal } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import type { Paket } from "./api";

export type Opsi = { value: number; label: string };
export const useUnitOptions = () => useQuery({ queryKey: ["unit-options", "semua"], queryFn: () => api.get<Opsi[]>("/master/unit/options"), staleTime: 10 * 60_000 });

const masaTone = { KEDALUWARSA: "danger", SEGERA: "warning", AMAN: "success" } as const;
/** Tanggal kedaluwarsa berwarna: merah = lewat, kuning = ≤ 3 hari. */
export function MasaBadge({ p }: { p: Pick<Paket, "kedaluwarsa" | "status_masa"> }) {
  if (!p.kedaluwarsa) return <span className="text-subtle">—</span>;
  return <Badge tone={p.status_masa ? masaTone[p.status_masa] : "neutral"}>{tanggal(p.kedaluwarsa)}</Badge>;
}
