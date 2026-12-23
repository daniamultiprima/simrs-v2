/**
 * API BRIDGING TPA / ASURANSI SWASTA — /api/v1/tpa (N3-05).
 * Eligibilitas, GL/LOG awal, tambahan, LOG final (fast-track discharge), klaim, master TPA.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, newIdempotencyKey } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type JenisLayanan = "RJ" | "IGD" | "RI";
export type StatusKasus =
  | "BARU" | "GL_MENUNGGU" | "GL_DISETUJUI" | "GL_DITOLAK" | "FINAL_MENUNGGU" | "FINAL_DISETUJUI" | "FINAL_DITOLAK"
  | "KLAIM_MENUNGGU" | "KLAIM_DITERIMA" | "KLAIM_DITOLAK" | "BATAL";
export type StatusTransaksi = "MENGIRIM" | "MENUNGGU" | "DISETUJUI" | "DISETUJUI_SEBAGIAN" | "DITOLAK" | "GAGAL_KIRIM" | "DIBATALKAN";
export type JenisTransaksi = "GL_AWAL" | "TAMBAHAN" | "FINAL" | "KLAIM" | "BATAL";
export type LevelGl = "BELUM_ADA_GL" | "AMAN" | "WASPADA" | "MELEWATI";

export type Mitra = {
  id: number;
  kode: string;
  nama: string;
  slot_integrasi: string | null;
  metode_status: "WEBHOOK" | "POLLING" | "KEDUANYA";
  interval_polling_menit: number;
  ambang_tambahan_persen: number;
  wajib_gl_ri: number | boolean;
  kontak: string | null;
  catatan: string | null;
  aktif: number | boolean;
  jumlah_penjamin?: number;
  integrasi_aktif?: number | null;
  integrasi_mode?: string | null;
  penjamin?: { id: number; penjamin_id: number; penjamin_nama: string; penjamin_kode: string; penjamin_jenis: string; kode_payor: string; kode_provider: string | null; aktif: number }[];
};
export type Slot = { slot: string; aktif: boolean; mode: string | null; dipakai: { id: number; nama: string } | null };

export type AngkaTagihan = {
  ada_tagihan: boolean;
  tagihan_id: number | null;
  no_tagihan: string | null;
  status_tagihan: string | null;
  total: number;
  diskon: number;
  tanggungan: number;
  bagian_pasien: number;
  risk_sharing: number;
  sumber: string;
  per_kategori: { sumber: string; nominal: number }[];
  peringatan: string[];
};
export type PemakaianGl = { persen: number | null; level: LevelGl; kekurangan: number; saran_tambahan: number };
export type Transaksi = {
  id: number;
  kasus_id: number;
  jenis: JenisTransaksi;
  ref_rs: string;
  sumber: "TPA" | "MANUAL";
  status: StatusTransaksi;
  status_tpa: string | null;
  ref_tpa: string | null;
  nilai_diajukan: string | number;
  nilai_disetujui: string | number | null;
  pesan: string | null;
  diajukan_at: string;
  diputus_at: string | null;
  diputus_sumber: string | null;
  jumlah_cek: number;
  diajukan_oleh?: string | null;
  diputus_oleh?: string | null;
  no_kasus?: string;
  tpa_nama?: string;
  no_rm?: string;
  pasien_nama?: string;
  rahasia?: boolean;
};
export type Kasus = {
  id: number;
  no_kasus: string;
  kunjungan_id: number;
  penjamin_id: number;
  tpa_id: number;
  pasien_id: number;
  no_peserta: string;
  jenis_layanan: JenisLayanan;
  status: StatusKasus;
  ref_gl_tpa: string | null;
  nilai_gl: string | number;
  ref_final_tpa: string | null;
  nilai_final: string | number | null;
  ref_klaim_tpa: string | null;
  nilai_klaim: string | number | null;
  alasan_batal: string | null;
  catatan: string | null;
  created_at: string;
  updated_at: string;
  tpa_kode: string;
  tpa_nama: string;
  slot_integrasi: string | null;
  wajib_gl_ri: number | boolean;
  mode: "HOST_TO_HOST" | "MANUAL";
  penjamin_nama: string;
  no_rm: string;
  pasien_nama: string;
  no_registrasi: string;
  kunjungan_jenis: JenisLayanan;
  kunjungan_status: string;
  unit_nama: string;
  waktu_daftar: string;
  estimasi_pulang: string | null;
  order_pulang_at: string | null;
  menunggu?: number;
  rahasia?: boolean;
  transaksi?: Transaksi[];
  angka?: {
    tagihan: AngkaTagihan;
    pemakaian_gl: PemakaianGl;
    estimasi_biaya: { id: number; no_estimasi: string; total_min: number; total_maks: number; ditanggung_maks: number } | null;
    selisih_terhadap_final: number | null;
  };
};
export type FastTrackRow = {
  kunjungan_id: number;
  no_registrasi: string;
  unit_nama: string;
  no_rm: string;
  pasien_nama: string;
  penjamin_id: number;
  penjamin_nama: string;
  tpa_nama: string;
  estimasi_pulang: string | null;
  order_pulang_at: string | null;
  kasus_id: number | null;
  no_kasus: string | null;
  status: StatusKasus | null;
  nilai_gl: string | number | null;
  nilai_final: string | number | null;
  menunggu: number;
  tagihan_total: number;
  tanggungan: number;
  pemakaian_gl: PemakaianGl;
  langkah: "BUKA_KASUS" | "KASUS_BATAL" | "MENUNGGU_TPA" | "AJUKAN_GL" | "PANTAU" | "AJUKAN_TAMBAHAN" | "AJUKAN_FINAL" | "SIAP_PULANG";
  rahasia?: boolean;
};
export type InfoPenjamin = { lewat_tpa: false } | { lewat_tpa: true; tpa: { id: number; kode: string; nama: string }; mode: "HOST_TO_HOST" | "MANUAL"; koneksi_aktif: boolean | null; wajib_gl_ri: boolean };
export type HasilEligibilitas = {
  id: number;
  tpa: { id: number; nama: string };
  no_peserta: string;
  sumber: "TPA" | "MANUAL";
  hasil: "ELIGIBLE" | "TIDAK_ELIGIBLE" | "GAGAL";
  ref_tpa: string | null;
  plan: string | null;
  sisa_limit: number | null;
  pesan: string | null;
  kontrak: { dijamin: boolean; alasan?: string | null; plafon_kunjungan?: string | number | null; sisa_plafon_tahunan?: number | null; kontrak?: { no_kontrak: string; nama: string } };
};

export const STATUS_KASUS: Record<StatusKasus, { label: string; tone: Tone }> = {
  BARU: { label: "Baru", tone: "neutral" },
  GL_MENUNGGU: { label: "GL menunggu", tone: "warning" },
  GL_DISETUJUI: { label: "GL disetujui", tone: "primary" },
  GL_DITOLAK: { label: "GL ditolak", tone: "danger" },
  FINAL_MENUNGGU: { label: "LOG final menunggu", tone: "warning" },
  FINAL_DISETUJUI: { label: "LOG final disetujui", tone: "success" },
  FINAL_DITOLAK: { label: "LOG final ditolak", tone: "danger" },
  KLAIM_MENUNGGU: { label: "Klaim menunggu", tone: "info" },
  KLAIM_DITERIMA: { label: "Klaim diterima", tone: "success" },
  KLAIM_DITOLAK: { label: "Klaim ditolak", tone: "danger" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const STATUS_TRANSAKSI: Record<StatusTransaksi, { label: string; tone: Tone }> = {
  MENGIRIM: { label: "Mengirim", tone: "info" },
  MENUNGGU: { label: "Menunggu keputusan", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "success" },
  DISETUJUI_SEBAGIAN: { label: "Disetujui sebagian", tone: "accent" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  GAGAL_KIRIM: { label: "Gagal kirim", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};
export const LABEL_JENIS_TRX: Record<JenisTransaksi, string> = { GL_AWAL: "GL awal", TAMBAHAN: "Tambahan GL", FINAL: "LOG final", KLAIM: "Klaim", BATAL: "Pembatalan" };
export const LEVEL_GL: Record<LevelGl, { label: string; tone: Tone }> = {
  BELUM_ADA_GL: { label: "Belum ada GL", tone: "neutral" },
  AMAN: { label: "Aman", tone: "success" },
  WASPADA: { label: "Mendekati batas GL", tone: "warning" },
  MELEWATI: { label: "Melewati GL", tone: "danger" },
};
export const LANGKAH: Record<FastTrackRow["langkah"], { label: string; tone: Tone }> = {
  BUKA_KASUS: { label: "Buka kasus GL", tone: "danger" },
  KASUS_BATAL: { label: "Kasus dibatalkan", tone: "neutral" },
  MENUNGGU_TPA: { label: "Menunggu TPA", tone: "warning" },
  AJUKAN_GL: { label: "Ajukan GL awal", tone: "danger" },
  PANTAU: { label: "Pantau", tone: "success" },
  AJUKAN_TAMBAHAN: { label: "Ajukan tambahan", tone: "warning" },
  AJUKAN_FINAL: { label: "Ajukan LOG final", tone: "accent" },
  SIAP_PULANG: { label: "Siap pulang", tone: "success" },
};
export const SUMBER_ANGKA: Record<string, string> = {
  BELUM_ADA_TAGIHAN: "Belum ada tagihan",
  SIMULASI_KONTRAK: "Simulasi kontrak atas tagihan berjalan",
  SIMULASI_COB: "Simulasi multi-penjamin atas tagihan berjalan",
  TAGIHAN_FINAL: "Tagihan final",
  PORSI_TERSIMPAN: "Porsi multi-penjamin tersimpan (tagihan final)",
  TANPA_KONTRAK: "Tanpa kontrak aktif",
  BUKAN_PENJAMIN_TAGIHAN: "Bukan penjamin tagihan",
};

export const tpaKeys = {
  all: ["tpa"] as const,
  kasus: (id: number) => ["tpa", "kasus", id] as const,
  kunjungan: (id: number) => ["tpa", "kunjungan", id] as const,
};

export function useMitraList() {
  return useQuery({ queryKey: ["tpa", "mitra"], queryFn: () => api.get<Mitra[]>("/tpa/mitra") });
}
export function useMitra(id: number | null) {
  return useQuery({ queryKey: ["tpa", "mitra", id], queryFn: () => api.get<Mitra>(`/tpa/mitra/${id}`), enabled: Boolean(id) });
}
export function useSlot(enabled = true) {
  return useQuery({ queryKey: ["tpa", "slot"], queryFn: () => api.get<Slot[]>("/tpa/slot"), enabled });
}
export function useKasusList(q: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: ["tpa", "kasus-list", q], queryFn: () => api.list<Kasus>("/tpa/kasus", q), placeholderData: keepPreviousData });
}
export function useKasus(id: number | null) {
  return useQuery({ queryKey: tpaKeys.kasus(id ?? 0), queryFn: () => api.get<Kasus>(`/tpa/kasus/${id}`), enabled: Boolean(id) });
}
export function useKasusKunjungan(kunjunganId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: tpaKeys.kunjungan(kunjunganId ?? 0),
    queryFn: () => api.get<{ kasus: Kasus[]; belum_ada_kasus: { penjamin_id: number; penjamin_nama: string | null; tpa_id: number; tpa_nama: string }[] }>(`/tpa/kunjungan/${kunjunganId}`),
    enabled: Boolean(kunjunganId) && enabled,
  });
}
export function useFastTrack(hanyaRencana: boolean) {
  return useQuery({ queryKey: ["tpa", "fast-track", hanyaRencana], queryFn: () => api.get<FastTrackRow[]>("/tpa/fast-track", hanyaRencana ? { hanya_rencana_pulang: "true" } : undefined), refetchInterval: 60_000 });
}
export function useLogTransaksi(q: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: ["tpa", "transaksi", q], queryFn: () => api.list<Transaksi>("/tpa/transaksi", q), placeholderData: keepPreviousData });
}
export function useInfoPenjamin(penjaminId: number | null | undefined, enabled = true) {
  return useQuery({ queryKey: ["tpa", "info-penjamin", penjaminId], queryFn: () => api.get<InfoPenjamin>(`/tpa/penjamin/${penjaminId}/info`), enabled: Boolean(penjaminId) && enabled, staleTime: 60_000 });
}

/** Aksi TPA (POST/PUT/PATCH/DELETE) + invalidasi semua cache TPA. Pengajuan ke TPA memakai kunci idempotensi. */
export function useTpaAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "POST", path, body }: { method?: "POST" | "PUT" | "PATCH" | "DELETE"; path: string; body?: unknown }) => {
      if (method === "PUT") return api.put<unknown>(path, body);
      if (method === "PATCH") return api.patch<unknown>(path, body);
      if (method === "DELETE") return api.delete<unknown>(path);
      return api.post<unknown>(path, body, /\/kasus\/\d+\/(gl-awal|tambahan|final|klaim)$/.test(path) ? { idempotencyKey: newIdempotencyKey() } : undefined);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: tpaKeys.all }),
  });
}
