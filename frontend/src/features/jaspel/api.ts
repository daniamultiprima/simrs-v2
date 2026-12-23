/**
 * Tipe data modul Jasa Pelayanan berbasis aturan — backend /api/v1/jaspel.
 * Hook memakai useSdmGet/useSdmMutation (cache "sdm" → ikut segar bersama penggajian).
 */
import type { Option } from "@/lib/types";

export type Peran = "PELAKSANA" | "DPJP" | "OPERATOR" | "ANESTESI" | "TIM_UNIT" | "KEBERSAMAAN";

export type Faktor = { id: number; kode: string; nama: string; bobot: number; sumber: "MANUAL" | "GRADE" | "JABATAN"; nilai_default: number; keterangan: string | null; urutan: number; aktif: number };
export type FaktorRef = { ref_id: number; kode: string; nama: string; nilai: number | null };

export type IndeksPegawai = {
  id: number; nip: string; nama: string; unit_nama: string | null; grade_nama: string | null; jabatan_nama: string | null; profesi: string | null;
  poin: number; nilai: Record<string, number>; khusus: Record<string, boolean>;
};

export type PorsiPeran = { peran: Peran; profesi: string | null; persen: number };
export type Aturan = {
  id: number; nama: string; layanan_id: number | null; layanan_nama: string | null; kategori_layanan: string | null; unit_id: number | null; unit_nama: string | null;
  aktif: number; catatan: string | null; peran: PorsiPeran[];
};

export type HasilPegawai = { pegawai_id: number; nama: string; nip: string | null; unit_nama: string | null; jabatan_nama: string | null; poin: number; langsung: number; tim: number; kebersamaan: number; total: number; jumlah_tindakan: number };
export type Distribusi = {
  bulan_layanan: string; sumber_pool: "DITAGIH" | "DIBAYAR"; persen_dibagi: number; geser_bulan: number; jumlah_tindakan: number;
  total_jasa: number; total_pool: number; total_tersalur: number; total_tidak_tersalur: number;
  per_aturan: { aturan_id: number | null; nama: string; tindakan: number; nominal: number }[];
  tidak_tersalur: { alasan: string; nama: string; nominal: number }[];
  hasil: HasilPegawai[];
  ditetapkan_at?: string; ditetapkan_nama?: string | null;
};
export type PeriodeJaspel = { periode: { id: number; tahun: number; bulan: number; status: string; jasa_pelayanan_persen: number }; distribusi: Distribusi | null };
export type OpsiJaspel = { peran: Option<Peran>[]; kategori_layanan: Option<string>[]; profesi: Option<string>[] };

export const LABEL_PERAN: Record<Peran, string> = {
  PELAKSANA: "Pelaksana tindakan",
  DPJP: "DPJP kunjungan",
  OPERATOR: "Dokter operator",
  ANESTESI: "Dokter anestesi",
  TIM_UNIT: "Tim unit (poin)",
  KEBERSAMAAN: "Kebersamaan RS (poin)",
};
