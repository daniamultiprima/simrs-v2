/**
 * Izin modul Retensi & Pemusnahan Rekam Medis + Peminjaman Berkas RM.
 *   retensi_rm.lihat     : daftar jatuh tempo, usulan, berita acara
 *   retensi_rm.kelola    : aturan retensi, pelestarian, buat & ajukan usulan, inaktifkan berkas
 *   retensi_rm.setujui   : menyetujui / menolak usulan (berjenjang: bukan pembuat usulan)
 *   retensi_rm.musnahkan : melaksanakan pemusnahan & menerbitkan berita acara
 *   berkas_rm.lihat/kelola : register berkas fisik, pinjam & kembali (tracer)
 */
export default {
  retensi_rm: { label: 'Retensi & Pemusnahan RM', grup: 'Rekam Medis', aksi: ['lihat', 'kelola', 'setujui', 'musnahkan'] },
  berkas_rm: { label: 'Peminjaman Berkas RM', grup: 'Rekam Medis', aksi: ['lihat', 'kelola'] },
};
