/**
 * PROMOSI REPLIKA → PRIMARY saat failover (N2-32). Prosedur lengkap & syarat: docs/HA-DR.md §5.
 *
 *   node scripts/ha/promosikan-replika.js --konfirmasi=PROMOSIKAN [--tunggu=120] [--paksa]
 *
 * Koneksi ke REPLIKA dari env REPLIKA_HOST/PORT/USER/PASSWORD (user ber-hak SUPER/
 * REPLICATION_SLAVE_ADMIN + SYSTEM_VARIABLES_ADMIN).
 *
 * Langkah:
 *  1. Pastikan server memang replika & thread SQL sehat.
 *  2. Tunggu (≤ --tunggu detik) sampai SEMUA relay log yang sudah diterima diterapkan
 *     (Retrieved = Executed / Read_Source_Log_Pos = Exec_Source_Log_Pos) — mencegah kehilangan
 *     transaksi yang sudah tiba di replika. --paksa melewati tunggu (data yang belum diterapkan
 *     HILANG — hanya bila relay log rusak).
 *  3. STOP REPLICA; RESET REPLICA ALL (lupakan sumber lama — cegah split-brain bila primary lama
 *     hidup kembali); matikan super_read_only & read_only.
 *  4. Cetak koordinat binlog baru (untuk replika lain / primary lama yang dijadikan replika).
 * Setelah itu: arahkan DB_HOST semua instans API ke server ini & mulai ulang (lihat dokumen).
 */
import '../../src/config/load-env.js';
import mysql from 'mysql2/promise';

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=');
const kolom = (r, baru, lama) => r?.[baru] ?? r?.[lama] ?? null;

function gagal(pesan) {
  console.error(`❌ ${pesan}`);
  process.exit(1);
}

async function main() {
  if (arg('konfirmasi') !== 'PROMOSIKAN') gagal('Tindakan berisiko: jalankan dengan --konfirmasi=PROMOSIKAN setelah memastikan primary lama BENAR-BENAR mati / diisolasi (cegah split-brain).');
  const tunggu = Math.max(0, Number(arg('tunggu') ?? 120));
  const paksa = process.argv.includes('--paksa');
  const conn = await mysql.createConnection({
    host: process.env.REPLIKA_HOST || '127.0.0.1',
    port: Number(process.env.REPLIKA_PORT || 3306),
    user: process.env.REPLIKA_USER || 'root',
    password: process.env.REPLIKA_PASSWORD || '',
    connectTimeout: 10_000,
  });
  try {
    const status = async () => (await conn.query('SHOW REPLICA STATUS'))[0][0];
    let r = await status();
    if (!r) gagal('Server ini bukan replika (SHOW REPLICA STATUS kosong) — tidak ada yang dipromosikan.');
    if (kolom(r, 'Replica_SQL_Running', 'Slave_SQL_Running') !== 'Yes' && !paksa) {
      gagal(`Thread SQL replika tidak berjalan: ${kolom(r, 'Last_SQL_Error', 'Last_SQL_Error') || '-'} — perbaiki dulu atau gunakan --paksa (data belum diterapkan bisa hilang).`);
    }
    // Hentikan penerimaan dari primary lama, lalu habiskan relay log yang sudah diterima.
    await conn.query('STOP REPLICA IO_THREAD');
    const batas = Date.now() + tunggu * 1000;
    for (;;) {
      r = await status();
      const dibaca = `${kolom(r, 'Source_Log_File', 'Master_Log_File')}:${kolom(r, 'Read_Source_Log_Pos', 'Read_Master_Log_Pos')}`;
      const diterapkan = `${kolom(r, 'Relay_Source_Log_File', 'Relay_Master_Log_File')}:${kolom(r, 'Exec_Source_Log_Pos', 'Exec_Master_Log_Pos')}`;
      if (dibaca === diterapkan) {
        console.log(`✅ Semua transaksi yang diterima sudah diterapkan (${diterapkan}).`);
        break;
      }
      if (paksa) {
        console.warn(`⚠️  --paksa: relay log belum habis (diterima ${dibaca}, diterapkan ${diterapkan}) — sisa transaksi DIABAIKAN.`);
        break;
      }
      if (Date.now() > batas) gagal(`Relay log belum habis setelah ${tunggu} dtk (diterima ${dibaca}, diterapkan ${diterapkan}). Replika TIDAK diubah (IO thread dihentikan; START REPLICA IO_THREAD untuk membatalkan).`);
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    await conn.query('STOP REPLICA');
    await conn.query('RESET REPLICA ALL');
    await conn.query('SET GLOBAL super_read_only = OFF');
    await conn.query('SET GLOBAL read_only = OFF');
    let posisi = null;
    try {
      [[posisi]] = await conn.query('SHOW BINARY LOG STATUS'); // MySQL ≥ 8.2
    } catch {
      [[posisi]] = await conn.query('SHOW MASTER STATUS'); // MySQL 8.0
    }
    console.log('✅ Replika dipromosikan menjadi PRIMARY (read_only=OFF, konfigurasi replikasi dihapus).');
    if (posisi) console.log(`   Koordinat binlog baru: ${posisi.File}:${posisi.Position}${posisi.Executed_Gtid_Set ? ` · GTID ${posisi.Executed_Gtid_Set}` : ''}`);
    console.log('   Berikutnya: ubah DB_HOST semua instans API ke server ini, mulai ulang API, cek GET /health/ready,');
    console.log('   ubah juga read_only=OFF di my.cnf server ini agar bertahan saat restart (docs/HA-DR.md §5).');
  } finally {
    await conn.end().catch(() => {});
  }
}

main().catch((e) => gagal(e.message));
