/**
 * MENU SATUSEHAT LANJUTAN (paket B1):
 *  - Kepatuhan 5 modul wajib (Encounter, Condition, Medication, Specimen, ImagingStudy) + alarm — N1-05
 *  - Pemantauan ImagingStudy per ACSN (ServiceRequest, Modality Worklist, DICOM Router) — N1-04
 *  - Pasien tanpa NIK di MPI (WNA/paspor, tak dikenal) — N2-13
 */
export default [
  { kode: 'satusehat-kepatuhan', induk: 'grp.integrasi-nasional', label: 'Kepatuhan SATUSEHAT', ikon: 'shield-check', href: '/satusehat/kepatuhan', izin: ['satusehat.lihat'], urutan: 11, kata_kunci: 'se 971 lima modul wajib encounter condition medication specimen imagingstudy alarm kekurangan' },
  { kode: 'satusehat-imaging', induk: 'grp.integrasi-nasional', label: 'ImagingStudy (ACSN)', ikon: 'scan-line', href: '/satusehat/imaging', izin: ['satusehat.lihat', 'radiologi.lihat'], urutan: 12, kata_kunci: 'dicom router acsn accession servicerequest radiologi pacs mwl worklist' },
  { kode: 'satusehat-tanpa-nik', induk: 'grp.integrasi-nasional', label: 'Pasien tanpa NIK (MPI)', ikon: 'id-card', href: '/satusehat/pasien-tanpa-nik', izin: ['satusehat.lihat'], urutan: 13, kata_kunci: 'wna paspor kitas mr x tak dikenal ihs mpi' },
];
