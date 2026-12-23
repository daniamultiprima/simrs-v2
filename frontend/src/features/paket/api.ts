/**
 * API PAKET LAYANAN (bundle) — /api/v1/paket
 * Paket dapat diterapkan ke kunjungan (order penunjang + tindakan sekaligus),
 * ditagih per item (tarif masing-masing) atau satu baris harga paket.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type ModeTagih = "PER_ITEM" | "PAKET";
export type JenisPaket = "UMUM" | "MCU";

export type PaketItem = { id?: number; layanan_id: number; qty: number; kode?: string; nama?: string; kategori?: string; aktif?: number; tarif?: number | null };
export type Paket = {
  id: number;
  kode: string;
  nama: string;
  jenis: JenisPaket;
  mode_tagih: ModeTagih;
  harga_paket: number | string | null;
  deskripsi: string | null;
  aktif: number | boolean;
  jumlah_item?: number;
  total_item?: number | string;
  items?: PaketItem[];
};
export type PaketOption = { value: number; label: string; id: number; kode: string; nama: string; jenis: JenisPaket; mode_tagih: ModeTagih; harga_paket: number | string | null };
export type PenerapanPaket = {
  id: number;
  paket_id: number;
  kunjungan_id: number;
  kode: string;
  nama: string;
  mode_tagih: ModeTagih;
  harga: number | string;
  created_at: string;
  batal_at: string | null;
  alasan_batal: string | null;
  jumlah_order: number;
  jumlah_tindakan: number;
};

export const LABEL_MODE: Record<ModeTagih, string> = { PER_ITEM: "Tarif per item", PAKET: "Harga paket (1 baris)" };

export const paketKeys = {
  all: ["paket"] as const,
  list: (p: Record<string, unknown>) => ["paket", "list", p] as const,
  detail: (id: number) => ["paket", "detail", id] as const,
  kunjungan: (kid: number) => ["paket", "kunjungan", kid] as const,
};

export function usePaketList(params: Record<string, string | number>) {
  return useQuery({ queryKey: paketKeys.list(params), queryFn: ({ signal }) => api.list<Paket>("/paket", params, signal), placeholderData: keepPreviousData });
}

export function usePaket(id: number | null) {
  return useQuery({ queryKey: paketKeys.detail(id ?? 0), queryFn: () => api.get<Paket>(`/paket/${id}`), enabled: Boolean(id) });
}

export function usePenerapanKunjungan(kid: number, enabled = true) {
  return useQuery({ queryKey: paketKeys.kunjungan(kid), queryFn: () => api.get<PenerapanPaket[]>(`/paket/kunjungan/${kid}`), enabled });
}

/** Mutasi generik — menyegarkan cache paket, order penunjang & billing. */
export function usePaketAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: paketKeys.all });
      qc.invalidateQueries({ queryKey: ["penunjang"] });
      qc.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}
