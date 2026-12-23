/**
 * API MEDICAL CHECK UP — /api/v1/mcu
 * Peserta MCU = pasien + kunjungan RJ di unit MCU + paket MCU (order penunjang
 * otomatis) + isian multi-pos + kesimpulan dokter (FIT / FIT dgn catatan / TEMPORARY UNFIT / UNFIT).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";
import type { Umur } from "@/lib/types";
import type { JenisOrder, StatusOrder } from "@/features/penunjang/api";

export type PosKey = "anamnesis" | "fisik" | "visus" | "audiometri" | "spirometri";
export type StatusMcu = "TERDAFTAR" | "PEMERIKSAAN" | "MENUNGGU_KESIMPULAN" | "SELESAI" | "BATAL";
export type Kesimpulan = "FIT" | "FIT_CATATAN" | "TEMPORARY_UNFIT" | "UNFIT";
export type PosData = Record<string, string | number | boolean | null | string[]>;

export type PesertaMcu = {
  id: number;
  no_mcu: string;
  pasien_id: number;
  kunjungan_id: number;
  paket_id: number;
  penjamin_id: number;
  tanggal: string;
  batch: string | null;
  nip_karyawan: string | null;
  bagian: string | null;
  jabatan: string | null;
  status: StatusMcu;
  pos: Partial<Record<PosKey, { selesai: boolean; at?: string; oleh?: string | number }>> | null;
  data: Partial<Record<PosKey, PosData>> | null;
  kesimpulan: Kesimpulan | null;
  catatan_kesimpulan: string | null;
  saran: string | null;
  disimpulkan_at: string | null;
  no_rm: string;
  nik: string | null;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  alergi: string | null;
  paket_kode: string;
  paket_nama: string;
  penjamin_nama: string;
  /** Jenis penjamin (PERUSAHAAN/ASURANSI/...) — portal korporat. */
  penjamin_jenis?: string | null;
  no_registrasi: string;
  dokter_nama: string | null;
  harga_kontrak: number | string | null;
  pos_selesai: number;
  pos_total: number;
  umur?: Umur;
  orders?: { id: number; no_order: string; jenis: JenisOrder; status: StatusOrder; waktu_selesai: string | null; ringkasan: string | null }[];
};

export type Kontrak = { id: number; penjamin_id: number; penjamin_nama: string; paket_id: number; paket_nama: string; paket_kode: string; harga: number | string; berlaku_mulai: string; berlaku_sampai: string | null; catatan: string | null; aktif: number | boolean };

export type RekapMcu = {
  ringkasan: { total: number; selesai: number; FIT: number; FIT_CATATAN: number; TEMPORARY_UNFIT: number; UNFIT: number; imt_obesitas: number; hipertensi: number };
  rows: { id: number; no_mcu: string; tanggal: string; status: StatusMcu; kesimpulan: Kesimpulan | null; saran: string | null; nip_karyawan: string | null; bagian: string | null; jabatan: string | null; no_rm: string; pasien_nama: string; jenis_kelamin: "L" | "P"; paket_nama: string; penjamin_nama: string; jumlah_lab_abnormal: number; umur: number; imt: number | null; td: string | null }[];
};

export type HasilImpor = { total: number; berhasil: number; gagal: number; hasil: { baris: number; ok: boolean; nama?: string | null; no_mcu?: string; no_rm?: string; pesan?: string; detail?: unknown }[] };

export const LABEL_POS: Record<PosKey, { label: string; wajib: boolean }> = {
  anamnesis: { label: "Anamnesis", wajib: true },
  fisik: { label: "Pemeriksaan fisik", wajib: true },
  visus: { label: "Visus & buta warna", wajib: false },
  audiometri: { label: "Audiometri", wajib: false },
  spirometri: { label: "Spirometri", wajib: false },
};
export const POS_KEYS = Object.keys(LABEL_POS) as PosKey[];

export const STATUS_MCU: Record<StatusMcu, { label: string; tone: Tone }> = {
  TERDAFTAR: { label: "Terdaftar", tone: "neutral" },
  PEMERIKSAAN: { label: "Pemeriksaan", tone: "info" },
  MENUNGGU_KESIMPULAN: { label: "Menunggu kesimpulan", tone: "warning" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const KESIMPULAN: Record<Kesimpulan, { label: string; tone: Tone; cetak: string }> = {
  FIT: { label: "Fit", tone: "success", cetak: "FIT — LAYAK KERJA" },
  FIT_CATATAN: { label: "Fit dengan catatan", tone: "info", cetak: "FIT DENGAN CATATAN" },
  TEMPORARY_UNFIT: { label: "Temporary unfit", tone: "warning", cetak: "TEMPORARY UNFIT — SEMENTARA TIDAK LAYAK" },
  UNFIT: { label: "Unfit", tone: "danger", cetak: "UNFIT — TIDAK LAYAK" },
};

export const mcuKeys = {
  all: ["mcu"] as const,
  list: (p: Record<string, unknown>) => ["mcu", "list", p] as const,
  detail: (id: number) => ["mcu", "detail", id] as const,
  kontrak: (p: Record<string, unknown>) => ["mcu", "kontrak", p] as const,
};

export function usePesertaList(p: Record<string, string | number>) {
  return useQuery({ queryKey: mcuKeys.list(p), queryFn: ({ signal }) => api.list<PesertaMcu>("/mcu/peserta", p, signal), placeholderData: keepPreviousData });
}
export function usePeserta(id: number | null) {
  return useQuery({ queryKey: mcuKeys.detail(id ?? 0), queryFn: () => api.get<PesertaMcu>(`/mcu/peserta/${id}`), enabled: Boolean(id) });
}
export function useKontrakList(p: Record<string, string | number>) {
  return useQuery({ queryKey: mcuKeys.kontrak(p), queryFn: ({ signal }) => api.list<Kontrak>("/mcu/kontrak", p, signal), placeholderData: keepPreviousData });
}

export function useMcuAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: mcuKeys.all });
      qc.invalidateQueries({ queryKey: ["penunjang"] });
    },
  });
}

/** Kategori IMT (Asia-Pasifik, Kemenkes). */
export function kategoriImt(imt?: number | null) {
  if (imt == null || !Number.isFinite(imt)) return null;
  if (imt < 18.5) return { label: "Kurus", tone: "warning" as Tone };
  if (imt < 23) return { label: "Normal", tone: "success" as Tone };
  if (imt < 25) return { label: "Berat badan lebih", tone: "warning" as Tone };
  if (imt < 30) return { label: "Obesitas I", tone: "danger" as Tone };
  return { label: "Obesitas II", tone: "danger" as Tone };
}
