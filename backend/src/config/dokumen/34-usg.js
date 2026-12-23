/** Registri dokumen cetak — LAPORAN HASIL USG (modules/usg, migrasi 819). */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'usg',
      nama: 'Laporan Hasil USG (Obstetri / Ginekologi / Abdomen)',
      rute: ['/cetak/usg/[id]'],
      judul: 'LAPORAN HASIL PEMERIKSAAN ULTRASONOGRAFI (USG)',
      ttd: ['Dokter Pemeriksa USG'],
      bagian: [
        { kode: 'biometri', label: 'Tabel biometri & persentil janin' },
        { kode: 'temuan', label: 'Daftar temuan/peringatan otomatis' },
        { kode: 'gambar', label: 'Gambar USG terpilih' },
        { kode: 'referensi', label: 'Catatan rumus & referensi', bawaan: false },
      ],
      catatan: 'Per laporan usg_pemeriksaan.id: identitas, data pemeriksaan, hasil terstruktur per jenis (biometri + UK/HPL/TBJ/persentil untuk obstetri), temuan, kesimpulan & saran, gambar terpilih, tanda tangan dokter (FINAL). Draf tercetak dengan tanda air "DRAF".',
    },
  ],
};
