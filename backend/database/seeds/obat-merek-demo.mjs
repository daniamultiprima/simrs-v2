// Contoh obat GENERIK BERMEREK & PATEN untuk demo (label kategori + obat pengganti zat aktif sama).
// Lewat API (master barang + penerimaan barang farmasi) → kartu stok & jurnal persediaan tercatat normal.
// Idempoten: obat yang kodenya sudah ada dilewati; penerimaan hanya untuk obat yang baru dibuat.
// Pemakaian (backend harus berjalan, akun admin demo): node database/seeds/obat-merek-demo.mjs [--base http://localhost:4000] [--uji <kunjungan_id>]
// Server demo: /opt/simrs/bin/seed-obat-merek.mjs --base http://127.0.0.1:4210 (sudah termuat di baseline demo).
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('--base', 'http://127.0.0.1:4210');
let cookie = '';
async function api(method, path, body, q) {
  const url = new URL(`${BASE}/api/v1${path}`);
  for (const [k, v] of Object.entries(q ?? {})) url.searchParams.set(k, String(v));
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'simrs', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = [...new Map([...cookie.split('; ').filter(Boolean).map((c) => c.split('=')), ...sc.map((c) => c.split(';')[0].split('='))].map(([k, ...v]) => [k, v.join('=')])).entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  return j.data ?? j;
}

// depo: FRJ = Depo Farmasi Rawat Jalan, FRI = Rawat Inap & IGD, GDF = Gudang Farmasi. qty 0 = tidak diterima di depo itu.
// Norvasc sengaja TIDAK ada di depo RJ (hanya gudang) & Lipitor sedikit → demo peringatan stok + pengganti.
const OBAT = [
  { kode: 'OBM01', nama: 'Norvasc', nama_generik: 'Amlodipine', kekuatan: '5 mg', bentuk: 'Tablet', kategori_generik: 'PATEN', golongan: 'KERAS', harga_beli: 9500, stok: { FRJ: 0, FRI: 60, GDF: 200 } },
  { kode: 'OBM02', nama: 'Tensivask', nama_generik: 'Amlodipine', kekuatan: '5 mg', bentuk: 'Tablet', kategori_generik: 'GENERIK_BERMEREK', golongan: 'KERAS', harga_beli: 3800, stok: { FRJ: 150, FRI: 100, GDF: 300 } },
  { kode: 'OBM03', nama: 'Lipitor', nama_generik: 'Atorvastatin', kekuatan: '20 mg', bentuk: 'Tablet', kategori_generik: 'PATEN', golongan: 'KERAS', harga_beli: 13500, stok: { FRJ: 10, FRI: 30, GDF: 120 } },
  { kode: 'OBM04', nama: 'Glucophage', nama_generik: 'Metformin HCl', kekuatan: '500 mg', bentuk: 'Tablet', kategori_generik: 'PATEN', golongan: 'KERAS', harga_beli: 2600, stok: { FRJ: 120, FRI: 90, GDF: 300 } },
  { kode: 'OBM05', nama: 'Plavix', nama_generik: 'Clopidogrel', kekuatan: '75 mg', bentuk: 'Tablet', kategori_generik: 'PATEN', golongan: 'KERAS', harga_beli: 16500, stok: { FRJ: 60, FRI: 60, GDF: 150 } },
  { kode: 'OBM06', nama: 'Sanmol', nama_generik: 'Paracetamol', kekuatan: '500 mg', bentuk: 'Tablet', kategori_generik: 'GENERIK_BERMEREK', golongan: 'BEBAS', harga_beli: 420, stok: { FRJ: 300, FRI: 300, GDF: 600 } },
  { kode: 'OBM07', nama: 'Amoxsan', nama_generik: 'Amoxicillin', kekuatan: '500 mg', bentuk: 'Kapsul', satuan: 'Kapsul', kategori_generik: 'GENERIK_BERMEREK', golongan: 'KERAS', harga_beli: 1600, stok: { FRJ: 200, FRI: 150, GDF: 400 } },
  { kode: 'OBM08', nama: 'Zithromax', nama_generik: 'Azitromisin', kekuatan: '500 mg', bentuk: 'Tablet', kategori_generik: 'PATEN', golongan: 'KERAS', harga_beli: 48000, stok: { FRJ: 30, FRI: 30, GDF: 90 } },
  { kode: 'OBM09', nama: 'Ponstan', nama_generik: 'Asam mefenamat', kekuatan: '500 mg', bentuk: 'Tablet', kategori_generik: 'PATEN', golongan: 'KERAS', harga_beli: 2700, stok: { FRJ: 100, FRI: 100, GDF: 300 } },
  { kode: 'OBM10', nama: 'Mefinal', nama_generik: 'Asam mefenamat', kekuatan: '500 mg', bentuk: 'Tablet', kategori_generik: 'GENERIK_BERMEREK', golongan: 'KERAS', harga_beli: 950, stok: { FRJ: 200, FRI: 150, GDF: 400 } },
];

await api('POST', '/auth/login', { username: 'admin', password: process.env.PW ?? 'demo12345' });
const depo = Object.fromEntries((await api('GET', '/farmasi/depo-saya')).map((d) => [d.kode ?? d.label, d]));
const unitId = async (kode) => {
  if (depo[kode]?.value ?? depo[kode]?.id) return depo[kode].value ?? depo[kode].id;
  const u = (await api('GET', '/master/unit/options', undefined, { q: kode, all: 'true' })).find((x) => x.kode === kode);
  if (!u) throw new Error(`Unit ${kode} tidak ditemukan`);
  return u.value;
};

const baru = [];
for (const o of OBAT) {
  const ada = (await api('GET', '/master/barang/options', undefined, { q: o.kode, all: 'true' })).find((x) => x.kode === o.kode);
  if (ada) { console.log('lewat (sudah ada)', o.kode, o.nama); continue; }
  const b = await api('POST', '/master/barang', {
    kode: o.kode, nama: o.nama, nama_generik: o.nama_generik, jenis: 'OBAT', bentuk: o.bentuk, kekuatan: o.kekuatan, satuan: o.satuan ?? 'Tablet',
    golongan: o.golongan, is_fornas: false, kategori_generik: o.kategori_generik, harga_beli: o.harga_beli, margin_persen: 25, harga_jual: 0, stok_minimum: 20, aktif: true,
  });
  console.log('dibuat', o.kode, o.nama, o.kategori_generik, 'id', b.id);
  baru.push({ ...o, id: b.id });
}

const hariIni = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
for (const kodeDepo of ['GDF', 'FRJ', 'FRI']) {
  const items = baru.filter((o) => o.stok[kodeDepo] > 0).map((o, i) => ({
    barang_id: o.id, no_batch: `M${o.kode.slice(3)}${kodeDepo[1]}26`, expired_at: `2028-${String((i % 9) + 3).padStart(2, '0')}-28`, qty: o.stok[kodeDepo], harga_beli: o.harga_beli,
  }));
  if (!items.length) continue;
  const r = await api('POST', '/farmasi/stok/penerimaan', { depo_id: await unitId(kodeDepo), tanggal: hariIni, no_faktur: `DEMO-MEREK-${kodeDepo}`, supplier: 'PBF Demo Sejahtera', catatan: 'Contoh obat bermerek/paten (demo)', items });
  console.log('penerimaan', kodeDepo, r.no_penerimaan, items.length, 'item');
}

const kid = arg('--uji');
if (kid) {
  const opsi = await api('GET', '/farmasi/obat-resep', undefined, { kunjungan_id: kid, q: 'amlo' });
  console.log('opsi amlo:', opsi.map((o) => `${o.label} [${o.kategori_generik ?? '-'}] depo=${o.stok_depo} lain=${o.stok_lain} @${o.depo_nama}`));
  const norvasc = opsi.find((o) => o.nama === 'Norvasc');
  if (norvasc) {
    const p = await api('GET', '/farmasi/obat-resep/pengganti', undefined, { kunjungan_id: kid, barang_id: norvasc.value });
    console.log('pengganti Norvasc:', p.items.map((o) => `${o.label} [${o.kategori_generik}] stok=${o.stok_depo} kekuatan_sama=${o.kekuatan_sama}`));
    const st = await api('GET', '/farmasi/obat-resep/stok', undefined, { kunjungan_id: kid, ids: `${norvasc.value},${opsi[0].value}` });
    console.log('stok:', st.depo, st.items);
  }
}
