/**
 * API ASESMEN KEAMANAN — /api/v1/asesmen-keamanan (self security assessment OWASP ASVS 4.0.3 L2,
 * uji penetrasi pihak ketiga & remediasi temuan — kriteria kredensialing FKRTL 2026).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type StatusCek = "MEMENUHI" | "SEBAGIAN" | "TIDAK_MEMENUHI";
export type HasilCek = { status: StatusCek; nilai: unknown; keterangan: string };
export type StatusButir = "BELUM" | "MEMENUHI" | "SEBAGIAN" | "TIDAK_MEMENUHI" | "TIDAK_BERLAKU";
export type Tingkat = "KRITIS" | "TINGGI" | "SEDANG" | "RENDAH" | "INFO";
export type StatusTemuan = "TERBUKA" | "DALAM_PERBAIKAN" | "SELESAI_DIPERBAIKI" | "DIVERIFIKASI" | "DITERIMA_RISIKO" | "BUKAN_TEMUAN";

export type RingkasanAsesmen = {
  asesmen_terakhir: { id: number; no_asesmen: string; judul: string; periode: string; status: string; skor: number | null; selesai_at: string | null } | null;
  temuan_terbuka: Partial<Record<Tingkat, number>>;
  temuan_lewat: number;
  pentest_terakhir: string | null;
  pentest_berikut: string | null;
};
export type Kontrol = {
  id: number; kode: string; sumber: "ASVS" | "KREDENSIALING" | "INTERNAL"; bab: string; judul: string; panduan_bukti: string | null; cek_otomatis: string | null;
  aktif: number; urutan: number; created_at: string;
};
export type Asesmen = {
  id: number; no_asesmen: string; judul: string; periode: string; status: "BERJALAN" | "SELESAI" | "BATAL"; penanggung_jawab: string | null; ringkasan: string | null;
  skor: number | null; dibuat_by: number | null; selesai_by: number | null; selesai_at: string | null; created_at: string; dibuat_nama: string | null; selesai_nama?: string | null;
};
export type HasilButir = {
  id: number; asesmen_id: number; kontrol_id: number; status: StatusButir; bukti: string | null; catatan: string | null; hasil_otomatis: HasilCek | null;
  dinilai_by: number | null; dinilai_at: string | null; kode: string; sumber: Kontrol["sumber"]; bab: string; judul: string; panduan_bukti: string | null; cek_otomatis: string | null;
  penilai_nama: string | null; jumlah_bukti: number;
};
export type AsesmenDetail = Asesmen & {
  hasil: HasilButir[];
  rekap: { total: number; belum: number; memenuhi: number; sebagian: number; tidak: number; tidak_berlaku: number; skor_sementara: number | null };
  temuan: { id: number; no_temuan: string; judul: string; tingkat: Tingkat; status: StatusTemuan; target_selesai: string | null }[];
};
export type JenisPentest = "PENTEST_EKSTERNAL" | "PENTEST_INTERNAL" | "VA_SCAN" | "AUDIT_KODE" | "REVIEW_KONFIGURASI";
export type StatusPentest = "TERJADWAL" | "BERLANGSUNG" | "LAPORAN_DITERIMA" | "SELESAI" | "BATAL";
export type Pentest = {
  id: number; no_pentest: string; jenis: JenisPentest; pelaksana: string; independen: number; lingkup: string; metodologi: string | null; jadwal_mulai: string; jadwal_selesai: string | null;
  status: StatusPentest; laporan_diterima_at: string | null; ringkasan: string | null; pentest_berikut: string | null; created_at: string; dibuat_nama: string | null;
  jumlah_temuan: number; temuan_terbuka: number; jumlah_dokumen: number;
};
export type Temuan = {
  id: number; no_temuan: string; pentest_id: number | null; asesmen_id: number | null; judul: string; deskripsi: string | null; tingkat: Tingkat; cvss: number | null;
  referensi: string | null; komponen: string | null; rekomendasi: string | null; status: StatusTemuan; pic: string | null; target_selesai: string | null;
  diperbaiki_at: string | null; diperbaiki_by: number | null; catatan_perbaikan: string | null; diverifikasi_by: number | null; diverifikasi_at: string | null;
  alasan_terima_risiko: string | null; risiko_disetujui_by: number | null; created_at: string; no_pentest: string | null; pelaksana: string | null; no_asesmen: string | null;
  verifikator_nama: string | null; penyetuju_risiko_nama: string | null; lewat_tenggat: number;
};

// ---- Label -------------------------------------------------------------------------
export const STATUS_BUTIR: Record<StatusButir, { label: string; tone: Tone }> = {
  BELUM: { label: "Belum dinilai", tone: "neutral" }, MEMENUHI: { label: "Memenuhi", tone: "success" }, SEBAGIAN: { label: "Sebagian", tone: "warning" },
  TIDAK_MEMENUHI: { label: "Tidak memenuhi", tone: "danger" }, TIDAK_BERLAKU: { label: "Tidak berlaku", tone: "info" },
};
export const STATUS_ASESMEN: Record<string, { label: string; tone: Tone }> = {
  BERJALAN: { label: "Berjalan", tone: "warning" }, SELESAI: { label: "Selesai", tone: "success" }, BATAL: { label: "Batal", tone: "neutral" },
};
export const TINGKAT_TEMUAN: Record<Tingkat, { label: string; tone: Tone }> = {
  KRITIS: { label: "Kritis", tone: "danger" }, TINGGI: { label: "Tinggi", tone: "danger" }, SEDANG: { label: "Sedang", tone: "warning" }, RENDAH: { label: "Rendah", tone: "info" }, INFO: { label: "Info", tone: "neutral" },
};
export const STATUS_TEMUAN: Record<StatusTemuan, { label: string; tone: Tone }> = {
  TERBUKA: { label: "Terbuka", tone: "danger" }, DALAM_PERBAIKAN: { label: "Dalam perbaikan", tone: "warning" }, SELESAI_DIPERBAIKI: { label: "Menunggu uji ulang", tone: "info" },
  DIVERIFIKASI: { label: "Terverifikasi", tone: "success" }, DITERIMA_RISIKO: { label: "Risiko diterima", tone: "neutral" }, BUKAN_TEMUAN: { label: "Bukan temuan", tone: "neutral" },
};
/** Transisi yang sah (cermin backend TRANSISI_TEMUAN). */
export const TRANSISI_TEMUAN: Record<StatusTemuan, StatusTemuan[]> = {
  TERBUKA: ["DALAM_PERBAIKAN", "SELESAI_DIPERBAIKI", "DITERIMA_RISIKO", "BUKAN_TEMUAN"],
  DALAM_PERBAIKAN: ["SELESAI_DIPERBAIKI", "DITERIMA_RISIKO", "TERBUKA"],
  SELESAI_DIPERBAIKI: ["DIVERIFIKASI", "DALAM_PERBAIKAN"],
  DITERIMA_RISIKO: ["TERBUKA"],
  DIVERIFIKASI: [],
  BUKAN_TEMUAN: [],
};
export const LABEL_AKSI_TEMUAN: Record<StatusTemuan, string> = {
  TERBUKA: "Buka kembali", DALAM_PERBAIKAN: "Mulai perbaikan", SELESAI_DIPERBAIKI: "Catat sudah diperbaiki", DIVERIFIKASI: "Verifikasi (uji ulang lulus)",
  DITERIMA_RISIKO: "Terima risiko", BUKAN_TEMUAN: "Bukan temuan (false positive)",
};
export const LABEL_JENIS_PENTEST: Record<JenisPentest, string> = {
  PENTEST_EKSTERNAL: "Pentest eksternal", PENTEST_INTERNAL: "Pentest internal", VA_SCAN: "Pemindaian kerentanan (VA)", AUDIT_KODE: "Audit kode sumber", REVIEW_KONFIGURASI: "Tinjauan konfigurasi",
};
export const STATUS_PENTEST: Record<StatusPentest, { label: string; tone: Tone }> = {
  TERJADWAL: { label: "Terjadwal", tone: "info" }, BERLANGSUNG: { label: "Berlangsung", tone: "warning" }, LAPORAN_DITERIMA: { label: "Laporan diterima", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" }, BATAL: { label: "Batal", tone: "neutral" },
};
export const LABEL_SUMBER: Record<Kontrol["sumber"], string> = { ASVS: "OWASP ASVS L2", KREDENSIALING: "Kredensialing FKRTL", INTERNAL: "Internal RS" };
/** Nama pemeriksaan otomatis (kolom ssa_kontrol.cek_otomatis). */
export const LABEL_CEK: Record<string, string> = {
  password_min: "Panjang minimal kata sandi", lockout: "Penguncian & rate limit login", logout_idle: "Logout otomatis saat idle", cookie_secure: "Cookie Secure (HTTPS)",
  admin_2fa: "2FA akun admin", audit_integritas: "Integritas rantai audit", ropa_aktif: "ROPA aktif", node_env: "Mode produksi", pentest_12_bulan: "Pentest independen ≤ 12 bulan",
  pks_pdp: "PKS prosesor memuat klausul PDP", dpo_terisi: "Kontak DPO", backup_terbaru: "Backup terbaru", snapshot_downtime: "Snapshot downtime",
  hash_password: "Hash kata sandi (bcrypt)", admin_ip: "Pembatasan IP akun admin", enkripsi_db: "Enkripsi at rest basis data", anomali_akses: "Deteksi anomali akses RM",
};
/** Tenggat remediasi bawaan (hari) — cermin backend TENGGAT_HARI. */
export const TENGGAT_HARI: Record<Tingkat, number | null> = { KRITIS: 7, TINGGI: 30, SEDANG: 90, RENDAH: 180, INFO: null };

// ---- Hook --------------------------------------------------------------------------
export const akKeys = { all: ["asesmen-keamanan"] as const };
export const useRingkasanAsesmen = () => useQuery({ queryKey: [...akKeys.all, "ringkasan"], queryFn: () => api.get<RingkasanAsesmen>("/asesmen-keamanan/ringkasan") });
export const useCekOtomatis = () => useQuery({ queryKey: [...akKeys.all, "cek"], queryFn: () => api.get<Record<string, HasilCek>>("/asesmen-keamanan/cek-otomatis"), staleTime: 60_000 });
export const useKontrol = () => useQuery({ queryKey: [...akKeys.all, "kontrol"], queryFn: () => api.get<Kontrol[]>("/asesmen-keamanan/kontrol") });
export const useAsesmenList = () => useQuery({ queryKey: [...akKeys.all, "asesmen"], queryFn: () => api.get<Asesmen[]>("/asesmen-keamanan/asesmen") });
export const useAsesmen = (id: number | null) => useQuery({ queryKey: [...akKeys.all, "asesmen-detail", id], queryFn: () => api.get<AsesmenDetail>(`/asesmen-keamanan/asesmen/${id}`), enabled: Boolean(id) });
export const usePentestList = () => useQuery({ queryKey: [...akKeys.all, "pentest"], queryFn: () => api.get<Pentest[]>("/asesmen-keamanan/pentest") });
export const useTemuanList = (p: { status?: string; tingkat?: string; pentest_id?: string; terbuka?: string }) =>
  useQuery({
    queryKey: [...akKeys.all, "temuan", p],
    queryFn: ({ signal }) => api.get<Temuan[]>("/asesmen-keamanan/temuan", { status: p.status || undefined, tingkat: p.tingkat || undefined, pentest_id: p.pentest_id || undefined, terbuka: p.terbuka || undefined }, signal),
  });

/** Mutasi generik — menyegarkan seluruh cache modul. */
export function useAsesmenAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: akKeys.all }),
  });
}
