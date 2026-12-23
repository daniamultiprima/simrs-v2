/** Registri dokumen cetak — lembar transfer rujukan (modules/rujukan, migrasi 818) & transkrip chat telemedisin (migrasi 820). */
export default {
  kategori: 'Rekam Medis & Pelayanan',
  dokumen: [
    {
      kode: 'rujukan-transfer',
      nama: 'Lembar Transfer Pasien & Persetujuan Rujukan',
      rute: ['/cetak/rujukan/[id]/transfer'],
      judul: 'LEMBAR TRANSFER PASIEN & PERSETUJUAN RUJUKAN',
      ttd: ['Petugas yang menyerahkan', 'Petugas pendamping', 'Pasien / Keluarga'],
      catatan: 'Kondisi saat dirujuk (TTV, stabil/tidak, stabilisasi), transportasi & pendamping, petugas RS tujuan yang dihubungi, persetujuan rujukan (PMK 290/2008; gawat darurat boleh tanpa persetujuan dengan catatan RM), serah terima selama transport.',
    },
    {
      kode: 'tele-chat',
      nama: 'Transkrip Telekonsultasi Chat',
      rute: ['/cetak/tele-chat/[kunjunganId]'],
      judul: 'TRANSKRIP TELEKONSULTASI (CHAT)',
      ttd: ['Dokter'],
      catatan: 'Riwayat percakapan chat dokter–pasien per kunjungan telekonsultasi beserta daftar lampiran (bagian rekam medis, PMK 24/2022).',
    },
  ],
};
