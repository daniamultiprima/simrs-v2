/**
 * Hook & aturan data KELAHIRAN (backend /api/v1/kia — kelahiran.js, migrasi 633 kia_kelahiran).
 *   GET    /kia/kunjungan/:kid/kelahiran        { kelahiran[], cara_lahir{}, status_lahir{} }
 *   POST   /kia/kunjungan/:kid/kelahiran        catat (+ daftarkan bayi & kunjungan rawat gabung bila dipilih)
 *   PUT    /kia/kelahiran/:lid                  koreksi (tersinkron ke pasien bayi & RL 3.7)
 *   DELETE /kia/kelahiran/:lid                  hanya selama bayi belum didaftarkan
 *   POST   /kia/kelahiran/:lid/daftarkan-bayi   daftarkan bayi lahir hidup yang belum terdaftar
 * Izin backend: baca rme.lihat / pelaporan.lihat; tulis rme.tulis (+ kunjungan ibu masih aktif / masa tenggang).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type JenisKelaminBayi = "L" | "P";
export type CaraLahir = "SPONTAN" | "SPONTAN_PENYULIT" | "VAKUM" | "FORSEP" | "SC";
export type StatusLahir = "HIDUP" | "MATI_ANTEPARTUM" | "MATI_INTRAPARTUM";

/** Baris kia_kelahiran + join (SELECT_LAHIR di kelahiran.js). */
export type Kelahiran = {
  id: number;
  kunjungan_id: number;
  ibu_pasien_id: number;
  urutan: number;
  jumlah_bayi: number;
  waktu_lahir: string; // "YYYY-MM-DD HH:mm:ss"
  jenis_kelamin: JenisKelaminBayi;
  status_lahir: StatusLahir;
  berat_lahir_gram: number | null;
  panjang_badan_cm: number | null;
  lingkar_kepala_cm: number | null;
  usia_gestasi_minggu: number | null;
  cara_lahir: CaraLahir;
  penolong_id: number | null;
  apgar_1: number | null;
  apgar_5: number | null;
  apgar_10: number | null;
  imd: number | boolean;
  catatan: string | null;
  bayi_pasien_id: number | null;
  bayi_kunjungan_id: number | null;
  kia_neonatal_id: number | null;
  bayi_no_rm: string | null;
  bayi_nama: string | null;
  bayi_no_registrasi: string | null;
  penolong_nama: string | null;
  updated_at: string;
};

export type DaftarKelahiran = {
  kelahiran: Kelahiran[];
  cara_lahir: Record<CaraLahir, string>;
  status_lahir: Record<StatusLahir, string>;
};

/** Isian bersama POST & PUT (dasarSchema). */
export type KelahiranBody = {
  waktu_lahir: string; // "YYYY-MM-DD HH:mm:ss" (waktu lokal RS)
  jenis_kelamin: JenisKelaminBayi;
  status_lahir: StatusLahir;
  berat_lahir_gram: number | null;
  panjang_badan_cm: number | null;
  lingkar_kepala_cm: number | null;
  usia_gestasi_minggu: number | null;
  cara_lahir: CaraLahir;
  penolong_id: number | null;
  apgar_1: number | null;
  apgar_5: number | null;
  apgar_10: number | null;
  imd: boolean;
  catatan: string | null;
};
/** Tambahan khusus POST (buatSchema). */
export type KelahiranBaruBody = KelahiranBody & { urutan: number | null; jumlah_bayi: number; daftarkan_bayi: boolean; kunjungan_bayi: boolean };

export const kunciKelahiran = (kid: number) => ["kia", "kelahiran", kid] as const;

export function useKelahiran(kid: number) {
  return useQuery({ queryKey: kunciKelahiran(kid), queryFn: () => api.get<DaftarKelahiran>(`/kia/kunjungan/${kid}/kelahiran`) });
}

/**
 * Mutasi kelahiran → muat ulang daftar kelahiran DAN data KIA kunjungan (catatan RL 3.7 / kia_neonatal
 * ikut dibuat/diubah/dihapus otomatis oleh backend).
 */
export function useKelahiranMutation<V = void, R = unknown>(kid: number, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: kunciKelahiran(kid) });
      qc.invalidateQueries({ queryKey: ["kia", "kunjungan", kid] });
    },
  });
}

// -----------------------------------------------------------------------------
// Aturan validasi — cermin dasarSchema/buatSchema/cekHidup di backend kelahiran.js
// -----------------------------------------------------------------------------
export const BATAS = {
  berat_lahir_gram: { min: 200, max: 7000, bulat: true, satuan: "gram" },
  panjang_badan_cm: { min: 20, max: 70, bulat: false, satuan: "cm" },
  lingkar_kepala_cm: { min: 20, max: 60, bulat: false, satuan: "cm" },
  usia_gestasi_minggu: { min: 20, max: 45, bulat: true, satuan: "minggu" },
  apgar: { min: 0, max: 10, bulat: true, satuan: "" },
  jumlah_bayi: { min: 1, max: 9, bulat: true, satuan: "" },
} as const;

/** Nilai isian angka di form: "" = kosong, NaN = teks tidak valid (AngkaInput). */
export type NilaiAngka = number | "";

/** Galat rentang satu isian angka (undefined = valid). */
export function galatAngka(v: NilaiAngka, b: { min: number; max: number; bulat: boolean }, wajib = false, desimal = 1): string | undefined {
  if (v === "") return wajib ? "Wajib diisi" : undefined;
  if (Number.isNaN(v)) return "Bukan angka yang valid";
  if (b.bulat && !Number.isInteger(v)) return "Isi bilangan bulat";
  // Kolom DECIMAL(4,1): lebih dari 1 desimal akan dibulatkan MySQL diam-diam — tolak di form.
  if (!b.bulat && Math.abs(Math.round(v * 10 ** desimal) - v * 10 ** desimal) > 1e-6) return `Maksimal ${desimal} angka di belakang koma`;
  if (v < b.min || v > b.max) return `Rentang ${b.min.toLocaleString("id-ID")}–${b.max.toLocaleString("id-ID")}`;
  return undefined;
}

/** "YYYY-MM-DD HH:mm:ss" ↔ nilai <input type="datetime-local"> ("YYYY-MM-DDTHH:mm"). */
export const keInputWaktu = (w: string) => w.slice(0, 16).replace(" ", "T");
export const dariInputWaktu = (v: string) => `${v.replace("T", " ").slice(0, 16)}:00`;

/** Galat waktu lahir: wajib, tidak di masa depan (toleransi 10 menit seperti backend), tidak sebelum tanggal kunjungan. */
export function galatWaktuLahir(v: string, tanggalKunjungan?: string | null): string | undefined {
  if (!v) return "Waktu lahir wajib diisi";
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) return "Format waktu tidak valid";
  if (t > Date.now() + 10 * 60_000) return "Waktu tidak boleh melebihi waktu sekarang";
  if (tanggalKunjungan && v.slice(0, 10) < tanggalKunjungan.slice(0, 10)) return "Waktu lahir sebelum tanggal kunjungan";
  return undefined;
}

// -----------------------------------------------------------------------------
// APGAR — 5 komponen × 0–2 (American Academy of Pediatrics)
// -----------------------------------------------------------------------------
export const KOMPONEN_APGAR = [
  { key: "A", judul: "Appearance (warna kulit)", opsi: ["Biru/pucat seluruh tubuh", "Badan merah, ekstremitas biru", "Merah seluruh tubuh"] },
  { key: "P", judul: "Pulse (denyut jantung)", opsi: ["Tidak ada", "< 100 ×/menit", "≥ 100 ×/menit"] },
  { key: "G", judul: "Grimace (refleks)", opsi: ["Tidak ada respons", "Meringis", "Menangis kuat / batuk / bersin"] },
  { key: "Ac", judul: "Activity (tonus otot)", opsi: ["Lemas", "Sedikit fleksi ekstremitas", "Gerak aktif"] },
  { key: "R", judul: "Respiration (pernapasan)", opsi: ["Tidak ada", "Lemah / tidak teratur", "Baik, menangis kuat"] },
] as const;

/** Interpretasi skor APGAR (≥ 7 normal, 4–6 asfiksia sedang, 0–3 asfiksia berat). */
export function tafsirApgar(skor: number | null | undefined): { label: string; tone: "success" | "warning" | "danger" } | null {
  if (skor === null || skor === undefined || Number.isNaN(skor)) return null;
  if (skor >= 7) return { label: "Normal", tone: "success" };
  if (skor >= 4) return { label: "Asfiksia sedang", tone: "warning" };
  return { label: "Asfiksia berat", tone: "danger" };
}

/** Nama sementara bayi seperti backend (namaBayi) — dipakai untuk prafill SKL bayi yang belum terdaftar. */
export function namaBayiSementara(namaIbu: string | null | undefined, urutan = 1, jumlah = 1) {
  const ibu = String(namaIbu ?? "")
    .normalize("NFC")
    .toUpperCase()
    .replace(/^(NY|NYONYA|IBU|BU)\.?\s+/u, "")
    .replace(/[^\p{L}\s.,'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const akhiran = jumlah > 1 ? ` (${urutan})` : "";
  return `BY NY ${ibu || "TANPA NAMA"}`.slice(0, 150 - akhiran.length) + akhiran;
}
