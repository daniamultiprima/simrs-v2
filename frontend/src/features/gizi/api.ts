/**
 * Hook data modul Gizi — backend /api/v1/gizi.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type WaktuMakan = "PAGI" | "SNACK_PAGI" | "SIANG" | "SNACK_SORE" | "MALAM";
export const WAKTU_MAKAN: { value: WaktuMakan; label: string }[] = [
  { value: "PAGI", label: "Pagi" },
  { value: "SNACK_PAGI", label: "Snack pagi" },
  { value: "SIANG", label: "Siang" },
  { value: "SNACK_SORE", label: "Snack sore" },
  { value: "MALAM", label: "Malam" },
];
export const BENTUK = ["BIASA", "LUNAK", "SARING", "CAIR", "SONDE", "PUASA"] as const;
export const labelWaktu = (w: string) => WAKTU_MAKAN.find((x) => x.value === w)?.label ?? w;

export type DietOrder = {
  id: number;
  kunjungan_id: number;
  tanggal_mulai: string;
  tanggal_selesai: string | null;
  jenis_diet: string;
  jenis_diet_nama: string | null;
  bentuk_makanan: (typeof BENTUK)[number];
  waktu_makan: WaktuMakan[];
  kalori: number | null;
  alergi: string | null;
  pantangan: string | null;
  catatan: string | null;
  status: "AKTIF" | "SELESAI" | "BATAL";
  pemesan_nama: string | null;
};

export type GiziAsesmen = {
  id: number;
  waktu: string;
  asesmen: string | null;
  diagnosis: string | null;
  diagnosis_domain: "NI" | "NC" | "NB" | null;
  diagnosis_kode: string | null;
  intervensi: string | null;
  monitoring: string | null;
  evaluasi: string | null;
  berat_badan: number | string | null;
  tinggi_badan: number | string | null;
  lila: number | string | null;
  kebutuhan_kalori: number | null;
  kebutuhan_protein: number | string | null;
  petugas_nama: string | null;
};

/** Domain diagnosis gizi terstandar (IDNT / Nutrition Care Process). */
export const DOMAIN_DIAGNOSIS: { value: "NI" | "NC" | "NB"; label: string; contoh: string }[] = [
  { value: "NI", label: "NI — Asupan (intake)", contoh: "mis. NI-2.1 Asupan oral tidak adekuat, NI-5.8.2 Asupan karbohidrat berlebih" },
  { value: "NC", label: "NC — Klinis", contoh: "mis. NC-1.1 Kesulitan menelan, NC-3.1 Berat badan kurang, NC-3.3 Obesitas" },
  { value: "NB", label: "NB — Perilaku & lingkungan", contoh: "mis. NB-1.1 Kurang pengetahuan terkait makanan & gizi, NB-3.1 Konsumsi makanan tidak aman" },
];

/** Hasil skrining gizi terbaru (MST / NRS-2002 / STRONGkids). */
export type HasilSkrining = { kode: string; instrumen: string; total: number; kategori: string | null; risiko: "RENDAH" | "SEDANG" | "TINGGI" | null; berisiko: boolean; waktu: string };
export const NAMA_INSTRUMEN: Record<string, string> = { SKRINING_GIZI_MST: "MST", SKRINING_GIZI_NRS2002: "NRS-2002", SKRINING_GIZI_STRONGKIDS: "STRONGkids" };

/** Skala Comstock 6 poin — persentase makanan yang TERSISA. */
export const SKALA_SISA = [
  { value: 0, label: "0% · habis" },
  { value: 25, label: "25% · sisa ¼" },
  { value: 50, label: "50% · sisa ½" },
  { value: 75, label: "75% · sisa ¾" },
  { value: 95, label: "95% · dimakan 1 sdm" },
  { value: 100, label: "100% · utuh" },
];

export type PasienRawatGizi = {
  kunjungan_id: number;
  no_registrasi: string;
  unit_id: number;
  unit_nama: string;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  umur: string;
  alergi: string | null;
  bed_label: string | null;
  dpjp_nama: string | null;
  diet_id: number | null;
  jenis_diet_nama: string | null;
  bentuk_makanan: string | null;
  waktu_makan: WaktuMakan[] | null;
  kalori: number | null;
  pantangan: string | null;
  skor_mst: { total: number; kategori: string | null } | null;
  umur_tahun: number;
  skrining: HasilSkrining | null;
  skrining_disarankan: string;
  peringatan_alergi: string | null;
};

export type Distribusi = {
  id: number;
  tanggal: string;
  waktu_makan: WaktuMakan;
  diet_order_id: number;
  unit_id: number;
  unit_nama: string;
  bed_label: string | null;
  status: "DISIAPKAN" | "DIANTAR" | "DITUNDA";
  sisa_persen: number | null;
  sisa_komponen: Record<string, number | null> | null;
  catatan: string | null;
  no_rm: string;
  pasien_nama: string;
  tanggal_lahir: string;
  jenis_kelamin: "L" | "P";
  alergi_pasien: string | null;
  jenis_diet_nama: string | null;
  bentuk_makanan: string;
  kalori: number | null;
  alergi: string | null;
  pantangan: string | null;
  catatan_diet: string | null;
};

export function useJenisDiet() {
  return useQuery({ queryKey: ["referensi", "DIET"], queryFn: () => api.get<{ value: string; label: string }[]>("/lookup/referensi/DIET"), staleTime: 10 * 60_000 });
}

export function usePasienRawatGizi(unitId?: string) {
  return useQuery({ queryKey: ["gizi", "pasien", unitId], queryFn: () => api.get<PasienRawatGizi[]>("/gizi/pasien-rawat", { unit_id: unitId || undefined }) });
}

export type GiziKunjungan = { asesmen: GiziAsesmen[]; orders: DietOrder[]; aktif: DietOrder | null; alergi_pasien: string | null; skrining: HasilSkrining | null; skrining_disarankan: string };

export function useGiziKunjungan(kid: number) {
  return useQuery({ queryKey: ["gizi", "kunjungan", kid], queryFn: () => api.get<GiziKunjungan>(`/gizi/kunjungan/${kid}`) });
}

type AggSisa = { porsi: number; tercatat: number; rata_sisa: number | null; porsi_sisa_tinggi: number };
export type LaporanSisa = {
  dari: string;
  sampai: string;
  ambang_persen: number;
  ringkasan: AggSisa & { memenuhi_spm: boolean | null };
  per_unit: (AggSisa & { unit_id: number; unit_nama: string })[];
  per_diet: (AggSisa & { jenis_diet: string; jenis_diet_nama: string | null })[];
  per_waktu: (AggSisa & { waktu_makan: WaktuMakan })[];
  pasien_asupan_kurang: (AggSisa & { kunjungan_id: number; no_rm: string; pasien_nama: string; unit_nama: string })[];
};

export function useLaporanSisa(params: { dari: string; sampai: string; unit_id?: string }, enabled: boolean) {
  return useQuery({ queryKey: ["gizi", "sisa", params], queryFn: () => api.get<LaporanSisa>("/gizi/sisa-makanan", params), enabled });
}

export function useDistribusi(params: { tanggal: string; waktu_makan?: string; unit_id?: string; status?: string }) {
  return useQuery({ queryKey: ["gizi", "distribusi", params], queryFn: () => api.get<Distribusi[]>("/gizi/distribusi", params) });
}

export function useGiziMutation<V, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["gizi"] }) });
}

// =============================================================================
// REGISTER GIZI BURUK & STUNTING ANAK (PROGNAS SIGIZI — /gizi/kasus-anak, migrasi 653)
// =============================================================================
export type StatusBbTb = "GIZI_BURUK" | "GIZI_KURANG" | "GIZI_BAIK" | "RISIKO_GIZI_LEBIH" | "GIZI_LEBIH" | "OBESITAS";
export type StatusTbU = "SANGAT_PENDEK" | "PENDEK" | "NORMAL" | "TINGGI";
export type StatusBbU = "SANGAT_KURANG" | "KURANG" | "NORMAL" | "RISIKO_LEBIH";
export type Edema = "TIDAK" | "+" | "++" | "+++";
export type Tatalaksana = "RAWAT_INAP" | "RAWAT_JALAN";
export type KeluaranGizi = "DALAM_PERAWATAN" | "SEMBUH" | "PERBAIKAN" | "DIRUJUK" | "PULANG_APS" | "MENINGGAL";

export type KasusAnak = {
  id: number;
  pasien_id: number;
  kunjungan_id: number | null;
  tanggal_ukur: string;
  umur_bulan: number;
  berat_kg: number;
  tinggi_cm: number;
  cara_ukur: "TERLENTANG" | "BERDIRI";
  lila_cm: number | null;
  edema: Edema;
  zs_bb_u: number | null;
  zs_tb_u: number | null;
  zs_bb_tb: number | null;
  status_bb_tb: StatusBbTb | null;
  status_tb_u: StatusTbU | null;
  status_bb_u: StatusBbU | null;
  gizi_buruk: number;
  stunting: number;
  komplikasi: number;
  komplikasi_ket: string | null;
  tatalaksana: Tatalaksana;
  keluaran: KeluaranGizi;
  tanggal_keluar: string | null;
  dirujuk_ke: string | null;
  catatan: string | null;
  dicatat_oleh: number;
  created_at: string;
  updated_at: string;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: "L" | "P";
  tanggal_lahir: string;
  nama_ibu: string | null;
  alamat: string | null;
  no_hp: string | null;
  no_registrasi: string | null;
  kunjungan_jenis: "RJ" | "IGD" | "RI" | null;
  dicatat_nama: string | null;
  kriteria_gizi_buruk: string[];
  peringatan: string[];
};

export type PrefillKasusAnak = {
  pasien: { id: number; no_rm: string; nama: string; jenis_kelamin: "L" | "P"; tanggal_lahir: string | null; nama_ibu: string | null; alamat: string | null; no_hp: string | null };
  tanggal: string;
  umur_bulan: number | null;
  boleh_dicatat: boolean;
  cara_ukur_disarankan: "TERLENTANG" | "BERDIRI" | null;
  kunjungan: { id: number; no_registrasi: string; jenis: "RJ" | "IGD" | "RI"; status: string; waktu_daftar: string; unit_nama: string }[];
  ukur_terakhir: { sumber: "TTV" | "ASESMEN_GIZI"; waktu: string; berat_badan: number | null; tinggi_badan: number | null; lila: number | null } | null;
  riwayat: KasusAnak[];
};

export type KasusAnakInput = {
  pasien_id?: number;
  kunjungan_id: number | null;
  tanggal_ukur: string;
  berat_kg: number | null;
  tinggi_cm: number | null;
  cara_ukur: "TERLENTANG" | "BERDIRI" | "";
  lila_cm: number | null;
  edema: Edema;
  zs_bb_u: number | null;
  zs_tb_u: number | null;
  zs_bb_tb: number | null;
  komplikasi: boolean;
  komplikasi_ket: string | null;
  tatalaksana: Tatalaksana | "";
  keluaran: KeluaranGizi;
  tanggal_keluar: string | null;
  dirujuk_ke: string | null;
  catatan: string | null;
};

export const LABEL_STATUS_GIZI: Record<string, string> = {
  GIZI_BURUK: "Gizi buruk", GIZI_KURANG: "Gizi kurang", GIZI_BAIK: "Gizi baik", RISIKO_GIZI_LEBIH: "Berisiko gizi lebih", GIZI_LEBIH: "Gizi lebih", OBESITAS: "Obesitas",
  SANGAT_PENDEK: "Sangat pendek", PENDEK: "Pendek", NORMAL: "Normal", TINGGI: "Tinggi", SANGAT_KURANG: "BB sangat kurang", KURANG: "BB kurang", RISIKO_LEBIH: "Risiko BB lebih",
};
export const KELUARAN_GIZI: { value: KeluaranGizi; label: string }[] = [
  { value: "DALAM_PERAWATAN", label: "Dalam perawatan" },
  { value: "PERBAIKAN", label: "Perbaikan" },
  { value: "SEMBUH", label: "Sembuh" },
  { value: "DIRUJUK", label: "Dirujuk" },
  { value: "PULANG_APS", label: "Pulang APS" },
  { value: "MENINGGAL", label: "Meninggal" },
];
export const TATALAKSANA_GIZI: { value: Tatalaksana; label: string }[] = [
  { value: "RAWAT_INAP", label: "Rawat inap (fase stabilisasi)" },
  { value: "RAWAT_JALAN", label: "Rawat jalan" },
];

/**
 * Pratinjau klasifikasi di layar (cermin backend gizi-anak.rules.js — server tetap penentu).
 * Permenkes 2/2020 & Kemenkes 2019 (gizi buruk: BB/TB < −3 SD, LiLA < 11,5 cm umur 6–59 bln, edema bilateral).
 */
export function pratinjauGizi(m: { umur_bulan: number | null; lila_cm: number | null; edema: Edema; zs_bb_u: number | null; zs_tb_u: number | null; zs_bb_tb: number | null }) {
  const ok = (n: number | null) => n !== null && Number.isFinite(n);
  const bbtb = !ok(m.zs_bb_tb) ? null : m.zs_bb_tb! < -3 ? "GIZI_BURUK" : m.zs_bb_tb! < -2 ? "GIZI_KURANG" : m.zs_bb_tb! <= 1 ? "GIZI_BAIK" : m.zs_bb_tb! <= 2 ? "RISIKO_GIZI_LEBIH" : m.zs_bb_tb! <= 3 ? "GIZI_LEBIH" : "OBESITAS";
  const tbu = !ok(m.zs_tb_u) ? null : m.zs_tb_u! < -3 ? "SANGAT_PENDEK" : m.zs_tb_u! < -2 ? "PENDEK" : m.zs_tb_u! <= 3 ? "NORMAL" : "TINGGI";
  const bbu = !ok(m.zs_bb_u) ? null : m.zs_bb_u! < -3 ? "SANGAT_KURANG" : m.zs_bb_u! < -2 ? "KURANG" : m.zs_bb_u! <= 1 ? "NORMAL" : "RISIKO_LEBIH";
  const kriteria: string[] = [];
  if (bbtb === "GIZI_BURUK") kriteria.push("BB/TB < −3 SD");
  if (ok(m.lila_cm) && m.umur_bulan !== null && m.umur_bulan >= 6 && m.umur_bulan < 60 && m.lila_cm! < 11.5) kriteria.push("LiLA < 11,5 cm");
  if (m.edema !== "TIDAK") kriteria.push(`Edema bilateral ${m.edema}`);
  return { status_bb_tb: bbtb, status_tb_u: tbu, status_bb_u: bbu, gizi_buruk: kriteria.length > 0, stunting: tbu === "SANGAT_PENDEK" || tbu === "PENDEK", kriteria };
}

export type FilterKasusAnak = { dari?: string; sampai?: string; q?: string; kategori?: string; tatalaksana?: string; keluaran?: string; page?: number; limit?: number };

export function useKasusAnakList(params: FilterKasusAnak) {
  return useQuery({
    queryKey: ["gizi", "kasus-anak", "list", params],
    queryFn: ({ signal }) => api.list<KasusAnak>("/gizi/kasus-anak", params, signal),
    placeholderData: keepPreviousData,
  });
}

export function usePrefillKasusAnak(pasienId: number | null, tanggal: string) {
  return useQuery({
    queryKey: ["gizi", "kasus-anak", "prefill", pasienId, tanggal],
    queryFn: ({ signal }) => api.get<PrefillKasusAnak>("/gizi/kasus-anak/prefill", { pasien_id: pasienId, tanggal }, signal),
    enabled: Boolean(pasienId) && /^\d{4}-\d{2}-\d{2}$/.test(tanggal),
  });
}

export function useSimpanKasusAnak() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id?: number; body: KasusAnakInput }) => (v.id ? api.patch<KasusAnak>(`/gizi/kasus-anak/${v.id}`, v.body) : api.post<KasusAnak>("/gizi/kasus-anak", v.body)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gizi", "kasus-anak"] });
      qc.invalidateQueries({ queryKey: ["prognas"] });
    },
  });
}

export function useHapusKasusAnak() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; alasan: string }) => api.delete<{ id: number }>(`/gizi/kasus-anak/${v.id}`, { alasan: v.alasan }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["gizi", "kasus-anak"] });
      qc.invalidateQueries({ queryKey: ["prognas"] });
    },
  });
}
