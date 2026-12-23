/**
 * UJI KONKURENSI JALUR TULIS (pendaftaran, antrean, pembayaran, jurnal, resep FEFO) terhadap API berjalan.
 *
 *   DB_PORT=3307 DB_NAME=perf_be node scripts/perf/concurrency.mjs --api=http://localhost:4951 [--c=20] [--n=200] [--only=daftar]
 *
 * Mengukur throughput (req/dtk), p50/p95, galat per kode, lalu memeriksa invarian bisnis langsung di DB:
 * nomor unik, tidak ada pembayaran melebihi tagihan, stok tidak negatif & sesuai kartu stok, jurnal seimbang.
 */
process.env.TZ = 'Asia/Jakarta';
import mysql from 'mysql2/promise';
import crypto from 'node:crypto';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, ...v]) => [k, v.join('=') || true]));
const API = arg.api ?? 'http://localhost:4951';
const C = Number(arg.c ?? 20);
const N = Number(arg.n ?? 200);
const db = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306), user: 'root', database: process.env.DB_NAME, dateStrings: true, decimalNumbers: true });
const q = async (sql, p = []) => (await db.query(sql, p))[0];

let cookie = '';
async function login() {
  const r = await fetch(`${API}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'simrs' }, body: JSON.stringify({ username: 'admin', password: 'Admin12345' }) });
  if (!r.ok) throw new Error(`login ${r.status}`);
  cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
async function call(method, path, body, extra = {}) {
  const t0 = performance.now();
  const r = await fetch(`${API}/api/v1${path}`, { method, headers: { cookie, 'content-type': 'application/json', 'x-requested-with': 'simrs', ...extra }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { ms: performance.now() - t0, status: r.status, body: j };
}
const pct = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : 0;
};

/** Jalankan `jobs` (fungsi async) dengan konkurensi C; kembalikan statistik. */
async function jalankan(label, jobs) {
  const ms = [];
  const kode = {};
  let i = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: Math.min(C, jobs.length) }, async () => {
      while (i < jobs.length) {
        const job = jobs[i++];
        const r = await job();
        ms.push(r.ms);
        const k = r.status >= 400 ? `${r.status} ${r.body?.error?.code ?? ''}`.trim() : String(r.status);
        kode[k] = (kode[k] ?? 0) + 1;
        if (r.status >= 500) console.error(`   ${label} 5xx:`, JSON.stringify(r.body).slice(0, 300));
      }
    }),
  );
  const dt = (performance.now() - t0) / 1000;
  const hasil = { label, n: jobs.length, c: C, rps: +(jobs.length / dt).toFixed(1), p50: +pct(ms, 50).toFixed(1), p95: +pct(ms, 95).toFixed(1), max: +Math.max(...ms).toFixed(1), kode };
  console.log(JSON.stringify(hasil));
  return hasil;
}

const today = (() => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();
const out = [];
const cek = {};
await login();

const only = arg.only ? String(arg.only).split(',') : null;
const ikut = (k) => !only || only.includes(k);

// 1) PENDAFTARAN RJ (nomor registrasi + antrean poli + tagihan admin dalam satu transaksi)
if (ikut('daftar')) {
  const [poli] = await q("SELECT u.id, (SELECT j.nakes_id FROM jadwal_dokter j WHERE j.unit_id = u.id AND j.aktif = 1 LIMIT 1) AS dokter FROM unit u WHERE u.jenis = 'POLI' AND u.aktif = 1 HAVING dokter IS NOT NULL LIMIT 1");
  const umum = (await q("SELECT id FROM penjamin WHERE jenis = 'UMUM' LIMIT 1"))[0].id;
  const pasien = await q(`SELECT p.id FROM pasien p WHERE p.is_meninggal = 0 AND p.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM kunjungan k WHERE k.pasien_id = p.id AND k.waktu_daftar >= ?) ORDER BY p.id DESC LIMIT ?`, [today, N]);
  out.push(await jalankan('daftar RJ', pasien.map((p) => () => call('POST', '/kunjungan', { pasien_id: p.id, jenis: 'RJ', unit_id: poli.id, dokter_id: poli.dokter, penjamin_id: umum, abaikan_kuota: true }))));
  cek.noreg_ganda = (await q('SELECT COUNT(*) n FROM (SELECT no_registrasi FROM kunjungan GROUP BY no_registrasi HAVING COUNT(*) > 1) x'))[0].n;
  cek.antrean_ganda = (await q('SELECT COUNT(*) n FROM (SELECT tanggal, jenis, unit_id, nomor FROM antrean WHERE tanggal = ? GROUP BY tanggal, jenis, unit_id, nomor HAVING COUNT(*) > 1) x', [today]))[0].n;
  cek.tagihan_ganda = (await q('SELECT COUNT(*) n FROM (SELECT no_tagihan FROM tagihan WHERE created_at >= ? GROUP BY no_tagihan HAVING COUNT(*) > 1) x', [today]))[0].n;
}

// 2) AMBIL NOMOR ANTREAN ADMISI (satu baris nomor_urut yang sama → paling "panas")
if (ikut('antrean')) {
  out.push(await jalankan('antrean ADMISI', Array.from({ length: N }, () => () => call('POST', '/antrean', { jenis: 'ADMISI' }))));
  cek.antrean_admisi_ganda = (await q("SELECT COUNT(*) n FROM (SELECT nomor FROM antrean WHERE tanggal = ? AND jenis = 'ADMISI' GROUP BY nomor HAVING COUNT(*) > 1) x", [today]))[0].n;
}

// 3) PEMBAYARAN KASIR — tagihan berbeda (paralel murni) + 10 kasir membayar tagihan yang SAMA (balapan)
if (ikut('bayar')) {
  const tag = await q("SELECT t.id, t.total - t.diskon - t.ditanggung - t.dibayar AS sisa FROM tagihan t JOIN penjamin pj ON pj.id = t.penjamin_id WHERE t.status = 'FINAL' AND pj.jenis = 'UMUM' AND t.total - t.diskon - t.ditanggung - t.dibayar > 0 ORDER BY t.id DESC LIMIT ?", [N + 10]);
  const bayar = (t) => () => call('POST', `/billing/tagihan/${t.id}/bayar`, { metode: 'TUNAI', jumlah: Number(t.sisa), uang_diterima: Number(t.sisa) }, { 'idempotency-key': crypto.randomUUID() });
  out.push(await jalankan('bayar (tagihan berbeda)', tag.slice(10).map(bayar)));
  const sama = tag[0];
  out.push(await jalankan('bayar (10x tagihan sama)', Array.from({ length: 10 }, () => bayar(sama))));
  cek.lebih_bayar = (await q('SELECT COUNT(*) n FROM tagihan WHERE dibayar > total - diskon - ditanggung + 0.01'))[0].n;
  cek.bayar_tagihan_sama = (await q('SELECT COUNT(*) n FROM pembayaran WHERE tagihan_id = ? AND dibatalkan_at IS NULL', [sama.id]))[0].n;
  cek.kwitansi_ganda = (await q('SELECT COUNT(*) n FROM (SELECT no_kwitansi FROM pembayaran GROUP BY no_kwitansi HAVING COUNT(*) > 1) x'))[0].n;
}

// 4) JURNAL MANUAL (nomor JU harian + validasi akun)
if (ikut('jurnal')) {
  const akun = await q("SELECT id FROM akun WHERE is_header = 0 AND aktif = 1 AND kode IN ('1-1101','1-1103') ORDER BY kode");
  out.push(await jalankan('jurnal manual', Array.from({ length: N }, (_, i) => () => call('POST', '/akuntansi/jurnal', { tanggal: today, keterangan: `Uji konkurensi ${i}`, baris: [{ akun_id: akun[0].id, debit: 1000 + i }, { akun_id: akun[1].id, kredit: 1000 + i }] }))));
}

// 5) RESEP: tulis → telaah → siapkan → serahkan (FEFO) — semua resep memakai OBAT YANG SAMA di depo yang sama
if (ikut('resep')) {
  const [obat] = await q("SELECT b.id FROM barang b JOIN stok s ON s.barang_id = b.id JOIN unit u ON u.id = s.unit_id AND u.jenis = 'FARMASI' WHERE b.jenis = 'OBAT' AND b.aktif = 1 GROUP BY b.id ORDER BY SUM(s.qty) DESC LIMIT 1");
  const kunj = await q("SELECT id FROM kunjungan WHERE jenis = 'RJ' AND status IN ('MENUNGGU','DILAYANI') AND waktu_daftar >= ? ORDER BY id DESC LIMIT ?", [today, Math.min(N, 100)]);
  const sebelum = (await q("SELECT COALESCE(SUM(s.qty),0) qty FROM stok s JOIN unit u ON u.id = s.unit_id WHERE s.barang_id = ? AND u.jenis = 'FARMASI'", [obat.id]))[0].qty;
  const ids = [];
  out.push(await jalankan('resep tulis', kunj.map((k) => async () => {
    const r = await call('POST', '/farmasi/resep', { kunjungan_id: k.id, items: [{ barang_id: obat.id, qty: 2, signa: '3x1' }], force: true, cdss_alasan: 'uji performa' });
    if (r.body?.data?.id) ids.push(r.body.data.id);
    return r;
  })));
  const telaah = { telaah: { administratif: { ok: true }, farmasetik: { ok: true }, klinis: { ok: true } } };
  out.push(await jalankan('resep telaah', ids.map((id) => () => call('POST', `/farmasi/resep/${id}/telaah`, telaah))));
  out.push(await jalankan('resep siapkan', ids.map((id) => () => call('POST', `/farmasi/resep/${id}/siapkan`, { items: [] }))));
  out.push(await jalankan('resep serahkan (FEFO, obat sama)', ids.map((id) => () => call('POST', `/farmasi/resep/${id}/serahkan`, { diterima_oleh: 'Pasien', identitas_dicek: true, pio: true }))));
  const sesudah = (await q("SELECT COALESCE(SUM(s.qty),0) qty FROM stok s JOIN unit u ON u.id = s.unit_id WHERE s.barang_id = ? AND u.jenis = 'FARMASI'", [obat.id]))[0].qty;
  const diserahkan = (await q("SELECT COUNT(*) n FROM resep WHERE id IN (?) AND status = 'DISERAHKAN'", [ids.length ? ids : [0]]))[0].n;
  cek.stok_selisih = +(sebelum - sesudah - diserahkan * 2).toFixed(2);
  cek.resep_ganda = (await q('SELECT COUNT(*) n FROM (SELECT no_resep FROM resep GROUP BY no_resep HAVING COUNT(*) > 1) x'))[0].n;
}

// Invarian global
cek.stok_negatif = (await q('SELECT COUNT(*) n FROM stok WHERE qty < 0'))[0].n;
cek.jurnal_tidak_seimbang = (await q("SELECT COUNT(*) n FROM (SELECT d.jurnal_id FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id WHERE j.created_at >= ? GROUP BY d.jurnal_id HAVING SUM(d.debit) <> SUM(d.kredit)) x", [today]))[0].n;
cek.jurnal_no_ganda = (await q('SELECT COUNT(*) n FROM (SELECT no_jurnal FROM jurnal GROUP BY no_jurnal HAVING COUNT(*) > 1) x'))[0].n;
console.log('INVARIAN', JSON.stringify(cek));
if (arg.out) (await import('node:fs')).writeFileSync(arg.out, JSON.stringify({ hasil: out, invarian: cek }, null, 2));
await db.end();
