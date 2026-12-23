/**
 * Izin paket C1 — Manajemen Fasilitas & Keselamatan (MFK), limbah B3 & vigilans alat kesehatan.
 * Digabung otomatis oleh src/config/permissions.js. Pemberian ke peran bawaan: migrasi 704 +
 * database/seeds/izin-peran/mfk.js.
 */
export default {
  mfk: { label: 'Dashboard MFK (Manajemen Fasilitas & Keselamatan)', grup: 'Mutu & Keselamatan', aksi: ['lihat'] },
  // lapor: semua petugas melaporkan kecelakaan kerja/tertusuk jarum (melihat laporannya sendiri) ·
  // lihat: melihat seluruh laporan (tanpa data pajanan rahasia) · kelola: tim K3RS/PPI — investigasi,
  // data pajanan & PEP (status HIV/HBV/HCV sumber), jadwal tindak lanjut, laporan bulanan Formulir 1.
  k3rs: { label: 'K3RS — Kecelakaan Kerja, Pajanan & PEP, PAK', grup: 'Mutu & Keselamatan', aksi: ['lapor', 'lihat', 'kelola'] },
  // korban: registrasi cepat korban massal saat kejadian bencana aktif (petugas IGD/pendaftaran).
  bencana: { label: 'Kesiapsiagaan Bencana RS (rencana, simulasi, korban massal)', grup: 'Mutu & Keselamatan', aksi: ['lihat', 'kelola', 'korban'] },
  // ajukan: unit/IPSRS mengajukan ICRA renovasi/konstruksi · setujui: Komite/Tim PPI.
  icra: { label: 'ICRA Renovasi & Konstruksi', grup: 'Mutu & Keselamatan', aksi: ['lihat', 'ajukan', 'setujui'] },
  // inventaris: kepala unit memperbarui inventaris B3 unitnya · kelola: master bahan & MSDS.
  b3: { label: 'Bahan Berbahaya & Beracun (inventaris, MSDS)', grup: 'Logistik & Aset', aksi: ['lihat', 'inventaris', 'kelola'] },
  // catat: petugas IPSRS mencatat inspeksi/uji · kelola: jadwal inspeksi.
  utilitas: { label: 'Utilitas RS (listrik, genset, air, gas medis)', grup: 'Logistik & Aset', aksi: ['lihat', 'catat', 'kelola'] },
  // catat: logbook timbulan harian · kelola: TPS, pihak ketiga, manifes/Festronik, pengeluaran, master.
  limbah_b3: { label: 'Limbah B3 (logbook, TPS, manifes, neraca SPEED)', grup: 'Logistik & Aset', aksi: ['lihat', 'catat', 'kelola'] },
  // lapor: petugas unit/IPSRS melaporkan KTD alkes · kelola: investigasi & ekspor e-Watch Alkes.
  vigilans_alkes: { label: 'Vigilans Alat Kesehatan (KTD Alkes, e-Watch)', grup: 'Logistik & Aset', aksi: ['lihat', 'lapor', 'kelola'] },
};
