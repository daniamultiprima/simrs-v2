/**
 * API ESTIMASI BIAYA SEBELUM LAYANAN — /api/v1/estimasi-biaya (N2-27).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

export type JenisLayanan = "RAWAT_INAP" | "OPERASI" | "TINDAKAN" | "PAKET" | "RAWAT_JALAN";
export type StatusEstimasi = "DRAF" | "DITERBITKAN" | "DISETUJUI" | "BATAL";
export type StatusEfektif = StatusEstimasi | "KEDALUWARSA";
export type SumberTagihan = "ADMINISTRASI" | "TINDAKAN" | "LAB" | "RADIOLOGI" | "OBAT" | "KAMAR" | "LAINNYA";
export type StatusJaminan = "DITANGGUNG" | "SEBAGIAN" | "TIDAK_DITANGGUNG" | "BAYAR_SENDIRI" | "BELUM_DIPASTIKAN";
export type ModeJaminan = "UMUM" | "KONTRAK" | "TANPA_KONTRAK" | "JKN";

export const LABEL_JENIS: Record<JenisLayanan, string> = {
  RAWAT_INAP: "Rawat inap",
  OPERASI: "Operasi",
  TINDAKAN: "Tindakan",
  PAKET: "Paket layanan",
  RAWAT_JALAN: "Rawat jalan",
};
export const LABEL_SUMBER: Record<SumberTagihan, string> = {
  ADMINISTRASI: "Administrasi",
  TINDAKAN: "Tindakan & jasa",
  LAB: "Laboratorium",
  RADIOLOGI: "Radiologi",
  OBAT: "Obat & BMHP",
  KAMAR: "Kamar",
  LAINNYA: "Lainnya",
};
export const STATUS_ESTIMASI: Record<StatusEfektif, { label: string; tone: Tone }> = {
  DRAF: { label: "Draf", tone: "neutral" },
  DITERBITKAN: { label: "Diterbitkan", tone: "info" },
  DISETUJUI: { label: "Disetujui pasien", tone: "success" },
  KEDALUWARSA: { label: "Kedaluwarsa", tone: "warning" },
  BATAL: { label: "Batal", tone: "danger" },
};
export const STATUS_JAMINAN: Record<StatusJaminan, { label: string; tone: Tone }> = {
  DITANGGUNG: { label: "Ditanggung", tone: "success" },
  SEBAGIAN: { label: "Sebagian", tone: "warning" },
  TIDAK_DITANGGUNG: { label: "Tidak ditanggung", tone: "danger" },
  BAYAR_SENDIRI: { label: "Bayar sendiri", tone: "neutral" },
  BELUM_DIPASTIKAN: { label: "Belum dipastikan", tone: "warning" },
};
export const LABEL_MODE: Record<ModeJaminan, string> = {
  UMUM: "Pasien umum — dibayar sendiri",
  KONTRAK: "Kontrak penjamin (diskon, eksklusi, plafon, risk sharing)",
  TANPA_KONTRAK: "Penjamin tanpa kontrak aktif — jaminan belum dapat dipastikan",
  JKN: "JKN — dijamin paket INA-CBG sesuai hak kelas",
};
export const HUBUNGAN: Record<string, string> = {
  DIRI_SENDIRI: "Pasien sendiri",
  SUAMI_ISTRI: "Suami / istri",
  ANAK: "Anak",
  ORANG_TUA: "Orang tua",
  SAUDARA: "Saudara kandung",
  WALI: "Wali / pengampu",
  LAINNYA: "Lainnya",
};
export const NAIK_KELAS: Record<string, string> = { kelas_1: "Kelas 1", kelas_2: "Kelas 2", vip: "VIP (di atas kelas 1)", vvip: "VVIP" };

export type ItemIsian =
  | { jenis: "LAYANAN"; layanan_id: number | null; label?: string; qty_min: number | ""; qty_maks: number | ""; per_hari: boolean; tidak_dijamin: boolean }
  | { jenis: "PAKET"; paket_id: number | null; label?: string; tidak_dijamin: boolean }
  | { jenis: "MANUAL"; deskripsi: string; sumber: SumberTagihan; harga_min: number | ""; harga_maks: number | ""; qty_min: number | ""; qty_maks: number | ""; per_hari: boolean; tidak_dijamin: boolean };

export type Isian = {
  pasien_id: number | null;
  kunjungan_id: number | null;
  penjamin_id: number | null;
  jenis_layanan: JenisLayanan;
  kelas_id: number | null;
  los_min: number | "";
  los_maks: number | "";
  tanggal_rencana: string;
  dokter_id: number | null;
  diagnosa_kerja: string;
  rencana_tindakan: string;
  catatan: string;
  jkn: { hak_kelas: string; naik_kelas: string; tarif_kelas_1: number | ""; tarif_kelas_2: number | "" };
  items: ItemIsian[];
};

export type ItemHasil = {
  id?: number;
  jenis: "LAYANAN" | "KAMAR" | "PAKET" | "MANUAL";
  sumber: SumberTagihan;
  deskripsi: string;
  qty_min: number;
  qty_maks: number;
  harga_min: number;
  harga_maks: number;
  subtotal_min: number;
  subtotal_maks: number;
  per_hari: boolean;
  tidak_dijamin: boolean;
  status_jaminan: StatusJaminan;
  keterangan_jaminan: string | null;
};

export type Ringkas = {
  total_min: number;
  total_maks: number;
  diskon_min: number;
  diskon_maks: number;
  ditanggung_min: number;
  ditanggung_maks: number;
  pasien_min: number;
  pasien_maks: number;
};

export type KontrakInfo = {
  id: number;
  no_kontrak: string;
  nama: string;
  wajib_jaminan?: boolean;
  peserta?: { no_peserta: string } | null;
  tingkat?: { kode: string; nama: string } | null;
  plafon_kunjungan?: number | null;
  sisa_plafon_tahunan?: number | null;
} | null;

export type HasilHitung = {
  pasien: { id: number; no_rm: string; nama: string };
  penjamin: { id: number; nama: string; jenis: string };
  kelas: { id: number; nama: string } | null;
  kunjungan_id: number | null;
  tanggal_hitung: string;
  mode: ModeJaminan;
  kontrak: KontrakInfo;
  ringkas: Ringkas;
  items: ItemHasil[];
  peringatan: string[];
};

export type Estimasi = Ringkas & {
  id: number;
  no_estimasi: string;
  pasien_id: number;
  kunjungan_id: number | null;
  penjamin_id: number;
  jenis_layanan: JenisLayanan;
  kelas_id: number | null;
  los_min: number | null;
  los_maks: number | null;
  tanggal_rencana: string | null;
  dokter_id: number | null;
  diagnosa_kerja: string | null;
  rencana_tindakan: string | null;
  catatan: string | null;
  status: StatusEstimasi;
  status_efektif: StatusEfektif;
  berlaku_sampai: string | null;
  diterbitkan_at: string | null;
  persetujuan_nama: string | null;
  persetujuan_hubungan: string | null;
  persetujuan_at: string | null;
  batal_at: string | null;
  batal_alasan: string | null;
  revisi_dari_id: number | null;
  revisi_dari_no: string | null;
  created_at: string;
  no_rm: string;
  pasien_nama: string;
  tanggal_lahir: string | null;
  jenis_kelamin: "L" | "P" | null;
  pasien_alamat: string | null;
  penjamin_nama: string;
  penjamin_jenis: string;
  kelas_nama: string | null;
  dokter_nama: string | null;
  no_registrasi: string | null;
  kunjungan_jenis: string | null;
  kunjungan_status: string | null;
  dibuat_oleh: string | null;
  diterbitkan_oleh: string | null;
  persetujuan_oleh: string | null;
  batal_oleh: string | null;
  input: Record<string, unknown>;
  hasil: { mode: ModeJaminan; penjamin: { nama: string; jenis: string }; kontrak: KontrakInfo; peringatan: string[]; tanggal_hitung: string; dihitung_at: string };
  items: ItemHasil[];
};

export type EstimasiBaris = Pick<
  Estimasi,
  "id" | "no_estimasi" | "pasien_id" | "kunjungan_id" | "jenis_layanan" | "status" | "status_efektif" | "berlaku_sampai" | "total_min" | "total_maks" | "pasien_min" | "pasien_maks" | "created_at" | "tanggal_rencana" | "no_rm" | "pasien_nama" | "penjamin_nama" | "penjamin_jenis" | "kelas_nama" | "no_registrasi"
> & { rahasia?: boolean };

export type Opsi = {
  kelas: { id: number; kode: string; nama: string; kode_bpjs: string | null; tarif_min: number | null; tarif_maks: number | null; jumlah_kamar: number }[];
  berlaku_bawaan_hari: number;
};

export type Pembanding = {
  estimasi: (Ringkas & { id: number; no_estimasi: string; status: StatusEstimasi; status_efektif: StatusEfektif; berlaku_sampai: string | null; jenis_layanan: JenisLayanan }) | null;
  estimasi_belum_tertaut: number;
  tagihan: { id: number | null; no_tagihan: string | null; status: string | null; total: number; diskon: number; ditanggung: number; bagian_pasien: number; dibayar: number };
  perbandingan: { biaya: number; persen_maks: number | null; level: "DI_BAWAH" | "DALAM_RENTANG" | "MENDEKATI" | "MELEWATI"; selisih_maks: number } | null;
  perbandingan_pasien?: { biaya: number; persen_maks: number | null; level: "DI_BAWAH" | "DALAM_RENTANG" | "MENDEKATI" | "MELEWATI"; selisih_maks: number };
  per_sumber: { sumber: SumberTagihan; estimasi_min: number; estimasi_maks: number; berjalan: number }[];
};

/** Isian form → body API (angka kosong → null, item tanpa pilihan dibuang oleh validasi form). */
export function bodyDariIsian(f: Isian) {
  const n = (v: number | "") => (v === "" ? null : v);
  return {
    pasien_id: f.pasien_id,
    kunjungan_id: f.kunjungan_id,
    penjamin_id: f.penjamin_id,
    jenis_layanan: f.jenis_layanan,
    kelas_id: f.kelas_id,
    los_min: n(f.los_min),
    los_maks: n(f.los_maks),
    tanggal_rencana: f.tanggal_rencana || null,
    dokter_id: f.dokter_id,
    diagnosa_kerja: f.diagnosa_kerja,
    rencana_tindakan: f.rencana_tindakan,
    catatan: f.catatan,
    jkn: {
      hak_kelas: f.jkn.hak_kelas || null,
      naik_kelas: f.jkn.naik_kelas || null,
      tarif_kelas_1: n(f.jkn.tarif_kelas_1),
      tarif_kelas_2: n(f.jkn.tarif_kelas_2),
    },
    items: f.items.map((it) => {
      if (it.jenis === "LAYANAN") return { jenis: it.jenis, layanan_id: it.layanan_id, qty_min: n(it.qty_min), qty_maks: n(it.qty_maks) ?? n(it.qty_min), per_hari: it.per_hari, tidak_dijamin: it.tidak_dijamin };
      if (it.jenis === "PAKET") return { jenis: it.jenis, paket_id: it.paket_id, tidak_dijamin: it.tidak_dijamin };
      return {
        jenis: it.jenis,
        deskripsi: it.deskripsi,
        sumber: it.sumber,
        harga_min: n(it.harga_min),
        harga_maks: n(it.harga_maks) ?? n(it.harga_min),
        qty_min: n(it.qty_min) ?? 1,
        qty_maks: n(it.qty_maks) ?? n(it.qty_min) ?? 1,
        per_hari: it.per_hari,
        tidak_dijamin: it.tidak_dijamin,
      };
    }),
  };
}

/** Isian tersimpan (Estimasi.input) → state form. */
export function isianDariTersimpan(e: Estimasi, label: Record<string, string> = {}): Isian {
  const i = e.input as Record<string, unknown> & { items?: Record<string, unknown>[]; jkn?: Record<string, unknown> | null };
  const v = (x: unknown): number | "" => (x === null || x === undefined || x === "" ? "" : Number(x));
  return {
    pasien_id: e.pasien_id,
    kunjungan_id: (i.kunjungan_id as number | null) ?? null,
    penjamin_id: e.penjamin_id,
    jenis_layanan: e.jenis_layanan,
    kelas_id: e.kelas_id,
    los_min: v(e.los_min),
    los_maks: v(e.los_maks),
    tanggal_rencana: e.tanggal_rencana ?? "",
    dokter_id: e.dokter_id,
    diagnosa_kerja: e.diagnosa_kerja ?? "",
    rencana_tindakan: e.rencana_tindakan ?? "",
    catatan: e.catatan ?? "",
    jkn: {
      hak_kelas: String(i.jkn?.hak_kelas ?? ""),
      naik_kelas: String(i.jkn?.naik_kelas ?? ""),
      tarif_kelas_1: v(i.jkn?.tarif_kelas_1),
      tarif_kelas_2: v(i.jkn?.tarif_kelas_2),
    },
    items: (i.items ?? []).map((it) => {
      if (it.jenis === "LAYANAN") return { jenis: "LAYANAN", layanan_id: Number(it.layanan_id), label: label[`L${it.layanan_id}`], qty_min: v(it.qty_min), qty_maks: v(it.qty_maks), per_hari: Boolean(it.per_hari), tidak_dijamin: Boolean(it.tidak_dijamin) };
      if (it.jenis === "PAKET") return { jenis: "PAKET", paket_id: Number(it.paket_id), label: label[`P${it.paket_id}`], tidak_dijamin: Boolean(it.tidak_dijamin) };
      return {
        jenis: "MANUAL",
        deskripsi: String(it.deskripsi ?? ""),
        sumber: (it.sumber as SumberTagihan) ?? "LAINNYA",
        harga_min: v(it.harga_min),
        harga_maks: v(it.harga_maks),
        qty_min: v(it.qty_min),
        qty_maks: v(it.qty_maks),
        per_hari: Boolean(it.per_hari),
        tidak_dijamin: Boolean(it.tidak_dijamin),
      };
    }),
  };
}

export function useOpsiEstimasi() {
  return useQuery({ queryKey: ["estimasi-biaya", "opsi"], queryFn: () => api.get<Opsi>("/estimasi-biaya/opsi"), staleTime: 5 * 60_000 });
}

export function useEstimasiList(q: Record<string, string | number | undefined>) {
  return useQuery({
    queryKey: ["estimasi-biaya", "list", q],
    queryFn: () => api.list<EstimasiBaris>("/estimasi-biaya", q),
    placeholderData: keepPreviousData,
  });
}

export function useEstimasi(id: number | null) {
  return useQuery({ queryKey: ["estimasi-biaya", "detail", id], queryFn: () => api.get<Estimasi>(`/estimasi-biaya/${id}`), enabled: Boolean(id) });
}

export function usePembanding(kunjunganId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["estimasi-biaya", "pembanding", kunjunganId],
    queryFn: () => api.get<Pembanding>(`/estimasi-biaya/kunjungan/${kunjunganId}/pembanding`),
    enabled: Boolean(kunjunganId) && enabled,
    retry: false,
  });
}

/** Aksi tulis (POST/PUT) — menyegarkan daftar & detail. */
export function useEstimasiAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "POST", path, body }: { method?: "POST" | "PUT"; path: string; body?: unknown }) =>
      method === "PUT" ? api.put<Estimasi>(path, body ?? {}) : api.post<Estimasi>(path, body ?? {}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["estimasi-biaya"] }),
  });
}
