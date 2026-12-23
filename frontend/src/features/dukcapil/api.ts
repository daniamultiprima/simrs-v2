/**
 * API IDENTITAS KEPENDUDUKAN (Dukcapil) — N3-12: verifikasi wajah, pembaca KTP-el (agen lokal), QR IKD.
 *   GET  /dukcapil/klien                 konfigurasi aman untuk browser (tanpa rahasia)
 *   POST /dukcapil/wajah/verifikasi      verifikasi wajah (foto tidak disimpan kecuali dikonfigurasi)
 *   GET  /dukcapil/wajah/riwayat/:id     riwayat verifikasi wajah pasien
 *   POST /dukcapil/identitas/ektp|ikd    normalisasi hasil baca → isian form pasien
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type KlienDukcapil = {
  wajah: { aktif: boolean; ambang: number; simpan_foto_diizinkan: boolean; retensi_hari: number; maks_kb: number };
  ektp: { aktif: boolean; agen_url: string | null; batas_waktu_detik: number; pesan: string | null };
  ikd: { aktif: boolean; mode: "LOKAL" | "LAYANAN" };
};

export type HasilWajah = "COCOK" | "TIDAK_COCOK" | "TIDAK_DITEMUKAN" | "GAGAL";
export type VerifikasiWajah = { id: number; hasil: HasilWajah; skor: number | null; ambang: number; pesan: string | null; foto_disimpan: boolean; retensi_sampai: string | null; catatan?: string };
export type RiwayatWajah = {
  id: number;
  hasil: HasilWajah;
  skor: string | number | null;
  ambang: string | number;
  tujuan: string;
  persetujuan_oleh: "PASIEN" | "WALI";
  nama_wali: string | null;
  foto_disimpan: boolean;
  foto_tersedia: boolean;
  retensi_sampai: string | null;
  foto_dihapus_at: string | null;
  pesan: string | null;
  created_at: string;
  pengguna_nama: string | null;
};

/** Isian form pasien hasil baca identitas (kode referensi & kode kelurahan sudah dipetakan server). */
export type IsianIdentitas = Partial<{
  nik: string;
  nama: string;
  tempat_lahir: string;
  tanggal_lahir: string;
  jenis_kelamin: "L" | "P";
  golongan_darah: "A" | "B" | "AB" | "O";
  rhesus: "+" | "-" | "?";
  agama: string;
  status_kawin: string;
  pekerjaan: string;
  alamat: string;
  rt: string;
  rw: string;
  kelurahan_kode: string;
}>;
export type HasilBacaIdentitas = {
  data: IsianIdentitas;
  wilayah: { kelurahan: string | null; kecamatan: string | null; kabupaten: string | null; provinsi: string | null };
  peringatan: string[];
  sumber: "EKTP" | "IKD";
  terverifikasi: boolean;
};

export const LABEL_HASIL_WAJAH: Record<HasilWajah, { label: string; tone: Tone }> = {
  COCOK: { label: "Wajah cocok", tone: "success" },
  TIDAK_COCOK: { label: "Wajah tidak cocok", tone: "danger" },
  TIDAK_DITEMUKAN: { label: "NIK tidak ditemukan", tone: "warning" },
  GAGAL: { label: "Verifikasi gagal", tone: "neutral" },
};

export const TUJUAN_WAJAH = [
  { value: "PENDAFTARAN", label: "Pendaftaran / identifikasi pasien" },
  { value: "VERIFIKASI_ULANG", label: "Verifikasi ulang identitas" },
  { value: "KLAIM", label: "Persyaratan klaim penjamin" },
  { value: "LAINNYA", label: "Lainnya" },
];

export function useKlienDukcapil(enabled = true) {
  return useQuery({
    queryKey: ["dukcapil", "klien"],
    queryFn: ({ signal }) => api.get<KlienDukcapil>("/dukcapil/klien", undefined, signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useRiwayatWajah(pasienId: number, enabled = true) {
  return useQuery({
    queryKey: ["pasien", "dukcapil-wajah", pasienId],
    queryFn: ({ signal }) => api.get<RiwayatWajah[]>(`/dukcapil/wajah/riwayat/${pasienId}`, undefined, signal),
    enabled,
    retry: false,
  });
}

export type BodyVerifikasiWajah = {
  pasien_id?: number;
  nik?: string;
  foto: string;
  persetujuan: boolean;
  persetujuan_oleh: "PASIEN" | "WALI";
  nama_wali?: string | null;
  tujuan: string;
  simpan_foto: boolean;
  dasar_penyimpanan?: string | null;
};

export function useVerifikasiWajah() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BodyVerifikasiWajah) => api.post<VerifikasiWajah>("/dukcapil/wajah/verifikasi", body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pasien", "dukcapil-wajah"] }),
  });
}

export function useHapusFotoWajah() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, alasan }: { id: number; alasan: string }) => api.delete<{ id: number }>(`/dukcapil/wajah/${id}/foto`, { alasan }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pasien", "dukcapil-wajah"] }),
  });
}
