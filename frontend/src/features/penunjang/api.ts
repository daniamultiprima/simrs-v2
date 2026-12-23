/**
 * Data & tipe modul PENUNJANG (Laboratorium & Radiologi).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { parseAngkaKlinis } from "@/lib/standar/uang";

export type { JenisOrder } from "./jenis";
import type { JenisOrder } from "./jenis";
export type StatusOrder = "DIMINTA" | "DITERIMA" | "SAMPEL_DIAMBIL" | "DIPROSES" | "SELESAI" | "BATAL";
export type Flag = "N" | "L" | "H" | "LL" | "HH" | "A";

export type LabParameter = {
  id: number;
  kode: string;
  nama: string;
  satuan: string | null;
  tipe_hasil: "ANGKA" | "TEKS" | "PILIHAN";
  rujukan_min: number | null;
  rujukan_max: number | null;
  rujukan_teks: string | null;
  kritis_min: number | null;
  kritis_max: number | null;
  nilai_rujukan: string | null;
  hasil: { id: number; nilai: string; flag: Flag; catatan: string | null; updated_at: string } | null;
};

export type OrderItem = {
  id: number;
  order_id: number;
  layanan_id: number;
  layanan_kode: string;
  layanan_nama: string;
  tarif: number;
  tindakan_id: number | null;
  hasil_teks: string | null;
  kesan: string | null;
  status: "DIMINTA" | "SELESAI" | "BATAL";
  parameter: LabParameter[];
  /** Nomor akses PACS/LIS: `${no_order}-${id}`. */
  accession?: string;
  ditagih?: number;
  hasil_pa?: HasilPA | null;
  hasil_mikro?: HasilMikro | null;
  hasil_endoskopi?: HasilEndoskopi | null;
};

// ---- Hasil khusus (penunjang lanjut) -----------------------------------------
export type HasilPA = {
  no_sediaan: string | null;
  jenis_spesimen: string | null;
  lokasi_jaringan: string | null;
  fiksasi: string | null;
  makroskopis: string | null;
  mikroskopis: string | null;
  kesimpulan: string | null;
  icdo_morfologi: string | null;
  icdo_topografi: string | null;
  catatan: string | null;
};
export type Sensitivitas = { antibiotik_id: number; antibiotik_kode?: string; antibiotik_nama?: string; golongan?: string; interpretasi: "S" | "I" | "R"; mic: string | null };
export type Isolat = { id?: number; organisme: string; jumlah_koloni: string | null; is_esbl: number | boolean; is_mdro: number | boolean; sensitivitas: Sensitivitas[] };
export type HasilMikro = {
  spesimen: string | null;
  waktu_tanam: string | null;
  pewarnaan_gram: string | null;
  hasil_kultur: "TUMBUH" | "TIDAK_TUMBUH" | "KONTAMINASI" | null;
  kesimpulan: string | null;
  catatan: string | null;
  isolat: Isolat[];
};
export type TemuanEndoskopi = { lokasi: string; temuan: string };
export type HasilEndoskopi = {
  prosedur: string | null;
  indikasi: string | null;
  sedasi: string | null;
  temuan: TemuanEndoskopi[] | null;
  kesimpulan: string | null;
  saran: string | null;
  biopsi_order_id: number | null;
};
export type Antibiotik = { id: number; kode: string; nama: string; golongan: string | null };

export type Lampiran = { id: number; order_id: number; nama_asli: string; mime: string; ukuran: number; keterangan: string | null; created_at: string };

export type OrderPenunjang = {
  id: number;
  no_order: string;
  kunjungan_id: number;
  jenis: JenisOrder;
  unit_tujuan_id: number;
  prioritas: "RUTIN" | "CITO";
  diagnosa_klinis: string | null;
  catatan: string | null;
  status: StatusOrder;
  waktu_order: string;
  waktu_sampel: string | null;
  waktu_selesai: string | null;
  no_registrasi: string;
  kunjungan_jenis: "RJ" | "IGD" | "RI";
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  alergi: string | null;
  unit_asal_nama: string;
  unit_tujuan_nama: string;
  penjamin_nama: string;
  dokter_pengirim_nama: string | null;
  validator_nama: string | null;
  /** Profesi nakes validator — label tanda tangan cetak (dokter vs analis). */
  validator_profesi?: string | null;
  /** Pelaporan nilai kritis (SKP 2): kapan, oleh siapa, kepada siapa, media. */
  jumlah_kritis?: number;
  kritis_lapor_at?: string | null;
  kritis_pelapor_nama?: string | null;
  kritis_penerima?: string | null;
  kritis_media?: "TELEPON" | "LANGSUNG" | "PESAN" | null;
  kritis_catatan?: string | null;
  jumlah_item: number;
  ringkasan_item: string | null;
  items?: OrderItem[];
  lampiran?: Lampiran[];
};

export const STATUS_ORDER: Record<StatusOrder, { label: string; tone: "neutral" | "warning" | "info" | "primary" | "success" | "danger" }> = {
  DIMINTA: { label: "Diminta", tone: "warning" },
  DITERIMA: { label: "Diterima", tone: "info" },
  SAMPEL_DIAMBIL: { label: "Sampel diambil", tone: "info" },
  DIPROSES: { label: "Diproses", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};

export const penunjangKeys = {
  all: ["penunjang"] as const,
  list: (p: Record<string, unknown>) => ["penunjang", "list", p] as const,
  detail: (id: number) => ["penunjang", "detail", id] as const,
  kunjungan: (kid: number) => ["penunjang", "kunjungan", kid] as const,
};

export function useOrderList(params: { jenis: JenisOrder; unit_id?: number; status?: string; tanggal?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: penunjangKeys.list(params),
    queryFn: ({ signal }) => api.list<OrderPenunjang>("/penunjang/order", params, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000, // cadangan bila socket terputus
  });
}

export function useOrder(id: number | null) {
  return useQuery({
    queryKey: penunjangKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api.get<OrderPenunjang>(`/penunjang/order/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
}

export function useOrdersKunjungan(kunjunganId: number) {
  return useQuery({
    queryKey: penunjangKeys.kunjungan(kunjunganId),
    queryFn: ({ signal }) => api.get<OrderPenunjang[]>(`/penunjang/kunjungan/${kunjunganId}`, undefined, signal),
  });
}

/** Mutasi generik untuk aksi order; otomatis menyegarkan semua cache penunjang. */
export function useOrderAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body, idempotencyKey }: { method?: "post" | "put"; path: string; body?: unknown; idempotencyKey?: string }) =>
      method === "put"
        ? api.put<OrderPenunjang & { kritis?: unknown[] }>(path, body)
        : api.post<OrderPenunjang>(path, body, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: (data) => {
      if (data?.id) qc.setQueryData(penunjangKeys.detail(data.id), data);
      qc.invalidateQueries({ queryKey: penunjangKeys.all });
    },
  });
}

// -----------------------------------------------------------------------------
// Flag hasil lab di sisi klien — HANYA untuk umpan balik cepat saat mengetik.
// Nilai yang disimpan tetap dihitung ulang oleh server (sumber kebenaran).
// -----------------------------------------------------------------------------
type AcuanAngka = Partial<Pick<LabParameter, "rujukan_min" | "rujukan_max" | "kritis_min" | "kritis_max">>;
/**
 * Angka hasil lab (sama dengan server): format Indonesia, boleh diawali pembanding batas deteksi ("<0,5", ">1000").
 * Bentuk ambigu "1.025"/"10.500" ditafsirkan dengan acuan rentang parameter (parseAngkaKlinis).
 */
export const angkaHasil = (nilai: string, p?: AcuanAngka) =>
  parseAngkaKlinis(nilai, p ? [p.rujukan_min, p.rujukan_max, p.kritis_min, p.kritis_max] : []);

/** Validasi isian manual parameter ANGKA (sama dengan server cekNilaiAngka) — pesan galat atau null. */
export function cekNilaiAngka(p: Pick<LabParameter, "nama" | "tipe_hasil" | "rujukan_min" | "kritis_min"> & AcuanAngka, nilai: string): string | null {
  if (p.tipe_hasil !== "ANGKA" || !nilai.trim()) return null;
  const n = angkaHasil(nilai, p);
  if (n === null) return `Hasil ${p.nama} harus berupa angka (mis. 12,5 atau <0,5)`;
  const bolehNegatif = [p.rujukan_min, p.kritis_min].some((v) => v != null && Number(v) < 0);
  if (n < 0 && !bolehNegatif) return `Hasil ${p.nama} tidak boleh negatif`;
  return null;
}

export function hitungFlag(p: Pick<LabParameter, "tipe_hasil" | "rujukan_min" | "rujukan_max" | "rujukan_teks" | "kritis_min" | "kritis_max">, nilai: string): Flag | null {
  const raw = nilai.trim();
  if (!raw) return null;
  if (p.tipe_hasil === "ANGKA") {
    // Format angka Indonesia (sama dengan server): "12,5", "150.000" (ribuan), "1.250,5"; "4.5" tetap desimal.
    const n = angkaHasil(raw, p);
    if (n === null) return "A";
    if (p.kritis_min != null && n < Number(p.kritis_min)) return "LL";
    if (p.kritis_max != null && n > Number(p.kritis_max)) return "HH";
    if (p.rujukan_min != null && n < Number(p.rujukan_min)) return "L";
    if (p.rujukan_max != null && n > Number(p.rujukan_max)) return "H";
    return "N";
  }
  if (p.rujukan_teks && raw.toLowerCase() !== p.rujukan_teks.trim().toLowerCase()) return "A";
  return "N";
}

export const FLAG_STYLE: Record<Flag, { label: string; cls: string }> = {
  N: { label: "", cls: "" },
  L: { label: "L", cls: "text-info font-bold" },
  H: { label: "H", cls: "text-danger font-bold" },
  LL: { label: "KRITIS ↓", cls: "text-danger font-extrabold" },
  HH: { label: "KRITIS ↑", cls: "text-danger font-extrabold" },
  A: { label: "*", cls: "text-warning font-bold" },
};

/** Daftar antibiotik untuk form uji sensitivitas (jarang berubah → cache lama). */
export function useAntibiotik(enabled = true) {
  return useQuery({ queryKey: ["antibiotik"], queryFn: () => api.get<Antibiotik[]>("/penunjang/antibiotik"), staleTime: 30 * 60_000, enabled });
}

export const LABEL_KULTUR: Record<NonNullable<HasilMikro["hasil_kultur"]>, string> = {
  TUMBUH: "Tumbuh kuman",
  TIDAK_TUMBUH: "Tidak tumbuh kuman",
  KONTAMINASI: "Kontaminasi",
};
