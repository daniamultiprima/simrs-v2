/**
 * UJI A/B QUERY (lama vs baru) dalam kondisi mesin yang SAMA — bergantian, median N putaran.
 *   DB_PORT=3307 DB_NAME=perf_be node scripts/perf/ab-query.mjs [--n=5] [--out=ab.json]
 *
 * "Lama" = SQL/plan sebelum optimasi (indeks baru diabaikan dengan IGNORE INDEX, atau pola
 * query lama), "baru" = SQL/plan sesudah. Dipakai di samping bench.mjs karena latensi HTTP
 * sangat dipengaruhi kondisi mesin (mis. laptop berpindah ke baterai di tengah pengukuran).
 */
process.env.TZ = 'Asia/Jakarta';
import fs from 'node:fs';
import mysql from 'mysql2/promise';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const N = Number(arg.n ?? 5);
const db = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306), user: 'root', database: process.env.DB_NAME, dateStrings: true, multipleStatements: false });
const one = async (sql, p = []) => (await db.query(sql, p))[0][0] ?? {};
const p2 = (n) => String(n).padStart(2, '0');
const d = new Date();
const today = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const besok = (() => {
  const x = new Date(d);
  x.setDate(x.getDate() + 1);
  return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`;
})();
const ri = await one("SELECT id FROM kunjungan WHERE jenis = 'RI' AND status = 'DILAYANI' ORDER BY id LIMIT 1");
const kas = await one("SELECT id FROM akun WHERE kode = '1-1101'");
const depo = await one("SELECT id FROM unit WHERE jenis = 'FARMASI' ORDER BY id LIMIT 1");
const nakes = "NULLIF(TRIM(CONCAT_WS(' ', NULLIF(n.gelar_depan,''), CONCAT(n.nama, IF(n.gelar_belakang IS NULL OR n.gelar_belakang = '', '', CONCAT(', ', n.gelar_belakang))))), '')";
const SELK = (ignoreAntrean) => `SELECT k.*, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama, ${nakes} AS dokter_nama, pj.nama AS penjamin_nama,
   (SELECT a.kode FROM antrean a ${ignoreAntrean ? 'IGNORE INDEX (idx_antrean_kunjungan)' : ''} WHERE a.kunjungan_id = k.id AND a.jenis = 'POLI' ORDER BY a.id DESC LIMIT 1) AS antrean_kode,
   (SELECT t.level FROM triase t WHERE t.kunjungan_id = k.id ORDER BY t.waktu DESC, t.id DESC LIMIT 1) AS triase_level
  FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN nakes n ON n.id = k.dokter_id`;
const MUTASI = (ign) => `SELECT d.akun_id, SUM(d.debit) AS d, SUM(d.kredit) AS k FROM jurnal_detail d ${ign} JOIN jurnal j ON j.id = d.jurnal_id WHERE j.status IN ('POSTED','DIBATALKAN') AND j.tanggal <= '${today}' GROUP BY d.akun_id`;

const PASANGAN = [
  ['Daftar kunjungan hari ini (20 baris)', `${SELK(true)} WHERE k.waktu_daftar >= '${today}' AND k.waktu_daftar < '${besok}' ORDER BY k.waktu_daftar DESC LIMIT 20`, `${SELK(false)} WHERE k.waktu_daftar >= '${today}' AND k.waktu_daftar < '${besok}' ORDER BY k.waktu_daftar DESC LIMIT 20`],
  ['Detail kunjungan RI (1 baris)', `${SELK(true)} WHERE k.id = ${ri.id}`, `${SELK(false)} WHERE k.id = ${ri.id}`],
  ['Worklist IGD aktif', `${SELK(true).replace('FROM kunjungan k', 'FROM kunjungan k IGNORE INDEX (idx_kunjungan_status)')} WHERE k.status NOT IN ('SELESAI','BATAL') AND k.jenis = 'IGD' ORDER BY k.waktu_daftar DESC LIMIT 100`,
    `${SELK(false)} WHERE k.status IN ('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI') AND k.jenis = 'IGD' ORDER BY k.waktu_daftar DESC LIMIT 100`],
  ['Hitung worklist IGD aktif', "SELECT COUNT(*) FROM kunjungan k IGNORE INDEX (idx_kunjungan_status) JOIN pasien p ON p.id = k.pasien_id WHERE k.status NOT IN ('SELESAI','BATAL') AND k.jenis = 'IGD'",
    "SELECT COUNT(*) FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.status IN ('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI') AND k.jenis = 'IGD'"],
  ['Cari nama pasien — COUNT', "SELECT COUNT(*) FROM pasien p IGNORE INDEX (idx_pasien_nama_hapus, idx_pasien_hapus) WHERE p.deleted_at IS NULL AND p.nama LIKE '%IWAN%'",
    "SELECT COUNT(*) FROM pasien p FORCE INDEX (idx_pasien_nama_hapus) WHERE p.deleted_at IS NULL AND p.nama LIKE '%IWAN%'"],
  ['Cari nama pasien langka — 20 id', "SELECT p.id FROM pasien p IGNORE INDEX (idx_pasien_nama_hapus, idx_pasien_hapus) WHERE p.deleted_at IS NULL AND p.nama LIKE '%ROHMAN TANJUNG%' ORDER BY p.id DESC LIMIT 20",
    "SELECT p.id FROM pasien p FORCE INDEX (idx_pasien_nama_hapus) WHERE p.deleted_at IS NULL AND p.nama LIKE '%ROHMAN TANJUNG%' ORDER BY p.id DESC LIMIT 20"],
  ['Cari akhiran No. RM — COUNT', "SELECT COUNT(*) FROM pasien p WHERE p.deleted_at IS NULL AND p.no_rm LIKE '%3938'", "SELECT COUNT(*) FROM pasien p WHERE p.deleted_at IS NULL AND p.no_rm_balik LIKE '8393%'"],
  ['Total pasien (daftar tanpa filter)', 'SELECT COUNT(*) FROM pasien p IGNORE INDEX (idx_pasien_hapus, idx_pasien_nama_hapus) WHERE p.deleted_at IS NULL', 'SELECT COUNT(*) FROM pasien p WHERE p.deleted_at IS NULL'],
  ['Kartu stok (window seluruh riwayat → rentang + saldo)',
    `SELECT * FROM (SELECT m.id, m.qty, m.created_at, u.nama AS oleh, SUM(m.qty) OVER (ORDER BY m.created_at, m.id) AS saldo FROM stok_mutasi m IGNORE INDEX (idx_mutasi_kartu) LEFT JOIN pengguna u ON u.id = m.created_by WHERE m.barang_id = 1 AND m.unit_id = ${depo.id}) x WHERE x.created_at >= '${today.slice(0, 8)}01' ORDER BY x.created_at DESC, x.id DESC LIMIT 1000`,
    `SELECT m.id, m.qty, m.created_at, u.nama AS oleh FROM stok_mutasi m LEFT JOIN pengguna u ON u.id = m.created_by WHERE m.barang_id = 1 AND m.unit_id = ${depo.id} AND m.created_at >= '${today.slice(0, 8)}01' ORDER BY m.created_at DESC, m.id DESC LIMIT 1000`],
  ['Kartu stok — saldo awal', `SELECT SUM(qty) FROM stok_mutasi IGNORE INDEX (idx_mutasi_kartu) WHERE barang_id = 1 AND unit_id = ${depo.id} AND created_at < '${today.slice(0, 8)}01'`,
    `SELECT SUM(qty) FROM stok_mutasi WHERE barang_id = 1 AND unit_id = ${depo.id} AND created_at < '${today.slice(0, 8)}01'`],
  ['Neraca/posisi: mutasi per akun s.d. hari ini', MUTASI('IGNORE INDEX (idx_jd_jurnal_cover, idx_jd_akun_cover)'), MUTASI('')],
  ['Buku besar kas: saldo awal', `SELECT SUM(d.debit), SUM(d.kredit) FROM jurnal_detail d IGNORE INDEX (idx_jd_akun_cover, idx_jd_jurnal_cover) JOIN jurnal j ON j.id = d.jurnal_id WHERE d.akun_id = ${kas.id} AND j.status IN ('POSTED','DIBATALKAN') AND j.tanggal < '${today.slice(0, 8)}01'`,
    `SELECT SUM(d.debit), SUM(d.kredit) FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id WHERE d.akun_id = ${kas.id} AND j.status IN ('POSTED','DIBATALKAN') AND j.tanggal < '${today.slice(0, 8)}01'`],
  ['Daftar jurnal 1 bulan (COUNT)', `SELECT COUNT(*) FROM jurnal j IGNORE INDEX (idx_jurnal_tgl) WHERE j.tanggal BETWEEN '${today.slice(0, 8)}01' AND '${today}'`, `SELECT COUNT(*) FROM jurnal j WHERE j.tanggal BETWEEN '${today.slice(0, 8)}01' AND '${today}'`],
  ['Konsol SATUSEHAT: halaman 1', 'SELECT a.id, k.no_registrasi, p.nama FROM satusehat_antrian a IGNORE INDEX (idx_ssantrian_update, idx_ssantrian_status_update) JOIN kunjungan k ON k.id = a.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id ORDER BY a.updated_at DESC LIMIT 20',
    'SELECT a.id, k.no_registrasi, p.nama FROM satusehat_antrian a JOIN kunjungan k ON k.id = a.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id ORDER BY a.updated_at DESC LIMIT 20'],
  ['Konsol SATUSEHAT: total', 'SELECT COUNT(*) FROM satusehat_antrian a JOIN kunjungan k ON k.id = a.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id', 'SELECT COUNT(*) FROM satusehat_antrian a'],
  ['RL 3.19 (setahun)', `SELECT pj.jenis, k.jenis, COUNT(*), SUM((SELECT COUNT(*) FROM order_penunjang o WHERE o.kunjungan_id = k.id AND o.jenis = 'LAB' AND o.status = 'SELESAI')) lab, SUM((SELECT COUNT(*) FROM order_penunjang o WHERE o.kunjungan_id = k.id AND o.jenis = 'RADIOLOGI' AND o.status = 'SELESAI')) rad, SUM((SELECT COUNT(*) FROM order_penunjang o WHERE o.kunjungan_id = k.id AND o.jenis NOT IN ('LAB','RADIOLOGI') AND o.status = 'SELESAI')) lain FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.status <> 'BATAL' AND k.waktu_daftar >= '${d.getFullYear()}-01-01' AND k.waktu_daftar < '${d.getFullYear() + 1}-01-01' GROUP BY pj.jenis, k.jenis`,
    `SELECT pj.jenis, k.jenis, COUNT(*), SUM(o.lab), SUM(o.rad), SUM(o.lain) FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id JOIN LATERAL (SELECT COALESCE(SUM(o.jenis = 'LAB'), 0) lab, COALESCE(SUM(o.jenis = 'RADIOLOGI'), 0) rad, COALESCE(SUM(o.jenis NOT IN ('LAB','RADIOLOGI')), 0) lain FROM order_penunjang o WHERE o.kunjungan_id = k.id AND o.status = 'SELESAI') o ON TRUE WHERE k.status <> 'BATAL' AND k.waktu_daftar >= '${d.getFullYear()}-01-01' AND k.waktu_daftar < '${d.getFullYear() + 1}-01-01' GROUP BY pj.jenis, k.jenis`],
  ['RL 3.5 (setahun)', `SELECT u.nama, k.pasien_id, ps.jenis_kelamin, (SELECT w2.nama FROM wilayah w4 JOIN wilayah w3 ON w3.kode = w4.induk_kode JOIN wilayah w2 ON w2.kode = w3.induk_kode WHERE w4.kode = ps.kelurahan_kode) AS kab FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN pasien ps ON ps.id = k.pasien_id WHERE k.jenis = 'RJ' AND k.status <> 'BATAL' AND k.waktu_daftar >= '${d.getFullYear()}-01-01' AND k.waktu_daftar < '${d.getFullYear() + 1}-01-01'`,
    `SELECT u.nama, k.pasien_id, ps.jenis_kelamin, ps.kelurahan_kode FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN pasien ps ON ps.id = k.pasien_id WHERE k.jenis = 'RJ' AND k.status <> 'BATAL' AND k.waktu_daftar >= '${d.getFullYear()}-01-01' AND k.waktu_daftar < '${d.getFullYear() + 1}-01-01'`],
];

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
async function ukur(sql) {
  const t0 = performance.now();
  try {
    await db.query(`SET SESSION max_execution_time = 120000`);
    await db.query(sql);
    return performance.now() - t0;
  } catch (e) {
    return e.code === 'ER_QUERY_TIMEOUT' || /maximum statement execution time/i.test(e.message) ? Infinity : Promise.reject(e);
  }
}
const hasil = [];
for (const [label, lama, baru] of PASANGAN) {
  const L = [];
  const B = [];
  await ukur(baru); // pemanasan
  for (let i = 0; i < N; i++) {
    const l = await ukur(lama);
    L.push(l);
    B.push(await ukur(baru));
    if (l > 20_000) break; // query lama sangat lambat: cukup satu sampel
  }
  const r = { label, lama_ms: +median(L).toFixed(1), baru_ms: +median(B).toFixed(1), n: L.length };
  hasil.push(r);
  console.log(`${label.padEnd(52)} lama ${String(r.lama_ms).padStart(9)} ms   baru ${String(r.baru_ms).padStart(8)} ms   (${(r.lama_ms / r.baru_ms).toFixed(1)}×, n=${r.n})`);
}
if (arg.out) fs.writeFileSync(arg.out, JSON.stringify(hasil, null, 2));
await db.end();
