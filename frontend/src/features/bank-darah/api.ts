/**
 * API BANK DARAH RS (BDRS) — /api/v1/bank-darah
 * Permintaan darah ruangan → periksa golongan → uji silang serasi → serah kantong
 * → pemantauan transfusi & reaksi. Stok kantong dari UTD, pemusnahan, laporan.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Golongan = "A" | "B" | "AB" | "O";
export type Rhesus = "+" | "-";
export type JenisKomponen = "WHOLE_BLOOD" | "SEL_DARAH_MERAH" | "PLASMA" | "TROMBOSIT" | "KRIOPRESIPITAT";
export type StatusPermintaan = "DIMINTA" | "DIPROSES" | "SIAP" | "SELESAI" | "BATAL";
export type StatusKantong = "TERSEDIA" | "DICADANGKAN" | "TERPAKAI" | "KEDALUWARSA" | "DIMUSNAHKAN" | "DIKEMBALIKAN";
export type StatusTransfusi = "DISERAHKAN" | "BERLANGSUNG" | "SELESAI" | "DIHENTIKAN" | "DIKEMBALIKAN";
export type HasilXm = "KOMPATIBEL" | "BERSYARAT" | "INKOMPATIBEL";
export type Urgensi = "CITO" | "BIASA" | "CADANGAN_OPERASI";
export type FaseObs = "PRA" | "15_MENIT" | "SELAMA" | "PASCA";

export type Komponen = { id: number; kode: string; nama: string; jenis: JenisKomponen; perlu_crossmatch: number | boolean; suhu_simpan: string | null; masa_simpan_hari: number | null; layanan_id: number | null; layanan_nama?: string | null; aktif: number | boolean };
export type Kantong = {
  id: number;
  no_kantong: string;
  komponen_id: number;
  komponen_kode: string;
  komponen_nama: string;
  golongan: Golongan;
  rhesus: Rhesus;
  volume_ml: number | null;
  tgl_aftap: string | null;
  tgl_kedaluwarsa: string;
  sisa_hari: number;
  sumber: string;
  no_dokumen: string | null;
  status: StatusKantong;
  permintaan_id: number | null;
  no_permintaan: string | null;
  diterima_at: string;
  status_alasan: string | null;
  no_berita_acara: string | null;
};
export type Crossmatch = { id: number; kantong_id: number; no_kantong: string; golongan: Golongan; rhesus: Rhesus; tgl_kedaluwarsa: string; kantong_status: StatusKantong; metode: "GEL" | "TABUNG"; mayor: string; minor: string; autokontrol: string; hasil: HasilXm; catatan: string | null; diperiksa_at: string; pemeriksa_nama: string | null };
export type ObsTransfusi = { id: number; fase: FaseObs; waktu: string; sistolik: number | null; diastolik: number | null; nadi: number | null; respirasi: number | null; suhu: number | string | null; catatan: string | null };
export type Transfusi = {
  id: number;
  kantong_id: number;
  no_kantong: string;
  golongan: Golongan;
  rhesus: Rhesus;
  volume_ml: number | null;
  tgl_kedaluwarsa: string;
  status: StatusTransfusi;
  diserahkan_at: string;
  penyerah_nama: string | null;
  penerima: string;
  persetujuan_dpjp: number;
  mulai_at: string | null;
  selesai_at: string | null;
  volume_masuk_ml: number | null;
  reaksi: number;
  reaksi_jenis: string | null;
  reaksi_gejala: string | null;
  reaksi_tindakan: string | null;
  reaksi_at: string | null;
  kembali_alasan: string | null;
  observasi: ObsTransfusi[];
};
export type Permintaan = {
  id: number;
  no_permintaan: string;
  kunjungan_id: number;
  no_registrasi: string;
  kunjungan_jenis: string;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  pasien_golongan: string;
  pasien_rhesus: string;
  unit_nama: string;
  penjamin_nama: string;
  dokter_nama: string | null;
  komponen_id: number;
  komponen_kode: string;
  komponen_nama: string;
  komponen_jenis: JenisKomponen;
  perlu_crossmatch: number;
  jumlah_kantong: number;
  urgensi: Urgensi;
  diperlukan_at: string | null;
  indikasi: string;
  diagnosa: string | null;
  hb: number | string | null;
  trombosit: number | null;
  riwayat_transfusi: number;
  riwayat_reaksi: number;
  riwayat_hamil: number;
  golongan_pasien: Golongan | null;
  rhesus_pasien: Rhesus | null;
  golongan_diperiksa_at: string | null;
  sampel_diterima_at: string | null;
  status: StatusPermintaan;
  catatan: string | null;
  alasan_batal: string | null;
  created_at: string;
  jumlah_diserahkan: number;
  jumlah_dicadangkan: number;
  jumlah_reaksi: number;
  crossmatch?: Crossmatch[];
  transfusi?: Transfusi[];
  dicadangkan?: { id: number; no_kantong: string; golongan: Golongan; rhesus: Rhesus; volume_ml: number | null; tgl_kedaluwarsa: string }[];
};
export type SaranKantong = { id: number; no_kantong: string; golongan: Golongan; rhesus: Rhesus; volume_ml: number | null; tgl_kedaluwarsa: string; sumber: string; identik: boolean; peringatan: string[] };
export type StokRow = { komponen_id: number; komponen_kode: string; komponen_nama: string; golongan: Golongan; rhesus: Rhesus; tersedia: number | string; dicadangkan: number | string; segera_kedaluwarsa: number | string; kedaluwarsa: number | string };
export type Pemakaian = {
  komponen: { id: number; kode: string; nama: string; perlu_crossmatch: number; permintaan: number; kantong_diminta: number; diterima: number; diserahkan: number; crossmatch: number; reaksi: number; dimusnahkan: number; dikembalikan_utd: number; rasio_ct: number | null }[];
  rinci: { id: number; diserahkan_at: string; status: StatusTransfusi; reaksi: number; reaksi_jenis: string | null; no_kantong: string; golongan: Golongan; rhesus: Rhesus; komponen_kode: string; no_permintaan: string; no_rm: string; pasien_nama: string; unit_nama: string }[];
};

export const GOLONGAN: Golongan[] = ["O", "A", "B", "AB"];
export const golRh = (g?: string | null, r?: string | null) => (g ? `${g}${r === "+" ? " Rh(+)" : r === "-" ? " Rh(−)" : ""}` : "Belum diperiksa");

export const STATUS_PERMINTAAN: Record<StatusPermintaan, { label: string; tone: Tone }> = {
  DIMINTA: { label: "Diminta", tone: "warning" },
  DIPROSES: { label: "Diproses", tone: "info" },
  SIAP: { label: "Siap diserahkan", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const STATUS_KANTONG: Record<StatusKantong, { label: string; tone: Tone }> = {
  TERSEDIA: { label: "Tersedia", tone: "success" },
  DICADANGKAN: { label: "Dicadangkan", tone: "info" },
  TERPAKAI: { label: "Terpakai", tone: "neutral" },
  KEDALUWARSA: { label: "Kedaluwarsa", tone: "danger" },
  DIMUSNAHKAN: { label: "Dimusnahkan", tone: "neutral" },
  DIKEMBALIKAN: { label: "Dikembalikan ke UTD", tone: "neutral" },
};
export const STATUS_TRANSFUSI: Record<StatusTransfusi, { label: string; tone: Tone }> = {
  DISERAHKAN: { label: "Diserahkan", tone: "info" },
  BERLANGSUNG: { label: "Berlangsung", tone: "warning" },
  SELESAI: { label: "Selesai", tone: "success" },
  DIHENTIKAN: { label: "Dihentikan", tone: "danger" },
  DIKEMBALIKAN: { label: "Dikembalikan", tone: "neutral" },
};
export const HASIL_XM: Record<HasilXm, { label: string; tone: Tone }> = {
  KOMPATIBEL: { label: "Kompatibel", tone: "success" },
  BERSYARAT: { label: "Bersyarat (AK+)", tone: "warning" },
  INKOMPATIBEL: { label: "Inkompatibel", tone: "danger" },
};
export const LABEL_URGENSI: Record<Urgensi, string> = { CITO: "CITO", BIASA: "Biasa", CADANGAN_OPERASI: "Cadangan operasi" };
export const LABEL_FASE: Record<FaseObs, string> = { PRA: "Pra-transfusi", "15_MENIT": "15 menit pertama", SELAMA: "Selama transfusi", PASCA: "Pasca-transfusi" };
export const LABEL_JENIS: Record<JenisKomponen, string> = { WHOLE_BLOOD: "Darah lengkap", SEL_DARAH_MERAH: "Sel darah merah", PLASMA: "Plasma", TROMBOSIT: "Trombosit", KRIOPRESIPITAT: "Kriopresipitat" };

export const bdKeys = {
  all: ["bank-darah"] as const,
  permintaan: (p: Record<string, unknown>) => ["bank-darah", "permintaan", p] as const,
  detail: (id: number) => ["bank-darah", "detail", id] as const,
  saran: (id: number) => ["bank-darah", "saran", id] as const,
  kantong: (p: Record<string, unknown>) => ["bank-darah", "kantong", p] as const,
  komponen: ["bank-darah", "komponen"] as const,
  stok: ["bank-darah", "stok"] as const,
};

export function usePermintaanList(p: { status?: string; q?: string; dari?: string; sampai?: string }) {
  return useQuery({
    queryKey: bdKeys.permintaan(p),
    queryFn: ({ signal }) => api.get<Permintaan[]>("/bank-darah/permintaan", { status: p.status || undefined, q: p.q || undefined, dari: p.dari || undefined, sampai: p.sampai || undefined }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
}
export function usePermintaan(id: number | null) {
  return useQuery({ queryKey: bdKeys.detail(id ?? 0), queryFn: () => api.get<Permintaan>(`/bank-darah/permintaan/${id}`), enabled: Boolean(id) });
}
export function useSaran(id: number | null, enabled: boolean) {
  return useQuery({ queryKey: bdKeys.saran(id ?? 0), queryFn: () => api.get<{ golongan_diperiksa: boolean; saran: SaranKantong[] }>(`/bank-darah/permintaan/${id}/saran`), enabled: Boolean(id) && enabled });
}
export function useKantongList(p: { status?: string; komponen_id?: string; golongan?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: bdKeys.kantong(p),
    queryFn: ({ signal }) => api.list<Kantong>("/bank-darah/kantong", { status: p.status || undefined, komponen_id: p.komponen_id || undefined, golongan: p.golongan || undefined, q: p.q || undefined, page: p.page ?? 1, limit: 50 }, signal),
    placeholderData: keepPreviousData,
  });
}
export function useKomponen() {
  return useQuery({ queryKey: bdKeys.komponen, queryFn: () => api.list<Komponen>("/bank-darah/komponen", { limit: 100 }), staleTime: 5 * 60_000 });
}
export function useStok() {
  return useQuery({ queryKey: bdKeys.stok, queryFn: () => api.get<StokRow[]>("/bank-darah/laporan/stok"), refetchInterval: 60_000 });
}

/** Mutasi generik bank darah — menyegarkan semua cache modul. */
export function useBdAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: bdKeys.all }),
  });
}
