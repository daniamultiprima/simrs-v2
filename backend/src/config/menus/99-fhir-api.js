/**
 * Menu Klien API FHIR (grup Sistem) — lapisan FHIR R4 internal baca-saja untuk
 * integrasi mesin-ke-mesin (SEB 2431/2026: API M2M berbasis FHIR). Backlog P2-19.
 */
export default [
  {
    kode: 'fhir-api',
    induk: 'grp.sistem',
    label: 'Klien API FHIR',
    ikon: 'link-2',
    href: '/sistem/fhir-api',
    izin: ['fhir_api.lihat', 'fhir_api.kelola'],
    urutan: 30,
    kata_kunci: 'fhir r4 api m2m oauth client credentials token interoperabilitas patient encounter composition documentreference',
  },
];
