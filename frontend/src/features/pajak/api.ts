/**
 * Tipe & label modul PAJAK & e-BUPOT CORETAX (backend: /api/v1/akuntansi/pajak, N2-08).
 * Hook data memakai useAkt/useAktList/useAktAction dari features/akuntansi/api (cache "akuntansi").
 */
export type JenisBupot = "BPMP" | "BP21" | "BPPU" | "BPA1";

export type Identitas = { tin: string | null; nitku: string | null; lengkap: boolean; masalah: string[] };

export type Lawan = {
  id: number;
  jenis: "ORANG_PRIBADI" | "BADAN";
  nama: string;
  npwp: string | null;
  nitku: string | null;
  ptkp: string | null;
  alamat: string | null;
  email: string | null;
  nakes_id: number | null;
  nakes_nama: string | null;
  pemasok_id: number | null;
  pemasok_nama: string | null;
  catatan: string | null;
  aktif: number;
  identitas: Identitas;
};

export type ObjekPajak = { kode: string; nama: string; jenis: "PPH21" | "PPH23"; bukti: JenisBupot; metode: "TARIF" | "PS17" | "TER"; tarif: number | null; deemed: number; aktif: number };

export type BuktiPotong = {
  id: number;
  no_bukti: string;
  jenis: "BP21" | "BPPU";
  masa_tahun: number;
  masa_bulan: number;
  lawan_id: number;
  counterpart_tin: string;
  counterpart_nitku: string;
  nama: string;
  ptkp: string | null;
  kode_objek: string;
  objek_nama: string;
  bruto: number;
  deemed: number;
  dpp: number;
  tarif: number;
  pph: number;
  dokumen_jenis: string;
  dokumen_no: string;
  dokumen_tanggal: string;
  tanggal_potong: string;
  sumber: "JASPEL_MITRA" | "HUTANG" | "MANUAL";
  status: "AKTIF" | "BATAL";
  no_bupot_djp: string | null;
  no_jurnal: string | null;
  alasan_batal: string | null;
};

export type PengaturanPajak = { npwp_pemotong: string; nitku_pemotong: string; nama_pemotong: string; pph21_bp_kode: string; pph21_bp_deemed: number; lengkap: boolean };

export type Ringkas = { jumlah: number; bruto: number; pph: number };
export type RekapMasa = { tahun: number; bulan: number; bpmp: Ringkas; bp21: Ringkas; bppu: Ringkas; peringatan: string[] };

export type BarisEkspor = Record<string, string | number | null> & { nama: string; tin: string | null; pph?: number; pph_setahun?: number };
export type Pratinjau = { jenis: JenisBupot; tahun: number; bulan: number | null; rows: BarisEkspor[]; masalah: string[]; belum: { nama: string; bulan_terakhir: number }[] };

export const LABEL_JENIS: Record<JenisBupot, string> = {
  BPMP: "BPMP — bulanan pegawai tetap (TER)",
  BP21: "BP21 — PPh 21 selain pegawai tetap (dokter mitra, honor)",
  BPPU: "BPPU — bupot unifikasi (PPh 23 vendor)",
  BPA1: "BPA1 — tahunan pegawai tetap (masa terakhir)",
};
export const LABEL_SUMBER_BUPOT: Record<BuktiPotong["sumber"], string> = { JASPEL_MITRA: "Jasa dokter mitra", HUTANG: "Utang vendor", MANUAL: "Manual" };
export const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
export const PTKP = ["TK/0", "TK/1", "TK/2", "TK/3", "K/0", "K/1", "K/2", "K/3"];
export const DOKUMEN = [
  { value: "CommercialInvoice", label: "Faktur / tagihan (Commercial Invoice)" },
  { value: "TaxInvoice", label: "Faktur pajak" },
  { value: "Contract", label: "Kontrak" },
  { value: "PaymentProof", label: "Bukti pembayaran" },
  { value: "StatementLetter", label: "Surat pernyataan" },
  { value: "Other", label: "Lainnya" },
];

/** Format NPWP 16 digit untuk tampilan: 0012 3456 7890 1000. */
export const formatNpwp = (v?: string | null) => (v ? v.replace(/(\d{4})(?=\d)/g, "$1 ") : "-");
