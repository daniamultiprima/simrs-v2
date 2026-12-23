/**
 * API PELINDUNGAN DATA PRIBADI — /api/v1/pelindungan-data  (UU 27/2022 + PP 33/2026, berlaku 16-01-2027)
 * ROPA, prosesor/PKS, DPIA, insiden & notifikasi 3×24 jam, tiket hak subjek data & salinan RM.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { parseDate } from "@/lib/format";
import type { Tone } from "@/components/ui/badge";

export type Sla = { tahap: "VERIFIKASI" | "LAYANAN"; tenggat: string; sisa_menit: number; level: 0 | 1 | 2 } | null;
export type Ringkasan = {
  permintaan: { terbuka: number; lewat: number; mendekati: number; selesai_30: number };
  insiden: { terbuka: number; belum_notifikasi: number; notifikasi_lewat: number };
  prosesor: { aktif: number; tanpa_klausul: number; kedaluwarsa: number; segera_berakhir: number };
  dpia: { menunggu_dpo: number; disetujui: number };
  ropa: { aktif: number; draf: number; dpia_kurang: number; perlu_tinjau: number };
  dpo_terisi: boolean;
  berlaku_pp: string;
};
export type PengaturanPdp = {
  dpo_nama: string; dpo_jabatan: string; dpo_email: string; dpo_telepon: string; dpo_alamat: string;
  kebijakan_privasi: string; kebijakan_versi: string; sla_jam: Record<JenisPermintaan, number>; jam_verifikasi: number; ambang_eskalasi_persen: number;
  biaya_salinan_aktif: boolean; biaya_salinan_per_dokumen: number; biaya_salinan_maks: number; lembaga_nama: string; lembaga_kontak: string;
};
export type Opsi = { integrasi: { kode: string; nama: string; aktif: number }[]; consent_template: { kode: string; nama: string; jenis: string }[]; pemicu_dpia: Record<string, string> };

export type DasarPemrosesan = "PERSETUJUAN" | "KONTRAK" | "KEWAJIBAN_HUKUM" | "KEPENTINGAN_VITAL" | "TUGAS_PUBLIK" | "KEPENTINGAN_SAH";
export type Ropa = {
  id: number; kode: string; nama: string; unit_pemilik: string | null; tujuan: string; dasar_pemrosesan: DasarPemrosesan; dasar_hukum: string | null;
  consent_template_kode: string | null; kategori_subjek: string[] | null; kategori_data: string[] | null; data_spesifik: number; data_anak: number;
  sumber_data: string | null; sistem: string | null; penerima: string | null; transfer_luar_negeri: number; negara_tujuan: string | null; retensi: string | null;
  langkah_keamanan: string | null; perlu_dpia: number; status: "DRAF" | "AKTIF" | "DIHENTIKAN"; ditinjau_at: string | null; tinjau_berikut: string | null;
  prosesor_nama?: string | null; dpia_status?: string | null; prosesor?: { id: number; nama: string; jenis: string; status: string }[]; dpia?: { id: number; no_dpia: string; versi: number; status: string; tingkat: string | null }[];
};
export type Prosesor = {
  id: number; nama: string; jenis: string; layanan: string; kode_integrasi: string | null; kategori_data: string[] | null; lokasi_data: string; negara: string | null;
  no_pks: string | null; tanggal_pks: string | null; berlaku_sampai: string | null; klausul_pdp: number; klausul_notifikasi_insiden: number; klausul_audit: number;
  kontak_nama: string | null; kontak_email: string | null; kontak_telepon: string | null; status: "AKTIF" | "BERAKHIR" | "DIHENTIKAN"; catatan: string | null;
  sisa_hari: number | null; jumlah_ropa: number; jumlah_dokumen: number;
};
export type Risiko = { risiko: string; kemungkinan: number; dampak: number; mitigasi?: string | null; kemungkinan_residu?: number | null; dampak_residu?: number | null };
export type Dpia = {
  id: number; no_dpia: string; grup_id: number | null; versi: number; judul: string; ropa_id: number | null; ropa_kode: string | null; ropa_nama: string | null;
  pemicu: string[] | null; deskripsi: string; kebutuhan: string | null; risiko: Risiko[] | null; skor_tertinggi: number | null; tingkat: TingkatRisiko | null;
  status: "DRAF" | "DIAJUKAN" | "DISETUJUI" | "PERLU_REVISI" | "DIGANTI"; saran_dpo: string | null; diajukan_at: string | null; diputus_at: string | null;
  diputus_nama: string | null; dibuat_nama: string | null; created_by: number; tinjau_berikut: string | null; created_at: string;
  riwayat?: { id: number; no_dpia: string; versi: number; status: string; tingkat: string | null; diputus_at: string | null; created_at: string }[];
};
export type TingkatRisiko = "RENDAH" | "SEDANG" | "TINGGI" | "SANGAT_TINGGI";
export type Insiden = {
  id: number; no_insiden: string; judul: string; jenis: string; sumber_temuan: string; waktu_kejadian: string | null; waktu_diketahui: string; waktu_dipastikan: string | null;
  kronologi: string; kategori_data: string[] | null; data_spesifik: number; jumlah_subjek: number | null; dampak: string | null; tingkat: "RENDAH" | "SEDANG" | "TINGGI" | "KRITIS";
  prosesor_id: number | null; prosesor_nama: string | null; penahanan: string | null; pemulihan: string | null;
  status: "INVESTIGASI" | "DIPASTIKAN" | "DITANGANI" | "DITUTUP" | "BUKAN_INSIDEN"; wajib_notifikasi: number; alasan_tanpa_notifikasi: string | null;
  tenggat_notifikasi_at: string | null; notif_subjek_at: string | null; notif_subjek_cara: string | null; notif_lembaga_at: string | null; notif_lembaga_ref: string | null;
  lapor_bssn_at: string | null; pelajaran: string | null; ditutup_at: string | null; dibuat_nama: string | null; jumlah_bukti: number; created_at: string;
};
export type JenisPermintaan = "AKSES" | "SALINAN_RM" | "KOREKSI" | "PENGHAPUSAN" | "KEBERATAN" | "PENARIKAN_PERSETUJUAN" | "PEMBATASAN";
export type StatusPermintaan = "BARU" | "DIVERIFIKASI" | "DIPROSES" | "MENUNGGU_PEMOHON" | "SELESAI" | "DITOLAK" | "DIBATALKAN";
export type Permintaan = {
  id: number; no_tiket: string; jenis: JenisPermintaan; sumber: string; pasien_id: number | null; no_rm: string | null; pasien_nama: string | null; pasien_tanggal_lahir: string | null;
  pemohon_nama: string; pemohon_hubungan: string; pemohon_identitas_jenis: string | null; pemohon_identitas_no: string | null; pemohon_hp: string | null; pemohon_email: string | null;
  uraian: string; rincian: Record<string, unknown> | null; status: StatusPermintaan; diterima_at: string; tenggat_verifikasi_at: string; terverifikasi_at: string | null;
  verifikator_nama: string | null; metode_verifikasi: string | null; otorisasi: string | null; consent_id: number | null; sla_jam: number; tenggat_at: string | null;
  eskalasi_level: number; pic_nama: string | null; keputusan: string | null; hasil: string | null; dasar_penolakan: string | null; selesai_at: string | null; penyelesai_nama: string | null;
  sla: Sla;
  log?: { id: number; aksi: string; catatan: string | null; created_at: string; pengguna_nama: string | null }[];
  rilis?: Rilis | null;
  consent?: { id: number; judul: string; jenis: string; status: string; ditandatangani_at: string | null; data: Record<string, unknown> | null } | null;
};
export type DokumenRilis = { jenis: string; kunjungan_id?: number | null; keterangan?: string | null };
export type Rilis = {
  id: number; dokumen: DokumenRilis[]; periode_dari: string | null; periode_sampai: string | null; redaksi: string | null; watermark: string; jumlah_halaman: number | null;
  biaya: number; biaya_lunas: number; no_kuitansi: string | null; status: "DISIAPKAN" | "DISETUJUI" | "DISERAHKAN"; disiapkan_nama: string | null; disiapkan_at: string | null; disiapkan_by: number | null;
  disetujui_nama: string | null; disetujui_at: string | null; catatan_persetujuan: string | null;
  serah?: { id: number; metode: string; penerima_nama: string; penerima_hubungan: string | null; penerima_identitas_no: string | null; diserahkan_at: string; hash_berkas: string | null; no_resi: string | null; catatan: string | null; petugas_nama: string | null }[];
};
export type Retensi = { kunjungan_terakhir: string | null; boleh_hapus_rm: boolean; tanggal_boleh: string | null; alasan: string };

// ---- Label -------------------------------------------------------------------------
export const LABEL_DASAR: Record<DasarPemrosesan, string> = {
  PERSETUJUAN: "Persetujuan subjek data",
  KONTRAK: "Pemenuhan perjanjian",
  KEWAJIBAN_HUKUM: "Kewajiban hukum",
  KEPENTINGAN_VITAL: "Kepentingan vital subjek data",
  TUGAS_PUBLIK: "Tugas kepentingan umum / kewenangan",
  KEPENTINGAN_SAH: "Kepentingan yang sah",
};
export const LABEL_JENIS_PROSESOR: Record<string, string> = {
  VENDOR_SIMRS: "Vendor / pengembang SIMRS", PAYMENT_GATEWAY: "Payment gateway", PESAN_WA_SMS_EMAIL: "Gateway WA / SMS / email", CLOUD_HOSTING: "Cloud / hosting / data center",
  LAB_RUJUKAN: "Laboratorium rujukan", ASURANSI_TPA: "Asuransi / TPA", ARSIP_DOKUMEN: "Arsip / pemindaian dokumen", LAINNYA: "Lainnya",
};
export const LABEL_JENIS: Record<JenisPermintaan, string> = {
  AKSES: "Akses / informasi pemrosesan",
  SALINAN_RM: "Salinan rekam medis",
  KOREKSI: "Koreksi / pemutakhiran data",
  PENGHAPUSAN: "Penghapusan data",
  KEBERATAN: "Keberatan atas pemrosesan",
  PENARIKAN_PERSETUJUAN: "Penarikan persetujuan",
  PEMBATASAN: "Penundaan / pembatasan pemrosesan",
};
export const LABEL_HUBUNGAN: Record<string, string> = {
  DIRI_SENDIRI: "Pasien sendiri", ORANG_TUA_WALI: "Orang tua / wali", SUAMI_ISTRI: "Suami / istri", ANAK: "Anak", AHLI_WARIS: "Ahli waris", KUASA: "Penerima kuasa",
  PENJAMIN: "Penjamin / asuransi", PENEGAK_HUKUM: "Aparat penegak hukum", PENGADILAN: "Pengadilan", LAINNYA: "Lainnya",
};
export const LABEL_OTORISASI: Record<string, string> = {
  TIDAK_PERLU: "Tidak perlu (pasien sendiri / wali pasien anak)", SURAT_KUASA: "Surat kuasa", PERSETUJUAN_UMUM: "Persetujuan umum pasien (consent)",
  PENETAPAN_PENGADILAN: "Penetapan / perintah pengadilan", PERMINTAAN_RESMI_APH: "Permintaan resmi aparat penegak hukum",
  PERSETUJUAN_PASIEN_PENJAMIN: "Persetujuan pasien untuk penjamin", DOKUMEN_AHLI_WARIS: "Dokumen ahli waris / hubungan keluarga",
};
export const OTORISASI_SAH: Record<string, string[]> = {
  DIRI_SENDIRI: ["TIDAK_PERLU"], ORANG_TUA_WALI: ["TIDAK_PERLU", "SURAT_KUASA", "DOKUMEN_AHLI_WARIS", "PERSETUJUAN_UMUM"], SUAMI_ISTRI: ["SURAT_KUASA", "PERSETUJUAN_UMUM"],
  ANAK: ["SURAT_KUASA", "PERSETUJUAN_UMUM"], AHLI_WARIS: ["DOKUMEN_AHLI_WARIS"], KUASA: ["SURAT_KUASA"], PENJAMIN: ["PERSETUJUAN_PASIEN_PENJAMIN", "PERSETUJUAN_UMUM"],
  PENEGAK_HUKUM: ["PERMINTAAN_RESMI_APH", "PENETAPAN_PENGADILAN"], PENGADILAN: ["PENETAPAN_PENGADILAN"], LAINNYA: ["SURAT_KUASA", "PENETAPAN_PENGADILAN"],
};
export const LABEL_DOKUMEN_RM: Record<string, string> = {
  RESUME_MEDIS: "Resume medis", RINGKASAN_PULANG: "Ringkasan pulang", HASIL_LAB: "Hasil laboratorium", HASIL_RADIOLOGI: "Hasil radiologi", CPPT: "CPPT",
  LAPORAN_OPERASI: "Laporan operasi", RESEP: "Resep", SURAT_KETERANGAN: "Surat keterangan", CONSENT: "Persetujuan tindakan", LAINNYA: "Lainnya",
};
export const LABEL_METODE_SERAH: Record<string, string> = { AMBIL_LANGSUNG: "Diambil langsung", EMAIL_TERENKRIPSI: "Email (berkas terenkripsi)", PORTAL: "Portal pasien", POS_TERCATAT: "Pos tercatat", KURIR: "Kurir" };
export const LABEL_JENIS_INSIDEN: Record<string, string> = {
  AKSES_TIDAK_SAH: "Akses tidak sah", KEBOCORAN: "Kebocoran / pengungkapan", KEHILANGAN_PERANGKAT: "Kehilangan perangkat / media", RANSOMWARE_MALWARE: "Ransomware / malware",
  SALAH_KIRIM: "Salah kirim", PERUBAHAN_TIDAK_SAH: "Perubahan data tidak sah", KETIDAKTERSEDIAAN: "Data tidak tersedia / hilang", LAINNYA: "Lainnya",
};
export const LABEL_SUMBER_TEMUAN: Record<string, string> = {
  LOG_SISTEM: "Log sistem / pemantauan", LAPORAN_PETUGAS: "Laporan petugas", LAPORAN_PASIEN: "Laporan pasien", PROSESOR: "Pemberitahuan prosesor", AUDIT: "Audit", LAINNYA: "Lainnya",
};
export const LABEL_SUMBER_PERMINTAAN: Record<string, string> = { LOKET: "Loket", PORTAL: "Portal pasien", EMAIL: "Email", SURAT: "Surat", TELEPON: "Telepon" };
export const LABEL_KEPUTUSAN: Record<string, string> = {
  DIPENUHI: "Dipenuhi", DIPENUHI_SEBAGIAN: "Dipenuhi sebagian", DITOLAK_RETENSI: "Ditolak — masa retensi RM", DITOLAK_LAIN: "Ditolak — alasan lain",
};
export const STATUS_RILIS: Record<string, { label: string; tone: Tone }> = {
  DISIAPKAN: { label: "Disiapkan", tone: "warning" }, DISETUJUI: { label: "Disetujui", tone: "info" }, DISERAHKAN: { label: "Diserahkan", tone: "success" },
};
export const STATUS_PERMINTAAN: Record<StatusPermintaan, { label: string; tone: Tone }> = {
  BARU: { label: "Baru", tone: "info" }, DIVERIFIKASI: { label: "Diverifikasi", tone: "primary" as Tone }, DIPROSES: { label: "Diproses", tone: "warning" },
  MENUNGGU_PEMOHON: { label: "Menunggu pemohon", tone: "neutral" }, SELESAI: { label: "Selesai", tone: "success" }, DITOLAK: { label: "Ditolak", tone: "danger" }, DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};
export const STATUS_DPIA: Record<string, { label: string; tone: Tone }> = {
  DRAF: { label: "Draf", tone: "neutral" }, DIAJUKAN: { label: "Menunggu DPO", tone: "warning" }, DISETUJUI: { label: "Disetujui", tone: "success" }, PERLU_REVISI: { label: "Perlu revisi", tone: "danger" }, DIGANTI: { label: "Diganti versi baru", tone: "neutral" },
};
export const STATUS_INSIDEN: Record<string, { label: string; tone: Tone }> = {
  INVESTIGASI: { label: "Investigasi", tone: "warning" }, DIPASTIKAN: { label: "Dipastikan", tone: "danger" }, DITANGANI: { label: "Ditangani", tone: "info" }, DITUTUP: { label: "Ditutup", tone: "success" }, BUKAN_INSIDEN: { label: "Bukan insiden", tone: "neutral" },
};
export const STATUS_ROPA: Record<string, { label: string; tone: Tone }> = { DRAF: { label: "Draf", tone: "neutral" }, AKTIF: { label: "Aktif", tone: "success" }, DIHENTIKAN: { label: "Dihentikan", tone: "danger" } };
export const TINGKAT: Record<string, { label: string; tone: Tone }> = {
  RENDAH: { label: "Rendah", tone: "success" }, SEDANG: { label: "Sedang", tone: "warning" }, TINGGI: { label: "Tinggi", tone: "danger" }, SANGAT_TINGGI: { label: "Sangat tinggi", tone: "danger" }, KRITIS: { label: "Kritis", tone: "danger" },
};

/** Menit dari sekarang sampai `waktu` ("YYYY-MM-DD HH:mm:ss"); negatif = sudah lewat. */
export function menitMenuju(waktu: string | null | undefined, sekarang = Date.now()) {
  const d = parseDate(waktu);
  return d ? Math.floor((d.getTime() - sekarang) / 60_000) : null;
}

/** Jam dinding yang berdetak (untuk hitung mundur tenggat). */
export function useSekarang(intervalMs = 30_000) {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setT(Date.now()), intervalMs);
    return () => clearInterval(h);
  }, [intervalMs]);
  return t;
}

/** Teks sisa waktu SLA ("2 j 15 m lagi" / "lewat 3 j"). */
export function teksSisa(menit: number) {
  const m = Math.abs(menit);
  const h = Math.floor(m / 1440);
  const j = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  const t = h ? `${h} h ${j} j` : j ? `${j} j ${mm} m` : `${mm} m`;
  return menit < 0 ? `lewat ${t}` : `${t} lagi`;
}

// ---- Hook --------------------------------------------------------------------------
export const pdpKeys = { all: ["pdp"] as const };
export const useRingkasanPdp = () => useQuery({ queryKey: [...pdpKeys.all, "ringkasan"], queryFn: () => api.get<Ringkasan>("/pelindungan-data/ringkasan") });
export const usePengaturanPdp = () => useQuery({ queryKey: [...pdpKeys.all, "pengaturan"], queryFn: () => api.get<PengaturanPdp>("/pelindungan-data/pengaturan") });
export const useOpsiPdp = (enabled = true) => useQuery({ queryKey: [...pdpKeys.all, "opsi"], queryFn: () => api.get<Opsi>("/pelindungan-data/opsi"), staleTime: 10 * 60_000, enabled });
export const useRopaList = (p: { status?: string; q?: string } = {}) =>
  useQuery({ queryKey: [...pdpKeys.all, "ropa", p], queryFn: () => api.get<Ropa[]>("/pelindungan-data/ropa", { status: p.status || undefined, q: p.q || undefined }) });
export const useRopa = (id: number | null) => useQuery({ queryKey: [...pdpKeys.all, "ropa", id], queryFn: () => api.get<Ropa>(`/pelindungan-data/ropa/${id}`), enabled: Boolean(id) });
export const useProsesorList = () => useQuery({ queryKey: [...pdpKeys.all, "prosesor"], queryFn: () => api.list<Prosesor>("/pelindungan-data/prosesor", { limit: 100 }) });
export const useDpiaList = (semua = false) => useQuery({ queryKey: [...pdpKeys.all, "dpia", semua], queryFn: () => api.get<Dpia[]>("/pelindungan-data/dpia", { semua: semua ? 1 : undefined }) });
export const useDpia = (id: number | null) => useQuery({ queryKey: [...pdpKeys.all, "dpia-detail", id], queryFn: () => api.get<Dpia>(`/pelindungan-data/dpia/${id}`), enabled: Boolean(id) });
export const useInsidenList = (status?: string) => useQuery({ queryKey: [...pdpKeys.all, "insiden", status], queryFn: () => api.get<Insiden[]>("/pelindungan-data/insiden", { status: status || undefined }) });
export const useInsiden = (id: number | null) => useQuery({ queryKey: [...pdpKeys.all, "insiden-detail", id], queryFn: () => api.get<Insiden>(`/pelindungan-data/insiden/${id}`), enabled: Boolean(id) });
export const usePermintaanList = (p: { status?: string; jenis?: string; q?: string; terbuka?: string; lewat?: string }) =>
  useQuery({
    queryKey: [...pdpKeys.all, "permintaan", p],
    queryFn: ({ signal }) => api.get<Permintaan[]>("/pelindungan-data/permintaan", { status: p.status || undefined, jenis: p.jenis || undefined, q: p.q || undefined, terbuka: p.terbuka || undefined, lewat: p.lewat || undefined }, signal),
    refetchInterval: 60_000,
  });
export const usePermintaan = (id: number | null) => useQuery({ queryKey: [...pdpKeys.all, "permintaan-detail", id], queryFn: () => api.get<Permintaan>(`/pelindungan-data/permintaan/${id}`), enabled: Boolean(id) });
export const useRetensi = (id: number | null, enabled: boolean) => useQuery({ queryKey: [...pdpKeys.all, "retensi", id], queryFn: () => api.get<Retensi>(`/pelindungan-data/permintaan/${id}/retensi`), enabled: Boolean(id) && enabled });
export const useConsentPasien = (pasienId: number | null | undefined) =>
  useQuery({
    queryKey: [...pdpKeys.all, "consent", pasienId],
    queryFn: () => api.get<{ id: number; judul: string; jenis: string; keputusan: string; ditandatangani_at: string; pihak_informasi: string | null }[]>(`/pelindungan-data/pasien/${pasienId}/consent`),
    enabled: Boolean(pasienId),
  });
export const useKunjunganPasien = (pasienId: number | null | undefined) =>
  useQuery({
    queryKey: [...pdpKeys.all, "kunjungan", pasienId],
    queryFn: () => api.get<{ id: number; no_registrasi: string; jenis: string; waktu_daftar: string; unit_nama: string }[]>(`/pelindungan-data/pasien/${pasienId}/kunjungan`),
    enabled: Boolean(pasienId),
  });

/** Mutasi generik — menyegarkan seluruh cache modul. */
export function usePdpAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "put" | "patch" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: pdpKeys.all }),
  });
}
