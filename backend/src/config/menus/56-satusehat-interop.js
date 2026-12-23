/**
 * MENU SATUSEHAT INTEROPERABILITAS LANJUTAN (paket B3):
 *  - SATUSEHAT Lanjutan: status fase (SANDBOX), Kefarmasian (dokumen resep & NRN, N2-15), Klaim BPJS via
 *    SATUSEHAT (N2-16b), master faskes (Master Sarana Index), mapping KPTL
 *  - Rujukan masuk SATUSEHAT: kotak masuk tugas rujukan (terima / tolak / tunda) — N1-10
 *  TTE via SATUSEHAT (N2-16a) ada di halaman Tanda Tangan Elektronik (tab SATUSEHAT).
 */
export default [
  { kode: 'satusehat-interop', induk: 'grp.integrasi-nasional', label: 'SATUSEHAT Lanjutan', ikon: 'link-2', href: '/satusehat/interop', izin: ['satusehat_interop.lihat', 'satusehat_interop.klaim'], urutan: 14, kata_kunci: 'kefarmasian resep nasional nrn klaim bpjs chargeitem invoice account coverage eligibilitas sandbox master sarana index kptl' },
  { kode: 'rujukan-masuk-satusehat', induk: 'grp.integrasi-nasional', label: 'Rujukan Masuk SATUSEHAT', ikon: 'inbox', href: '/rujukan/masuk', izin: ['satusehat_interop.rujukan_masuk', 'rujukan.lihat'], urutan: 21, kata_kunci: 'rujukan masuk terima tolak tunda stabilisasi nomor rujukan nasional task' },
];
