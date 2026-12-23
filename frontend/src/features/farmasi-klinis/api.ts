/**
 * Data & tipe modul FARMASI KLINIS & KESELAMATAN OBAT (backend: /api/v1/farmasi-klinis, migrasi 650–654).
 *
 *   Formularium RS + atribut keselamatan obat (LASA, tall-man, high-alert, ATC, AWaRe, DDD, kelas alergi),
 *   kebijakan PPRA/formularium, syarat serah obat per penjamin · PPRA (persetujuan antibiotik, Gyssens,
 *   DDD/100 hari rawat) · MESO (formulir kuning BPOM + Naranjo) · PTO/visite apoteker (DRP PCNE) · UDD.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

type Num = number | string;
const fk = "/farmasi-klinis";

// =============================================================================
// FORMULARIUM & ATRIBUT KESELAMATAN
// =============================================================================
export type Aware = "ACCESS" | "WATCH" | "RESERVE";
export type StatusFormularium = "FORMULARIUM" | "RESTRIKSI" | "NON_FORMULARIUM";
export type Layanan = "RJ" | "IGD" | "RI";

/** Aturan restriksi formularium (sama pada /obat & /formularium). */
export type Restriksi = {
  restriksi_spesialis: string[] | null;
  restriksi_indikasi: string | null;
  restriksi_icd: string[] | null;
  maks_qty_resep: Num | null;
  maks_hari: number | null;
  hanya_layanan: Layanan[] | null;
};

export type ObatKeselamatan = Restriksi & {
  id: number;
  kode: string;
  nama: string;
  nama_generik: string | null;
  bentuk: string | null;
  kekuatan: string | null;
  satuan: string;
  golongan: string;
  is_fornas: number;
  high_alert: number;
  lasa: number;
  nama_tallman: string | null;
  atc_kode: string | null;
  kelas_alergi: string | null;
  kelas_alergi_efektif: string | null;
  aware: Aware | null;
  ddd_nilai: Num | null;
  ddd_satuan: string | null;
  ddd_rute: string | null;
  kandungan_ddd: Num | null;
  kfa_kode: string | null;
  aktif: number;
  formularium_status: StatusFormularium | null;
  formularium_catatan: string | null;
};

export type FormulariumRs = Restriksi & {
  id: number;
  barang_id: number;
  status: StatusFormularium;
  catatan: string | null;
  sk_nomor: string | null;
  berlaku_mulai: string | null;
  updated_at: string;
  kode: string;
  nama: string;
  nama_generik: string | null;
  bentuk: string | null;
  kekuatan: string | null;
  satuan: string;
  golongan: string;
  is_fornas: number;
  kelas_terapi: string | null;
  aware: Aware | null;
  lasa: number;
  nama_tallman: string | null;
  high_alert: number;
  atc_kode: string | null;
};

export type JenisLasa = "NAMA_MIRIP" | "UCAPAN_MIRIP" | "KEMASAN_MIRIP";
export type PasanganLasa = {
  id: number;
  barang_a: number;
  barang_b: number;
  jenis: JenisLasa;
  catatan: string | null;
  created_at: string;
  nama_a: string;
  tallman_a: string | null;
  kekuatan_a: string | null;
  nama_b: string;
  tallman_b: string | null;
  kekuatan_b: string | null;
};

export type Kebijakan = { ppra_watch_wajib_setuju: boolean; ppra_darurat_izinkan: boolean; formularium_ketat: boolean; cdss_tahan_dosis_maks: boolean };

export type SyaratSerah = "BEBAS" | "LUNAS" | "LUNAS_ATAU_DEPOSIT";
export type PenjaminSerah = { id: number; kode: string; nama: string; jenis: string; serah_obat_syarat: SyaratSerah; aktif: number };

export const STATUS_FORMULARIUM: Record<StatusFormularium, { label: string; tone: Tone }> = {
  FORMULARIUM: { label: "Formularium", tone: "success" },
  RESTRIKSI: { label: "Restriksi", tone: "warning" },
  NON_FORMULARIUM: { label: "Non-formularium", tone: "danger" },
};
export const AWARE: Record<Aware, { label: string; tone: Tone; ket: string }> = {
  ACCESS: { label: "Access", tone: "success", ket: "Lini pertama, risiko resistensi rendah" },
  WATCH: { label: "Watch", tone: "warning", ket: "Risiko resistensi lebih tinggi — dipantau" },
  RESERVE: { label: "Reserve", tone: "danger", ket: "Pilihan terakhir — wajib persetujuan Tim PPRA" },
};
export const JENIS_LASA: Record<JenisLasa, string> = { NAMA_MIRIP: "Nama mirip", UCAPAN_MIRIP: "Ucapan mirip", KEMASAN_MIRIP: "Kemasan/rupa mirip" };
export const SYARAT_SERAH: Record<SyaratSerah, { label: string; ket: string; tone: Tone }> = {
  BEBAS: { label: "Langsung", ket: "Obat diserahkan langsung; ditagih saat diserahkan", tone: "neutral" },
  LUNAS: { label: "Setelah lunas", ket: "Obat ditagih saat disiapkan; diserahkan setelah pasien membayar di kasir", tone: "warning" },
  LUNAS_ATAU_DEPOSIT: { label: "Lunas / tertutup deposit", ket: "Seperti 'setelah lunas', tetapi boleh diserahkan bila sisa tagihan tertutup saldo deposit", tone: "info" },
};
export const LAYANAN: Record<Layanan, string> = { RJ: "Rawat jalan", IGD: "IGD", RI: "Rawat inap" };
export const DDD_SATUAN = ["g", "mg", "mcg", "MU", "U", "TU", "mmol", "ml", "UD"] as const;
export const DDD_RUTE: Record<string, string> = { O: "O — oral", P: "P — parenteral", R: "R — rektal", Inhal: "Inhal — inhalasi", N: "N — nasal", SL: "SL — sublingual", TD: "TD — transdermal", V: "V — vaginal" };

export const fkKeys = {
  all: ["farmasi-klinis"] as const,
  obat: (p: object) => ["farmasi-klinis", "obat", p] as const,
  formularium: (p: object) => ["farmasi-klinis", "formularium", p] as const,
  lasa: ["farmasi-klinis", "lasa"] as const,
  kebijakan: ["farmasi-klinis", "kebijakan"] as const,
  serah: ["farmasi-klinis", "serah-obat"] as const,
  ppra: ["farmasi-klinis", "ppra"] as const,
  meso: ["farmasi-klinis", "meso"] as const,
  pto: ["farmasi-klinis", "pto"] as const,
  udd: ["farmasi-klinis", "udd"] as const,
};

export function useObatKeselamatan(p: { q?: string; aware?: string; lasa?: string; status?: string; antibiotik?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: fkKeys.obat(p),
    queryFn: ({ signal }) => api.list<ObatKeselamatan>(`${fk}/obat`, { ...p, q: p.q || undefined, aware: p.aware || undefined, lasa: p.lasa || undefined, status: p.status || undefined, antibiotik: p.antibiotik || undefined }, signal),
    placeholderData: keepPreviousData,
  });
}
export function useFormulariumRs(p: { q?: string; status?: string } = {}, enabled = true) {
  return useQuery({ queryKey: fkKeys.formularium(p), queryFn: ({ signal }) => api.get<FormulariumRs[]>(`${fk}/formularium`, { q: p.q || undefined, status: p.status || undefined }, signal), enabled });
}
export const useLasa = () => useQuery({ queryKey: fkKeys.lasa, queryFn: ({ signal }) => api.get<PasanganLasa[]>(`${fk}/lasa`, undefined, signal) });
export const useKebijakan = (enabled = true) => useQuery({ queryKey: fkKeys.kebijakan, queryFn: ({ signal }) => api.get<Kebijakan>(`${fk}/kebijakan`, undefined, signal), enabled, staleTime: 60_000 });
export const useSerahObat = () => useQuery({ queryKey: fkKeys.serah, queryFn: ({ signal }) => api.get<PenjaminSerah[]>(`${fk}/serah-obat`, undefined, signal) });

/** Mutasi generik modul ini: sukses → data farmasi klinis (+ resep RME/farmasi yang terkait PPRA) dimuat ulang. */
export function useFkMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: fkKeys.all });
      qc.invalidateQueries({ queryKey: ["farmasi"] });
    },
  });
}

// =============================================================================
// PEMERIKSAAN KESELAMATAN RESEP (/cdss/cek-resep — CDSS + formularium + PPRA + LASA)
// =============================================================================
export type LevelPeringatan = "INFO" | "PERINGATAN" | "MAYOR" | "KONTRAINDIKASI";
export type JenisPeringatan = "ALERGI" | "INTERAKSI" | "DUPLIKASI" | "DOSIS" | "FORMULARIUM" | "LASA" | "PPRA";
// kode: DOSIS_MAKS_SEKALI | DOSIS_MAKS_HARIAN | DOSIS_MAKS_ANAK untuk dosis melebihi batas maksimum (cdss.service.js).
export type PeringatanResep = { level: LevelPeringatan; jenis: JenisPeringatan; pesan: string; rekomendasi?: string | null; barang?: string[]; blokir?: boolean; kode?: string };
export type StatusPpraObat = "DISETUJUI" | "DARURAT" | "PERLU";
/** Status persetujuan PPRA per antibiotik dalam resep (keselamatan.service#evaluasiPpra). */
export type PpraObat = { barang_id: number; nama: string; aware: Aware; status: StatusPpraObat; permintaan_id?: number; ditolak?: boolean };
// dosis_ditahan: dosis melebihi maksimum akan ditahan server saat resep dikirim (kebijakan KFT) → wajib alasan klinis.
export type HasilCekAman = { peringatan: PeringatanResep[]; blokir: boolean; dosis_ditahan?: boolean; ppra: PpraObat[] };
export type ItemCek = { barang_id: number; qty?: number; signa?: string; racikan_grup?: string | null; indikasi?: string | null };

export const cekResepAman = (d: { kunjungan_id: number; items: ItemCek[] }) => api.post<HasilCekAman>("/cdss/cek-resep", d);

// =============================================================================
// PPRA
// =============================================================================
export type StatusPpra = "MENUNGGU" | "DISETUJUI" | "DITOLAK" | "DIBATALKAN";
export type JenisTerapi = "EMPIRIS" | "DEFINITIF" | "PROFILAKSIS";
export type Kultur = "BELUM_DIAMBIL" | "SUDAH_DIAMBIL" | "ADA_HASIL";
export type PermintaanPpra = {
  id: number;
  no_permintaan: string;
  kunjungan_id: number;
  pasien_id: number;
  barang_id: number;
  aware: Aware;
  dokter_id: number | null;
  diminta_oleh: number;
  diagnosis_infeksi: string;
  icd10_kode: string | null;
  jenis_terapi: JenisTerapi;
  kultur: Kultur;
  hasil_kultur: string | null;
  dosis: string;
  rute: string | null;
  durasi_hari: number;
  alasan: string;
  darurat: number;
  resep_id: number | null;
  status: StatusPpra;
  diputuskan_oleh: number | null;
  diputuskan_at: string | null;
  catatan_keputusan: string | null;
  alternatif: string | null;
  berlaku_sampai: string | null;
  created_at: string;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  alergi: string | null;
  no_registrasi: string;
  kunjungan_jenis: "RJ" | "IGD" | "RI";
  unit_nama: string;
  barang_kode: string;
  barang_nama: string;
  kekuatan: string | null;
  atc_kode: string | null;
  dokter_nama: string | null;
  diminta_nama: string | null;
  diputuskan_nama: string | null;
};
export type GyssensKode = "0" | "I" | "IIA" | "IIB" | "IIC" | "IIIA" | "IIIB" | "IVA" | "IVB" | "IVC" | "IVD" | "V" | "VI";
export type EvaluasiPpra = {
  id: number;
  kunjungan_id: number;
  barang_id: number;
  permintaan_id: number | null;
  kategori: GyssensKode;
  catatan: string | null;
  evaluator_id: number;
  tanggal: string;
  created_at: string;
  barang_nama: string;
  evaluator_nama: string | null;
  // hanya pada GET /evaluasi
  aware?: Aware | null;
  no_rm?: string;
  pasien_nama?: string;
  no_registrasi?: string;
};
export type PpraKunjungan = { permintaan: PermintaanPpra[]; evaluasi: EvaluasiPpra[]; kebijakan: Kebijakan };
export type LaporanPpra = {
  periode: { dari: string; sampai: string; unit_id: number | null };
  hari_rawat: number;
  pasien_antibiotik: number;
  total_ddd: number;
  ddd_per_100: number | null;
  aware: Record<Aware | "TANPA_KATEGORI", { ddd: number; persen: number | null }>;
  target_access_persen: number;
  items: { barang_id: number; kode: string; nama: string; kekuatan: string | null; satuan: string; atc_kode: string | null; aware: Aware | null; ddd_who: string | null; qty: number; pasien: number; jumlah_ddd: number | null; ddd_per_100: number | null }[];
  tidak_lengkap: { barang_id: number; nama: string; kurang: string[] }[];
  permintaan: Record<StatusPpra, number> & { darurat: number };
  gyssens: { total: number; per_kategori: Partial<Record<GyssensKode, number>>; persen_tepat: number | null };
  dibuat: string;
};

export const STATUS_PPRA: Record<StatusPpra, { label: string; tone: Tone }> = {
  MENUNGGU: { label: "Menunggu", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};
export const JENIS_TERAPI: Record<JenisTerapi, string> = { EMPIRIS: "Empiris", DEFINITIF: "Definitif (berdasar kultur)", PROFILAKSIS: "Profilaksis" };
export const KULTUR: Record<Kultur, string> = { BELUM_DIAMBIL: "Belum diambil", SUDAH_DIAMBIL: "Sudah diambil, hasil belum ada", ADA_HASIL: "Ada hasil kultur & kepekaan" };
/** Kategori Gyssens (sama dengan farmasi-klinis.rules.js#GYSSENS; GET /ppra/evaluasi juga mengirimnya di meta). */
export const GYSSENS: Record<GyssensKode, string> = {
  "0": "Penggunaan antibiotik tepat/rasional",
  I: "Waktu pemberian tidak tepat",
  IIA: "Dosis tidak tepat",
  IIB: "Interval pemberian tidak tepat",
  IIC: "Rute pemberian tidak tepat",
  IIIA: "Pemberian terlalu lama",
  IIIB: "Pemberian terlalu singkat",
  IVA: "Ada antibiotik lain yang lebih efektif",
  IVB: "Ada antibiotik lain yang kurang toksik / lebih aman",
  IVC: "Ada antibiotik lain yang lebih murah",
  IVD: "Ada antibiotik lain dengan spektrum lebih sempit",
  V: "Tidak ada indikasi penggunaan antibiotik",
  VI: "Data rekam medis tidak lengkap / tidak dapat dievaluasi",
};

export function usePpraList(p: { status?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: [...fkKeys.ppra, "list", p],
    queryFn: ({ signal }) => api.list<PermintaanPpra>(`${fk}/ppra/permintaan`, { status: p.status || undefined, q: p.q || undefined, page: p.page }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}
export function usePpraKunjungan(kid: number | null) {
  return useQuery({ queryKey: [...fkKeys.ppra, "kunjungan", kid], queryFn: ({ signal }) => api.get<PpraKunjungan>(`${fk}/ppra/kunjungan/${kid}`, undefined, signal), enabled: kid != null });
}
export function useEvaluasiPpra(p: { dari: string; sampai: string }) {
  return useQuery({ queryKey: [...fkKeys.ppra, "evaluasi", p], queryFn: ({ signal }) => api.get<EvaluasiPpra[]>(`${fk}/ppra/evaluasi`, p, signal) });
}
export function useLaporanPpra(p: { dari: string; sampai: string; unit_id?: string }, enabled = true) {
  return useQuery({ queryKey: [...fkKeys.ppra, "laporan", p], queryFn: ({ signal }) => api.get<LaporanPpra>(`${fk}/ppra/laporan`, { ...p, unit_id: p.unit_id || undefined }, signal), enabled });
}

// =============================================================================
// MESO
// =============================================================================
export type StatusMeso = "DRAF" | "FINAL" | "DILAPORKAN" | "BATAL";
export type Kesudahan = "SEMBUH" | "SEMBUH_GEJALA_SISA" | "BELUM_SEMBUH" | "MENINGGAL" | "TIDAK_TAHU";
export type KriteriaSerius = "KEMATIAN" | "MENGANCAM_JIWA" | "RAWAT_INAP" | "CACAT" | "KELAINAN_KONGENITAL" | "LAINNYA";
export type JawabanNaranjo = "YA" | "TIDAK" | "TIDAK_TAHU";
export type KategoriNaranjo = "PASTI" | "KEMUNGKINAN_BESAR" | "MUNGKIN" | "MERAGUKAN";
export type ObatMeso = {
  barang_id?: number | null;
  nama: string;
  bentuk?: string | null;
  dicurigai: boolean;
  rute?: string | null;
  dosis?: string | null;
  frekuensi?: string | null;
  tanggal_mula?: string | null;
  tanggal_akhir?: string | null;
  indikasi?: string | null;
  no_batch?: string | null;
};
export type KondisiLain = { gangguan_ginjal?: boolean; gangguan_hati?: boolean; alergi?: boolean; kondisi_medis_lain?: boolean; lainnya?: string | null };
export type Meso = {
  id: number;
  no_laporan: string;
  pasien_id: number;
  kunjungan_id: number | null;
  emar_id: number | null;
  status: StatusMeso;
  berat_badan_kg: Num | null;
  hamil: "TIDAK" | "YA" | "TIDAK_TAHU" | null;
  penyakit_utama: string | null;
  kondisi_lain: KondisiLain | null;
  kesudahan_penyakit: Kesudahan | null;
  manifestasi: string;
  tanggal_mula: string;
  tanggal_akhir: string | null;
  serius: number;
  kriteria_serius: KriteriaSerius[] | null;
  kesudahan_eso: Kesudahan | null;
  riwayat_eso: string | null;
  obat: ObatMeso[];
  keterangan_tambahan: string | null;
  data_lab: string | null;
  naranjo: (JawabanNaranjo | null)[] | null;
  naranjo_skor: number | null;
  naranjo_kategori: KategoriNaranjo | null;
  pelapor_id: number;
  pelapor_profesi: string | null;
  tanggal_lapor: string | null;
  alergi_id: number | null;
  bpom_referensi: string | null;
  dilaporkan_at: string | null;
  dilaporkan_oleh: number | null;
  alasan_batal: string | null;
  created_at: string;
  updated_at: string;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  suku: string | null;
  pekerjaan: string | null;
  no_registrasi: string | null;
  pelapor_nama: string | null;
  pelapor_profesi_nakes: string | null;
  /** Hanya pada respons POST /:id/final. */
  alergi_dibuat?: number;
};
export type PertanyaanNaranjo = { no: number; teks: string; ya: number; tidak: number };

export const STATUS_MESO: Record<StatusMeso, { label: string; tone: Tone }> = {
  DRAF: { label: "Draf", tone: "neutral" },
  FINAL: { label: "Final", tone: "info" },
  DILAPORKAN: { label: "Terkirim e-MESO", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const KESUDAHAN: Record<Kesudahan, string> = { SEMBUH: "Sembuh", SEMBUH_GEJALA_SISA: "Sembuh dengan gejala sisa", BELUM_SEMBUH: "Belum sembuh", MENINGGAL: "Meninggal", TIDAK_TAHU: "Tidak tahu" };
export const KRITERIA_SERIUS: Record<KriteriaSerius, string> = {
  KEMATIAN: "Kematian",
  MENGANCAM_JIWA: "Mengancam jiwa",
  RAWAT_INAP: "Perlu rawat inap / memperpanjang rawat",
  CACAT: "Cacat / tidak mampu permanen",
  KELAINAN_KONGENITAL: "Kelainan kongenital",
  LAINNYA: "Kejadian medis penting lainnya",
};
export const NARANJO_KATEGORI: Record<KategoriNaranjo, { label: string; tone: Tone }> = {
  PASTI: { label: "Pasti (≥ 9)", tone: "danger" },
  KEMUNGKINAN_BESAR: { label: "Kemungkinan besar (5–8)", tone: "warning" },
  MUNGKIN: { label: "Mungkin (1–4)", tone: "info" },
  MERAGUKAN: { label: "Meragukan (≤ 0)", tone: "neutral" },
};

/** Skor Naranjo di sisi klien (pratinjau; server menghitung ulang — farmasi-klinis.rules.js#skorNaranjo). */
export function skorNaranjo(q: PertanyaanNaranjo[], jawaban: (JawabanNaranjo | null)[]) {
  let skor = 0;
  q.forEach((p, i) => {
    if (jawaban[i] === "YA") skor += p.ya;
    else if (jawaban[i] === "TIDAK") skor += p.tidak;
  });
  const kategori: KategoriNaranjo = skor >= 9 ? "PASTI" : skor >= 5 ? "KEMUNGKINAN_BESAR" : skor >= 1 ? "MUNGKIN" : "MERAGUKAN";
  return { skor, kategori };
}

export function useMesoList(p: { status?: string; q?: string; dari?: string; sampai?: string; page?: number }) {
  return useQuery({
    queryKey: [...fkKeys.meso, "list", p],
    queryFn: ({ signal }) => api.list<Meso>(`${fk}/meso`, { status: p.status || undefined, q: p.q || undefined, dari: p.dari || undefined, sampai: p.sampai || undefined, page: p.page }, signal),
    placeholderData: keepPreviousData,
  });
}
export const useMeso = (id: number | null) => useQuery({ queryKey: [...fkKeys.meso, "detail", id], queryFn: ({ signal }) => api.get<Meso>(`${fk}/meso/${id}`, undefined, signal), enabled: id != null });
export const useNaranjo = () => useQuery({ queryKey: [...fkKeys.meso, "naranjo"], queryFn: () => api.get<PertanyaanNaranjo[]>(`${fk}/meso/naranjo`), staleTime: Infinity });

// =============================================================================
// PTO & VISITE APOTEKER
// =============================================================================
export type TindakLanjut = "TIDAK_PERLU" | "MENUNGGU" | "DITERIMA" | "DITOLAK";
export type Drp = { masalah: string; penyebab?: string | null; obat?: string | null; uraian?: string | null };
export type PtoPasien = {
  kunjungan_id: number;
  no_registrasi: string;
  waktu_mulai: string | null;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  alergi: string | null;
  unit_nama: string;
  bed_nama: string | null;
  obat_aktif: number;
  high_alert: number;
  antibiotik: number;
  pto_terakhir: string | null;
};
export type CatatanPto = {
  id: number;
  kunjungan_id: number;
  pasien_id: number;
  jenis: "PTO" | "VISITE";
  waktu: string;
  apoteker_id: number | null;
  subjektif: string | null;
  objektif: string | null;
  asesmen: string | null;
  drp: Drp[] | null;
  rekomendasi: string | null;
  tindak_lanjut: TindakLanjut;
  dokter_dihubungi: string | null;
  catatan_tindak: string | null;
  created_by: number;
  created_at: string;
  updated_at: string;
  apoteker_nama: string | null;
  penulis_nama: string | null;
};
export type ObatPto = {
  id: number;
  barang_id: number;
  nama: string;
  nama_tallman: string | null;
  kekuatan: string | null;
  satuan: string;
  high_alert: number;
  lasa: number;
  aware: Aware | null;
  signa: string;
  rute: string | null;
  qty: Num;
  qty_diberikan: Num | null;
  no_resep: string;
  status: string;
  waktu_resep: string;
};
export type PtoKunjungan = {
  kunjungan: { id: number; no_registrasi: string; pasien_id: number; pasien_nama: string; no_rm: string; alergi: string | null; jenis: string; status: string };
  catatan: CatatanPto[];
  obat: ObatPto[];
  referensi: { masalah: Record<string, string>; penyebab: Record<string, string> };
};
export const TINDAK_LANJUT: Record<TindakLanjut, { label: string; tone: Tone }> = {
  TIDAK_PERLU: { label: "Tidak perlu", tone: "neutral" },
  MENUNGGU: { label: "Menunggu dokter", tone: "warning" },
  DITERIMA: { label: "Diterima dokter", tone: "success" },
  DITOLAK: { label: "Ditolak dokter", tone: "danger" },
};

export function usePtoPasien(unitId: string) {
  return useQuery({ queryKey: [...fkKeys.pto, "pasien", unitId], queryFn: ({ signal }) => api.get<PtoPasien[]>(`${fk}/pto/pasien`, { unit_id: unitId || undefined }, signal), refetchInterval: 120_000 });
}
export const usePtoKunjungan = (kid: number | null) =>
  useQuery({ queryKey: [...fkKeys.pto, "kunjungan", kid], queryFn: ({ signal }) => api.get<PtoKunjungan>(`${fk}/pto/kunjungan/${kid}`, undefined, signal), enabled: kid != null });

// =============================================================================
// UDD
// =============================================================================
export type StatusUdd = "DISIAPKAN" | "DIKIRIM" | "DITERIMA" | "DIKEMBALIKAN" | "DIRETUR" | "BATAL";
export type DosisUdd = {
  emar_id: number;
  kunjungan_id: number;
  resep_item_id: number | null;
  barang_id: number;
  nama_obat: string;
  dosis: string | null;
  rute: string | null;
  signa: string | null;
  waktu_jadwal: string;
  emar_status: string;
  is_high_alert: number;
  lasa: number;
  nama_tallman: string | null;
  satuan: string;
  barang_kode: string;
  no_rm: string;
  pasien_nama: string;
  tanggal_lahir: string | null;
  alergi: string | null;
  bed_nama: string | null;
  udd_id: number | null;
  udd_status: StatusUdd | null;
  udd_qty: Num | null;
  disiapkan_at: string | null;
  dikirim_at: string | null;
  diterima_at: string | null;
  resep_signa: string | null;
};
export type RingkasUdd = { total: number; belum: number } & Record<Exclude<StatusUdd, "BATAL">, number>;
export type LabelUdd = { unit: string | null; tanggal: string; items: DosisUdd[] };

export const STATUS_UDD: Record<StatusUdd, { label: string; tone: Tone }> = {
  DISIAPKAN: { label: "Disiapkan", tone: "info" },
  DIKIRIM: { label: "Dikirim", tone: "primary" },
  DITERIMA: { label: "Diterima ruangan", tone: "success" },
  DIKEMBALIKAN: { label: "Dikembalikan", tone: "warning" },
  DIRETUR: { label: "Diretur", tone: "neutral" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const STATUS_EMAR: Record<string, { label: string; tone: Tone }> = {
  DIJADWALKAN: { label: "Dijadwalkan", tone: "neutral" },
  DIBERIKAN: { label: "Diberikan", tone: "success" },
  DITUNDA: { label: "Ditunda", tone: "warning" },
  DITOLAK_PASIEN: { label: "Ditolak pasien", tone: "danger" },
  TIDAK_DIBERIKAN: { label: "Tidak diberikan", tone: "danger" },
  DIHENTIKAN: { label: "Dihentikan", tone: "neutral" },
};
/** Jenis unit rawat (ruangan yang punya jadwal eMAR rawat inap). */
export const JENIS_RUANG_RAWAT = ["RAWAT_INAP", "ICU", "HCU", "ICCU", "NICU", "PICU", "PERINATOLOGI", "JIWA"];

export function useUdd(unitId: string, tanggal: string) {
  return useQuery({
    queryKey: [...fkKeys.udd, "jadwal", unitId, tanggal],
    queryFn: async ({ signal }) => {
      const r = await api.list<DosisUdd>(`${fk}/udd`, { unit_id: unitId, tanggal }, signal);
      return { data: r.data, meta: r.meta as unknown as { tanggal: string; ringkas: RingkasUdd } };
    },
    enabled: Boolean(unitId),
    placeholderData: keepPreviousData,
  });
}
export const useUddRetur = (unitId: string) =>
  useQuery({ queryKey: [...fkKeys.udd, "retur", unitId], queryFn: ({ signal }) => api.get<DosisUdd[]>(`${fk}/udd/retur`, { unit_id: unitId }, signal), enabled: Boolean(unitId) });

