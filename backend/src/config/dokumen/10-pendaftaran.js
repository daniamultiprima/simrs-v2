/**
 * Registri dokumen cetak — PENDAFTARAN, ANTREAN, & IDENTITAS PASIEN (struk, kartu, gelang, label).
 * Skema entri: lihat config/dokumen/index.js.
 */
export default {
  kategori: 'Pendaftaran & Identitas Pasien',
  dokumen: [
    {
      kode: 'tiket-antrean',
      nama: 'Tiket Antrean (cetak ulang)',
      rute: ['/cetak/tiket-antrean/[id]'],
      komponen: 'NarrowPrint',
      kertas: 'THERMAL_80',
      catatan: 'Struk 80 mm. Tiket dari anjungan (kiosk) publik memakai ukuran bawaannya sendiri.',
    },
    {
      kode: 'bukti-daftar',
      nama: 'Bukti Pendaftaran',
      rute: ['/cetak/bukti-daftar/[id]'],
      komponen: 'NarrowPrint',
      kertas: 'THERMAL_80',
      bagian: [
        { kode: 'antrean', label: 'Nomor antrean poli' },
        { kode: 'barcode', label: 'Barcode No. registrasi' },
        { kode: 'pesan', label: 'Pesan di kaki struk' },
      ],
    },
    {
      kode: 'kartu-pasien',
      nama: 'Kartu Berobat Pasien',
      rute: ['/cetak/kartu-pasien/[id]'],
      komponen: 'NarrowPrint',
      kertas: 'KARTU_CR80',
      bagian: [
        { kode: 'barcode', label: 'Barcode No. RM' },
        { kode: 'qr', label: 'QR No. RM' },
        { kode: 'pesan', label: 'Teks "Bawa kartu ini setiap berobat"' },
      ],
    },
    {
      kode: 'gelang',
      nama: 'Gelang Identitas Pasien',
      rute: ['/cetak/gelang/[id]'],
      komponen: 'NarrowPrint',
      kertas: 'GELANG_DEWASA',
      catatan: 'Ukuran berlaku untuk gelang dewasa/anak; gelang bayi (< 1 th) tetap 180 × 22 mm.',
      bagian: [
        { kode: 'barcode', label: 'Barcode No. RM' },
        { kode: 'qr', label: 'QR No. RM' },
        { kode: 'nama_rs', label: 'Nama RS di gelang' },
      ],
    },
    {
      kode: 'label-pasien',
      nama: 'Label / Stiker Identitas Pasien',
      rute: ['/cetak/label-pasien/[id]'],
      komponen: 'NarrowPrint',
      kertas: 'LABEL_50x25',
      label: { jumlah: 6, maks: 90 },
      catatan: 'Mode lembar A4 3×10 (?ukuran=a4) tetap memakai tata letak A4-nya sendiri.',
    },
    {
      kode: 'tracer-rm',
      nama: 'Tracer Berkas Rekam Medis',
      rute: ['/cetak/tracer-rm/[id]'],
      kertas: 'A6',
      judul: 'TRACER BERKAS REKAM MEDIS',
    },
  ],
};
