/**
 * Uji E2E modul Kontrak Penjamin, Harga per Penjamin, Obat Kronis, Monitoring JKN,
 * Invoice kolektif, Notifikasi (persetujuan), dan Portal Pasien — terhadap server berjalan.
 *
 *   PORT=4303 PORTAL_OTP_DEBUG=1 node src/server.js      (terminal lain, DB uji)
 *   P3_BASE=http://localhost:4303 [P3_ADMIN_PASSWORD=...] node --test tests/p3-e2e.test.js
 *
 * Dilewati otomatis bila P3_BASE tidak diisi.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const BASE = process.env.P3_BASE;
const skip = !BASE;

class Client {
  constructor() {
    this.jar = new Map();
  }
  async call(method, path, body, { raw = false } = {}) {
    const res = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'simrs', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i).trim();
      const v = kv.slice(i + 1);
      if (v === '' || /Expires=Thu, 01 Jan 1970/i.test(c)) this.jar.delete(k);
      else this.jar.set(k, v);
    }
    const json = await res.json().catch(() => null);
    if (raw) return { status: res.status, json };
    if (!res.ok || !json?.success) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json?.error ?? json).slice(0, 300)}`);
    return json.data;
  }
}

const staff = new Client();
let db;
const uniq = Date.now().toString().slice(-7);
// NIK sah (lolos core/standar cekNik) & konsisten dengan pasien uji: perempuan (tgl + 40), lahir 15-01-1990.
const nik = () => `3271${String(crypto.randomInt(1, 100)).padStart(2, '0')}550190${String(crypto.randomInt(1, 10_000)).padStart(4, '0')}`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ctx = {};

// Catatan: hook before() tingkat atas tidak andal di Node 22.0 → setup lazy sekali.
let setupPromise = null;
const ready = () => (setupPromise ??= setup());
async function setup() {
  ({ pool: db } = await import('../src/db/pool.js'));
  await staff.call('POST', '/auth/login', { username: 'admin', password: process.env.P3_ADMIN_PASSWORD ?? 'Admin12345' });
  const units = await staff.call('GET', '/master/unit/options?jenis=POLI');
  ctx.poli = units.find((u) => u.kode === 'PUMUM') ?? units[0];
  const dokter = await staff.call('GET', '/master/nakes/options?q=Andi');
  ctx.dokter = dokter.find((n) => n.kode === 'D001') ?? dokter[0];
  // Endpoint options dibatasi 50 baris (urut nama) — di DB uji yang berisi banyak penjamin buatan tes lain, BPJS/UMUM
  // bisa berada di luar 50 teratas. Cari per kode lewat parameter pencarian agar tidak bergantung urutan.
  const cariPenjamin = async (kode) => (await staff.call('GET', `/master/penjamin/options?all=true&q=${encodeURIComponent(kode)}`)).find((p) => p.kode === kode);
  ctx.bpjs = await cariPenjamin('BPJS');
  ctx.umum = await cariPenjamin('UMUM');
  assert.ok(ctx.bpjs && ctx.umum, 'penjamin BPJS & UMUM ada');
  ctx.asuransi = await staff.call('POST', '/master/penjamin', { kode: `ASR${uniq}`, nama: `Asuransi Uji ${uniq}`, jenis: 'ASURANSI' });
  ctx.kons = (await staff.call('GET', '/master/layanan/options?q=KONS-UM'))[0] ?? (await staff.call('GET', '/master/layanan/options?q=Konsultasi Dokter Umum'))[0];
  const obat = await staff.call('GET', '/master/barang/options?q=Paracetamol');
  ctx.pct = obat[0];
}

after(async () => {
  if (db) await db.end();
});

async function pasienBaru(extra = {}) {
  return staff.call('POST', '/pasien', { nik: nik(), nama: `Uji P3 ${uniq} ${crypto.randomInt(0, 1e6)}`, jenis_kelamin: 'P', tanggal_lahir: '1990-01-15', ...extra });
}
async function kunjunganRj(pasienId, penjaminId) {
  return staff.call('POST', '/kunjungan', { pasien_id: pasienId, jenis: 'RJ', unit_id: ctx.poli.id, dokter_id: ctx.dokter.id, penjamin_id: penjaminId, abaikan_kuota: true });
}
async function serahkanResep(kunjunganId, items) {
  const r = await staff.call('POST', '/farmasi/resep', { kunjungan_id: kunjunganId, items, force: true });
  const d = await staff.call('GET', `/farmasi/resep/${r.id}`);
  await staff.call('POST', `/farmasi/resep/${r.id}/telaah`, { telaah: { administratif: { ok: true }, farmasetik: { ok: true }, klinis: { ok: true } } });
  await staff.call('POST', `/farmasi/resep/${r.id}/siapkan`, { items: d.items.map((i) => ({ id: i.id, qty_diberikan: i.qty })) });
  await staff.call('POST', `/farmasi/resep/${r.id}/serahkan`, { diterima_oleh: 'Pasien', identitas_dicek: true, pio: true });
  return staff.call('GET', `/farmasi/resep/${r.id}`);
}

test('kontrak: diskon kategori + eksklusi obat + plafon diterapkan otomatis saat finalisasi', { skip }, async () => {
  await ready();
  const k = await staff.call('POST', '/kontrak', {
    penjamin_id: ctx.asuransi.id, no_kontrak: `K-${uniq}`, nama: 'Kontrak Uji', berlaku_mulai: '2026-01-01', berlaku_sampai: '2027-12-31',
    plafon_kunjungan: 1000000, termin_hari: 14,
  });
  await staff.call('PUT', `/kontrak/${k.id}/aturan`, {
    diskon: [{ sumber: 'TINDAKAN', tipe: 'PERSEN', nilai: 10 }],
    eksklusi: [{ jenis: 'BARANG', barang_id: ctx.pct.id, keterangan: 'Obat bebas tidak dijamin' }],
    tingkat: [],
  });
  ctx.kontrak = k;
  const p = await pasienBaru();
  const kj = await kunjunganRj(p.id, ctx.asuransi.id);
  await staff.call('POST', `/kunjungan/${kj.id}/mulai`);
  await staff.call('POST', `/rme/kunjungan/${kj.id}/tindakan`, { layanan_id: ctx.kons.id, qty: 1, pelaksana_id: ctx.dokter.id });
  await serahkanResep(kj.id, [{ barang_id: ctx.pct.id, qty: 10, signa: '3x1' }]);
  const t = await staff.call('GET', `/billing/kunjungan/${kj.id}`);
  const tagihanId = t.id ?? t.tagihan?.id;
  const sim = await staff.call('GET', `/kontrak/hitung/${tagihanId}`);
  assert.ok(sim, 'kontrak terdeteksi');
  await staff.call('POST', `/billing/tagihan/${tagihanId}/final`);
  const after = await staff.call('GET', `/billing/tagihan/${tagihanId}`);
  const tg = after.tagihan ?? after;
  assert.equal(Math.round(tg.diskon), sim.hasil.diskon);
  assert.equal(Math.round(tg.ditanggung), sim.hasil.ditanggung);
  assert.equal(sim.hasil.diskon + sim.hasil.ditanggung + sim.hasil.bagian_pasien, sim.hasil.total);
  assert.ok(sim.hasil.rincian.pasien_eksklusi > 0, 'paracetamol dikecualikan');
  const tindakanGroup = sim.hasil.rincian.per_sumber.find((g) => g.sumber === 'TINDAKAN');
  assert.equal(tindakanGroup.diskon, Math.round(tindakanGroup.dijamin * 0.1));
  ctx.tagihanKontrak = { id: tagihanId, ditanggung: sim.hasil.ditanggung };
});

test('cek jaminan: tanpa peserta (hanya_peserta=0) dijamin; hanya_peserta=1 → tidak dijamin', { skip }, async () => {
  await ready();
  const p = await pasienBaru();
  const c1 = await staff.call('GET', `/kontrak/cek-jaminan?pasien_id=${p.id}&penjamin_id=${ctx.asuransi.id}`);
  assert.equal(c1.dijamin, true);
  await staff.call('PATCH', `/kontrak/${ctx.kontrak.id}`, { hanya_peserta: true });
  const c2 = await staff.call('GET', `/kontrak/cek-jaminan?pasien_id=${p.id}&penjamin_id=${ctx.asuransi.id}`);
  assert.equal(c2.dijamin, false);
  await staff.call('POST', `/kontrak/${ctx.kontrak.id}/peserta`, { pasien_id: p.id, no_peserta: 'PST-1' });
  const c3 = await staff.call('GET', `/kontrak/cek-jaminan?pasien_id=${p.id}&penjamin_id=${ctx.asuransi.id}`);
  assert.equal(c3.dijamin, true);
  await staff.call('PATCH', `/kontrak/${ctx.kontrak.id}`, { hanya_peserta: false });
});

test('invoice kolektif: generate → kirim → bayar sebagian → lunas; batal ditolak setelah dibayar', { skip }, async () => {
  await ready();
  const inv = await staff.call('POST', '/kontrak/invoice', { penjamin_id: ctx.asuransi.id, dari: today(), sampai: today(), kontrak_id: ctx.kontrak.id });
  assert.equal(inv.total, ctx.tagihanKontrak.ditanggung);
  assert.equal(inv.status, 'DRAFT');
  // Tagihan yang sama tidak boleh masuk invoice kedua.
  const dup = await staff.call('POST', '/kontrak/invoice', { penjamin_id: ctx.asuransi.id, dari: today(), sampai: today() }, { raw: true });
  assert.equal(dup.status, 409);
  const kirim = await staff.call('POST', `/kontrak/invoice/${inv.id}/kirim`);
  assert.equal(kirim.status, 'DIKIRIM');
  assert.ok(kirim.jatuh_tempo);
  // Rekening penerima wajib (jurnal otomatis Dr Kas/Bank).
  const [rek] = await staff.call('GET', '/kontrak/invoice/rekening');
  assert.ok(rek, 'ada rekening kas/bank aktif');
  const lebih = await staff.call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: inv.total + 1, rekening_id: rek.id }, { raw: true });
  assert.equal(lebih.status, 400);
  const half = Math.floor(inv.total / 2);
  const b1 = await staff.call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: half, referensi: 'TRF-1', rekening_id: rek.id });
  assert.equal(b1.status, 'SEBAGIAN');
  const b2 = await staff.call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: inv.total - half, referensi: 'TRF-2', rekening_id: rek.id });
  assert.equal(b2.status, 'DIBAYAR');
  const bt = await staff.call('POST', `/kontrak/invoice/${inv.id}/batal`, undefined, { raw: true });
  assert.equal(bt.status, 409);
});

test('harga obat per jenis penjamin: snapshot resep memakai aturan margin ASURANSI', { skip }, async () => {
  await ready();
  await staff.call('PUT', '/kontrak/harga-obat', { penjamin_jenis: 'ASURANSI', barang_id: ctx.pct.id, margin_persen: 50 });
  const sim = await staff.call('GET', `/kontrak/harga-obat/simulasi?barang_id=${ctx.pct.id}`);
  const [b] = await db.query('SELECT harga_beli, harga_jual FROM barang WHERE id = ?', [ctx.pct.id]).then(([r]) => r);
  assert.equal(sim.ASURANSI, Math.round(Number(b.harga_beli) * 1.5));
  assert.equal(sim.UMUM, Math.round(Number(b.harga_jual)));
  const p = await pasienBaru();
  const kj = await kunjunganRj(p.id, ctx.asuransi.id);
  const r = await staff.call('POST', '/farmasi/resep', { kunjungan_id: kj.id, items: [{ barang_id: ctx.pct.id, qty: 5, signa: '1x1' }], force: true });
  const d = await staff.call('GET', `/farmasi/resep/${r.id}`);
  assert.equal(Math.round(d.items[0].harga), sim.ASURANSI);
});

test('obat kronis JKN: 30 tablet → 7 ditagih ke kunjungan, 23 masuk daftar klaim kronis', { skip }, async () => {
  await ready();
  const p = await pasienBaru({ no_hp: '081299990007', no_bpjs: String(crypto.randomInt(1e12, 9e12)).slice(0, 13).padStart(13, '0') });
  const kj = await kunjunganRj(p.id, ctx.bpjs.id);
  await staff.call('POST', `/kunjungan/${kj.id}/mulai`);
  const resep = await serahkanResep(kj.id, [{ barang_id: ctx.pct.id, qty: 30, signa: '1x1', kronis: true }]);
  assert.equal(Number(resep.items[0].qty_kronis), 23);
  const t = await staff.call('GET', `/billing/kunjungan/${kj.id}`);
  const obat = (t.groups ?? t.grup ?? []).find((g) => g.sumber === 'OBAT');
  assert.equal(Number(obat.items[0].qty), 7);
  const list = await staff.call('GET', `/kontrak/obat-kronis?dari=${today()}&sampai=${today()}`);
  assert.ok(list.some((x) => x.no_registrasi === kj.no_registrasi && Number(x.qty_kronis) === 23));
  // Monitoring biaya JKN untuk kunjungan ini.
  const m = await staff.call('GET', `/kontrak/monitoring-jkn/${kj.id}`);
  assert.equal(m.sumber_estimasi, 'PLAFON');
  assert.ok(['AMAN', 'WASPADA', 'MELEWATI'].includes(m.level));
  ctx.jknPasien = p;
});

test('laporan tambahan: rekap dokter & penunjang memuat data periode', { skip }, async () => {
  await ready();
  const rd = await staff.call('GET', `/laporan/rekap-dokter?dari=${today()}&sampai=${today()}`);
  const row = rd.rows.find((r) => r.dokter.includes(ctx.dokter.nama ?? 'Andi'));
  assert.ok(row && row.tindakan >= 1 && row.kunjungan >= 1);
  const nr = await staff.call('GET', '/laporan/no-rm');
  assert.ok(nr.summary.total_pasien >= 1);
});

// -----------------------------------------------------------------------------
// NOTIFIKASI — persetujuan pasien
// -----------------------------------------------------------------------------
test('notifikasi: tanpa persetujuan tidak diantrikan; dengan persetujuan diantrikan sekali', { skip }, async () => {
  await ready();
  const { antrikan } = await import('../src/modules/notifikasi/notifikasi.service.js');
  const p = await pasienBaru({ no_hp: '081299990001' });
  const m = { templateKode: 'HASIL_SIAP_WA', kanal: 'WA', tujuan: '081299990001', pasienId: p.id, isi: 'uji', refTipe: 'uji', refId: p.id };
  const r1 = await antrikan(m);
  assert.equal(r1.id, null);
  await staff.call('PUT', `/notifikasi/preferensi/${p.id}`, { izin_wa: true, izin_email: false });
  const r2 = await antrikan(m);
  assert.ok(r2.id > 0);
  const r3 = await antrikan(m);
  assert.equal(r3.id, null, 'peristiwa sama tidak diantrikan dua kali');
});

// -----------------------------------------------------------------------------
// PORTAL PASIEN
// -----------------------------------------------------------------------------
async function portalLogin(pasien) {
  const c = new Client();
  const r = await c.call('POST', '/portal/otp/minta', { identitas: pasien.no_rm, tanggal_lahir: pasien.tanggal_lahir });
  assert.ok(r.kode_debug, 'mode uji mengembalikan kode');
  await c.call('POST', '/portal/otp/verifikasi', { request_id: r.request_id, kode: r.kode_debug });
  return c;
}

test('portal OTP: identitas tak dikenal mendapat respons berbentuk sama (tanpa enumerasi)', { skip }, async () => {
  await ready();
  const c = new Client();
  const unknown = await c.call('POST', '/portal/otp/minta', { identitas: '99999999', tanggal_lahir: '1901-01-01' });
  const p = await pasienBaru({ no_hp: '081299990002' });
  const known = await c.call('POST', '/portal/otp/minta', { identitas: p.no_rm, tanggal_lahir: p.tanggal_lahir });
  const keys = (o) => Object.keys(o).filter((k) => k !== 'kode_debug').sort();
  assert.deepEqual(keys(unknown), keys(known));
  assert.equal(unknown.pesan, known.pesan);
  assert.equal(unknown.kode_debug, undefined);
  const bad = await c.call('POST', '/portal/otp/verifikasi', { request_id: unknown.request_id, kode: '123456' }, { raw: true });
  assert.equal(bad.status, 401);
});

test('portal OTP: 5 kali salah → kode dimatikan; kode kedaluwarsa ditolak; sukses → sesi', { skip }, async () => {
  await ready();
  const p = await pasienBaru({ no_hp: '081299990003' });
  const c = new Client();
  const r = await c.call('POST', '/portal/otp/minta', { identitas: p.no_rm, tanggal_lahir: p.tanggal_lahir });
  const wrong = r.kode_debug === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await c.call('POST', '/portal/otp/verifikasi', { request_id: r.request_id, kode: wrong }, { raw: true })).status, 401);
  assert.equal((await c.call('POST', '/portal/otp/verifikasi', { request_id: r.request_id, kode: r.kode_debug }, { raw: true })).status, 401, 'kode benar ditolak setelah 5x salah');
  // Kedaluwarsa (pasien lain agar tidak terkena jeda kirim ulang).
  const p2 = await pasienBaru({ email: `uji${uniq}@contoh.id` });
  const r2 = await c.call('POST', '/portal/otp/minta', { identitas: p2.nik, tanggal_lahir: p2.tanggal_lahir });
  await db.query('UPDATE portal_otp SET expired_at = NOW() - INTERVAL 1 MINUTE WHERE pasien_id = ?', [p2.id]);
  assert.equal((await c.call('POST', '/portal/otp/verifikasi', { request_id: r2.request_id, kode: r2.kode_debug }, { raw: true })).status, 401);
  // Jeda kirim ulang.
  const again = await c.call('POST', '/portal/otp/minta', { identitas: p2.nik, tanggal_lahir: p2.tanggal_lahir }, { raw: true });
  assert.equal(again.status, 429);
});

test('portal: isolasi data — pasien A tidak bisa membaca hasil/tagihan pasien B', { skip }, async () => {
  await ready();
  const pa = await pasienBaru({ no_hp: '081299990004' });
  const pb = ctx.jknPasien;
  // Tagihan B ada; A mencoba membacanya.
  const kjB = await db.query('SELECT t.id FROM tagihan t JOIN kunjungan k ON k.id = t.kunjungan_id WHERE k.pasien_id = ? LIMIT 1', [pb.id]).then(([r]) => r[0]);
  await db.query("UPDATE tagihan SET status = 'FINAL' WHERE id = ? AND status = 'TERBUKA'", [kjB.id]);
  const a = await portalLogin(pa);
  assert.equal((await a.call('GET', `/portal/tagihan/${kjB.id}`, undefined, { raw: true })).status, 404);
  const [[o]] = await db.query("SELECT o.id FROM order_penunjang o WHERE o.status = 'SELESAI' LIMIT 1");
  if (o) {
    await db.query('UPDATE order_penunjang SET rilis_portal = 1 WHERE id = ?', [o.id]);
    assert.equal((await a.call('GET', `/portal/hasil/${o.id}`, undefined, { raw: true })).status, 404);
  }
  const b = await portalLogin(pb);
  const own = await b.call('GET', `/portal/tagihan/${kjB.id}`);
  assert.equal(own.id, kjB.id);
  const me = await a.call('GET', '/portal/me');
  assert.ok(!/\d{16}/.test(JSON.stringify(me)), 'NIK disamarkan');
  // Logout mematikan sesi.
  await a.call('POST', '/portal/logout');
  assert.equal((await a.call('GET', '/portal/me', undefined, { raw: true })).status, 401);
});

test('portal booking: kuota non-JKN ditegakkan, JKN ditolak, check-in hari-H membentuk kunjungan', { skip }, async () => {
  await ready();
  const d = new Date();
  const hari = d.getDay() === 0 ? 7 : d.getDay();
  // Jadwal uji khusus: kuota 3 dengan 2 kuota JKN → hanya 1 slot booking online.
  // Jadwal sepanjang hari bentrok dengan jadwal dokter yang sudah ada (data demo) → pakai dokter tanpa jadwal hari ini.
  let j = null;
  for (const n of [ctx.dokter, ...(await staff.call('GET', '/master/nakes/options?all=true'))]) {
    const r = await staff.call('POST', '/master/jadwal-dokter', { nakes_id: n.id ?? n.value, unit_id: ctx.poli.id, hari, jam_mulai: '00:00', jam_selesai: '23:59', kuota: 3, kuota_jkn: 2 }, { raw: true });
    if (r.status === 201 || r.status === 200) { j = r.json.data; break; }
    assert.equal(r.status, 422, JSON.stringify(r.json));
  }
  assert.ok(j, 'ada dokter tanpa jadwal hari ini untuk jadwal uji');
  const pa = await pasienBaru({ no_hp: '081299990005' });
  const pb = await pasienBaru({ no_hp: '081299990006' });
  const a = await portalLogin(pa);
  const b = await portalLogin(pb);
  const bpjsTry = await a.call('POST', '/portal/booking', { jadwal_id: j.id, tanggal: today(), penjamin_id: ctx.bpjs.id }, { raw: true });
  assert.equal(bpjsTry.status, 400);
  const bk = await a.call('POST', '/portal/booking', { jadwal_id: j.id, tanggal: today(), penjamin_id: ctx.umum.id, keluhan: 'batuk' });
  assert.match(bk.kode_booking, /^WB\d{6}[A-Z0-9]{5}$/);
  const dup = await a.call('POST', '/portal/booking', { jadwal_id: j.id, tanggal: today(), penjamin_id: ctx.umum.id }, { raw: true });
  assert.equal(dup.status, 409);
  const full = await b.call('POST', '/portal/booking', { jadwal_id: j.id, tanggal: today(), penjamin_id: ctx.umum.id }, { raw: true });
  assert.equal(full.status, 409, 'kuota penuh');
  // Check-in anjungan (tanpa login) → kunjungan RJ.
  const anon = new Client();
  const ci = await anon.call('POST', '/portal/checkin', { kode_booking: bk.kode_booking });
  assert.match(ci.no_registrasi, /^RJ-/);
  assert.equal((await anon.call('POST', '/portal/checkin', { kode_booking: bk.kode_booking }, { raw: true })).status, 409);
  const list = await a.call('GET', '/portal/booking');
  assert.equal(list.find((x) => x.kode_booking === bk.kode_booking).status, 'CHECKIN');
  const antre = await a.call('GET', '/portal/antrean');
  assert.ok(antre.length >= 1 && antre[0].kode);
  await staff.call('PATCH', `/master/jadwal-dokter/${j.id}`, { aktif: false });
});
