/**
 * KONTEKS ETL — koneksi database, tabel pemetaan, laporan, & batching.
 *
 * Prinsip keamanan data:
 *  - Data v1 hanya DIBACA (tidak pernah diubah).
 *  - Data v2 tidak pernah dihapus. Baris yang sudah dimigrasi dicatat di
 *    `_etl_map` sehingga menjalankan ulang ETL tidak membuat data ganda.
 *  - Setiap baris diproses di dalam SAVEPOINT: jika satu baris rusak, hanya
 *    baris itu yang dibatalkan, sisanya tetap jalan; alasannya masuk laporan.
 *  - Mode real: commit per batch (default 500 baris).
 *    Mode --dry-run: semua dalam SATU transaksi yang di-ROLLBACK di akhir,
 *    sehingga laporan akurat (entitas berikutnya tetap bisa "melihat" hasil
 *    entitas sebelumnya) tetapi tidak ada yang tersimpan.
 */
import mysql from 'mysql2/promise';

export async function createContext({ v1, v2, dryRun, update, batchSize }) {
  const src = await mysql.createConnection({ ...v1, charset: 'utf8mb4', dateStrings: true });
  const dst = await mysql.createConnection({ ...v2, charset: 'utf8mb4', dateStrings: true, decimalNumbers: true });

  // Tabel pemetaan (DDL → dibuat di luar transaksi; aman walau dry-run).
  await dst.query(`CREATE TABLE IF NOT EXISTS _etl_map (
    sumber     VARCHAR(40)  NOT NULL,
    kode_lama  VARCHAR(200) NOT NULL,
    id_baru    VARCHAR(40)  NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (sumber, kode_lama)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  // Versi awal tabel memakai VARCHAR(120) — perlebar bila perlu (kunci gabungan bisa > 120).
  const [[col]] = await dst.query(
    "SELECT CHARACTER_MAXIMUM_LENGTH AS len FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = '_etl_map' AND column_name = 'kode_lama'",
  );
  if (col && col.len < 200) await dst.query('ALTER TABLE _etl_map MODIFY kode_lama VARCHAR(200) NOT NULL');

  await dst.query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'");
  // Zona waktu sesi = zona waktu RS (sama dengan backend, lihat DB_TIMEZONE di .env),
  // agar NOW()/CURRENT_TIMESTAMP yang dipakai ETL tidak bergeser.
  const tz = /^[+-]\d{2}:\d{2}$/.test(process.env.DB_TIMEZONE ?? '') ? process.env.DB_TIMEZONE : '+07:00';
  await dst.query('SET time_zone = ?', [tz]);
  await dst.beginTransaction();

  /** Cache pemetaan per sumber: Map<kode_lama, id_baru> */
  const maps = new Map();
  /** Entri pemetaan yang ditambahkan di baris yang sedang diproses (untuk dibatalkan jika gagal). */
  let pending = [];
  const report = { mulai: new Date().toISOString(), dryRun, update, entitas: {}, peringatan: [] };

  const ctx = {
    src,
    dst,
    dryRun,
    update,
    batchSize,
    report,

    /** Query ke database v1 (sumber). */
    async v1(sql, params = []) {
      const [rows] = await src.query(sql, params);
      return rows;
    },
    /** Query ke database v2 (tujuan) di dalam transaksi berjalan. */
    async q(sql, params = []) {
      const [rows] = await dst.query(sql, params);
      return rows;
    },
    async one(sql, params = []) {
      const [rows] = await dst.query(sql, params);
      return rows[0] ?? null;
    },

    /** Muat seluruh pemetaan sebuah sumber ke memori (cepat untuk lookup). */
    async loadMap(sumber) {
      if (maps.has(sumber)) return maps.get(sumber);
      const rows = await ctx.q('SELECT kode_lama, id_baru FROM _etl_map WHERE sumber = ?', [sumber]);
      const m = new Map(rows.map((r) => [r.kode_lama, r.id_baru]));
      maps.set(sumber, m);
      return m;
    },
    /** Ambil id v2 dari kode v1 (null jika belum dimigrasi). */
    async lookup(sumber, kodeLama) {
      if (kodeLama === undefined || kodeLama === null || kodeLama === '') return null;
      const m = await ctx.loadMap(sumber);
      return m.get(String(kodeLama)) ?? null;
    },
    async setMap(sumber, kodeLama, idBaru) {
      await ctx.q(
        'INSERT INTO _etl_map (sumber, kode_lama, id_baru) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE id_baru = VALUES(id_baru)',
        [sumber, String(kodeLama), String(idBaru)],
      );
      const m = await ctx.loadMap(sumber);
      pending.push([sumber, String(kodeLama), m.get(String(kodeLama))]);
      m.set(String(kodeLama), String(idBaru));
    },

    stat(entitas) {
      report.entitas[entitas] ??= { dibaca: 0, ditambah: 0, diperbarui: 0, dilewati: 0, gagal: 0, galat: [] };
      return report.entitas[entitas];
    },
    warn(entitas, kode, pesan) {
      report.peringatan.push({ entitas, kode: String(kode ?? ''), pesan });
    },

    /** Selesaikan batch: commit di mode real, tidak apa-apa di dry-run. */
    async endBatch() {
      if (dryRun) return;
      await dst.commit();
      await dst.beginTransaction();
    },

    /**
     * Proses daftar baris satu per satu dengan SAVEPOINT.
     * handler(row) → 'insert' | 'update' | 'skip'
     */
    async eachRow(entitas, rows, keyOf, handler) {
      const s = ctx.stat(entitas);
      let n = 0;
      for (const row of rows) {
        s.dibaca++;
        await dst.query('SAVEPOINT etl_row');
        pending = [];
        try {
          const r = await handler(row);
          if (r === 'insert') s.ditambah++;
          else if (r === 'update') s.diperbarui++;
          else s.dilewati++;
          await dst.query('RELEASE SAVEPOINT etl_row');
        } catch (err) {
          await dst.query('ROLLBACK TO SAVEPOINT etl_row');
          // Kembalikan cache pemetaan yang sempat diubah oleh baris yang gagal.
          for (const [sumber, kode, prev] of pending.reverse()) {
            const m = maps.get(sumber);
            if (prev === undefined) m?.delete(kode);
            else m?.set(kode, prev);
          }
          s.gagal++;
          if (s.galat.length < 500) s.galat.push({ kode: String(keyOf(row) ?? ''), alasan: err.sqlMessage ?? err.message });
        }
        if (++n % batchSize === 0) await ctx.endBatch();
      }
      await ctx.endBatch();
    },

    async close() {
      if (dryRun) await dst.rollback();
      else await dst.commit();
      await src.end();
      await dst.end();
    },
  };
  return ctx;
}
