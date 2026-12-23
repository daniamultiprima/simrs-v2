/**
 * PUSTAKA TANGKAPAN LAYAR BUKU PANDUAN SIMRS — gaya seragam untuk semua bab.
 *
 *   import { mulai, masuk, buka, siap, foto, sorotMenu, selesai } from './lib.mjs';
 *   const b = await mulai();                       // satu browser per skrip
 *   const p = await masuk(b, 'daftar.yusuf');      // halaman sudah login (sesi di-cache)
 *   await buka(p, '/pasien');                      // goto + tunggu data siap
 *   await foto(p, 'pendaftaran/pasien-01-menu', {   // → panduan/img/pendaftaran/pasien-01-menu.jpg
 *     sorot: [
 *       { el: sorotMenu(p, '/pasien'), no: 1, redup: true },            // menu sidebar
 *       { el: p.getByRole('button', { name: 'Pasien baru' }), no: 2, bentuk: 'lingkaran' },
 *     ],
 *   });
 *   await foto(p, 'pendaftaran/pasien-03-form', { area: p.getByRole('dialog'), sorot: [...] });  // dipotong ke dialog
 *   await selesai(b);
 *
 * Sorotan: kotak merah (bawaan) / 'lingkaran' (elips) + lencana bernomor merah. `redup: true` = efek fokus
 * (layar lain digelapkan) — pakai pada SATU target utama per gambar. `teks` = label kecil di samping lencana.
 * Server: frontend http://localhost:3100 (produksi), backend DB simrs_panduan. Password semua akun: demo12345.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE = process.env.PANDUAN_BASE || 'http://localhost:3100';
export const PASSWORD = 'demo12345';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'panduan');
export const DIR_IMG = path.join(ROOT, 'img');
const DIR_SESI = path.join(ROOT, 'sesi');
fs.mkdirSync(DIR_IMG, { recursive: true });
fs.mkdirSync(DIR_SESI, { recursive: true });

export const VIEWPORT = { width: 1440, height: 900 };

export async function mulai({ headless = true } = {}) {
  return chromium.launch({ headless });
}
export async function selesai(browser) {
  await browser.close();
}

/** Konteks + halaman yang sudah login sebagai `username` (sesi disimpan per akun; login ulang bila kedaluwarsa). */
export async function masuk(browser, username, { viewport = VIEWPORT } = {}) {
  const fileSesi = path.join(DIR_SESI, `${username}.json`);
  const opsi = { viewport, deviceScaleFactor: 1.25, locale: 'id-ID', timezoneId: 'Asia/Jakarta', colorScheme: 'light' };
  if (fs.existsSync(fileSesi)) {
    const ctx = await browser.newContext({ ...opsi, storageState: fileSesi });
    const p = await ctx.newPage();
    const ok = await p
      .goto(`${BASE}/api/v1/auth/me`)
      .then(() => p.evaluate(() => fetch('/api/v1/auth/me', { headers: { 'X-Requested-With': 'simrs' } }).then((r) => r.ok)))
      .catch(() => false);
    if (ok) return p;
    await ctx.close();
  }
  const ctx = await browser.newContext(opsi);
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await p.getByPlaceholder('mis. budi.santoso').fill(username);
  await p.getByPlaceholder('Masukkan password').fill(PASSWORD);
  await p.getByRole('button', { name: /^Masuk/ }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 60000 });
  await ctx.storageState({ path: fileSesi });
  return p;
}

/** Tunggu jaringan tenang & spinner hilang (data sudah tampil). */
export async function siap(p, { ms = 300 } = {}) {
  await p.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
  await p.locator('.animate-spin').first().waitFor({ state: 'hidden', timeout: 12000 }).catch(() => {});
  await p.waitForTimeout(ms);
}
export async function buka(p, href) {
  await p.goto(`${BASE}${href}`, { waitUntil: 'domcontentloaded' });
  await siap(p);
}

/** Locator tautan menu di sidebar untuk href tertentu (grup induk dibuka bila tertutup). */
export function sorotMenu(p, href) {
  return p.locator(`aside a[href="${href}"], nav a[href="${href}"]`).first();
}

const ID_LAPIS = '__panduan_sorot__';

async function pasangSorot(p, daftar) {
  const kotak = [];
  for (const s of daftar) {
    const el = typeof s.el === 'string' ? p.locator(s.el).first() : s.el;
    await el.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    const bb = await el.boundingBox().catch(() => null);
    if (!bb) {
      console.warn(`[panduan] sorotan tidak ditemukan / tidak terlihat: no ${s.no ?? '-'}`);
      continue;
    }
    kotak.push({ ...bb, no: s.no ?? null, bentuk: s.bentuk ?? 'kotak', redup: !!s.redup, teks: s.teks ?? null, pad: s.pad ?? 6 });
  }
  await p.evaluate(
    ({ id, kotak }) => {
      document.getElementById(id)?.remove();
      const lapis = document.createElement('div');
      lapis.id = id;
      lapis.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
      for (const k of kotak) {
        const d = document.createElement('div');
        const x = k.x - k.pad, y = k.y - k.pad, w = k.width + k.pad * 2, h = k.height + k.pad * 2;
        d.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${w}px;height:${h}px;border:4px solid #E11D48;` +
          `border-radius:${k.bentuk === 'lingkaran' ? '50%' : '10px'};box-sizing:border-box;` +
          (k.redup ? 'box-shadow:0 0 0 4px rgba(225,29,72,.25),0 0 0 9999px rgba(15,23,42,.38);' : 'box-shadow:0 0 0 4px rgba(225,29,72,.22);');
        lapis.appendChild(d);
        if (k.no != null) {
          const b = document.createElement('div');
          const bx = Math.max(2, x - 17), by = Math.max(2, y - 17);
          b.textContent = String(k.no);
          b.style.cssText = `position:fixed;left:${bx}px;top:${by}px;min-width:34px;height:34px;padding:0 8px;border-radius:17px;` +
            'background:#E11D48;color:#fff;font:800 18px/30px system-ui,sans-serif;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.35);border:2px solid #fff;box-sizing:border-box;';
          lapis.appendChild(b);
          if (k.teks) {
            const t = document.createElement('div');
            t.textContent = k.teks;
            t.style.cssText = `position:fixed;left:${bx + 40}px;top:${by + 2}px;height:30px;padding:0 12px;border-radius:7px;background:#111827;color:#fff;` +
              'font:700 15px/30px system-ui,sans-serif;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.35);';
            lapis.appendChild(t);
          }
        }
      }
      document.body.appendChild(lapis);
    },
    { id: ID_LAPIS, kotak },
  );
}
async function lepasSorot(p) {
  await p.evaluate((id) => document.getElementById(id)?.remove(), ID_LAPIS).catch(() => {});
}

/**
 * Simpan tangkapan layar (JPEG) dengan sorotan. `nama` = path relatif tanpa ekstensi, mis. 'pendaftaran/pasien-01'.
 * opsi: sorot = [{ el, no, bentuk:'kotak'|'lingkaran', redup, teks, pad }], area = Locator untuk dipotong (mis. dialog)
 * dengan margin `margin` px, atau tidak diisi = satu layar penuh (viewport).
 * Mengembalikan path relatif 'img/<nama>.jpg' untuk dipakai di HTML bab.
 */
export async function foto(p, nama, { sorot = [], area = null, margin = 16 } = {}) {
  const file = path.join(DIR_IMG, `${nama}.jpg`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Kursor/hover & fokus tidak ikut menimbulkan tooltip acak.
  await p.mouse.move(VIEWPORT.width - 2, VIEWPORT.height - 2).catch(() => {});
  if (sorot.length) await pasangSorot(p, sorot);
  let clip;
  if (area) {
    const bb = await area.boundingBox();
    if (bb) {
      const vp = p.viewportSize();
      const x = Math.max(0, bb.x - margin), y = Math.max(0, bb.y - margin);
      clip = { x, y, width: Math.min(vp.width - x, bb.width + margin * 2), height: Math.min(vp.height - y, bb.height + margin * 2) };
    }
  }
  await p.screenshot({ path: file, type: 'jpeg', quality: 76, clip, animations: 'disabled' });
  await lepasSorot(p);
  return `img/${nama}.jpg`.replaceAll('\\', '/');
}
