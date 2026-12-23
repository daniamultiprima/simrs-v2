/**
 * API TANDA TANGAN ELEKTRONIK TERSERTIFIKASI — /api/v1/tte
 * PDF diunggah → penanda tangan memasukkan passphrase → PSrE (BSrE/…) → PDF bertanda tangan.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiMeta } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type JenisDok = "RESUME_MEDIS" | "RINGKASAN_PULANG" | "SURAT" | "HASIL_PENUNJANG" | "CONSENT" | "LAINNYA";
export type StatusDok = "MENUNGGU" | "PROSES" | "DITANDATANGANI" | "GAGAL" | "DIBATALKAN";
export type DokumenTte = {
  id: number;
  jenis: JenisDok;
  judul: string;
  pasien_id: number | null;
  pasien_nama: string | null;
  no_rm: string | null;
  no_registrasi: string | null;
  penandatangan_id: number;
  penandatangan_nama: string | null;
  pembuat_nama: string | null;
  provider: string | null;
  id_dokumen_psre: string | null;
  status: StatusDok;
  pesan: string | null;
  hash_asli: string;
  hash_ttd: string | null;
  ditandatangani_at: string | null;
  created_at: string;
};
export type PenandaTangan = { pengguna_id: number; nama: string; username: string; nik: string | null; provider: string; status_psre: string | null; dicek_at: string | null; aktif: number };
export type HasilVerifikasi = {
  hash: string;
  terdaftar: boolean;
  integrasi_aktif: boolean;
  dokumen: { id: number; judul: string; jenis: JenisDok; status: StatusDok; ditandatangani_at: string | null; provider: string | null; penandatangan_nama: string | null } | null;
  psre: { valid?: boolean; jumlah?: number; ringkasan?: string | null; penandatangan?: { nama: string | null; waktu: string | null; alasan: string | null }[]; galat?: string } | null;
};

export const LABEL_JENIS: Record<JenisDok, string> = {
  RESUME_MEDIS: "Resume medis",
  RINGKASAN_PULANG: "Ringkasan pulang",
  SURAT: "Surat keterangan",
  HASIL_PENUNJANG: "Hasil penunjang",
  CONSENT: "Persetujuan tindakan",
  LAINNYA: "Lainnya",
};
export const STATUS_DOK: Record<StatusDok, { label: string; tone: Tone }> = {
  MENUNGGU: { label: "Menunggu TTE", tone: "warning" },
  PROSES: { label: "Sedang diproses PSrE", tone: "info" },
  DITANDATANGANI: { label: "Ditandatangani", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};

export const tteKeys = { all: ["tte"] as const, list: (p: Record<string, unknown>) => ["tte", "list", p] as const, signer: ["tte", "signer"] as const };

export function useDokumenTte(p: { status?: string; saya?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: tteKeys.list(p),
    queryFn: async ({ signal }) => {
      const r = await api.list<DokumenTte>("/tte/dokumen", { status: p.status || undefined, saya: p.saya || undefined, q: p.q || undefined, page: p.page ?? 1 }, signal);
      return { rows: r.data, meta: r.meta as ApiMeta };
    },
    placeholderData: keepPreviousData,
  });
}
export function usePenandaTangan(enabled = true) {
  return useQuery({ queryKey: tteKeys.signer, queryFn: () => api.get<PenandaTangan[]>("/tte/penanda-tangan"), enabled });
}
export function useTteAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put"; path: string; body?: unknown }) =>
      body instanceof FormData ? api.upload<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: tteKeys.all }),
  });
}
