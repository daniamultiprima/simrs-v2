/**
 * Izin Grup RS / federasi multi-RS (modules/grup-rs, N3-04).
 *   lihat    dashboard KPI grup & status sinkron (hub) / status keanggotaan (anggota).
 *            Angka rupiah tetap mensyaratkan laporan.keuangan.
 *   kelola   konfigurasi peran instalasi (hub/anggota), registrasi anggota, rotasi/terbit ulang/cabut
 *            kunci M2M, pemetaan peran SSO, log M2M. Bawaan: hanya Super Admin.
 *   master   hub: menyusun & menerbitkan paket master; anggota: meninjau & menerapkan paket
 *            (tetap memerlukan master.kelola / pengaturan.ubah sesuai jenis master).
 *   rujukan  rujukan internal grup (tetap memerlukan rujukan.lihat / rujukan.kelola).
 *   sso      membuka RS anggota tanpa login ulang (SSO grup, di hub).
 */
export default {
  grup_rs: { label: 'Grup RS (multi-RS federasi)', grup: 'Manajemen', aksi: ['lihat', 'kelola', 'master', 'rujukan', 'sso'] },
};
