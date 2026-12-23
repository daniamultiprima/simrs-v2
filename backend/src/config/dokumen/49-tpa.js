/** Registri dokumen cetak — BRIDGING TPA / ASURANSI SWASTA (N3-05, migrasi 745). */
export default {
  kategori: 'Keuangan & Administrasi',
  dokumen: [
    {
      kode: 'tpa-kasus',
      nama: 'Ringkasan Penjaminan TPA (GL/LOG awal, tambahan, LOG final, klaim)',
      rute: ['/cetak/tpa-kasus/[id]'],
      judul: 'RINGKASAN PENJAMINAN TPA / ASURANSI',
      ttd: ['Petugas Admisi / Kasir', 'Pasien / Keluarga'],
      catatan: 'Nilai GL/LOG sesuai keputusan TPA; angka tagihan, tanggungan penjamin & bagian pasien mengikuti kontrak penjamin (termasuk risk sharing POJK 36/2025 bila berlaku).',
    },
  ],
};
