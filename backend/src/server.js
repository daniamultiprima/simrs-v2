/**
 * Titik masuk aplikasi: start HTTP server + Socket.IO.
 *   npm run dev   → mode pengembangan (auto-restart saat file berubah)
 *   npm start     → mode produksi
 */
import http from 'node:http';
import { env } from './config/env.js';
import { pingDatabase, pool } from './db/pool.js';
import { bendera } from './db/opsi-koneksi.js';
import { aturKeepAlive } from './utils/keep-alive.js';

async function main() {
  // Migrasi tertunda dijalankan otomatis SEBELUM modul dimuat (modul bisa butuh
  // tabel/kolom baru) — juga membuat database bila belum ada. Bawaan: aktif di
  // development, nonaktif di production (di production jalankan
  // `npm run db:migrate` secara sadar setelah backup).
  const autoMigrate = (process.env.AUTO_MIGRATE ?? (env.NODE_ENV === 'production' ? 'false' : 'true')) === 'true';
  const { jalankanMigrasi, MIGRATIONS_DIR } = await import('./db/migrate.js');
  if (autoMigrate) {
    try {
      const hasil = await jalankanMigrasi();
      if (hasil.length) console.log(`✅ ${hasil.length} migrasi baru dijalankan otomatis: ${hasil.join(', ')}`);
    } catch (err) {
      console.error('❌ Migrasi otomatis gagal:', err.sqlMessage ?? err.message);
      console.error('   Pastikan MySQL berjalan & DB_* di .env benar, lalu jalankan: npm run db:migrate');
      process.exit(1);
    }
  }

  try {
    await pingDatabase();
    console.log(`✅ Database terhubung: ${env.DB_NAME} via ${env.DB_SOCKET ? `socket ${env.DB_SOCKET}` : `${env.DB_HOST}:${env.DB_PORT}${bendera(env.DB_SSL) ? ' (TLS)' : ''}`}`);
  } catch (err) {
    console.error('❌ Tidak bisa terhubung ke database:', err.message);
    process.exit(1);
  }

  try {
    if (!autoMigrate) {
      const fs = await import('node:fs/promises');
      const [rows] = await pool.query('SELECT nama FROM _migrasi');
      const sudah = new Set(rows.map((r) => r.nama));
      const tertunda = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql') && !sudah.has(f));
      if (tertunda.length) console.warn(`⚠️  ${tertunda.length} migrasi BELUM dijalankan (${tertunda.join(', ')}) — jalankan: npm run db:migrate`);
    }
  } catch (err) {
    console.warn('⚠️  Tidak dapat memeriksa status migrasi:', err.sqlMessage ?? err.message, '— jalankan: npm run db:migrate');
  }

  // Modul (beserta efek sampingnya: COA bawaan, pekerja latar) baru dimuat SETELAH migrasi.
  const { createApp } = await import('./app.js');
  const { initSocket } = await import('./realtime/socket.js');
  const { syncMenus } = await import('./modules/sistem/menu.service.js');

  // Sinkronkan registri menu (src/config/menus/*.js) ke database.
  try {
    console.log(`✅ ${await syncMenus()} menu tersinkron`);
  } catch (err) {
    console.error('⚠️  Sinkronisasi menu gagal (jalankan npm run db:migrate?):', err.message);
  }

  const app = createApp();
  const server = http.createServer(app);
  aturKeepAlive(server); // cegah ECONNRESET acak di balik proxy Next.js (lihat utils/keep-alive.js)
  const io = initSocket(server);

  // Adapter realtime multi-instans (opsional, SOCKET_ADAPTER=redis — realtime/adapter.js). Tanpa
  // konfigurasi = adapter memori (perilaku satu instans seperti sebelumnya). Salah konfigurasi →
  // tolak start, agar realtime tidak diam-diam terbelah antar instans.
  const { pasangAdapter, tutupAdapter } = await import('./realtime/adapter.js');
  const { tutupPekerja } = await import('./core/pekerja.js');
  try {
    await pasangAdapter(io);
  } catch (err) {
    console.error('❌ Adapter realtime gagal dipasang:', err.message);
    process.exit(1);
  }

  server.listen(env.PORT, env.HOST, () => {
    console.log(`🚀 SIMRS v2 API berjalan di http://${env.HOST ?? 'localhost'}:${env.PORT} (${env.NODE_ENV})`);
  });

  // Matikan dengan rapi (selesaikan request berjalan, tutup koneksi DB).
  const shutdown = (signal) => {
    console.log(`\n${signal} diterima, mematikan server...`);
    server.close(async () => {
      await tutupAdapter().catch(() => {});
      await tutupPekerja().catch(() => {});
      await pool.end();
      process.exit(0);
    });
    // server.close() menunggu SEMUA koneksi tertutup: koneksi keep-alive (proxy Next.js) & WebSocket Socket.IO
    // membuatnya tak pernah selesai → dulu selalu dipaksa keluar kode 1 setelah 10 detik. Koneksi idle
    // ditutup sekarang, WebSocket diputus; request yang sedang berjalan tetap diselesaikan.
    io.disconnectSockets(true);
    server.closeIdleConnections?.();
    setTimeout(() => server.closeAllConnections?.(), 8_000).unref();
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
