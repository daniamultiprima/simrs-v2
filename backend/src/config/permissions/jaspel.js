/**
 * Izin Jasa Pelayanan berbasis aturan (remunerasi — indeks/poin/tim), modul modules/jaspel.
 *  jaspel.lihat   lihat aturan, indeks pegawai, simulasi & hasil distribusi (data penghasilan — rahasia)
 *  jaspel.kelola  ubah faktor/aturan/indeks pegawai, tetapkan & batalkan distribusi ke periode gaji
 * Peran bawaan: SDM (lihat+kelola), Keuangan & Manajemen (lihat). Bukan peran pelayanan → tidak
 * ditambahkan ke ADMIN (akun SDM/Keuangan dikelola Super Admin — KEAMANAN.md §2.2a).
 */
export default {
  jaspel: { label: 'Jasa Pelayanan (Remunerasi)', grup: 'SDM', aksi: ['lihat', 'kelola'] },
};
