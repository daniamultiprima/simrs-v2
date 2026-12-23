/**
 * DEFINISI HALAMAN MASTER DATA (frontend).
 *
 * Setiap kunci di sini HARUS sama dengan kunci MASTER_RESOURCES di backend
 * (backend/src/modules/master/master.routes.js). Halaman /master/<kunci>
 * dibuat otomatis dari definisi ini: tabel, filter, dan form tambah/ubah.
 *
 * Menambah master baru = tambah 1 entri di backend + 1 entri di sini. Selesai.
 */
import {
  Award,
  BedDouble,
  Building2,
  CalendarClock,
  DoorOpen,
  FlaskConical,
  Layers,
  ListTree,
  type LucideIcon,
  Pill,
  ReceiptText,
  Shield,
  Stethoscope,
  UserRoundCog,
} from "lucide-react";
import { RL_BARIS_OPTIONS } from "@/features/pelaporan/rl-baris";
import { KATEGORI_GENERIK } from "@/features/farmasi/jenis-barang";

type Opt = { value: string | number; label: string };

export type MasterField = {
  key: string;
  label: string;
  type: "text" | "textarea" | "number" | "money" | "date" | "time" | "select" | "bool" | "relation";
  required?: boolean;
  options?: Opt[];
  /** Untuk type "relation": endpoint options + parameter filter. */
  endpoint?: string;
  params?: Record<string, string | number | boolean | (string | number)[]>;
  /** Kolom pada baris data yang berisi label relasi (untuk mode edit), mis. "unit_nama". */
  labelKey?: string;
  /** Relasi bernilai string (mis. kode ICD-9) — bukan angka. */
  stringValue?: boolean;
  minChars?: number;
  placeholder?: string;
  hint?: string;
  span?: 1 | 2;
  maxLength?: number;
  upper?: boolean;
  default?: unknown;
  /** Hanya bisa diisi saat tambah (mis. kode unik). */
  createOnly?: boolean;
  /** Validasi klien — HARUS selaras dengan skema Zod backend (master.routes.js). */
  min?: number;
  max?: number;
  /** Angka harus bilangan bulat. */
  integer?: boolean;
  /** Pola regex (string) untuk text + pesan galatnya. */
  pattern?: string;
  patternMessage?: string;
  /** Validator standar bersama (lib/standar) + input bermasker untuk nik/npwp/telepon. */
  format?: "nik" | "telepon" | "npwp" | "email" | "kodePos" | "noDokumen" | "loinc" | "kfa" | "icd9cm" | "ucum";
  /** Untuk type "money": jumlah desimal yang boleh diisi (0 = rupiah bulat). */
  desimal?: number;
};

export type MasterColumn = {
  key: string;
  header: string;
  type?: "text" | "money" | "bool" | "badge" | "number" | "date" | "status";
  /** Peta nilai → label (untuk enum). */
  labels?: Record<string, string>;
  className?: string;
  hideOnMobile?: boolean;
  /** Nilai turunan dari beberapa kolom (mis. jam mulai–selesai). */
  compute?: (row: Record<string, unknown>) => string;
};

export type MasterFilter = { key: string; label: string; options: Opt[] };

export type MasterResource = {
  key: string;
  title: string;
  singular: string;
  description: string;
  icon: LucideIcon;
  group: "Layanan" | "Klinis" | "Farmasi" | "Umum";
  fields: MasterField[];
  columns: MasterColumn[];
  filters?: MasterFilter[];
  /** Filter dalam bentuk tab di atas tabel (mis. kategori referensi). */
  tabFilter?: { key: string; options: Opt[] };
  /** Panel tambahan di form edit. */
  extraPanel?: "tarif";
  /** Panel SATUSEHAT di form ubah (IHS nakes, Location unit/kamar, KFA obat, LOINC lab). */
  satusehatPanel?: "nakes" | "unit" | "kamar" | "barang" | "lab-parameter";
  /** Tabel tanpa kolom aktif (tidak tampil toggle). */
  noAktif?: boolean;
  /** Validasi lintas-field di klien (cermin beforeSave backend) → { field: pesan }. */
  validate?: (v: Record<string, unknown>) => Record<string, string>;
};

const angka = (v: unknown) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

const toOpts = (arr: string[], labels?: Record<string, string>): Opt[] => arr.map((v) => ({ value: v, label: labels?.[v] ?? v.replaceAll("_", " ") }));

export const JENIS_UNIT: Record<string, string> = {
  POLI: "Poliklinik",
  IGD: "Gawat Darurat",
  RAWAT_INAP: "Rawat Inap",
  ICU: "ICU / Intensif",
  OK: "Kamar Operasi",
  LAB: "Laboratorium",
  RADIOLOGI: "Radiologi",
  FARMASI: "Farmasi / Depo",
  GIZI: "Gizi",
  KASIR: "Kasir",
  ADMISI: "Admisi",
  LAINNYA: "Lainnya",
  // Ditambahkan aditif: logistik & penunjang lanjut (migrasi 100 & 130).
  GUDANG: "Gudang",
  PA: "Patologi Anatomi",
  MIKRO: "Mikrobiologi",
  ENDOSKOPI: "Endoskopi",
  HD: "Hemodialisis",
  MCU: "Medical Check Up",
};
export const PROFESI: Record<string, string> = {
  DOKTER: "Dokter Umum",
  DOKTER_SPESIALIS: "Dokter Spesialis",
  DOKTER_GIGI: "Dokter Gigi",
  PERAWAT: "Perawat",
  BIDAN: "Bidan",
  APOTEKER: "Apoteker",
  TTK: "Tenaga Teknis Kefarmasian",
  ANALIS: "Analis Lab",
  RADIOGRAFER: "Radiografer",
  NUTRISIONIS: "Nutrisionis",
  FISIOTERAPIS: "Fisioterapis",
  LAINNYA: "Lainnya",
};
const KATEGORI_LAYANAN: Record<string, string> = {
  ADMINISTRASI: "Administrasi",
  KONSULTASI: "Konsultasi",
  TINDAKAN: "Tindakan",
  OPERASI: "Operasi",
  LAB: "Laboratorium",
  RADIOLOGI: "Radiologi",
  KAMAR: "Kamar / Akomodasi",
  VISITE: "Visite",
  GIZI: "Gizi",
  LAINNYA: "Lainnya",
  PA: "Patologi Anatomi",
  MIKRO: "Mikrobiologi",
  ENDOSKOPI: "Endoskopi",
  HEMODIALISA: "Hemodialisis",
  MCU: "Medical Check Up",
};
const GOLONGAN_OBAT: Record<string, string> = {
  BEBAS: "Bebas",
  BEBAS_TERBATAS: "Bebas Terbatas",
  KERAS: "Keras",
  PSIKOTROPIKA: "Psikotropika",
  NARKOTIKA: "Narkotika",
  LAINNYA: "Lainnya / Non obat",
};
// barang.kategori_generik (migrasi 821) — sumber label: features/farmasi/jenis-barang.ts.
const KATEGORI_GENERIK_LABEL: Record<string, string> = Object.fromEntries(Object.entries(KATEGORI_GENERIK).map(([k, v]) => [k, v.label]));
const KATEGORI_GENERIK_OPTS = Object.entries(KATEGORI_GENERIK_LABEL).map(([value, label]) => ({ value, label }));
export const HARI: Record<string, string> = { "1": "Senin", "2": "Selasa", "3": "Rabu", "4": "Kamis", "5": "Jumat", "6": "Sabtu", "7": "Minggu" };
// Harus sama dengan enum backend penjamin.jenis (migrasi 050: PEMERINTAH → JAMINAN_LAIN).
const JENIS_PENJAMIN: Record<string, string> = { UMUM: "Umum / pribadi", BPJS: "BPJS Kesehatan (JKN)", ASURANSI: "Asuransi", PERUSAHAAN: "Perusahaan", JAMINAN_LAIN: "Jaminan lain" };
const STATUS_BED: Record<string, string> = { KOSONG: "Kosong", TERISI: "Terisi", DIBERSIHKAN: "Dibersihkan", DIPESAN: "Dipesan", RUSAK: "Rusak" };
export const KATEGORI_REFERENSI: Record<string, string> = {
  AGAMA: "Agama",
  PENDIDIKAN: "Pendidikan",
  PEKERJAAN: "Pekerjaan",
  STATUS_KAWIN: "Status Kawin",
  HUBUNGAN: "Hubungan Keluarga",
  CARA_MASUK: "Cara Masuk",
  CARA_PULANG: "Cara Pulang",
  KEADAAN_PULANG: "Keadaan Pulang",
  CARA_DATANG_IGD: "Cara Datang IGD",
  DIET: "Jenis Diet",
};

const aktifField: MasterField = { key: "aktif", label: "Aktif", type: "bool", default: true };
const aktifCol: MasterColumn = { key: "aktif", header: "Aktif", type: "bool", className: "w-24" };
const DOKTER_PROFESI = ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"];

export const MASTER_RESOURCES: MasterResource[] = [
  {
    key: "unit",
    satusehatPanel: "unit",
    title: "Unit Layanan",
    singular: "unit",
    description: "Poliklinik, IGD, ruang rawat, laboratorium, radiologi, depo farmasi, kasir.",
    icon: Building2,
    group: "Layanan",
    fields: [
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 20, upper: true },
      { key: "nama", label: "Nama unit", type: "text", required: true, maxLength: 120 },
      { key: "jenis", label: "Jenis", type: "select", required: true, options: toOpts(Object.keys(JENIS_UNIT), JENIS_UNIT) },
      { key: "kode_bpjs", label: "Kode poli BPJS", type: "text", maxLength: 10, upper: true, hint: "Untuk SEP & antrean online (mis. INT, ANA)" },
      { key: "prefix_antrean", label: "Huruf antrean", type: "text", maxLength: 3, upper: true, pattern: "^[A-Za-z]{1,3}$", patternMessage: "Huruf A–Z, maksimal 3", hint: "Awalan nomor antrean, mis. B → B-001" },
      { key: "lokasi", label: "Lokasi", type: "text", maxLength: 120, placeholder: "mis. Gedung A Lt. 2" },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-28 font-semibold tabular" },
      { key: "nama", header: "Nama" },
      { key: "jenis", header: "Jenis", type: "badge", labels: JENIS_UNIT },
      { key: "kode_bpjs", header: "Kode BPJS", hideOnMobile: true },
      { key: "prefix_antrean", header: "Antrean", hideOnMobile: true },
      aktifCol,
    ],
    filters: [{ key: "jenis", label: "Semua jenis", options: toOpts(Object.keys(JENIS_UNIT), JENIS_UNIT) }],
  },
  {
    key: "nakes",
    satusehatPanel: "nakes",
    title: "Tenaga Kesehatan",
    singular: "tenaga kesehatan",
    description: "Dokter, perawat, bidan, apoteker, analis, dan tenaga kesehatan lain.",
    icon: Stethoscope,
    group: "Layanan",
    fields: [
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 20, upper: true },
      { key: "profesi", label: "Profesi", type: "select", required: true, options: toOpts(Object.keys(PROFESI), PROFESI) },
      { key: "gelar_depan", label: "Gelar depan", type: "text", maxLength: 30, placeholder: "dr." },
      { key: "nama", label: "Nama (tanpa gelar)", type: "text", required: true, maxLength: 150 },
      { key: "gelar_belakang", label: "Gelar belakang", type: "text", maxLength: 60, placeholder: "Sp.PD" },
      { key: "jenis_kelamin", label: "Jenis kelamin", type: "select", options: [{ value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }] },
      { key: "spesialisasi", label: "Spesialisasi", type: "text", maxLength: 100 },
      { key: "nik", label: "NIK", type: "text", maxLength: 16, format: "nik", hint: "16 digit sesuai KTP" },
      { key: "no_str", label: "No. STR", type: "text", maxLength: 50, format: "noDokumen", hint: "STR seumur hidup dari KKI (UU 17/2023)" },
      { key: "no_sip", label: "No. SIP", type: "text", maxLength: 50, format: "noDokumen", hint: "Per tempat praktik, berlaku 5 tahun" },
      { key: "sip_berlaku", label: "SIP berlaku s/d", type: "date" },
      { key: "kode_bpjs", label: "Kode DPJP BPJS", type: "text", maxLength: 10, pattern: "^\\d{1,10}$", patternMessage: "Kode dokter DPJP BPJS harus angka (maks 10 digit)", placeholder: "mis. 123456", hint: "Angka saja, maks 10 digit (kode dokter HFIS/VClaim)" },
      { key: "ihs_id", label: "ID SATUSEHAT (IHS)", type: "text", maxLength: 64, pattern: "^([Nn]?\\d{1,29}|[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})$", patternMessage: "IHS ID nakes: angka, N + angka (sandbox), atau UUID", placeholder: "10009880728", hint: "Angka (produksi); sandbox bisa N10000001 atau UUID. Paling mudah: tombol Cari IHS dari NIK" },
      { key: "no_hp", label: "No. HP", type: "text", maxLength: 20, format: "telepon", placeholder: "08xxxxxxxxxx" },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-24 font-semibold tabular" },
      { key: "nama_lengkap", header: "Nama" },
      { key: "profesi", header: "Profesi", type: "badge", labels: PROFESI },
      { key: "spesialisasi", header: "Spesialisasi", hideOnMobile: true },
      { key: "no_sip", header: "SIP", hideOnMobile: true },
      { key: "sip_berlaku", header: "SIP s/d", type: "date", hideOnMobile: true },
      aktifCol,
    ],
    filters: [{ key: "profesi", label: "Semua profesi", options: toOpts(Object.keys(PROFESI), PROFESI) }],
  },
  {
    key: "jadwal-dokter",
    title: "Jadwal Dokter",
    singular: "jadwal",
    description: "Jadwal praktik dokter per poli & kuota pasien (termasuk kuota Mobile JKN).",
    icon: CalendarClock,
    group: "Layanan",
    noAktif: false,
    fields: [
      { key: "nakes_id", label: "Dokter", type: "relation", required: true, endpoint: "/master/nakes/options", params: { profesi: DOKTER_PROFESI }, labelKey: "dokter_nama" },
      { key: "unit_id", label: "Poli", type: "relation", required: true, endpoint: "/master/unit/options", params: { jenis: "POLI" }, labelKey: "unit_nama" },
      { key: "hari", label: "Hari", type: "select", required: true, options: Object.entries(HARI).map(([value, label]) => ({ value, label })) },
      { key: "jam_mulai", label: "Jam mulai", type: "time", required: true },
      { key: "jam_selesai", label: "Jam selesai", type: "time", required: true },
      { key: "kuota", label: "Kuota total", type: "number", default: 30, min: 0, integer: true },
      { key: "kuota_jkn", label: "Kuota Mobile JKN", type: "number", default: 20, min: 0, integer: true, hint: "Bagian dari kuota total untuk antrean online" },
      aktifField,
    ],
    validate: (v) => {
      const e: Record<string, string> = {};
      if (v.jam_mulai && v.jam_selesai && String(v.jam_selesai) <= String(v.jam_mulai)) e.jam_selesai = "Jam selesai harus setelah jam mulai";
      const k = angka(v.kuota);
      const j = angka(v.kuota_jkn);
      if (k !== null && j !== null && j > k) e.kuota_jkn = "Kuota Mobile JKN tidak boleh melebihi kuota total";
      return e;
    },
    columns: [
      { key: "hari", header: "Hari", type: "badge", labels: HARI, className: "w-28" },
      { key: "dokter_nama", header: "Dokter" },
      { key: "unit_nama", header: "Poli" },
      { key: "jam", header: "Jam", compute: (r) => `${String(r.jam_mulai ?? "").slice(0, 5)}–${String(r.jam_selesai ?? "").slice(0, 5)}` },
      { key: "kuota", header: "Kuota", type: "number", hideOnMobile: true },
      { key: "kuota_jkn", header: "Kuota JKN", type: "number", hideOnMobile: true },
      aktifCol,
    ],
    filters: [{ key: "hari", label: "Semua hari", options: Object.entries(HARI).map(([value, label]) => ({ value, label })) }],
  },
  {
    key: "penjamin",
    title: "Penjamin / Cara Bayar",
    singular: "penjamin",
    description: "Umum, BPJS, asuransi swasta, perusahaan, dan program pemerintah.",
    icon: Shield,
    group: "Umum",
    fields: [
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 20, upper: true },
      { key: "nama", label: "Nama", type: "text", required: true, maxLength: 120 },
      { key: "jenis", label: "Jenis", type: "select", required: true, options: toOpts(Object.keys(JENIS_PENJAMIN), JENIS_PENJAMIN), hint: "Jenis BPJS mengaktifkan SEP, SPRI & bridging VClaim" },
      { key: "no_kontrak", label: "No. kontrak / PKS", type: "text", maxLength: 60 },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-32 font-semibold" },
      { key: "nama", header: "Nama" },
      { key: "jenis", header: "Jenis", type: "badge", labels: JENIS_PENJAMIN },
      { key: "no_kontrak", header: "No. kontrak", hideOnMobile: true },
      aktifCol,
    ],
    filters: [{ key: "jenis", label: "Semua jenis", options: toOpts(Object.keys(JENIS_PENJAMIN), JENIS_PENJAMIN) }],
  },
  {
    key: "kelas",
    title: "Kelas Perawatan",
    singular: "kelas",
    description: "VVIP, VIP, Kelas I–III, KRIS, ICU. Kode BPJS untuk hak kelas peserta.",
    icon: Layers,
    group: "Layanan",
    fields: [
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 20, upper: true },
      { key: "nama", label: "Nama", type: "text", required: true, maxLength: 60 },
      { key: "kode_bpjs", label: "Kode kelas BPJS", type: "select", options: [{ value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" }] },
      { key: "urutan", label: "Urutan tampil", type: "number", default: 0, integer: true },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-32 font-semibold" },
      { key: "nama", header: "Nama" },
      { key: "kode_bpjs", header: "Kelas BPJS" },
      { key: "urutan", header: "Urutan", type: "number" },
      aktifCol,
    ],
  },
  {
    key: "kamar",
    satusehatPanel: "kamar",
    title: "Kamar Rawat Inap",
    singular: "kamar",
    description: "Kamar per ruang rawat, kelas & tarif harian.",
    icon: DoorOpen,
    group: "Layanan",
    fields: [
      { key: "unit_id", label: "Ruang rawat", type: "relation", required: true, endpoint: "/master/unit/options", params: { jenis: ["RAWAT_INAP", "ICU"] }, labelKey: "unit_nama" },
      { key: "kelas_id", label: "Kelas", type: "relation", required: true, endpoint: "/master/kelas/options", labelKey: "kelas_nama" },
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 20, upper: true },
      { key: "nama", label: "Nama kamar", type: "text", required: true, maxLength: 80 },
      { key: "tarif_harian", label: "Tarif per hari", type: "money", required: true },
      { key: "is_isolasi", label: "Kamar isolasi", type: "bool", default: false },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-28 font-semibold" },
      { key: "nama", header: "Kamar" },
      { key: "unit_nama", header: "Ruang" },
      { key: "kelas_nama", header: "Kelas", type: "badge" },
      { key: "tarif_harian", header: "Tarif/hari", type: "money" },
      { key: "bed", header: "Bed kosong", compute: (r) => `${r.bed_kosong ?? 0} / ${r.jumlah_bed ?? 0}` },
      aktifCol,
    ],
  },
  {
    key: "tempat-tidur",
    title: "Tempat Tidur",
    singular: "tempat tidur",
    description: "Bed per kamar beserta status ketersediaannya.",
    icon: BedDouble,
    group: "Layanan",
    fields: [
      { key: "kamar_id", label: "Kamar", type: "relation", required: true, endpoint: "/master/kamar/options", labelKey: "kamar_nama" },
      { key: "kode", label: "Kode bed", type: "text", required: true, maxLength: 20, upper: true, placeholder: "TT-A" },
      { key: "status", label: "Status", type: "select", required: true, default: "KOSONG", options: toOpts(Object.keys(STATUS_BED), STATUS_BED), hint: "Status TERISI diatur otomatis oleh modul rawat inap" },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Bed", className: "w-24 font-semibold" },
      { key: "kamar_nama", header: "Kamar" },
      { key: "unit_nama", header: "Ruang", hideOnMobile: true },
      { key: "kelas_nama", header: "Kelas", type: "badge" },
      { key: "status", header: "Status", type: "status", labels: STATUS_BED },
      aktifCol,
    ],
    filters: [{ key: "status", label: "Semua status", options: toOpts(Object.keys(STATUS_BED), STATUS_BED) }],
  },
  {
    key: "layanan",
    title: "Layanan & Tindakan",
    singular: "layanan",
    description: "Master tindakan, konsultasi, pemeriksaan lab/radiologi beserta tarifnya.",
    icon: ReceiptText,
    group: "Layanan",
    extraPanel: "tarif",
    fields: [
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 30, upper: true },
      { key: "nama", label: "Nama layanan", type: "text", required: true, maxLength: 200, span: 2 },
      { key: "kategori", label: "Kategori", type: "select", required: true, options: toOpts(Object.keys(KATEGORI_LAYANAN), KATEGORI_LAYANAN) },
      { key: "icd9_kode", label: "Kode ICD-9-CM", type: "relation", endpoint: "/lookup/icd9", stringValue: true, minChars: 2, hint: "Untuk koding klaim (opsional)" },
      { key: "rl_baris", label: "Baris RL (SIRS 6.3)", type: "select", options: RL_BARIS_OPTIONS, span: 2, hint: "Untuk RL 3.11 Gigi, 3.13 Rehab Medik, 3.14 Pelayanan Khusus, 3.15 Kesehatan Jiwa. Kosongkan bila tidak dilaporkan di formulir tsb." },
      { key: "unit_id", label: "Khusus unit", type: "relation", endpoint: "/master/unit/options", labelKey: "unit_nama", hint: "Kosongkan jika bisa dipakai di semua unit" },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-32 font-semibold tabular" },
      { key: "nama", header: "Nama" },
      { key: "kategori", header: "Kategori", type: "badge", labels: KATEGORI_LAYANAN },
      { key: "tarif", header: "Tarif umum", type: "money" },
      { key: "unit_nama", header: "Unit", hideOnMobile: true },
      { key: "rl_baris", header: "Baris RL", type: "badge", hideOnMobile: true },
      aktifCol,
    ],
    filters: [{ key: "kategori", label: "Semua kategori", options: toOpts(Object.keys(KATEGORI_LAYANAN), KATEGORI_LAYANAN) }],
  },
  {
    key: "tarif",
    title: "Tarif Layanan",
    singular: "tarif",
    description: "Riwayat tarif per layanan & per kelas. Tarif dengan tanggal berlaku terbaru yang dipakai.",
    icon: ReceiptText,
    group: "Layanan",
    noAktif: true,
    fields: [
      { key: "layanan_id", label: "Layanan", type: "relation", required: true, endpoint: "/master/layanan/options", labelKey: "layanan_nama", span: 2 },
      { key: "kelas_id", label: "Kelas", type: "relation", endpoint: "/master/kelas/options", labelKey: "kelas_nama", hint: "Kosongkan = berlaku semua kelas" },
      { key: "berlaku_mulai", label: "Berlaku mulai", type: "date", required: true },
      { key: "jasa_sarana", label: "Jasa sarana", type: "money", default: 0 },
      { key: "jasa_pelayanan", label: "Jasa pelayanan", type: "money", default: 0 },
      { key: "bahan", label: "Bahan / BMHP", type: "money", default: 0 },
    ],
    columns: [
      { key: "layanan_nama", header: "Layanan" },
      { key: "kelas_nama", header: "Kelas" },
      { key: "berlaku_mulai", header: "Berlaku", type: "date" },
      { key: "jasa_sarana", header: "Sarana", type: "money", hideOnMobile: true },
      { key: "jasa_pelayanan", header: "Pelayanan", type: "money", hideOnMobile: true },
      { key: "bahan", header: "Bahan", type: "money", hideOnMobile: true },
      { key: "total", header: "Total", type: "money" },
    ],
  },
  {
    key: "lab-parameter",
    satusehatPanel: "lab-parameter",
    title: "Parameter Laboratorium",
    singular: "parameter",
    description: "Item hasil per pemeriksaan lab, satuan, nilai rujukan & nilai kritis.",
    icon: FlaskConical,
    group: "Klinis",
    fields: [
      { key: "layanan_id", label: "Pemeriksaan", type: "relation", required: true, endpoint: "/master/layanan/options", params: { kategori: "LAB" }, labelKey: "layanan_nama", span: 2 },
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 30, upper: true },
      { key: "nama", label: "Nama parameter", type: "text", required: true, maxLength: 150 },
      { key: "satuan", label: "Satuan", type: "text", maxLength: 30, placeholder: "g/dL" },
      { key: "satuan_ucum", label: "Satuan UCUM", type: "text", maxLength: 30, format: "ucum", placeholder: "10*3/uL", hint: "Kosongkan = otomatis dari satuan (SATUSEHAT/LIS)" },
      { key: "tipe_hasil", label: "Tipe hasil", type: "select", required: true, default: "ANGKA", options: toOpts(["ANGKA", "TEKS", "PILIHAN"]) },
      { key: "rujukan_min", label: "Rujukan min", type: "number" },
      { key: "rujukan_max", label: "Rujukan maks", type: "number" },
      { key: "kritis_min", label: "Nilai kritis bawah", type: "number" },
      { key: "kritis_max", label: "Nilai kritis atas", type: "number" },
      { key: "rujukan_teks", label: "Rujukan (teks)", type: "text", maxLength: 150, placeholder: "Negatif" },
      { key: "loinc", label: "Kode LOINC", type: "text", maxLength: 20, format: "loinc", placeholder: "2345-7", hint: "Untuk SATUSEHAT — digit cek diperiksa" },
      { key: "urutan", label: "Urutan", type: "number", default: 0, integer: true },
      aktifField,
    ],
    validate: (v) => {
      const e: Record<string, string> = {};
      const [rMin, rMax, kMin, kMax] = [angka(v.rujukan_min), angka(v.rujukan_max), angka(v.kritis_min), angka(v.kritis_max)];
      if (rMin !== null && rMax !== null && rMin > rMax) e.rujukan_max = "Rujukan maks harus ≥ rujukan min";
      if (kMin !== null && kMax !== null && kMin >= kMax) e.kritis_max = "Nilai kritis atas harus > nilai kritis bawah";
      if (kMin !== null && rMin !== null && kMin > rMin) e.kritis_min = "Nilai kritis bawah tidak boleh di atas rujukan min";
      if (kMax !== null && rMax !== null && kMax < rMax) e.kritis_max = "Nilai kritis atas tidak boleh di bawah rujukan maks";
      return e;
    },
    columns: [
      { key: "layanan_nama", header: "Pemeriksaan" },
      { key: "nama", header: "Parameter" },
      { key: "satuan", header: "Satuan" },
      {
        key: "rujukan",
        header: "Nilai rujukan",
        compute: (r) => (r.rujukan_min != null || r.rujukan_max != null ? `${r.rujukan_min ?? ""} – ${r.rujukan_max ?? ""}` : String(r.rujukan_teks ?? "-")),
      },
      { key: "loinc", header: "LOINC", hideOnMobile: true },
      aktifCol,
    ],
  },
  {
    key: "barang",
    satusehatPanel: "barang",
    title: "Obat & Barang Farmasi",
    singular: "obat / barang",
    description: "Obat, alat kesehatan, dan BMHP. Harga jual otomatis dari harga beli + margin.",
    icon: Pill,
    group: "Farmasi",
    fields: [
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 30, upper: true },
      { key: "jenis", label: "Jenis", type: "select", required: true, default: "OBAT", options: toOpts(["OBAT", "ALKES", "BMHP", "NON_MEDIS", "LINEN", "GIZI"]) },
      { key: "nama", label: "Nama dagang", type: "text", required: true, maxLength: 200, span: 2 },
      { key: "nama_generik", label: "Nama generik / zat aktif", type: "text", maxLength: 200, span: 2 },
      { key: "bentuk", label: "Bentuk sediaan", type: "text", maxLength: 40, placeholder: "Tablet" },
      { key: "kekuatan", label: "Kekuatan", type: "text", maxLength: 40, placeholder: "500 mg" },
      { key: "satuan", label: "Satuan", type: "text", required: true, maxLength: 20, placeholder: "Tablet" },
      { key: "golongan", label: "Golongan", type: "select", required: true, default: "LAINNYA", options: toOpts(Object.keys(GOLONGAN_OBAT), GOLONGAN_OBAT) },
      { key: "harga_beli", label: "Harga beli", type: "money", default: 0, desimal: 2, hint: "Per satuan terkecil; boleh 2 desimal" },
      { key: "margin_persen", label: "Margin (%)", type: "number", default: 0, min: 0, max: 500 },
      { key: "harga_jual", label: "Harga jual", type: "money", hint: "Isi 0 agar dihitung otomatis dari harga beli + margin" },
      { key: "stok_minimum", label: "Stok minimum", type: "number", default: 0, min: 0, integer: true },
      { key: "kfa_kode", label: "Kode KFA (SATUSEHAT)", type: "text", maxLength: 8, format: "kfa", placeholder: "93000123", hint: "8 digit, 91/92/93 obat, 8x alkes" },
      { key: "gtin", label: "GTIN / barcode kemasan (GS1)", type: "text", maxLength: 512, placeholder: "8991234567891", hint: "Ketik EAN-13/GTIN-14 atau pindai barcode GS1 kemasan — disimpan sebagai GTIN-14; dipakai pindai eMAR, penerimaan & implan" },
      { key: "is_fornas", label: "Formularium Nasional", type: "bool", default: false },
      { key: "kategori_generik", label: "Kategori obat", type: "select", options: KATEGORI_GENERIK_OPTS, hint: "Generik = nama zat aktif; generik bermerek = generik bernama dagang; paten = obat originator. Tampil saat dokter memilih obat & dipakai untuk obat pengganti. Juga mengisi golongan generik RL 3.17/3.18." },
      { key: "is_kronis", label: "Obat kronis / PRB", type: "bool", default: false },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-28 font-semibold tabular" },
      { key: "nama", header: "Nama" },
      { key: "jenis", header: "Jenis", type: "badge" },
      { key: "golongan", header: "Golongan", type: "badge", labels: GOLONGAN_OBAT, hideOnMobile: true },
      { key: "kategori_generik", header: "Kategori", type: "badge", labels: KATEGORI_GENERIK_LABEL, hideOnMobile: true },
      { key: "harga_jual", header: "Harga jual", type: "money" },
      { key: "stok_total", header: "Stok", type: "number" },
      aktifCol,
    ],
    filters: [
      { key: "jenis", label: "Semua jenis", options: toOpts(["OBAT", "ALKES", "BMHP", "NON_MEDIS", "LINEN", "GIZI"]) },
      { key: "golongan", label: "Semua golongan", options: toOpts(Object.keys(GOLONGAN_OBAT), GOLONGAN_OBAT) },
      { key: "kategori_generik", label: "Semua kategori", options: KATEGORI_GENERIK_OPTS },
    ],
  },
  {
    key: "referensi",
    title: "Referensi Umum",
    singular: "referensi",
    description: "Agama, pendidikan, pekerjaan, status kawin, hubungan keluarga, cara masuk/pulang, dll.",
    icon: ListTree,
    group: "Umum",
    tabFilter: { key: "kategori", options: Object.entries(KATEGORI_REFERENSI).map(([value, label]) => ({ value, label })) },
    fields: [
      { key: "kategori", label: "Kategori", type: "select", required: true, options: Object.entries(KATEGORI_REFERENSI).map(([value, label]) => ({ value, label })), createOnly: true },
      { key: "kode", label: "Kode", type: "text", required: true, maxLength: 40, upper: true, createOnly: true, hint: "Dipakai oleh data lain — tidak bisa diubah setelah dibuat" },
      { key: "nama", label: "Nama tampil", type: "text", required: true, maxLength: 150 },
      { key: "urutan", label: "Urutan", type: "number", default: 0, integer: true },
      aktifField,
    ],
    columns: [
      { key: "kode", header: "Kode", className: "w-48 font-semibold" },
      { key: "nama", header: "Nama" },
      { key: "urutan", header: "Urutan", type: "number" },
      aktifCol,
    ],
  },
  {
    // Permenkes 6/2026: klasifikasi RS berbasis kompetensi per kelompok layanan.
    key: "kompetensi-layanan",
    title: "Kompetensi Layanan RS",
    singular: "kompetensi layanan",
    description: "Tingkat kompetensi (Dasar/Madya/Utama/Paripurna) per kelompok layanan — dasar rujukan berbasis kompetensi.",
    icon: Award,
    group: "Layanan",
    fields: [
      { key: "kelompok", label: "Kelompok layanan", type: "text", required: true, maxLength: 120, span: 2, placeholder: "mis. Kardiovaskular, Onkologi, KIA, Stroke, Uronefrologi" },
      { key: "tingkat", label: "Tingkat kompetensi", type: "select", required: true, options: toOpts(["DASAR", "MADYA", "UTAMA", "PARIPURNA"]) },
      { key: "no_penetapan", label: "No. penetapan", type: "text", maxLength: 80 },
      { key: "berlaku_sampai", label: "Berlaku sampai", type: "date" },
      { key: "keterangan", label: "Keterangan", type: "textarea", span: 2, maxLength: 255 },
      aktifField,
    ],
    columns: [
      { key: "kelompok", header: "Kelompok layanan", className: "font-semibold" },
      { key: "tingkat", header: "Tingkat", type: "badge" },
      { key: "no_penetapan", header: "No. penetapan", hideOnMobile: true },
      { key: "berlaku_sampai", header: "Berlaku sampai", type: "date" },
      aktifCol,
    ],
    filters: [{ key: "tingkat", label: "Semua tingkat", options: toOpts(["DASAR", "MADYA", "UTAMA", "PARIPURNA"]) }],
  },
];

export const MASTER_BY_KEY: Record<string, MasterResource> = Object.fromEntries(MASTER_RESOURCES.map((r) => [r.key, r]));

/** Ikon tambahan untuk kartu di halaman indeks master. */
export const MASTER_EXTRA_LINKS = [
  { href: "/pengaturan/formulir", title: "Formulir Asesmen", description: "Template formulir asesmen dinamis per RS.", icon: UserRoundCog },
  // Halaman khusus (kunci = kode, bukan id): impor E-Klaim/WHO/CMS, sinkron BPJS, flag koding.
  { href: "/master/icd", title: "ICD-10 & ICD-9-CM", description: "Kode diagnosis & prosedur: impor berkas resmi, sinkron BPJS, aturan koding.", icon: Stethoscope },
];
