/** Registri dokumen cetak — ASI PERAH (N3-14, paket G2). Migrasi 748. */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'label-asi',
      nama: 'Label Kantong ASI Perah',
      rute: ['/cetak/label-asi/[id]'],
      kertas: 'LABEL_60x40',
      kop: false,
      judul: 'LABEL ASI PERAH',
      catatan: 'Barcode Code128 + QR berisi No. label (dipindai saat pemberian bersama gelang bayi). Memuat bayi, ibu, waktu perah, volume, kondisi simpan & kedaluwarsa.',
    },
  ],
};
