/**
 * API RETENSI & PEMUSNAHAN RM + PEMINJAMAN BERKAS — /api/v1/retensi-rm
 * Dasar: Permenkes 24/2022 Ps. 39 (RME ≥ 25 tahun sejak kunjungan terakhir),
 * PMK 269/2008 & JRA (berkas kertas 5 + 2 tahun).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type Media = "ELEKTRONIK" | "KERTAS";
export type Aturan = { id: number; media: Media; nama: string; masa_aktif_tahun: number; masa_inaktif_tahun: number; pelestarian_tahun: number; kecualikan_meninggal: number; kecualikan_rahasia: number; dasar_hukum: string | null; keterangan: string | null; updated_at: string };
export type Kandidat = {
  pasien_id: number;
  no_rm: string;
  nama: string;
  terakhir: string;
  jumlah_kunjungan: number;
  tahap: "AKTIF" | "INAKTIF" | "JATUH_TEMPO";
  tanggal_inaktif: string;
  tanggal_musnah: string;
  dikecualikan: string | null;
  berkas_id: number | null;
  volume?: number;
  lokasi?: string | null;
  berkas_status?: string;
};
export type StatusUsulan = "DRAFT" | "DIAJUKAN" | "DISETUJUI" | "DITOLAK" | "DILAKSANAKAN" | "BATAL";
export type ItemUsulan = { id: number; pasien_id: number; berkas_id: number | null; no_rm: string; nama: string; tanggal_terakhir: string; jumlah_kunjungan: number; dokumen_dilestarikan: string[] | null; status: "USUL" | "DIMUSNAHKAN" | "DIKELUARKAN"; alasan_keluar: string | null; volume?: number | null; lokasi?: string | null };
export type Usulan = {
  id: number;
  no_usulan: string;
  media: Media;
  status: StatusUsulan;
  catatan: string | null;
  tim: { nama: string; jabatan: string }[] | null;
  metode: string | null;
  lokasi: string | null;
  saksi: string | null;
  dibuat_nama: string;
  diputus_nama: string | null;
  dilaksanakan_nama: string | null;
  created_at: string;
  diajukan_at: string | null;
  diputus_at: string | null;
  alasan_tolak: string | null;
  dilaksanakan_at: string | null;
  jumlah_musnah: number | null;
  jumlah_item?: number;
  hash_berita_acara: string | null;
  items?: ItemUsulan[];
  aturan?: Aturan;
};
export type Pelestarian = { id: number; pasien_id: number; no_rm: string; nama: string; alasan: string; keterangan: string | null; sampai: string | null; dibuat_oleh: string | null; created_at: string };
export type Berkas = { id: number; pasien_id: number; no_rm: string; nama: string; volume: number; lokasi: string | null; status: "AKTIF" | "INAKTIF" | "DIMUSNAHKAN"; sedang_dipinjam: number; tanggal_terakhir: string | null; catatan: string | null; peminjam_nama: string | null; jatuh_tempo: string | null; peminjaman_id: number | null };
export type Peminjaman = {
  id: number;
  no_pinjam: string;
  berkas_id: number;
  pasien_id: number;
  no_rm: string;
  nama: string;
  volume: number;
  lokasi: string | null;
  peminjam_nama: string;
  unit_nama: string | null;
  keperluan: string;
  keterangan: string | null;
  waktu_pinjam: string;
  jatuh_tempo: string;
  waktu_kembali: string | null;
  kondisi_kembali: string | null;
  status: "DIPINJAM" | "KEMBALI";
  hari_terlambat: number;
  petugas_nama?: string | null;
  tanggal_lahir?: string;
  jenis_kelamin?: string;
};
export type Ringkasan = { dipinjam: number; terlambat: number; berkas_inaktif: number; menunggu_persetujuan: number; rme_dimusnahkan: number; dilestarikan: number };

export const STATUS_USULAN: Record<StatusUsulan, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  DIAJUKAN: { label: "Diajukan", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "info" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DILAKSANAKAN: { label: "Dilaksanakan", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const LABEL_PELESTARIAN: Record<string, string> = {
  KASUS_HUKUM: "Kasus hukum / sengketa medis",
  PENELITIAN_PENDIDIKAN: "Penelitian / pendidikan",
  NILAI_GUNA_KHUSUS: "Nilai guna khusus",
  PERMINTAAN_PASIEN: "Permintaan pasien / keluarga",
  LAINNYA: "Lainnya",
};
export const LABEL_KEPERLUAN: Record<string, string> = { PELAYANAN: "Pelayanan pasien", PENELITIAN: "Penelitian", HUKUM: "Keperluan hukum", AUDIT_KLAIM: "Audit / verifikasi klaim", LAINNYA: "Lainnya" };
export const LABEL_METODE: Record<string, string> = {
  PENANDAAN_ELEKTRONIK: "Penandaan & penghapusan elektronik (sesuai berita acara)",
  PENCACAHAN: "Pencacahan (shredder)",
  PEMBAKARAN: "Pembakaran (insinerator)",
  PENGHANCURAN_KIMIA: "Penghancuran kimiawi / pembuburan",
};
export const METODE_MEDIA: Record<Media, string[]> = { ELEKTRONIK: ["PENANDAAN_ELEKTRONIK"], KERTAS: ["PENCACAHAN", "PEMBAKARAN", "PENGHANCURAN_KIMIA"] };
export const TAHAP: Record<Kandidat["tahap"], { label: string; tone: Tone }> = { AKTIF: { label: "Aktif", tone: "success" }, INAKTIF: { label: "Inaktif", tone: "warning" }, JATUH_TEMPO: { label: "Jatuh tempo", tone: "danger" } };

export const rmKeys = { all: ["retensi-rm"] as const };

export function useRingkasan() {
  return useQuery({ queryKey: [...rmKeys.all, "ringkasan"], queryFn: () => api.get<Ringkasan>("/retensi-rm/ringkasan") });
}
export function useAturan() {
  return useQuery({ queryKey: [...rmKeys.all, "aturan"], queryFn: () => api.get<Aturan[]>("/retensi-rm/aturan") });
}
export function useJatuhTempo(p: { media: string; tahap: string; q?: string; page: string }) {
  return useQuery({
    queryKey: [...rmKeys.all, "jatuh-tempo", p],
    queryFn: async ({ signal }) => {
      const r = await api.list<never>("/retensi-rm/jatuh-tempo", { media: p.media, tahap: p.tahap, q: p.q || undefined, page: p.page }, signal);
      return { ...(r.data as unknown as { aturan: Aturan; rows: Kandidat[] }), meta: r.meta };
    },
    placeholderData: keepPreviousData,
  });
}
export function useUsulanList(status?: string) {
  return useQuery({ queryKey: [...rmKeys.all, "usulan", status], queryFn: () => api.get<Usulan[]>("/retensi-rm/pemusnahan", { status: status || undefined }) });
}
export function useUsulan(id: number | null) {
  return useQuery({ queryKey: [...rmKeys.all, "usulan-detail", id], queryFn: () => api.get<Usulan>(`/retensi-rm/pemusnahan/${id}`), enabled: Boolean(id) });
}
export function usePelestarian() {
  return useQuery({ queryKey: [...rmKeys.all, "pelestarian"], queryFn: () => api.get<Pelestarian[]>("/retensi-rm/pelestarian") });
}
export function useBerkasList(p: { q?: string; status?: string }) {
  return useQuery({ queryKey: [...rmKeys.all, "berkas", p], queryFn: ({ signal }) => api.get<Berkas[]>("/retensi-rm/berkas", { q: p.q || undefined, status: p.status || undefined }, signal), placeholderData: keepPreviousData });
}
export function usePeminjamanList(p: { status?: string; terlambat?: string; q?: string }) {
  return useQuery({
    queryKey: [...rmKeys.all, "peminjaman", p],
    queryFn: ({ signal }) => api.get<Peminjaman[]>("/retensi-rm/peminjaman", { status: p.status || undefined, terlambat: p.terlambat || undefined, q: p.q || undefined }, signal),
    placeholderData: keepPreviousData,
  });
}
export function usePeminjaman(id: number) {
  return useQuery({ queryKey: [...rmKeys.all, "peminjaman-detail", id], queryFn: () => api.get<Peminjaman>(`/retensi-rm/peminjaman/${id}`) });
}

/** Mutasi generik — menyegarkan seluruh cache modul. */
export function useRmAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: rmKeys.all }),
  });
}
