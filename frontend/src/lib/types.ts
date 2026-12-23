/**
 * TIPE DATA BERSAMA — cerminan struktur tabel backend (database/migrations).
 * Jika kolom di backend bertambah, tambahkan juga di sini agar editor
 * membantu mendeteksi kesalahan ketik sejak awal.
 */

export type ID = number;
export type JenisKunjungan = "RJ" | "IGD" | "RI";
export type StatusKunjungan = "TERDAFTAR" | "MENUNGGU" | "TRIASE" | "DILAYANI" | "SELESAI" | "BATAL";
export type JenisKelamin = "L" | "P";

export type Option<V = string | number> = { value: V; label: string; [key: string]: unknown };

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export type CurrentUser = {
  id: ID;
  username: string;
  nama: string;
  email: string | null;
  nakesId: ID | null;
  nakesProfesi: string | null;
  unitIds: ID[] | null;
  atasanId?: ID | null;
  fotoPath?: string | null;
  /** level: 100 Super Admin · 80 Admin RS · 60 Kepala Unit · 40 Staf · 20 Terbatas */
  peran: { id: ID; kode: string; nama: string; level: number };
  izin: string[];
  /** Menu efektif dari server (sudah disaring izin, menu peran & menu yang disembunyikan). */
  menu: MenuGroup[];
};

export type MenuItem = { kode: string; label: string; ikon: string | null; href: string; kata_kunci?: string | null; eksternal?: boolean };
export type MenuGroup = { kode: string; label: string; items: MenuItem[] };

// ---------------------------------------------------------------------------
// Pengaturan / branding
// ---------------------------------------------------------------------------
export type RumahSakit = {
  nama: string;
  nama_singkat: string;
  kode_rs: string;
  kelas: string;
  alamat: string;
  kota: string;
  provinsi: string;
  kode_pos: string;
  telepon: string;
  email: string;
  website: string;
  direktur: string;
  no_induk_direktur: string;
  pemilik: string;
  kode_ppk_bpjs?: string;
  jenis_rs?: "UMUM" | "KHUSUS";
  npwp?: string;
  no_izin_operasional?: string;
};

/** Identitas aplikasi — diatur Super Admin. */
export type Aplikasi = {
  nama_aplikasi: string;
  judul_tab: string;
  favicon_url: string;
  ikon_aplikasi_url: string;
  teks_footer: string;
  mode_pemeliharaan: boolean;
  pesan_pemeliharaan: string;
  pengumuman: string;
};

export type Keamanan = {
  password_min: number;
  logout_idle_menit: number;
  maks_gagal_login: number;
  kunci_menit: number;
  /** Level peran minimal yang WAJIB memakai verifikasi 2 langkah (0 = tidak diwajibkan). */
  wajib_2fa_level?: number;
  /** Petugas farmasi tanpa depo penugasan: TOLAK (bawaan) atau SEMUA (masa transisi). */
  depo_tanpa_penugasan?: "TOLAK" | "SEMUA";
  /** Alamat IP / CIDR yang diizinkan untuk akun level ≥ admin_ip_level (kosong = tidak dibatasi). */
  admin_ip_izin?: string[];
  admin_ip_level?: number;
  /** Deteksi anomali akses rekam medis (SATUSEHAT Security Assessment). */
  anomali_aktif?: boolean;
  anomali_pasien_per_jam?: number;
  anomali_cetak_per_jam?: number;
  anomali_btg_per_hari?: number;
};

export type Branding = {
  logo_url: string;
  logo_dark_url: string;
  warna_utama: string;
  warna_aksen: string;
  warna_sidebar: "terang" | "gelap" | "warna";
  font: "Plus Jakarta Sans" | "Inter" | "Poppins" | "Nunito" | "Manrope";
  radius: "kecil" | "sedang" | "besar";
  tema_default: "terang" | "gelap" | "sistem";
  slogan: string;
  gambar_login_url: string;
};

export type Dokumen = {
  warna_kop: string;
  tampilkan_logo: boolean;
  logo_kanan_url: string;
  baris_kop_1: string;
  baris_kop_2: string;
  teks_footer: string;
  ukuran_kertas: "A4" | "F4" | "Letter";
  font_dokumen: string;
  kota_ttd: string;
  tampilkan_qr: boolean;
};

export type Sistem = {
  panjang_no_rm: number;
  layanan_admin_rj: string;
  layanan_admin_igd: string;
  layanan_admin_ri: string;
  depo_rj_id: ID | null;
  depo_ri_id: ID | null;
  depo_igd_id: ID | null;
  batas_jam_rj: string;
  wajib_nik: boolean;
  /** Batas usia dewasa penanda tangan consent (18–21). */
  usia_dewasa_consent: number;
};

export type PublicSettings = { rumah_sakit: RumahSakit; branding: Branding; aplikasi: Aplikasi };
/** Metode masuk portal pasien yang diizinkan Super Admin (Konsol Sistem → Keamanan). */
export type PortalLogin = { password: boolean; wa: boolean; email: boolean };

export type AllSettings = PublicSettings & { dokumen: Dokumen; sistem: Sistem; keamanan: Keamanan; portal_login: PortalLogin };

// ---------------------------------------------------------------------------
// Pasien
// ---------------------------------------------------------------------------
export type Umur = { tahun: number; bulan: number; hari: number; teks: string };

export type PasienKontak = {
  id?: ID;
  nama: string;
  hubungan: string;
  nik?: string | null;
  no_hp?: string | null;
  alamat?: string | null;
  is_penanggung?: boolean | number;
};

export type Pasien = {
  id: ID;
  no_rm: string;
  nik: string | null;
  no_bpjs: string | null;
  ihs_number?: string | null;
  nama: string;
  jenis_kelamin: JenisKelamin;
  tempat_lahir: string | null;
  tanggal_lahir: string;
  golongan_darah: "A" | "B" | "AB" | "O" | "-";
  rhesus: "+" | "-" | "?";
  agama: string | null;
  pendidikan: string | null;
  pekerjaan: string | null;
  status_kawin: string | null;
  suku: string | null;
  bahasa: string | null;
  jenis_identitas_lain?: "PASPOR" | "KITAS" | "KITAP" | "LAINNYA" | null;
  no_identitas_lain?: string | null;
  telepon_rumah?: string | null;
  domisili_sama?: boolean | number;
  alamat_domisili?: string | null;
  rt_domisili?: string | null;
  rw_domisili?: string | null;
  kelurahan_domisili_kode?: string | null;
  kode_pos_domisili?: string | null;
  domisili_wilayah?: string | null;
  kewarganegaraan: string;
  nama_ibu: string | null;
  no_hp: string | null;
  email: string | null;
  alamat: string | null;
  rt: string | null;
  rw: string | null;
  kelurahan_kode: string | null;
  kode_pos: string | null;
  alergi: string | null;
  penjamin_id: ID | null;
  is_meninggal: number;
  catatan: string | null;
  created_at: string;
  umur: Umur;
  kunjungan_terakhir?: string | null;
  // hasil join (detail)
  penjamin_nama?: string | null;
  kelurahan_nama?: string | null;
  kecamatan_nama?: string | null;
  kabupaten_nama?: string | null;
  provinsi_nama?: string | null;
  agama_nama?: string | null;
  pekerjaan_nama?: string | null;
  pendidikan_nama?: string | null;
  status_kawin_nama?: string | null;
  kontak?: PasienKontak[];
};

// ---------------------------------------------------------------------------
// Kunjungan
// ---------------------------------------------------------------------------
export type Kunjungan = {
  id: ID;
  no_registrasi: string;
  pasien_id: ID;
  jenis: JenisKunjungan;
  unit_id: ID;
  dokter_id: ID | null;
  penjamin_id: ID;
  kelas_id: ID | null;
  tempat_tidur_id: ID | null;
  kunjungan_asal_id: ID | null;
  status: StatusKunjungan;
  cara_masuk: string;
  no_sep: string | null;
  no_kartu: string | null;
  no_rujukan: string | null;
  is_pasien_baru: number;
  keluhan_utama: string | null;
  waktu_daftar: string;
  waktu_mulai: string | null;
  waktu_selesai: string | null;
  cara_pulang: string | null;
  keadaan_pulang: string | null;
  status_bayar: "BELUM" | "SEBAGIAN" | "LUNAS" | "DITANGGUNG";
  // join
  no_rm?: string;
  pasien_nama?: string;
  jenis_kelamin?: JenisKelamin;
  tanggal_lahir?: string;
  alergi?: string | null;
  unit_nama?: string;
  dokter_nama?: string | null;
  penjamin_nama?: string;
  penjamin_jenis?: string;
  kelas_nama?: string | null;
  bed_nama?: string | null;
  antrean_kode?: string | null;
  triase_level?: number | null;
};

// ---------------------------------------------------------------------------
// Form dinamis (form_template.skema) — lihat docs/FORM-DINAMIS.md
// ---------------------------------------------------------------------------
export type FormOption = string | { value: string; label: string; score?: number };
export type FormField = {
  key: string;
  label?: string;
  type: "text" | "textarea" | "number" | "date" | "time" | "datetime" | "select" | "radio" | "checkbox" | "scale" | "toggle" | "info";
  required?: boolean;
  span?: 1 | 2 | 3;
  options?: FormOption[];
  unit?: string;
  min?: number;
  max?: number;
  placeholder?: string;
  help?: string;
  showIf?: { field: string; equals?: string; in?: string[]; notEmpty?: boolean };
  /** Regex (string) untuk field teks, mis. "^\d{16}$" untuk NIK. */
  pattern?: string;
  patternMessage?: string;
  /** Tanggal/waktu kejadian — tidak boleh melebihi hari ini / sekarang. */
  notFuture?: boolean;
};
export type FormSection = {
  id: string;
  title: string;
  description?: string;
  columns?: 1 | 2 | 3;
  score?: { label: string; ranges: { min: number; max: number; label: string; tone: "success" | "warning" | "danger" }[] };
  fields: FormField[];
};
export type FormTemplate = {
  id: ID;
  kode: string;
  nama: string;
  kategori: string;
  berlaku_untuk: JenisKunjungan[];
  skema: { sections: FormSection[] };
  versi: number;
  aktif: number;
};
