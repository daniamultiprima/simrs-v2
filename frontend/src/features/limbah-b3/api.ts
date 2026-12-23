/**
 * API LIMBAH B3 — /api/v1/limbah-b3 (logbook timbulan, TPS, manifes/Festronik, neraca SPEED).
 */
import type { Tone } from "@/components/ui/badge";

export type StokTps = {
  tps_id: number;
  tps_nama: string;
  tps_kode: string;
  jenis_id: number;
  kode_limbah: string;
  jenis_nama: string;
  kategori_bahaya: number;
  karakteristik: string;
  stok_kg: number;
  tanggal_tertua: string | null;
  umur_hari: number | null;
  batas_hari: number;
  dasar_batas: string;
  wajib_keluar: string | null;
  status: "AMAN" | "SEGERA" | "LEWAT";
};
export type PeringatanIzin = { pihak_id: number; nama: string; peran: string; dokumen: "IZIN" | "KONTRAK"; nomor: string | null; berlaku_sampai: string; status: string; sisa_hari: number };
export type Ringkasan = {
  hari_ini: string;
  stok: StokTps[];
  peringatan: { izin: PeringatanIzin[]; simpan: StokTps[] };
  timbulan_bulan_ini: { kode_limbah: string; nama: string; berat_kg: number }[];
  total_bulan_ini_kg: number;
  master: { jenis: number; tps: number; pihak: number; timbulan_terakhir: string | null };
  manifest_belum_diterima: number;
};
export type Timbulan = { id: number; tanggal: string; unit_nama: string | null; kode_limbah: string; jenis_nama: string; tps_nama: string; berat_kg: number; jumlah_kemasan: number | null; petugas: string | null; catatan: string | null; dicatat_oleh: string | null; alasan_batal: string | null };
export type Keluar = { id: number; tanggal: string; kode_limbah: string; jenis_nama: string; tps_nama: string; berat_kg: number; cara: string; no_manifest: string | null; catatan: string | null; alasan_batal: string | null };
export type Manifest = {
  id: number;
  no_manifest: string;
  tanggal_angkut: string;
  pengangkut_nama: string;
  pengangkut_izin: string;
  penerima_nama: string;
  penerima_izin: string;
  no_polisi: string | null;
  pengemudi: string | null;
  status: "DIANGKUT" | "DITERIMA" | "BATAL";
  tanggal_diterima: string | null;
  berat_diterima_kg: number | null;
  berat_kg: number;
  catatan: string | null;
  alasan_batal: string | null;
  dibuat_oleh: string | null;
  item?: { id: number; tps_nama: string; kode_limbah: string; jenis_nama: string; berat_kg: number; jumlah_kemasan: number | null; dibatalkan_at: string | null }[];
};
export type BarisNeraca = {
  jenis_id: number;
  kode_limbah: string;
  nama: string;
  kategori_bahaya: number;
  karakteristik: string;
  fase: string;
  saldo_awal: number;
  dihasilkan: number;
  diserahkan: number;
  diolah_sendiri: number;
  dimanfaatkan_sendiri: number;
  ditimbun_sendiri: number;
  total_dikelola: number;
  saldo_akhir: number;
};
export type Neraca = {
  label: string;
  periode: { dari: string; sampai: string; hari: number };
  baris: BarisNeraca[];
  total: Omit<BarisNeraca, "jenis_id" | "kode_limbah" | "nama" | "kategori_bahaya" | "karakteristik" | "fase">;
  rata_harian_kg: number;
  penyerahan: { kode_limbah: string; jenis_nama: string; pengangkut: string; izin_pengangkut: string; penerima: string; izin_penerima: string; jumlah_manifest: number; berat_kg: number }[];
  manifest: { id: number; no_manifest: string; tanggal_angkut: string; status: string; pengangkut: string; penerima: string; berat_kg: number; kode_limbah: string }[];
  per_unit: { unit: string; kode_limbah: string; berat_kg: number }[];
};

export const STATUS_SIMPAN: Record<string, { label: string; tone: Tone }> = {
  AMAN: { label: "Aman", tone: "success" },
  SEGERA: { label: "Segera angkut", tone: "warning" },
  LEWAT: { label: "Lewat batas simpan", tone: "danger" },
};
export const STATUS_MANIFEST: Record<string, { label: string; tone: Tone }> = {
  DIANGKUT: { label: "Diangkut", tone: "info" },
  DITERIMA: { label: "Diterima pengolah", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const CARA_KELUAR: Record<string, string> = {
  DISERAHKAN: "Diserahkan ke pihak ketiga",
  DIOLAH_SENDIRI: "Diolah sendiri (insinerator/autoklaf berizin)",
  DIMANFAATKAN_SENDIRI: "Dimanfaatkan sendiri",
  DITIMBUN_SENDIRI: "Ditimbun sendiri",
};
export const KARAKTERISTIK: Record<string, string> = { MUDAH_MELEDAK: "Mudah meledak", MUDAH_MENYALA: "Mudah menyala", REAKTIF: "Reaktif", INFEKSIUS: "Infeksius", KOROSIF: "Korosif", BERACUN: "Beracun" };
export const PERAN_PIHAK: Record<string, string> = { PENGANGKUT: "Pengangkut", PENGUMPUL: "Pengumpul", PENGOLAH: "Pengolah", PEMANFAAT: "Pemanfaat", PENIMBUN: "Penimbun" };

/** Daftar semester terakhir (untuk pilihan periode laporan SPEED). */
export function daftarSemester(hariIni = new Date(), n = 6) {
  const out: { value: string; label: string }[] = [];
  let th = hariIni.getFullYear();
  let s = hariIni.getMonth() < 6 ? 1 : 2;
  for (let i = 0; i < n; i++) {
    out.push({ value: `${th}-S${s}`, label: `Semester ${s === 1 ? "I (Jan–Jun)" : "II (Jul–Des)"} ${th}` });
    if (s === 2) s = 1;
    else {
      s = 2;
      th -= 1;
    }
  }
  return out;
}
