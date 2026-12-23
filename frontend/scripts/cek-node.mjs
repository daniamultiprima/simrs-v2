/**
 * Cek versi Node sebelum dev/build.
 *
 * Tailwind 4 (plugin Turbopack) memakai require() ke modul ESM, yang baru
 * didukung Node 22.12+. Di Node lebih lama muncul error membingungkan
 * "require() of ES Module ... magic-string ... not supported" saat memuat globals.css.
 * Skrip ini menghentikan proses lebih awal dengan pesan yang jelas.
 */
const [maj, min] = process.versions.node.split('.').map(Number);
const ok = maj > 22 || (maj === 22 && min >= 12);

if (!ok) {
  console.error(`
❌ Node ${process.versions.node} terlalu lama untuk frontend SIMRS v2 (butuh ≥ 22.12, disarankan 24 LTS).

   Pakai nvm-windows:
     nvm install 24
     nvm use 24
   lalu tutup & buka lagi terminal, cek dengan:  node -v
`);
  process.exit(1);
}
