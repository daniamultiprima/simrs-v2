// Peta menu × peran dari DB panduan (login API satu akun per peran) → panduan/menu.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'panduan');
const API = 'http://localhost:4000/api/v1';
const H = { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' };

async function login(username) {
  const r = await fetch(`${API}/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ username, password: 'demo12345' }) });
  if (!r.ok) throw new Error(`login ${username}: ${r.status}`);
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const me = await (await fetch(`${API}/auth/me`, { headers: { ...H, Cookie: cookie } })).json();
  return me.data;
}

// Satu akun per peran (urut id pengguna terkecil), diambil dari daftar akun (login sebagai Super Admin).
const sa = await fetch(`${API}/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ username: 'admin', password: 'demo12345' }) });
const cookieSa = sa.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const daftar = { data: [] };
for (let hal = 1; hal < 50; hal++) {
  const r = await (await fetch(`${API}/pengguna?per_page=100&page=${hal}`, { headers: { ...H, Cookie: cookieSa } })).json();
  daftar.data.push(...(r.data ?? []));
  if (!r.data?.length || (r.meta && hal >= (r.meta.totalPages ?? r.meta.total_pages ?? r.meta.last_page ?? hal))) break;
}
const daftarPeran = await (await fetch(`${API}/peran?per_page=200`, { headers: { ...H, Cookie: cookieSa } })).json();
const kodePeran = new Map((daftarPeran.data ?? []).map((p) => [p.id, p.kode]));
const akunPerPeran = new Map();
for (const u of (daftar.data ?? []).sort((a, b) => a.id - b.id)) {
  const kode = kodePeran.get(u.peran_id) ?? u.peran_nama;
  if (!kode) continue;
  if (!akunPerPeran.has(kode)) akunPerPeran.set(kode, { username: u.username, nama: u.nama, peran: u.peran_nama ?? u.peran?.nama ?? kode, semua: [] });
  akunPerPeran.get(kode).semua.push(u.username);
}

const grup = new Map(); // kode grup → { label, items: Map(href → item) }
const peran = [];
for (const [kode, a] of akunPerPeran) {
  const me = await login(a.username);
  const hrefs = [];
  const jalan = (n, g) => {
    if (!n) return;
    if (Array.isArray(n)) return n.forEach((x) => jalan(x, g));
    const anak = n.children ?? n.anak ?? n.items;
    if (anak && !n.href) {
      const gk = n.kode ?? n.label;
      if (!grup.has(gk)) grup.set(gk, { kode: gk, label: n.label, items: new Map() });
      return jalan(anak, grup.get(gk));
    }
    if (typeof n.href === 'string' && g) {
      hrefs.push(n.href);
      if (!g.items.has(n.href)) g.items.set(n.href, { href: n.href, label: n.label, kode: n.kode, peran: [] });
      g.items.get(n.href).peran.push(kode);
    }
  };
  jalan(me.menu, null);
  peran.push({ kode, nama: a.peran, akun: a.username, akun_lain: a.semua.filter((x) => x !== a.username), jumlah_menu: hrefs.length, menu: hrefs });
  console.log(`${kode.padEnd(20)} ${a.username.padEnd(16)} ${hrefs.length} menu`);
}
const out = { dibuat: new Date().toISOString(), password: 'demo12345', peran, grup: [...grup.values()].map((g) => ({ kode: g.kode, label: g.label, items: [...g.items.values()] })) };
fs.writeFileSync(path.join(ROOT, 'menu.json'), JSON.stringify(out, null, 1));
console.log(`grup: ${out.grup.length}, menu unik: ${out.grup.reduce((a, g) => a + g.items.length, 0)}`);
