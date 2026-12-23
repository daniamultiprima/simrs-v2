/**
 * API PEMULASARAAN JENAZAH — /api/v1/jenazah
 * Register dari pasien meninggal (otomatis), DOA & kiriman luar; slot lemari pendingin;
 * layanan pemulasaraan ditagihkan; forensik; serah terima ke keluarga/instansi.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type StatusJenazah = "DITERIMA" | "DISIMPAN" | "DIPULASARA" | "DISERAHKAN" | "BATAL";
export type AsalJenazah = "RAWAT_INAP" | "IGD" | "RAWAT_JALAN" | "DOA" | "KIRIMAN_LUAR";
export type Transportasi = "AMBULANS_RS" | "MOBIL_JENAZAH_LUAR" | "KENDARAAN_KELUARGA" | "LAINNYA";

export type LayananJenazah = { id: number; layanan_id: number; layanan_kode: string; layanan_nama: string; waktu: string; qty: number | string; tarif: number | string; pelaksana: string | null; catatan: string | null };
export type Jenazah = {
  id: number;
  no_register: string;
  asal: AsalJenazah;
  pasien_id: number | null;
  kunjungan_id: number | null;
  identitas_diketahui: number;
  nama: string;
  jenis_kelamin: "L" | "P" | "TIDAK_DIKETAHUI";
  perkiraan_umur: string | null;
  ciri_ciri: string | null;
  agama: string | null;
  waktu_meninggal: string | null;
  waktu_diterima: string;
  pengantar: string | null;
  asal_instansi: string | null;
  surat_kematian_id: number | null;
  surat_kematian_no: string | null;
  status: StatusJenazah;
  slot_id: number | null;
  slot_kode: string | null;
  slot_nama: string | null;
  masuk_slot_at: string | null;
  keluar_slot_at: string | null;
  forensik_jenis: "TIDAK" | "VISUM_LUAR" | "OTOPSI";
  forensik_status: "TIDAK_ADA" | "DIMINTA" | "SELESAI";
  penyidik_instansi: string | null;
  penyidik_no_surat: string | null;
  penyidik_tgl_surat: string | null;
  forensik_selesai_at: string | null;
  forensik_catatan: string | null;
  penagihan: "KUNJUNGAN" | "TERPISAH";
  no_tagihan: string | null;
  tagihan_status: string | null;
  serah_at: string | null;
  penerima_nama: string | null;
  penerima_nik: string | null;
  penerima_hubungan: string | null;
  penerima_hp: string | null;
  penerima_alamat: string | null;
  tujuan: string | null;
  transportasi: Transportasi | null;
  ambulans_keterangan: string | null;
  barang_titipan: string | null;
  petugas_serah_nama: string | null;
  catatan: string | null;
  alasan_batal: string | null;
  no_rm: string | null;
  tanggal_lahir: string | null;
  no_registrasi: string | null;
  unit_nama: string | null;
  lama_simpan_hari?: number;
  layanan?: LayananJenazah[];
};
export type Slot = { id: number; kode: string; nama: string; jenis: "LEMARI_PENDINGIN" | "MEJA" | "RUANG_SEMAYAM"; kondisi: "BAIK" | "PERAWATAN" | "RUSAK"; keterangan: string | null; aktif: number | boolean; jenazah_id?: number | null; no_register?: string | null; jenazah_nama?: string | null; jenazah_status?: StatusJenazah | null; masuk_slot_at?: string | null };
export type RekapJenazah = { total: number; dari_rs: number; doa: number; kiriman_luar: number; tanpa_identitas: number; forensik: number; diserahkan: number; layanan: { kode: string; nama: string; qty: number; nilai: number }[] };

export const STATUS_JENAZAH: Record<StatusJenazah, { label: string; tone: Tone }> = {
  DITERIMA: { label: "Diterima", tone: "warning" },
  DISIMPAN: { label: "Disimpan", tone: "info" },
  DIPULASARA: { label: "Dipulasara", tone: "primary" },
  DISERAHKAN: { label: "Diserahkan", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const LABEL_ASAL: Record<AsalJenazah, string> = { RAWAT_INAP: "Rawat inap", IGD: "IGD", RAWAT_JALAN: "Rawat jalan", DOA: "DOA (meninggal sebelum tiba)", KIRIMAN_LUAR: "Kiriman luar" };
export const LABEL_SLOT: Record<Slot["jenis"], string> = { LEMARI_PENDINGIN: "Lemari pendingin", MEJA: "Meja pemulasaraan", RUANG_SEMAYAM: "Ruang semayam" };
export const LABEL_TRANSPORT: Record<Transportasi, string> = { AMBULANS_RS: "Ambulans jenazah RS", MOBIL_JENAZAH_LUAR: "Mobil jenazah luar", KENDARAAN_KELUARGA: "Kendaraan keluarga", LAINNYA: "Lainnya" };
export const LABEL_FORENSIK = { TIDAK: "Tidak ada", VISUM_LUAR: "Visum et repertum (pemeriksaan luar)", OTOPSI: "Otopsi / bedah mayat forensik" } as const;
export const LABEL_JK = { L: "Laki-laki", P: "Perempuan", TIDAK_DIKETAHUI: "Tidak diketahui" } as const;

export const jenazahKeys = {
  all: ["jenazah"] as const,
  list: (p: Record<string, unknown>) => ["jenazah", "list", p] as const,
  detail: (id: number) => ["jenazah", "detail", id] as const,
  papan: ["jenazah", "papan"] as const,
  rekap: (p: Record<string, unknown>) => ["jenazah", "rekap", p] as const,
};

export function useJenazahList(p: { status?: string; q?: string; dari?: string; sampai?: string }) {
  return useQuery({
    queryKey: jenazahKeys.list(p),
    queryFn: ({ signal }) => api.get<Jenazah[]>("/jenazah", { status: p.status || undefined, q: p.q || undefined, dari: p.dari || undefined, sampai: p.sampai || undefined }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}
export function useJenazah(id: number | null) {
  return useQuery({ queryKey: jenazahKeys.detail(id ?? 0), queryFn: () => api.get<Jenazah>(`/jenazah/${id}`), enabled: Boolean(id) });
}
export function usePapanSlot() {
  return useQuery({ queryKey: jenazahKeys.papan, queryFn: () => api.get<Slot[]>("/jenazah/papan"), refetchInterval: 60_000 });
}
export function useLayananJenazah() {
  return useQuery({ queryKey: ["jenazah", "layanan-options"], queryFn: () => api.get<{ value: number; label: string; kode: string; tarif: number | string | null }[]>("/jenazah/layanan-options"), staleTime: 5 * 60_000 });
}
export function useSuratKematian(pasienId: number | null) {
  return useQuery({ queryKey: ["jenazah", "surat", pasienId], queryFn: () => api.get<{ id: number; no_surat: string; tanggal: string }[]>("/jenazah/surat-kematian", { pasien_id: pasienId! }), enabled: Boolean(pasienId) });
}
export function useRekapJenazah(p: { dari: string; sampai: string }) {
  return useQuery({ queryKey: jenazahKeys.rekap(p), queryFn: () => api.get<RekapJenazah>("/jenazah/rekap", p) });
}

/** Mutasi generik — menyegarkan seluruh cache jenazah. */
export function useJenazahAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<Jenazah>(path, body) : api[method]<Jenazah>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: jenazahKeys.all }),
  });
}
