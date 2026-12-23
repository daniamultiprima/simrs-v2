/** Registri dokumen cetak — KIA MATERNAL (ANC & nifas). Migrasi 805, modules/kia-maternal. */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'buku-kia',
      nama: 'Lembar Buku KIA — Pemeriksaan Ibu Hamil & Nifas',
      rute: ['/cetak/buku-kia/[id]'],
      judul: 'CATATAN KESEHATAN IBU HAMIL & NIFAS',
      ttd: ['Bidan / Dokter Pemeriksa'],
      bagian: [
        { kode: 'kspr', label: 'Skor Poedji Rochjati' },
        { kode: 'sepuluh_t', label: 'Kelengkapan 10T' },
        { kode: 'nifas', label: 'Kunjungan nifas KF1–KF4' },
      ],
      catatan: 'Per kehamilan (kia_kehamilan.id): identitas, G-P-A, HPHT/HPL, KSPR, tabel ANC K1–Kn (10T), cakupan per trimester, kunjungan nifas. Dasar Permenkes 21/2021 Ps. 13 & 21 (dicatat di Buku KIA, kohort & RM).',
    },
  ],
};
