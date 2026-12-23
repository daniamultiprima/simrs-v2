/**
 * KATALOG KERTAS, FONT, & PLACEHOLDER — dipakai registri Format Dokumen & Ekspor.
 *
 * jenis:
 *   lembar   : kertas lembaran (A4, F4, A5, ...) → @page berukuran tetap, banyak halaman
 *   gulungan : struk/thermal roll (58 / 80 mm) → tinggi = tinggi isi (diukur saat cetak)
 *   label    : media berukuran tetap kecil (kartu, gelang, stiker) → satu label per halaman
 *
 * Ukuran dalam milimeter (potret: lebar < tinggi). KUSTOM memakai kustom_lebar × kustom_tinggi
 * (tinggi 0 = gulungan).
 */
export const KERTAS = {
  A4: { nama: 'A4 (210 × 297 mm)', lebar: 210, tinggi: 297, jenis: 'lembar' },
  F4: { nama: 'F4 / Folio (215 × 330 mm)', lebar: 215, tinggi: 330, jenis: 'lembar' },
  LETTER: { nama: 'Letter (216 × 279 mm)', lebar: 216, tinggi: 279, jenis: 'lembar' },
  LEGAL: { nama: 'Legal (216 × 356 mm)', lebar: 216, tinggi: 356, jenis: 'lembar' },
  A5: { nama: 'A5 (148 × 210 mm)', lebar: 148, tinggi: 210, jenis: 'lembar' },
  A6: { nama: 'A6 (105 × 148 mm)', lebar: 105, tinggi: 148, jenis: 'lembar' },
  B5: { nama: 'B5 (176 × 250 mm)', lebar: 176, tinggi: 250, jenis: 'lembar' },
  THERMAL_58: { nama: 'Struk thermal 58 mm', lebar: 58, tinggi: 0, jenis: 'gulungan' },
  THERMAL_80: { nama: 'Struk thermal 80 mm', lebar: 80, tinggi: 0, jenis: 'gulungan' },
  KARTU_CR80: { nama: 'Kartu CR80 / KTP (86 × 54 mm)', lebar: 86, tinggi: 54, jenis: 'label' },
  GELANG_DEWASA: { nama: 'Gelang dewasa (250 × 28 mm)', lebar: 250, tinggi: 28, jenis: 'label' },
  GELANG_ANAK: { nama: 'Gelang anak (200 × 25 mm)', lebar: 200, tinggi: 25, jenis: 'label' },
  GELANG_BAYI: { nama: 'Gelang bayi (180 × 22 mm)', lebar: 180, tinggi: 22, jenis: 'label' },
  LABEL_33x15: { nama: 'Stiker 33 × 15 mm', lebar: 33, tinggi: 15, jenis: 'label' },
  LABEL_38x25: { nama: 'Stiker 38 × 25 mm', lebar: 38, tinggi: 25, jenis: 'label' },
  LABEL_50x25: { nama: 'Stiker 50 × 25 mm', lebar: 50, tinggi: 25, jenis: 'label' },
  LABEL_50x30: { nama: 'Stiker 50 × 30 mm', lebar: 50, tinggi: 30, jenis: 'label' },
  LABEL_60x40: { nama: 'Stiker 60 × 40 mm', lebar: 60, tinggi: 40, jenis: 'label' },
  LABEL_100x50: { nama: 'Stiker 100 × 50 mm', lebar: 100, tinggi: 50, jenis: 'label' },
  LABEL_100x150: { nama: 'Stiker 100 × 150 mm', lebar: 100, tinggi: 150, jenis: 'label' },
  KUSTOM: { nama: 'Ukuran kustom', lebar: 0, tinggi: 0, jenis: 'kustom' },
};
export const KODE_KERTAS = Object.keys(KERTAS);

/** Nilai `ukuran_kertas` di Pengaturan → Dokumen (global) → kode katalog. */
export const KERTAS_GLOBAL = { A4: 'A4', F4: 'F4', Letter: 'LETTER' };

/**
 * Font dokumen. Font sistem umum (Arial, Times, Courier, Tahoma, Verdana, Georgia, Calibri)
 * dipakai apa adanya oleh browser saat mencetak; Plus Jakarta Sans & Inter dimuat aplikasi.
 * '' = bawaan (dokumen lembar: font global Pengaturan → Dokumen; struk/label: font aplikasi).
 */
export const FONT_DOKUMEN = ['', 'Arial', 'Times New Roman', 'Plus Jakarta Sans', 'Inter', 'Calibri', 'Tahoma', 'Verdana', 'Georgia', 'Courier New'];

/** Placeholder teks kop/kaki dokumen (diganti saat cetak di browser). */
export const PLACEHOLDER_DOKUMEN = {
  '{nama_rs}': 'Nama rumah sakit',
  '{nama_singkat_rs}': 'Nama singkat RS',
  '{alamat_rs}': 'Alamat RS',
  '{kota_rs}': 'Kota RS',
  '{telepon_rs}': 'Telepon RS',
  '{kode_rs}': 'Kode RS Kemenkes',
  '{direktur}': 'Nama direktur',
  '{judul}': 'Judul dokumen',
  '{nomor}': 'Nomor dokumen',
  '{tanggal}': 'Tanggal cetak (3 November 2026)',
  '{jam}': 'Jam cetak (08.30)',
  '{petugas}': 'Nama pengguna yang mencetak',
};

/** Placeholder nama berkas & baris kepala ekspor. */
export const PLACEHOLDER_EKSPOR = {
  '{berkas}': 'Nama berkas bawaan (mis. pasien-2026-11-04 / laporan-kunjungan-2026-11-01-sd-2026-11-30)',
  '{modul}': 'Kode modul / dataset (mis. pasien)',
  '{judul}': 'Judul laporan',
  '{tanggal}': 'Tanggal ekspor YYYY-MM-DD',
  '{tanggal_id}': 'Tanggal ekspor DD-MM-YYYY',
  '{jam}': 'Jam ekspor HHmm',
  '{periode}': 'Periode filter (dari_sd_sampai) bila ada',
  '{kode_rs}': 'Kode RS Kemenkes',
  '{rs}': 'Nama singkat RS',
  '{pengguna}': 'Username pengekspor',
};

/** Format sel Excel (kode format angka OOXML). Penampil Excel memakai pemisah ribuan/desimal sesuai lokal (id-ID: 1.234,5). */
export const FORMAT_TANGGAL = {
  'dd-mm-yyyy': 'dd-mm-yyyy',
  'dd/mm/yyyy': 'dd/mm/yyyy',
  'yyyy-mm-dd': 'yyyy-mm-dd',
  'd mmmm yyyy': '[$-421]d mmmm yyyy', // nama bulan Bahasa Indonesia (LCID 0421)
  'd mmm yyyy': '[$-421]d mmm yyyy',
};
export const FORMAT_ANGKA = { '#,##0.##': '#,##0.##', '#,##0': '#,##0', '#,##0.00': '#,##0.00', '0.##': '0.##' };
export const FORMAT_RUPIAH = {
  'Rp #,##0': '"Rp"#,##0;[Red]-"Rp"#,##0',
  'Rp #,##0.00': '"Rp"#,##0.00;[Red]-"Rp"#,##0.00',
  '#,##0': '#,##0;[Red]-#,##0',
  '#,##0.00': '#,##0.00;[Red]-#,##0.00',
};
