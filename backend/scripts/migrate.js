/**
 * Menjalankan file migrasi SQL di database/migrations secara berurutan.
 *
 *   npm run db:migrate          → jalankan migrasi yang belum pernah dijalankan
 *   npm run db:reset            → HAPUS database lalu buat ulang + seed (khusus development!)
 *
 * Riwayat migrasi dicatat di tabel `_migrasi` sehingga file yang sama tidak
 * dijalankan dua kali. Server juga menjalankan migrasi tertunda otomatis saat
 * start (lihat AUTO_MIGRATE di .env.example).
 */
import '../src/config/load-env.js';
import { jalankanMigrasi, koneksiMigrasi, namaDb } from '../src/db/migrate.js';

const fresh = process.argv.includes('--fresh');

async function main() {
  const db = namaDb();
  const conn = await koneksiMigrasi();
  if (fresh) {
    if (process.env.NODE_ENV === 'production') {
      console.error('❌ --fresh ditolak di production (akan menghapus semua data).');
      process.exit(1);
    }
    console.log(`⚠️  Menghapus database ${db}...`);
    await conn.query(`DROP DATABASE IF EXISTS \`${db}\``);
  }
  const hasil = await jalankanMigrasi({ conn, log: (m) => process.stdout.write(m) });
  console.log(hasil.length ? `✅ ${hasil.length} migrasi dijalankan.` : '✅ Database sudah versi terbaru.');
  await conn.end();
}

main().catch((err) => {
  console.error('\n❌ Migrasi gagal:', err.sqlMessage ?? err.message);
  process.exit(1);
});
