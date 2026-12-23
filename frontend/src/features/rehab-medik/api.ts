/**
 * API REHABILITASI MEDIK (KFR) — /api/v1/rehab-medik
 * Program terapi dari asesmen SpKFR → sesi terapi (tagihan per sesi) → evaluasi ulang.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type JenisTerapi = "FISIOTERAPI" | "OKUPASI" | "WICARA" | "ORTOTIK_PROSTETIK" | "PSIKOLOGI" | "SOSIAL_MEDIK" | "LAINNYA";
export type StatusProgram = "AKTIF" | "SELESAI" | "DIHENTIKAN";
export type StatusSesi = "DIJADWALKAN" | "SELESAI" | "TIDAK_HADIR" | "BATAL";

export type ItemTerapi = { jenis: JenisTerapi; modalitas: string; dosis?: string | null; layanan_id?: number | null; layanan_nama?: string | null };
export type TindakanSesi = { jenis: JenisTerapi; modalitas: string; durasi_menit?: number | null };
export type Progres = { selesai: number; rencana: number; sisa: number; persen: number; sesi_berikutnya: number; sejak_evaluasi: number; evaluasi_jatuh_tempo: boolean; kuota_habis: boolean };

export type Sesi = {
  id: number;
  program_id: number;
  sesi_ke: number | null;
  tanggal: string;
  jam: string | null;
  status: StatusSesi;
  kunjungan_id: number | null;
  kunjungan_no_registrasi: string | null;
  terapis_id: number | null;
  terapis_nama: string | null;
  tindakan: TindakanSesi[];
  durasi_menit: number | null;
  skala_nyeri: "NRS" | "VAS";
  nyeri_sebelum: number | null;
  nyeri_sesudah: number | null;
  respon: "MEMBAIK" | "TETAP" | "MEMBURUK" | null;
  catatan: string | null;
  layanan_id: number | null;
  layanan_nama: string | null;
  alasan: string | null;
  selesai_at: string | null;
  // papan harian
  no_program?: string;
  program_status?: StatusProgram;
  pasien_id?: number;
  no_rm?: string;
  pasien_nama?: string;
};

export type Evaluasi = {
  id: number;
  tanggal: string;
  sesi_ke: number;
  dokter_nama: string | null;
  hasil: string;
  capaian_tujuan: "TERCAPAI" | "SEBAGIAN" | "BELUM";
  keputusan: "LANJUT" | "MODIFIKASI" | "SELESAI" | "RUJUK";
  tambahan_sesi: number | null;
  program_baru: ItemTerapi[] | null;
  catatan: string | null;
};

export type Program = {
  id: number;
  no_program: string;
  pasien_id: number;
  kunjungan_id: number;
  dokter_id: number | null;
  dokter_nama: string | null;
  dokter_sip: string | null;
  tanggal_asesmen: string;
  anamnesis: string | null;
  pemeriksaan_fisik: string | null;
  icd10_kode: string | null;
  icd10_nama: string | null;
  diagnosis_medis: string | null;
  diagnosis_fungsi: string | null;
  keterbatasan_aktivitas: string | null;
  hambatan_partisipasi: string | null;
  faktor_lingkungan: string | null;
  pemeriksaan_penunjang: string | null;
  tujuan_jangka_pendek: string | null;
  tujuan_jangka_panjang: string | null;
  program_terapi: ItemTerapi[];
  tata_laksana_icd9: string | null;
  frekuensi_per_minggu: number;
  jumlah_sesi_rencana: number;
  evaluasi_tiap_sesi: number;
  edukasi: string | null;
  perhatian: string | null;
  suspek_pak: number | boolean;
  status: StatusProgram;
  alasan_berhenti: string | null;
  selesai_at: string | null;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  alamat: string | null;
  no_kartu: string | null;
  no_registrasi: string;
  no_sep: string | null;
  unit_nama: string;
  penjamin_nama: string;
  jadwal_berikutnya: string | null;
  progres: Progres;
  sesi?: Sesi[];
  evaluasi?: Evaluasi[];
};

export type ProgramInput = Partial<Omit<Program, "program_terapi" | "suspek_pak">> & { kunjungan_id?: number; program_terapi: ItemTerapi[]; suspek_pak?: boolean };
export type SesiInput = {
  kunjungan_id: number | null;
  terapis_id: number | null;
  layanan_id: number | null;
  tindakan: TindakanSesi[];
  durasi_menit: number | null;
  skala_nyeri: "NRS" | "VAS";
  nyeri_sebelum: number | null;
  nyeri_sesudah: number | null;
  respon: "MEMBAIK" | "TETAP" | "MEMBURUK" | null;
  catatan: string | null;
};
export type RekapKfr = { sesi_selesai: number; pasien: number; rata_durasi: number | null; rata_penurunan_nyeri: number | string | null; membaik: number | string | null; memburuk: number | string | null; program_baru: number; tidak_hadir: number; evaluasi: number; per_terapis: { terapis_nama: string | null; sesi: number }[] };

export const JENIS_TERAPI: { value: JenisTerapi; label: string }[] = [
  { value: "FISIOTERAPI", label: "Fisioterapi" },
  { value: "OKUPASI", label: "Okupasi terapi" },
  { value: "WICARA", label: "Terapi wicara" },
  { value: "ORTOTIK_PROSTETIK", label: "Ortotik-prostetik" },
  { value: "PSIKOLOGI", label: "Psikologi" },
  { value: "SOSIAL_MEDIK", label: "Sosial medik" },
  { value: "LAINNYA", label: "Lainnya" },
];
export const labelJenis = (j: string) => JENIS_TERAPI.find((x) => x.value === j)?.label ?? j;

export const STATUS_PROGRAM: Record<StatusProgram, { label: string; tone: Tone }> = {
  AKTIF: { label: "Aktif", tone: "info" },
  SELESAI: { label: "Selesai", tone: "success" },
  DIHENTIKAN: { label: "Dihentikan", tone: "danger" },
};
export const STATUS_SESI: Record<StatusSesi, { label: string; tone: Tone }> = {
  DIJADWALKAN: { label: "Dijadwalkan", tone: "neutral" },
  SELESAI: { label: "Selesai", tone: "success" },
  TIDAK_HADIR: { label: "Tidak hadir", tone: "warning" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const RESPON = [
  { value: "MEMBAIK", label: "Membaik" },
  { value: "TETAP", label: "Tetap" },
  { value: "MEMBURUK", label: "Memburuk" },
];
export const CAPAIAN = [
  { value: "TERCAPAI", label: "Tercapai" },
  { value: "SEBAGIAN", label: "Tercapai sebagian" },
  { value: "BELUM", label: "Belum tercapai" },
];
export const KEPUTUSAN = [
  { value: "LANJUT", label: "Lanjutkan program" },
  { value: "MODIFIKASI", label: "Modifikasi program" },
  { value: "SELESAI", label: "Program selesai" },
  { value: "RUJUK", label: "Rujuk / alih rawat (program ditutup)" },
];
export const HARI = [
  { value: 1, label: "Sen" },
  { value: 2, label: "Sel" },
  { value: 3, label: "Rab" },
  { value: 4, label: "Kam" },
  { value: 5, label: "Jum" },
  { value: 6, label: "Sab" },
  { value: 7, label: "Min" },
];

export const kfrKeys = {
  all: ["kfr"] as const,
  list: (p: Record<string, unknown>) => ["kfr", "list", p] as const,
  detail: (id: number) => ["kfr", "detail", id] as const,
  pasien: (pid: number) => ["kfr", "pasien", pid] as const,
  sesi: (tgl: string) => ["kfr", "sesi", tgl] as const,
  rekap: (p: Record<string, unknown>) => ["kfr", "rekap", p] as const,
};

export function useProgramList(p: { status?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: kfrKeys.list(p),
    queryFn: ({ signal }) => api.list<Program>("/rehab-medik/program", { status: p.status || undefined, q: p.q || undefined, page: p.page ?? 1 }, signal),
    placeholderData: keepPreviousData,
  });
}
export function useProgram(id: number | null) {
  return useQuery({ queryKey: kfrKeys.detail(id ?? 0), queryFn: () => api.get<Program>(`/rehab-medik/program/${id}`), enabled: Boolean(id) });
}
export function useProgramPasien(pid: number) {
  return useQuery({ queryKey: kfrKeys.pasien(pid), queryFn: () => api.get<Program[]>(`/rehab-medik/pasien/${pid}/program`) });
}
export function useSesiHarian(tanggal: string) {
  return useQuery({ queryKey: kfrKeys.sesi(tanggal), queryFn: ({ signal }) => api.get<Sesi[]>("/rehab-medik/sesi", { tanggal }, signal), refetchInterval: 60_000 });
}
export function useRekapKfr(p: { dari: string; sampai: string }) {
  return useQuery({ queryKey: kfrKeys.rekap(p), queryFn: () => api.get<RekapKfr>("/rehab-medik/rekap", p) });
}

/** Mutasi generik KFR — menyegarkan seluruh cache KFR. */
export function useKfrAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch"; path: string; body?: unknown }) => api[method]<Program>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: kfrKeys.all }),
  });
}
