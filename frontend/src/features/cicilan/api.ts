"use client";

/** Tipe & hook CICILAN PIUTANG PASIEN (backend /api/v1/cicilan, N3-10). */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiMeta } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type StatusRencana = "DIAJUKAN" | "AKTIF" | "DITOLAK" | "LUNAS" | "BATAL";
export type Angsuran = { id: number; ke: number; jatuh_tempo: string; nominal: number; terbayar: number; sisa: number; status: "BELUM" | "SEBAGIAN" | "LUNAS" };
export type RencanaRingkas = {
  id: number;
  no_rencana: string;
  tagihan_id: number;
  status: StatusRencana;
  total: number;
  terbayar: number;
  sisa: number;
  jumlah_angsuran: number;
  diajukan_at: string;
  jaminan_jenis: string;
  no_tagihan: string;
  pasien_nama: string | null;
  no_rm: string | null;
  jatuh_tempo_berikut: string | null;
  angsuran_lewat: number;
};
export type RencanaDetail = RencanaRingkas & {
  pasien_id: number | null;
  no_hp: string | null;
  alasan: string;
  jaminan_keterangan: string | null;
  penanggung_nama: string | null;
  penanggung_hubungan: string | null;
  penanggung_hp: string | null;
  diajukan_by: number;
  diajukan_nama: string | null;
  diputuskan_nama: string | null;
  diputuskan_at: string | null;
  catatan_keputusan: string | null;
  alasan_batal: string | null;
  sisa_tagihan: number;
  selisih_tagihan: boolean;
  tagihan_status: string;
  angsuran: Angsuran[];
  pembayaran: { id: number; no_kwitansi: string; metode: string; jumlah: number; waktu: string; dibatalkan_at: string | null }[];
};
export type Aging = {
  per: string;
  buckets: { key: string; label: string }[];
  rows: (Record<string, number | string | null> & { pasien_id: number | null; nama: string; no_rm: string | null; total: number; rencana: number; tanpa_rencana: number })[];
  total: Record<string, number>;
};

export const STATUS_RENCANA: Record<StatusRencana, { label: string; tone: Tone }> = {
  DIAJUKAN: { label: "Menunggu persetujuan", tone: "warning" },
  AKTIF: { label: "Berjalan", tone: "info" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  LUNAS: { label: "Lunas", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const STATUS_ANGSURAN: Record<Angsuran["status"], { label: string; tone: Tone }> = {
  BELUM: { label: "Belum", tone: "neutral" },
  SEBAGIAN: { label: "Sebagian", tone: "warning" },
  LUNAS: { label: "Lunas", tone: "success" },
};
export const JAMINAN = [
  { value: "TIDAK_ADA", label: "Tanpa jaminan" },
  { value: "KTP", label: "KTP" },
  { value: "KK", label: "Kartu Keluarga" },
  { value: "BPKB", label: "BPKB" },
  { value: "SERTIFIKAT", label: "Sertifikat" },
  { value: "SURAT_PERNYATAAN", label: "Surat pernyataan" },
  { value: "LAINNYA", label: "Lainnya" },
];

export const cicilanKeys = { all: ["cicilan"] as const };

export function useDaftarCicilan(params: Record<string, string>) {
  return useQuery({
    queryKey: [...cicilanKeys.all, "list", params],
    queryFn: ({ signal }) => api.list<RencanaRingkas>("/cicilan", params, signal) as Promise<{ data: RencanaRingkas[]; meta: ApiMeta }>,
    placeholderData: keepPreviousData,
  });
}
export function useDetailCicilan(id: number | null) {
  return useQuery({ queryKey: [...cicilanKeys.all, "detail", id], queryFn: ({ signal }) => api.get<RencanaDetail>(`/cicilan/${id}`, undefined, signal), enabled: Boolean(id) });
}
export function useAging(per: string) {
  return useQuery({ queryKey: [...cicilanKeys.all, "aging", per], queryFn: ({ signal }) => api.get<Aging>("/cicilan/aging", { per }, signal) });
}
export function useAksiCicilan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post<RencanaDetail>(path, body ?? {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: cicilanKeys.all }),
  });
}

/** Penyusun jadwal otomatis — sama dengan backend (cicilan.calc.js): rata rupiah bulat, sisa ke angsuran pertama. */
export function susunJadwal(total: number, jumlah: number, mulai: string, interval: "BULANAN" | "DUA_MINGGUAN" | "MINGGUAN") {
  if (!(total > 0) || !(jumlah >= 1) || !/^\d{4}-\d{2}-\d{2}$/.test(mulai)) return [];
  const dasar = Math.floor(total / jumlah);
  const sisa = total - dasar * jumlah;
  const [y, m, d] = mulai.split("-").map(Number);
  const fmt = (dt: Date) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  return Array.from({ length: jumlah }, (_, i) => {
    let tgl: Date;
    if (interval === "BULANAN") {
      const t = new Date(y, m - 1 + i, 1);
      t.setDate(Math.min(d, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()));
      tgl = t;
    } else tgl = new Date(y, m - 1, d + i * (interval === "MINGGUAN" ? 7 : 14));
    return { ke: i + 1, jatuh_tempo: fmt(tgl), nominal: dasar + (i === 0 ? sisa : 0) };
  });
}
