"use client";

/**
 * Hook data modul Kontrak Penjamin, invoice kolektif, harga obat per penjamin,
 * monitoring biaya JKN, dan obat kronis.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Kontrak = {
  id: number;
  penjamin_id: number;
  penjamin_nama: string;
  penjamin_jenis: string;
  no_kontrak: string;
  nama: string;
  berlaku_mulai: string;
  berlaku_sampai: string;
  jenis_tagihan: "KOLEKTIF" | "PER_KUNJUNGAN";
  termin_hari: number;
  kelas_hak_id: number | null;
  kelas_hak_nama?: string | null;
  wajib_jaminan: number;
  hanya_peserta: number;
  plafon_kunjungan: number | null;
  plafon_tahunan: number | null;
  /** Risk sharing peserta (POJK 36/2025). */
  rs_aktif?: number;
  rs_persen?: number;
  rs_maks_rj?: number | null;
  rs_maks_ri?: number | null;
  rs_berlaku_mulai?: string;
  catatan: string | null;
  aktif: number;
  jumlah_peserta: number;
  sedang_berlaku?: number;
};

export type AturanDiskon = { sumber: string; tipe: "PERSEN" | "NOMINAL"; nilai: number };
export type Eksklusi = { jenis: "LAYANAN" | "BARANG" | "SUMBER"; layanan_id?: number | null; barang_id?: number | null; sumber?: string | null; keterangan?: string | null; layanan_nama?: string | null; barang_nama?: string | null };
export type Tingkat = {
  id?: number;
  kode: string;
  nama: string;
  kelas_hak_id?: number | null;
  kelas_hak_nama?: string | null;
  plafon_kunjungan?: number | null;
  plafon_tahunan?: number | null;
  /** Override risk sharing per produk (null = ikut kontrak). */
  rs_persen?: number | null;
  rs_maks_rj?: number | null;
  rs_maks_ri?: number | null;
};
export type KontrakLengkap = Kontrak & { diskon: AturanDiskon[]; eksklusi: Eksklusi[]; tingkat: Tingkat[] };

export type HasilKontrak = {
  total: number;
  diskon: number;
  ditanggung: number;
  bagian_pasien: number;
  rincian: {
    alasan?: string;
    per_sumber?: { sumber: string; dijamin: number; diskon: number; setelah_diskon: number; aturan: string | null }[];
    eksklusi?: { id: number; deskripsi: string | null; nominal: number }[];
    pasien_eksklusi?: number;
    selisih_kelas?: number;
    kelebihan_plafon?: number;
    plafon?: { kunjungan: number | null; sisa_tahunan: number | null; berlaku: number | null };
    risk_sharing?: { persen: number; maks: number | null; jenis: "RJ" | "RI" | null; dasar: number; nominal: number } | null;
  };
};

export const kontrakKeys = { all: ["kontrak"] as const };

/** Filter Combobox penjamin: kontrak/jaminan hanya untuk asuransi, perusahaan & jaminan lain (bukan Umum/BPJS). */
export const PENJAMIN_KONTRAK = { jenis: ["ASURANSI", "PERUSAHAAN", "JAMINAN_LAIN"] };

export function useKontrakList(params: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: ["kontrak", "list", params], queryFn: ({ signal }) => api.list<Kontrak>("/kontrak", params, signal), placeholderData: keepPreviousData });
}
export function useKontrak(id: number) {
  return useQuery({ queryKey: ["kontrak", "detail", id], queryFn: ({ signal }) => api.get<KontrakLengkap>(`/kontrak/${id}`, undefined, signal), enabled: id > 0 });
}

export function useKontrakMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method, path, body }: { method: "post" | "patch" | "put" | "delete"; path: string; body?: unknown }) =>
      method === "delete" ? api.delete(path, body) : api[method](path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: kontrakKeys.all }),
  });
}

export type Peserta = { id: number; pasien_id: number; no_rm: string; pasien_nama: string; tanggal_lahir: string; no_peserta: string | null; hubungan: string; tingkat_kode: string | null; tingkat_nama: string | null; aktif: number };
export function usePeserta(kontrakId: number, params: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: ["kontrak", "peserta", kontrakId, params],
    queryFn: ({ signal }) => api.list<Peserta>(`/kontrak/${kontrakId}/peserta`, params, signal),
    enabled: kontrakId > 0,
    placeholderData: keepPreviousData,
  });
}

export type SimulasiKontrak = {
  kontrak: { id: number; no_kontrak: string; nama: string; wajib_jaminan: boolean };
  peserta: { no_peserta: string | null; hubungan: string } | null;
  tingkat: { kode: string; nama: string } | null;
  alasan: string | null;
  hasil: HasilKontrak;
  sudah_diterapkan: boolean;
} | null;

export function useSimulasiKontrak(tagihanId: number | null | undefined) {
  return useQuery({
    queryKey: ["kontrak", "hitung", tagihanId],
    queryFn: ({ signal }) => api.get<SimulasiKontrak>(`/kontrak/hitung/${tagihanId}`, undefined, signal),
    enabled: Boolean(tagihanId),
  });
}

// ---- Invoice -----------------------------------------------------------------
export type Invoice = {
  id: number;
  no_invoice: string;
  penjamin_id: number;
  penjamin_nama: string;
  no_kontrak: string | null;
  periode_dari: string;
  periode_sampai: string;
  total: number;
  dibayar: number;
  /** Potongan / penghapusan piutang tagihan dalam invoice (Akuntansi → Piutang). */
  penyelesaian?: number;
  status: "DRAFT" | "DIKIRIM" | "SEBAGIAN" | "DIBAYAR" | "BATAL";
  jatuh_tempo: string | null;
  dikirim_at?: string | null;
  jumlah_tagihan?: number;
  created_at: string;
};
export type InvoiceDetail = Invoice & {
  sisa: number;
  kontrak_nama?: string | null;
  items: { id: number; tagihan_id: number; nominal: number; no_tagihan: string; no_registrasi: string; jenis: string; waktu_daftar: string; no_rm: string; pasien_nama: string; no_peserta: string | null; total: number; diskon: number; ditanggung: number }[];
  pembayaran: {
    id: number;
    tanggal: string;
    jumlah: number;
    referensi: string | null;
    dicatat_oleh: string | null;
    /** INVOICE = dicatat di menu invoice; PENERIMAAN_PIUTANG = tertaut dari Akuntansi → Piutang → Penerimaan */
    sumber?: "INVOICE" | "PENERIMAAN_PIUTANG";
    rekening_id?: number | null;
    rekening_nama?: string | null;
    jurnal_id?: number | null;
    no_jurnal?: string | null;
    jurnal_status?: string | null;
    /** Diisi bila pembayaran dibatalkan (tidak dihitung pada dibayar). */
    dibatalkan_at?: string | null;
    alasan_batal?: string | null;
  }[];
};
/** Penerimaan piutang (menu Akuntansi) atas tagihan invoice yang belum ditautkan. */
export type PenerimaanTerkait = { jurnal_id: number; no_jurnal: string | null; tanggal: string; referensi: string | null; jumlah: number; jumlah_tagihan: number };
export function useInvoiceList(params: Record<string, string | number | undefined>) {
  return useQuery({ queryKey: ["kontrak", "invoice", params], queryFn: ({ signal }) => api.list<Invoice>("/kontrak/invoice", params, signal), placeholderData: keepPreviousData });
}
export function useInvoice(id: number | null) {
  return useQuery({ queryKey: ["kontrak", "invoice", "detail", id], queryFn: ({ signal }) => api.get<InvoiceDetail>(`/kontrak/invoice/${id}`, undefined, signal), enabled: Boolean(id) });
}

// ---- Monitoring JKN ------------------------------------------------------------
export type MonitorRow = {
  kunjungan_id: number;
  no_registrasi: string;
  jenis: "RJ" | "IGD" | "RI";
  status: string;
  waktu_daftar: string;
  no_rm: string;
  pasien_nama: string;
  unit_nama: string;
  kelas_nama: string | null;
  biaya: number;
  estimasi: number | null;
  sumber_estimasi: "PLAFON" | "GROUPER";
  persen: number | null;
  level: "AMAN" | "WASPADA" | "MELEWATI" | "TIDAK_ADA_ESTIMASI";
  /** Ambang tertinggi yang terlampaui (75 / 90 / 100), null bila di bawah 75%. */
  ambang?: 75 | 90 | 100 | null;
  // ---- rincian (billing/jkn-monitor.js) ----
  hak_kelas?: "1" | "2" | "3" | null;
  hak_kelas_nama?: string | null;
  hak_sumber?: "KUNJUNGAN" | "SEP" | null;
  /** Kelas tarif INA-CBG yang dipakai (RI = hak kelas; RJ/IGD null = tidak berkelas). */
  kelas_tarif?: "1" | "2" | "3" | null;
  tagihan_total?: number;
  /** Biaya kamar yang sudah berjalan tetapi belum masuk item tagihan (RI). */
  kamar_berjalan?: number;
  /** Estimasi + selisih naik kelas tercatat (dasar persentase). */
  pembanding?: number | null;
  klaim_status?: string | null;
  naik_kelas?: {
    kelas: string;
    label: string;
    tercatat: boolean;
    boleh: boolean;
    alasan: string | null;
    payor: string | null;
    selisih: number | null;
    sumber: "EKLAIM" | "HITUNG" | "MANUAL" | "GROUPER" | "PERKIRAAN_PLAFON" | null;
    rumus: string | null;
  } | null;
  catatan?: string[];
};
