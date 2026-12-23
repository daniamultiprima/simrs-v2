/**
 * IMPOR MASTER ICD dari baris perintah (untuk berkas besar / pemasangan awal).
 * Logika sama persis dengan POST /api/v1/master/icd/import (icd.import.js).
 *
 *   node scripts/import-icd.js --bawaan                       ICD-9-CM CMS v32 bawaan (domain publik)
 *   node scripts/import-icd.js --jenis icd10 --file icd10.csv [--format auto|csv|eklaim|cms]
 *        [--sistem ICD_10_2010_IM] [--bahasa id|en] [--timpa-nama] [--sumber KEMENKES] [--versi 2010] [--preview]
 *
 * Tanpa --preview data langsung disimpan (commit). Nama yang pernah diubah RS tidak pernah ditimpa.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import '../src/config/load-env.js';

const args = process.argv.slice(2);
const opt = (n) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (n) => args.includes(`--${n}`);

const { imporIcd } = await import('../src/modules/master/icd.import.js');
const { pool } = await import('../src/db/pool.js');

try {
  const bawaan = flag('bawaan');
  const file = opt('file');
  if (!bawaan && !file) throw new Error('Pakai --bawaan atau --file <path> --jenis icd10|icd9cm');
  const jenis = bawaan ? 'icd9cm' : opt('jenis');
  if (!['icd10', 'icd9cm'].includes(jenis)) throw new Error('--jenis harus icd10 atau icd9cm');
  const hasil = await imporIcd({
    jenis,
    mode: flag('preview') ? 'preview' : 'commit',
    format: bawaan ? 'bawaan' : opt('format') ?? 'auto',
    buffer: file ? await fs.readFile(file) : undefined,
    sistem: opt('sistem'),
    bahasa: opt('bahasa'),
    timpa_nama: flag('timpa-nama'),
    sumber: opt('sumber'),
    versi: opt('versi'),
    nama_file: file ? path.basename(file) : 'bawaan',
  });
  const { contoh, daftar_galat: galat, ...ringkas } = hasil;
  console.log(JSON.stringify(ringkas, null, 2));
  if (galat.length) console.log('Contoh galat:', galat.slice(0, 10));
  if (hasil.mode === 'preview') console.log('Contoh baris:', contoh.slice(0, 5));
  await pool.end();
  process.exit(0);
} catch (err) {
  console.error('❌', err.message);
  await pool.end().catch(() => {});
  process.exit(1);
}
