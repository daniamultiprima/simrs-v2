/**
 * CEK KESEHATAN REPLIKA MySQL (N2-32) — untuk cron/monitoring (kode keluar 0 = sehat).
 *
 *   node scripts/ha/cek-replikasi.js [--maks-lag=300] [--json]
 *
 * Koneksi ke REPLIKA dari env: REPLIKA_HOST, REPLIKA_PORT (3306), REPLIKA_USER, REPLIKA_PASSWORD
 * (user cukup berhak REPLICATION CLIENT). Kode keluar:
 *   0 sehat · 1 replikasi berhenti/galat · 2 tertinggal > --maks-lag detik · 3 bukan replika /
 *   tidak terjangkau. Contoh cron tiap 5 menit + kirim email bila kode ≠ 0 — lihat docs/HA-DR.md.
 */
import '../../src/config/load-env.js';
import mysql from 'mysql2/promise';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=');
const MAKS_LAG = Number(arg('maks-lag') ?? 300);
const JSON_OUT = process.argv.includes('--json');

/** Nilai kolom SHOW REPLICA STATUS (8.0.22+) dengan cadangan nama lama (SHOW SLAVE STATUS). */
const kolom = (r, baru, lama) => r[baru] ?? r[lama] ?? null;

/** Nilai status replika → ringkasan + kode keluar (fungsi murni). */
export function nilaiReplika(r, maksLag = 300) {
  if (!r) return { kode: 3, status: 'BUKAN_REPLIKA', pesan: 'SHOW REPLICA STATUS kosong — server ini bukan replika' };
  const io = kolom(r, 'Replica_IO_Running', 'Slave_IO_Running');
  const sql = kolom(r, 'Replica_SQL_Running', 'Slave_SQL_Running');
  const lagMentah = kolom(r, 'Seconds_Behind_Source', 'Seconds_Behind_Master');
  const lag = lagMentah == null ? null : Number(lagMentah);
  const ringkas = {
    io_running: io,
    sql_running: sql,
    lag_detik: lag,
    sumber: `${kolom(r, 'Source_Host', 'Master_Host')}:${kolom(r, 'Source_Port', 'Master_Port')}`,
    binlog_sumber: `${kolom(r, 'Source_Log_File', 'Master_Log_File')}:${kolom(r, 'Read_Source_Log_Pos', 'Read_Master_Log_Pos')}`,
    galat_io: kolom(r, 'Last_IO_Error', 'Last_IO_Error') || null,
    galat_sql: kolom(r, 'Last_SQL_Error', 'Last_SQL_Error') || null,
  };
  if (io !== 'Yes' || sql !== 'Yes') return { kode: 1, status: 'BERHENTI', pesan: `Replikasi berhenti (IO=${io}, SQL=${sql}) ${ringkas.galat_io ?? ''} ${ringkas.galat_sql ?? ''}`.trim(), ...ringkas };
  if (lag == null || lag > maksLag) return { kode: 2, status: 'TERTINGGAL', pesan: `Replika tertinggal ${lag ?? '?'} detik (batas ${maksLag})`, ...ringkas };
  return { kode: 0, status: 'SEHAT', pesan: `Replika sehat, tertinggal ${lag} detik`, ...ringkas };
}

async function main() {
  let conn;
  let hasil;
  try {
    conn = await mysql.createConnection({
      host: process.env.REPLIKA_HOST || '127.0.0.1',
      port: Number(process.env.REPLIKA_PORT || 3306),
      user: process.env.REPLIKA_USER || 'root',
      password: process.env.REPLIKA_PASSWORD || '',
      connectTimeout: 10_000,
    });
    const [rows] = await conn.query('SHOW REPLICA STATUS');
    hasil = nilaiReplika(rows[0], MAKS_LAG);
    const [[ro]] = await conn.query('SELECT @@read_only AS read_only, @@super_read_only AS super_read_only');
    hasil.read_only = Number(ro.read_only) === 1;
    hasil.super_read_only = Number(ro.super_read_only) === 1;
    if (hasil.kode === 0 && !hasil.super_read_only) hasil.peringatan = 'super_read_only=OFF — aktifkan agar replika tidak bisa ditulisi tidak sengaja';
  } catch (err) {
    hasil = { kode: 3, status: 'TIDAK_TERJANGKAU', pesan: `Replika tidak terjangkau: ${err.message}` };
  } finally {
    await conn?.end().catch(() => {});
  }
  if (JSON_OUT) console.log(JSON.stringify(hasil));
  else {
    console.log(`${hasil.kode === 0 ? '✅' : '❌'} ${hasil.pesan}`);
    if (hasil.peringatan) console.log(`⚠️  ${hasil.peringatan}`);
  }
  process.exit(hasil.kode);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) main();
