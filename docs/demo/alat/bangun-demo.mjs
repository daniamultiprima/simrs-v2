/**
 * PERAKIT BUKU PANDUAN → PDF (A4, daftar isi yang bisa diklik + nomor halaman, bookmark PDF).
 *
 *   node panduan/bangun.mjs                 → panduan/Sistem-Informasi-Manajemen-Rumah-Sakit.pdf (semua bab)
 *   node panduan/bangun.mjs --bab 03        → panduan/pratinjau/03.pdf (hanya bab berawalan "03", untuk mengecek tata letak)
 *
 * Masukan: panduan/bab/*.html (diurutkan menurut nama berkas), panduan/gaya.css, panduan/img/**.
 * Aturan fragmen bab: lihat BRIEF-PANDUAN.md. Setiap <h1> dan <h2> WAJIB ber-id unik (dipakai daftar isi & tautan).
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve('d:/projects/simrs/v2/docs/demo');
const ROOT_PANDUAN = path.resolve('d:/projects/simrs/v2/docs/panduan');
const DIR_BAB = path.join(ROOT, 'bab');
const arg = process.argv.slice(2);
const filterBab = arg.includes('--bab') ? arg[arg.indexOf('--bab') + 1] : null;
const outPdf = filterBab ? path.join(ROOT, 'pratinjau', `${filterBab}.pdf`) : path.join(ROOT, 'Naskah-Demo-SIMRS-DMP.pdf');
fs.mkdirSync(path.dirname(outPdf), { recursive: true });

const META = JSON.parse(fs.existsSync(path.join(ROOT, 'meta.json')) ? fs.readFileSync(path.join(ROOT, 'meta.json'), 'utf8') : '{}');
const rs = META.rs ?? 'Rumah Sakit';
const versi = META.versi ?? 'Versi 2.0';
const tanggal = META.tanggal ?? new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });

const berkas = fs.readdirSync(DIR_BAB).filter((f) => f.endsWith('.html') && !f.startsWith('_')).sort().filter((f) => !filterBab || f.startsWith(filterBab));
if (!berkas.length) throw new Error(`Tidak ada bab di ${DIR_BAB}${filterBab ? ` untuk --bab ${filterBab}` : ''}`);

// ---- Kumpulkan isi & judul untuk daftar isi -------------------------------------------------
const bab = berkas.map((f) => ({ f, html: fs.readFileSync(path.join(DIR_BAB, f), 'utf8') }));
// Gambar dipinjam dari buku panduan: salin yang dirujuk naskah (bila belum ada) ke demo/img.
for (const b of bab) for (const g of b.html.matchAll(/<img\b[^>]*src="(img\/[^"]+)"/gi)) {
  const tujuan = path.join(ROOT, g[1]);
  const asal = path.join(ROOT_PANDUAN, g[1]);
  if (!fs.existsSync(tujuan) && fs.existsSync(asal)) { fs.mkdirSync(path.dirname(tujuan), { recursive: true }); fs.copyFileSync(asal, tujuan); }
}
const idTerpakai = new Map();
const masalah = [];
const toc = [];
for (const b of bab) {
  const re = /<(h[12])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  let cur = null;
  while ((m = re.exec(b.html))) {
    const id = /\bid\s*=\s*"([^"]+)"/i.exec(m[2])?.[1];
    // Teks judul masih ber-entitas HTML ("&amp;") → dekode dulu; esc() di daftar isi meng-enkode ulang sekali saja.
    const teks = m[3]
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
    if (!id) {
      masalah.push(`${b.f}: <${m[1]}> tanpa id: "${teks}"`);
      continue;
    }
    if (idTerpakai.has(id)) masalah.push(`${b.f}: id ganda "${id}" (juga di ${idTerpakai.get(id)})`);
    idTerpakai.set(id, b.f);
    if (m[1].toLowerCase() === 'h1') toc.push((cur = { id, teks, anak: [] }));
    else if (cur) cur.anak.push({ id, teks });
  }
  // gambar hilang
  for (const g of b.html.matchAll(/<img\b[^>]*src="([^"]+)"/gi)) if (!/^https?:|^data:/.test(g[1]) && !fs.existsSync(path.join(ROOT, g[1]))) masalah.push(`${b.f}: gambar tidak ada ${g[1]}`);
  // tautan internal ke id yang tidak ada (dicek setelah semua id terkumpul)
}
// Tautan internal boleh menuju id elemen APA PUN (kartu peran, tabel, dsb.), bukan hanya judul h1/h2.
const semuaId = new Set(bab.flatMap((b) => [...b.html.matchAll(/\bid\s*=\s*"([^"]+)"/gi)].map((m) => m[1])));
for (const b of bab) for (const a of b.html.matchAll(/href="#([^"]+)"/g)) if (!semuaId.has(a[1]) && !filterBab) masalah.push(`${b.f}: tautan ke #${a[1]} tidak ditemukan`);
if (masalah.length) console.warn(`⚠ ${masalah.length} masalah:\n  ${masalah.slice(0, 60).join('\n  ')}`);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const tocHtml = `<nav class="toc depan"><div class="judul-toc" id="daftar-isi" role="heading" aria-level="1">Daftar Isi</div><ol>${toc
  .map((c) => `<li><a href="#${c.id}"><span class="t">${esc(c.teks)}</span></a>${c.anak.length ? `<ol>${c.anak.map((s) => `<li><a href="#${s.id}"><span class="t">${esc(s.teks)}</span></a></li>`).join('')}</ol>` : ''}</li>`)
  .join('')}</ol></nav>`;

const gambarSampul = fs.existsSync(path.join(ROOT, 'img', 'sampul.jpg')) ? '<div class="gambar"><img src="img/sampul.jpg" alt=""></div>' : '';
const sampul = filterBab
  ? ''
  : `<section class="sampul"><div class="isi"><span class="label">Naskah Demo untuk Klien</span>
      <div class="judul-buku" id="sampul" role="heading" aria-level="1">Demo SIMRS DMP<br>dari Pasien Datang<br>sampai Pulang</div>
      <p class="tagline">Satu cerita pasien: antrean, BPJS, rekam medis, obat, SATUSEHAT, sampai klaim JKN</p>
      <p class="sub">Panduan presenter langkah demi langkah: apa yang diklik, apa yang ditunjukkan, dan kalimat kunci untuk klien</p></div>
      ${gambarSampul}
      <div class="kaki"><span>${esc(versi)}</span><span>${esc(tanggal)}</span></div></section>`;

// Paged.js membaca stylesheet lewat fetch() → tidak jalan di file:// — salin ke ROOT & sajikan lewat HTTP lokal.
if (!fs.existsSync(path.join(ROOT, '_paged.polyfill.js'))) { // pakai salinan yang ada; bila belum ada, ambil dari paket pagedjs
  const sumberPaged = path.join(path.dirname(require.resolve('pagedjs')).replace(/[\\/](src|dist|lib)$/, ''), 'dist', 'paged.polyfill.js');
  fs.copyFileSync(sumberPaged, path.join(ROOT, '_paged.polyfill.js'));
}
const pagedJs = '_paged.polyfill.js';
// ---- Kompres gambar untuk PDF (asli tidak diubah): lebar maks 1200 px (cukup ±170 dpi di A4), JPEG q72 → cache
// _img-pdf/ (dibuat ulang hanya bila sumber lebih baru). Tanpa ini PDF ratusan MB (gambar ±1800 px tertanam apa adanya).
const sharp = (await import('sharp')).default;
const LEBAR_MAKS = 1100;
let isiBab = bab.map((b) => b.html).join('\n');
const srcUnik = [...new Set([...isiBab.matchAll(/<img\b[^>]*src="(img\/[^"]+)"/gi)].map((m) => m[1]))];
if (fs.existsSync(path.join(ROOT, 'img', 'sampul.jpg')) && !filterBab) srcUnik.push('img/sampul.jpg');
let dikompres = 0;
for (const src of srcUnik) {
  const asal = path.join(ROOT, src);
  const tujuan = path.join(ROOT, '_img-pdf', src.replace(/^img\//, '')).replace(/\.(png|jpe?g)$/i, '.jpg');
  if (!fs.existsSync(asal)) continue;
  if (!fs.existsSync(tujuan) || fs.statSync(tujuan).mtimeMs < fs.statSync(asal).mtimeMs) {
    fs.mkdirSync(path.dirname(tujuan), { recursive: true });
    const lebar = src === 'img/sampul.jpg' ? 1600 : LEBAR_MAKS;
    await sharp(asal).resize({ width: lebar, withoutEnlargement: true }).jpeg({ quality: 66, mozjpeg: true, chromaSubsampling: "4:2:0" }).toFile(tujuan);
    dikompres++;
  }
}
const kePdf = (s) => s.replace(/(<img\b[^>]*src=")img\/([^"]+?)\.(png|jpe?g)"/gi, '$1_img-pdf/$2.jpg"');
isiBab = kePdf(isiBab);
if (dikompres) console.log(`🗜  ${dikompres} gambar dikompres untuk PDF (${srcUnik.length} dipakai)`);

const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Naskah Demo SIMRS DMP</title>
<link rel="stylesheet" href="gaya.css">
<script>window.PagedConfig = { auto: true, after: () => { window.__pagedSelesai = true; } };</script>
<script src="${pagedJs}"></script></head><body>
${kePdf(sampul)}${filterBab ? '' : tocHtml}
${isiBab}
</body></html>`;
const fileHtml = path.join(ROOT, filterBab ? `_pratinjau-${filterBab}.html` : '_buku.html');
fs.writeFileSync(fileHtml, html);

// ---- Render ------------------------------------------------------------------------------------
const t0 = Date.now();
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    console.log('404:', rel); res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/${path.basename(fileHtml)}`;
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => console.warn('[pageerror]', String(e).slice(0, 200)));
page.on('console', (m) => m.type() === 'error' && console.warn('[console]', m.text().slice(0, 200)));
await page.goto(url, { waitUntil: 'load', timeout: 300000 });
await page.waitForFunction(() => window.__pagedSelesai === true, null, { timeout: Number(process.env.BATAS_MS || 30 * 60 * 1000), polling: 1000 });
const halaman = await page.evaluate(() => document.querySelectorAll('.pagedjs_page').length);
// --png [N]: simpan N halaman pertama (bawaan 6) sebagai PNG untuk dicek visual (pratinjau/<nama>-hNN.png).
if (arg.includes('--png')) {
  const n = Number(arg[arg.indexOf('--png') + 1]) || 6;
  await page.setViewportSize({ width: 900, height: 1300 });
  const els = await page.$$('.pagedjs_page');
  for (let i = 0; i < Math.min(n, els.length); i++) {
    const f = path.join(path.dirname(outPdf), `${path.basename(outPdf, '.pdf')}-h${String(i + 1).padStart(2, '0')}.png`);
    await els[i].screenshot({ path: f });
  }
  console.log(`🖼  ${Math.min(n, els.length)} halaman PNG di ${path.dirname(outPdf)}`);
}
await page.pdf({ path: outPdf, preferCSSPageSize: true, printBackground: true, outline: true, tagged: true, timeout: 0 });
await browser.close();
server.close();
const mb = (fs.statSync(outPdf).size / 1048576).toFixed(1);
console.log(`✅ ${path.basename(outPdf)} — ${halaman} halaman, ${mb} MB, ${bab.length} bab, ${((Date.now() - t0) / 1000).toFixed(0)} dtk${masalah.length ? ` (⚠ ${masalah.length} masalah, lihat di atas)` : ''}`);
