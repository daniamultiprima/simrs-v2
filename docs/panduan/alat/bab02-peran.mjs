// Generator bab 02 "Peran Pengguna & Akun" dari panduan/menu.json + deskripsi peran di bawah.
// Jalankan ulang setelah bab lain selesai agar kolom "Bab paling relevan" menautkan ke bab yang benar.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'panduan');
const M = JSON.parse(fs.readFileSync(path.join(ROOT, 'menu.json'), 'utf8'));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const idMenu = (href) => 'm-' + href.replace(/^\//, '').replace(/\//g, '-');
const label = {};
const grupDari = {};
for (const g of M.grup) for (const i of g.items) { label[i.href] = i.label; grupDari[i.href] = g.label; }

// Peta id menu → bab (dari berkas bab lain yang sudah ada).
const babDari = new Map();
for (const f of fs.readdirSync(path.join(ROOT, 'bab')).filter((f) => f.endsWith('.html') && !f.startsWith('_')).sort()) {
  if (/^(00|01|02|21|22)-/.test(f)) continue;
  const html = fs.readFileSync(path.join(ROOT, 'bab', f), 'utf8');
  const h1 = /<h1\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (!h1) continue;
  const bab = { id: h1[1], judul: h1[2].replace(/<[^>]+>/g, '').trim(), f };
  for (const m of html.matchAll(/<h2\b[^>]*id="(m-[^"]+)"/gi)) if (!babDari.has(m[1])) babDari.set(m[1], bab);
}

const P = {
  SUPERADMIN: {
    tugas: 'Pengelola teknis tertinggi SIMRS (biasanya kepala/staf unit IT). Mengatur konfigurasi sistem, integrasi (BPJS, SATUSEHAT, dsb.), kebijakan keamanan, menu & hak akses peran, serta memantau kesehatan sistem. Melihat seluruh menu.',
    alur: ['Periksa <a href="#m-sistem">Konsol Super Admin</a> → kesehatan sistem, antrean integrasi, dan peringatan.', 'Tinjau <a href="#m-keamanan">Keamanan &amp; Audit</a>: login gagal, akun terkunci, aktivitas tak wajar.', 'Tindak lanjuti permintaan akun &amp; hak akses dari Admin RS.', 'Pastikan cadangan (backup) &amp; snapshot luring berjalan; siapkan <a href="#m-downtime">Mode Downtime</a> bila ada pemeliharaan.', 'Uji perubahan konfigurasi di luar jam sibuk dan catat setiap perubahan.'],
    utama: ['/sistem', '/keamanan', '/pengguna', '/downtime', '/pengaturan'],
    catatan: 'Akun Super Admin sangat berkuasa. Gunakan hanya untuk pekerjaan administrasi sistem, aktifkan 2FA, dan jangan dipakai untuk pelayanan sehari-hari.',
  },
  ADMIN: {
    tugas: 'Administrator aplikasi di tingkat rumah sakit: membuat &amp; menonaktifkan akun petugas, mengelola master data (unit, dokter, tarif, obat, ruangan), paket layanan, formulir, identitas RS, dan menjadi tempat bertanya pertama bagi pengguna.',
    alur: ['Proses permintaan akun baru/mutasi/nonaktif di <a href="#m-pengguna">Pengguna &amp; Akses</a> (atur ulang password bila ada yang lupa).', 'Perbarui <a href="#m-master">Master Data</a> (jadwal dokter, tarif, unit) sesuai SK/permintaan unit.', 'Bantu petugas yang mengalami kendala; periksa <a href="#m-pengaturan-audit">Jejak Audit</a> bila perlu menelusuri perubahan data.', 'Kelola pengumuman, <a href="#m-pengaturan-layar-informasi">Layar Informasi (TV)</a>, dan <a href="#m-notifikasi">Notifikasi WA &amp; Email</a>.'],
    utama: ['/pengguna', '/master', '/paket', '/pengaturan', '/pengaturan/audit'],
  },
  DOKTER: {
    tugas: 'Dokter umum, spesialis, dan dokter gigi (DPJP). Memeriksa pasien di rawat jalan, IGD, rawat inap, dan ICU; menulis asesmen, CPPT, diagnosis, resep, order laboratorium/radiologi, konsultasi, tindakan &amp; operasi, serta memverifikasi CPPT dan menandatangani dokumen secara elektronik.',
    alur: ['Buka <a href="#m-pasien-saya">Pasien Saya</a> atau <a href="#m-rawat-jalan">Rawat Jalan</a> untuk melihat pasien yang menunggu.', 'Panggil pasien, isi asesmen/SOAP, diagnosis (ICD-10), dan tindakan.', 'Buat resep dan order penunjang; periksa peringatan keamanan obat (alergi, interaksi).', 'Visite pasien rawat inap: isi CPPT, lalu <a href="#m-verifikasi-cppt">Verifikasi CPPT</a> (instruksi lisan/TBaK).', 'Lengkapi resume medis dan surat (kontrol, rujukan, keterangan) sebelum pasien pulang.'],
    utama: ['/pasien-saya', '/rawat-jalan', '/igd', '/rawat-inap', '/verifikasi-cppt'],
  },
  PERAWAT: {
    tugas: 'Perawat dan bidan di poliklinik, IGD, ruang rawat inap, ICU, kamar operasi, dan kamar bersalin. Melakukan triase, mengukur tanda vital, asesmen &amp; asuhan keperawatan, pemberian obat (eMAR), observasi, serah terima dinas, dan pelaporan insiden.',
    alur: ['Mulai dinas dengan <a href="#m-serah-terima">Serah Terima Dinas</a> (SBAR) dari dinas sebelumnya.', 'Buka <a href="#m-pasien-saya">Pasien Saya</a> / <a href="#m-rawat-inap">Rawat Inap</a>: periksa tanda vital, skor NEWS2, dan tugas yang jatuh tempo.', 'Berikan obat sesuai jadwal di <a href="#m-emar">Pemberian Obat (eMAR)</a> dengan memindai gelang pasien.', 'Catat asuhan keperawatan dan CPPT; aktifkan <a href="#m-rrt">RRT / Code Blue</a> bila kondisi pasien memburuk.', 'Akhiri dinas dengan serah terima ke dinas berikutnya.'],
    utama: ['/pasien-saya', '/rawat-inap', '/emar', '/serah-terima', '/igd'],
  },
  KEPALA_UNIT: {
    tugas: 'Kepala instalasi, kepala ruangan (karu), atau penanggung jawab unit. Mengawasi pelayanan &amp; mutu di unitnya, mengatur jadwal dinas &amp; kebutuhan tenaga, menyetujui permintaan barang unit, memantau indikator mutu dan insiden, serta memverifikasi CPPT.',
    alur: ['Pantau <a href="#m-dashboard">Dashboard</a>, <a href="#m-rawat-inap-manajemen-bed">Manajemen Bed</a>, dan serah terima dinas di unit Anda.', 'Setujui <a href="#m-logistik-permintaan-unit">Permintaan Barang Unit</a> dan pengajuan cuti/tukar dinas staf.', 'Susun <a href="#m-sdm-jadwal">Jadwal Dinas</a> dan periksa presensi.', 'Isi &amp; tinjau <a href="#m-mutu-indikator">Indikator RS &amp; Unit</a>; tindak lanjuti <a href="#m-mutu-insiden">Insiden Keselamatan Pasien</a> di unit Anda.'],
    utama: ['/rawat-inap/manajemen-bed', '/serah-terima', '/logistik/permintaan-unit', '/sdm/jadwal', '/mutu/indikator'],
  },
  MPP: {
    tugas: 'Manajer Pelayanan Pasien (case manager). Melakukan skrining &amp; asesmen pasien yang memerlukan pengelolaan kasus, merencanakan pemulangan (discharge planning), mengoordinasikan antar-PPA, dan mengawal kendali mutu &amp; biaya.',
    alur: ['Buka <a href="#m-mpp">Manajer Pelayanan Pasien</a>: daftar pasien hasil skrining.', 'Lakukan asesmen MPP dan rencana pelayanan; pantau <a href="#m-clinical-pathway">Clinical Pathway</a> dan lama rawat.', 'Periksa <a href="#m-estimasi-biaya">Estimasi Biaya</a> dan status jaminan (<a href="#m-tpa">Bridging TPA</a>).', 'Koordinasikan rencana pulang dengan DPJP, perawat, dan keluarga.'],
    utama: ['/mpp', '/rawat-inap', '/clinical-pathway', '/estimasi-biaya'],
  },
  TERAPIS: {
    tugas: 'Fisioterapis, terapis okupasi, dan terapis wicara di unit rehabilitasi medik. Menerima rujukan program terapi, melakukan asesmen, mencatat sesi terapi, dan mengevaluasi kemajuan pasien.',
    alur: ['Buka <a href="#m-rehab-medik">Rehabilitasi Medik</a>: daftar pasien &amp; jadwal terapi hari ini.', 'Lakukan asesmen dan catat program terapi sesuai rujukan dokter.', 'Catat setiap sesi terapi (tindakan, respons pasien, evaluasi).', 'Laporkan kejadian tidak diharapkan melalui Lapor Insiden.'],
    utama: ['/rehab-medik', '/rawat-jalan', '/rawat-inap'],
  },
  NUTRISIONIS: {
    tugas: 'Nutrisionis/dietisien di instalasi gizi. Melakukan skrining &amp; asesmen gizi, menetapkan diet, mengelola order dan distribusi makanan pasien, ASI perah, serta register gizi buruk &amp; stunting.',
    alur: ['Buka <a href="#m-gizi">Pelayanan Gizi</a>: daftar pasien rawat inap dan order diet hari ini.', 'Lakukan skrining/asesmen gizi untuk pasien berisiko.', 'Tetapkan diet, cetak label makanan, dan pantau distribusi.', 'Catat kasus di <a href="#m-gizi-kasus-anak">Register Gizi Buruk &amp; Stunting</a> bila ditemukan.'],
    utama: ['/gizi', '/gizi/kasus-anak', '/asi-perah'],
  },
  APOTEKER: {
    tugas: 'Apoteker dan tenaga teknis kefarmasian (TTK). Menelaah &amp; melayani resep rawat jalan dan rawat inap, menyiapkan unit dose, mengelola stok obat di depo, melakukan pemantauan terapi obat (PTO), PPRA, dan pelaporan efek samping obat (MESO).',
    alur: ['Buka <a href="#m-farmasi">Farmasi</a>: telaah resep masuk (CDSS: alergi, interaksi, dosis).', 'Siapkan obat, cetak etiket, serahkan dengan konseling; pantau <a href="#m-farmasi-waktu-tunggu">Waktu Tunggu Obat</a>.', 'Siapkan <a href="#m-farmasi-udd">Unit Dose (UDD)</a> untuk pasien rawat inap.', 'Periksa stok &amp; kedaluwarsa di <a href="#m-farmasi-stok">Stok Obat &amp; Alkes</a>; ajukan permintaan bila menipis.', 'Lakukan <a href="#m-farmasi-pto">PTO &amp; Visite Apoteker</a> dan laporkan ESO di <a href="#m-farmasi-meso">MESO</a>.'],
    utama: ['/farmasi', '/farmasi/udd', '/farmasi/stok', '/farmasi/pto', '/farmasi/ppra'],
  },
  KEPALA_FARMASI: {
    tugas: 'Kepala Instalasi Farmasi. Seluruh tugas apoteker ditambah pengelolaan formularium, aturan keamanan obat (CDSS), perencanaan &amp; pengadaan perbekalan farmasi, pengawasan kekosongan obat, dan pelaporan farmasi.',
    alur: ['Pantau <a href="#m-farmasi-kekosongan">Kekosongan Obat</a> dan waktu tunggu obat.', 'Kelola <a href="#m-farmasi-formularium">Formularium &amp; Keselamatan Obat</a> dan <a href="#m-cdss">Aturan Keamanan Obat (CDSS)</a>.', 'Susun <a href="#m-logistik-perencanaan">Perencanaan Kebutuhan</a> dan setujui permintaan pembelian farmasi.', 'Tinjau laporan PPRA, MESO, dan obat kronis JKN.'],
    utama: ['/farmasi/formularium', '/cdss', '/farmasi/kekosongan', '/logistik/perencanaan', '/farmasi'],
  },
  LAB: {
    tugas: 'Analis/ahli teknologi laboratorium medik. Menerima order laboratorium, mengambil &amp; menerima sampel, memasukkan dan memvalidasi hasil, serta melayani patologi anatomi, mikrobiologi, dan bank darah.',
    alur: ['Buka <a href="#m-laboratorium">Laboratorium</a>: order masuk hari ini.', 'Cetak label sampel, ambil/terima sampel, dan tandai diterima.', 'Masukkan hasil (manual atau dari alat), periksa nilai kritis, lalu validasi.', 'Laporkan nilai kritis ke DPJP/perawat; layani permintaan darah di <a href="#m-bank-darah">Bank Darah</a>.'],
    utama: ['/laboratorium', '/patologi-anatomi', '/mikrobiologi', '/bank-darah'],
  },
  RADIOLOGI: {
    tugas: 'Dokter spesialis radiologi dan radiografer. Menjadwalkan &amp; melaksanakan pemeriksaan radiologi/endoskopi, membuat ekspertise, mencatat dosis radiasi, dan mengirim ImagingStudy ke SATUSEHAT.',
    alur: ['Buka <a href="#m-radiologi">Radiologi</a>: order masuk dan jadwal pemeriksaan.', 'Laksanakan pemeriksaan, catat dosis di <a href="#m-radiologi-dosis">Dosis Radiasi &amp; DRL</a>.', 'Tulis ekspertise (dokter radiologi) dan validasi hasil.', 'Pantau pengiriman <a href="#m-satusehat-imaging">ImagingStudy (ACSN)</a>.'],
    utama: ['/radiologi', '/radiologi/dosis', '/endoskopi', '/satusehat/imaging'],
  },
  PETUGAS_CSSD: {
    tugas: 'Petugas Central Sterile Supply Department. Menerima instrumen kotor, mencuci, mengemas, mensterilkan, mencatat indikator sterilisasi, dan mendistribusikan set steril ke unit.',
    alur: ['Buka <a href="#m-cssd">CSSD (Sterilisasi)</a>: terima instrumen dari unit.', 'Catat proses pencucian, pengemasan, dan siklus sterilisasi beserta hasil indikator.', 'Cetak label set steril dan distribusikan ke unit peminta.', 'Catat limbah dan laporkan kecelakaan kerja bila terjadi.'],
    utama: ['/cssd', '/limbah-b3'],
  },
  PETUGAS_AMBULANS: {
    tugas: 'Pengemudi dan kru ambulans. Menerima permintaan ambulans, mencatat perjalanan (berangkat, tiba, kembali), kondisi kendaraan, dan biaya layanan.',
    alur: ['Buka <a href="#m-ambulans">Ambulans</a>: daftar permintaan ambulans yang masuk.', 'Perbarui status perjalanan (berangkat, tiba di lokasi, tiba di tujuan, kembali).', 'Catat kilometer, BBM, dan kondisi kendaraan.'],
    utama: ['/ambulans'],
  },
  PETUGAS_JENAZAH: {
    tugas: 'Petugas instalasi pemulasaraan jenazah. Menerima jenazah, mencatat penyimpanan, pemulasaraan sesuai agama/kepercayaan, dan serah terima jenazah kepada keluarga.',
    alur: ['Buka <a href="#m-jenazah">Pemulasaraan Jenazah</a>: jenazah yang masuk.', 'Catat penerimaan, lokasi penyimpanan, dan tindakan pemulasaraan.', 'Lakukan serah terima kepada keluarga dengan dokumen yang lengkap.'],
    utama: ['/jenazah'],
  },
  PETUGAS_KEBERSIHAN: {
    tugas: 'Petugas kebersihan ruang rawat (cleaning service). Membersihkan tempat tidur setelah pasien pulang dan memperbarui statusnya agar segera dapat dipakai pasien berikutnya.',
    alur: ['Buka <a href="#m-rawat-inap-manajemen-bed">Manajemen Bed</a>: tempat tidur berstatus “dibersihkan”.', 'Setelah tempat tidur selesai dibersihkan, ubah statusnya menjadi siap/kosong.', 'Laporkan kerusakan atau kejadian berbahaya melalui Lapor Insiden.'],
    utama: ['/rawat-inap/manajemen-bed'],
  },
  PENDAFTARAN: {
    tugas: 'Petugas loket pendaftaran/admisi. Melayani antrean, mendaftarkan pasien baru &amp; lama, membuat kunjungan rawat jalan/IGD/rawat inap, membuat SEP BPJS, mengelola booking online, dan mencetak kartu &amp; gelang pasien.',
    alur: ['Buka <a href="#m-antrean">Antrean</a>: panggil nomor antrean berikutnya.', 'Cari pasien di <a href="#m-pasien">Data Pasien</a> (No. RM/NIK/BPJS); daftarkan bila pasien baru.', 'Buat kunjungan di <a href="#m-pendaftaran">Pendaftaran Kunjungan</a>; untuk peserta JKN cek kepesertaan &amp; terbitkan <a href="#m-bpjs-sep">SEP</a>.', 'Cetak bukti pendaftaran/kartu/gelang; arahkan pasien ke poli tujuan.', 'Proses check-in booking dari <a href="#m-portal-pasien">Portal Pasien &amp; Booking</a> dan Antrean Online.'],
    utama: ['/antrean', '/pasien', '/pendaftaran', '/bpjs/sep', '/portal-pasien'],
  },
  REKAM_MEDIS: {
    tugas: 'Perekam medis &amp; informasi kesehatan (PMIK). Menjaga keutuhan data pasien (MPI), menggabungkan data ganda, mengelola peminjaman, retensi &amp; pemusnahan berkas, melayani permintaan salinan rekam medis, pelaporan RL &amp; SATUSEHAT, dan pengkajian kelengkapan RM.',
    alur: ['Periksa kelengkapan rekam medis pasien pulang di <a href="#m-pengkajian-rm">Pengkajian Rekam Medis</a>.', 'Tangani data pasien ganda di <a href="#m-pasien-gabung">Gabung Pasien Ganda</a>.', 'Layani <a href="#m-pelepasan-informasi">Permintaan Data &amp; Salinan RM</a> dan <a href="#m-berkas-rm">Peminjaman Berkas RM</a>.', 'Pantau pengiriman <a href="#m-satusehat">SATUSEHAT</a> dan susun <a href="#m-pelaporan">Pelaporan RL (SIRS)</a>.'],
    utama: ['/pasien/gabung', '/pengkajian-rm', '/pelepasan-informasi', '/retensi-rm', '/pelaporan'],
  },
  KODER: {
    tugas: 'Koder (clinical coder) dan petugas klaim JKN. Mengode diagnosis &amp; tindakan (ICD-10/ICD-9-CM), memeriksa kelengkapan berkas, melakukan grouping INA-CBG, mengirim klaim ke BPJS, serta menangani klaim pending/dispute.',
    alur: ['Buka <a href="#m-klaim-koding">Koding &amp; Kelengkapan</a>: kunjungan yang belum dikode.', 'Kode diagnosis &amp; tindakan, periksa kelengkapan resume dan penunjang.', 'Lakukan grouping dan finalisasi di <a href="#m-klaim">Klaim JKN</a>; susun <a href="#m-klaim-berkas">Berkas Klaim Elektronik</a>.', 'Tindak lanjuti <a href="#m-klaim-sengketa">Pending &amp; Dispute Klaim</a> dari verifikator BPJS.'],
    utama: ['/klaim/koding', '/klaim', '/klaim/berkas', '/klaim/sengketa', '/bpjs/lpk'],
  },
  KASIR: {
    tugas: 'Kasir rawat jalan/rawat inap. Menerima pembayaran pasien (tunai, debit/kredit EDC, QRIS/transfer), mengelola deposit &amp; cicilan, mencetak kuitansi dan rincian tagihan, serta menyetor dan menutup kas harian.',
    alur: ['Buka kas di <a href="#m-kasir">Kasir</a> pada awal dinas.', 'Cari tagihan pasien, periksa rincian &amp; jaminan, terima pembayaran, cetak kuitansi.', 'Terima <a href="#m-kasir-deposit">Deposit Pasien</a> rawat inap dan buat <a href="#m-estimasi-biaya">Estimasi Biaya</a> bila diminta.', 'Rekonsiliasi pembayaran non-tunai (<a href="#m-kasir-edc">Terminal EDC</a>, <a href="#m-kasir-pembayaran-online">Pembayaran Online</a>).', 'Tutup kas &amp; cetak rekap di akhir dinas.'],
    utama: ['/kasir', '/kasir/deposit', '/estimasi-biaya', '/kasir/edc', '/kontrak-penjamin/invoice'],
  },
  KEUANGAN: {
    tugas: 'Staf keuangan &amp; akuntansi. Mengelola jurnal, kas &amp; bank, piutang (pasien, penjamin, BPJS), utang usaha, pajak &amp; e-Bupot, aset tetap, anggaran, laporan keuangan (termasuk SAP BLU/BLUD), unit cost, dan tutup buku bulanan.',
    alur: ['Periksa <a href="#m-akuntansi">Ringkasan Keuangan</a> dan jurnal otomatis dari kasir/logistik.', 'Catat penerimaan &amp; pengeluaran di <a href="#m-akuntansi-kas-bank">Kas &amp; Bank</a>; rekonsiliasi bank.', 'Kelola <a href="#m-akuntansi-piutang">Piutang</a> (penjamin/BPJS) dan <a href="#m-akuntansi-hutang">Utang Usaha</a>.', 'Akhir bulan: periksa jurnal, susutkan aset, lalu <a href="#m-akuntansi-tutup-buku">Tutup Buku &amp; Posting</a>; cetak <a href="#m-akuntansi-laporan">Laporan Keuangan</a>.'],
    utama: ['/akuntansi', '/akuntansi/jurnal', '/akuntansi/kas-bank', '/akuntansi/piutang', '/akuntansi/tutup-buku'],
  },
  LOGISTIK: {
    tugas: 'Staf logistik, gudang, &amp; pengadaan. Memproses permintaan barang unit, membuat permintaan &amp; pesanan pembelian, menerima barang, mengelola stok gudang (FEFO), pemasok, inventaris alat, limbah B3, dan utilitas.',
    alur: ['Proses <a href="#m-logistik-permintaan-unit">Permintaan Barang Unit</a> yang sudah disetujui; distribusikan barang.', 'Buat <a href="#m-logistik-pr">Permintaan Pembelian</a> → <a href="#m-logistik-po">Pesanan Pembelian (PO)</a> untuk barang yang menipis.', 'Terima barang di <a href="#m-logistik-penerimaan">Penerimaan Barang</a> (cek jumlah, batch, kedaluwarsa).', 'Lakukan stock opname berkala di <a href="#m-logistik-gudang">Gudang &amp; Stok</a>.'],
    utama: ['/logistik/permintaan-unit', '/logistik/pr', '/logistik/po', '/logistik/penerimaan', '/logistik/gudang'],
  },
  SDM: {
    tugas: 'Staf SDM &amp; kepegawaian. Mengelola data pegawai, kredensial &amp; kewenangan klinis, jadwal dinas, presensi, cuti &amp; lembur, diklat &amp; penilaian kinerja, penggajian, dan jasa pelayanan (remunerasi).',
    alur: ['Perbarui <a href="#m-sdm-pegawai">Data Pegawai</a> (pegawai baru, mutasi, STR/SIP yang akan habis).', 'Proses <a href="#m-sdm-pengajuan">Cuti, Lembur &amp; Tukar Dinas</a> yang sudah disetujui atasan.', 'Rekap <a href="#m-sdm-presensi">Presensi</a> dan jadwal untuk penggajian.', 'Akhir bulan: hitung <a href="#m-penggajian">Penggajian</a> dan <a href="#m-penggajian-jasa-pelayanan">Jasa Pelayanan</a>.'],
    utama: ['/sdm/pegawai', '/sdm/jadwal', '/sdm/presensi', '/penggajian', '/sdm/kredensial'],
  },
  MANAJEMEN: {
    tugas: 'Direksi dan manajer (direktur, wakil direktur, kepala bidang). Memantau kinerja RS (pelayanan, efisiensi tempat tidur, keuangan, mutu, kepatuhan regulasi), menyetujui pengadaan/jurnal tertentu, dan mengambil keputusan berbasis data. Sebagian besar akses bersifat melihat.',
    alur: ['Buka <a href="#m-direksi">Dashboard Direksi</a>: KPI pelayanan, BOR/ALOS, pendapatan, umur piutang.', 'Tinjau <a href="#m-mutu">Indikator Mutu Nasional</a> dan insiden keselamatan pasien.', 'Periksa <a href="#m-akuntansi-laporan">Laporan Keuangan</a> serta <a href="#m-akuntansi-anggaran">Anggaran &amp; Realisasi</a>.', 'Setujui dokumen yang menunggu (mis. <a href="#m-logistik-persetujuan">Persetujuan</a> logistik).'],
    utama: ['/direksi', '/mutu', '/akuntansi/laporan', '/laporan', '/logistik/persetujuan'],
  },
  KOMITE_MEDIK: {
    tugas: 'Anggota Komite Medik. Mengelola kredensial dan evaluasi praktik profesional dokter (OPPE), audit klinis, serta memantau indikator mutu dan luaran klinis.',
    alur: ['Tinjau <a href="#m-sdm-oppe">OPPE Dokter (Komite Medik)</a> secara berkala.', 'Lakukan <a href="#m-mutu-audit-klinis">Audit Klinis</a> sesuai jadwal.', 'Pantau <a href="#m-mutu-luaran">Indikator Luaran Klinis</a> dan berikan rekomendasi.'],
    utama: ['/sdm/oppe', '/mutu/audit-klinis', '/mutu/luaran', '/mutu/indikator'],
  },
  KOMITE_MUTU: {
    tugas: 'Komite/tim Mutu, Keselamatan Pasien, dan PPI. Mengelola indikator mutu, investigasi insiden (RCA/grading), manajemen risiko, surveilans infeksi, survei kepuasan &amp; pengaduan, serta MFK.',
    alur: ['Validasi data <a href="#m-mutu">Indikator Mutu Nasional</a> dan <a href="#m-mutu-indikator">Indikator RS &amp; Unit</a>.', 'Grading &amp; investigasi laporan di <a href="#m-mutu-insiden">Insiden Keselamatan Pasien</a>.', 'Perbarui register <a href="#m-mutu-risiko">Manajemen Risiko</a>; pantau surveilans <a href="#m-ppi">PPI</a>.', 'Tindak lanjuti <a href="#m-kepuasan">Survei Kepuasan &amp; Pengaduan</a>.'],
    utama: ['/mutu', '/mutu/indikator', '/mutu/insiden', '/mutu/risiko', '/ppi'],
  },
  TIM_PPRA: {
    tugas: 'Tim Program Pengendalian Resistansi Antimikroba. Meninjau penggunaan antibiotik (restriksi/reserve), memberi persetujuan, memantau pola kuman &amp; kepekaan, dan menyusun laporan PPRA.',
    alur: ['Buka <a href="#m-farmasi-ppra">PPRA (Antibiotik)</a>: permintaan antibiotik yang menunggu telaah.', 'Setujui/tolak dengan rekomendasi; pantau lama terapi.', 'Susun <a href="#m-pelaporan-ppra">Laporan PPRA (SIRS RL 3.19.x)</a>.'],
    utama: ['/farmasi/ppra', '/pelaporan/ppra', '/farmasi/formularium'],
  },
  TIM_PK_JKN: {
    tugas: 'Tim Pencegahan Kecurangan (fraud) JKN. Memantau pola klaim berisiko (upcoding, readmisi, pemecahan episode), meninjau berkas klaim, dan menindaklanjuti temuan.',
    alur: ['Buka <a href="#m-klaim-fraud">Pencegahan Kecurangan JKN</a>: daftar temuan &amp; indikator risiko.', 'Telaah berkas klaim terkait di <a href="#m-klaim">Klaim JKN</a>.', 'Catat hasil telaah dan rekomendasi tindak lanjut.'],
    utama: ['/klaim/fraud', '/klaim', '/kontrak-penjamin/monitoring-jkn'],
  },
  K3RS_KESLING: {
    tugas: 'Petugas K3RS dan kesehatan lingkungan. Mengelola kecelakaan kerja, limbah B3, bahan berbahaya &amp; MSDS, inspeksi utilitas, kesiapsiagaan bencana, dan ICRA renovasi.',
    alur: ['Pantau <a href="#m-mfk">Dashboard MFK</a>.', 'Catat timbulan &amp; pengangkutan <a href="#m-limbah-b3">Limbah B3</a>.', 'Lakukan <a href="#m-mfk-utilitas">Utilitas &amp; Inspeksi</a> sesuai jadwal; tindak lanjuti <a href="#m-mfk-k3rs">K3RS &amp; Kecelakaan Kerja</a>.'],
    utama: ['/mfk', '/limbah-b3', '/mfk/k3rs', '/mfk/utilitas', '/mfk/bencana'],
  },
  PESERTA_DIDIK: {
    tugas: 'Mahasiswa kedokteran (koas), residen, atau peserta didik profesi lain. Mencatat kegiatan pendidikan klinik (logbook) dan melihat jadwal/penugasan di bawah supervisi pembimbing.',
    alur: ['Buka <a href="#m-pendidikan">Pendidikan Klinik</a>: penugasan &amp; jadwal stase.', 'Catat kegiatan/logbook harian.', 'Ajukan penilaian kepada pembimbing.'],
    utama: ['/pendidikan'],
  },
  PENELITI: {
    tugas: 'Peneliti internal/eksternal. Mendaftarkan protokol penelitian, memantau status persetujuan etik, dan mengajukan permintaan data penelitian sesuai izin.',
    alur: ['Buka <a href="#m-penelitian">Registrasi Penelitian</a>.', 'Daftarkan protokol dan unggah dokumen persetujuan etik.', 'Pantau status dan laporkan kemajuan penelitian.'],
    utama: ['/penelitian'],
  },
};

const URUT = [
  ['peran-administrator', 'Administrator', ['SUPERADMIN', 'ADMIN']],
  ['peran-klinis', 'Pelayanan klinis', ['DOKTER', 'PERAWAT', 'KEPALA_UNIT', 'MPP', 'TERAPIS', 'NUTRISIONIS']],
  ['peran-penunjang', 'Penunjang &amp; layanan pendukung', ['APOTEKER', 'KEPALA_FARMASI', 'LAB', 'RADIOLOGI', 'PETUGAS_CSSD', 'PETUGAS_AMBULANS', 'PETUGAS_JENAZAH', 'PETUGAS_KEBERSIHAN']],
  ['peran-admisi-rm', 'Pendaftaran, rekam medis &amp; klaim', ['PENDAFTARAN', 'REKAM_MEDIS', 'KODER']],
  ['peran-keuangan', 'Keuangan, logistik &amp; SDM', ['KASIR', 'KEUANGAN', 'LOGISTIK', 'SDM']],
  ['peran-manajemen', 'Manajemen, komite &amp; tim', ['MANAJEMEN', 'KOMITE_MEDIK', 'KOMITE_MUTU', 'TIM_PPRA', 'TIM_PK_JKN', 'K3RS_KESLING']],
  ['peran-pendidikan', 'Pendidikan &amp; penelitian', ['PESERTA_DIDIK', 'PENELITI']],
];
const semua = URUT.flatMap((u) => u[2]);
const hilang = M.peran.filter((p) => !semua.includes(p.kode)).map((p) => p.kode);
if (hilang.length) throw new Error('Peran belum diurutkan: ' + hilang.join(', '));
for (const k of semua) if (!P[k]) throw new Error('Deskripsi peran hilang: ' + k);
const peranDari = Object.fromEntries(M.peran.map((p) => [p.kode, p]));

function daftarMenu(p) {
  const baris = [];
  for (const g of M.grup) {
    const items = g.items.filter((i) => p.menu.includes(i.href));
    if (!items.length) continue;
    const semuaGrup = items.length === g.items.length && g.items.length > 1;
    baris.push(`<li><b>${esc(g.label)}</b>${semuaGrup ? ' <span class="lencana">semua</span>' : ''} — ${items.map((i) => `<a href="#${idMenu(i.href)}">${esc(i.label)}</a>`).join(', ')}</li>`);
  }
  return `<ul>${baris.join('')}</ul>`;
}
function babRelevan(kode) {
  const hasil = [];
  for (const h of P[kode].utama) {
    const b = babDari.get(idMenu(h));
    const t = b ? `<a href="#${b.id}">${esc(b.judul)}</a>` : esc(grupDari[h]);
    if (!hasil.includes(t)) hasil.push(t);
  }
  return hasil.slice(0, 3).join(', ');
}

let out = `<section class="bab" id="bab-peran">
  <h1 id="bab-peran-judul">Peran Pengguna &amp; Akun</h1>
  <p class="pengantar">Setiap akun SIMRS memiliki satu <b>peran</b>. Peran menentukan menu yang tampil di sidebar dan tindakan yang boleh dilakukan
    (melihat, menambah, mengubah, menyetujui). Bab ini menjelaskan ${M.peran.length} peran bawaan: tugas utamanya, alur kerja harian,
    akun latihan, dan daftar menu yang dilihat — setiap nama menu dapat diklik untuk langsung membuka penjelasannya.</p>

  <h2 id="peran-cara-kerja">Cara kerja peran &amp; hak akses</h2>
  <ul>
    <li><b>Satu akun, satu peran.</b> Peran diberikan oleh Admin RS di menu <a href="#m-pengguna">Pengguna &amp; Akses</a> sesuai jabatan Anda.
      Bila tugas Anda berubah (mutasi, rangkap jabatan), minta Admin RS menyesuaikan peran — jangan meminjam akun rekan.</li>
    <li><b>Menu menyesuaikan peran.</b> Menu yang tidak termasuk peran Anda tidak tampil. Bila Anda membuka alamatnya langsung, muncul layar
      <span class="ui">Anda tidak memiliki akses</span>.</li>
    <li><b>Tombol juga menyesuaikan izin.</b> Dalam satu halaman, sebagian tombol (mis. <span class="ui">Hapus</span>, <span class="ui">Setujui</span>,
      <span class="ui">Batalkan</span>) hanya tampil bagi peran yang berwenang. Bab-bab menu menyebutkan bila suatu tombol khusus peran tertentu.</li>
    <li><b>Pembatasan unit &amp; pasien rahasia.</b> Petugas klinis dapat dibatasi hanya melihat pasien di unitnya. Pasien bertanda rahasia
      hanya dapat dibuka petugas yang berwenang, dan setiap pembukaan rekam medis tercatat di jejak audit.</li>
    <li><b>Menu tiap peran dapat diatur.</b> Super Admin dapat menambah atau menyembunyikan menu per peran (Konsol Super Admin), sehingga
      daftar menu di RS Anda bisa sedikit berbeda dari buku ini.</li>
  </ul>
  <div class="catatan penting"><b>Akun latihan — hanya untuk pelatihan</b>Akun yang dicantumkan di bab ini (mis. <span class="akun">kasir.lina</span>)
    dengan password <code>${esc(M.password)}</code> hanya tersedia di <b>lingkungan pelatihan</b>. Di SIMRS rumah sakit yang sebenarnya, setiap petugas
    memiliki akun pribadi dari Admin RS, wajib mengganti password pada login pertama, dan tidak boleh memakai akun bersama.</div>

  <h2 id="peran-ringkasan">Ringkasan peran</h2>
  <table><thead><tr><th>Peran</th><th>Akun latihan</th><th>Jumlah menu</th><th>Bab paling relevan</th></tr></thead><tbody>
`;
for (const [, , kodes] of URUT) for (const k of kodes) {
  const p = peranDari[k];
  out += `    <tr><td><a href="#peran-${k.toLowerCase().replace(/_/g, '-')}">${esc(p.nama)}</a></td><td><span class="akun">${esc(p.akun)}</span></td><td>${p.menu.length}</td><td>${babRelevan(k)}</td></tr>\n`;
}
out += `  </tbody></table>
  <p>Jumlah menu termasuk menu umum yang dimiliki semua peran: <a href="#m-dashboard">Dashboard</a>, <a href="#m-saya">Layanan Mandiri Pegawai</a>,
    dan <a href="#m-lapor-insiden">Lapor Insiden</a> (setiap petugas wajib dapat melaporkan insiden keselamatan pasien).</p>
`;

for (const [idGrup, judulGrup, kodes] of URUT) {
  out += `\n  <h2 id="${idGrup}">Peran ${judulGrup.charAt(0).toLowerCase() + judulGrup.slice(1)}</h2>\n`;
  for (const k of kodes) {
    const p = peranDari[k];
    const d = P[k];
    const lain = (p.akun_lain ?? []).length ? ` Akun latihan lain dengan peran yang sama: ${p.akun_lain.map((a) => `<span class="akun">${esc(a)}</span>`).join(' ')}.` : '';
    const ada = fs.existsSync(path.join(ROOT, 'img', 'peran', `${k.toLowerCase()}.jpg`));
    out += `  <div class="kolom2">
  <div class="peran" id="peran-${k.toLowerCase().replace(/_/g, '-')}">
    <h3>${esc(p.nama)}</h3>
    <p><b>Akun latihan:</b> <span class="akun">${esc(p.akun)}</span> · password <code>${esc(M.password)}</code> · <span class="lencana">${p.menu.length} menu</span>${lain}</p>
    <p><b>Tugas utama:</b> ${d.tugas}</p>
    <p><b>Alur kerja harian:</b></p>
    <ol class="urut">${d.alur.map((a) => `<li>${a}</li>`).join('')}</ol>
${d.catatan ? `    <div class="catatan penting"><b>Penting</b>${d.catatan}</div>\n` : ''}  </div>
${ada ? `  <figure class="kecil"><img src="img/peran/${k.toLowerCase()}.jpg" alt=""><figcaption>Login sebagai ${esc(p.nama)}: kelompok menu (1), nama &amp; peran (2).</figcaption></figure>\n` : ''}  </div>
  <p><b>Menu yang terlihat</b> (${p.menu.length}${k === 'SUPERADMIN' ? ' — seluruh menu SIMRS' : ''}):</p>
  ${daftarMenu(p)}
`;
  }
}
out += `</section>\n`;
fs.writeFileSync(path.join(ROOT, 'bab', '02-peran.html'), out);
console.log('02-peran.html ditulis;', babDari.size, 'menu terpetakan ke bab lain');
