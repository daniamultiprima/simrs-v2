/**
 * GENERATOR DATA VOLUME RUMAH SAKIT (khusus uji performa — JANGAN dijalankan di database produksi).
 *
 *   DB_PORT=3307 DB_NAME=perf_be node scripts/perf/gen-data.mjs [--skala=1] [--hari=1096]
 *
 * Prasyarat: migrate + seed + demo pada database yang sama (master unit, nakes, layanan, obat, akun).
 * Server API HARUS dimatikan selama generator berjalan (rantai hash audit_log diteruskan langsung).
 *
 * Skala 1 (bawaan) ≈ 3 tahun RS tipe B:
 *   200 rb pasien · ±1 jt kunjungan · antrean poli · triase IGD · TTV · CPPT · diagnosa
 *   ±2,3 jt tindakan · ±1 jt tagihan + ±3 jt item · pembayaran · ±600 rb resep + ±1,5 jt item
 *   ±1,5 jt mutasi stok (FEFO, saldo konsisten, tidak pernah negatif) · ±500 rb order penunjang + hasil
 *   jurnal seimbang (D = K) · ±3 jt audit_log (rantai hash valid) · antrean SATUSEHAT
 *
 * Semua nomor dokumen mengikuti format aplikasi (RJ-YYYYMMDD-0001, RSP-…, INV-…, KW-…, LAB-…, JO-…)
 * dan tabel nomor_urut disamakan di akhir sehingga transaksi baru tidak bentrok nomor.
 * Insert multi-baris paralel per tabel; binlog sesi dimatikan agar tidak membebani disk.
 */
process.env.TZ = 'Asia/Jakarta';
import '../../src/config/load-env.js';
import mysql from 'mysql2/promise';
import { hashRow } from '../../src/core/audit.js';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const SKALA = Number(arg.skala ?? 1);
const HARI = Number(arg.hari ?? 1096);
const TARGET_PASIEN = Math.round(200_000 * SKALA);
const DB = { host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306), user: process.env.DB_USER ?? 'root', password: process.env.DB_PASSWORD ?? '', database: process.env.DB_NAME };
if (!DB.database || DB.database === 'simrs_v2') throw new Error('Set DB_NAME ke database uji (bukan simrs_v2)');

// ---- RNG deterministik (mulberry32) ------------------------------------------------
let seed = 20261106;
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const chance = (p) => rnd() < p;
const pad = (n, l) => String(n).padStart(l, '0');
const fmtD = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;
const fmtDT = (d) => `${fmtD(d)} ${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}`;
const compact = (d) => fmtD(d).replaceAll('-', '');
const addMin = (d, m) => new Date(d.getTime() + m * 60_000);

// ---- Penulis batch paralel (satu koneksi per tabel) ---------------------------------
const writers = [];
class Writer {
  constructor(conn, table, cols, batch = 2500) {
    Object.assign(this, { conn, table, cols, batch, rows: [], pending: Promise.resolve(), count: 0 });
    this.sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES ?`;
    writers.push(this);
  }
  push(row) {
    this.rows.push(row);
    if (this.rows.length >= this.batch) return this.flush();
    return null;
  }
  async flush() {
    if (!this.rows.length) return this.pending;
    const rows = this.rows;
    this.rows = [];
    await this.pending;
    this.pending = this.conn.query(this.sql, [rows]).then(() => {
      this.count += rows.length;
    });
    return null;
  }
}

async function koneksi() {
  const c = await mysql.createConnection({ ...DB, charset: 'utf8mb4', dateStrings: true, supportBigNumbers: true });
  await c.query("SET time_zone = '+07:00', foreign_key_checks = 0, unique_checks = 0, sql_log_bin = 0");
  return c;
}

const NAMA_DEPAN = ['BUDI', 'SITI', 'AGUS', 'DEWI', 'ANDI', 'RINA', 'JOKO', 'SRI', 'HENDRA', 'WATI', 'RUDI', 'NUR', 'AHMAD', 'PUTRI', 'EKO', 'INDAH', 'BAMBANG', 'YULI', 'DEDI', 'LINA', 'ARIF', 'MEGA', 'FAJAR', 'RATNA', 'HADI', 'NOVI', 'IWAN', 'TUTI', 'SURYA', 'ANI', 'WAHYU', 'DIAN', 'YUSUF', 'FITRI', 'RIZKI', 'AYU', 'ADI', 'MAYA', 'TONI', 'ELI', 'KOMANG', 'MADE', 'NYOMAN', 'KETUT', 'TEUKU', 'CUT', 'ASEP', 'UJANG', 'ENDANG', 'YOHANES', 'MARIA', 'STEVEN', 'MICHAEL', 'GRACE', 'IMAM', 'MUHAMMAD', 'ABDUL', 'SLAMET', 'SUPARMAN', 'KARTINI'];
const NAMA_BELAKANG = ['SANTOSO', 'WIJAYA', 'SAPUTRA', 'LESTARI', 'HIDAYAT', 'KURNIAWAN', 'PRATAMA', 'SETIAWAN', 'RAHMAWATI', 'NUGROHO', 'SUSANTO', 'HASIBUAN', 'SIREGAR', 'NASUTION', 'SIMANJUNTAK', 'PANJAITAN', 'TAMBUNAN', 'HARAHAP', 'LUBIS', 'GINTING', 'SEMBIRING', 'TARIGAN', 'MANURUNG', 'SIHOMBING', 'PURBA', 'WIBOWO', 'GUNAWAN', 'HALIM', 'TANJUNG', 'PUTRA', 'SARI', 'UTAMI', 'YULIANTI', 'MAULANA', 'RAMADHAN', 'FIRMANSYAH', 'SUHENDRA', 'SUDRAJAT', 'WAHYUDI', 'MULYADI', 'SUGIARTO', 'HARTONO', 'SUBAGYO', 'PRASETYO', 'IRAWAN', 'KUSUMA', 'ANGGRAINI', 'PERMANA', 'SUSILO', 'ROHMAN'];
const KELUHAN = ['Demam 3 hari', 'Batuk pilek', 'Nyeri perut', 'Sakit kepala', 'Kontrol rutin', 'Nyeri dada', 'Sesak napas', 'Diare', 'Mual muntah', 'Nyeri sendi', 'Gatal kulit', 'Pusing berputar', 'Kontrol gula darah', 'Kontrol tekanan darah', 'Luka robek', 'Nyeri gigi'];

// ---- Muat cepat: indeks sekunder & FK tabel besar dilepas selama pemuatan, lalu dibangun ulang
// (pembangunan indeks terurut jauh lebih cepat daripada memelihara indeks acak per baris).
const TABEL_BESAR = ['pasien', 'kunjungan', 'antrean', 'triase', 'tanda_vital', 'cppt', 'diagnosa', 'tindakan', 'order_penunjang', 'order_penunjang_item', 'hasil_lab',
  'resep', 'resep_item', 'stok_mutasi', 'tagihan', 'tagihan_item', 'pembayaran', 'jurnal', 'jurnal_detail', 'audit_log', 'satusehat_antrian'];
const BERKAS_DDL = process.env.PERF_DDL ?? `perf-ddl-${process.env.DB_NAME}.json`;
const fs = await import('node:fs');

/** Baris definisi indeks/FK dari SHOW CREATE TABLE. */
function bagianDdl(ddl) {
  const lines = ddl.split('\n').map((l) => l.trim().replace(/,$/, ''));
  return {
    indeks: lines.filter((l) => /^(UNIQUE KEY|KEY|FULLTEXT KEY|SPATIAL KEY)\s/.test(l)),
    fk: lines.filter((l) => /^CONSTRAINT `[^`]+` FOREIGN KEY/.test(l)),
  };
}
const nama = (l) => l.match(/`([^`]+)`/)[1];

async function lepasIndeks(m) {
  const asli = {};
  for (const t of TABEL_BESAR) asli[t] = (await m.query(`SHOW CREATE TABLE ${t}`))[0][0]['Create Table'];
  if (!fs.existsSync(BERKAS_DDL)) fs.writeFileSync(BERKAS_DDL, JSON.stringify(asli, null, 1));
  for (const t of TABEL_BESAR) {
    const { indeks, fk } = bagianDdl(asli[t]);
    if (fk.length) await m.query(`ALTER TABLE ${t} ${fk.map((l) => `DROP FOREIGN KEY \`${nama(l)}\``).join(', ')}`);
    if (indeks.length) await m.query(`ALTER TABLE ${t} ${indeks.map((l) => `DROP INDEX \`${nama(l)}\``).join(', ')}`);
  }
  console.log(`indeks sekunder & FK ${TABEL_BESAR.length} tabel dilepas (DDL asli: ${BERKAS_DDL})`);
}

async function pulihkanIndeks(m) {
  const asli = JSON.parse(fs.readFileSync(BERKAS_DDL, 'utf8'));
  for (const t of TABEL_BESAR) {
    const t1 = Date.now();
    const kini = bagianDdl((await m.query(`SHOW CREATE TABLE ${t}`))[0][0]['Create Table']);
    const ada = new Set([...kini.indeks, ...kini.fk].map(nama));
    const { indeks, fk } = bagianDdl(asli[t]);
    const tambahI = indeks.filter((l) => !ada.has(nama(l)));
    const tambahF = fk.filter((l) => !ada.has(nama(l)));
    if (tambahI.length) await m.query(`ALTER TABLE ${t} ${tambahI.map((l) => `ADD ${l}`).join(', ')}`);
    if (tambahF.length) await m.query(`ALTER TABLE ${t} ${tambahF.map((l) => `ADD ${l}`).join(', ')}`);
    console.log(`  ${t}: +${tambahI.length} indeks, +${tambahF.length} FK (${Math.round((Date.now() - t1) / 1000)} dtk)`);
  }
  // Verifikasi: himpunan indeks & FK sama persis dengan skema asli.
  for (const t of TABEL_BESAR) {
    const a = bagianDdl(asli[t]);
    const k = bagianDdl((await m.query(`SHOW CREATE TABLE ${t}`))[0][0]['Create Table']);
    const s = (x) => [...x.indeks, ...x.fk].sort().join('\n');
    if (s(a) !== s(k)) throw new Error(`Skema ${t} berbeda dari aslinya setelah pemulihan indeks`);
  }
  fs.unlinkSync(BERKAS_DDL);
  console.log('skema indeks & FK terverifikasi sama dengan aslinya');
}

async function main() {
  const t0 = Date.now();
  const m = await koneksi();
  const q = async (sql, p = []) => (await m.query(sql, p))[0];
  if (arg.pulihkan) {
    await pulihkanIndeks(m);
    process.exit(0);
  }

  // ---- Master data ----------------------------------------------------------------
  const units = await q('SELECT id, jenis, prefix_antrean FROM unit WHERE deleted_at IS NULL AND aktif = 1');
  const unitBy = (j) => units.filter((u) => u.jenis === j);
  const POLI = unitBy('POLI');
  const IGD = unitBy('IGD')[0];
  const RANAP = [...unitBy('RAWAT_INAP'), ...unitBy('ICU')];
  const DEPO = unitBy('FARMASI');
  const LAB = unitBy('LAB')[0];
  const RAD = unitBy('RADIOLOGI')[0];
  const nakes = await q('SELECT id, profesi FROM nakes WHERE deleted_at IS NULL');
  const DOKTER = nakes.filter((n) => n.profesi.startsWith('DOKTER')).map((n) => n.id);
  const PERAWAT = nakes.filter((n) => ['PERAWAT', 'BIDAN'].includes(n.profesi)).map((n) => n.id);
  const APOTEKER = nakes.filter((n) => n.profesi === 'APOTEKER').map((n) => n.id);
  const ANALIS = nakes.filter((n) => ['ANALIS', 'RADIOGRAFER'].includes(n.profesi)).map((n) => n.id);
  const jadwal = await q('SELECT DISTINCT nakes_id, unit_id FROM jadwal_dokter WHERE aktif = 1');
  const dokterPoli = new Map(POLI.map((u) => [u.id, jadwal.filter((j) => j.unit_id === u.id).map((j) => j.nakes_id)]));
  for (const [k, v] of dokterPoli) if (!v.length) dokterPoli.set(k, DOKTER);
  const penjamin = await q('SELECT id, jenis FROM penjamin WHERE deleted_at IS NULL AND aktif = 1');
  const PJ_BPJS = penjamin.find((p) => p.jenis === 'BPJS').id;
  const PJ_UMUM = penjamin.find((p) => p.jenis === 'UMUM').id;
  const PJ_LAIN = penjamin.filter((p) => !['BPJS', 'UMUM'].includes(p.jenis)).map((p) => p.id);
  const kelas = (await q('SELECT id FROM kelas WHERE aktif = 1')).map((k) => k.id);
  const layanan = await q(
    `SELECT l.id, l.kategori, l.nama, COALESCE((SELECT MIN(t.total) FROM tarif_layanan t WHERE t.layanan_id = l.id AND t.total > 0), 50000) AS tarif
       FROM layanan l WHERE l.aktif = 1 AND l.deleted_at IS NULL`,
  );
  const layBy = (k) => layanan.filter((l) => l.kategori === k);
  const L_TINDAKAN = [...layBy('TINDAKAN'), ...layBy('KONSULTASI')];
  const L_ADMIN = layBy('ADMINISTRASI')[0];
  const L_LAB = layBy('LAB');
  const L_RAD = layBy('RADIOLOGI');
  const L_KAMAR = layBy('LAINNYA')[0];
  const labParam = await q('SELECT id, layanan_id, satuan, rujukan_min, rujukan_max FROM lab_parameter WHERE aktif = 1');
  const paramBy = new Map();
  for (const p of labParam) paramBy.set(p.layanan_id, [...(paramBy.get(p.layanan_id) ?? []), p]);
  const obat = await q("SELECT id, nama, harga_jual FROM barang WHERE jenis IN ('OBAT','BMHP') AND aktif = 1 AND deleted_at IS NULL");
  const akun = await q('SELECT id, kode, tipe FROM akun WHERE is_header = 0 AND aktif = 1 ORDER BY kode');
  const AK_KAS = (akun.find((a) => a.kode === '1-1101') ?? akun.find((a) => a.kode.startsWith('1')))?.id;
  const AK_PIUTANG = (akun.find((a) => a.kode === '1-1210') ?? akun.find((a) => a.kode.startsWith('1-12')))?.id ?? AK_KAS;
  const AK_PDPT = akun.filter((a) => a.tipe === 'PENDAPATAN' || a.kode.startsWith('4')).map((a) => a.id).slice(0, 4);
if (!AK_KAS || !AK_PDPT.length) throw new Error('Akun kas/pendapatan tidak ditemukan');
  const users = (await q('SELECT id FROM pengguna WHERE deleted_at IS NULL')).map((u) => u.id);
  const kelurahan = (await q('SELECT kode FROM wilayah WHERE level = 4 ORDER BY RAND(7) LIMIT 4000')).map((r) => r.kode);
  console.log(`master: ${POLI.length} poli, ${DOKTER.length} dokter, ${layanan.length} layanan, ${obat.length} obat, ${akun.length} akun, ${kelurahan.length} kelurahan`);

  // ---- ICD-10 sintetis (±12 rb kode) agar pencarian ICD realistis ----------------------
  const icdAda = (await q('SELECT kode FROM icd10')).map((r) => r.kode);
  {
    const w = new Writer(await koneksi(), 'icd10', ['kode', 'nama', 'bab', 'aktif', 'validcode', 'sumber']);
    const SIFAT = ['akut', 'kronis', 'tidak spesifik', 'dengan komplikasi', 'tanpa komplikasi', 'berulang', 'pada kehamilan', 'bawaan'];
    const ORGAN = ['paru', 'jantung', 'ginjal', 'hati', 'lambung', 'usus', 'kulit', 'mata', 'telinga', 'tulang', 'sendi', 'otak', 'saraf', 'darah', 'pembuluh darah', 'kelenjar tiroid', 'pankreas', 'kandung kemih', 'rahim', 'prostat'];
    const KATA = ['Infeksi', 'Radang', 'Gangguan', 'Tumor jinak', 'Neoplasma ganas', 'Cedera', 'Kelainan', 'Penyakit', 'Insufisiensi', 'Sindrom'];
    const set = new Set(icdAda);
    for (const bab of 'ABCDEFGHIJKLMNOPQRSTZ') {
      for (let a = 0; a < 100; a++) {
        const induk = `${bab}${pad(a, 2)}`;
        if (!set.has(induk)) await w.push([induk, `${pick(KATA)} ${pick(ORGAN)} ${pick(SIFAT)}`, bab, 1, 0, 'PERF']), set.add(induk);
        for (let s = 0; s < 5; s++) {
          const kode = `${induk}.${s}`;
          if (set.has(kode)) continue;
          set.add(kode);
          await w.push([kode, `${pick(KATA)} ${pick(ORGAN)} ${pick(SIFAT)} (${s})`, bab, 1, 1, 'PERF']);
        }
      }
    }
    await w.flush();
    await w.pending;
    await w.conn.end();
    writers.splice(writers.indexOf(w), 1);
  }
  const ICD_UMUM = ['A09', 'I10', 'E11.9', 'J06.9', 'K30', 'M79.1', 'J18.9', 'N39.0', 'K29.7', 'R50.9', 'I25.1', 'E78.5', 'J45.9', 'K02.1', 'O80.0', 'A01.0', 'B34.9', 'H10.9', 'L30.9', 'R51'];
  const icdPool = (await q('SELECT kode FROM icd10 WHERE validcode = 1 OR validcode IS NULL')).map((r) => r.kode);
  const icdUmum = ICD_UMUM.filter((k) => icdPool.includes(k));
  const pilihIcd = () => (chance(0.6) && icdUmum.length ? pick(icdUmum) : pick(icdPool));

  // ---- Basis id & nomor ------------------------------------------------------------
  const maxId = async (t) => Number((await q(`SELECT COALESCE(MAX(id), 0) AS m FROM ${t}`))[0].m);
  const ID = {};
  for (const t of ['pasien', 'kunjungan', 'antrean', 'triase', 'tanda_vital', 'cppt', 'diagnosa', 'tindakan', 'order_penunjang', 'order_penunjang_item', 'hasil_lab', 'resep', 'resep_item', 'stok_mutasi', 'tagihan', 'tagihan_item', 'pembayaran', 'jurnal', 'jurnal_detail', 'audit_log', 'satusehat_antrian']) ID[t] = await maxId(t);
  const nomor = new Map(); // kunci nomor_urut → nilai terakhir
  for (const r of await q('SELECT kunci, nilai FROM nomor_urut')) nomor.set(r.kunci, Number(r.nilai));
  const next = (k) => {
    const v = (nomor.get(k) ?? 0) + 1;
    nomor.set(k, v);
    return v;
  };
  const head = (await q('SELECT seq, hash FROM audit_chain_head WHERE id = 1'))[0] ?? { seq: 0, hash: '0'.repeat(64) };
  const belum = Number((await q('SELECT COUNT(*) AS n FROM audit_log WHERE seq IS NULL'))[0].n);
  if (belum) console.warn(`⚠️  ${belum} baris audit belum tersambung — akan disambung server setelah baris generator.`);
  let auditSeq = Number(head.seq);
  let auditHash = head.hash;

  await lepasIndeks(m);

  // ---- Writers --------------------------------------------------------------------
  const W = {
    pasien: new Writer(await koneksi(), 'pasien', ['id', 'no_rm', 'nik', 'no_bpjs', 'nama', 'jenis_kelamin', 'tempat_lahir', 'tanggal_lahir', 'agama', 'no_hp', 'alamat', 'rt', 'rw', 'kelurahan_kode', 'penjamin_id', 'alergi', 'created_by', 'created_at']),
    kunjungan: new Writer(await koneksi(), 'kunjungan', ['id', 'no_registrasi', 'pasien_id', 'jenis', 'unit_id', 'dokter_id', 'penjamin_id', 'kelas_id', 'antrean_id', 'status', 'cara_masuk', 'no_kartu', 'no_sep', 'is_pasien_baru', 'keluhan_utama', 'waktu_daftar', 'waktu_mulai', 'waktu_selesai', 'cara_pulang', 'keadaan_pulang', 'status_bayar', 'created_by', 'created_at']),
    antrean: new Writer(await koneksi(), 'antrean', ['id', 'tanggal', 'jenis', 'unit_id', 'nakes_id', 'nomor', 'kode', 'sumber', 'pasien_id', 'kunjungan_id', 'status', 'dipanggil_at', 'dilayani_at', 'selesai_at', 'jumlah_panggil', 'created_at']),
    triase: new Writer(await koneksi(), 'triase', ['id', 'kunjungan_id', 'waktu', 'level', 'cara_datang', 'keluhan', 'petugas_id', 'created_by', 'created_at']),
    ttv: new Writer(await koneksi(), 'tanda_vital', ['id', 'kunjungan_id', 'waktu', 'sistolik', 'diastolik', 'nadi', 'respirasi', 'suhu', 'spo2', 'kesadaran', 'berat_badan', 'skor_ews', 'petugas_id', 'created_by', 'created_at']),
    cppt: new Writer(await koneksi(), 'cppt', ['id', 'kunjungan_id', 'waktu', 'profesi', 'penulis_id', 'subjective', 'objective', 'assessment', 'plan', 'is_verified', 'verified_by', 'verified_at', 'created_by', 'created_at']),
    diagnosa: new Writer(await koneksi(), 'diagnosa', ['id', 'kunjungan_id', 'icd10_kode', 'tipe', 'kasus', 'dokter_id', 'created_by', 'created_at']),
    tindakan: new Writer(await koneksi(), 'tindakan', ['id', 'kunjungan_id', 'layanan_id', 'unit_id', 'waktu', 'qty', 'tarif', 'pelaksana_id', 'created_by', 'created_at']),
    order: new Writer(await koneksi(), 'order_penunjang', ['id', 'no_order', 'kunjungan_id', 'jenis', 'unit_tujuan_id', 'dokter_pengirim_id', 'prioritas', 'diagnosa_klinis', 'status', 'waktu_order', 'waktu_sampel', 'waktu_selesai', 'validator_id', 'created_by', 'created_at']),
    oitem: new Writer(await koneksi(), 'order_penunjang_item', ['id', 'order_id', 'layanan_id', 'tarif', 'ditagih', 'tindakan_id', 'hasil_teks', 'kesan', 'status']),
    hasil: new Writer(await koneksi(), 'hasil_lab', ['id', 'order_item_id', 'parameter_id', 'nilai', 'satuan', 'nilai_rujukan', 'flag', 'created_by', 'created_at']),
    resep: new Writer(await koneksi(), 'resep', ['id', 'no_resep', 'kunjungan_id', 'pasien_id', 'dokter_id', 'depo_id', 'jenis', 'status', 'is_cito', 'apoteker_id', 'waktu_resep', 'waktu_telaah', 'waktu_siap', 'waktu_serah', 'diterima_oleh', 'created_by', 'created_at']),
    ritem: new Writer(await koneksi(), 'resep_item', ['id', 'resep_id', 'barang_id', 'qty', 'qty_diberikan', 'signa', 'rute', 'harga']),
    mutasi: new Writer(await koneksi(), 'stok_mutasi', ['id', 'barang_id', 'unit_id', 'no_batch', 'jenis', 'qty', 'saldo_akhir', 'ref_tipe', 'ref_id', 'keterangan', 'created_by', 'created_at']),
    tagihan: new Writer(await koneksi(), 'tagihan', ['id', 'no_tagihan', 'kunjungan_id', 'penjamin_id', 'status', 'total', 'diskon', 'ditanggung', 'dibayar', 'difinalkan_at', 'difinalkan_by', 'created_at']),
    titem: new Writer(await koneksi(), 'tagihan_item', ['id', 'tagihan_id', 'sumber', 'ref_tipe', 'ref_id', 'deskripsi', 'unit_id', 'qty', 'harga', 'waktu', 'created_at']),
    bayar: new Writer(await koneksi(), 'pembayaran', ['id', 'no_kwitansi', 'tagihan_id', 'metode', 'jumlah', 'kasir_id', 'waktu']),
    jurnal: new Writer(await koneksi(), 'jurnal', ['id', 'no_jurnal', 'tanggal', 'jenis', 'sumber', 'ref_tipe', 'ref_id', 'keterangan', 'total', 'status', 'dibuat_oleh', 'disetujui_oleh', 'disetujui_at', 'created_at']),
    jdetail: new Writer(await koneksi(), 'jurnal_detail', ['id', 'jurnal_id', 'urutan', 'akun_id', 'unit_id', 'penjamin_id', 'debit', 'kredit', 'keterangan']),
    audit: new Writer(await koneksi(), 'audit_log', ['id', 'seq', 'pengguna_id', 'aksi', 'entitas', 'entitas_id', 'data', 'ip', 'created_at', 'prev_hash', 'hash', 'request_id']),
    ss: new Writer(await koneksi(), 'satusehat_antrian', ['id', 'kunjungan_id', 'resource', 'status', 'attempts', 'next_attempt_at', 'last_error', 'terkirim_at', 'created_at']),
  };

  async function audit(penggunaId, aksi, entitas, entitasId, data, waktu) {
    const id = ++ID.audit_log;
    const r = { id, pengguna_id: penggunaId, aksi, entitas, entitas_id: String(entitasId), data, ip: `10.10.${ri(1, 30)}.${ri(2, 250)}`, created_at: fmtDT(waktu), request_id: null };
    auditSeq += 1;
    const h = hashRow(auditHash, auditSeq, r);
    await W.audit.push([id, auditSeq, penggunaId, aksi, entitas, r.entitas_id, data == null ? null : JSON.stringify(data), r.ip, r.created_at, auditHash, h, null]);
    auditHash = h;
  }

  // ---- Stok: batch per (barang, depo) dengan saldo berjalan (FEFO) ---------------------
  const batches = new Map(); // `${barang}:${depo}` → [{ no, exp, qty, harga }]
  async function terimaStok(barang, depo, tgl) {
    const key = `${barang.id}:${depo}`;
    const list = batches.get(key) ?? [];
    const no = `G${compact(tgl)}`;
    const exp = new Date(tgl);
    exp.setMonth(exp.getMonth() + 24);
    const b = { no, exp: fmtD(exp), qty: 0, harga: Math.round(Number(barang.harga_jual) * 0.75) };
    const masuk = ri(1500, 3000);
    b.qty += masuk;
    list.push(b);
    batches.set(key, list);
    await W.mutasi.push([++ID.stok_mutasi, barang.id, depo, no, 'MASUK', masuk, b.qty, 'PENERIMAAN', null, 'Penerimaan (data uji)', users[0], fmtDT(tgl)]);
  }
  async function keluarStok(barang, depo, qty, resepId, waktu) {
    const key = `${barang.id}:${depo}`;
    let list = batches.get(key) ?? [];
    let tersedia = list.reduce((s, b) => s + b.qty, 0);
    if (tersedia < qty) {
      await terimaStok(barang, depo, addMin(waktu, -30));
      list = batches.get(key);
    }
    let sisa = qty;
    for (const b of list) {
      if (sisa <= 0) break;
      if (b.qty <= 0) continue;
      const ambil = Math.min(b.qty, sisa);
      b.qty -= ambil;
      sisa -= ambil;
      await W.mutasi.push([++ID.stok_mutasi, barang.id, depo, b.no, 'KELUAR', -ambil, b.qty, 'RESEP', resepId, null, users[0], fmtDT(waktu)]);
    }
    batches.set(key, list.filter((b) => b.qty > 0 || b === list[list.length - 1]));
  }

  // ---- Loop harian -----------------------------------------------------------------
  const now = new Date();
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let pasienDibuat = 0;
  const pasienPenjamin = [];
  const pasienDikenal = new Set();
  const rmAwal = nomor.get('RM') ?? 0;

  async function buatPasien(waktu) {
    const id = ++ID.pasien;
    pasienDibuat += 1;
    const n = rmAwal + pasienDibuat;
    nomor.set('RM', n);
    const jk = chance(0.52) ? 'P' : 'L';
    const lahir = new Date(ri(1940, 2025), ri(0, 11), ri(1, 28));
    const dd = pad(lahir.getDate() + (jk === 'P' ? 40 : 0), 2);
    const nik = `32${pad(10 + Math.floor(pasienDibuat / 10000), 4)}${dd}${pad(lahir.getMonth() + 1, 2)}${String(lahir.getFullYear()).slice(2)}${pad(pasienDibuat % 10000, 4)}`;
    const pj = chance(0.62) ? PJ_BPJS : chance(0.85) ? PJ_UMUM : pick(PJ_LAIN);
    pasienPenjamin[id] = pj;
    await W.pasien.push([
      id, pad(n, 8), chance(0.97) ? nik : null, pj === PJ_BPJS ? `000${pad(pasienDibuat, 10)}` : null,
      `${pick(NAMA_DEPAN)} ${pick(NAMA_BELAKANG)}${chance(0.3) ? ` ${pick(NAMA_BELAKANG)}` : ''}`, jk, 'BANDUNG', fmtD(lahir), 'ISLAM', `+628${ri(11, 99)}${pad(ri(0, 99999999), 8)}`,
      `Jl. ${pick(NAMA_BELAKANG)} No. ${ri(1, 200)}`, pad(ri(1, 15), 3), pad(ri(1, 10), 3), pick(kelurahan), pj, chance(0.05) ? 'Amoksisilin' : null, pick(users), fmtDT(waktu),
    ]);
    return id;
  }

  const hariMulai = new Date(today0);
  hariMulai.setDate(hariMulai.getDate() - (HARI - 1));
  const totalKunjunganPerkiraan = HARI * 900 * SKALA;
  for (let d = 0; d < HARI; d++) {
    const tgl = new Date(hariMulai);
    tgl.setDate(tgl.getDate() + d);
    const isToday = d === HARI - 1;
    const minggu = tgl.getDay() === 0;
    const fJam = isToday ? Math.max(0.05, Math.min(1, (now.getHours() + now.getMinutes() / 60 - 7) / 10)) : 1;
    const nRJ = Math.round((minggu ? 120 : ri(720, 840)) * SKALA * fJam);
    const nIGD = Math.round(ri(95, 125) * SKALA * (isToday ? Math.max(0.1, (now.getHours() + 1) / 24) : 1));
    const nRI = Math.round(ri(65, 85) * SKALA * fJam);
    const harian = [];
    const batasAkhir = isToday ? addMin(now, -2) : null;
    const jamAcak = (j0, j1) => {
      let t = new Date(tgl.getTime() + (j0 * 60 + rnd() * (j1 - j0) * 60) * 60_000);
      if (batasAkhir && t > batasAkhir) t = new Date(tgl.getTime() + rnd() * Math.max(1, batasAkhir - tgl));
      return t;
    };
    for (let i = 0; i < nRJ; i++) harian.push({ jenis: 'RJ', waktu: jamAcak(7, 16) });
    for (let i = 0; i < nIGD; i++) harian.push({ jenis: 'IGD', waktu: jamAcak(0, 24) });
    for (let i = 0; i < nRI; i++) harian.push({ jenis: 'RI', waktu: jamAcak(8, 22) });
    harian.sort((a, b) => a.waktu - b.waktu);

    // Penerimaan stok awal bulan (tiap depo, tiap obat)
    if (d === 0 || tgl.getDate() === 1) for (const b of obat) for (const dp of DEPO) await terimaStok(b, dp.id, addMin(tgl, 6 * 60));

    for (const k of harian) {
      const kid = ++ID.kunjungan;
      const waktu = k.waktu;
      const ymd = compact(waktu);
      // Pasien: baru (≈20%) atau lama
      const sisaPasien = TARGET_PASIEN - pasienDibuat;
      const pBaru = pasienDibuat < 2000 ? 0.9 : Math.min(0.9, Math.max(0.02, sisaPasien / Math.max(1, totalKunjunganPerkiraan - kid)));
      const pid = chance(pBaru) && sisaPasien > 0 ? await buatPasien(addMin(waktu, -3)) : ID.pasien - pasienDibuat + 1 + Math.floor(Math.pow(rnd(), 0.7) * pasienDibuat);
      const baru = !pasienDikenal.has(pid);
      pasienDikenal.add(pid);
      const pj = pasienPenjamin[pid] ?? PJ_UMUM;
      const unit = k.jenis === 'RJ' ? pick(POLI) : k.jenis === 'IGD' ? IGD : pick(RANAP);
      const dokter = k.jenis === 'RJ' ? pick(dokterPoli.get(unit.id)) : pick(DOKTER);
      const umurMenit = (now - waktu) / 60_000;
      const losMenit = k.jenis === 'RI' ? ri(1, 9) * 1440 + ri(0, 600) : k.jenis === 'IGD' ? ri(60, 360) : ri(30, 180);
      let status = 'SELESAI';
      if (chance(0.025) && umurMenit > 60) status = 'BATAL';
      else if (umurMenit < losMenit) status = umurMenit < 20 ? 'MENUNGGU' : 'DILAYANI';
      const aktif = status === 'MENUNGGU' || status === 'DILAYANI';
      const batal = status === 'BATAL';
      const mulai = status === 'MENUNGGU' ? null : addMin(waktu, ri(5, 40));
      const selesai = status === 'SELESAI' ? addMin(waktu, losMenit) : null;
      const mati = k.jenis === 'RI' && status === 'SELESAI' && chance(0.012);
      const kodeReg = `${k.jenis}-${ymd}`;
      const noReg = `${kodeReg}-${pad(next(`REG-${kodeReg}`), 4)}`;

      let antreanId = null;
      if (k.jenis === 'RJ') {
        antreanId = ++ID.antrean;
        const no = next(`ANTREAN-POLI-${unit.id}-${ymd}`);
        const st = batal ? 'BATAL' : status === 'MENUNGGU' ? 'MENUNGGU' : status === 'DILAYANI' ? 'DILAYANI' : 'SELESAI';
        await W.antrean.push([antreanId, fmtD(waktu), 'POLI', unit.id, dokter, no, `${(unit.prefix_antrean || 'P').toUpperCase()}-${pad(no, 3)}`, pick(['LOKET', 'LOKET', 'APM', 'MOBILE_JKN']), pid, kid, st,
          mulai ? fmtDT(addMin(mulai, -2)) : null, mulai ? fmtDT(mulai) : null, selesai ? fmtDT(selesai) : null, mulai ? 1 : 0, fmtDT(waktu)]);
      }
      await W.kunjungan.push([
        kid, noReg, pid, k.jenis, unit.id, dokter, pj, k.jenis === 'RI' ? pick(kelas) : null, antreanId, status,
        k.jenis === 'IGD' ? pick(['DATANG_SENDIRI', 'AMBULANS', 'RUJUKAN_FKTP']) : pick(['DATANG_SENDIRI', 'RUJUKAN_FKTP', 'KONTROL']),
        pj === PJ_BPJS ? `000${pad(pid, 10)}` : null, pj === PJ_BPJS && !batal ? `0301R001${ymd.slice(2, 6)}V${pad(kid % 1_000_000, 6)}` : null,
        baru ? 1 : 0, pick(KELUHAN), fmtDT(waktu), mulai ? fmtDT(mulai) : null, selesai ? fmtDT(selesai) : null,
        selesai ? (mati ? 'MENINGGAL' : k.jenis === 'RI' ? 'ATAS_PERSETUJUAN' : 'KONTROL') : null,
        selesai ? (mati ? pick(['MENINGGAL_KURANG_48', 'MENINGGAL_LEBIH_48']) : pick(['SEMBUH', 'MEMBAIK', 'MEMBAIK'])) : null,
        batal ? 'BELUM' : pj === PJ_BPJS ? 'DITANGGUNG' : status === 'SELESAI' ? 'LUNAS' : 'BELUM', pick(users), fmtDT(waktu),
      ]);
      await audit(pick(users), 'CREATE', 'kunjungan', kid, { no_registrasi: noReg, pasien_id: pid, jenis: k.jenis, unit_id: unit.id }, waktu);
      if (batal) continue;

      if (k.jenis === 'IGD') await W.triase.push([++ID.triase, kid, fmtDT(addMin(waktu, 3)), ri(2, 5), pick(['Jalan', 'Kursi roda', 'Brankar']), pick(KELUHAN), pick(PERAWAT), pick(users), fmtDT(addMin(waktu, 3))]);
      if (!mulai) continue;

      // TTV + CPPT + diagnosa (RI: catatan harian)
      const hariRawat = k.jenis === 'RI' ? Math.max(1, Math.min(10, Math.floor(Math.min(umurMenit, losMenit) / 1440))) : 1;
      for (let h = 0; h < hariRawat; h++) {
        const wt = addMin(mulai, h * 1440 + 5);
        await W.ttv.push([++ID.tanda_vital, kid, fmtDT(wt), ri(100, 160), ri(60, 100), ri(60, 110), ri(14, 24), (36 + rnd() * 2).toFixed(1), ri(93, 100), 'ALERT', ri(8, 95), ri(0, 3), pick(PERAWAT), pick(users), fmtDT(wt)]);
        const wc = addMin(wt, 10);
        const cid = ++ID.cppt;
        await W.cppt.push([cid, kid, fmtDT(wc), 'DOKTER', dokter, `Pasien mengeluh ${pick(KELUHAN).toLowerCase()}`, `KU baik, TD ${ri(100, 160)}/${ri(60, 100)}, N ${ri(60, 110)}`, 'Diagnosis kerja sesuai keluhan', 'Terapi simptomatik, edukasi, kontrol 1 minggu', 1, dokter, fmtDT(addMin(wc, 60)), pick(users), fmtDT(wc)]);
        await audit(pick(users), 'CREATE', 'cppt', cid, { kunjungan_id: kid, profesi: 'DOKTER' }, wc);
      }
      const dx1 = pilihIcd();
      await W.diagnosa.push([++ID.diagnosa, kid, dx1, 'PRIMER', baru || chance(0.4) ? 'BARU' : 'LAMA', dokter, pick(users), fmtDT(addMin(mulai, 15))]);
      if (chance(0.3)) {
        const dx2 = pilihIcd();
        if (dx2 !== dx1) await W.diagnosa.push([++ID.diagnosa, kid, dx2, 'SEKUNDER', 'BARU', dokter, pick(users), fmtDT(addMin(mulai, 16))]);
      }

      // Tagihan + item
      const tagId = ++ID.tagihan;
      const items = [];
      items.push(['ADMINISTRASI', 'kunjungan_admin', kid, L_ADMIN?.nama ?? 'Administrasi', unit.id, 1, Number(L_ADMIN?.tarif ?? 25000), waktu]);
      const nTind = k.jenis === 'RI' ? ri(2, 4) : ri(1, 2);
      for (let i = 0; i < nTind; i++) {
        const l = pick(L_TINDAKAN);
        const tid = ++ID.tindakan;
        const wt = addMin(mulai, 20 + i);
        await W.tindakan.push([tid, kid, l.id, unit.id, fmtDT(wt), 1, l.tarif, dokter, pick(users), fmtDT(wt)]);
        items.push(['TINDAKAN', 'tindakan', tid, l.nama, unit.id, 1, Number(l.tarif), wt]);
      }
      if (k.jenis === 'RI' && L_KAMAR) items.push(['KAMAR', null, null, 'Sewa kamar', unit.id, hariRawat, 350000, addMin(mulai, 1)]);

      // Order penunjang (≈50%)
      if (chance(k.jenis === 'RJ' ? 0.42 : 0.75)) {
        const isLab = chance(0.78);
        const oid = ++ID.order_penunjang;
        const prefix = isLab ? 'LAB' : 'RAD';
        const wo = addMin(mulai, 25);
        const umurOrder = (now - wo) / 60_000;
        const ost = umurOrder < 30 ? 'DIMINTA' : umurOrder < 120 ? (isLab ? 'SAMPEL_DIAMBIL' : 'DIPROSES') : 'SELESAI';
        await W.order.push([oid, `${prefix}-${ymd}-${pad(next(`${prefix}-${ymd}`), 4)}`, kid, isLab ? 'LAB' : 'RADIOLOGI', isLab ? LAB.id : RAD.id, dokter, chance(0.08) ? 'CITO' : 'RUTIN', dx1, ost,
          fmtDT(wo), ost !== 'DIMINTA' ? fmtDT(addMin(wo, 15)) : null, ost === 'SELESAI' ? fmtDT(addMin(wo, 110)) : null, ost === 'SELESAI' ? pick(DOKTER) : null, pick(users), fmtDT(wo)]);
        const nItem = isLab ? ri(1, 3) : 1;
        const dipakai = new Set();
        for (let i = 0; i < nItem; i++) {
          const l = pick(isLab ? L_LAB : L_RAD);
          if (dipakai.has(l.id)) continue;
          dipakai.add(l.id);
          const iid = ++ID.order_penunjang_item;
          let tid = null;
          if (ost !== 'DIMINTA') {
            tid = ++ID.tindakan;
            await W.tindakan.push([tid, kid, l.id, isLab ? LAB.id : RAD.id, fmtDT(addMin(wo, 15)), 1, l.tarif, pick(ANALIS), pick(users), fmtDT(addMin(wo, 15))]);
            items.push([isLab ? 'LAB' : 'RADIOLOGI', 'tindakan', tid, l.nama, isLab ? LAB.id : RAD.id, 1, Number(l.tarif), addMin(wo, 15)]);
          }
          await W.oitem.push([iid, oid, l.id, l.tarif, 1, tid, !isLab && ost === 'SELESAI' ? 'Tampak dalam batas normal.' : null, !isLab && ost === 'SELESAI' ? 'Normal' : null, ost === 'SELESAI' ? 'SELESAI' : 'DIMINTA']);
          if (isLab && ost === 'SELESAI') {
            for (const p of paramBy.get(l.id) ?? []) {
              const min = Number(p.rujukan_min ?? 1);
              const max = Number(p.rujukan_max ?? min * 2 + 1);
              const v = min + rnd() * (max - min) * 1.3;
              await W.hasil.push([++ID.hasil_lab, iid, p.id, v.toFixed(1), p.satuan, `${min}-${max}`, v > max ? 'H' : 'N', pick(users), fmtDT(addMin(wo, 100))]);
            }
          }
        }
      }

      // Resep (≈60%)
      if (chance(0.6)) {
        const rid = ++ID.resep;
        const depo = k.jenis === 'RI' ? DEPO[1 % DEPO.length] : DEPO[0];
        const wr = addMin(mulai, 30);
        const umurResep = (now - wr) / 60_000;
        const rst = umurResep < 15 ? 'DIKIRIM' : umurResep < 30 ? 'DITELAAH' : umurResep < 45 ? 'DISIAPKAN' : 'DISERAHKAN';
        const wSerah = rst === 'DISERAHKAN' ? addMin(wr, 40) : null;
        await W.resep.push([rid, `RSP-${ymd}-${pad(next(`RSP-${ymd}`), 4)}`, kid, pid, dokter, depo.id, k.jenis === 'RJ' ? 'RAWAT_JALAN' : k.jenis === 'IGD' ? 'IGD' : 'RAWAT_INAP', rst, 0, rst !== 'DIKIRIM' ? pick(APOTEKER) : null,
          fmtDT(wr), rst !== 'DIKIRIM' ? fmtDT(addMin(wr, 10)) : null, ['DISIAPKAN', 'DISERAHKAN'].includes(rst) ? fmtDT(addMin(wr, 25)) : null, wSerah ? fmtDT(wSerah) : null, wSerah ? 'Pasien' : null, pick(users), fmtDT(wr)]);
        const nObat = ri(1, 4);
        const dipakai = new Set();
        for (let i = 0; i < nObat; i++) {
          const b = pick(obat);
          if (dipakai.has(b.id)) continue;
          dipakai.add(b.id);
          const qty = pick([5, 10, 10, 15, 20, 30]);
          const iid = ++ID.resep_item;
          await W.ritem.push([iid, rid, b.id, qty, rst === 'DISERAHKAN' ? qty : null, pick(['3x1 sesudah makan', '2x1', '1x1 malam', 'k/p']), 'Oral', b.harga_jual]);
          if (wSerah) {
            await keluarStok(b, depo.id, qty, rid, wSerah);
            items.push(['OBAT', 'resep_item', iid, b.nama, depo.id, qty, Number(b.harga_jual), wSerah]);
          }
        }
        await audit(pick(users), 'CREATE', 'resep', rid, { kunjungan_id: kid }, wr);
      }

      // Tagihan: total & status
      const total = items.reduce((s, it) => s + it[5] * it[6], 0);
      const umurHari = umurMenit / 1440;
      let tst = 'LUNAS';
      if (aktif) tst = 'TERBUKA';
      else if (umurHari < 30 && chance(0.06)) tst = 'FINAL';
      const bpjs = pj === PJ_BPJS;
      const ditanggung = bpjs || PJ_LAIN.includes(pj) ? total : 0;
      const dibayar = tst === 'LUNAS' && !ditanggung ? total : 0;
      const wFinal = selesai ?? addMin(waktu, losMenit);
      await W.tagihan.push([tagId, `INV-${ymd}-${pad(next(`INV-${ymd}`), 4)}`, kid, pj, tst, total, 0, tst === 'TERBUKA' ? 0 : ditanggung, dibayar, tst !== 'TERBUKA' ? fmtDT(wFinal) : null, tst !== 'TERBUKA' ? pick(users) : null, fmtDT(waktu)]);
      for (const it of items) await W.titem.push([++ID.tagihan_item, tagId, it[0], it[1], it[2], it[3], it[4], it[5], it[6], fmtDT(it[7]), fmtDT(it[7])]);
      if (dibayar > 0) {
        const bid = ++ID.pembayaran;
        const wb = addMin(wFinal, ri(5, 30));
        const ymdB = compact(wb);
        await W.bayar.push([bid, `KW-${ymdB}-${pad(next(`KW-${ymdB}`), 4)}`, tagId, pick(['TUNAI', 'TUNAI', 'QRIS', 'DEBIT']), dibayar, users[0], fmtDT(wb)]);
        await audit(users[0], 'CREATE', 'pembayaran', bid, { tagihan_id: tagId, jumlah: dibayar }, wb);
        // Jurnal penerimaan kas: D Kas = K Pendapatan (per kelompok) — selalu seimbang.
        const jid = ++ID.jurnal;
        const per = new Map();
        for (const it of items) {
          const a = AK_PDPT[['ADMINISTRASI', 'TINDAKAN', 'LAB', 'RADIOLOGI', 'OBAT', 'KAMAR'].indexOf(it[0]) % AK_PDPT.length] ?? AK_PDPT[0];
          per.set(a, (per.get(a) ?? 0) + it[5] * it[6]);
        }
        const ymdJ = compact(wb);
        await W.jurnal.push([jid, `JO-${ymdJ}-${pad(next(`JO-${ymdJ}`), 4)}`, fmtD(wb), 'OTOMATIS', 'KASIR', 'pembayaran', bid, `Penerimaan kasir ${noReg}`, dibayar, 'POSTED', users[0], users[0], fmtDT(wb), fmtDT(wb)]);
        let u = 1;
        await W.jdetail.push([++ID.jurnal_detail, jid, u++, AK_KAS, unit.id, pj, dibayar, 0, null]);
        for (const [a, v] of per) await W.jdetail.push([++ID.jurnal_detail, jid, u++, a, unit.id, pj, 0, v, null]);
      } else if (ditanggung > 0 && tst === 'LUNAS' && chance(0.5)) {
        // Jurnal pengakuan piutang penjamin: D Piutang = K Pendapatan.
        const jid = ++ID.jurnal;
        const ymdJ = compact(wFinal);
        await W.jurnal.push([jid, `JO-${ymdJ}-${pad(next(`JO-${ymdJ}`), 4)}`, fmtD(wFinal), 'OTOMATIS', 'BILLING', 'tagihan', tagId, `Piutang penjamin ${noReg}`, ditanggung, 'POSTED', users[0], users[0], fmtDT(wFinal), fmtDT(wFinal)]);
        await W.jdetail.push([++ID.jurnal_detail, jid, 1, AK_PIUTANG, unit.id, pj, ditanggung, 0, null]);
        await W.jdetail.push([++ID.jurnal_detail, jid, 2, AK_PDPT[0], unit.id, pj, 0, ditanggung, null]);
      }

      // Antrean SATUSEHAT (Encounter inti)
      if (selesai) {
        const terkirim = umurHari > 1 && !chance(0.01);
        await W.ss.push([++ID.satusehat_antrian, kid, 'INTI', terkirim ? 'TERKIRIM' : chance(0.3) ? 'GAGAL' : 'PENDING', terkirim ? 1 : ri(0, 3), fmtDT(addMin(selesai, 10)), terkirim ? null : 'Timeout (data uji)', terkirim ? fmtDT(addMin(selesai, 10)) : null, fmtDT(selesai)]);
      }
    }
    if (d % 60 === 0 || isToday) {
      const s = Math.round((Date.now() - t0) / 1000);
      console.log(`[${s}s] ${fmtD(tgl)} kunjungan=${ID.kunjungan} pasien=${ID.pasien} audit=${ID.audit_log} mutasi=${ID.stok_mutasi}`);
    }
  }
  // Sisa pasien (terdaftar tanpa kunjungan, mis. hasil migrasi data lama)
  while (pasienDibuat < TARGET_PASIEN) await buatPasien(new Date(hariMulai.getTime() + rnd() * (now - hariMulai)));

  for (const w of writers) await w.flush();
  await Promise.all(writers.map((w) => w.pending));

  // ---- Stok akhir = saldo batch (selalu ≥ 0) ------------------------------------------
  const stokRows = [];
  for (const [key, list] of batches) {
    const [barangId, depo] = key.split(':').map(Number);
    for (const b of list) stokRows.push([barangId, depo, b.no, b.exp, b.qty, b.harga]);
  }
  for (let i = 0; i < stokRows.length; i += 2000) {
    await m.query('INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty, harga_beli) VALUES ? ON DUPLICATE KEY UPDATE qty = VALUES(qty)', [stokRows.slice(i, i + 2000)]);
  }

  // ---- nomor_urut & ujung rantai audit -------------------------------------------------
  const nomorRows = [...nomor.entries()];
  for (let i = 0; i < nomorRows.length; i += 5000) {
    await m.query('INSERT INTO nomor_urut (kunci, nilai) VALUES ? ON DUPLICATE KEY UPDATE nilai = GREATEST(nilai, VALUES(nilai))', [nomorRows.slice(i, i + 5000)]);
  }
  await m.query('INSERT INTO audit_chain_head (id, seq, hash) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE seq = VALUES(seq), hash = VALUES(hash)', [auditSeq, auditHash]);
  console.log('membangun ulang indeks & FK ...');
  await pulihkanIndeks(m);

  for (const w of writers) await w.conn.end();
  console.log('\nSelesai dalam', Math.round((Date.now() - t0) / 1000), 'detik');
  for (const w of writers) console.log(`  ${w.table.padEnd(24)} +${w.count}`);
  console.log(`  stok (batch)             ${stokRows.length}`);
  await m.end();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
