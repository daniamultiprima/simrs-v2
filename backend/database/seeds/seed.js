/**
 * DATA AWAL (seed) — aman dijalankan berulang kali (idempotent).
 *
 *   npm run db:seed
 *
 * Membuat: peran bawaan, akun admin, referensi, penjamin, kelas, unit contoh,
 * pengaturan default, template formulir asesmen, contoh layanan/tarif, obat,
 * ICD-10/ICD-9 umum, dokter & kamar contoh.
 *
 * Password admin: dari env SEED_ADMIN_PASSWORD, atau dibuat acak & ditampilkan
 * SEKALI di console. Segera ganti setelah login pertama.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';
import '../../src/config/load-env.js';
import { FORM_TEMPLATES } from './form-templates.js';
import { terapkanStandar } from './standar.js';

const { DB_HOST = '127.0.0.1', DB_PORT = '3306', DB_USER = 'root', DB_PASSWORD = '', DB_NAME = 'simrs_v2' } = process.env;

const conn = await mysql.createConnection({
  host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD, database: DB_NAME, charset: 'utf8mb4',
});
const q = (sql, params = []) => conn.query(sql, params).then(([r]) => r);
const json = (v) => JSON.stringify(v);

console.log('🌱 Mengisi data awal...');

// ---------------------------------------------------------------------------
// 1. Peran bawaan
// ---------------------------------------------------------------------------
const PERAN = [
  ['SUPERADMIN', 'Super Admin', 'Akses penuh seluruh sistem', ['*']],
  ['ADMIN', 'Admin RS', 'Master data, pengguna, pengaturan', ['dashboard.lihat', 'master.lihat', 'master.kelola', 'pengguna.lihat', 'pengguna.kelola', 'pengaturan.lihat', 'pengaturan.ubah', 'audit.lihat', 'laporan.lihat', 'laporan.ekspor']],
  ['PENDAFTARAN', 'Petugas Pendaftaran', 'Admisi, antrean, data pasien', ['dashboard.lihat', 'pasien.lihat', 'pasien.tambah', 'pasien.ubah', 'antrean.lihat', 'antrean.kelola', 'pendaftaran.lihat', 'pendaftaran.tambah', 'pendaftaran.ubah', 'pendaftaran.batal', 'rawat_inap.lihat', 'rawat_inap.kelola_bed']],
  ['DOKTER', 'Dokter', 'Pemeriksaan, CPPT, diagnosis, order, resep', ['dashboard.lihat', 'pasien.lihat', 'antrean.lihat', 'antrean.kelola', 'rawat_jalan.lihat', 'rawat_jalan.layani', 'igd.lihat', 'igd.layani', 'rawat_inap.lihat', 'rawat_inap.layani', 'rme.lihat', 'rme.tulis', 'rme.verifikasi', 'lab.lihat', 'lab.order', 'radiologi.lihat', 'radiologi.order', 'farmasi.lihat', 'farmasi.resep', 'surat.lihat', 'surat.tambah']],
  ['PERAWAT', 'Perawat / Bidan', 'Asesmen keperawatan, TTV, CPPT', ['dashboard.lihat', 'pasien.lihat', 'antrean.lihat', 'antrean.kelola', 'rawat_jalan.lihat', 'rawat_jalan.layani', 'igd.lihat', 'igd.layani', 'rawat_inap.lihat', 'rawat_inap.layani', 'rawat_inap.kelola_bed', 'rme.lihat', 'rme.tulis', 'lab.lihat', 'lab.order', 'radiologi.lihat', 'radiologi.order', 'farmasi.lihat']],
  ['APOTEKER', 'Apoteker / TTK', 'Telaah & penyerahan obat, stok', ['dashboard.lihat', 'pasien.lihat', 'antrean.lihat', 'antrean.kelola', 'rme.lihat', 'farmasi.lihat', 'farmasi.telaah', 'farmasi.serah', 'farmasi.stok', 'laporan.lihat']],
  ['LAB', 'Petugas Laboratorium', 'Proses & hasil lab', ['dashboard.lihat', 'pasien.lihat', 'rme.lihat', 'lab.lihat', 'lab.proses', 'lab.validasi']],
  ['RADIOLOGI', 'Petugas Radiologi', 'Proses & hasil radiologi', ['dashboard.lihat', 'pasien.lihat', 'rme.lihat', 'radiologi.lihat', 'radiologi.proses', 'radiologi.validasi']],
  ['KASIR', 'Kasir', 'Tagihan & pembayaran', ['dashboard.lihat', 'pasien.lihat', 'antrean.lihat', 'antrean.kelola', 'kasir.lihat', 'kasir.bayar', 'kasir.final', 'laporan.lihat']],
  ['REKAM_MEDIS', 'Rekam Medis', 'Koding, kelengkapan RM, surat, laporan', ['dashboard.lihat', 'pasien.lihat', 'pasien.ubah', 'rme.lihat', 'surat.lihat', 'surat.tambah', 'laporan.lihat', 'laporan.ekspor', 'rawat_jalan.lihat', 'igd.lihat', 'rawat_inap.lihat']],
  ['MANAJEMEN', 'Manajemen', 'Dashboard & laporan', ['dashboard.lihat', 'laporan.lihat', 'laporan.ekspor', 'audit.lihat']],
];
// Tingkatan (tangga) peran: 100 Super Admin > 80 Admin RS > 60 Kepala Unit/Manajemen > 40 Staf.
PERAN.push(['KEPALA_UNIT', 'Kepala Instalasi / Ruangan', 'Memantau unit, verifikasi & persetujuan', ['dashboard.lihat', 'pasien.lihat', 'rawat_jalan.lihat', 'igd.lihat', 'rawat_inap.lihat', 'rme.lihat', 'rme.verifikasi', 'laporan.lihat', 'laporan.ekspor', 'antrean.lihat']]);
const LEVEL_PERAN = { SUPERADMIN: 100, ADMIN: 80, MANAJEMEN: 60, KEPALA_UNIT: 60 };
for (const [kode, nama, deskripsi, izin] of PERAN) {
  await q(
    `INSERT INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES (?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE nama = VALUES(nama), deskripsi = VALUES(deskripsi)`,
    [kode, nama, LEVEL_PERAN[kode] ?? 40, deskripsi, json(izin)],
  );
}

// ---------------------------------------------------------------------------
// 1b. Izin modul lanjutan untuk peran bawaan + peran fungsional baru.
//     Digabung (union) dengan izin yang sudah ada → aman dijalankan berulang,
//     dan TIDAK menghapus penyesuaian yang sudah dibuat Admin RS.
// ---------------------------------------------------------------------------
const PERAN_BARU = [
  ['KEUANGAN', 'Staf Keuangan & Akuntansi', 'Jurnal, piutang, utang, kas & bank, aset', 40],
  ['SDM', 'Staf SDM & Kepegawaian', 'Data pegawai, jadwal, presensi, cuti, penggajian', 40],
  ['LOGISTIK', 'Staf Logistik & Pengadaan', 'PR, PO, penerimaan, gudang, aset & alat', 40],
  ['KOMITE_MUTU', 'Komite Mutu & PPI', 'Indikator mutu, insiden, risiko, PPI, kepuasan', 60],
  ['KODER', 'Koder & Klaim JKN', 'Koding ICD, kelengkapan RM, klaim BPJS', 40],
  ['NUTRISIONIS', 'Nutrisionis / Gizi', 'Asesmen gizi, order diet, distribusi makanan', 40],
];
for (const [kode, nama, deskripsi, level] of PERAN_BARU) {
  await q('INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES (?, ?, ?, ?, ?, 1)', [kode, nama, level, deskripsi, json(['dashboard.lihat'])]);
}
const IZIN_TAMBAHAN = {
  ADMIN: ['pengaturan.format_dokumen', 'pasien.gabung', 'paket.lihat', 'paket.kelola', 'notifikasi.kelola', 'portal.kelola', 'keamanan.sesi', 'keamanan.akses_log', 'keamanan.btg_tinjau', 'keamanan.integritas', 'rm.koreksi', 'cdss.kelola', 'pathway.kelola'],
  PENDAFTARAN: ['bpjs.lihat', 'bpjs.sep', 'bpjs.rujukan', 'bpjs.kontrol', 'bpjs.antrean', 'consent.lihat', 'consent.buat', 'portal.kelola', 'penjamin.lihat', 'mcu.lihat', 'mcu.daftar'],
  DOKTER: ['konsul.minta', 'konsul.jawab', 'emar.lihat', 'bmhp.pakai', 'visite.kelola', 'consent.lihat', 'consent.buat', 'ok.lihat', 'ok.jadwal', 'ok.layani', 'gizi.lihat', 'pa.lihat', 'pa.order', 'mikro.lihat', 'mikro.order', 'endoskopi.lihat', 'endoskopi.order', 'hd.lihat', 'hd.layani', 'mcu.lihat', 'mcu.periksa', 'mcu.simpulkan', 'paket.lihat', 'paket.terapkan', 'bpjs.lihat', 'bpjs.kontrol', 'rujukan.lihat', 'rujukan.kelola', 'ikp.lapor'],
  PERAWAT: ['konsul.minta', 'emar.lihat', 'emar.beri', 'bmhp.pakai', 'askep.tulis', 'consent.lihat', 'consent.buat', 'ok.lihat', 'ok.layani', 'gizi.lihat', 'pa.order', 'mikro.order', 'hd.lihat', 'hd.layani', 'mcu.lihat', 'mcu.periksa', 'paket.lihat', 'paket.terapkan', 'ppi.lihat', 'ppi.input', 'ikp.lapor'],
  APOTEKER: ['emar.lihat', 'cdss.kelola', 'logistik.lihat', 'logistik.minta', 'logistik.terima', 'ikp.lapor'],
  LAB: ['pa.lihat', 'pa.proses', 'pa.validasi', 'mikro.lihat', 'mikro.proses', 'mikro.validasi', 'mcu.lihat', 'mcu.periksa', 'ikp.lapor'],
  RADIOLOGI: ['endoskopi.lihat', 'endoskopi.proses', 'endoskopi.validasi', 'mcu.lihat', 'mcu.periksa', 'ikp.lapor'],
  // kasir.item / kasir.deposit ikut ke ADMIN lewat DIKELOLA_ADMIN (gabungan dihitung di bawah).
  KASIR: ['penjamin.lihat', 'penjamin.invoice', 'piutang.lihat', 'mcu.lihat', 'ikp.lapor', 'kasir.item', 'kasir.deposit'],
  REKAM_MEDIS: ['pasien.gabung', 'klaim.lihat', 'klaim.koding', 'rm.koreksi', 'satusehat.lihat', 'pelaporan.lihat', 'pelaporan.ekspor', 'rujukan.lihat', 'bpjs.lihat', 'bpjs.monitoring', 'ikp.lapor'],
  MANAJEMEN: ['mutu.lihat', 'kepuasan.lihat', 'akuntansi.lihat', 'akuntansi.laporan', 'pelaporan.lihat', 'klaim.lihat', 'sdm.lihat', 'logistik.lihat'],
  KEPALA_UNIT: ['mutu.lihat', 'mutu.input', 'logistik.lihat', 'logistik.minta', 'logistik.setujui', 'sdm.lihat', 'sdm.setujui', 'sdm.jadwal', 'ikp.lapor', 'ikp.kelola'],
  KEUANGAN: ['akuntansi.lihat', 'akuntansi.jurnal', 'akuntansi.laporan', 'akuntansi.master', 'piutang.lihat', 'piutang.kelola', 'hutang.lihat', 'hutang.kelola', 'kasbank.lihat', 'kasbank.kelola', 'aset.lihat', 'aset.kelola', 'penjamin.lihat', 'penjamin.invoice', 'kasir.lihat', 'kasir.deposit_setuju', 'laporan.lihat', 'laporan.ekspor', 'klaim.lihat'],
  SDM: ['sdm.lihat', 'sdm.kelola', 'sdm.jadwal', 'sdm.presensi', 'gaji.lihat', 'gaji.proses', 'laporan.lihat'],
  LOGISTIK: ['logistik.lihat', 'logistik.minta', 'logistik.beli', 'logistik.terima', 'logistik.gudang', 'logistik.pemasok', 'alat.lihat', 'alat.kelola', 'farmasi.lihat', 'laporan.lihat'],
  KOMITE_MUTU: ['mutu.lihat', 'mutu.input', 'mutu.kelola', 'ikp.lapor', 'ikp.kelola', 'risiko.kelola', 'ppi.lihat', 'ppi.input', 'kepuasan.lihat', 'komplain.kelola', 'laporan.lihat', 'pathway.kelola'],
  KODER: ['pasien.lihat', 'rme.lihat', 'klaim.lihat', 'klaim.koding', 'klaim.kelola', 'bpjs.lihat', 'bpjs.lpk', 'bpjs.monitoring', 'laporan.lihat', 'pelaporan.lihat'],
  NUTRISIONIS: ['pasien.lihat', 'rme.lihat', 'rme.tulis', 'rawat_inap.lihat', 'gizi.lihat', 'gizi.kelola', 'ikp.lapor'],
};
// Modul unit & pelaporan wajib (migrasi 270–281): bank darah, CSSD, ambulans, rehab medik,
// odontogram, jenazah, retensi/berkas RM, surveilans, imunisasi, TTE. Izin `surveilans.siha`
// (data HIV/IMS) sengaja TIDAK diberikan ke peran mana pun — Admin memberikannya hanya ke petugas PDP.
for (const [kode, nama, deskripsi] of [
  ['TERAPIS', 'Fisioterapis / Terapis Rehab Medik', 'Sesi terapi KFR (fisioterapi, okupasi, wicara)'],
  ['PETUGAS_CSSD', 'Petugas CSSD', 'Penerimaan, sterilisasi, distribusi & recall alat steril'],
  ['PETUGAS_AMBULANS', 'Petugas Ambulans', 'Order, penugasan armada & kru, catatan perjalanan'],
  ['PETUGAS_JENAZAH', 'Petugas Pemulasaraan Jenazah', 'Register, pemulasaraan & serah terima jenazah'],
]) {
  await q('INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES (?, ?, 40, ?, ?, 1)', [kode, nama, deskripsi, json(['dashboard.lihat'])]);
}
const IZIN_MODUL_UNIT = {
  ADMIN: ['retensi_rm.lihat', 'retensi_rm.setujui', 'jenazah.kelola', 'tte.lihat', 'tte.kelola'],
  PENDAFTARAN: ['ambulans.lihat', 'ambulans.pesan', 'berkas_rm.lihat', 'berkas_rm.kelola'],
  DOKTER: ['darah.lihat', 'darah.minta', 'ambulans.pesan', 'rehab.lihat', 'rehab.asesmen', 'odontogram.lihat', 'odontogram.tulis', 'jenazah.lihat', 'imunisasi.lihat', 'imunisasi.catat', 'tte.tandatangan', 'surveilans.lihat'],
  PERAWAT: ['darah.lihat', 'darah.minta', 'ambulans.lihat', 'ambulans.pesan', 'rehab.lihat', 'odontogram.lihat', 'jenazah.lihat', 'jenazah.layani', 'imunisasi.lihat', 'imunisasi.catat'],
  APOTEKER: ['surveilans.ekspor'],
  LAB: ['darah.lihat', 'darah.proses', 'darah.kelola'],
  KASIR: ['ambulans.lihat', 'jenazah.lihat'],
  REKAM_MEDIS: ['rehab.lihat', 'odontogram.lihat', 'retensi_rm.lihat', 'retensi_rm.kelola', 'berkas_rm.lihat', 'berkas_rm.kelola', 'jenazah.lihat', 'surveilans.lihat', 'surveilans.kelola', 'surveilans.ekspor', 'imunisasi.lihat', 'tte.lihat', 'tte.unggah'],
  MANAJEMEN: ['darah.lihat', 'cssd.lihat', 'ambulans.lihat', 'rehab.lihat', 'retensi_rm.lihat', 'retensi_rm.setujui', 'jenazah.lihat', 'surveilans.lihat'],
  KEPALA_UNIT: ['darah.lihat', 'cssd.lihat', 'ambulans.lihat', 'rehab.lihat', 'retensi_rm.lihat', 'retensi_rm.musnahkan', 'berkas_rm.lihat', 'tte.tandatangan'],
  LOGISTIK: ['cssd.lihat', 'ambulans.lihat', 'surveilans.ekspor'],
  KOMITE_MUTU: ['darah.lihat', 'cssd.lihat', 'surveilans.lihat', 'surveilans.kelola'],
  KODER: ['rehab.lihat', 'odontogram.lihat', 'tte.unggah'],
  TERAPIS: ['pasien.lihat', 'rme.lihat', 'rawat_jalan.lihat', 'rawat_inap.lihat', 'rehab.lihat', 'rehab.terapi'],
  PETUGAS_CSSD: ['cssd.lihat', 'cssd.proses', 'cssd.kelola'],
  PETUGAS_AMBULANS: ['ambulans.lihat', 'ambulans.pesan', 'ambulans.tugaskan', 'ambulans.kelola'],
  PETUGAS_JENAZAH: ['pasien.lihat', 'jenazah.lihat', 'jenazah.layani', 'jenazah.kelola'],
};
for (const [kode, v] of Object.entries(IZIN_MODUL_UNIT)) IZIN_TAMBAHAN[kode] = [...(IZIN_TAMBAHAN[kode] ?? []), ...v];
// Dashboard Direksi (BI, migrasi 664): manajemen/direksi & Admin RS (rupiah tetap butuh laporan.keuangan).
for (const kode of ['MANAJEMEN', 'ADMIN']) IZIN_TAMBAHAN[kode] = [...(IZIN_TAMBAHAN[kode] ?? []), 'bi.lihat', 'bi.kelola'];
// [PDP/downtime/asesmen keamanan] Sama dengan migrasi 623. `pdp.dpo` tidak diberikan ke peran mana pun.
const IZIN_PDP_DOWNTIME = {
  ADMIN: ['pdp.lihat', 'pdp.kelola', 'pdp.insiden', 'permintaan_data.lihat', 'permintaan_data.kelola', 'permintaan_data.setujui', 'permintaan_data.serahkan', 'downtime.lihat', 'downtime.kelola', 'downtime.snapshot', 'asesmen_keamanan.lihat', 'asesmen_keamanan.kelola'],
  REKAM_MEDIS: ['pdp.lihat', 'permintaan_data.lihat', 'permintaan_data.kelola', 'permintaan_data.serahkan', 'downtime.lihat'],
  MANAJEMEN: ['pdp.lihat', 'permintaan_data.lihat', 'permintaan_data.setujui', 'downtime.lihat', 'asesmen_keamanan.lihat'],
  KEPALA_UNIT: ['permintaan_data.lihat', 'permintaan_data.setujui', 'downtime.lihat', 'downtime.snapshot'],
  DOKTER: ['downtime.lihat'], PERAWAT: ['downtime.lihat'], PENDAFTARAN: ['downtime.lihat'], APOTEKER: ['downtime.lihat'],
};
for (const [kode, v] of Object.entries(IZIN_PDP_DOWNTIME)) IZIN_TAMBAHAN[kode] = [...(IZIN_TAMBAHAN[kode] ?? []), ...v];
for (const [kode, tambah] of Object.entries(IZIN_TAMBAHAN)) {
  const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
  if (!row) continue;
  const lama = Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]');
  if (lama.includes('*')) continue;
  const baru = [...new Set([...lama, ...tambah])];
  if (baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
}

// 1c. Izin Impor Data massal (modules/impor) — union, idempoten (lihat migrasi 250).
for (const [kode, tambah] of Object.entries({
  ADMIN: ['impor.lihat', 'impor.proses'], KEUANGAN: ['impor.lihat', 'impor.proses'], SDM: ['impor.lihat', 'impor.proses'],
  LOGISTIK: ['impor.lihat', 'impor.proses'], REKAM_MEDIS: ['impor.lihat'],
})) {
  const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
  const lama = row ? (Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]')) : ['*'];
  const baru = [...new Set([...lama, ...tambah])];
  if (!lama.includes('*') && baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
}

// 1c-jp. JASA PELAYANAN berbasis aturan (migrasi 663) — union, idempoten. Bukan peran pelayanan → tidak ke ADMIN.
for (const [kode, tambah] of Object.entries({ SDM: ['jaspel.lihat', 'jaspel.kelola'], KEUANGAN: ['jaspel.lihat'], MANAJEMEN: ['jaspel.lihat'] })) {
  const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
  if (!row) continue;
  const lama = Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]');
  const baru = [...new Set([...lama, ...tambah])];
  if (!lama.includes('*') && baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
}

// 1c-kk. KLINIS KRITIS (migrasi 640–643): ICU flowsheet & RRT/Code Blue — union, idempoten.
//        Harus SEBELUM blok 1d agar ADMIN ikut memegang izin peran yang dikelolanya.
for (const [kode, tambah] of Object.entries({
  DOKTER: ['icu.lihat', 'icu.tulis', 'rrt.lihat', 'rrt.aktifkan', 'rrt.respon'],
  PERAWAT: ['icu.lihat', 'icu.tulis', 'rrt.lihat', 'rrt.aktifkan'],
  KEPALA_UNIT: ['icu.lihat', 'rrt.lihat'],
  KOMITE_MUTU: ['rrt.lihat'],
  MANAJEMEN: ['rrt.lihat'],
})) {
  const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
  if (!row) continue;
  const lama = Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]');
  const baru = [...new Set([...lama, ...tambah])];
  if (!lama.includes('*') && baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
}

// 1c-prm. PENGKAJIAN REKAM MEDIS (migrasi 662, MRMIK 12) — union, idempoten. Sebelum blok 1d (ADMIN ikut).
for (const [kode, tambah] of Object.entries({
  REKAM_MEDIS: ['pengkajian_rm.lihat', 'pengkajian_rm.kaji', 'pengkajian_rm.kelola'],
  KODER: ['pengkajian_rm.lihat', 'pengkajian_rm.kaji'],
  KOMITE_MUTU: ['pengkajian_rm.lihat', 'pengkajian_rm.kaji'],
  MANAJEMEN: ['pengkajian_rm.lihat'],
})) {
  const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
  if (!row) continue;
  const lama = Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]');
  const baru = [...new Set([...lama, ...tambah])];
  if (!lama.includes('*') && baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
}

// 1c-fk. KESELAMATAN OBAT & FARMASI KLINIS (migrasi 650–654) — union, idempoten. Peran TIM_PPRA
//        dibuat migrasi 654. KEPALA_FARMASI dibuat di blok 1d → diberi izin sesudahnya (blok 1d-fk).
const IZIN_FARMASI_KLINIS = {
  DOKTER: ['alergi.lihat', 'alergi.catat', 'alergi.verifikasi', 'formularium.lihat', 'ppra.lihat', 'ppra.ajukan', 'meso.lihat', 'meso.lapor', 'pto.lihat'],
  PERAWAT: ['alergi.lihat', 'alergi.catat', 'meso.lihat', 'meso.lapor', 'udd.lihat', 'udd.terima'],
  PENDAFTARAN: ['alergi.lihat', 'alergi.catat'],
  APOTEKER: ['alergi.lihat', 'alergi.catat', 'alergi.verifikasi', 'formularium.lihat', 'ppra.lihat', 'ppra.evaluasi', 'meso.lihat', 'meso.lapor', 'meso.kelola', 'pto.lihat', 'pto.tulis', 'udd.lihat', 'udd.siapkan', 'farmasi_klinis.semua_ruang'],
  TIM_PPRA: ['dashboard.lihat', 'pasien.lihat', 'rme.lihat', 'alergi.lihat', 'formularium.lihat', 'ppra.lihat', 'ppra.setujui', 'ppra.evaluasi', 'prognas.lihat', 'laporan.lihat'],
  NUTRISIONIS: ['alergi.lihat', 'prognas.lihat'],
  REKAM_MEDIS: ['alergi.lihat', 'prognas.lihat', 'prognas.ekspor'],
  KOMITE_MUTU: ['ppra.lihat', 'meso.lihat', 'prognas.lihat'],
  MANAJEMEN: ['ppra.lihat', 'prognas.lihat'],
  KEPALA_UNIT: ['alergi.lihat'],
  // ADMIN = gabungan izin peran yang ia kelola (aturan 470); ppra.setujui milik Tim PPRA (dikelola Super Admin).
  ADMIN: ['alergi.lihat', 'alergi.catat', 'alergi.verifikasi', 'formularium.lihat', 'formularium.kelola', 'ppra.lihat', 'ppra.ajukan', 'ppra.evaluasi', 'ppra.kelola',
    'meso.lihat', 'meso.lapor', 'meso.kelola', 'pto.lihat', 'pto.tulis', 'udd.lihat', 'udd.siapkan', 'udd.terima', 'prognas.lihat', 'prognas.ekspor', 'farmasi_klinis.semua_ruang'],
  KEPALA_FARMASI: ['alergi.lihat', 'alergi.catat', 'alergi.verifikasi', 'formularium.lihat', 'formularium.kelola', 'ppra.lihat', 'ppra.evaluasi', 'ppra.kelola', 'meso.lihat',
    'meso.lapor', 'meso.kelola', 'pto.lihat', 'pto.tulis', 'udd.lihat', 'udd.siapkan', 'prognas.lihat', 'prognas.ekspor', 'farmasi_klinis.semua_ruang'],
};
const beriIzinFarmasiKlinis = async (kodes) => {
  for (const kode of kodes) {
    const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
    if (!row) continue;
    const lama = Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]');
    const baru = [...new Set([...lama, ...IZIN_FARMASI_KLINIS[kode]])];
    if (!lama.includes('*') && baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
  }
};
await beriIzinFarmasiKlinis(Object.keys(IZIN_FARMASI_KLINIS).filter((k) => k !== 'KEPALA_FARMASI'));

// 1e. MANAJEMEN BED, KEPATUHAN KRIS & MPP (migrasi 634; P1-07, P1-08, P2-03) — union, idempoten.
//     Peran baru MPP (Manajer Pelayanan Pasien) & PETUGAS_KEBERSIHAN (housekeeping bed).
{
  for (const [kode, nama, deskripsi] of [
    ['MPP', 'Manajer Pelayanan Pasien (MPP)', 'Skrining, asesmen, perencanaan & monitoring kasus; discharge planning'],
    ['PETUGAS_KEBERSIHAN', 'Petugas Kebersihan Ruang Rawat', 'Tugas kebersihan bed (housekeeping) & status siap pakai'],
  ]) {
    await q('INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES (?, ?, 40, ?, ?, 1)', [kode, nama, deskripsi, json(['dashboard.lihat'])]);
  }
  const IZIN_BED_KRIS_MPP = {
    PENDAFTARAN: ['bed.lihat', 'bed.permintaan'],
    DOKTER: ['bed.lihat', 'bed.permintaan', 'bed.pulang', 'mpp.lihat'],
    PERAWAT: ['bed.lihat', 'bed.permintaan', 'bed.kebersihan', 'bed.pulang', 'mpp.lihat'],
    KEPALA_UNIT: ['bed.lihat', 'bed.pulang', 'kris.lihat', 'mpp.lihat', 'mpp.tulis'],
    MANAJEMEN: ['bed.lihat', 'kris.lihat', 'mpp.lihat'],
    KOMITE_MUTU: ['kris.lihat', 'mpp.lihat'],
    ADMIN: ['kris.lihat', 'kris.kelola', 'bed.lihat', 'bed.permintaan', 'bed.kebersihan', 'bed.pulang', 'mpp.lihat', 'mpp.tulis'],
    MPP: ['dashboard.lihat', 'pasien.lihat', 'rme.lihat', 'rawat_inap.lihat', 'bed.lihat', 'bed.pulang', 'mpp.lihat', 'mpp.tulis'],
    PETUGAS_KEBERSIHAN: ['dashboard.lihat', 'bed.lihat', 'bed.kebersihan'],
  };
  for (const [kode, tambah] of Object.entries(IZIN_BED_KRIS_MPP)) {
    const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
    if (!row) continue;
    const lama = Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]');
    const baru = [...new Set([...lama, ...tambah])];
    if (!lama.includes('*') && baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
  }
}

// 1d. AKSES BERJENJANG (lihat migrasi 470 & docs/KEAMANAN.md) — union, idempoten.
//     - KEPALA_FARMASI: satu-satunya peran bawaan dengan farmasi.semua_depo (petugas lain
//       dibatasi depo pada unit kerja akunnya).
//     - Laporan per peran: laporan.kasir / keuangan / klinis / operasional.
//     - ADMIN memegang gabungan izin peran pelayanan yang ia kelola, karena penetapan peran
//       mensyaratkan "izin peran ⊆ izin aktor" (Super Admin dikecualikan). Akun Keuangan, SDM,
//       Logistik, Manajemen & Kepala Unit dikelola Super Admin (pemisahan tugas).
//     BLOK INI HARUS TETAP SETELAH SEMUA PEMBERIAN IZIN PERAN LAIN.
await q('INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES (?, ?, 60, ?, ?, 1)', [
  'KEPALA_FARMASI', 'Kepala Instalasi Farmasi', 'Supervisi seluruh depo farmasi: telaah, penyerahan, stok, laporan farmasi', json(['dashboard.lihat']),
]);
const IZIN_AKSES_470 = {
  KEPALA_FARMASI: ['dashboard.lihat', 'pasien.lihat', 'antrean.lihat', 'antrean.kelola', 'rme.lihat', 'farmasi.lihat', 'farmasi.telaah', 'farmasi.serah', 'farmasi.stok', 'farmasi.semua_depo',
    'laporan.lihat', 'laporan.ekspor', 'laporan.operasional', 'emar.lihat', 'cdss.kelola', 'logistik.lihat', 'logistik.minta', 'logistik.terima', 'ikp.lapor'],
  ADMIN: ['laporan.operasional'],
  APOTEKER: ['laporan.operasional'],
  KASIR: ['laporan.kasir'],
  REKAM_MEDIS: ['laporan.klinis', 'laporan.operasional'],
  KODER: ['laporan.klinis', 'laporan.operasional'],
  MANAJEMEN: ['laporan.keuangan', 'laporan.klinis', 'laporan.operasional', 'laporan.kasir'],
  KEPALA_UNIT: ['laporan.klinis', 'laporan.operasional'],
  KEUANGAN: ['laporan.keuangan', 'laporan.kasir', 'laporan.operasional'],
  LOGISTIK: ['laporan.operasional'],
  KOMITE_MUTU: ['laporan.klinis', 'laporan.operasional'],
};
const izinPeran = async (kode) => {
  const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
  return row ? { id: row.id, izin: Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]') } : null;
};
for (const [kode, tambah] of Object.entries(IZIN_AKSES_470)) {
  const row = await izinPeran(kode);
  if (!row || row.izin.includes('*')) continue;
  const baru = [...new Set([...row.izin, ...tambah])];
  if (baru.length !== row.izin.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
}
const DIKELOLA_ADMIN = ['PENDAFTARAN', 'DOKTER', 'PERAWAT', 'APOTEKER', 'KEPALA_FARMASI', 'LAB', 'RADIOLOGI', 'KASIR', 'REKAM_MEDIS', 'KODER', 'NUTRISIONIS',
  'KOMITE_MUTU', 'TERAPIS', 'PETUGAS_CSSD', 'PETUGAS_AMBULANS', 'PETUGAS_JENAZAH'];
{
  const admin = await izinPeran('ADMIN');
  if (admin && !admin.izin.includes('*')) {
    const gabung = new Set(admin.izin);
    for (const kode of DIKELOLA_ADMIN) for (const c of (await izinPeran(kode))?.izin ?? []) if (c !== '*') gabung.add(c);
    if (gabung.size !== admin.izin.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json([...gabung]), admin.id]);
  }
}
// 1d-fk. KEPALA_FARMASI (dibuat blok 1d) — izin farmasi klinis; ADMIN sudah memegangnya (blok 1c-fk).
await beriIzinFarmasiKlinis(['KEPALA_FARMASI']);

// ---------------------------------------------------------------------------
// 2. Akun admin
// ---------------------------------------------------------------------------
const [{ id: superId }] = await q('SELECT id FROM peran WHERE kode = ?', ['SUPERADMIN']);
const [admin] = await q('SELECT id FROM pengguna WHERE username = ?', ['admin']);
if (!admin) {
  const pass = process.env.SEED_ADMIN_PASSWORD || `Simrs-${crypto.randomBytes(5).toString('hex')}`;
  await q('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', ['admin', 'Administrator', await bcrypt.hash(pass, 12), superId]);
  console.log('\n🔐 Akun admin dibuat →  username: admin   password:', pass, '\n   (catat & segera ganti setelah login)\n');
}

// ---------------------------------------------------------------------------
// 3. Referensi
// ---------------------------------------------------------------------------
const REF = {
  // Value set mengikuti KMK HK.01.07/MENKES/1423/2022 (kode lama dipertahankan).
  AGAMA: ['Islam', 'Kristen Protestan', 'Katolik', 'Hindu', 'Buddha', 'Konghucu', ['KEPERCAYAAN_LAIN', 'Penghayat Kepercayaan'], ['LAIN_LAIN', 'Lain-lain']],
  PENDIDIKAN: ['Tidak Sekolah', 'SD', ['SMP', 'SLTP / Sederajat'], ['SMA_SMK', 'SLTA / Sederajat'], ['D1', 'D1 / D2'], 'D3', 'D4', 'S1', 'S2', 'S3'],
  PEKERJAAN: ['Tidak Bekerja', 'Pelajar/Mahasiswa', 'PNS', 'TNI/Polri', ['BUMN_BUMD', 'Pegawai BUMN / BUMD'], 'Pegawai Swasta', 'Wiraswasta', 'Petani', 'Nelayan', 'Buruh', 'Ibu Rumah Tangga', 'Pensiunan', 'Tenaga Kesehatan', 'Lainnya'],
  STATUS_KAWIN: ['Belum Kawin', 'Kawin', 'Cerai Hidup', 'Cerai Mati'],
  HUBUNGAN: ['Diri Sendiri', 'Suami', 'Istri', 'Anak', 'Ayah', 'Ibu', 'Saudara', 'Kerabat', 'Lainnya'],
  CARA_MASUK: [['DATANG_SENDIRI', 'Datang Sendiri'], ['RUJUKAN_FKTP', 'Rujukan FKTP / Puskesmas'], ['RUJUKAN_FKRTL', 'Rujukan RS Lain'], ['KONTROL', 'Kontrol Ulang'], ['RUJUKAN_INTERNAL', 'Rujukan Internal (Konsultasi Antar-Poli)'], ['DIANTAR_POLISI', 'Diantar Polisi'], ['AMBULANS', 'Ambulans']],
  CARA_PULANG: [['ATAS_PERSETUJUAN', 'Pulang Atas Persetujuan Dokter'], ['APS', 'Pulang Atas Permintaan Sendiri (APS)'], ['DIRUJUK', 'Dirujuk ke RS Lain'], ['DIRAWAT', 'Dirawat Inap'], ['MENINGGAL', 'Meninggal'], ['MELARIKAN_DIRI', 'Melarikan Diri'], ['KONTROL', 'Kontrol Ulang']],
  KEADAAN_PULANG: [['SEMBUH', 'Sembuh'], ['MEMBAIK', 'Membaik'], ['BELUM_SEMBUH', 'Belum Sembuh'], ['MENINGGAL_KURANG_48', 'Meninggal < 48 Jam'], ['MENINGGAL_LEBIH_48', 'Meninggal ≥ 48 Jam']],
  // Cara KEDATANGAN IGD (asal/pengantar) — migrasi 815; mobilisasi (kursi roda/brankar) dicatat di triase.data.mobilisasi.
  CARA_DATANG_IGD: [['DATANG_SENDIRI', 'Datang sendiri'], ['DIANTAR_KELUARGA', 'Diantar keluarga / kerabat'], ['AMBULANS_RS', 'Ambulans RS'], ['AMBULANS_LUAR', 'Ambulans luar / 118 / PSC'],
    ['RUJUKAN_FASKES', 'Rujukan faskes (FKTP / RS lain)'], ['POLISI', 'Polisi / aparat'], ['LAINNYA', 'Lainnya']],
};
for (const [kategori, items] of Object.entries(REF)) {
  for (const [i, item] of items.entries()) {
    const [kode, nama] = Array.isArray(item) ? item : [item.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, ''), item];
    await q('INSERT INTO referensi (kategori, kode, nama, urutan) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE nama = VALUES(nama), urutan = VALUES(urutan)', [kategori, kode, nama, i]);
  }
}
// Standar data: referensi ISO (NEGARA, BAHASA), JENIS_KELAMIN, dan meta kode KMK 1423/FHIR
// (sama dengan migrasi 261 — lihat database/seeds/standar.js & docs/STANDAR-DATA.md).
await terapkanStandar(q);

// ---------------------------------------------------------------------------
// 4. Penjamin & kelas
// ---------------------------------------------------------------------------
for (const [kode, nama, jenis] of [['UMUM', 'Umum / Pribadi', 'UMUM'], ['BPJS', 'BPJS Kesehatan', 'BPJS'], ['BPJSTK', 'BPJS Ketenagakerjaan', 'JAMINAN_LAIN'], ['JASARAHARJA', 'Jasa Raharja', 'JAMINAN_LAIN']]) {
  await q('INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE nama = VALUES(nama)', [kode, nama, jenis]);
}
// KRIS BUKAN kelas (migrasi 630, P1-07): kepatuhan KRIS = atribut kamar (kamar.kris_*), kelas = tarif/hak saja.
// Database lama tetap menyimpan baris kelas "KRIS" (dirujuk data) dengan nama "Kelas Standar (tarif ruang KRIS)".
for (const [i, [kode, nama, bpjs]] of [['VVIP', 'VVIP', null], ['VIP', 'VIP', null], ['KELAS1', 'Kelas I', '1'], ['KELAS2', 'Kelas II', '2'], ['KELAS3', 'Kelas III', '3'], ['ICU', 'ICU / Intensif', null], ['NONKELAS', 'Non Kelas (RJ/IGD)', null]].entries()) {
  await q('INSERT INTO kelas (kode, nama, kode_bpjs, urutan) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE nama = VALUES(nama)', [kode, nama, bpjs, i]);
}

// ---------------------------------------------------------------------------
// 5. Unit layanan contoh
// ---------------------------------------------------------------------------
const UNIT = [
  ['ADM', 'Admisi / Pendaftaran', 'ADMISI', null, 'A'],
  ['IGD', 'Instalasi Gawat Darurat', 'IGD', 'IGD', null],
  ['PUMUM', 'Poli Umum', 'POLI', 'UMU', 'B'],
  ['PINT', 'Poli Penyakit Dalam', 'POLI', 'INT', 'C'],
  ['PANA', 'Poli Anak', 'POLI', 'ANA', 'D'],
  ['POBG', 'Poli Kebidanan & Kandungan', 'POLI', 'OBG', 'E'],
  ['PBED', 'Poli Bedah', 'POLI', 'BED', 'F'],
  ['PGIG', 'Poli Gigi', 'POLI', 'GIG', 'G'],
  ['RIMEL', 'Ruang Rawat Inap Melati', 'RAWAT_INAP', null, null],
  ['RIMAW', 'Ruang Rawat Inap Mawar', 'RAWAT_INAP', null, null],
  ['ICU', 'Intensive Care Unit', 'ICU', null, null],
  ['LAB', 'Laboratorium Patologi Klinik', 'LAB', null, null],
  ['RAD', 'Radiologi', 'RADIOLOGI', null, null],
  ['FRJ', 'Depo Farmasi Rawat Jalan', 'FARMASI', null, 'R'],
  ['FRI', 'Depo Farmasi Rawat Inap & IGD', 'FARMASI', null, null],
  ['GDF', 'Gudang Farmasi', 'FARMASI', null, null],
  ['KSR', 'Kasir', 'KASIR', null, 'K'],
];
for (const [kode, nama, jenis, bpjs, prefix] of UNIT) {
  await q('INSERT INTO unit (kode, nama, jenis, kode_bpjs, prefix_antrean) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE nama = VALUES(nama)', [kode, nama, jenis, bpjs, prefix]);
}
const unitId = async (kode) => (await q('SELECT id FROM unit WHERE kode = ?', [kode]))[0].id;
const kelasId = async (kode) => (await q('SELECT id FROM kelas WHERE kode = ?', [kode]))[0].id;

// ---------------------------------------------------------------------------
// 6. Kamar & tempat tidur contoh
// ---------------------------------------------------------------------------
const KAMAR = [
  ['MEL-01', 'Melati 01', 'RIMEL', 'KELAS1', 450000, 2],
  ['MEL-02', 'Melati 02', 'RIMEL', 'KELAS2', 300000, 3],
  ['MEL-03', 'Melati 03', 'RIMEL', 'KELAS3', 200000, 4],
  ['MAW-01', 'Mawar VIP 01', 'RIMAW', 'VIP', 900000, 1],
  ['MAW-02', 'Mawar KRIS 02', 'RIMAW', 'KELAS3', 300000, 4, true],
  ['ICU-01', 'ICU 01', 'ICU', 'ICU', 1500000, 4],
];
for (const [kode, nama, unit, kelas, tarif, beds, kris = false] of KAMAR) {
  // Atribut KRIS & alokasi TT JKN hanya diisi saat kamar/TT baru dibuat (penyesuaian RS tidak ditimpa).
  await q('INSERT INTO kamar (unit_id, kelas_id, kode, nama, tarif_harian, kris_peruntukan, kapasitas_maks) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE nama = VALUES(nama)', [await unitId(unit), await kelasId(kelas), kode, nama, tarif, kris ? 1 : 0, kris ? 4 : null]);
  const [{ id: kamarId }] = await q('SELECT id FROM kamar WHERE kode = ?', [kode]);
  for (let b = 1; b <= beds; b++) {
    await q('INSERT IGNORE INTO tempat_tidur (kamar_id, kode, alokasi_jkn) VALUES (?, ?, ?)', [kamarId, `TT-${String.fromCharCode(64 + b)}`, ['VIP', 'VVIP'].includes(kelas) ? 0 : 1]);
  }
}
await q("UPDATE kamar km JOIN unit u ON u.id = km.unit_id SET km.kris_status = 'DIKECUALIKAN', km.kris_alasan_kecuali = 'Perawatan intensif — dikecualikan dari KRIS (Perpres 59/2024 Ps. 46A)' WHERE u.jenis = 'ICU' AND km.kris_status = 'BELUM_DINILAI'");

// ---------------------------------------------------------------------------
// 7. Nakes & jadwal contoh
// ---------------------------------------------------------------------------
const NAKES = [
  ['D001', 'Andi Pratama', 'dr.', null, 'DOKTER', null, 'L'],
  ['D002', 'Siti Rahmawati', 'dr.', 'Sp.PD', 'DOKTER_SPESIALIS', 'Penyakit Dalam', 'P'],
  ['D003', 'Budi Santoso', 'dr.', 'Sp.A', 'DOKTER_SPESIALIS', 'Anak', 'L'],
  ['D004', 'Rina Wijaya', 'dr.', 'Sp.OG', 'DOKTER_SPESIALIS', 'Obstetri & Ginekologi', 'P'],
  ['P001', 'Dewi Lestari', null, 'S.Kep., Ns.', 'PERAWAT', null, 'P'],
  ['A001', 'Fajar Nugroho', 'apt.', 'S.Farm.', 'APOTEKER', null, 'L'],
];
for (const [kode, nama, gd, gb, profesi, spes, jk] of NAKES) {
  await q('INSERT INTO nakes (kode, nama, gelar_depan, gelar_belakang, profesi, spesialisasi, jenis_kelamin) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE nama = VALUES(nama)', [kode, nama, gd, gb, profesi, spes, jk]);
}
const nakesId = async (kode) => (await q('SELECT id FROM nakes WHERE kode = ?', [kode]))[0].id;
const [{ n: jadwalCount }] = await q('SELECT COUNT(*) AS n FROM jadwal_dokter');
if (jadwalCount === 0) {
  for (let hari = 1; hari <= 6; hari++) {
    await q('INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai) VALUES (?, ?, ?, ?, ?)', [await nakesId('D001'), await unitId('PUMUM'), hari, '08:00', '14:00']);
    if (hari <= 5) {
      await q('INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai) VALUES (?, ?, ?, ?, ?)', [await nakesId('D002'), await unitId('PINT'), hari, '09:00', '13:00']);
      await q('INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai) VALUES (?, ?, ?, ?, ?)', [await nakesId('D003'), await unitId('PANA'), hari, '10:00', '14:00']);
      await q('INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai) VALUES (?, ?, ?, ?, ?)', [await nakesId('D004'), await unitId('POBG'), hari, '13:00', '16:00']);
    }
  }
}

// ---------------------------------------------------------------------------
// 8. Layanan & tarif contoh (tarif hanya contoh — sesuaikan Perda/SK Direktur)
// ---------------------------------------------------------------------------
// Tanggal LOKAL (WIB) — toISOString() memakai UTC (sebelum 07.00 WIB = kemarin).
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const LAYANAN = [
  ['ADM-RJ', 'Administrasi Rawat Jalan', 'ADMINISTRASI', null, [10000, 0, 0]],
  ['ADM-IGD', 'Administrasi IGD', 'ADMINISTRASI', null, [15000, 0, 0]],
  ['ADM-RI', 'Administrasi Rawat Inap', 'ADMINISTRASI', null, [25000, 0, 0]],
  ['KONS-UM', 'Konsultasi Dokter Umum', 'KONSULTASI', '89.03', [10000, 30000, 0]],
  ['KONS-SP', 'Konsultasi Dokter Spesialis', 'KONSULTASI', '89.03', [20000, 80000, 0]],
  ['VIS-SP', 'Visite Dokter Spesialis', 'VISITE', null, [20000, 80000, 0]],
  ['TIN-HECT', 'Hecting / Jahit Luka (< 5 jahitan)', 'TINDAKAN', '86.59', [30000, 50000, 20000]],
  ['TIN-INFUS', 'Pemasangan Infus', 'TINDAKAN', '38.93', [15000, 25000, 15000]],
  ['TIN-NEBU', 'Nebulizer', 'TINDAKAN', '93.94', [15000, 20000, 15000]],
  ['TIN-EKG', 'Rekam EKG', 'TINDAKAN', '89.52', [30000, 40000, 10000]],
  ['LAB-DR', 'Darah Rutin', 'LAB', null, [30000, 20000, 15000]],
  ['LAB-GDS', 'Gula Darah Sewaktu', 'LAB', null, [10000, 5000, 5000]],
  ['LAB-UR', 'Urin Rutin', 'LAB', null, [20000, 10000, 5000]],
  ['RAD-THX', 'Foto Thorax PA', 'RADIOLOGI', '87.44', [80000, 50000, 20000]],
  ['RAD-USG', 'USG Abdomen', 'RADIOLOGI', '88.76', [100000, 100000, 0]],
];
for (const [kode, nama, kategori, icd9, [js, jp, bhn]] of LAYANAN) {
  await q('INSERT INTO layanan (kode, nama, kategori, icd9_kode) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE nama = VALUES(nama)', [kode, nama, kategori, icd9]);
  const [{ id }] = await q('SELECT id FROM layanan WHERE kode = ?', [kode]);
  await q('INSERT IGNORE INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai) VALUES (?, NULL, ?, ?, ?, ?)', [id, js, jp, bhn, today]);
}
// Contoh pemetaan baris RL SIRS 6.3 (RL 3.14 baris 1 = EKG); admin melengkapi sisanya di Master Layanan.
await q("UPDATE layanan SET rl_baris = 'RL3.14:1' WHERE kode = 'TIN-EKG' AND rl_baris IS NULL");
const layananId = async (kode) => (await q('SELECT id FROM layanan WHERE kode = ?', [kode]))[0].id;

// Parameter lab
const PARAM = {
  'LAB-DR': [
    ['HB', 'Hemoglobin', 'g/dL', 12, 17.5, 7, 20, '718-7'],
    ['LEU', 'Leukosit', '10³/µL', 4, 11, 2, 30, '6690-2'],
    ['HT', 'Hematokrit', '%', 36, 52, 20, 60, '4544-3'],
    ['TRO', 'Trombosit', '10³/µL', 150, 450, 50, 1000, '777-3'],
    ['ERI', 'Eritrosit', '10⁶/µL', 4.0, 6.0, null, null, '789-8'],
  ],
  'LAB-GDS': [['GDS', 'Glukosa Sewaktu', 'mg/dL', 70, 200, 40, 500, '2345-7']],
};
for (const [lay, params] of Object.entries(PARAM)) {
  const lid = await layananId(lay);
  for (const [i, [kode, nama, satuan, min, max, kmin, kmax, loinc]] of params.entries()) {
    await q(
      'INSERT IGNORE INTO lab_parameter (layanan_id, kode, nama, satuan, rujukan_min, rujukan_max, kritis_min, kritis_max, loinc, urutan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [lid, kode, nama, satuan, min, max, kmin, kmax, loinc, i],
    );
  }
}
for (const [i, [kode, nama, teks]] of [['WARNA', 'Warna', 'Kuning jernih'], ['PROT', 'Protein', 'Negatif'], ['GLU', 'Glukosa', 'Negatif'], ['LEU', 'Leukosit', '0-5 /LPB']].entries()) {
  await q("INSERT IGNORE INTO lab_parameter (layanan_id, kode, nama, tipe_hasil, rujukan_teks, urutan) VALUES (?, ?, ?, 'TEKS', ?, ?)", [await layananId('LAB-UR'), kode, nama, teks, i]);
}

// ---------------------------------------------------------------------------
// 9. ICD-10 & ICD-9-CM yang paling sering (data lengkap diimpor via ETL / file WHO)
// ---------------------------------------------------------------------------
const ICD10 = [
  ['A09', 'Diare dan gastroenteritis yang diduga infeksi'], ['A01.0', 'Demam tifoid'], ['A90', 'Demam dengue'], ['A91', 'Demam berdarah dengue'],
  ['B34.9', 'Infeksi virus, tidak spesifik'], ['E11.9', 'Diabetes melitus tipe 2 tanpa komplikasi'], ['E78.5', 'Hiperlipidemia'],
  ['I10', 'Hipertensi esensial (primer)'], ['I11.9', 'Penyakit jantung hipertensi tanpa gagal jantung'], ['I50.9', 'Gagal jantung'],
  ['I63.9', 'Infark serebral'], ['J00', 'Nasofaringitis akut (common cold)'], ['J06.9', 'Infeksi saluran napas atas akut'],
  ['J18.9', 'Pneumonia'], ['J45.9', 'Asma'], ['K29.7', 'Gastritis'], ['K30', 'Dispepsia'], ['K35.8', 'Apendisitis akut'],
  ['M54.5', 'Nyeri punggung bawah'], ['N39.0', 'Infeksi saluran kemih'], ['O80', 'Persalinan spontan tunggal'],
  ['R50.9', 'Demam, tidak spesifik'], ['R51', 'Sakit kepala'], ['S01.9', 'Luka terbuka kepala'], ['T14.1', 'Luka terbuka bagian tubuh tidak spesifik'],
  ['Z00.0', 'Pemeriksaan kesehatan umum'], ['Z09', 'Pemeriksaan lanjutan (kontrol)'], ['K02.9', 'Karies gigi'], ['H10.9', 'Konjungtivitis'], ['L30.9', 'Dermatitis'],
];
for (const [kode, nama] of ICD10) await q('INSERT IGNORE INTO icd10 (kode, nama, bab) VALUES (?, ?, ?)', [kode, nama, kode[0]]);
const ICD9 = [['89.03', 'Konsultasi/evaluasi menyeluruh'], ['86.59', 'Penjahitan kulit & jaringan subkutan'], ['38.93', 'Kateterisasi vena'], ['93.94', 'Terapi nebulizer'], ['89.52', 'Elektrokardiogram'], ['87.44', 'Foto thorax rutin'], ['88.76', 'USG abdomen'], ['99.18', 'Injeksi elektrolit'], ['96.04', 'Intubasi endotrakeal'], ['73.59', 'Persalinan dibantu manual']];
for (const [kode, nama] of ICD9) await q('INSERT IGNORE INTO icd9cm (kode, nama) VALUES (?, ?)', [kode, nama]);

// ---------------------------------------------------------------------------
// 10. Obat contoh + stok awal di depo
// ---------------------------------------------------------------------------
const OBAT = [
  ['OB001', 'Paracetamol', 'Paracetamol', 'Tablet', '500 mg', 'Tablet', 'BEBAS', 1, 150],
  ['OB002', 'Amoxicillin', 'Amoxicillin', 'Kapsul', '500 mg', 'Kapsul', 'KERAS', 1, 400],
  ['OB003', 'Omeprazole', 'Omeprazole', 'Kapsul', '20 mg', 'Kapsul', 'KERAS', 1, 600],
  ['OB004', 'Amlodipine', 'Amlodipine', 'Tablet', '5 mg', 'Tablet', 'KERAS', 1, 300],
  ['OB005', 'Metformin', 'Metformin HCl', 'Tablet', '500 mg', 'Tablet', 'KERAS', 1, 250],
  ['OB006', 'Cetirizine', 'Cetirizine', 'Tablet', '10 mg', 'Tablet', 'BEBAS_TERBATAS', 1, 300],
  ['OB007', 'Ringer Laktat', 'Ringer Laktat', 'Infus', '500 mL', 'Kolf', 'KERAS', 1, 9000],
  ['OB008', 'Ondansetron', 'Ondansetron', 'Injeksi', '4 mg/2 mL', 'Ampul', 'KERAS', 1, 6000],
  ['AL001', 'Infus Set Dewasa', null, null, null, 'Pcs', 'LAINNYA', 0, 7000],
  ['AL002', 'Spuit 3 cc', null, null, null, 'Pcs', 'LAINNYA', 0, 1500],
];
for (const [kode, nama, generik, bentuk, kekuatan, satuan, gol, fornas, hb] of OBAT) {
  const jenis = kode.startsWith('AL') ? 'BMHP' : 'OBAT';
  await q(
    `INSERT INTO barang (kode, nama, nama_generik, jenis, bentuk, kekuatan, satuan, golongan, is_fornas, harga_beli, margin_persen, harga_jual)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 25, ROUND(? * 1.25)) ON DUPLICATE KEY UPDATE nama = VALUES(nama)`,
    [kode, nama, generik, jenis, bentuk, kekuatan, satuan, gol, fornas, hb, hb],
  );
}
const [{ n: stokCount }] = await q('SELECT COUNT(*) AS n FROM stok');
if (stokCount === 0) {
  const depos = [await unitId('FRJ'), await unitId('FRI')];
  const barangRows = await q('SELECT id, harga_beli FROM barang');
  const exp = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  for (const depo of depos) {
    for (const b of barangRows) {
      await q('INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty, harga_beli) VALUES (?, ?, ?, ?, ?, ?)', [b.id, depo, 'AWAL-01', exp, 500, b.harga_beli]);
      await q("INSERT INTO stok_mutasi (barang_id, unit_id, no_batch, jenis, qty, saldo_akhir, ref_tipe, keterangan) VALUES (?, ?, 'AWAL-01', 'MASUK', 500, 500, 'SALDO_AWAL', 'Saldo awal (seed)')", [b.id, depo]);
    }
  }
}

// ---------------------------------------------------------------------------
// 11. Template formulir asesmen (dinamis)
// ---------------------------------------------------------------------------
// Template bawaan yang BELUM pernah diubah dari layar (updated_at = created_at) ikut diperbarui
// skemanya (versi +1 bila isinya berbeda). Template yang sudah disesuaikan RS tidak disentuh.
// Urutan SET penting: versi & skema dievaluasi memakai nilai lama updated_at, lalu updated_at
// dikunci ke created_at agar penanda "belum diubah" tetap berlaku untuk seed berikutnya.
for (const [i, t] of FORM_TEMPLATES.entries()) {
  await q(
    `INSERT INTO form_template (kode, nama, kategori, berlaku_untuk, skema, urutan) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       versi = IF(updated_at = created_at AND skema <> CAST(VALUES(skema) AS JSON), versi + 1, versi),
       skema = IF(updated_at = created_at, VALUES(skema), skema),
       nama = IF(updated_at = created_at, VALUES(nama), nama),
       updated_at = IF(updated_at = created_at, created_at, updated_at)`,
    [t.kode, t.nama, t.kategori, json(t.berlaku_untuk), json(t.skema), i],
  );
}

// ---------------------------------------------------------------------------
// 12. Pengaturan default (branding netral — ganti sesuai RS penyewa)
// ---------------------------------------------------------------------------
const SETTINGS = {
  rumah_sakit: { nama: 'RS Sehat Sejahtera', nama_singkat: 'RS Sehat', kode_rs: '', kelas: 'C', alamat: 'Jl. Kesehatan No. 1', kota: 'Kota Contoh', provinsi: '', telepon: '(061) 000000', email: 'info@rs-contoh.id', website: 'rs-contoh.id', direktur: '' },
  branding: { warna_utama: '#0E7C86', warna_aksen: '#F59E0B', warna_sidebar: 'terang', font: 'Plus Jakarta Sans', radius: 'sedang', tema_default: 'sistem', slogan: 'Melayani dengan sepenuh hati' },
  dokumen: { warna_kop: '#0E7C86', tampilkan_logo: true, baris_kop_1: '', baris_kop_2: '', teks_footer: '', ukuran_kertas: 'A4', font_dokumen: 'Arial', kota_ttd: 'Kota Contoh', tampilkan_qr: true },
  sistem: {
    panjang_no_rm: 8, batas_jam_rj: '14:00', wajib_nik: true,
    layanan_admin_rj: 'ADM-RJ', layanan_admin_igd: 'ADM-IGD', layanan_admin_ri: 'ADM-RI', depo_rj_id: await unitId('FRJ'), depo_ri_id: await unitId('FRI'), depo_igd_id: await unitId('FRI'),
  },
  // KEAMANAN (SATUSEHAT Security Assessment — MFA akses admin): instalasi baru mewajibkan 2FA untuk akun
  // level ≥ 80 (Admin RS & Super Admin). Saat login pertama admin diarahkan mendaftarkan aplikasi
  // authenticator sebelum dapat memakai menu lain. Hanya diisi bila grup "keamanan" belum ada (INSERT IGNORE);
  // field lain memakai nilai bawaan. Data demo (db:demo) menonaktifkannya untuk keperluan pelatihan.
  keamanan: { wajib_2fa_level: 80 },
};
for (const [kunci, nilai] of Object.entries(SETTINGS)) {
  await q('INSERT IGNORE INTO pengaturan (kunci, nilai, is_publik) VALUES (?, ?, ?)', [kunci, json(nilai), ['rumah_sakit', 'branding'].includes(kunci) ? 1 : 0]);
}

// ---------------------------------------------------------------------------
// 13. Izin peran tambahan per modul (database/seeds/izin-peran/*.js) — union, idempoten.
// ---------------------------------------------------------------------------
{
  const dirIzin = path.join(path.dirname(fileURLToPath(import.meta.url)), 'izin-peran');
  const berkas = fs.existsSync(dirIzin) ? fs.readdirSync(dirIzin).filter((x) => x.endsWith('.js')).sort() : [];
  for (const nama of berkas) {
    const { default: peta } = await import(pathToFileURL(path.join(dirIzin, nama)).href);
    for (const [kode, izin] of Object.entries(peta ?? {})) {
      const [row] = await q('SELECT id, izin FROM peran WHERE kode = ?', [kode]);
      if (!row) continue;
      const lama = Array.isArray(row.izin) ? row.izin : JSON.parse(row.izin || '[]');
      if (lama.includes('*')) continue;
      const baru = [...new Set([...lama, ...izin])];
      if (baru.length !== lama.length) await q('UPDATE peran SET izin = ? WHERE id = ?', [json(baru), row.id]);
    }
  }
}

// ---------------------------------------------------------------------------
// 14. ADMIN = gabungan izin peran layanan yang ia kelola (sama dengan migrasi 790) — dihitung SETELAH
//     semua hibah izin di atas. Pemisahan tugas: akuntansi.jurnal & gaji.proses tidak ikut.
// ---------------------------------------------------------------------------
{
  const PERAN_DIKELOLA = ['DOKTER', 'PERAWAT', 'APOTEKER', 'KASIR', 'PENDAFTARAN'];
  const DIKECUALIKAN = new Set(['*', 'akuntansi.jurnal', 'gaji.proses']);
  const baca = (r) => (Array.isArray(r.izin) ? r.izin : JSON.parse(r.izin || '[]'));
  const [admin] = await q("SELECT id, izin FROM peran WHERE kode = 'ADMIN'");
  if (admin && !baca(admin).includes('*')) {
    const gabung = new Set(baca(admin));
    const awal = gabung.size;
    for (const r of await q('SELECT izin FROM peran WHERE kode IN (?)', [PERAN_DIKELOLA])) {
      for (const k of baca(r)) if (!DIKECUALIKAN.has(k)) gabung.add(k);
    }
    if (gabung.size !== awal) await q('UPDATE peran SET izin = ? WHERE id = ?', [json([...gabung]), admin.id]);
  }
}

console.log('✅ Seed selesai.');
await conn.end();
