/**
 * Memuat file .env ke process.env (fitur bawaan Node.js ≥ 21.7, tanpa library).
 * Jika file .env tidak ada (mis. di server yang memakai environment variable
 * sistem / Docker), diabaikan saja.
 *
 * Catatan: Notepad Windows sering menyimpan .env dengan BOM UTF-8. process.loadEnvFile()
 * tidak membuang BOM sehingga kunci pertama terbaca "﻿NODE_ENV" (NODE_ENV=production
 * diam-diam diabaikan). Karena itu file dibaca sendiri, BOM dibuang, lalu di-parse dengan
 * util.parseEnv. Variabel yang sudah ada di environment sistem TIDAK ditimpa.
 */
import fs from 'node:fs';
import { parseEnv } from 'node:util';

try {
  const isi = fs.readFileSync('.env', 'utf8').replace(/^﻿/, '');
  for (const [k, v] of Object.entries(parseEnv(isi))) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
} catch {
  /* .env tidak ada — pakai environment variable sistem */
}

/**
 * RAHASIA DARI BERKAS (SATUSEHAT Security Assessment — penyimpanan secret): setiap rahasia di bawah
 * dapat diberikan sebagai path berkas lewat `<NAMA>_FILE`, mis. Docker/Kubernetes secrets
 * (`APP_KEY_FILE=/run/secrets/app_key`) atau systemd `LoadCredential=` (`APP_KEY_FILE=%d/app_key`).
 * Nilai rahasia tidak perlu ditulis di .env / unit file / `docker inspect`.
 * Satu baris baru di akhir berkas dibuang. Bila `<NAMA>` dan `<NAMA>_FILE` sama-sama diisi dengan
 * nilai berbeda, atau berkas tidak dapat dibaca → aplikasi berhenti (gagal di awal, bukan diam-diam).
 * Daftar sengaja eksplisit: variabel *_FILE lain (mis. SIEM_CA_FILE) memang berisi path, bukan rahasia.
 */
export const RAHASIA_BERKAS = [
  'APP_KEY', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'BACKUP_KEY', 'DB_PASSWORD', 'REDIS_URL', 'METRICS_TOKEN',
  'REPLIKA_PASSWORD', 'ENKRIPSI_DB_PASSWORD',
];
for (const nama of RAHASIA_BERKAS) {
  const berkas = process.env[`${nama}_FILE`];
  if (!berkas) continue;
  let nilai;
  try {
    nilai = fs.readFileSync(berkas, 'utf8').replace(/\r?\n$/, '');
  } catch (err) {
    console.error(`\n❌ ${nama}_FILE tidak dapat dibaca (${err.code ?? err.message}): ${berkas}\n`);
    process.exit(1);
  }
  const ada = process.env[nama];
  if (ada !== undefined && ada !== '' && ada !== nilai) {
    console.error(`\n❌ ${nama} dan ${nama}_FILE sama-sama diisi dengan nilai berbeda — pakai salah satu saja.\n`);
    process.exit(1);
  }
  process.env[nama] = nilai;
}
