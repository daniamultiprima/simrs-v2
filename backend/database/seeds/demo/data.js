/**
 * KATALOG DATA DEMO — semua nama orang, perusahaan, asuransi & pemasok FIKTIF.
 * Nama obat generik, kode ICD-10 / ICD-9-CM / LOINC dan istilah Kemenkes adalah nyata.
 *
 * Penanda demo yang "alami":
 *   - catatan/keterangan berisi "[DEMO]" pada data transaksi & pasien,
 *   - NIK pasien demo memakai nomor urut 9001+ (4 digit terakhir),
 *   - No. kartu BPJS demo diawali 000999, nomor HP 0812-0000-xxxx,
 *   - kode/NIP pegawai demo diawali "DEMO-",
 *   - semua yang dibuat seeder tercatat di tabel _demo_data.
 */

export const PENANDA = '[DEMO]';

// -----------------------------------------------------------------------------
// UNIT tambahan (unit dasar dibuat seed.js & migrasi; di sini hanya yang belum ada)
// -----------------------------------------------------------------------------
export const UNIT_TAMBAHAN = [
  { kode: 'PSAR', nama: 'Poli Saraf', jenis: 'POLI', kode_bpjs: 'SAR', prefix_antrean: 'H', lokasi: 'Gedung Rawat Jalan Lt. 2' },
  { kode: 'RIANG', nama: 'Ruang Rawat Inap Anggrek (VIP)', jenis: 'RAWAT_INAP', lokasi: 'Gedung Rawat Inap Lt. 3' },
  { kode: 'GIZ', nama: 'Instalasi Gizi', jenis: 'GIZI', lokasi: 'Gedung Penunjang Lt. 1' },
  { kode: 'RM', nama: 'Instalasi Rekam Medis', jenis: 'LAINNYA', lokasi: 'Gedung Rawat Jalan Lt. 1' },
];

export const KAMAR_TAMBAHAN = [
  { kode: 'ANG-01', nama: 'Anggrek VIP 01', unit: 'RIANG', kelas: 'VIP', tarif: 1250000, bed: ['TT-A'] },
  { kode: 'ANG-02', nama: 'Anggrek VIP 02', unit: 'RIANG', kelas: 'VIP', tarif: 1250000, bed: ['TT-A'] },
];

// Status tempat tidur campuran (selain yang ditempati pasien demo).
export const STATUS_BED = [
  { kamar: 'MEL-03', bed: 'TT-D', status: 'RUSAK' },
  { kamar: 'MAW-02', bed: 'TT-B', status: 'DIBERSIHKAN' },
  { kamar: 'ANG-02', bed: 'TT-A', status: 'DIPESAN' },
];

// -----------------------------------------------------------------------------
// TENAGA KESEHATAN & PEGAWAI
// kode nakes D001–D004, P001, A001 sudah dibuat seed.js → dipakai ulang.
// -----------------------------------------------------------------------------
export const NAKES = [
  // Dokter
  { kode: 'D001', nama: 'Andi Pratama', gd: 'dr.', gb: null, profesi: 'DOKTER', spes: null, jk: 'L', unit: 'IGD', jabatan: 'DU', user: 'dr.andi', peran: 'DOKTER', lahir: '1988-02-11' },
  { kode: 'D002', nama: 'Siti Rahmawati', gd: 'dr.', gb: 'Sp.PD', profesi: 'DOKTER_SPESIALIS', spes: 'Penyakit Dalam', jk: 'P', unit: 'PINT', jabatan: 'DSP', user: 'dr.siti', peran: 'DOKTER', lahir: '1979-07-23' },
  { kode: 'D003', nama: 'Budi Santoso', gd: 'dr.', gb: 'Sp.A', profesi: 'DOKTER_SPESIALIS', spes: 'Anak', jk: 'L', unit: 'PANA', jabatan: 'DSP', user: 'dr.budi', peran: 'DOKTER', lahir: '1981-01-30' },
  { kode: 'D004', nama: 'Rina Wijaya', gd: 'dr.', gb: 'Sp.OG', profesi: 'DOKTER_SPESIALIS', spes: 'Obstetri & Ginekologi', jk: 'P', unit: 'POBG', jabatan: 'DSP', user: 'dr.rina', peran: 'DOKTER', lahir: '1983-10-05' },
  { kode: 'D005', nama: 'Yohanes Manurung', gd: 'dr.', gb: 'Sp.B', profesi: 'DOKTER_SPESIALIS', spes: 'Bedah Umum', jk: 'L', unit: 'PBED', jabatan: 'DSP', user: 'dr.yohanes', peran: 'DOKTER', lahir: '1977-04-17', sipHari: 25 },
  { kode: 'D006', nama: 'Ni Komang Sri Wahyuni', gd: 'drg.', gb: null, profesi: 'DOKTER_GIGI', spes: 'Gigi & Mulut', jk: 'P', unit: 'PGIG', jabatan: 'DU', user: 'drg.komang', peran: 'DOKTER', lahir: '1990-12-02' },
  { kode: 'D007', nama: 'Teuku Rizal Akbar', gd: 'dr.', gb: 'Sp.N', profesi: 'DOKTER_SPESIALIS', spes: 'Neurologi', jk: 'L', unit: 'PSAR', jabatan: 'DSP', user: 'dr.teuku', peran: 'DOKTER', lahir: '1982-06-09' },
  { kode: 'D008', nama: 'Steven Halim', gd: 'dr.', gb: 'Sp.An', profesi: 'DOKTER_SPESIALIS', spes: 'Anestesiologi & Terapi Intensif', jk: 'L', unit: 'OK1', jabatan: 'DSP', user: 'dr.steven', peran: 'DOKTER', lahir: '1980-09-14' },
  // Dokter Sp.Rad ber-peran RADIOLOGI: akun demo VALIDATOR ekspertise radiologi (rad.agus = radiografer, hanya draf).
  { kode: 'D009', nama: 'Nurul Fadhilah Syam', gd: 'dr.', gb: 'Sp.Rad', profesi: 'DOKTER_SPESIALIS', spes: 'Radiologi', jk: 'P', unit: 'RAD', jabatan: 'DSP', user: 'dr.nurul', peran: 'RADIOLOGI', lahir: '1985-03-21' },
  // Perawat (6)
  { kode: 'P001', nama: 'Dewi Lestari', gd: null, gb: 'S.Kep., Ns.', profesi: 'PERAWAT', jk: 'P', unit: 'RIMEL', jabatan: 'PRW', user: 'ns.dewi', peran: 'PERAWAT', lahir: '1992-05-19' },
  { kode: 'P002', nama: 'Ratna Sari Siregar', gd: null, gb: 'A.Md.Kep.', profesi: 'PERAWAT', jk: 'P', unit: 'IGD', jabatan: 'PRW', user: 'ns.ratna', peran: 'PERAWAT', lahir: '1995-08-01' },
  { kode: 'P003', nama: 'Imam Syahputra', gd: null, gb: 'S.Kep., Ns.', profesi: 'PERAWAT', jk: 'L', unit: 'IGD', jabatan: 'PRW', user: 'ns.imam', peran: 'PERAWAT', lahir: '1993-11-27' },
  { kode: 'P004', nama: 'Maria Fransiska Nainggolan', gd: null, gb: 'S.Kep., Ns.', profesi: 'PERAWAT', jk: 'P', unit: 'RIMEL', jabatan: 'PRW', user: 'ns.maria', peran: 'PERAWAT', lahir: '1991-02-14' },
  { kode: 'P005', nama: 'I Wayan Adi Saputra', gd: null, gb: 'A.Md.Kep.', profesi: 'PERAWAT', jk: 'L', unit: 'RIMEL', jabatan: 'PRW', user: 'ns.wayan', peran: 'PERAWAT', lahir: '1996-07-07', sipHari: 50 },
  { kode: 'P006', nama: 'Lusiana Tanjung', gd: null, gb: 'S.Kep., Ns.', profesi: 'PERAWAT', jk: 'P', unit: 'RIMEL', jabatan: 'KARU', user: 'karu.lusiana', peran: 'KEPALA_UNIT', lahir: '1984-04-03' },
  // Bidan (2)
  { kode: 'B001', nama: 'Wulandari Puspitasari', gd: null, gb: 'A.Md.Keb.', profesi: 'BIDAN', jk: 'P', unit: 'POBG', jabatan: 'BDN', user: 'bd.wulan', peran: 'PERAWAT', lahir: '1994-09-12' },
  { kode: 'B002', nama: 'Nurhayati Lubis', gd: null, gb: 'S.Tr.Keb.', profesi: 'BIDAN', jk: 'P', unit: 'POBG', jabatan: 'BDN', user: 'bd.nurhayati', peran: 'PERAWAT', lahir: '1989-01-25' },
  // Apoteker (2) + TTK
  { kode: 'A001', nama: 'Fajar Nugroho', gd: 'apt.', gb: 'S.Farm.', profesi: 'APOTEKER', jk: 'L', unit: 'FRJ', jabatan: 'APT', user: 'apt.fajar', peran: 'APOTEKER', lahir: '1990-03-08' },
  { kode: 'A002', nama: 'Meilani Gunawan', gd: 'apt.', gb: 'S.Farm.', profesi: 'APOTEKER', jk: 'P', unit: 'FRI', jabatan: 'APT', user: 'apt.meilani', peran: 'APOTEKER', lahir: '1993-12-19' },
  { kode: 'T001', nama: 'Dimas Ardiansyah', gd: null, gb: 'A.Md.Farm.', profesi: 'TTK', jk: 'L', unit: 'GDF', jabatan: 'TTK', user: 'ttk.dimas', peran: 'APOTEKER', lahir: '1997-06-30' },
  // Penunjang
  { kode: 'L001', nama: 'Rizky Amelia Putri', gd: null, gb: 'A.Md.AK.', profesi: 'ANALIS', jk: 'P', unit: 'LAB', jabatan: 'ATLM', user: 'lab.rizky', peran: 'LAB', lahir: '1996-10-10' },
  { kode: 'R001', nama: 'Agus Setiawan', gd: null, gb: 'A.Md.Rad.', profesi: 'RADIOGRAFER', jk: 'L', unit: 'RAD', jabatan: 'RADG', user: 'rad.agus', peran: 'RADIOLOGI', lahir: '1991-08-16' },
  { kode: 'G001', nama: 'Nur Aini Fitriyani', gd: null, gb: 'S.Gz.', profesi: 'NUTRISIONIS', jk: 'P', unit: 'GIZ', jabatan: 'NUTR', user: 'gizi.nuraini', peran: 'NUTRISIONIS', lahir: '1994-02-22' },
];

// Pegawai non-nakes (akun + data SDM)
export const PEGAWAI_LAIN = [
  { nip: 'DEMO-101', nama: 'Lina Marlina', jk: 'P', unit: 'KSR', jabatan: 'ADM', user: 'kasir.lina', peran: 'KASIR', lahir: '1995-04-11' },
  { nip: 'DEMO-102', nama: 'Yusuf Maulana', jk: 'L', unit: 'ADM', jabatan: 'ADM', user: 'daftar.yusuf', peran: 'PENDAFTARAN', lahir: '1998-01-03' },
  { nip: 'DEMO-103', nama: 'Maya Anggraini', gb: 'A.Md.RMIK.', jk: 'P', unit: 'RM', jabatan: 'ADM', user: 'koder.maya', peran: 'KODER', lahir: '1996-05-29' },
  { nip: 'DEMO-104', nama: 'Hendra Kurniawan', gb: 'S.E.', jk: 'L', unit: null, jabatan: 'ADM', user: 'keu.hendra', peran: 'KEUANGAN', lahir: '1987-11-08' },
  { nip: 'DEMO-105', nama: 'Bambang Sutrisno', jk: 'L', unit: 'GDU', jabatan: 'ADM', user: 'log.bambang', peran: 'LOGISTIK', lahir: '1983-07-15' },
  { nip: 'DEMO-106', nama: 'Sari Indah Permata', gb: 'S.K.M.', jk: 'P', unit: null, jabatan: 'ADM', user: 'mutu.sari', peran: 'KOMITE_MUTU', lahir: '1990-10-20' },
  { nip: 'DEMO-107', nama: 'Andreas Pangaribuan', gb: 'S.Psi.', jk: 'L', unit: null, jabatan: 'ADM', user: 'sdm.andreas', peran: 'SDM', lahir: '1988-03-02' },
];

export const JABATAN_TAMBAHAN = [
  { kode: 'TTK', nama: 'Tenaga Teknis Kefarmasian', jenis: 'FUNGSIONAL' },
  { kode: 'ATLM', nama: 'Ahli Teknologi Laboratorium Medik', jenis: 'FUNGSIONAL' },
  { kode: 'RADG', nama: 'Radiografer', jenis: 'FUNGSIONAL' },
  { kode: 'NUTR', nama: 'Nutrisionis', jenis: 'FUNGSIONAL' },
];

// Jadwal praktik poli (hari 1=Senin … 6=Sabtu). Jadwal dasar seed.js (D001–D004) dipakai ulang.
export const JADWAL_PRAKTIK = [
  { nakes: 'D005', unit: 'PBED', hari: [1, 3, 5], mulai: '10:00', selesai: '14:00' },
  { nakes: 'D006', unit: 'PGIG', hari: [1, 2, 3, 4, 5, 6], mulai: '08:00', selesai: '13:00' },
  { nakes: 'D007', unit: 'PSAR', hari: [2, 4], mulai: '13:00', selesai: '16:00' },
  { nakes: 'D002', unit: 'PINT', hari: [6], mulai: '08:00', selesai: '11:00' },
];

// Pola dinas 1 minggu (Senin..Minggu) per perawat — P=Pagi, S=Siang, M=Malam, N=Non-shift, OFF=Libur
export const POLA_DINAS = {
  P001: ['P', 'P', 'S', 'S', 'M', 'OFF', 'OFF'],
  P004: ['M', 'OFF', 'P', 'P', 'S', 'S', 'M'],
  P005: ['S', 'M', 'OFF', 'OFF', 'P', 'P', 'S'],
  P006: ['N', 'N', 'N', 'N', 'N', 'OFF', 'OFF'],
  P002: ['P', 'S', 'M', 'OFF', 'P', 'S', 'M'],
  P003: ['M', 'OFF', 'P', 'S', 'M', 'OFF', 'P'],
};

// -----------------------------------------------------------------------------
// PENJAMIN & KONTRAK (fiktif)
// -----------------------------------------------------------------------------
export const PENJAMIN_TAMBAHAN = [
  { kode: 'ASR-SEHAT', nama: 'PT Asuransi Sehat Sentosa', jenis: 'ASURANSI', no_kontrak: 'PKS/ASS/2026/014' },
  { kode: 'ASR-MITRA', nama: 'PT Asuransi Mitra Proteksi Nusantara', jenis: 'ASURANSI', no_kontrak: 'PKS/AMPN/2026/007' },
  { kode: 'PRS-AGRO', nama: 'PT Agro Lestari Makmur (Karyawan)', jenis: 'PERUSAHAAN', no_kontrak: 'PKS/ALM/2026/003' },
];

// -----------------------------------------------------------------------------
// OBAT (generik nyata). 8 pertama memakai kode dasar seed.js (diperkaya), sisanya baru.
// hb = harga beli, gol = golongan, kt = kelas terapi, ha = high alert
// batch: [ [kode batch, kedaluwarsa (hari dari hari ini; negatif = sudah lewat), qty] ]
// -----------------------------------------------------------------------------
export const OBAT = [
  { kode: 'OB001', nama: 'Paracetamol', generik: 'Paracetamol', bentuk: 'Tablet', kekuatan: '500 mg', satuan: 'Tablet', gol: 'BEBAS', hb: 150, kt: 'Analgesik-antipiretik', ven: 'E', min: 300, batch: [['PCT2504A', 540, 1000]] },
  { kode: 'OB002', nama: 'Amoxicillin', generik: 'Amoxicillin', bentuk: 'Kapsul', kekuatan: '500 mg', satuan: 'Kapsul', gol: 'KERAS', hb: 400, kt: 'Antibiotik penisilin', ven: 'V', min: 200, batch: [['AMX2502B', 35, 100], ['AMX2507C', 600, 400]] },
  { kode: 'OB003', nama: 'Omeprazole', generik: 'Omeprazole', bentuk: 'Kapsul', kekuatan: '20 mg', satuan: 'Kapsul', gol: 'KERAS', hb: 600, kt: 'Penghambat pompa proton', ven: 'E', min: 150, batch: [['OMZ2506A', 480, 300]] },
  { kode: 'OB004', nama: 'Amlodipine', generik: 'Amlodipine besilate', bentuk: 'Tablet', kekuatan: '5 mg', satuan: 'Tablet', gol: 'KERAS', hb: 300, kt: 'Antihipertensi CCB', ven: 'V', min: 300, kronis: true, batch: [['AML2505A', 420, 600], ['AML2509B', 700, 600]] },
  { kode: 'OB005', nama: 'Metformin', generik: 'Metformin HCl', bentuk: 'Tablet', kekuatan: '500 mg', satuan: 'Tablet', gol: 'KERAS', hb: 250, kt: 'Antidiabetik biguanid', ven: 'V', min: 500, kronis: true, batch: [['MTF2504A', 390, 1000]] },
  { kode: 'OB006', nama: 'Cetirizine', generik: 'Cetirizine HCl', bentuk: 'Tablet', kekuatan: '10 mg', satuan: 'Tablet', gol: 'BEBAS_TERBATAS', hb: 300, kt: 'Antihistamin', ven: 'N', min: 100, batch: [['CTZ2503A', 450, 200]] },
  { kode: 'OB007', nama: 'Ringer Laktat', generik: 'Ringer Laktat', bentuk: 'Infus', kekuatan: '500 mL', satuan: 'Kolf', gol: 'KERAS', hb: 9000, kt: 'Cairan elektrolit', ven: 'V', min: 100, batch: [['RL2506A', 600, 120]] },
  { kode: 'OB008', nama: 'Ondansetron', generik: 'Ondansetron HCl', bentuk: 'Injeksi', kekuatan: '4 mg/2 mL', satuan: 'Ampul', gol: 'KERAS', hb: 6000, kt: 'Antiemetik', ven: 'E', min: 50, batch: [['OND2505A', 300, 100]] },
  { kode: 'OB009', nama: 'Paracetamol Sirup', generik: 'Paracetamol', bentuk: 'Sirup', kekuatan: '120 mg/5 mL (60 mL)', satuan: 'Botol', gol: 'BEBAS', hb: 6500, kt: 'Analgesik-antipiretik', ven: 'E', min: 40, batch: [['PCS2501A', 40, 20], ['PCS2508B', 500, 60]] },
  { kode: 'OB010', nama: 'Amoxicillin Sirup Kering', generik: 'Amoxicillin', bentuk: 'Sirup kering', kekuatan: '125 mg/5 mL (60 mL)', satuan: 'Botol', gol: 'KERAS', hb: 9000, kt: 'Antibiotik penisilin', ven: 'V', min: 30, batch: [['AMS2506A', 360, 60]] },
  { kode: 'OB011', nama: 'Ceftriaxone', generik: 'Ceftriaxone sodium', bentuk: 'Injeksi', kekuatan: '1 g', satuan: 'Vial', gol: 'KERAS', hb: 12000, kt: 'Antibiotik sefalosporin', ven: 'V', min: 50, batch: [['CFX2507A', 540, 150]] },
  { kode: 'OB012', nama: 'Insulin Glargine', generik: 'Insulin glargine', bentuk: 'Injeksi pen', kekuatan: '100 IU/mL (3 mL)', satuan: 'Pen', gol: 'KERAS', hb: 95000, kt: 'Antidiabetik insulin', ven: 'V', min: 10, ha: true, kronis: true, batch: [['GLA2507A', 270, 30]] },
  { kode: 'OB013', nama: 'Morfin Sulfat', generik: 'Morphine sulfate', bentuk: 'Injeksi', kekuatan: '10 mg/mL', satuan: 'Ampul', gol: 'NARKOTIKA', hb: 18000, kt: 'Analgesik opioid', ven: 'V', min: 10, ha: true, batch: [['MRF2503A', 420, 20]] },
  { kode: 'OB014', nama: 'Diazepam', generik: 'Diazepam', bentuk: 'Tablet', kekuatan: '2 mg', satuan: 'Tablet', gol: 'PSIKOTROPIKA', hb: 350, kt: 'Ansiolitik benzodiazepin', ven: 'E', min: 50, batch: [['DZP2409X', -5, 40], ['DZP2508A', 640, 100]] },
  { kode: 'OB015', nama: 'Natrium Klorida 0,9%', generik: 'Sodium chloride', bentuk: 'Infus', kekuatan: '500 mL', satuan: 'Kolf', gol: 'KERAS', hb: 8500, kt: 'Cairan elektrolit', ven: 'V', min: 100, batch: [['NAC2506A', 600, 150]] },
  // Cadangan bila --obat > 15
  { kode: 'OB016', nama: 'Salbutamol', generik: 'Salbutamol sulfate', bentuk: 'Tablet', kekuatan: '2 mg', satuan: 'Tablet', gol: 'KERAS', hb: 120, kt: 'Bronkodilator agonis beta-2', ven: 'E', min: 100, batch: [['SLB2505A', 500, 300]] },
  { kode: 'OB017', nama: 'Captopril', generik: 'Captopril', bentuk: 'Tablet', kekuatan: '25 mg', satuan: 'Tablet', gol: 'KERAS', hb: 200, kt: 'Antihipertensi ACE inhibitor', ven: 'V', min: 200, kronis: true, batch: [['CPT2504A', 400, 500]] },
  { kode: 'OB018', nama: 'Asam Folat', generik: 'Folic acid', bentuk: 'Tablet', kekuatan: '1 mg', satuan: 'Tablet', gol: 'BEBAS_TERBATAS', hb: 100, kt: 'Vitamin', ven: 'E', min: 200, batch: [['FOL2506A', 600, 500]] },
  { kode: 'OB019', nama: 'Glimepiride', generik: 'Glimepiride', bentuk: 'Tablet', kekuatan: '2 mg', satuan: 'Tablet', gol: 'KERAS', hb: 450, kt: 'Antidiabetik sulfonilurea', ven: 'V', min: 200, kronis: true, batch: [['GLM2505A', 500, 300]] },
  { kode: 'OB020', nama: 'Lansoprazole', generik: 'Lansoprazole', bentuk: 'Kapsul', kekuatan: '30 mg', satuan: 'Kapsul', gol: 'KERAS', hb: 700, kt: 'Penghambat pompa proton', ven: 'E', min: 100, batch: [['LNS2507A', 450, 200]] },
];

// Jumlah yang dipindahkan dari Gudang Farmasi ke depo (FEFO) — sisanya tetap di gudang.
export const TRANSFER_DEPO = {
  FRJ: { OB009: 30, OB010: 20, OB014: 0, OB016: 100, OB017: 150, OB018: 150, OB019: 100, OB020: 50 },
  FRI: { OB011: 60, OB012: 15, OB013: 10, OB015: 80, OB014: 0, OB019: 50, OB020: 50 },
};

// BMHP / alkes. AL001–AL002 dari seed.js.
export const BMHP = [
  { kode: 'AL001', nama: 'Infus Set Dewasa', satuan: 'Pcs', hb: 7000, min: 50, batch: [['IFS2506A', 900, 200]] },
  { kode: 'AL002', nama: 'Spuit 3 cc', satuan: 'Pcs', hb: 1500, min: 200, batch: [['SP3-2507', 1000, 500]] },
  { kode: 'AL003', nama: 'Spuit 5 cc', satuan: 'Pcs', hb: 1800, min: 200, batch: [['SP5-2507', 1000, 500]] },
  { kode: 'AL004', nama: 'IV Catheter 22G', satuan: 'Pcs', hb: 9500, min: 50, batch: [['IVC2505A', 800, 150]] },
  { kode: 'AL005', nama: 'Kasa Steril 16 x 16 cm', satuan: 'Lembar', hb: 900, min: 300, batch: [['KSA2504A', 700, 1000]] },
  { kode: 'AL006', nama: 'Handscoon Non-Steril (M)', satuan: 'Pasang', hb: 1200, min: 300, batch: [['HSC2506A', 600, 1000]] },
  { kode: 'AL007', nama: 'Masker Bedah 3 Ply', satuan: 'Pcs', hb: 600, min: 500, batch: [['MSK2508A', 900, 1500]] },
  { kode: 'AL008', nama: 'Alkohol Swab 70%', satuan: 'Pcs', hb: 250, min: 500, batch: [['ALS2507A', 800, 2000]] },
  { kode: 'AL009', nama: 'Plester Roll 5 cm', satuan: 'Roll', hb: 12000, min: 20, batch: [['PLS2506A', 900, 60]] },
  { kode: 'AL010', nama: 'Kateter Foley 16 Fr', satuan: 'Pcs', hb: 15000, min: 20, batch: [['FOL16-2505', 900, 50]] },
];
export const TRANSFER_BMHP = { FRI: { AL003: 200, AL004: 60, AL005: 300, AL006: 300, AL007: 400, AL008: 600, AL009: 20, AL010: 20 }, FRJ: { AL003: 100, AL005: 200, AL006: 200, AL007: 400, AL008: 400 } };

// -----------------------------------------------------------------------------
// LAYANAN & TARIF (tarif = [jasa sarana, jasa pelayanan, bahan]; contoh, bukan Perda)
// -----------------------------------------------------------------------------
export const ICD10_TAMBAHAN = [
  ['R73.9', 'Hiperglikemia, tidak spesifik'],
  ['J20.9', 'Bronkitis akut, tidak spesifik'],
  ['E87.6', 'Hipokalemia'],
  ['G63.2', 'Polineuropati diabetik'],
  ['Z34.9', 'Pengawasan kehamilan normal, tidak spesifik'],
];
export const ICD9_TAMBAHAN = [
  ['93.57', 'Pemasangan balutan luka lainnya'],
  ['57.94', 'Pemasangan kateter urin menetap'],
  ['96.07', 'Pemasangan selang nasogastrik'],
  ['93.96', 'Pemberian oksigen lainnya'],
  ['99.29', 'Injeksi/infus zat terapeutik lainnya'],
  ['23.09', 'Pencabutan gigi lainnya'],
  ['23.2', 'Restorasi gigi dengan tumpatan'],
  ['99.60', 'Resusitasi kardiopulmoner'],
  ['89.26', 'Pemeriksaan ginekologis'],
  ['87.03', 'CT scan kepala'],
  ['88.19', 'Foto polos abdomen lainnya'],
  ['88.78', 'USG uterus gravid'],
  ['89.7', 'Pemeriksaan fisik umum'],
];

export const LAYANAN_TAMBAHAN = [
  { kode: 'TIN-GV', nama: 'Perawatan Luka / Ganti Verband', kategori: 'TINDAKAN', icd9: '93.57', tarif: [20000, 30000, 15000] },
  { kode: 'TIN-KATETER', nama: 'Pemasangan Kateter Urin', kategori: 'TINDAKAN', icd9: '57.94', tarif: [25000, 40000, 30000] },
  { kode: 'TIN-NGT', nama: 'Pemasangan NGT', kategori: 'TINDAKAN', icd9: '96.07', tarif: [25000, 40000, 25000] },
  { kode: 'TIN-O2', nama: 'Pemberian Oksigen (per jam)', kategori: 'TINDAKAN', icd9: '93.96', tarif: [10000, 5000, 10000] },
  { kode: 'TIN-INJ', nama: 'Injeksi IM / IV', kategori: 'TINDAKAN', icd9: '99.29', tarif: [5000, 10000, 5000] },
  { kode: 'TIN-EXO', nama: 'Pencabutan Gigi Permanen', kategori: 'TINDAKAN', icd9: '23.09', tarif: [50000, 100000, 25000] },
  { kode: 'TIN-TUMPAT', nama: 'Tumpatan Gigi Komposit', kategori: 'TINDAKAN', icd9: '23.2', tarif: [60000, 120000, 50000] },
  { kode: 'TIN-RJP', nama: 'Resusitasi Jantung Paru', kategori: 'TINDAKAN', icd9: '99.60', tarif: [100000, 250000, 50000] },
  { kode: 'TIN-ANC', nama: 'Pemeriksaan Kehamilan (ANC)', kategori: 'TINDAKAN', icd9: '89.26', tarif: [15000, 40000, 0] },
  { kode: 'KONS-GIZI', nama: 'Konsultasi Gizi', kategori: 'KONSULTASI', icd9: null, tarif: [10000, 40000, 0] },
  { kode: 'VIS-UM', nama: 'Visite Dokter Umum', kategori: 'VISITE', icd9: null, tarif: [15000, 40000, 0] },
  // Laboratorium (parameter + LOINC di LAB_PARAMETER)
  { kode: 'LAB-GDP', nama: 'Glukosa Darah Puasa', kategori: 'LAB', tarif: [10000, 5000, 5000] },
  { kode: 'LAB-HBA1C', nama: 'HbA1c', kategori: 'LAB', tarif: [90000, 20000, 40000] },
  { kode: 'LAB-LIPID', nama: 'Profil Lipid', kategori: 'LAB', tarif: [70000, 20000, 40000] },
  { kode: 'LAB-FGINJAL', nama: 'Fungsi Ginjal (Ureum, Kreatinin)', kategori: 'LAB', tarif: [40000, 15000, 15000] },
  { kode: 'LAB-FHATI', nama: 'Fungsi Hati (SGOT, SGPT)', kategori: 'LAB', tarif: [40000, 15000, 15000] },
  { kode: 'LAB-ELEKTROLIT', nama: 'Elektrolit (Na, K, Cl)', kategori: 'LAB', tarif: [60000, 15000, 25000] },
  { kode: 'LAB-CRP', nama: 'CRP Kuantitatif', kategori: 'LAB', tarif: [60000, 15000, 25000] },
  // Radiologi
  { kode: 'RAD-BNO', nama: 'Foto Polos Abdomen (BNO)', kategori: 'RADIOLOGI', icd9: '88.19', tarif: [90000, 50000, 20000] },
  { kode: 'RAD-CTHEAD', nama: 'CT Scan Kepala Tanpa Kontras', kategori: 'RADIOLOGI', icd9: '87.03', tarif: [450000, 200000, 50000] },
  { kode: 'RAD-USGOBS', nama: 'USG Obstetri', kategori: 'RADIOLOGI', icd9: '88.78', tarif: [100000, 100000, 0] },
];

// Tarif visite spesialis berbeda per kelas (tarif umum VIS-SP dari seed.js berlaku untuk kelas lain).
export const TARIF_PER_KELAS = [
  { layanan: 'VIS-SP', kelas: 'VIP', tarif: [30000, 120000, 0] },
  { layanan: 'VIS-SP', kelas: 'KELAS1', tarif: [25000, 95000, 0] },
  { layanan: 'VIS-SP', kelas: 'KELAS3', tarif: [15000, 65000, 0] },
];

// [kode, nama, satuan, rujukan_min, rujukan_max, kritis_min, kritis_max, loinc]
export const LAB_PARAMETER = {
  'LAB-GDP': [['GDP', 'Glukosa Puasa', 'mg/dL', 70, 100, 40, 500, '1558-6']],
  'LAB-HBA1C': [['HBA1C', 'HbA1c', '%', 4.0, 5.6, null, null, '4548-4']],
  'LAB-LIPID': [
    ['CHOL', 'Kolesterol Total', 'mg/dL', 0, 200, null, null, '2093-3'],
    ['HDL', 'Kolesterol HDL', 'mg/dL', 40, 100, null, null, '2085-9'],
    ['LDL', 'Kolesterol LDL', 'mg/dL', 0, 130, null, null, '2089-1'],
    ['TG', 'Trigliserida', 'mg/dL', 0, 150, null, 1000, '2571-8'],
  ],
  'LAB-FGINJAL': [
    ['UREUM', 'Ureum', 'mg/dL', 15, 40, null, 200, '3091-6'],
    ['KREA', 'Kreatinin', 'mg/dL', 0.6, 1.2, null, 10, '2160-0'],
  ],
  'LAB-FHATI': [
    ['SGOT', 'SGOT (AST)', 'U/L', 0, 40, null, null, '1920-8'],
    ['SGPT', 'SGPT (ALT)', 'U/L', 0, 41, null, null, '1742-6'],
  ],
  'LAB-ELEKTROLIT': [
    ['NA', 'Natrium', 'mmol/L', 135, 145, 120, 160, '2951-2'],
    ['K', 'Kalium', 'mmol/L', 3.5, 5.1, 2.5, 6.5, '2823-3'],
    ['CL', 'Klorida', 'mmol/L', 98, 107, 80, 120, '2075-0'],
  ],
  'LAB-CRP': [['CRP', 'C-Reactive Protein', 'mg/L', 0, 5, null, null, '1988-5']],
};

export const PAKET = [
  { kode: 'PKT-DM', nama: 'Paket Kontrol Diabetes', jenis: 'UMUM', mode_tagih: 'PER_ITEM', harga_paket: null, deskripsi: 'Pemeriksaan rutin 3 bulanan pasien diabetes melitus', items: ['LAB-GDP', 'LAB-HBA1C', 'LAB-FGINJAL', 'KONS-SP'] },
  { kode: 'PKT-ANC1', nama: 'Paket ANC Trimester I', jenis: 'UMUM', mode_tagih: 'PAKET', harga_paket: 350000, deskripsi: 'Pemeriksaan kehamilan trimester pertama', items: ['TIN-ANC', 'RAD-USGOBS', 'LAB-DR', 'LAB-UR'] },
  { kode: 'MCU-DASAR', nama: 'MCU Karyawan Dasar', jenis: 'MCU', mode_tagih: 'PAKET', harga_paket: 450000, deskripsi: 'Pemeriksaan kesehatan berkala karyawan', items: ['KONS-UM', 'LAB-DR', 'LAB-UR', 'LAB-GDP', 'RAD-THX'] },
  { kode: 'MCU-EKSEKUTIF', nama: 'MCU Eksekutif', jenis: 'MCU', mode_tagih: 'PAKET', harga_paket: 1250000, deskripsi: 'Pemeriksaan kesehatan menyeluruh tingkat manajer', items: ['KONS-SP', 'LAB-DR', 'LAB-UR', 'LAB-GDP', 'LAB-LIPID', 'LAB-FGINJAL', 'LAB-FHATI', 'TIN-EKG', 'RAD-THX', 'RAD-USG'] },
];

// -----------------------------------------------------------------------------
// LOGISTIK (pemasok fiktif & barang umum)
// -----------------------------------------------------------------------------
export const PEMASOK = [
  { kode: 'SUP-001', nama: 'PT Farmasindo Prima Sejahtera', kategori: 'PBF_OBAT', kota: 'Kota Medan', alamat: 'Jl. Industri Farmasi No. 8', telepon: '061-0000101', kontak_nama: 'Ibu Hartati', termin_hari: 30, no_izin: 'PBF-DEMO/0451/2025', izin: 400 },
  { kode: 'SUP-002', nama: 'CV Medika Alkes Mandiri', kategori: 'PBF_ALKES', kota: 'Kota Medan', alamat: 'Jl. Pergudangan Blok C-12', telepon: '061-0000202', kontak_nama: 'Bapak Ronald', termin_hari: 45, no_izin: 'IPAK-DEMO/0213/2024', izin: 40 },
  { kode: 'SUP-003', nama: 'CV Sumber Rejeki Abadi', kategori: 'UMUM', kota: 'Kota Medan', alamat: 'Jl. Perniagaan No. 77', telepon: '061-0000303', kontak_nama: 'Bapak Ahong', termin_hari: 14, no_izin: null, izin: null },
];

export const BARANG_UMUM = [
  { kode: 'BU001', nama: 'Kertas HVS A4 70 gsm', jenis: 'NON_MEDIS', kategori: 'ATK', satuan: 'Rim', hb: 52000, min: 20, qty: 40 },
  { kode: 'BU002', nama: 'Tinta Printer Hitam 70 mL', jenis: 'NON_MEDIS', kategori: 'ATK', satuan: 'Botol', hb: 85000, min: 5, qty: 10 },
  { kode: 'BU003', nama: 'Map Snelhechter Plastik', jenis: 'NON_MEDIS', kategori: 'ATK', satuan: 'Pcs', hb: 4500, min: 50, qty: 100 },
  { kode: 'BU004', nama: 'Pulpen Tinta Hitam', jenis: 'NON_MEDIS', kategori: 'ATK', satuan: 'Box', hb: 28000, min: 5, qty: 10 },
  { kode: 'BU005', nama: 'Sprei Pasien Putih', jenis: 'LINEN', kategori: 'Linen', satuan: 'Lembar', hb: 95000, min: 30, qty: 60 },
  { kode: 'BU006', nama: 'Sarung Bantal Pasien', jenis: 'LINEN', kategori: 'Linen', satuan: 'Lembar', hb: 35000, min: 30, qty: 60 },
  { kode: 'BU007', nama: 'Selimut Pasien', jenis: 'LINEN', kategori: 'Linen', satuan: 'Lembar', hb: 120000, min: 20, qty: 30 },
  { kode: 'BU008', nama: 'Cairan Pembersih Lantai 5 L', jenis: 'NON_MEDIS', kategori: 'Kebersihan', satuan: 'Jerigen', hb: 75000, min: 6, qty: 12 },
  { kode: 'BU009', nama: 'Kantong Sampah Medis Kuning', jenis: 'NON_MEDIS', kategori: 'Kebersihan', satuan: 'Pak', hb: 32000, min: 20, qty: 40 },
  { kode: 'BU010', nama: 'Sabun Cuci Tangan 500 mL', jenis: 'NON_MEDIS', kategori: 'Kebersihan', satuan: 'Botol', hb: 27000, min: 24, qty: 48 },
  { kode: 'BU011', nama: 'Tisu Gulung', jenis: 'NON_MEDIS', kategori: 'Kebersihan', satuan: 'Pak', hb: 38000, min: 10, qty: 20 },
  { kode: 'BU012', nama: 'Detergen Laundry 5 kg', jenis: 'NON_MEDIS', kategori: 'Kebersihan', satuan: 'Karung', hb: 115000, min: 4, qty: 8 },
];

// Inventaris alat medis (kalibrasi: tanggal = hari lalu, berlaku 12 bulan)
export const ALAT = [
  { kode: 'ALT-USG-01', nama: 'Mesin USG 4D', merk: 'Sonomedika', tipe: 'SM-400', no_seri: 'DEMO-USG-0001', unit: 'RAD', kelas_risiko: 'B', nilai: 385000000, kalibrasiHariLalu: 95, aset: true },
  { kode: 'ALT-DEF-01', nama: 'Defibrillator', merk: 'Kardiotek', tipe: 'KD-200', no_seri: 'DEMO-DEF-0007', unit: 'IGD', kelas_risiko: 'C', nilai: 145000000, kalibrasiHariLalu: 345 },
  { kode: 'ALT-MON-01', nama: 'Patient Monitor 5 Parameter', merk: 'Vitalindo', tipe: 'VM-5', no_seri: 'DEMO-MON-0012', unit: 'ICU', kelas_risiko: 'B', nilai: 68000000, kalibrasiHariLalu: 375 },
  { kode: 'ALT-SYP-01', nama: 'Syringe Pump', merk: 'Infusa', tipe: 'SP-11', no_seri: 'DEMO-SYP-0031', unit: 'RIMEL', kelas_risiko: 'B', nilai: 24000000, kalibrasiHariLalu: 160 },
  { kode: 'ALT-TBY-01', nama: 'Timbangan Bayi Digital', merk: 'Neonata', tipe: 'NB-20', no_seri: 'DEMO-TBY-0004', unit: 'PANA', kelas_risiko: 'A', nilai: 3500000, kalibrasiHariLalu: 200 },
];

// -----------------------------------------------------------------------------
// PASIEN tambahan (pasien ke-3 dst bila --pasien > 2) — skenario rawat jalan sederhana
// -----------------------------------------------------------------------------
export const PASIEN_TAMBAHAN = [
  { nama: 'Ahmad Fauzan Nasution', jk: 'L', lahir: '1985-08-17', tempat: 'Padang Sidempuan', agama: 'ISLAM', suku: 'Mandailing', pekerjaan: 'PEGAWAI_SWASTA', keluhan: 'Nyeri ulu hati dan mual sejak 2 hari', diag: 'K30', terapi: [['OB003', 10, '2x1 sebelum makan']] },
  { nama: 'Clara Natalia Sembiring', jk: 'P', lahir: '1999-12-03', tempat: 'Kabanjahe', agama: 'KRISTEN_PROTESTAN', suku: 'Karo', pekerjaan: 'PELAJAR_MAHASISWA', keluhan: 'Bersin-bersin dan gatal hidung sejak 1 minggu', diag: 'J00', terapi: [['OB006', 6, '1x1 malam']] },
  { nama: 'Gede Arya Wiradana', jk: 'L', lahir: '1972-02-28', tempat: 'Singaraja', agama: 'HINDU', suku: 'Bali', pekerjaan: 'WIRASWASTA', keluhan: 'Nyeri pinggang bawah setelah mengangkat barang', diag: 'M54.5', terapi: [['OB001', 10, '3x1 bila nyeri']] },
  { nama: 'Lim Mei Ling', jk: 'P', lahir: '1964-06-21', tempat: 'Medan', agama: 'BUDDHA', suku: 'Tionghoa', pekerjaan: 'IBU_RUMAH_TANGGA', keluhan: 'Kontrol tekanan darah, kadang pusing', diag: 'I10', terapi: [['OB004', 30, '1x1 pagi']] },
  { nama: 'Muhammad Rafi Hakim', jk: 'L', lahir: '2010-04-09', tempat: 'Banda Aceh', agama: 'ISLAM', suku: 'Aceh', pekerjaan: 'PELAJAR_MAHASISWA', keluhan: 'Demam dan nyeri menelan 2 hari', diag: 'J06.9', terapi: [['OB001', 10, '3x1 bila demam'], ['OB002', 15, '3x1 dihabiskan']] },
  { nama: 'Yuliana Mamahit', jk: 'P', lahir: '1990-10-15', tempat: 'Manado', agama: 'KRISTEN_PROTESTAN', suku: 'Minahasa', pekerjaan: 'PNS', keluhan: 'Sakit kepala berdenyut sejak pagi', diag: 'R51', terapi: [['OB001', 10, '3x1 bila nyeri']] },
];
