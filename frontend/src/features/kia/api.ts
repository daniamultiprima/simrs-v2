/**
 * Hook data KIA & KB (backend /api/v1/kia) — pencatatan kebidanan, neonatal/bayi/balita
 * dan keluarga berencana per kunjungan; sumber laporan RL 3.6, 3.7 & 3.16 (SIRS 6.3).
 */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Opsi = { value: string; label: string };
export type KegiatanDef = { key: string; no: string | null; label: string; grup: string; sebab: boolean };
export type GrupDef = { key: string; judul: string; tipe: "cek" | "pilih" };
export type KiaDefinisi = {
  asal_rujukan: Opsi[];
  kebidanan: { grup: GrupDef[]; kegiatan: KegiatanDef[] };
  neonatal: { grup: GrupDef[]; kegiatan: KegiatanDef[]; status_lahir: Opsi[] };
  kb: { metode: Opsi[]; pelayanan: Opsi[] };
};

export type CatatanKebidanan = { id: number; tanggal: string; asal_rujukan: string; kegiatan: string[]; sebab_kematian: string | null; catatan: string | null; updated_at: string };
export type CatatanNeonatal = CatatanKebidanan & { status_lahir: string | null; usia_gestasi_minggu: number | null; berat_lahir_gram: number | null };
export type CatatanKb = {
  id: number;
  tanggal: string;
  metode: string;
  pelayanan: string | null;
  komplikasi: number;
  kegagalan: number;
  efek_samping: number;
  drop_out: number;
  catatan: string | null;
};
export type KiaKunjungan = {
  kunjungan: { jenis: "RJ" | "IGD" | "RI"; cara_masuk: string; cara_pulang: string | null; keadaan_pulang: string | null; tanggal_daftar: string; jenis_kelamin: "L" | "P"; umur_bulan: number | null };
  asal_default: string;
  kebidanan: CatatanKebidanan | null;
  neonatal: CatatanNeonatal[];
  kb: CatatanKb[];
};

const kunci = (kid: number) => ["kia", "kunjungan", kid] as const;

export function useKiaDefinisi() {
  return useQuery({ queryKey: ["kia", "definisi"], queryFn: () => api.get<KiaDefinisi>("/kia/definisi"), staleTime: Infinity });
}

export function useKiaKunjungan(kid: number) {
  return useQuery({ queryKey: kunci(kid), queryFn: () => api.get<KiaKunjungan>(`/kia/kunjungan/${kid}`) });
}

/** Mutasi apa pun pada data KIA kunjungan → muat ulang data kunjungan tsb. */
export function useKiaMutation<V = void>(kid: number, fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: kunci(kid) }) });
}

/** Tanggal lokal hari ini (YYYY-MM-DD). */
export const hariIni = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
