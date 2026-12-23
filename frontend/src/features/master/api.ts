"use client";

/**
 * Hook data master generik — dipakai oleh semua halaman /master/<kunci>.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Row = Record<string, unknown> & { id: number };

export const masterKeys = {
  all: (key: string) => ["master", key] as const,
  list: (key: string, params: Record<string, unknown>) => ["master", key, "list", params] as const,
};

export function useMasterList(key: string, params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: masterKeys.list(key, params),
    queryFn: ({ signal }) => api.list<Row>(`/master/${key}`, params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useMasterSave(key: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id?: number; data: Record<string, unknown> }) =>
      id ? api.patch<Row>(`/master/${key}/${id}`, data) : api.post<Row>(`/master/${key}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: masterKeys.all(key) });
      // Dropdown (Combobox) yang memakai master ini ikut diperbarui.
      qc.invalidateQueries({ queryKey: ["combobox"] });
    },
  });
}

export function useMasterDelete(key: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/master/${key}/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: masterKeys.all(key) });
      qc.invalidateQueries({ queryKey: ["combobox"] });
    },
  });
}
