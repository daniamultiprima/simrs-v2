"use client";

/**
 * Dropdown referensi (agama, pendidikan, pekerjaan, hubungan, cara masuk, ...).
 * Data diambil dari /lookup/referensi/:kategori dan di-cache 10 menit.
 *
 *   <RefSelect kategori="AGAMA" {...register("agama")} />
 */
import { forwardRef, type SelectHTMLAttributes } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Option } from "@/lib/types";
import { Select } from "@/components/ui/input";

export function useReferensi(kategori: string) {
  return useQuery({
    queryKey: ["referensi", kategori],
    queryFn: () => api.get<Option<string>[]>(`/lookup/referensi/${kategori}`),
    staleTime: 10 * 60_000,
  });
}

export const RefSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { kategori: string; invalid?: boolean; placeholder?: string }>(
  function RefSelect({ kategori, placeholder = "— Pilih —", ...props }, ref) {
    const { data, isLoading } = useReferensi(kategori);
    return <Select ref={ref} {...props} placeholder={isLoading ? "Memuat..." : placeholder} options={data ?? []} />;
  },
);
