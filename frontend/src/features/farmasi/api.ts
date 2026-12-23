/**
 * Data & tipe modul FARMASI (resep elektronik & stok).
 */
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Option } from "@/lib/types";

export type StatusResep = "DRAFT" | "DIKIRIM" | "DITELAAH" | "DISIAPKAN" | "DISERAHKAN" | "BATAL";
export type JenisResep = "RAWAT_JALAN" | "RAWAT_INAP" | "IGD" | "PULANG" | "BEBAS";

export type ResepItem = {
  id: number;
  resep_id: number;
  barang_id: number;
  barang_kode: string;
  barang_nama: string;
  nama_generik: string | null;
  kekuatan: string | null;
  satuan: string;
  bentuk: string | null;
  golongan: string;
  racikan_grup: string | null;
  racikan_nama: string | null;
  racikan_jumlah: number | null;
  qty: number;
  qty_diberikan: number | null;
  signa: string;
  rute: string | null;
  catatan: string | null;
  harga: number;
  stok_tersedia: number;
  // Keselamatan obat (migrasi 651): indikasi (obat restriksi), persetujuan PPRA, atribut LASA/high-alert/AWaRe.
  indikasi?: string | null;
  ppra_permintaan_id?: number | null;
  nama_tallman?: string | null;
  lasa?: number;
  high_alert?: number;
  aware?: "ACCESS" | "WATCH" | "RESERVE" | null;
};

/** [P2-20] Syarat serah obat per penjamin (GET /farmasi/resep/:id) — null = tanpa syarat. */
export type SyaratSerahResep = { syarat: "LUNAS" | "LUNAS_ATAU_DEPOSIT"; penjamin: string; boleh: boolean; sisa: number; saldo_deposit?: number; pesan: string; sudah_ditagih: boolean };

export type Resep = {
  id: number;
  no_resep: string;
  kunjungan_id: number | null;
  pasien_id: number | null;
  nama_pembeli: string | null;
  dokter_id: number | null;
  depo_id: number;
  antrean_id: number | null;
  jenis: JenisResep;
  status: StatusResep;
  is_cito: number;
  /** [N2-25] Penanda racikan per resep (standar waktu tunggu 60' racikan / 30' non-racikan). */
  racikan?: number;
  racikan_sumber?: "OTOMATIS" | "APOTEKER";
  racikan_alasan?: string | null;
  catatan: string | null;
  telaah: Record<string, Record<string, boolean | string | null>> | null;
  waktu_resep: string;
  waktu_telaah: string | null;
  waktu_siap: string | null;
  waktu_serah: string | null;
  diterima_oleh: string | null;
  no_rm: string | null;
  pasien_nama: string;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  alergi: string | null;
  no_registrasi: string | null;
  kunjungan_jenis: "RJ" | "IGD" | "RI" | null;
  unit_asal_nama: string | null;
  depo_nama: string;
  penjamin_nama: string | null;
  dokter_nama: string | null;
  apoteker_nama: string | null;
  antrean_kode: string | null;
  antrean_status: string | null;
  jumlah_item: number;
  items?: ResepItem[];
  syarat_serah?: SyaratSerahResep | null;
  /** [N2-26] Item yang tidak/sebagian terlayani saat penyiapan. */
  kekosongan?: Kekosongan[];
};

// ---- [N2-26] Kekosongan obat & penggantian biaya JKN ------------------------------------
export const ALASAN_KOSONG: Record<string, { label: string; kekosongan: boolean }> = {
  STOK_KOSONG: { label: "Stok kosong", kekosongan: true },
  STOK_KURANG: { label: "Stok tidak mencukupi", kekosongan: true },
  BELUM_TERSEDIA: { label: "Belum diadakan / belum tersedia", kekosongan: true },
  DITARIK_RUSAK_ED: { label: "Ditarik / rusak / kedaluwarsa", kekosongan: true },
  KEPUTUSAN_KLINIS: { label: "Keputusan klinis (dokter/apoteker)", kekosongan: false },
  PERMINTAAN_PASIEN: { label: "Permintaan pasien (mis. masih punya obat)", kekosongan: false },
  LAINNYA: { label: "Lainnya (jelaskan)", kekosongan: false },
};
export const TINDAK_LANJUT: Record<string, string> = { TIDAK_ADA: "Tidak ada", DIGANTI: "Diganti obat lain", BELI_LUAR: "Pasien beli di luar" };
export const STATUS_GANTI: Record<string, { label: string; tone: "neutral" | "warning" | "info" | "primary" | "success" | "danger" }> = {
  TIDAK_BERLAKU: { label: "Tidak berlaku", tone: "neutral" },
  MENUNGGU_BUKTI: { label: "Menunggu bukti beli", tone: "warning" },
  MENUNGGU_VERIFIKASI: { label: "Menunggu verifikasi", tone: "info" },
  DISETUJUI: { label: "Disetujui — siap dibayar", tone: "primary" },
  DIBAYAR: { label: "Dibayar", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
};
export type Kekosongan = {
  id: number;
  resep_id: number;
  resep_item_id: number;
  barang_id: number;
  depo_id: number;
  pasien_id: number | null;
  jenis: "SEBAGIAN" | "TIDAK_TERLAYANI";
  qty_resep: number;
  qty_diberikan: number;
  qty_kurang: number;
  stok_saat_dicatat: number;
  alasan: string;
  alasan_label: string;
  kekosongan: number;
  tindak_lanjut: "TIDAK_ADA" | "DIGANTI" | "BELI_LUAR";
  pengganti_barang_id: number | null;
  pengganti_nama: string | null;
  pengganti_kekuatan: string | null;
  konfirmasi_dokter: string | null;
  resep_pengganti_id: number | null;
  resep_pengganti_no: string | null;
  catatan: string | null;
  penjamin_jenis: string | null;
  is_fornas: number;
  is_formularium: number;
  hak_penggantian: number;
  penggantian_status: keyof typeof STATUS_GANTI;
  beli_apotek: string | null;
  beli_no_nota: string | null;
  beli_tanggal: string | null;
  beli_qty: number | null;
  beli_nominal: number | null;
  beli_lampiran_id: number | null;
  nominal_disetujui: number | null;
  verifikasi_catatan: string | null;
  verifikasi_at: string | null;
  bayar_no_bukti: string | null;
  bayar_metode: string | null;
  bayar_referensi: string | null;
  bayar_penerima: string | null;
  bayar_at: string | null;
  created_at: string;
  barang_kode: string;
  barang_nama: string;
  kekuatan: string | null;
  satuan: string;
  no_resep: string;
  depo_nama: string;
  no_rm: string | null;
  pasien_nama: string | null;
  no_registrasi: string | null;
  dokter_nama: string | null;
  dicatat_oleh_nama: string | null;
  bukti_oleh_nama: string | null;
  verifikasi_oleh_nama: string | null;
  bayar_oleh_nama: string | null;
};

export type BlokWaktuTunggu = {
  standar_menit: number;
  jumlah: number;
  rata_menit: number | null;
  maks_menit: number | null;
  memenuhi: number;
  persen_memenuhi: number | null;
  rata_tunggu_telaah: number | null;
  rata_penyiapan: number | null;
  rata_tunggu_ambil: number | null;
};
export type CapaianWaktuTunggu = {
  periode: { dari: string; sampai: string; hari: number };
  standar: { non_racikan: number; racikan: number };
  dasar: string;
  non_racikan: BlokWaktuTunggu;
  racikan: BlokWaktuTunggu;
  total: { jumlah: number; memenuhi: number; persen_memenuhi: number | null };
  per_grup: { grup: string; non_racikan: BlokWaktuTunggu; racikan: BlokWaktuTunggu }[];
  melebihi_standar: { id: number; no_resep: string; jenis: JenisResep; racikan: number; depo_nama: string; waktu_resep: string; waktu_serah: string; menit: number }[];
};
export type StokKritis = { id: number; kode: string; nama: string; kekuatan: string | null; satuan: string; is_fornas: number; formularium: string | null; stok_minimum: number; stok: number; keluar_30: number; kosong_7hari: number; cukup_hari: number | null; tingkat: "KOSONG" | "KRITIS" };

/** Obat FORNAS/formularium yang kosong/kritis di depo (peringatan worklist & halaman kekosongan). */
export function useStokKritis(depoId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["farmasi", "stok-kritis", depoId],
    queryFn: ({ signal }) => api.get<StokKritis[]>("/farmasi/stok-kritis", { depo_id: depoId ?? undefined }, signal),
    enabled: Boolean(depoId) && enabled,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

export const STATUS_RESEP: Record<StatusResep, { label: string; tone: "neutral" | "warning" | "info" | "primary" | "success" | "danger" }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  DIKIRIM: { label: "Baru", tone: "warning" },
  DITELAAH: { label: "Ditelaah", tone: "info" },
  DISIAPKAN: { label: "Siap diserahkan", tone: "primary" },
  DISERAHKAN: { label: "Diserahkan", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};

export const JENIS_RESEP_LABEL: Record<JenisResep, string> = {
  RAWAT_JALAN: "Rawat Jalan",
  RAWAT_INAP: "Rawat Inap",
  IGD: "IGD",
  PULANG: "Obat Pulang",
  BEBAS: "Bebas / Resep Luar",
};

/**
 * Checklist telaah resep (Permenkes 72/2016 tentang Standar Pelayanan
 * Kefarmasian di RS): persyaratan administratif, farmasetik, dan klinis.
 */
export const TELAAH_CHECKLIST: { key: string; label: string; items: { key: string; label: string }[] }[] = [
  {
    key: "administratif",
    label: "Persyaratan Administratif",
    items: [
      { key: "identitas_pasien", label: "Nama, umur, jenis kelamin, berat badan pasien" },
      { key: "identitas_dokter", label: "Nama dokter, nomor izin, paraf" },
      { key: "tanggal_resep", label: "Tanggal resep" },
      { key: "ruang_asal", label: "Ruangan / unit asal resep" },
    ],
  },
  {
    key: "farmasetik",
    label: "Persyaratan Farmasetik",
    items: [
      { key: "nama_kekuatan", label: "Nama obat, bentuk & kekuatan sediaan" },
      { key: "jumlah", label: "Dosis & jumlah obat" },
      { key: "stabilitas", label: "Stabilitas & kompatibilitas" },
      { key: "aturan_pakai", label: "Aturan & cara penggunaan" },
    ],
  },
  {
    key: "klinis",
    label: "Persyaratan Klinis",
    items: [
      { key: "ketepatan", label: "Ketepatan indikasi, dosis & waktu penggunaan" },
      { key: "duplikasi", label: "Tidak ada duplikasi pengobatan" },
      { key: "alergi", label: "Tidak ada alergi / reaksi obat tidak dikehendaki" },
      { key: "kontraindikasi", label: "Tidak ada kontraindikasi" },
      { key: "interaksi", label: "Tidak ada interaksi obat berbahaya" },
    ],
  },
];

export const farmasiKeys = {
  all: ["farmasi"] as const,
  list: (p: Record<string, unknown>) => ["farmasi", "list", p] as const,
  detail: (id: number) => ["farmasi", "detail", id] as const,
  kunjungan: (kid: number) => ["farmasi", "kunjungan", kid] as const,
  stok: (p: Record<string, unknown>) => ["farmasi", "stok", p] as const,
  stokResep: (kid: number, ids: string) => ["farmasi", "obat-resep", "stok", kid, ids] as const,
  pengganti: (kid: number, barangId: number) => ["farmasi", "obat-resep", "pengganti", kid, barangId] as const,
};

// ---- Pemilih obat formulir resep (backend: farmasi/obat-resep.service.js) -------------------------------------
/** Stok LAYAK (belum kedaluwarsa) di depo tujuan resep (stok_depo) & di depo/gudang lain (stok_lain). */
export type StokObatResep = { barang_id: number; stok_depo: number; stok_lain: number };
export type DepoResep = { id: number; nama: string };
/** Opsi obat (GET /farmasi/obat-resep) — dipakai juga sebagai daftar obat pengganti. */
export type OpsiObatResep = Option<number> & {
  nama?: string;
  nama_generik?: string | null;
  kategori_generik?: string | null;
  kekuatan?: string | null;
  bentuk?: string | null;
  satuan?: string;
  jenis?: string;
  harga_jual?: number | null;
  is_fornas?: number;
  high_alert?: number;
  lasa?: number;
  nama_tallman?: string | null;
  aware?: "ACCESS" | "WATCH" | "RESERVE" | null;
  stok_depo: number;
  stok_lain: number;
  depo_nama?: string;
  kekuatan_sama?: boolean;
};

/** Stok depo tujuan untuk obat yang sudah ada di formulir resep (ids unik, urut). */
export function useStokObatResep(kunjunganId: number, barangIds: number[]) {
  const ids = [...new Set(barangIds)].sort((a, b) => a - b).join(",");
  return useQuery({
    queryKey: farmasiKeys.stokResep(kunjunganId, ids),
    queryFn: () => api.get<{ depo: DepoResep; items: StokObatResep[] }>("/farmasi/obat-resep/stok", { kunjungan_id: kunjunganId, ids }),
    enabled: ids.length > 0,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

/** Obat pengganti zat aktif sama yang stoknya ada di depo tujuan (generik lebih dulu). */
export function usePenggantiObat(kunjunganId: number, barangId: number | null, enabled: boolean) {
  return useQuery({
    queryKey: farmasiKeys.pengganti(kunjunganId, barangId ?? 0),
    queryFn: () => api.get<{ depo: DepoResep; items: OpsiObatResep[] }>("/farmasi/obat-resep/pengganti", { kunjungan_id: kunjunganId, barang_id: barangId }),
    enabled: enabled && Boolean(barangId),
    staleTime: 60_000,
  });
}

/**
 * Depo farmasi untuk pemilih depo. Bawaan: hanya depo PENUGASAN pengguna (GET /farmasi/depo-saya —
 * petugas farmasi dibatasi unit kerjanya; Kepala Instalasi/semua_depo melihat semua).
 * `semua: true` → seluruh depo (mis. depo TUJUAN transfer).
 */
export function useDepoOptions({ semua = false }: { semua?: boolean } = {}) {
  return useQuery({
    queryKey: semua ? ["unit-options", "FARMASI"] : ["farmasi", "depo-saya"],
    queryFn: () => (semua ? api.get<Option<number>[]>("/master/unit/options", { jenis: "FARMASI" }) : api.get<Option<number>[]>("/farmasi/depo-saya")),
    staleTime: 10 * 60_000,
  });
}

export function useResepList(params: { depo_id?: number; status?: string; tanggal?: string; q?: string; page?: number; jenis?: string }) {
  return useQuery({
    queryKey: farmasiKeys.list(params),
    queryFn: ({ signal }) => api.list<Resep>("/farmasi/resep", params, signal),
    placeholderData: keepPreviousData,
    enabled: Boolean(params.depo_id),
    refetchInterval: 60_000,
  });
}

export function useResep(id: number | null) {
  return useQuery({ queryKey: farmasiKeys.detail(id ?? 0), queryFn: ({ signal }) => api.get<Resep>(`/farmasi/resep/${id}`, undefined, signal), enabled: Boolean(id) });
}

export function useResepKunjungan(kid: number | null | undefined) {
  return useQuery({ queryKey: farmasiKeys.kunjungan(kid ?? 0), queryFn: ({ signal }) => api.get<Resep[]>(`/farmasi/kunjungan/${kid}`, undefined, signal), enabled: Boolean(kid) });
}

/** Mutasi generik farmasi; menyegarkan semua cache farmasi setelah berhasil. */
export function useFarmasiAction() {
  const qc = useQueryClient();
  return useMutation({
    // idempotencyKey: kirim ulang (klik ganda / jaringan putus) tidak membuat resep ganda — middlewares/idempotency.js.
    mutationFn: ({ path, body, idempotencyKey }: { path: string; body?: unknown; idempotencyKey?: string }) => api.post<Resep>(path, body, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: (data) => {
      if (data?.id && data.no_resep) qc.setQueryData(farmasiKeys.detail(data.id), data);
      qc.invalidateQueries({ queryKey: farmasiKeys.all });
    },
  });
}

/** Nama obat lengkap: "Paracetamol 500 mg" */
export const namaObat = (i: { barang_nama: string; kekuatan: string | null }) => `${i.barang_nama}${i.kekuatan ? ` ${i.kekuatan}` : ""}`;

/** Kelompokkan item: non-racikan satu per satu, racikan per grup (R1, R2, ...). */
export function groupItems(items: ResepItem[]) {
  const groups: { key: string; racikan: boolean; nama: string | null; jumlah: number | null; items: ResepItem[] }[] = [];
  for (const it of items) {
    if (!it.racikan_grup) groups.push({ key: `i${it.id}`, racikan: false, nama: null, jumlah: null, items: [it] });
    else {
      const g = groups.find((x) => x.key === it.racikan_grup);
      if (g) g.items.push(it);
      else groups.push({ key: it.racikan_grup, racikan: true, nama: it.racikan_nama, jumlah: it.racikan_jumlah, items: [it] });
    }
  }
  return groups;
}
