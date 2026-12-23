/**
 * Hook & aturan data KIA OBSTETRI (backend /api/v1/kia-obstetri — modul kia-obstetri, migrasi 809).
 *   GET    /kia-obstetri/definisi
 *   GET    /kia-obstetri/kunjungan/:kid/persalinan    { kunjungan, data|null, saran|null }
 *   PUT    /kia-obstetri/kunjungan/:kid/persalinan    simpan (upsert); grup Robson dihitung server
 *   DELETE /kia-obstetri/kunjungan/:kid/persalinan
 *   GET    /kia-obstetri/robson?dari&sampai[&format=csv]
 *   GET    /kia-obstetri/gelang-bayi/:kid             identitas ibu & data lahir untuk gelang bayi
 * Izin backend: baca rme.lihat / pelaporan.lihat; tulis rme.tulis; laporan pelaporan.lihat / mutu.lihat.
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Onset = "SPONTAN" | "INDUKSI" | "SC_SEBELUM_PERSALINAN";
export type Presentasi = "KEPALA" | "SUNGSANG" | "LINTANG";
export type MetodeInduksi = "MISOPROSTOL" | "OKSITOSIN" | "BALON_KATETER" | "AMNIOTOMI" | "LAINNYA";
export type CaraPersalinan = "SPONTAN" | "SPONTAN_PENYULIT" | "VAKUM" | "FORSEP" | "SC";

export type Opsi<T = string> = { value: T; label: string };
export type GrupRobsonDef = { grup: string; label: string; sub?: { grup: string; label: string }[] };
export type DefinisiObstetri = {
  onset: Opsi<Onset>[];
  presentasi: Opsi<Presentasi>[];
  induksi_metode: Opsi<MetodeInduksi>[];
  cara_persalinan: Opsi<CaraPersalinan>[];
  sc_kategori: Opsi<number>[];
  robson: GrupRobsonDef[];
  target_ddi_menit: Record<string, number>;
};

export type PersalinanRingkas = {
  id: number;
  kunjungan_id: number;
  pasien_id: number;
  mulai_kala1_at: string | null;
  pembukaan_lengkap_at: string | null;
  lahir_bayi_at: string | null;
  lahir_plasenta_at: string | null;
  akhir_kala4_at: string | null;
  paritas: number | null;
  riwayat_sc: number | null;
  onset: Onset | null;
  induksi_metode: MetodeInduksi[];
  jumlah_janin: number | null;
  presentasi: Presentasi | null;
  usia_gestasi_minggu: number | null;
  cara_persalinan: CaraPersalinan | null;
  indikasi_sc: string | null;
  sc_kategori: number | null;
  sc_keputusan_at: string | null;
  sc_insisi_at: string | null;
  perdarahan_ml: number | null;
  robekan_perineum: number | null;
  robson_group: string | null;
  catatan: string | null;
  updated_at: string;
  durasi: { kala1_menit: number | null; kala2_menit: number | null; kala3_menit: number | null; kala4_menit: number | null };
  ddi_menit: number | null;
  robson_kurang: string[];
};

export type PersalinanResp = {
  kunjungan: { id: number; jenis: string; jenis_kelamin: "L" | "P" | null; pasien_id: number };
  data: PersalinanRingkas | null;
  saran: { lahir_bayi_at: string | null; jumlah_janin: number | null; usia_gestasi_minggu: number | null; cara_persalinan: CaraPersalinan | null } | null;
};

export type PersalinanBody = Omit<PersalinanRingkas, "id" | "kunjungan_id" | "pasien_id" | "robson_group" | "updated_at" | "durasi" | "ddi_menit" | "robson_kurang">;

export type BarisRobson = { grup: string; label: string; n: number; sc: number; ukuran_relatif_pct: number | null; angka_sc_pct: number | null; kontribusi_absolut_pct: number | null; kontribusi_relatif_pct: number | null };
export type LaporanRobson = {
  periode: { dari: string; sampai: string };
  jumlah_catatan: number;
  robson: { total: number; total_sc: number; angka_sc_pct: number | null; tidak_terklasifikasi: number; grup: (BarisRobson & { sub?: BarisRobson[] })[] };
  ddi: { kategori: number; label: string; n: number; n_lengkap: number; median_menit: number | null; maks_menit: number | null; target_menit: number | null; patuh: number | null; kepatuhan_pct: number | null }[];
  ddi_tidak_sesuai: { kunjungan_id: number; no_registrasi: string; kategori: number; menit: number | null; target: number | null }[];
  target_ddi_menit: Record<string, number>;
};

export type GelangBayi = {
  bayi: { pasien_id: number; no_rm: string; nama: string; jenis_kelamin: "L" | "P"; waktu_lahir: string | null; jam_lahir_tercatat: boolean; kelahiran_ke: number | null };
  ibu: { pasien_id: number | null; no_rm: string | null; nama: string } | null;
  kelahiran: { id: number; urutan: number; jumlah_bayi: number; berat_lahir_gram: number | null } | null;
};

export const kunciPersalinan = (kid: number) => ["kia-obstetri", "persalinan", kid] as const;

export function useDefinisiObstetri() {
  return useQuery({ queryKey: ["kia-obstetri", "definisi"], queryFn: () => api.get<DefinisiObstetri>("/kia-obstetri/definisi"), staleTime: 60 * 60_000 });
}

export function usePersalinan(kid: number) {
  return useQuery({ queryKey: kunciPersalinan(kid), queryFn: () => api.get<PersalinanResp>(`/kia-obstetri/kunjungan/${kid}/persalinan`) });
}

export function usePersalinanMutation<V, R = unknown>(kid: number, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: kunciPersalinan(kid) });
      qc.invalidateQueries({ queryKey: ["kia-obstetri", "robson"] });
    },
  });
}

export function useLaporanRobson(dari: string, sampai: string) {
  return useQuery({ queryKey: ["kia-obstetri", "robson", dari, sampai], queryFn: () => api.get<LaporanRobson>("/kia-obstetri/robson", { dari: dari || undefined, sampai: sampai || undefined }) });
}

/** Data tambahan gelang bayi (hanya dipanggil untuk pasien < 1 tahun). */
export function useGelangBayi(kid: number, aktif: boolean) {
  return useQuery({ queryKey: ["kia-obstetri", "gelang-bayi", kid], queryFn: () => api.get<GelangBayi>(`/kia-obstetri/gelang-bayi/${kid}`), enabled: aktif, retry: false });
}

// -----------------------------------------------------------------------------
// Pratinjau Robson di form — CERMIN klasifikasiRobson() backend kia-obstetri/robson.js
// (nilai yang tersimpan tetap dihitung server).
// -----------------------------------------------------------------------------
export function klasifikasiRobson(d: { paritas: number | null; riwayat_sc: number | null; onset: Onset | null; jumlah_janin: number | null; presentasi: Presentasi | null; usia_gestasi_minggu: number | null }): string | null {
  const { paritas, riwayat_sc: sc, onset, jumlah_janin: janin, presentasi, usia_gestasi_minggu: gestasi } = d;
  if (paritas === null || sc === null || !onset || janin === null || !presentasi || gestasi === null) return null;
  if (janin < 1 || (paritas === 0 && sc > 0) || sc > paritas) return null;
  if (janin >= 2) return "8";
  if (presentasi === "LINTANG") return "9";
  if (presentasi === "SUNGSANG") return paritas === 0 ? "6" : "7";
  if (gestasi < 37) return "10";
  if (paritas === 0) return onset === "SPONTAN" ? "1" : onset === "INDUKSI" ? "2a" : "2b";
  if (sc >= 1) return "5";
  return onset === "SPONTAN" ? "3" : onset === "INDUKSI" ? "4a" : "4b";
}

/** Label grup Robson (mis. "2a") dari definisi backend. */
export function labelRobson(def: GrupRobsonDef[] | undefined, grup: string | null | undefined): string {
  if (!grup || !def) return "";
  const utama = def.find((g) => g.grup === grup.replace(/[ab]$/, ""));
  if (!utama) return "";
  const sub = utama.sub?.find((s) => s.grup === grup);
  return sub ? `${utama.label} — ${sub.label}` : utama.label;
}

/** Menit → "1 j 25 mnt". */
export function teksMenit(m: number | null | undefined): string {
  if (m === null || m === undefined) return "-";
  const j = Math.floor(m / 60);
  const s = m % 60;
  return j ? `${j} j ${s} mnt` : `${s} mnt`;
}
