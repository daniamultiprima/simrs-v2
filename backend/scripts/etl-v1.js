/**
 * =============================================================================
 *  ETL MIGRASI DATA SIMRS v1 → v2
 * =============================================================================
 *  Memindahkan data dari database SIMRS lama (v1, PHP/Express, semua kolom TEXT)
 *  ke struktur database v2 yang sudah dinormalisasi — tanpa kehilangan data.
 *
 *  CARA PAKAI (dari folder v2/backend):
 *
 *    1. Pastikan database v2 sudah dibuat:   npm run db:migrate && npm run db:seed
 *    2. Uji coba dulu (tidak ada yang disimpan, hanya laporan):
 *         npm run etl:v1 -- --dry-run
 *    3. Jalankan sungguhan:
 *         npm run etl:v1
 *    4. Baca laporan:  scripts/etl-report-<waktu>.json  (baris gagal + alasannya)
 *
 *  OPSI:
 *    --dry-run              Simulasi penuh lalu ROLLBACK (tidak menyimpan apa pun)
 *    --update               Perbarui baris yang sudah pernah dimigrasi (default: dilewati)
 *    --only=pasien,unit     Hanya entitas tertentu (lihat daftar di bawah)
 *    --batch=500            Jumlah baris per commit (default 500)
 *    --v1-frontend=<dir>    Folder src frontend v1 yang berisi Provinsi.json & Region.json
 *                           (default: ../../v1/frontend/src relatif terhadap v2/backend)
 *    --wilayah-dir=<dir>    Folder CSV wilayah lengkap s/d kelurahan (format emsifa:
 *                           provinces.csv, regencies.csv, districts.csv, villages.csv)
 *    --depo-rjri=KODE       Kode unit depo tujuan stok_ri_rj  (default: pengaturan sistem.depo_rj_id)
 *    --depo-igd=KODE        Kode unit depo tujuan stok_igd    (default: pengaturan sistem.depo_igd_id)
 *    --gudang=KODE          Kode unit gudang tujuan stok_gudang (default: GDF)
 *
 *  KONEKSI (environment / .env):
 *    v2 : DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 *    v1 : V1_DB_NAME (default "simrs"); V1_DB_HOST/PORT/USER/PASSWORD (default sama dengan v2)
 *
 *  ENTITAS (urutan eksekusi):
 *    wilayah, referensi, kelas, unit, nakes, kamar, icd10, layanan, barang,
 *    pasien, pengguna, kunjungan, diagnosa
 *
 *  JAMINAN KEAMANAN DATA:
 *    - Database v1 hanya dibaca.
 *    - Tidak ada data v2 yang dihapus (kecuali kontak keluarga pasien yang sedang
 *      dimigrasi ulang, agar tidak dobel).
 *    - Pemetaan kode lama → id baru disimpan di tabel `_etl_map`; menjalankan
 *      ulang tidak menimbulkan data ganda.
 *    - Baris bermasalah dibatalkan sendiri-sendiri (SAVEPOINT) dan dicatat.
 *    - Password lama (MD5) disimpan DIBUNGKUS bcrypt ("bmd5:<bcrypt(md5)>") → tidak ada MD5
 *      polos di database; pengguna tetap login dengan password lama lalu otomatis di-upgrade
 *      ke bcrypt murni.
 * =============================================================================
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../src/config/load-env.js';
import { createContext } from './etl/context.js';
import { ENTITIES } from './etl/entities.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    const m = a.match(/^--([a-z0-9-]+)(?:=(.*))?$/);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = process.env;
  const known = ENTITIES.map(([n]) => n);
  const only = typeof args.only === 'string' ? args.only.split(',').map((s) => s.trim()).filter(Boolean) : null;
  const unknown = only?.filter((o) => !known.includes(o)) ?? [];
  if (unknown.length) {
    console.error(`Entitas tidak dikenal: ${unknown.join(', ')}\nPilihan: ${known.join(', ')}`);
    process.exit(1);
  }

  const v2 = { host: env.DB_HOST ?? '127.0.0.1', port: Number(env.DB_PORT ?? 3306), user: env.DB_USER ?? 'root', password: env.DB_PASSWORD ?? '', database: env.DB_NAME ?? 'simrs_v2' };
  const v1 = {
    host: env.V1_DB_HOST ?? v2.host,
    port: Number(env.V1_DB_PORT ?? v2.port),
    user: env.V1_DB_USER ?? v2.user,
    password: env.V1_DB_PASSWORD ?? v2.password,
    database: env.V1_DB_NAME ?? 'simrs',
  };
  if (v1.host === v2.host && v1.port === v2.port && v1.database === v2.database) {
    console.error('❌ Database v1 dan v2 sama. Atur V1_DB_NAME ke database SIMRS lama.');
    process.exit(1);
  }

  const opts = {
    v1FrontendDir: typeof args['v1-frontend'] === 'string' ? args['v1-frontend'] : path.resolve(__dirname, '../../../v1/frontend/src'),
    wilayahDir: typeof args['wilayah-dir'] === 'string' ? args['wilayah-dir'] : null,
    depoRjri: typeof args['depo-rjri'] === 'string' ? args['depo-rjri'] : null,
    depoIgd: typeof args['depo-igd'] === 'string' ? args['depo-igd'] : null,
    gudang: typeof args.gudang === 'string' ? args.gudang : 'GDF',
  };
  const batchSize = Math.max(50, Math.min(5000, Number(args.batch) || 500));

  console.log(`\n🚚 ETL SIMRS v1 (${v1.database}) → v2 (${v2.database})${args['dry-run'] ? '   [DRY-RUN: tidak ada yang disimpan]' : ''}${args.update ? '   [UPDATE]' : ''}\n`);

  const ctx = await createContext({ v1, v2, dryRun: Boolean(args['dry-run']), update: Boolean(args.update), batchSize });
  const started = Date.now();
  let fatal = null;
  try {
    for (const [name, fn] of ENTITIES) {
      if (only && !only.includes(name)) continue;
      const t = Date.now();
      process.stdout.write(`▶ ${name.padEnd(10)} ... `);
      await fn(ctx, opts);
      console.log(`selesai (${((Date.now() - t) / 1000).toFixed(1)} dtk)`);
    }
  } catch (err) {
    fatal = err;
    console.error(`\n❌ Berhenti karena galat fatal: ${err.sqlMessage ?? err.message}`);
  } finally {
    if (fatal && !ctx.dryRun) {
      // Batch yang belum di-commit dibatalkan; batch sebelumnya sudah aman tersimpan.
      await ctx.dst.rollback().catch(() => {});
    }
    await ctx.close().catch(() => {});
  }

  // ---- Ringkasan ----
  const rep = ctx.report;
  rep.selesai = new Date().toISOString();
  rep.durasi_detik = Math.round((Date.now() - started) / 1000);
  rep.fatal = fatal ? String(fatal.sqlMessage ?? fatal.message) : null;

  const rows = Object.entries(rep.entitas).map(([k, s]) => ({ entitas: k, dibaca: s.dibaca, ditambah: s.ditambah, diperbarui: s.diperbarui, dilewati: s.dilewati, gagal: s.gagal }));
  console.log('\nRINGKASAN');
  console.table(rows);
  console.log(`Peringatan: ${rep.peringatan.length}`);

  const file = path.join(__dirname, `etl-report-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await fs.writeFile(file, JSON.stringify(rep, null, 2), 'utf8');
  console.log(`📄 Laporan lengkap: ${file}`);
  if (ctx.dryRun) console.log('ℹ️  DRY-RUN: semua perubahan sudah di-rollback.');
  process.exit(fatal ? 1 : 0);
}

main().catch((err) => {
  console.error('❌ ETL gagal:', err);
  process.exit(1);
});
