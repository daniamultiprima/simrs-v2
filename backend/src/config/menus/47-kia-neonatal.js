/**
 * Menu bayi baru lahir (migrasi 806) — worklist skrining BBL jatuh tempo/terlambat (KMK HK.01.07/MENKES/84/2026)
 * dan kunjungan neonatal KN1–KN3. Pencatatan per bayi ada di RME → tab KIA & KB (BblPanel). Grup Pelayanan.
 */
export default [
  {
    kode: 'kia-skrining-bbl',
    induk: 'grp.pelayanan',
    label: 'Skrining Bayi Baru Lahir',
    ikon: 'clipboard-check',
    href: '/kia/skrining-bbl',
    izin: ['rme.lihat'],
    urutan: 64,
    kata_kunci: 'skrining bayi baru lahir shk hipotiroid kongenital g6pd cah pjb pulse oximetry ikterus kramer rop kunjungan neonatal kn1 kn2 kn3 vitamin k hb0 imd perinatologi nicu',
  },
];
