/**
 * Registri dokumen cetak — N3-18 (paket G3): dokumen BAHASA INGGRIS untuk pasien WNA, dicetak bila
 * diminta pasien. Data sama dengan versi Indonesia (/rme/kunjungan/:id/resume, /surat/:id);
 * nama diagnosis/prosedur dari icd10.nama_en / icd9cm.nama_en (GET /cetak-inggris/icd).
 * Isian teks bebas dokter tetap seperti tercatat (Bahasa Indonesia) dan ditandai di dokumen.
 */
export default {
  kategori: 'Rekam Medis',
  dokumen: [
    {
      kode: 'resume-en',
      nama: 'Resume Medis — Bahasa Inggris (Medical Summary / Discharge Summary)',
      rute: ['/cetak/resume-en/[id]'],
      judul: 'MEDICAL SUMMARY',
      catatan: 'Untuk pasien WNA atas permintaan. Judul bawaan "DISCHARGE SUMMARY" untuk rawat inap, "MEDICAL SUMMARY" untuk rawat jalan/IGD. [id] = id kunjungan.',
      ttd: ['Attending Physician'],
      bagian: [
        { kode: 'tanda_vital', label: 'Vital signs' },
        { kode: 'penunjang', label: 'Investigations (laboratory & radiology)' },
        { kode: 'obat_dirawat', label: 'Medication during care' },
        { kode: 'obat_pulang', label: 'Discharge medication' },
        { kode: 'keadaan_pulang', label: 'Condition at discharge' },
      ],
    },
    {
      kode: 'surat-en',
      nama: 'Surat Keterangan Sehat — Bahasa Inggris (Medical Fitness Certificate)',
      rute: ['/cetak/surat-en/[id]'],
      judul: 'MEDICAL CERTIFICATE OF FITNESS',
      catatan: 'Hanya untuk surat jenis KET_SEHAT. [id] = id surat.',
      ttd: ['Examining Physician'],
    },
  ],
};
