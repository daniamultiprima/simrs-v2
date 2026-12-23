/**
 * API ASI PERAH (N3-14) — /api/v1/kia/asi
 * Pasangan ibu–bayi, label kantong, penyimpanan (kedaluwarsa otomatis per kondisi), pemberian dengan
 * pindai gelang bayi + label (bayi–ibu wajib cocok), pemusnahan.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type KondisiAsi = "SUHU_RUANG" | "KULKAS" | "FREEZER" | "DICAIRKAN" | "DICAIRKAN_SUHU_RUANG";
export type StatusAsi = "TERSIMPAN" | "HABIS" | "DIBUANG";
export type RuteAsi = "DOT" | "CANGKIR" | "SENDOK" | "SONDE" | "LAINNYA";
export type AlasanBuang = "KEDALUWARSA" | "TERKONTAMINASI" | "RUSAK" | "TIDAK_DIPERLUKAN" | "LAINNYA";

export type KantongAsi = {
  id: number;
  no_label: string;
  pasangan_id: number;
  bayi_pasien_id: number;
  ibu_pasien_id: number;
  kunjungan_id: number | null;
  waktu_perah: string;
  volume_ml: number;
  sisa_ml: number;
  kondisi: KondisiAsi;
  lokasi_simpan: string | null;
  suhu_c: number | null;
  pernah_beku: number;
  waktu_cair: string | null;
  kedaluwarsa_at: string;
  status: StatusAsi;
  buang_alasan: string | null;
  buang_catatan: string | null;
  dibuang_at: string | null;
  catatan: string | null;
  bayi_no_rm: string;
  bayi_nama: string;
  bayi_tanggal_lahir: string | null;
  bayi_jenis_kelamin: "L" | "P";
  ibu_no_rm: string;
  ibu_nama: string;
  unit_nama: string | null;
  pasangan_sumber: "DATA_KELAHIRAN" | "VERIFIKASI_MANUAL";
  kedaluwarsa: number;
};
export type RiwayatAsi = { id: number; aksi: "PERAH" | "SIMPAN" | "BERI" | "BUANG"; waktu: string; kondisi: KondisiAsi | null; lokasi_simpan: string | null; suhu_c: number | null; volume_ml: number | null; kedaluwarsa_at: string | null; rute: RuteAsi | null; catatan: string | null; petugas_nama: string | null; no_label?: string };
export type DetailKantongAsi = KantongAsi & { riwayat: RiwayatAsi[]; pindai: { id: number; hasil: "LOLOS" | "GAGAL"; alasan: string | null; created_at: string; petugas_nama: string | null }[] };
export type Pasangan = { id: number; bayi_pasien_id: number; ibu_pasien_id: number; sumber: "DATA_KELAHIRAN" | "VERIFIKASI_MANUAL"; dasar_verifikasi: string | null; ibu_no_rm: string; ibu_nama: string };
export type BayiAsi = {
  bayi: { id: number; no_rm: string; nama: string; tanggal_lahir: string | null; jenis_kelamin: "L" | "P"; ibu_pasien_id: number | null };
  pasangan: Pasangan | null;
  saran_ibu: { id: number; no_rm: string; nama: string } | null;
  kunjungan_aktif: { id: number; no_registrasi: string; unit_id: number } | null;
  kantong: KantongAsi[];
  pemberian: RiwayatAsi[];
};
export type AturanAsi = { kondisi: KondisiAsi; label: string; batas_jam: number; dihitung_dari: "PERAH" | "CAIR" | "PINDAH"; suhu_keterangan: string | null; sumber: string | null };

export const LABEL_KONDISI: Record<KondisiAsi, string> = {
  SUHU_RUANG: "Suhu ruang",
  KULKAS: "Kulkas",
  FREEZER: "Freezer (beku)",
  DICAIRKAN: "Dicairkan (kulkas)",
  DICAIRKAN_SUHU_RUANG: "Dicairkan (suhu ruang)",
};
/** Sama dengan backend kia/asi.rules.js TRANSISI. */
export const TRANSISI: Record<KondisiAsi, KondisiAsi[]> = {
  SUHU_RUANG: ["KULKAS", "FREEZER"],
  KULKAS: ["FREEZER"],
  FREEZER: ["DICAIRKAN", "DICAIRKAN_SUHU_RUANG"],
  DICAIRKAN: ["DICAIRKAN_SUHU_RUANG"],
  DICAIRKAN_SUHU_RUANG: [],
};
export const STATUS_ASI: Record<StatusAsi, { label: string; tone: Tone }> = {
  TERSIMPAN: { label: "Tersimpan", tone: "success" },
  HABIS: { label: "Habis", tone: "neutral" },
  DIBUANG: { label: "Dimusnahkan", tone: "danger" },
};
export const LABEL_RUTE: Record<RuteAsi, string> = { DOT: "Dot / botol", CANGKIR: "Cangkir (cup feeding)", SENDOK: "Sendok", SONDE: "Sonde (OGT/NGT)", LAINNYA: "Lainnya" };
export const LABEL_BUANG: Record<AlasanBuang, string> = { KEDALUWARSA: "Kedaluwarsa", TERKONTAMINASI: "Terkontaminasi", RUSAK: "Wadah rusak / bocor", TIDAK_DIPERLUKAN: "Tidak diperlukan lagi", LAINNYA: "Lainnya" };

export const qkAsi = ["asi-perah"] as const;

export function useKantongAsi(f: { status: string; q: string }) {
  return useQuery({ queryKey: [...qkAsi, "kantong", f], queryFn: () => api.get<KantongAsi[]>("/kia/asi/kantong", { status: f.status || undefined, q: f.q || undefined }) });
}
export function useDetailAsi(id: number | null) {
  return useQuery({ queryKey: [...qkAsi, "detail", id], queryFn: () => api.get<DetailKantongAsi>(`/kia/asi/kantong/${id}`), enabled: Boolean(id) });
}
export function useBayiAsi(pasienId: number | null) {
  return useQuery({ queryKey: [...qkAsi, "bayi", pasienId], queryFn: () => api.get<BayiAsi>(`/kia/asi/bayi/${pasienId}`), enabled: Boolean(pasienId) });
}
export function useAturanAsi() {
  return useQuery({ queryKey: [...qkAsi, "aturan"], queryFn: () => api.get<AturanAsi[]>("/kia/asi/aturan") });
}
export function useAsiAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSettled: () => qc.invalidateQueries({ queryKey: qkAsi }),
  });
}
