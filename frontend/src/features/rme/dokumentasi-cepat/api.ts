/**
 * API DOKUMENTASI CEPAT (N2-28) — /api/v1/dokumentasi-cepat
 * Templat & teks cepat CPPT (pribadi/unit), salin-maju CPPT, resep favorit & resep sebelumnya.
 * Catatan: resep tetap dikirim lewat POST /farmasi/resep (cek keselamatan obat berjalan di sana).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type JenisTemplat = "TEMPLAT" | "TEKS_CEPAT";
export type LingkupTemplat = "PRIBADI" | "UNIT";

export type TemplatCppt = {
  id: number;
  jenis: JenisTemplat;
  lingkup: LingkupTemplat;
  pemilik_id: number | null;
  unit_id: number | null;
  unit_nama: string | null;
  pemilik_nama: string | null;
  nama: string;
  singkatan: string | null;
  profesi: string | null;
  subjective: string | null;
  objective: string | null;
  assessment: string | null;
  plan: string | null;
  instruksi: string | null;
  isi: string | null;
  aktif: number;
  dipakai: number;
  terakhir_dipakai_at: string | null;
  updated_at: string;
  boleh_ubah?: boolean;
};

export type HasilTerapkan = {
  id: number;
  jenis: JenisTemplat;
  nama: string;
  singkatan: string | null;
  hasil: Partial<Record<"subjective" | "objective" | "assessment" | "plan" | "instruksi" | "isi", string | null>>;
  tidak_terisi: { kode: string; label: string }[];
};

export type Placeholder = { kode: string; label: string; sintaks: string };

export type CpptSumber = {
  id: number;
  kunjungan_id: number;
  waktu: string;
  profesi: string;
  penulis_nama: string;
  subjective: string | null;
  objective: string | null;
  assessment: string | null;
  plan: string | null;
  instruksi: string | null;
  is_verified: number;
  tbak: number;
  no_registrasi: string;
  kunjungan_jenis: string;
  unit_nama: string;
  kunjungan_ini: boolean;
  sidik: string;
};

/** Item obat dari favorit / resep sebelumnya — dipakai mengisi formulir resep. */
export type ItemObatCepat = {
  id: number;
  barang_id: number;
  barang_nama: string;
  nama_generik: string | null;
  kategori_generik?: string | null;
  kekuatan: string | null;
  satuan: string;
  high_alert: number;
  lasa: number;
  nama_tallman: string | null;
  aware: "ACCESS" | "WATCH" | "RESERVE" | null;
  is_fornas: number;
  harga_jual: number | null;
  stok_total: number;
  barang_aktif: boolean;
  racikan_grup: string | null;
  racikan_nama: string | null;
  racikan_jumlah: number | null;
  qty: number;
  signa: string;
  rute: string | null;
  catatan: string | null;
  indikasi?: string | null;
  kronis?: boolean;
};

export type ResepFavorit = {
  id: number;
  nama: string;
  catatan: string | null;
  dipakai: number;
  terakhir_dipakai_at: string | null;
  updated_at: string;
  items: ItemObatCepat[];
  item_nonaktif: number;
};

export type ResepSebelumnya = {
  id: number;
  no_resep: string;
  kunjungan_id: number;
  waktu_resep: string;
  status: string;
  jenis: string;
  catatan: string | null;
  no_registrasi: string;
  kunjungan_jenis: string;
  unit_nama: string;
  dokter_nama: string | null;
  kunjungan_ini: boolean;
  items: ItemObatCepat[];
  item_nonaktif: number;
};

export type ItemFavoritInput = {
  barang_id: number;
  qty: number;
  signa: string;
  rute?: string | null;
  catatan?: string | null;
  racikan_grup?: string | null;
  racikan_nama?: string | null;
  racikan_jumlah?: number | null;
};

const B = "/dokumentasi-cepat";
export const dcKeys = {
  all: ["dokumentasi-cepat"] as const,
  templat: (q?: Record<string, unknown>) => ["dokumentasi-cepat", "templat", q ?? {}] as const,
  templatKunjungan: (kid: number) => ["dokumentasi-cepat", "templat-kunjungan", kid] as const,
  placeholder: ["dokumentasi-cepat", "placeholder"] as const,
  cpptSumber: (kid: number, penulis: string) => ["dokumentasi-cepat", "cppt-sumber", kid, penulis] as const,
  favorit: ["dokumentasi-cepat", "resep-favorit"] as const,
  resepSebelumnya: (kid: number) => ["dokumentasi-cepat", "resep-sebelumnya", kid] as const,
};

export const useTemplatKelola = (q: { jenis?: JenisTemplat; lingkup?: LingkupTemplat; q?: string }, enabled = true) =>
  useQuery({ queryKey: dcKeys.templat(q), queryFn: () => api.get<TemplatCppt[]>(`${B}/templat`, q), enabled });

export const useTemplatKunjungan = (kid: number, enabled = true) =>
  useQuery({ queryKey: dcKeys.templatKunjungan(kid), queryFn: () => api.get<TemplatCppt[]>(`${B}/kunjungan/${kid}/templat`), enabled, staleTime: 60_000 });

export const usePlaceholder = (enabled = true) =>
  useQuery({ queryKey: dcKeys.placeholder, queryFn: () => api.get<Placeholder[]>(`${B}/placeholder`), enabled, staleTime: Infinity });

export const useCpptSumber = (kid: number, penulis: "saya" | "semua", enabled = true) =>
  useQuery({ queryKey: dcKeys.cpptSumber(kid, penulis), queryFn: () => api.get<CpptSumber[]>(`${B}/kunjungan/${kid}/cppt-sumber`, { penulis }), enabled });

export const useResepFavorit = (enabled = true) => useQuery({ queryKey: dcKeys.favorit, queryFn: () => api.get<ResepFavorit[]>(`${B}/resep-favorit`), enabled });

export const useResepSebelumnya = (kid: number, enabled = true) =>
  useQuery({ queryKey: dcKeys.resepSebelumnya(kid), queryFn: () => api.get<ResepSebelumnya[]>(`${B}/kunjungan/${kid}/resep-sebelumnya`), enabled });

export const terapkanTemplat = (id: number, kunjunganId: number) => api.post<HasilTerapkan>(`${B}/templat/${id}/terapkan`, { kunjungan_id: kunjunganId });
export const pakaiFavorit = (id: number) => api.post<ResepFavorit>(`${B}/resep-favorit/${id}/pakai`);

export type TemplatInput = Partial<Pick<TemplatCppt, "nama" | "singkatan" | "profesi" | "subjective" | "objective" | "assessment" | "plan" | "instruksi" | "isi">> & {
  jenis?: JenisTemplat;
  lingkup?: LingkupTemplat;
  unit_id?: number | null;
  aktif?: boolean;
};

export function useTemplatMutations() {
  const qc = useQueryClient();
  const segar = () => qc.invalidateQueries({ queryKey: dcKeys.all });
  return {
    simpan: useMutation({
      mutationFn: ({ id, ...d }: TemplatInput & { id?: number }) => (id ? api.patch<TemplatCppt>(`${B}/templat/${id}`, d) : api.post<TemplatCppt>(`${B}/templat`, d)),
      onSuccess: segar,
    }),
    hapus: useMutation({ mutationFn: (id: number) => api.delete<{ id: number }>(`${B}/templat/${id}`), onSuccess: segar }),
  };
}

export function useFavoritMutations() {
  const qc = useQueryClient();
  const segar = () => qc.invalidateQueries({ queryKey: dcKeys.favorit });
  return {
    simpan: useMutation({
      mutationFn: ({ id, ...d }: { id?: number; nama?: string; catatan?: string | null; items?: ItemFavoritInput[] }) =>
        id ? api.patch<ResepFavorit>(`${B}/resep-favorit/${id}`, d) : api.post<ResepFavorit>(`${B}/resep-favorit`, d),
      onSuccess: segar,
    }),
    hapus: useMutation({ mutationFn: (id: number) => api.delete<{ id: number }>(`${B}/resep-favorit/${id}`), onSuccess: segar }),
  };
}

/** Kelompokkan item resep: non-racikan per baris, racikan per grup (R1, R2, ...). */
export function kelompokObat(items: ItemObatCepat[]) {
  const tunggal = items.filter((i) => !i.racikan_grup);
  const racikan = new Map<string, ItemObatCepat[]>();
  for (const i of items.filter((x) => x.racikan_grup)) {
    const g = racikan.get(i.racikan_grup!) ?? [];
    g.push(i);
    racikan.set(i.racikan_grup!, g);
  }
  return { tunggal, racikan: [...racikan.entries()].map(([grup, komponen]) => ({ grup, komponen })) };
}
