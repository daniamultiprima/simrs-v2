/**
 * Hook & tipe data USG terstruktur (backend /api/v1/usg, migrasi 819).
 * Hitungan (UK CRL/biometri, HPL USG, TBJ Hadlock, persentil INTERGROWTH-21st/Hadlock, temuan) SELALU dari
 * server (modules/usg/usg.rumus.js) — form memakai POST /usg/pratinjau agar satu sumber kebenaran.
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/use-debounce";

export type Opsi = { value: string; label: string };
export type JenisUsg = "OBSTETRI" | "GINEKOLOGI" | "ABDOMEN" | "LAINNYA";
export type StatusUsg = "DRAF" | "FINAL";

export type UsgDefinisi = {
  jenis: Opsi[];
  cara: Opsi[];
  presentasi: Opsi[];
  lokasi: Opsi[];
  korionisitas: Opsi[];
  plasenta: Opsi[];
  anatomi: Opsi[];
  status_anatomi: Opsi[];
  cairan_kualitatif: Opsi[];
  ua_edf: Opsi[];
  posisi_uterus: Opsi[];
  miometrium: Opsi[];
  pola_endometrium: Opsi[];
  iud: Opsi[];
  lesi_ovarium: Opsi[];
  orads: Opsi[];
  cairan_bebas: Opsi[];
  organ: Opsi[];
  status_organ: Opsi[];
  hidronefrosis: Opsi[];
  referensi: string[];
};

export type Num = number | null;
export type Janin = {
  label?: string;
  msd_mm?: Num;
  yolk_sac?: boolean | null;
  aktivitas_jantung?: string | null;
  djj?: Num;
  gerak?: string | null;
  presentasi?: string | null;
  crl_mm?: Num;
  nt_mm?: Num;
  bpd_mm?: Num;
  hc_mm?: Num;
  ac_mm?: Num;
  fl_mm?: Num;
  sdp_cm?: Num;
  jenis_kelamin?: string | null;
  anatomi?: Record<string, string>;
  anomali_catatan?: string | null;
  ua_pi?: Num;
  ua_edf?: string | null;
  mca_pi?: Num;
};
export type DetailObstetri = {
  lokasi?: string | null;
  korionisitas?: string | null;
  janin: Janin[];
  cairan?: { afi_q1?: Num; afi_q2?: Num; afi_q3?: Num; afi_q4?: Num; sdp_cm?: Num; kualitatif?: string | null };
  plasenta?: { lokasi?: string | null; grade?: Num; menutupi_ostium?: boolean | null; jarak_ostium_mm?: Num; kelainan?: string | null };
  serviks?: { panjang_mm?: Num };
};
export type Ovarium = { tervisualisasi?: boolean | null; panjang_mm?: Num; lebar_mm?: Num; ap_mm?: Num; folikel?: Num; lesi?: string | null; lesi_ukuran_mm?: Num; orads?: Num; catatan?: string | null };
export type DetailGinekologi = {
  menopause?: boolean | null;
  perdarahan_pascamenopause?: boolean | null;
  uterus?: { posisi?: string | null; panjang_mm?: Num; lebar_mm?: Num; ap_mm?: Num; miometrium?: string | null; mioma?: { lokasi?: string | null; ukuran_mm?: Num }[]; endometrium_mm?: Num; endometrium_pola?: string | null; iud?: string | null; catatan?: string | null };
  ovarium_kanan?: Ovarium;
  ovarium_kiri?: Ovarium;
  cairan_bebas?: string | null;
};
export type Organ = { status?: string | null; ukuran_mm?: Num; dinding_mm?: Num; panjang_mm?: Num; lebar_mm?: Num; ap_mm?: Num; residu_ml?: Num; hidronefrosis?: string | null; batu?: boolean | null; catatan?: string | null };
export type DetailAbdomen = { organ: Record<string, Organ> };
export type DetailUsg = DetailObstetri | DetailGinekologi | DetailAbdomen | Record<string, never>;

export type Centil = { z: number; p: number; rerata?: number } | null;
export type Temuan = { kode: string; tingkat: "warning" | "danger"; pesan: string; janin?: string };
export type HitungJanin = {
  label: string;
  uk_crl_hari: Num;
  uk_biometri: { bpd: Num; hc: Num; ac: Num; fl: Num };
  uk_komposit_hari: Num;
  metode_komposit: string | null;
  uk_usg_hari: Num;
  metode_uk: string | null;
  tbj: { gram: number; metode: string } | null;
  centil: { bpd: Centil; hc: Centil; ac: Centil; fl: Centil; tbj: Centil };
};
export type Hitung = {
  flags: Temuan[];
  // Obstetri
  uk_hpht_hari?: Num;
  uk_acuan_hari?: Num;
  sumber_acuan?: string | null;
  uk_usg_hari?: Num;
  sumber_uk_usg?: string | null;
  hpl_usg?: string | null;
  selisih_hari?: Num;
  ambang_hari?: Num;
  koreksi?: { saran: boolean; alasan: string; hpl?: string; catatan?: string } | null;
  trimester?: Num;
  afi_cm?: Num;
  diskordansi_persen?: Num;
  janin?: HitungJanin[];
  // Ginekologi / abdomen
  volume_uterus_ml?: Num;
  volume_ovarium_ml?: { kanan: Num; kiri: Num };
  volume_prostat_ml?: Num;
  organ_abnormal?: string[];
};

export type UsgPemeriksaan = {
  id: number;
  kunjungan_id: number;
  pasien_id: number;
  jenis: JenisUsg;
  trimester: number | null;
  kehamilan_id: number | null;
  kia_anc_id: number | null;
  order_item_id: number | null;
  order_id: number | null;
  no_order: string | null;
  order_status: string | null;
  layanan_nama: string | null;
  no_registrasi: string;
  waktu: string;
  pemeriksa_id: number | null;
  pemeriksa_nama: string | null;
  dokter_id: number | null;
  dokter_nama: string | null;
  dokter_sip: string | null;
  dokter_spesialisasi: string | null;
  cara: string | null;
  alat: string | null;
  indikasi: string | null;
  hpht: string | null;
  uk_usg_hari: number | null;
  hpl_usg: string | null;
  jumlah_janin: number | null;
  tbj_gram: number | null;
  detail: DetailUsg;
  temuan: string | null;
  kesimpulan: string | null;
  saran: string | null;
  gambar_cetak: number[];
  status: StatusUsg;
  final_at: string | null;
  koreksi_hpl_at: string | null;
  hitung: Hitung;
  ringkasan: { uraian: string; kesan: string };
};
export type LampiranUsg = { id: number; nama_asli: string; mime: string; ukuran: number; keterangan: string | null; created_at: string; url: string };
export type KehamilanRingkas = { id: number; gravida?: number; partus?: number; abortus?: number; hidup?: number | null; hpht: string | null; hpl: string; hpl_dasar: "HPHT" | "USG"; status: string; tanggal_selesai?: string | null };
export type UsgDetail = UsgPemeriksaan & {
  kehamilan: KehamilanRingkas | null;
  pasien: { id: number; no_rm: string; nama: string; nik: string | null; jenis_kelamin: "L" | "P" | null; tanggal_lahir: string | null; alamat: string | null } | null;
  lampiran: LampiranUsg[];
};
export type OrderUsg = { order_item_id: number; order_id: number; status: string; no_order: string; order_status: string; layanan_nama: string; layanan_kode: string; usg_id: number | null };
export type UsgKunjungan = {
  kunjungan: { id: number; pasien_id: number; jenis: string; status: string; jenis_kelamin: "L" | "P" | null; tanggal_lahir: string | null; tanggal_daftar: string; pasien_nama: string; no_rm: string };
  kehamilan: KehamilanRingkas | null;
  pemeriksaan: UsgPemeriksaan[];
  order_usg: OrderUsg[];
};
export type TitikGrafik = {
  usg_id: number;
  tanggal: string;
  status: StatusUsg;
  janin: string;
  uk_hari: number | null;
  uk_sumber: "acuan" | "usg";
  bpd_mm: Num;
  hc_mm: Num;
  ac_mm: Num;
  fl_mm: Num;
  crl_mm: Num;
  tbj_gram: Num;
  centil: Partial<Record<"bpd" | "hc" | "ac" | "fl" | "tbj", Centil>>;
};
export type BarisKurva = { minggu: number } & Record<string, number | null>;
export type GrafikUsg = { kehamilan: KehamilanRingkas & { pasien_id: number }; titik: TitikGrafik[]; kurva: BarisKurva[] };
export type DaftarUsg = {
  id: number;
  kunjungan_id: number;
  pasien_id: number;
  jenis: JenisUsg;
  trimester: number | null;
  waktu: string;
  status: StatusUsg;
  uk_usg_hari: number | null;
  hpl_usg: string | null;
  jumlah_janin: number | null;
  tbj_gram: number | null;
  kesimpulan: string | null;
  order_item_id: number | null;
  kehamilan_id: number | null;
  no_rm: string;
  pasien_nama: string;
  no_registrasi: string;
  unit_nama: string | null;
  pemeriksa_nama: string | null;
  dokter_nama: string | null;
};

export const usgKeys = {
  semua: ["usg"] as const,
  kunjungan: (kid: number) => ["usg", "kunjungan", kid] as const,
  detail: (id: number) => ["usg", "detail", id] as const,
  pasien: (pid: number) => ["usg", "pasien", pid] as const,
  grafik: (hid: number) => ["usg", "grafik", hid] as const,
};

export function useUsgDefinisi() {
  return useQuery({ queryKey: ["usg", "definisi"], queryFn: () => api.get<UsgDefinisi>("/usg/definisi"), staleTime: Infinity });
}
export function useUsgKunjungan(kid: number) {
  return useQuery({ queryKey: usgKeys.kunjungan(kid), queryFn: () => api.get<UsgKunjungan>(`/usg/kunjungan/${kid}`), enabled: kid > 0 });
}
export function useUsgDetail(id: number | null) {
  return useQuery({ queryKey: usgKeys.detail(id ?? 0), queryFn: () => api.get<UsgDetail>(`/usg/${id}`), enabled: Boolean(id) });
}
export function useUsgPasien(pid: number) {
  return useQuery({ queryKey: usgKeys.pasien(pid), queryFn: () => api.get<UsgPemeriksaan[]>(`/usg/pasien/${pid}`), enabled: pid > 0 });
}
export function useUsgGrafik(hid: number | null | undefined) {
  return useQuery({ queryKey: usgKeys.grafik(hid ?? 0), queryFn: () => api.get<GrafikUsg>(`/usg/kehamilan/${hid}/grafik`), enabled: Boolean(hid) });
}
export function useUsgDaftar(p: { dari: string; sampai: string; jenis?: string; status?: string; q?: string }) {
  return useQuery({
    queryKey: ["usg", "daftar", p],
    queryFn: ({ signal }) => api.get<DaftarUsg[]>("/usg/daftar", { dari: p.dari, sampai: p.sampai, jenis: p.jenis || undefined, status: p.status || undefined, q: p.q || undefined }, signal),
    placeholderData: keepPreviousData,
  });
}

/** Pratinjau hitungan dari isian form (debounce 400 ms). */
export function usePratinjauUsg(input: { jenis: JenisUsg; waktu: string; hpht?: string | null; kehamilan_id?: number | null; detail: unknown }) {
  const v = useDebounce(input, 400);
  return useQuery({
    queryKey: ["usg", "pratinjau", v],
    queryFn: () => api.post<{ hitung: Hitung; valid: boolean; galat: Record<string, string> | null }>("/usg/pratinjau", { ...v, hpht: v.hpht || null, kehamilan_id: v.kehamilan_id || null }),
    enabled: v.jenis !== "LAINNYA" && Boolean(v.waktu),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/** Mutasi apa pun → muat ulang data USG, ANC (usg_hasil/HPL) & order penunjang (hasil_teks). */
export function useUsgMutation<V = void, R = unknown>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: usgKeys.semua });
      void qc.invalidateQueries({ queryKey: ["kia-maternal"] });
      void qc.invalidateQueries({ queryKey: ["penunjang"] });
    },
  });
}

// -----------------------------------------------------------------------------
// Utilitas tampilan
// -----------------------------------------------------------------------------
export const teksUk = (hari: number | null | undefined) => (hari === null || hari === undefined ? "-" : `${Math.floor(hari / 7)}+${hari % 7} mg`);
export const labelDari = (opsi: Opsi[] | undefined, v: string | null | undefined) => opsi?.find((o) => o.value === v)?.label ?? v ?? "-";
export const teksCentil = (c: Centil | undefined) => (c ? `p${c.p < 1 ? "<1" : c.p > 99 ? ">99" : Math.round(c.p)} · z ${c.z > 0 ? "+" : ""}${c.z.toFixed(2).replace(".", ",")}` : "-");
export const nadaCentil = (c: Centil | undefined): "danger" | "warning" | "success" | "neutral" => (!c ? "neutral" : c.p < 3 || c.p > 97 ? "danger" : c.p < 10 || c.p > 90 ? "warning" : "success");
export const LABEL_JENIS: Record<JenisUsg, string> = { OBSTETRI: "Obstetri", GINEKOLOGI: "Ginekologi", ABDOMEN: "Abdomen", LAINNYA: "Lainnya" };
export const IZIN_LIHAT_USG = ["rme.lihat", "radiologi.lihat", "radiologi.proses", "radiologi.validasi"];
/** Layanan radiologi termasuk USG (sama dengan deteksi server: modalitas US / kode RAD-USG / nama USG). */
export const layananUsg = (kode?: string | null, nama?: string | null) => /^RAD-USG/i.test(kode ?? "") || /USG|ultraso/i.test(nama ?? "");
