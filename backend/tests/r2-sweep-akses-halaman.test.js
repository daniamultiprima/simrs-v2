/**
 * Sinkron izin halaman frontend (frontend/src/config/akses-halaman.json, dipakai <PenjagaHalaman>)
 * dengan registri menu backend (src/config/menus/*.js). Tanpa DB.
 *  - Setiap href menu internal punya entri dengan izin IDENTIK (kecuali pengecualian beralasan).
 *  - Setiap entri merujuk halaman yang benar-benar ada di src/app/(app).
 *  - Setiap kode izin di peta dikenal katalog izin backend.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const feRoot = path.resolve(root, '../frontend');
const petaFile = path.join(feRoot, 'src/config/akses-halaman.json');
const adaFrontend = fs.existsSync(petaFile);

/** Rute menu yang izin halamannya sengaja berbeda dari izin menu. */
const PENGECUALIAN = {
  '/dashboard': 'dashboard-page punya tampilan pintasan sendiri untuk peran tanpa dashboard.lihat (halaman awal setelah login)',
};

async function semuaMenu() {
  const dir = path.join(root, 'src/config/menus');
  const out = [];
  for (const f of fs.readdirSync(dir).sort()) {
    const m = await import(pathToFileURL(path.join(dir, f)).href);
    out.push(...m.default);
  }
  return out;
}

function halamanApp() {
  const base = path.join(feRoot, 'src/app/(app)');
  const hasil = new Set();
  const jalan = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) jalan(path.join(d, e.name), e.name.startsWith('(') ? rel : `${rel}/${e.name}`);
      else if (e.name === 'page.tsx') hasil.add(rel || '/');
    }
  };
  jalan(base, '');
  return hasil;
}

test('izin halaman frontend sama dengan izin menu backend', { skip: !adaFrontend && 'frontend tidak ada' }, async () => {
  const peta = JSON.parse(fs.readFileSync(petaFile, 'utf8')).halaman;
  // Menu eksternal (layar publik tanpa login, mis. /kiosk, dibuka di tab baru) berada di luar app shell → tanpa entri izin halaman.
  const menu = (await semuaMenu()).filter((m) => m.href?.startsWith('/') && !m.eksternal);
  assert.ok(menu.length > 50);
  for (const m of menu) {
    assert.ok(m.href in peta, `menu ${m.kode} (${m.href}) belum ada di akses-halaman.json`);
    if (PENGECUALIAN[m.href]) continue;
    assert.deepEqual([...peta[m.href]].sort(), [...(m.izin ?? [])].sort(), `izin ${m.href} beda dengan menu ${m.kode}`);
  }
});

test('setiap entri akses-halaman.json merujuk halaman yang ada', { skip: !adaFrontend && 'frontend tidak ada' }, () => {
  const peta = JSON.parse(fs.readFileSync(petaFile, 'utf8')).halaman;
  const ada = halamanApp();
  for (const rute of Object.keys(peta)) assert.ok(ada.has(rute), `${rute} tidak punya page.tsx di src/app/(app)`);
});

test('kode izin di akses-halaman.json dikenal katalog izin', { skip: !adaFrontend && 'frontend tidak ada' }, async () => {
  const peta = JSON.parse(fs.readFileSync(petaFile, 'utf8')).halaman;
  const izinMod = await import(pathToFileURL(path.join(root, 'src/config/permissions.js')).href);
  const katalog = new Set(izinMod.ALL_PERMISSION_CODES);
  for (const [rute, izin] of Object.entries(peta)) for (const k of izin) assert.ok(katalog.has(k), `${rute}: izin ${k} tidak dikenal`);
});
