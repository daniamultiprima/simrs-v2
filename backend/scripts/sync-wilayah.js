/**
 * Data wilayah Kemendagri (provinsi → kelurahan/desa).
 *
 *   npm run wilayah                    cek & perbarui dari sumber online (bila ada versi baru)
 *   npm run wilayah -- --paksa         unduh ulang walau versi sama
 *   npm run wilayah -- --snapshot      muat dari snapshot bawaan (tanpa internet)
 *   npm run wilayah -- --file=x.sql    impor file wilayah.sql yang diunduh manual
 *   npm run wilayah -- --buat-snapshot perbarui snapshot bawaan di repo (untuk developer; tanpa DB)
 *
 * Server juga melakukan ini otomatis: tabel kosong → snapshot; mingguan → cek versi baru.
 */
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import '../src/config/load-env.js';

const args = process.argv.slice(2);
const opt = (k) => args.find((a) => a === `--${k}` || a.startsWith(`--${k}=`));
const nilai = (k) => opt(k)?.split('=').slice(1).join('=');

const svc = await import('../src/modules/wilayah/wilayah.service.js');

try {
  if (opt('buat-snapshot')) {
    const versi = await svc.cekVersiTerbaru();
    const teks = await svc.unduhSumber(versi.sha);
    const { jumlah } = svc.parseWilayahSql(teks);
    svc.validasiJumlah(jumlah);
    await fs.writeFile(svc.SNAPSHOT_FILE, zlib.gzipSync(teks, { level: 9 }));
    await fs.writeFile(svc.SNAPSHOT_META, `${JSON.stringify({ ...versi, sumber: svc.SUMBER.url, jumlah }, null, 2)}\n`);
    console.log(`✅ Snapshot diperbarui ke ${versi.sha.slice(0, 7)} (${versi.tanggal}) —`, jumlah);
    process.exit(0);
  }
  const hasil = opt('snapshot')
    ? await svc.imporSnapshot()
    : opt('file')
      ? await svc.imporFile(nilai('file'))
      : await svc.sinkronOnline({ paksa: Boolean(opt('paksa')) });
  console.log(hasil.pesan ?? '✅ Selesai', hasil.diproses ? `— ${hasil.diproses} baris, ${hasil.dinonaktifkan} dinonaktifkan` : '');
  console.log((await svc.getStatus()).jumlah);
  process.exit(0);
} catch (err) {
  console.error('❌', err.message);
  process.exit(1);
}
