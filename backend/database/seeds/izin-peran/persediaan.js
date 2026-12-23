/**
 * Izin persetujuan sesi stock opname & berita acara pemusnahan (migrasi 830) untuk peran bawaan — database BARU.
 * Database berjalan: 830_sesi_opname_pemusnahan.sql. Penyusun/pengaju tidak boleh menyetujui sendiri.
 */
export default {
  KEPALA_FARMASI: ['persediaan.setujui'],
  LOGISTIK: ['persediaan.setujui'],
};
