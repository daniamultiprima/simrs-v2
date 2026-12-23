/**
 * Tipe & hook modul Klaim JKN.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type StatusKlaim = "DRAFT" | "KODING" | "SIAP" | "GROUPED" | "FINAL" | "TERKIRIM" | "LAYAK" | "PENDING" | "DISPUTE" | "TIDAK_LAYAK" | "DIBAYAR";

export const STATUS_KLAIM: { value: StatusKlaim; label: string; tone: "neutral" | "primary" | "info" | "warning" | "success" | "danger" | "accent" }[] = [
  { value: "DRAFT", label: "Belum dikoding", tone: "neutral" },
  { value: "KODING", label: "Koding", tone: "info" },
  { value: "SIAP", label: "Siap grouping", tone: "primary" },
  { value: "GROUPED", label: "Sudah grouping", tone: "primary" },
  { value: "FINAL", label: "Final", tone: "accent" },
  { value: "TERKIRIM", label: "Terkirim", tone: "info" },
  { value: "PENDING", label: "Pending", tone: "warning" },
  { value: "DISPUTE", label: "Dispute", tone: "warning" },
  { value: "LAYAK", label: "Layak", tone: "success" },
  { value: "TIDAK_LAYAK", label: "Tidak layak", tone: "danger" },
  { value: "DIBAYAR", label: "Dibayar", tone: "success" },
];
export const statusInfo = (s: string) => STATUS_KLAIM.find((x) => x.value === s) ?? { value: s, label: s, tone: "neutral" as const };

export type KlaimRow = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: "RJ" | "IGD" | "RI";
  no_sep: string | null;
  waktu_daftar: string;
  waktu_selesai: string | null;
  no_rm: string;
  pasien_nama: string;
  unit_nama: string;
  klaim_id: number | null;
  status: StatusKlaim;
  tarif_rs: number | null;
  tarif_klaim: number | null;
  kode_grup: string | null;
  severity: string | null;
  diagnosa_primer: string | null;
};

export type AuditItem = { kode: string; severity: "error" | "peringatan"; ok: boolean; pesan: string; detail?: unknown };
export type KlaimDetail = {
  klaim: { id: number; status: StatusKlaim; no_sep: string | null; tarif_rs: number; tarif_klaim: number | null; kode_grup: string | null; deskripsi_grup: string | null; severity: string | null; catatan_verifikator: string | null; tgl_kirim: string | null; tgl_bayar: string | null; nominal_disetujui: number | null; nominal_dibayar: number | null };
  kunjungan: { id: number; no_registrasi: string; jenis: string; no_rm: string; pasien_nama: string; tanggal_lahir: string; jenis_kelamin: string; no_bpjs: string | null; no_kartu: string | null; unit_nama: string; dokter_nama: string | null; kelas_nama: string | null; waktu_daftar: string; waktu_selesai: string | null; cara_pulang: string | null };
  koding: { diagnosa: { kode: string; tipe: string; nama: string | null }[]; prosedur: { kode: string; nama: string | null }[]; sumber: "KODER" | "RME" };
  audit: { hasil: AuditItem[]; error: number; peringatan: number; lolos: boolean };
  riwayat: { id: number; dari_status: string | null; ke_status: string; catatan: string | null; pengguna_nama: string | null; created_at: string }[];
  tagihan: { sumber: string; subtotal: number }[];
  transisi: StatusKlaim[];
};

export type KlaimListMeta = { page: number; limit: number; total: number; totalPages: number; rekap: { status: StatusKlaim; n: number; nilai: number }[] };

export function useKlaimList(params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: ["klaim", "list", params],
    queryFn: ({ signal }) => api.list<KlaimRow>("/klaim", params, signal) as Promise<{ data: KlaimRow[]; meta: KlaimListMeta }>,
    placeholderData: keepPreviousData,
  });
}

export function useKlaimDetail(kunjunganId: number) {
  return useQuery({ queryKey: ["klaim", "detail", kunjunganId], queryFn: () => api.get<KlaimDetail>(`/klaim/${kunjunganId}`) });
}

// =============================================================================
// KLAIM ELEKTRONIK JKN — /api/v1/klaim-elektronik
// (P1-01 berkas E-Klaim, P1-02 TTE resume, P2-06 selisih naik kelas)
// =============================================================================
export const FILE_CLASS = ["resume_medis", "ruang_rawat", "laboratorium", "radiologi", "penunjang_lain", "resep_obat", "tagihan", "kartu_identitas", "dokumen_kipi", "bebas_biaya", "surat_kematian", "lain_lain"] as const;
export const LABEL_FILE_CLASS: Record<string, string> = {
  resume_medis: "Resume medis",
  ruang_rawat: "Ruang rawat",
  laboratorium: "Laboratorium",
  radiologi: "Radiologi",
  penunjang_lain: "Penunjang lain",
  resep_obat: "Resep obat",
  tagihan: "Tagihan",
  kartu_identitas: "Kartu identitas",
  dokumen_kipi: "Dokumen KIPI",
  bebas_biaya: "Bebas biaya",
  surat_kematian: "Surat kematian",
  lain_lain: "Lain-lain",
};
export const labelFileClass = (c: string) => LABEL_FILE_CLASS[c] ?? c;

type Nada = "neutral" | "primary" | "info" | "warning" | "success" | "danger";

export type StatusBerkas = "SIAP" | "MENGUNGGAH" | "TERUNGGAH" | "GAGAL" | "DIGANTI" | "DIHAPUS";
export const STATUS_BERKAS: Record<StatusBerkas, { label: string; tone: Nada }> = {
  SIAP: { label: "Siap unggah", tone: "primary" },
  MENGUNGGAH: { label: "Mengunggah", tone: "info" },
  TERUNGGAH: { label: "Terunggah", tone: "success" },
  GAGAL: { label: "Gagal unggah", tone: "danger" },
  DIGANTI: { label: "Diganti", tone: "neutral" },
  DIHAPUS: { label: "Dihapus", tone: "neutral" },
};
export const SUMBER_BERKAS: Record<string, string> = { OTOMATIS: "Dibangkitkan", UNGGAH: "Unggahan", TTE: "Ber-TTE" };

export type BerkasKlaim = {
  id: number;
  jenis: string;
  file_class: string;
  sumber: "OTOMATIS" | "UNGGAH" | "TTE";
  judul: string;
  nama_berkas: string;
  status: StatusBerkas;
  eklaim_file_id: string | null;
  upload_dc_bpjs: 0 | 1 | null;
  pesan: string | null;
  percobaan: number;
  coba_lagi_at: string | null;
  terunggah_at: string | null;
  ukuran: number;
  hash: string;
  tte_dokumen_id: number | null;
  created_at: string;
  pembuat_nama: string | null;
};

export type StatusTte = "MENUNGGU" | "PROSES" | "DITANDATANGANI" | "GAGAL" | "DIBATALKAN";
export const STATUS_TTE: Record<string, { label: string; tone: Nada }> = {
  MENUNGGU: { label: "Menunggu TTE DPJP", tone: "warning" },
  PROSES: { label: "Diproses PSrE", tone: "info" },
  DITANDATANGANI: { label: "Ber-TTE", tone: "success" },
  GAGAL: { label: "TTE gagal", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};

export type GerbangTte = "NONAKTIF" | "PERINGATAN" | "WAJIB_RI" | "WAJIB";
export type GerbangBerkas = "NONAKTIF" | "PERINGATAN" | "WAJIB";

export type BerkasKlaimInfo = {
  kunjungan: { id: number; jenis: "RJ" | "IGD" | "RI"; no_sep: string | null; no_registrasi: string; status: string };
  klaim_status: StatusKlaim;
  eklaim_aktif: boolean;
  boleh_unggah: boolean;
  boleh_ubah: boolean;
  status_bpjs: { kode: string | null; nama: string | null; dicek_at: string } | null;
  pengaturan: { gerbang_tte_resume: GerbangTte; gerbang_berkas: GerbangBerkas; unggah_otomatis: boolean };
  wajib: { file_class: string; ada: boolean; terunggah: boolean }[];
  lengkap: boolean;
  resume_tte: { id: number; judul: string; status: StatusTte; penandatangan_id: number | null; lampiran_ttd_id: number | null; ditandatangani_at: string | null; provider: string | null } | null;
  berkas: BerkasKlaim[];
  riwayat: BerkasKlaim[];
};

export type HasilBangkitkan = { jenis: string; hasil: "BARU" | "SAMA" | "TIDAK_ADA_DATA"; id?: number }[];
export type HasilKirim = { jumlah: number; berhasil: number; hasil: { id: number; file_class: string; status: StatusBerkas; pesan?: string; file_id?: string | null }[] };
export type HasilSinkron = {
  eklaim: { file_id: string; file_name: string; file_class: string; file_size: number | null; upload_dc_bpjs: boolean; dc_pesan: string | null; dikenal: boolean }[];
  tidak_ditemukan: number[];
};
export type StatusKlaimBpjs = { kode: string | null; nama: string | null };

export type JenisBerkasOpsi = { jenis: string; file_class: string; nama: string; berkas: string };
export type PengaturanKlaimElektronik = {
  gerbang_tte_resume: GerbangTte;
  gerbang_berkas: GerbangBerkas;
  berkas_wajib: string[];
  unggah_otomatis: boolean;
  sertakan_sep: boolean;
  naik_kelas_pct_vip: number;
};

export type WorklistBerkasRow = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: "RJ" | "IGD" | "RI";
  no_sep: string | null;
  waktu_selesai: string | null;
  no_rm: string;
  pasien_nama: string;
  klaim_status: StatusKlaim;
  eklaim_status_nama: string | null;
  jml_berkas: number;
  jml_terunggah: number;
  jml_gagal: number;
  coba_lagi_at: string | null;
  tte_status: StatusTte | null;
};
export type RingkasBerkas = Record<string, { berkas: number; terunggah: number; gagal: number; tte: StatusTte | null }>;

export type TteResumeInfo = {
  kunjungan: { id: number; jenis: string; status: string; dokter_nama: string | null };
  resume_ada: boolean;
  dpjp: { pengguna_id: number | null; terdaftar_tte: boolean; status_psre: string | null };
  saya_dpjp: boolean;
  dokumen: { id: number; judul: string; status: StatusTte; ditandatangani_at: string | null; provider: string | null } | null;
};

export type KelasNaik = "kelas_1" | "kelas_2" | "vip" | "vvip";
export type PayorNaik = "peserta" | "pemberi_kerja" | "asuransi_tambahan";
export const LABEL_KELAS_NAIK: Record<string, string> = { kelas_1: "Kelas 1", kelas_2: "Kelas 2", kelas_3: "Kelas 3", vip: "VIP (di atas kelas 1)", vvip: "VVIP" };
export const LABEL_PAYOR: Record<PayorNaik, string> = { peserta: "Peserta (pribadi)", pemberi_kerja: "Pemberi kerja", asuransi_tambahan: "Asuransi kesehatan tambahan" };
export type NaikKelasInfo = {
  berlaku: boolean;
  kunjungan: { id: number; jenis: string; no_sep: string | null; penjamin_jenis: string };
  hak_kelas: string | null;
  hak_kelas_nama: string | null;
  /** jnsPeserta dari respons SEP (PBI/Pemda/PHK tidak boleh naik kelas). */
  jenis_peserta?: string | null;
  boleh_naik_kelas?: boolean;
  riwayat_kelas: { kelas: string; kelas_eklaim: string | null; masuk_at: string; keluar_at: string | null }[];
  saran: { naik_kelas: KelasNaik | null; los: number | null; payor: PayorNaik; pct: number; sumber: "SEP" | "BED" | null };
  tersimpan: {
    status_klaim: StatusKlaim;
    naik_kelas: KelasNaik | null;
    los: number | null;
    payor: PayorNaik | null;
    pct: number | null;
    selisih: number | null;
    sumber: "EKLAIM" | "HITUNG" | null;
    /** Persetujuan tertulis naik kelas (Permenkes 3/2023 Ps. 48 ayat 9–10). */
    persetujuan_nama?: string | null;
    persetujuan_at?: string | null;
  } | null;
  tarif_per_kelas: Record<string, number> | null;
  add_payment_amt: number | null;
  hitung: { boleh: boolean; naik: boolean; selisih: number | null; rumus: string; alasan?: string; sumber: "EKLAIM" | "HITUNG" | null };
  tagihan: { id: number; no_tagihan: string; status: string; total: number; diskon: number; ditanggung: number; dibayar: number } | null;
  batas: { pct_vip: number; rj_eksekutif: number };
  rj_eksekutif: boolean;
};
export type HasilSimpanNaikKelas = { status_klaim: StatusKlaim; perlu_grouping_ulang: boolean; pct: number | null; boleh: boolean; naik: boolean; selisih: number | null; rumus: string; alasan?: string };
export type HasilTerapkanNaikKelas = { tagihan_id: number; total: number; diskon: number; ditanggung: number; selisih: number; dibayar_pasien: number };

/** Kunci cache: semua di bawah ["klaim"] → invalidasi ["klaim"] ikut menyegarkan audit pra-kirim. */
export const klaimElKeys = {
  pengaturan: ["klaim", "elektronik", "pengaturan"] as const,
  worklist: (p: Record<string, unknown>) => ["klaim", "elektronik", "worklist", p] as const,
  ringkas: (ids: number[]) => ["klaim", "elektronik", "ringkas", ids] as const,
  berkas: (id: number) => ["klaim", "elektronik", "berkas", id] as const,
  tte: (id: number) => ["klaim", "elektronik", "tte", id] as const,
  naikKelas: (id: number) => ["klaim", "elektronik", "naik-kelas", id] as const,
};

export type PengaturanKlaimElektronikRespons = PengaturanKlaimElektronik & { _opsi: { file_class: string[]; jenis: JenisBerkasOpsi[] } };

export function usePengaturanKlaimElektronik(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: klaimElKeys.pengaturan,
    queryFn: () => api.get<PengaturanKlaimElektronikRespons>("/klaim-elektronik/pengaturan"),
    enabled: opts.enabled ?? true,
    staleTime: 5 * 60_000,
  });
}

export function useSimpanPengaturanKlaimElektronik() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: PengaturanKlaimElektronik) => api.put<PengaturanKlaimElektronik>("/klaim-elektronik/pengaturan", b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["klaim"] }),
  });
}

export function useWorklistBerkas(p: { status?: string; q?: string; page: number }) {
  return useQuery({
    queryKey: klaimElKeys.worklist(p),
    queryFn: ({ signal }) => api.list<WorklistBerkasRow>("/klaim-elektronik/worklist", p, signal),
    placeholderData: keepPreviousData,
  });
}

/** Ringkasan berkas & TTE untuk baris daftar klaim (maks. 200 id). */
export function useRingkasBerkas(ids: number[], opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: klaimElKeys.ringkas(ids),
    queryFn: ({ signal }) => api.get<RingkasBerkas>("/klaim-elektronik/ringkas", { ids: ids.slice(0, 200).join(",") }, signal),
    enabled: (opts.enabled ?? true) && ids.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useBerkasKlaim(kunjunganId: number) {
  return useQuery({ queryKey: klaimElKeys.berkas(kunjunganId), queryFn: ({ signal }) => api.get<BerkasKlaimInfo>(`/klaim-elektronik/${kunjunganId}/berkas`, undefined, signal), retry: false });
}

export function useTteResume(kunjunganId: number) {
  return useQuery({ queryKey: klaimElKeys.tte(kunjunganId), queryFn: ({ signal }) => api.get<TteResumeInfo>(`/klaim-elektronik/${kunjunganId}/tte-resume`, undefined, signal), retry: false });
}

export function useNaikKelas(kunjunganId: number) {
  return useQuery({ queryKey: klaimElKeys.naikKelas(kunjunganId), queryFn: ({ signal }) => api.get<NaikKelasInfo>(`/klaim-elektronik/${kunjunganId}/naik-kelas`, undefined, signal), retry: false });
}

type AksiKlaimEl = { method?: "POST" | "PUT" | "DELETE"; path: string; body?: unknown };

/** Mutasi klaim elektronik — setelah selesai (berhasil/gagal) seluruh cache klaim (termasuk audit) disegarkan. */
export function useKlaimElAksi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "POST", path, body }: AksiKlaimEl): Promise<unknown> =>
      method === "PUT" ? api.put(path, body) : method === "DELETE" ? api.delete(path) : api.post(path, body),
    onSettled: () => qc.invalidateQueries({ queryKey: ["klaim"] }),
  });
}

/** Unggah manual berkas pendukung (multipart: file, file_class, judul?). */
export function useUnggahBerkasKlaim(kunjunganId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (form: FormData) => api.upload<BerkasKlaim>(`/klaim-elektronik/${kunjunganId}/berkas/unggah`, form),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["klaim"] }),
  });
}
