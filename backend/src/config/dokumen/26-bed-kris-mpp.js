/** Registri dokumen cetak — KEPATUHAN KRIS (P1-07) & MANAJER PELAYANAN PASIEN (P1-08). Migrasi 630, 632. */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'kris-penilaian',
      nama: 'Lembar Penilaian 12 Kriteria KRIS per Kamar',
      rute: ['/cetak/kris-penilaian/[id]'],
      judul: 'LEMBAR PENILAIAN KELAS RAWAT INAP STANDAR (KRIS)',
      ttd: ['Kepala Ruang', 'Ketua Tim Penilai'],
      catatan: 'Hasil per butir (Perpres 59/2024 Ps. 46A), skor, kesimpulan, dan daftar bukti foto terlampir.',
    },
    {
      kode: 'mpp-formulir',
      nama: 'Formulir A & B Manajer Pelayanan Pasien (MPP)',
      rute: ['/cetak/mpp/[id]'],
      judul: 'FORMULIR MANAJER PELAYANAN PASIEN (MPP)',
      ttd: ['Dokter Penanggung Jawab Pelayanan', 'Manajer Pelayanan Pasien'],
      bagian: [
        { kode: 'formulir-a', label: 'Formulir A — evaluasi awal (skrining, asesmen, masalah, perencanaan)' },
        { kode: 'formulir-b', label: 'Formulir B — catatan implementasi' },
      ],
    },
  ],
};
