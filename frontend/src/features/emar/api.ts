"use client";

/**
 * eMAR (Electronic Medication Administration Record) — hook data (/api/v1/emar).
 * Kunci query per kunjungan diawali ["rme", kid, "emar"] agar ikut ter-refresh
 * oleh event socket "rme:update" { tipe: "emar" }.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type StatusEmar = "DIJADWALKAN" | "DIBERIKAN" | "DITUNDA" | "DITOLAK_PASIEN" | "TIDAK_DIBERIKAN" | "DIHENTIKAN";

export type EmarItem = {
  id: number;
  kunjungan_id: number;
  resep_item_id: number | null;
  barang_id: number;
  barang_kode: string;
  satuan: string;
  nama_obat: string;
  dosis: string;
  rute: string | null;
  signa: string | null;
  waktu_jadwal: string | null;
  waktu_beri: string | null;
  status: StatusEmar;
  is_prn: number;
  is_high_alert: number;
  scan_pasien: number;
  scan_obat: number;
  /** Data kemasan hasil pindai GS1 saat pemberian (N2-38). */
  scan_gtin?: string | null;
  scan_batch?: string | null;
  scan_kedaluwarsa?: string | null;
  scan_serial?: string | null;
  alasan: string | null;
  alasan_waktu: string | null;
  catatan: string | null;
  petugas_nama: string | null;
  pemeriksa2_nama: string | null;
  // dekorasi server
  terlambat: boolean;
  jatuh_tempo: boolean;
  selisih_menit: number | null;
};

export type EmarKunjungan = {
  kunjungan: { id: number; no_rm: string; pasien_nama: string; alergi: string | null; jenis: string; status: string };
  items: EmarItem[];
};

export type EmarRuanganRow = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: string;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: string;
  tanggal_lahir: string;
  alergi: string | null;
  bed_nama: string | null;
  terlambat: number;
  jatuh_tempo: number;
  diberikan_hari_ini: number;
  sisa_hari_ini: number;
  berikutnya: string | null;
};

export type SumberObat = {
  resep_item_id: number;
  barang_id: number;
  qty: number;
  qty_diberikan: number | null;
  signa: string | null;
  rute: string | null;
  racikan_grup: string | null;
  racikan_nama: string | null;
  no_resep: string;
  waktu_serah: string;
  nama: string;
  kekuatan: string | null;
  satuan: string;
  high_alert: number;
  sudah_dijadwalkan: number;
  sudah_diberikan: number;
  signa_info: { prn: boolean; stat: boolean; perHari: number | null; jumlahPerDosis: number | null; jam: string[]; dikenali: boolean };
};

export type Rekonsiliasi = {
  id: number;
  tahap: "ADMISI" | "TRANSFER" | "PULANG";
  nama_obat: string;
  barang_id: number | null;
  dosis: string | null;
  frekuensi: string | null;
  rute: string | null;
  sumber: "OBAT_RUMAH" | "OBAT_RS" | "RUJUKAN";
  keputusan: "LANJUT" | "HENTI" | "UBAH" | "BARU";
  catatan: string | null;
  petugas_nama: string | null;
  created_by: number | null;
  created_at: string;
};

export const STATUS_EMAR: Record<string, { label: string; tone: Tone }> = {
  DIJADWALKAN: { label: "Terjadwal", tone: "neutral" },
  DIBERIKAN: { label: "Diberikan", tone: "success" },
  DITUNDA: { label: "Ditunda", tone: "warning" },
  DITOLAK_PASIEN: { label: "Ditolak pasien", tone: "danger" },
  TIDAK_DIBERIKAN: { label: "Tidak diberikan", tone: "danger" },
  DIHENTIKAN: { label: "Dihentikan", tone: "neutral" },
};
export const KEPUTUSAN_REKON = [
  { value: "LANJUT", label: "Lanjutkan" },
  { value: "UBAH", label: "Ubah dosis/frekuensi" },
  { value: "HENTI", label: "Hentikan" },
  { value: "BARU", label: "Obat baru" },
];
export const SUMBER_REKON = [
  { value: "OBAT_RUMAH", label: "Obat dari rumah" },
  { value: "OBAT_RS", label: "Obat RS" },
  { value: "RUJUKAN", label: "Dari faskes perujuk" },
];
export const RUTE = ["Oral", "IV", "IM", "SC", "Sublingual", "Inhalasi", "Topikal", "Rektal", "Tetes mata", "Tetes telinga", "NGT"].map((r) => ({ value: r, label: r }));

export const emarKeys = {
  kunjungan: (kid: number, tanggal?: string) => ["rme", kid, "emar", tanggal ?? "semua"] as const,
  sumber: (kid: number) => ["rme", kid, "emar", "sumber"] as const,
  rekon: (kid: number) => ["rme", kid, "emar", "rekon"] as const,
  ruangan: (unit: string, tanggal: string) => ["emar", "ruangan", unit, tanggal] as const,
};

export function useEmarKunjungan(kid: number, tanggal?: string) {
  return useQuery({
    queryKey: emarKeys.kunjungan(kid, tanggal),
    queryFn: ({ signal }) => api.get<EmarKunjungan>(`/emar/kunjungan/${kid}`, { tanggal: tanggal || undefined }, signal),
    enabled: kid > 0,
    refetchInterval: 60_000, // status "terlambat/jatuh tempo" berubah seiring waktu
  });
}
export function useEmarSumber(kid: number, enabled: boolean) {
  return useQuery({ queryKey: emarKeys.sumber(kid), queryFn: ({ signal }) => api.get<SumberObat[]>(`/emar/kunjungan/${kid}/sumber`, undefined, signal), enabled: enabled && kid > 0 });
}
export function useRekonsiliasi(kid: number) {
  return useQuery({ queryKey: emarKeys.rekon(kid), queryFn: ({ signal }) => api.get<Rekonsiliasi[]>(`/emar/rekonsiliasi/${kid}`, undefined, signal), enabled: kid > 0 });
}
export function useEmarRuangan(unitId: string, tanggal: string) {
  return useQuery({
    queryKey: emarKeys.ruangan(unitId, tanggal),
    queryFn: ({ signal }) => api.get<EmarRuanganRow[]>("/emar/ruangan", { unit_id: unitId, tanggal }, signal),
    enabled: !!unitId,
    refetchInterval: 60_000,
  });
}

/** Mutasi eMAR → segarkan seluruh data eMAR (per kunjungan & worklist ruangan). */
export function useEmarMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "emar" || (q.queryKey[0] === "rme" && q.queryKey[2] === "emar") });
    },
  });
}

export type BeriInput = {
  status: "DIBERIKAN" | "DITUNDA" | "DITOLAK_PASIEN" | "TIDAK_DIBERIKAN";
  scan_rm?: string | null;
  identitas_manual?: string | null;
  konfirmasi_identitas?: boolean;
  scan_obat?: string | null;
  waktu_beri?: string | null;
  dosis?: string | null;
  rute?: string | null;
  alasan?: string | null;
  alasan_waktu?: string | null;
  pemeriksa2_id?: number | null;
  catatan?: string | null;
};

export const emarApi = {
  jadwalkan: (kid: number, d: { resep_item_ids?: number[]; mulai?: string }) => api.post<{ dibuat: { resep_item_id: number; nama: string; jumlah: number }[]; dilewati: { resep_item_id: number; nama: string; alasan: string }[] }>(`/emar/kunjungan/${kid}/jadwalkan`, d),
  jadwalManual: (d: { kunjungan_id: number; barang_id: number; dosis: string; rute?: string | null; signa?: string | null; waktu_jadwal: string[]; catatan?: string | null }) => api.post<{ jumlah: number }>("/emar/jadwal", d),
  beri: (id: number, d: BeriInput) => api.post<EmarItem>(`/emar/${id}/beri`, d),
  prn: (d: Omit<BeriInput, "status"> & { kunjungan_id: number; barang_id: number; dosis: string; alasan: string }) => api.post<{ id: number }>("/emar/prn", d),
  hentikan: (d: { kunjungan_id: number; resep_item_id?: number | null; barang_id?: number | null; alasan: string }) => api.post<{ dihentikan: number }>("/emar/hentikan", d),
  tambahRekon: (kid: number, d: Partial<Rekonsiliasi>) => api.post<Rekonsiliasi>(`/emar/rekonsiliasi/${kid}`, d),
  hapusRekon: (id: number, alasan: string) => api.delete(`/emar/rekonsiliasi/item/${id}`, { alasan }),
};

/** Kelompokkan jadwal per obat (baris MAR). */
export function kelompokkanObat(items: EmarItem[]) {
  const map = new Map<string, { key: string; nama: string; dosis: string; rute: string | null; signa: string | null; highAlert: boolean; prn: boolean; resepItemId: number | null; barangId: number; items: EmarItem[] }>();
  for (const it of items) {
    const key = it.is_prn ? `prn-${it.barang_id}` : it.resep_item_id ? `ri-${it.resep_item_id}` : `b-${it.barang_id}-${it.dosis}`;
    const g = map.get(key) ?? { key, nama: it.nama_obat, dosis: it.dosis, rute: it.rute, signa: it.signa, highAlert: !!it.is_high_alert, prn: !!it.is_prn, resepItemId: it.resep_item_id, barangId: it.barang_id, items: [] };
    g.items.push(it);
    map.set(key, g);
  }
  return [...map.values()];
}
