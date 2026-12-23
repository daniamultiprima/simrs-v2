/**
 * Izin modul Logistik & Pengadaan serta Aset & Pemeliharaan Alat.
 * Digabung otomatis oleh src/config/permissions.js.
 */
export default {
  logistik: {
    label: 'Logistik & Pengadaan',
    grup: 'Logistik & Aset',
    // lihat: membaca semua data · minta: membuat PR/permintaan-unit · setujui: menyetujui PR/permintaan-unit (berjenjang)
    // beli: membuat & menerbitkan PO · terima: penerimaan & retur · gudang: stok, distribusi, opname · pemasok: master pemasok & barang umum
    aksi: ['lihat', 'minta', 'setujui', 'beli', 'terima', 'gudang', 'pemasok'],
  },
  persediaan: {
    label: 'Persediaan — opname & pemusnahan',
    grup: 'Logistik & Aset',
    // setujui: menyetujui sesi stock opname (selisih diterapkan ke stok & dijurnal) dan berita acara pemusnahan.
    // Pembuat/pengaju tidak boleh menyetujui sendiri. Menghitung/menyusun memakai farmasi.stok (depo) / logistik.gudang.
    aksi: ['setujui'],
  },
  alat: {
    label: 'Aset & Pemeliharaan Alat',
    grup: 'Logistik & Aset',
    // lihat: lihat inventaris & lapor kerusakan · kelola: data alat, pemeliharaan, kalibrasi, work order
    aksi: ['lihat', 'kelola'],
  },
};
