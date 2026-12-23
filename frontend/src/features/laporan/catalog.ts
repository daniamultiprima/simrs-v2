/**
 * KATALOG LAPORAN — satu entri per endpoint /api/v1/laporan/<key>.
 * Untuk menambah laporan: tambah fungsi di backend laporan.service.js (REPORTS),
 * lalu daftarkan di sini beserta filter yang didukung.
 */
import { Activity, Banknote, BarChart3, BedDouble, BedSingle, Clock, Cross, DoorOpen, FlaskConical, Hash, MapPin, PackageX, Pill, Stethoscope, Undo2, UserPlus, Wallet, type LucideIcon } from "lucide-react";

export type LaporanFilter =
  | { type: "group"; options: { value: string; label: string }[] }
  | { type: "jenis" }
  | { type: "limit" }
  | { type: "unit"; jenis: string | string[] };

export type LaporanDef = { key: string; nama: string; deskripsi: string; icon: LucideIcon; filters: LaporanFilter[]; kategori: string };

/**
 * Akses per peran ditentukan SERVER (GET /laporan/akses → izin laporan.kasir/keuangan/klinis/operasional);
 * indeks laporan hanya menampilkan kartu yang diizinkan. Lihat backend laporan/laporan.akses.js.
 */

export const LAPORAN: LaporanDef[] = [
  {
    key: "kunjungan",
    nama: "Kunjungan Pasien",
    deskripsi: "Jumlah kunjungan per tanggal, poli, penjamin, jenis, atau dokter — pasien baru/lama & L/P.",
    icon: BarChart3,
    kategori: "Pelayanan",
    filters: [
      { type: "group", options: [{ value: "tanggal", label: "Per tanggal" }, { value: "unit", label: "Per poli/unit" }, { value: "penjamin", label: "Per penjamin" }, { value: "jenis", label: "Per jenis" }, { value: "dokter", label: "Per dokter" }] },
      { type: "jenis" },
    ],
  },
  { key: "morbiditas", nama: "10 Besar Penyakit (RL 4)", deskripsi: "Diagnosis utama terbanyak dengan kelompok umur, jenis kelamin, kasus baru & jumlah mati.", icon: Activity, kategori: "Rekam Medis", filters: [{ type: "jenis" }, { type: "limit" }] },
  { key: "indikator-ri", nama: "Indikator Rawat Inap", deskripsi: "BOR, ALOS, TOI, BTO, NDR, GDR (Barber-Johnson).", icon: BedDouble, kategori: "Rekam Medis", filters: [{ type: "unit", jenis: ["RAWAT_INAP", "ICU"] }] },
  { key: "kematian", nama: "Kematian Pasien", deskripsi: "Daftar pasien meninggal, lama dirawat (< / ≥ 48 jam) & diagnosis utama.", icon: Cross, kategori: "Rekam Medis", filters: [] },
  { key: "pasien-baru", nama: "Pasien Baru", deskripsi: "Pasien yang pertama kali terdaftar (No. RM baru) dalam periode.", icon: UserPlus, kategori: "Pelayanan", filters: [] },
  { key: "waktu-tunggu", nama: "Waktu Tunggu", deskripsi: "Rata-rata waktu tunggu & layanan admisi, poli, farmasi (TaskID).", icon: Clock, kategori: "Mutu", filters: [] },
  {
    key: "pendapatan",
    nama: "Pendapatan",
    deskripsi: "Pendapatan bruto per sumber/unit/penjamin/tanggal & penerimaan kas per metode bayar.",
    icon: Wallet,
    kategori: "Keuangan",
    filters: [{ type: "group", options: [{ value: "sumber", label: "Per sumber" }, { value: "unit", label: "Per unit" }, { value: "penjamin", label: "Per penjamin" }, { value: "tanggal", label: "Per tanggal" }] }],
  },
  {
    key: "waktu-tunggu-obat",
    nama: "Waktu Tunggu Obat",
    deskripsi: "Capaian SPM farmasi: racikan ≤ 60 menit & non-racikan ≤ 30 menit, per depo/tanggal/bulan (Kepmenkes 129/2008).",
    icon: Clock,
    kategori: "Farmasi",
    filters: [{ type: "group", options: [{ value: "depo", label: "Per depo" }, { value: "tanggal", label: "Per tanggal" }, { value: "bulan", label: "Per bulan" }] }, { type: "unit", jenis: "FARMASI" }, { type: "jenis" }],
  },
  { key: "kekosongan-obat", nama: "Kekosongan Obat", deskripsi: "Obat tidak/sebagian terlayani karena ketersediaan, beli di luar, dan penggantian biaya pasien JKN.", icon: PackageX, kategori: "Farmasi", filters: [{ type: "unit", jenis: "FARMASI" }] },
  { key: "obat", nama: "Pemakaian Obat", deskripsi: "Jumlah obat & BMHP keluar melalui resep dan pemakaian BMHP per depo (dikurangi retur).", icon: Pill, kategori: "Farmasi", filters: [{ type: "unit", jenis: "FARMASI" }] },
  {
    key: "pembayaran",
    nama: "Penerimaan Kasir",
    deskripsi: "Jumlah transaksi & uang diterima per metode bayar, per kasir, atau per tanggal (termasuk pembatalan).",
    icon: Banknote,
    kategori: "Kasir",
    filters: [{ type: "group", options: [{ value: "metode", label: "Per metode bayar" }, { value: "kasir", label: "Per kasir" }, { value: "tanggal", label: "Per tanggal" }] }],
  },
  // ---- Laporan tambahan (paritas SIMRS lama) ----
  {
    key: "penunjang",
    nama: "Pemeriksaan Penunjang",
    deskripsi: "Jumlah pemeriksaan lab & radiologi per pemeriksaan, dokter pengirim, unit asal, atau tanggal — beserta nilainya.",
    icon: FlaskConical,
    kategori: "Penunjang",
    filters: [{ type: "group", options: [{ value: "pemeriksaan", label: "Per pemeriksaan" }, { value: "dokter", label: "Per dokter pengirim" }, { value: "unit", label: "Per unit asal" }, { value: "tanggal", label: "Per tanggal" }] }],
  },
  { key: "obat-retur", nama: "Retur Obat", deskripsi: "Obat yang dikembalikan pasien/ruangan ke depo beserta nilainya.", icon: Undo2, kategori: "Farmasi", filters: [{ type: "unit", jenis: "FARMASI" }] },
  { key: "obat-expired-rusak", nama: "Obat Kedaluwarsa & Rusak", deskripsi: "Pemusnahan / penyesuaian stok karena kedaluwarsa atau rusak, beserta nilai kerugian.", icon: PackageX, kategori: "Farmasi", filters: [{ type: "unit", jenis: "FARMASI" }] },
  { key: "rekap-dokter", nama: "Rekap Kinerja Dokter", deskripsi: "Jumlah kunjungan (RJ/IGD/RI), pasien, tindakan, dan jasa medis per dokter.", icon: Stethoscope, kategori: "Pelayanan", filters: [] },
  { key: "kamar-detail", nama: "Pemakaian Kamar", deskripsi: "Hari rawat, jumlah pasien, BOR, dan pendapatan per kamar.", icon: BedSingle, kategori: "Rekam Medis", filters: [{ type: "unit", jenis: ["RAWAT_INAP", "ICU"] }] },
  { key: "pasien-pulang-ri", nama: "Pasien Pulang Rawat Inap", deskripsi: "Daftar pasien pulang beserta cara pulang, lama dirawat, dan diagnosis utama.", icon: DoorOpen, kategori: "Rekam Medis", filters: [{ type: "unit", jenis: ["RAWAT_INAP", "ICU"] }] },
  { key: "no-rm", nama: "Register Nomor RM", deskripsi: "Nomor rekam medis yang diterbitkan dalam periode (kontrol penomoran & duplikasi).", icon: Hash, kategori: "Rekam Medis", filters: [] },
  {
    key: "kunjungan-wilayah",
    nama: "Kunjungan per Wilayah",
    deskripsi: "Sebaran kunjungan pasien per kabupaten/kota atau kecamatan domisili.",
    icon: MapPin,
    kategori: "Pelayanan",
    filters: [{ type: "group", options: [{ value: "kabupaten", label: "Per kabupaten/kota" }, { value: "kecamatan", label: "Per kecamatan" }] }, { type: "jenis" }],
  },
];
