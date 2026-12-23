/**
 * Hook data modul Kamar Operasi (backend: /api/v1/kamar-operasi).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type FaseChecklist = "sign_in" | "time_out" | "sign_out";
export type ChecklistDef = Record<FaseChecklist, { label: string; items: { key: string; label: string; wajib: boolean }[] }>;
export type ChecklistData = Partial<Record<FaseChecklist, { items: Record<string, boolean>; catatan: string | null; selesai: boolean; oleh_nama: string; waktu: string }>>;

export type PraOperasiDef = { key: string; label: string; wajib: boolean }[];
export type PraOperasiData = {
  items: Record<string, boolean>;
  puasa_mulai: string | null;
  catatan: string | null;
  selesai: boolean;
  disiapkan?: { oleh_id: number; oleh_nama: string; waktu: string };
  diterima?: { oleh_id: number; oleh_nama: string; waktu: string; catatan: string | null };
};
export type StatusPraOperasi = "BELUM" | "PROSES" | "SIAP" | "DITERIMA";
export type PraOperasi = {
  jadwal_id: number;
  data: PraOperasiData | null;
  status: StatusPraOperasi;
  lengkap: boolean;
  masuk_ok_at: string | null;
  /** Info pendukung otomatis (TIDAK mencentang otomatis — verifikasi tetap manual). */
  otomatis: {
    consent: { id: number; jenis: string; judul: string | null; status: string; keputusan: string | null; ditandatangani_at: string | null }[];
    darah: { id: number; no_permintaan: string; urgensi: string; jumlah_kantong: number; status: string }[];
    ttv_terakhir: { waktu: string; sistolik: number | null; diastolik: number | null; nadi: number | null; respirasi: number | null; suhu: number | null; spo2: number | null; skor_ews: number | null } | null;
    alergi: string | null;
    /** false = status alergi belum pernah dikaji (bukan "tidak ada alergi"). */
    alergi_dikaji?: boolean;
  };
};

export type PaketDipakai = {
  id: number;
  jadwal_id: number;
  paket_id: number;
  dipindai_at: string;
  catatan: string | null;
  dipindai_nama: string | null;
  no_paket: string;
  paket_status: string;
  kedaluwarsa: string | null;
  tgl_steril: string | null;
  set_kode: string;
  set_nama: string;
  load_id: number | null;
  no_load: string | null;
  load_status: string | null;
  indikator_biologis: string | null;
};

export type TelusurPaket = {
  paket_id: number;
  no_paket: string;
  dipindai_at: string;
  jadwal_id: number;
  kodebooking: string;
  tanggal_operasi: string;
  jenis_tindakan: string;
  operasi_status: StatusOperasi;
  ruang_nama: string;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  no_registrasi: string;
  kunjungan_id: number;
};

export type RingkasUtilisasi = {
  dijadwalkan: number;
  terlaksana: number;
  berlangsung: number;
  batal: number;
  persen_batal: number | null;
  ditunda: number;
  cito: number;
  menit_tersedia: number;
  menit_terpakai: number;
  menit_lembur: number;
  persen_utilisasi: number | null;
  durasi_rencana_rata: number | null;
  durasi_ruang_rata: number | null;
  selisih_durasi_rata: number | null;
  kasus_pertama: number;
  kasus_pertama_tepat: number;
  persen_kasus_pertama_tepat: number | null;
  turnover_n: number;
  turnover_median: number | null;
  turnover_rata: number | null;
};
export type KasusUtilisasi = {
  id: number;
  kodebooking: string;
  tanggal_operasi: string;
  jam_mulai: string | null;
  durasi_menit: number;
  ruang_ok: number;
  ruang_nama: string;
  jenis_tindakan: string;
  prioritas: "ELEKTIF" | "CITO";
  status: StatusOperasi;
  masuk_ok_at: string | null;
  mulai_at: string | null;
  selesai_at: string | null;
  keluar_ok_at: string | null;
  pernah_ditunda: number;
  alasan_tunda: string | null;
  alasan_batal: string | null;
  operator_nama: string;
  durasi_rencana: number | null;
  durasi_ruang: number | null;
  durasi_operasi: number | null;
  menit_dalam_jam: number;
  menit_luar_jam: number | null;
  terlambat_mulai: number | null;
};
export type Utilisasi = {
  periode: { dari: string; sampai: string; hari_operasional: number; jam_buka: string; jam_tutup: string; toleransi_menit: number };
  ringkasan: RingkasUtilisasi;
  per_ruang: (RingkasUtilisasi & { ruang_ok: number; ruang_nama: string })[];
  pembatalan: { id: number; kodebooking: string; tanggal_operasi: string; ruang_nama: string; jenis_tindakan: string; status: StatusOperasi; prioritas: "ELEKTIF" | "CITO"; alasan: string | null }[];
  daftar: KasusUtilisasi[];
};
export type ParamUtilisasi = { dari: string; sampai: string; ruang_ok?: string; jam_buka?: string; jam_tutup?: string; hari_kerja?: string; toleransi?: string };

export type StatusOperasi = "DIJADWALKAN" | "PERSIAPAN" | "BERLANGSUNG" | "SELESAI" | "DITUNDA" | "BATAL";

export type LaporanOperasi = {
  diagnosa_pra: string | null;
  diagnosa_pasca: string | null;
  icd9_kode: string | null;
  /** RL 3.12 Pembedahan (SIRS 6.3). */
  golongan_operasi?: "KHUSUS" | "BESAR" | "SEDANG" | "KECIL" | null;
  spesialisasi_rl?: string | null;
  uraian_tindakan: string | null;
  temuan: string | null;
  jaringan_pa: number;
  jaringan_keterangan: string | null;
  perdarahan_ml: number | null;
  transfusi_ml?: number | null;
  asisten?: string | null;
  komplikasi: string | null;
  implan: string | null;
  anestesi: { asa?: string | null; jenis?: string | null; obat?: string | null; monitoring?: string | null; catatan?: string | null } | null;
  updated_at: string;
};

export type JadwalOperasi = {
  id: number;
  kodebooking: string;
  kunjungan_id: number;
  pasien_id: number;
  tanggal_operasi: string;
  jam_mulai: string | null;
  durasi_menit: number;
  ruang_ok: number;
  ruang_nama: string;
  jenis_tindakan: string;
  layanan_id: number | null;
  layanan_nama: string | null;
  tindakan_id: number | null;
  dokter_operator_id: number;
  operator_nama: string;
  dokter_anestesi_id: number | null;
  anestesi_nama: string | null;
  jenis_anestesi: string | null;
  prioritas: "ELEKTIF" | "CITO";
  is_sc_emergensi: number;
  keputusan_at: string | null;
  insisi_at: string | null;
  mulai_at: string | null;
  selesai_at: string | null;
  status: StatusOperasi;
  pernah_ditunda: number;
  alasan_tunda: string | null;
  alasan_batal: string | null;
  checklist: ChecklistData | null;
  checklist_status: Record<FaseChecklist, boolean>;
  /** Checklist pra-operasi & serah terima ruangan → OK (migrasi 642). */
  pra_operasi: PraOperasiData | null;
  /** Pasien masuk / keluar kamar operasi ("wheels in/out") — dasar utilisasi & turnover. */
  masuk_ok_at: string | null;
  keluar_ok_at: string | null;
  catatan: string | null;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  alergi: string | null;
  no_registrasi: string;
  kunjungan_jenis: "RJ" | "IGD" | "RI";
  laporan?: LaporanOperasi | null;
};

export const okKeys = { all: ["ok"] as const };

export function useRuangOk(enabled = true) {
  return useQuery({ queryKey: ["ok", "ruang"], queryFn: () => api.get<{ id: number; kode: string; nama: string }[]>("/kamar-operasi/ruang"), staleTime: 10 * 60_000, enabled });
}

/** Jadwal yang memakai slot ruang/dokter pada satu tanggal (form penjadwalan — tanpa identitas pasien). */
export type SlotOk = {
  id: number;
  kodebooking: string;
  tanggal_operasi: string;
  jam_mulai: string;
  durasi_menit: number;
  jenis_tindakan: string;
  ruang_ok: number;
  status: StatusOperasi;
  prioritas: "ELEKTIF" | "CITO";
  dokter_operator_id: number;
  dokter_anestesi_id: number | null;
  operator_nama: string;
  anestesi_nama: string | null;
  /** 'YYYY-MM-DD HH:mm' (waktu lokal RS). */
  mulai: string;
  selesai: string;
};
export type KetersediaanOk = { tanggal: string; ruang: { id: number; kode: string; nama: string }[]; jadwal: SlotOk[] };

export function useKetersediaanOk(tanggal: string, kecualiId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["ok", "ketersediaan", tanggal, kecualiId ?? null],
    queryFn: ({ signal }) => api.get<KetersediaanOk>("/kamar-operasi/ketersediaan", { tanggal, kecuali_id: kecualiId ?? undefined }, signal),
    enabled: enabled && /^\d{4}-\d{2}-\d{2}$/.test(tanggal),
    staleTime: 0,
    refetchInterval: enabled ? 30_000 : false,
  });
}

export function useChecklistDef() {
  return useQuery({ queryKey: ["ok", "checklist-def"], queryFn: () => api.get<ChecklistDef>("/kamar-operasi/checklist-definisi"), staleTime: Infinity });
}

export function useJadwalList(params: { tanggal: string; tanggal_akhir?: string; ruang_ok?: string; status?: string; q?: string }) {
  return useQuery({ queryKey: ["ok", "list", params], queryFn: ({ signal }) => api.get<JadwalOperasi[]>("/kamar-operasi/jadwal", params, signal), refetchInterval: 60_000 });
}

export function useJadwal(id: number | null) {
  return useQuery({ queryKey: ["ok", "detail", id], queryFn: () => api.get<JadwalOperasi>(`/kamar-operasi/jadwal/${id}`), enabled: Boolean(id) });
}

export function useJadwalKunjungan(kid: number) {
  return useQuery({ queryKey: ["ok", "kunjungan", kid], queryFn: () => api.get<JadwalOperasi[]>(`/kamar-operasi/kunjungan/${kid}`) });
}

/** Satu mutation generik: setelah sukses, semua data OK di-refresh. */
export function useOkMutation<TVars>(fn: (v: TVars) => Promise<JadwalOperasi>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (j) => {
      qc.setQueryData(["ok", "detail", j.id], j);
      qc.invalidateQueries({ queryKey: okKeys.all });
      qc.invalidateQueries({ queryKey: ["billing"] });
    },
  });
}

export const STATUS_OK: Record<StatusOperasi, { label: string; tone: "neutral" | "info" | "primary" | "success" | "warning" | "danger" }> = {
  DIJADWALKAN: { label: "Dijadwalkan", tone: "neutral" },
  PERSIAPAN: { label: "Persiapan", tone: "info" },
  BERLANGSUNG: { label: "Berlangsung", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  DITUNDA: { label: "Ditunda", tone: "warning" },
  BATAL: { label: "Batal", tone: "danger" },
};

/** Transisi status yang tersedia sebagai tombol (sama dengan aturan backend). */
export const AKSI_STATUS: Record<StatusOperasi, StatusOperasi[]> = {
  DIJADWALKAN: ["PERSIAPAN", "DITUNDA", "BATAL"],
  PERSIAPAN: ["BERLANGSUNG", "DITUNDA", "BATAL"],
  DITUNDA: ["DIJADWALKAN", "BATAL"],
  BERLANGSUNG: ["SELESAI"],
  SELESAI: [],
  BATAL: [],
};

/** Golongan operasi & spesialisasi baris RL 3.12 (sama dengan backend pelaporan/rl3-kegiatan.js). */
export const GOLONGAN_OPERASI = [
  { value: "KHUSUS", label: "Khusus (± 3–4 jam)" },
  { value: "BESAR", label: "Besar (kepala/dada/perut, risiko tinggi)" },
  { value: "SEDANG", label: "Sedang (± 1 jam)" },
  { value: "KECIL", label: "Kecil (superfisial, anestesi lokal)" },
];
export const SPESIALISASI_RL312 = [
  ["BEDAH", "Bedah"], ["OBGIN", "Obstetri dan Ginekologi"], ["BEDAH_SARAF", "Bedah Saraf (Non Stroke)"], ["THT", "THT"], ["MATA", "Mata"],
  ["KULIT_KELAMIN", "Kulit dan Kelamin"], ["GIGI_MULUT", "Gigi dan Mulut"], ["BEDAH_ANAK", "Bedah Anak"], ["KARDIOVASKULAR", "Kardiovaskular"],
  ["ORTHOPEDI", "Bedah Orthopedi"], ["THORAKS", "Thoraks"], ["DIGESTIF", "Digestif"], ["UROLOGI", "Urologi"], ["BEDAH_SARAF_STROKE", "Bedah Saraf (Stroke)"],
  ["KANKER", "Kanker"], ["LAIN", "Lain-lain"],
].map(([value, label]) => ({ value, label }));

// -----------------------------------------------------------------------------
// Pra-operasi, paket steril CSSD, utilisasi (P2-04, migrasi 642)
// -----------------------------------------------------------------------------
export function usePraOperasiDef() {
  return useQuery({ queryKey: ["ok", "pra-operasi-def"], queryFn: () => api.get<PraOperasiDef>("/kamar-operasi/pra-operasi-definisi"), staleTime: Infinity });
}
export function usePraOperasi(jid: number | null, enabled = true) {
  return useQuery({ queryKey: ["ok", "pra-operasi", jid], queryFn: ({ signal }) => api.get<PraOperasi>(`/kamar-operasi/jadwal/${jid}/pra-operasi`, undefined, signal), enabled: enabled && Boolean(jid) });
}
export function usePaketSteril(jid: number | null, enabled = true) {
  return useQuery({ queryKey: ["ok", "paket-steril", jid], queryFn: ({ signal }) => api.get<PaketDipakai[]>(`/kamar-operasi/jadwal/${jid}/paket-steril`, undefined, signal), enabled: enabled && Boolean(jid) });
}
export function useTelusurPaket(p: { no_paket?: string; load_id?: number }) {
  return useQuery({
    queryKey: ["ok", "telusur-paket", p],
    queryFn: ({ signal }) => api.get<TelusurPaket[]>("/kamar-operasi/paket-steril/telusur", p, signal),
    enabled: Boolean(p.no_paket || p.load_id),
  });
}
export function useUtilisasi(p: ParamUtilisasi, enabled = true) {
  const q = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== "" && v !== undefined));
  return useQuery({ queryKey: ["ok", "utilisasi", q], queryFn: ({ signal }) => api.get<Utilisasi>("/kamar-operasi/utilisasi", q, signal), enabled: enabled && Boolean(p.dari && p.sampai) });
}

/** Mutation non-detail (pra-operasi, paket steril, keluar OK): hasil bukan JadwalOperasi lengkap → muat ulang data OK. */
export function useOkAksi<TVars, TRes = unknown>(fn: (v: TVars) => Promise<TRes>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: okKeys.all }) });
}

/** Status pra-operasi dari data jadwal (sama dengan statusPraOperasi di backend; `selesai` hanya bisa bila butir wajib lengkap). */
export function statusPraOp(d: PraOperasiData | null | undefined): StatusPraOperasi {
  if (!d) return "BELUM";
  if (d.diterima) return "DITERIMA";
  return d.selesai ? "SIAP" : "PROSES";
}
export const STATUS_PRA_OP: Record<StatusPraOperasi, { label: string; tone: "neutral" | "info" | "warning" | "success" }> = {
  BELUM: { label: "Pra-op belum", tone: "neutral" },
  PROSES: { label: "Pra-op proses", tone: "warning" },
  SIAP: { label: "Siap serah terima", tone: "info" },
  DITERIMA: { label: "Diterima OK", tone: "success" },
};
