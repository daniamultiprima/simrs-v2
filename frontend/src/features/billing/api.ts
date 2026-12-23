"use client";

/**
 * Tipe & hook data kasir/billing (React Query).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type StatusTagihan = "TERBUKA" | "FINAL" | "LUNAS" | "BATAL";
/** GATEWAY = pembayaran online (Midtrans/Xendit/Stripe) — hanya dicatat sistem, tidak dipilih manual. */
export type MetodeBayar = "TUNAI" | "DEBIT" | "KREDIT" | "TRANSFER" | "QRIS" | "GATEWAY" | "DEPOSIT";

export type Tagihan = {
  id: number;
  no_tagihan: string;
  kunjungan_id: number | null;
  resep_id: number | null;
  penjamin_id: number;
  status: StatusTagihan;
  total: number;
  diskon: number;
  ditanggung: number;
  dibayar: number;
  neto: number;
  sisa: number;
  difinalkan_at: string | null;
  created_at: string;
  penjamin_nama: string;
  penjamin_jenis: string;
  no_registrasi: string | null;
  kunjungan_jenis: "RJ" | "IGD" | "RI" | null;
  waktu_daftar: string | null;
  waktu_selesai: string | null;
  kunjungan_status: string | null;
  no_sep: string | null;
  unit_nama: string | null;
  dokter_nama: string | null;
  pasien_id: number | null;
  no_rm: string | null;
  pasien_nama: string | null;
  jenis_kelamin: "L" | "P" | null;
  tanggal_lahir: string | null;
  alamat: string | null;
  no_resep: string | null;
  /** 1 = diskon/tanggungan diubah manual kasir (penjamin berkontrak → keputusan saat finalisasi). */
  penyesuaian_manual?: number;
  kontrak_dilewati_alasan?: string | null;
  /** Tagihan alat bantu kesehatan JKN (non-INA-CBG) — terpisah dari tagihan kunjungan. */
  alat_bantu_id?: number | null;
  alat_bantu_no?: string | null;
  /** Penjamin BPJS: status klaim JKN kunjungan (null = klaim belum dibuat). */
  klaim_status?: string | null;
};

/** Info JKN di detail tagihan (backend billing/jkn-kasir.js). */
export type InfoJknTagihan = {
  jenis_kunjungan: "RJ" | "IGD" | "RI" | null;
  hak_kelas_nama: string | null;
  kelas_rawat_nama: string | null;
  klaim_id: number | null;
  klaim_status: string | null;
  tarif_klaim: number | null;
  nominal_disetujui: number | null;
  nominal_dibayar: number | null;
  naik_kelas: string | null;
  naik_kelas_label: string | null;
  naik_kelas_payor: string | null;
  selisih_naik_kelas: number;
  selisih_status: "TIDAK_ADA" | "TERHITUNG" | "MENUNGGU";
  ditanggung_otomatis: number;
};

/** Label status klaim JKN untuk kasir ("Piutang JKN — klaim: …"). */
export const STATUS_KLAIM_KASIR: Record<string, { label: string; tone: "neutral" | "primary" | "success" | "warning" | "danger" | "info" }> = {
  DRAFT: { label: "draf", tone: "neutral" },
  KODING: { label: "koding", tone: "neutral" },
  SIAP: { label: "siap grouping", tone: "info" },
  GROUPED: { label: "sudah grouping", tone: "info" },
  FINAL: { label: "final E-Klaim", tone: "info" },
  TERKIRIM: { label: "terkirim ke BPJS", tone: "primary" },
  LAYAK: { label: "layak bayar", tone: "success" },
  PENDING: { label: "pending verifikasi", tone: "warning" },
  DISPUTE: { label: "dispute", tone: "warning" },
  TIDAK_LAYAK: { label: "tidak layak", tone: "danger" },
  DIBAYAR: { label: "dibayar BPJS", tone: "success" },
};

/** Penjamin yang menanggung lewat klaim/invoice (bukan pembayaran pasien di kasir). */
export const PENJAMIN_KLAIM = ["BPJS", "ASURANSI", "PERUSAHAAN", "JAMINAN_LAIN"];

/** Porsi satu penjamin pada tagihan multi-penjamin (dasar jurnal & piutang per penjamin). */
export type PorsiPenjamin = {
  id: number;
  urutan: number;
  penjamin_id: number;
  penjamin_nama: string;
  penjamin_jenis: string;
  nominal: number;
  risk_sharing: number;
  kontrak_id: number | null;
  rincian: { batas?: number | null; keterangan?: string; no_jaminan?: string | null; kasus?: string | null } | null;
  no_invoice: string | null;
};

export type TagihanItem = {
  id: number;
  sumber: string;
  /** "kasir_manual" = ditambahkan manual oleh kasir (bisa dihapus selama TERBUKA). */
  ref_tipe?: string | null;
  alasan_manual?: string | null;
  dibuat_nama?: string | null;
  deskripsi: string;
  qty: number;
  harga: number;
  subtotal: number;
  waktu: string;
  unit_nama: string | null;
};

export type Pembayaran = {
  id: number;
  no_kwitansi: string;
  tagihan_id: number;
  metode: MetodeBayar;
  jumlah: number;
  referensi: string | null;
  kasir_id: number;
  kasir_nama: string;
  waktu: string;
  dibatalkan_at: string | null;
  alasan_batal: string | null;
};

export type TagihanDetail = Tagihan & {
  groups: { sumber: string; subtotal: number; items: TagihanItem[] }[];
  pembayaran: Pembayaran[];
  /** Saldo deposit / uang muka pasien yang bisa dipakai membayar. */
  deposit_saldo?: number;
  deposit_menunggu_refund?: number;
  /** Kunjungan memakai multi-penjamin (COB berjenjang). */
  multi_penjamin?: boolean;
  porsi_penjamin?: PorsiPenjamin[];
  /** Peserta JKN nonaktif sementara (SE 539/2026) — tagihan ditahan sampai konversi ke JKN. */
  jkn_tertunda?: { id: number; status: string; no_kartu: string; tanggal_nonaktif: string; batas_layanan: string; tanggal_aktif: string | null } | null;
  /** Penjamin BPJS Kesehatan: klaim, selisih naik kelas, bagian JKN otomatis. */
  jkn?: InfoJknTagihan | null;
};

export const SUMBER_LABEL: Record<string, string> = {
  ADMINISTRASI: "Administrasi",
  KAMAR: "Akomodasi Kamar",
  TINDAKAN: "Tindakan & Konsultasi",
  LAB: "Laboratorium",
  RADIOLOGI: "Radiologi",
  OBAT: "Obat & BMHP",
  LAINNYA: "Lain-lain",
};

export const METODE_LABEL: Record<MetodeBayar, string> = {
  TUNAI: "Tunai",
  DEBIT: "Kartu Debit",
  KREDIT: "Kartu Kredit",
  TRANSFER: "Transfer Bank",
  QRIS: "QRIS",
  GATEWAY: "Pembayaran Online",
  DEPOSIT: "Deposit / Uang Muka",
};

export const STATUS_TAGIHAN = {
  TERBUKA: { label: "Terbuka", tone: "warning" },
  FINAL: { label: "Belum lunas", tone: "info" },
  LUNAS: { label: "Lunas", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
} as const;

export const billingKeys = {
  all: ["billing"] as const,
  list: (p: Record<string, unknown>) => ["billing", "list", p] as const,
  detail: (id: number) => ["billing", "detail", id] as const,
  kunjungan: (kid: number) => ["billing", "kunjungan", kid] as const,
  rekap: (p: Record<string, unknown>) => ["billing", "rekap", p] as const,
};

export function useTagihanList(params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: billingKeys.list(params),
    queryFn: ({ signal }) => api.list<Tagihan>("/billing/tagihan", params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useTagihan(id: number | null) {
  return useQuery({
    queryKey: billingKeys.detail(id ?? 0),
    queryFn: ({ signal }) => api.get<TagihanDetail>(`/billing/tagihan/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
}

export function useTagihanKunjungan(kunjunganId: number) {
  return useQuery({
    queryKey: billingKeys.kunjungan(kunjunganId),
    queryFn: ({ signal }) => api.get<TagihanDetail>(`/billing/kunjungan/${kunjunganId}`, undefined, signal),
  });
}

/** Semua aksi kasir: setelah berhasil, cache daftar & detail di-refresh. */
export function useBillingAction() {
  const qc = useQueryClient();
  return useMutation({
    // KEAMANAN: idempotencyKey opsional → pembayaran tidak tercatat dobel bila dikirim ulang.
    mutationFn: ({ method, path, body, idempotencyKey }: { method: "post" | "patch" | "delete"; path: string; body?: unknown; idempotencyKey?: string }) =>
      method === "delete" ? api.delete<unknown>(path, body) : api[method]<unknown>(path, body, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: billingKeys.all });
      qc.invalidateQueries({ queryKey: ["kontrak"] });
      qc.invalidateQueries({ queryKey: depositKeys.all });
    },
  });
}

export type RekapKasir = {
  tanggal: string;
  total: number;
  jumlah_transaksi: number;
  jumlah_batal: number;
  per_metode: { metode: MetodeBayar; jumlah: number }[];
  transaksi: (Pembayaran & { no_tagihan: string; pasien_nama: string | null; no_rm: string | null })[];
  /** Deposit diterima/dikembalikan hari itu (uang masuk/keluar) & pemakaian deposit (bukan uang masuk). */
  deposit?: { terima: number; refund: number; pakai: number; transaksi: DepositTrx[] };
  /** Kas keluar kasir: pengembalian biaya obat JKN yang dibeli di luar karena kosong (paket F1). */
  penggantian_obat?: {
    total: number;
    tunai: number;
    transfer: number;
    transaksi: { id: number; no_bukti: string; metode: "TUNAI" | "TRANSFER"; jumlah: number; referensi: string | null; penerima: string; waktu: string; barang_nama: string; pasien_nama: string | null; no_rm: string | null; kasir_nama: string | null }[];
  };
  /** Penerimaan bersih = pembayaran (tanpa metode DEPOSIT) + deposit diterima − deposit dikembalikan − penggantian obat dibayar. */
  total_kas?: number;
};

export type DepositTrx = {
  id: number;
  no_transaksi: string;
  pasien_id: number;
  kunjungan_id: number | null;
  jenis: "TERIMA" | "PAKAI" | "REFUND";
  status: "SAH" | "MENUNGGU" | "DITOLAK" | "BATAL";
  metode: "TUNAI" | "TRANSFER" | "QRIS" | null;
  jumlah: number;
  referensi: string | null;
  keterangan: string | null;
  no_tagihan: string | null;
  no_rm: string;
  pasien_nama: string;
  no_registrasi: string | null;
  kunjungan_jenis: string | null;
  waktu: string;
  dibuat_oleh: number;
  dibuat_nama: string;
  disetujui_nama: string | null;
  disetujui_at: string | null;
  alasan_tolak: string | null;
  dibatalkan_at: string | null;
  alasan_batal: string | null;
  saldo?: number;
};

export type DepositPasien = {
  pasien: { id: number; no_rm: string; nama: string };
  saldo: number;
  terima: number;
  pakai: number;
  refund: number;
  menunggu_refund: number;
  transaksi: DepositTrx[];
};

export const depositKeys = {
  all: ["deposit"] as const,
  pasien: (id: number) => ["deposit", "pasien", id] as const,
  list: (p: Record<string, unknown>) => ["deposit", "list", p] as const,
};

export function useDepositPasien(pasienId: number | null | undefined) {
  return useQuery({
    queryKey: depositKeys.pasien(pasienId ?? 0),
    queryFn: ({ signal }) => api.get<DepositPasien>(`/billing/deposit/pasien/${pasienId}`, undefined, signal),
    enabled: Boolean(pasienId),
  });
}

export function useDepositList(params: Record<string, string | undefined>) {
  return useQuery({
    queryKey: depositKeys.list(params),
    queryFn: ({ signal }) => api.get<DepositTrx[]>("/billing/deposit", params, signal),
    placeholderData: keepPreviousData,
  });
}

/** Aksi deposit — setelah berhasil, cache deposit & tagihan di-refresh (saldo tampil di kasir). */
export function useDepositAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path, body, idempotencyKey }: { method: "post"; path: string; body?: unknown; idempotencyKey?: string }) =>
      api[method]<DepositTrx>(path, body, idempotencyKey ? { idempotencyKey } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: depositKeys.all });
      qc.invalidateQueries({ queryKey: billingKeys.all });
    },
  });
}

export function useRekapKasir(tanggal: string, kasirId?: number) {
  return useQuery({
    queryKey: billingKeys.rekap({ tanggal, kasirId }),
    queryFn: ({ signal }) => api.get<RekapKasir>("/billing/rekap-kasir", { tanggal, kasir_id: kasirId }, signal),
  });
}
