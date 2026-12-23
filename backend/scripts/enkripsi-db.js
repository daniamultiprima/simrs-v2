/**
 * ENKRIPSI DATA SAAT DISIMPAN (encryption at rest) — MySQL 8.0/8.4 InnoDB.
 *
 *   node scripts/enkripsi-db.js              tampilkan status (keyring, tabel, default skema, redo/undo/binlog)
 *   node scripts/enkripsi-db.js --terapkan   enkripsi SELURUH tabel InnoDB basis data SIMRS + default skema
 *                                            + redo/undo log (dan binlog bila binlog aktif)
 *   node scripts/enkripsi-db.js --json       status dalam JSON (bukti asesmen)
 *
 * Prasyarat: komponen keyring MySQL SUDAH aktif (lihat docs/keamanan-satusehat/ENKRIPSI-AT-REST.md).
 * Tanpa keyring, MySQL menolak ENCRYPTION='Y' (ER 3185 "Can't find master key from keyring").
 *
 * Hak yang diperlukan: ALTER pada tabel SIMRS; SET PERSIST memerlukan SYSTEM_VARIABLES_ADMIN
 * (bila akun aplikasi tidak punya, skrip menampilkan perintah SQL untuk dijalankan DBA).
 * Kredensial lain dapat diberikan lewat ENKRIPSI_DB_USER / ENKRIPSI_DB_PASSWORD (mis. akun DBA).
 *
 * PERHATIAN: ALTER TABLE ... ENCRYPTION='Y' MEMBANGUN ULANG tabel (salinan penuh) — jalankan pada
 * jam pemeliharaan, setelah backup (`npm run backup -- --simpan`). Kunci keyring WAJIB ikut
 * dicadangkan terpisah: tanpa berkas keyring, data terenkripsi TIDAK dapat dibaca kembali.
 */
import '../src/config/load-env.js';

if (process.env.ENKRIPSI_DB_USER) process.env.DB_USER = process.env.ENKRIPSI_DB_USER;
if (process.env.ENKRIPSI_DB_PASSWORD !== undefined) process.env.DB_PASSWORD = process.env.ENKRIPSI_DB_PASSWORD;

const { pool, query } = await import('../src/db/pool.js');
const { statusEnkripsiDb, nilaiEnkripsi } = await import('../src/core/enkripsi-db.js');

const arg = new Set(process.argv.slice(2));
const ya = (b) => (b === null ? 'tidak diketahui' : b ? 'YA' : 'tidak');

function cetak(st) {
  const n = nilaiEnkripsi(st);
  console.log(`Server            : ${st.server}`);
  console.log(`Basis data        : ${st.skema.nama}`);
  const kr = st.keyring.aktif === true
    ? `AKTIF (${st.keyring.komponen ?? 'disimpulkan dari tabel/log terenkripsi'})`
    : st.keyring.aktif === false ? 'TIDAK AKTIF' : 'TIDAK DIKETAHUI (akun tanpa hak membaca performance_schema.keyring_component_status)';
  console.log(`Keyring           : ${kr}`);
  console.log(`Default skema     : ${ya(st.skema.default_enkripsi)}`);
  console.log(`Tabel terenkripsi : ${st.tabel.terenkripsi} / ${st.tabel.total}`);
  console.log(`Redo log          : ${ya(st.log.redo)}`);
  console.log(`Undo log          : ${ya(st.log.undo)}`);
  console.log(`Binlog            : ${st.log.binlog_aktif ? ya(st.log.binlog) : 'binlog tidak aktif'}`);
  console.log(`Penilaian         : ${n.status} — ${n.keterangan}`);
  if (st.tabel.belum.length && st.tabel.belum.length <= 20) console.log(`Belum terenkripsi : ${st.tabel.belum.join(', ')}`);
  else if (st.tabel.belum.length) console.log(`Belum terenkripsi : ${st.tabel.belum.slice(0, 20).join(', ')} … (+${st.tabel.belum.length - 20})`);
}

async function setPersist(nama) {
  try {
    await query(`SET PERSIST ${nama} = ON`);
    console.log(`  ✓ SET PERSIST ${nama} = ON`);
    return true;
  } catch (err) {
    console.log(`  ✗ ${nama}: ${err.message}`);
    console.log(`    → minta DBA menjalankan: SET PERSIST ${nama} = ON;`);
    return false;
  }
}

async function terapkan(st) {
  if (st.mariadb) throw new Error('Server MariaDB: gunakan plugin file_key_management (lihat dokumentasi MariaDB) — skrip ini khusus MySQL 8');
  if (st.keyring.aktif === false) throw new Error('Keyring MySQL belum aktif. Pasang komponen keyring dulu (docs/keamanan-satusehat/ENKRIPSI-AT-REST.md) lalu restart MySQL.');
  if (st.keyring.aktif !== true) console.log('⚠ Status keyring tidak terbaca oleh akun ini — tetap mencoba; MySQL menolak (ER 3185) bila keyring tidak aktif.');
  const db = st.skema.nama;
  console.log(`\n▶ Default enkripsi skema \`${db}\``);
  await query(`ALTER SCHEMA \`${db.replace(/`/g, '``')}\` DEFAULT ENCRYPTION = 'Y'`);
  console.log('  ✓ tabel BARU otomatis terenkripsi');
  console.log(`\n▶ Enkripsi ${st.tabel.belum.length} tabel (dibangun ulang satu per satu)`);
  let ok = 0;
  const gagal = [];
  for (const [i, t] of st.tabel.belum.entries()) {
    const mulai = Date.now();
    try {
      await query(`ALTER TABLE \`${t.replace(/`/g, '``')}\` ENCRYPTION = 'Y'`);
      ok += 1;
      console.log(`  [${i + 1}/${st.tabel.belum.length}] ${t} ✓ ${((Date.now() - mulai) / 1000).toFixed(1)} dtk`);
    } catch (err) {
      gagal.push(t);
      console.log(`  [${i + 1}/${st.tabel.belum.length}] ${t} ✗ ${err.message}`);
    }
  }
  console.log('\n▶ Log InnoDB');
  await setPersist('innodb_redo_log_encrypt');
  await setPersist('innodb_undo_log_encrypt');
  if (st.log.binlog_aktif) await setPersist('binlog_encryption');
  console.log(`\nSelesai: ${ok} tabel dienkripsi${gagal.length ? `, ${gagal.length} gagal (${gagal.join(', ')})` : ''}.`);
  return gagal.length === 0;
}

try {
  const st = await statusEnkripsiDb();
  if (arg.has('--json')) {
    console.log(JSON.stringify({ ...st, penilaian: nilaiEnkripsi(st), waktu: new Date().toISOString() }, null, 2));
  } else if (arg.has('--terapkan')) {
    cetak(st);
    const sukses = await terapkan(st);
    console.log('\n── Status sesudah ──');
    cetak(await statusEnkripsiDb());
    process.exitCode = sukses ? 0 : 1;
  } else {
    cetak(st);
  }
} catch (err) {
  console.error(`✗ ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
