/**
 * Uji PAKET D1 (migrasi 710–714):
 *  N2-25 penanda racikan per resep & capaian waktu tunggu obat (racikan ≤ 60', non-racikan ≤ 30')
 *  N2-26 kekosongan obat wajib dicatat saat penyiapan + hak penggantian pasien JKN (bukti → verifikasi
 *        empat mata → pembayaran kasir), stok kritis FORNAS
 *  N2-24 ETA antrean, "giliran ±N lagi" (dedup, opt-out), survei otomatis bertautan sekali pakai
 *  N2-31 WhatsApp Cloud API: verifikasi webhook, tanda tangan X-Hub-Signature-256, status kirim/baca, STOP
 *  N3-06 chatbot: identifikasi No. HP + tanggal lahir, cek antrean, komplain → tiket, alih ke petugas (inbox)
 *  N3-07 portal: resep ulang kronis (validasi dokter), pengingat obat, edukasi, akses keluarga beraudit,
 *        komplain online bertiket
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/notifikasi-portal-d1.test.js
 * Dilewati bila DB tidak terjangkau / DB_PORT=3306. Data uji berawalan unik & dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM resep_kekosongan LIMIT 1');
    await queryOne('SELECT 1 FROM portal_akses_keluarga LIMIT 1');
    await queryOne('SELECT 1 FROM wa_percakapan LIMIT 1');
    if (!(await queryOne("SELECT id FROM survei_template WHERE aktif = 1 LIMIT 1"))) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 710–714 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const NUM = String(Date.now()).slice(-7);
const HP_A = `+62899${NUM}1`;
const WA_A = HP_A.slice(1);
const ids = { peran: [], pengguna: [], unit: [], pasien: [], kunjungan: [], barang: [], resep: [], antrean: [], komplain: [], edukasi: [] };
const cookies = {};
const integrasiLama = {};
let server;
let base;
let mock;
let mockBase;
const terkirim = []; // body yang diterima server tiruan Cloud API
let siap = null;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

async function buatPengguna(nama, izin, extra = {}) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJD1_${nama}_${T}`.toUpperCase().slice(0, 40), `Uji D1 ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, ?, ?, ?)', [`ujd1.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, 'x', p.insertId, extra.nakesId ?? null]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return r.insertId;
}
async function call(siapa, method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', ...(cookies[siapa] ? { Cookie: cookies[siapa] } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}
async function sesiPortal(nama, pasienId) {
  const token = crypto.randomBytes(24).toString('base64url');
  await query('INSERT INTO portal_sesi (pasien_id, token_hash, idle_sampai, maks_sampai) VALUES (?, ?, NOW() + INTERVAL 30 MINUTE, NOW() + INTERVAL 1 DAY)', [pasienId, sha256(token)]);
  cookies[nama] = `portal_session=${token}`;
}
async function simpanIntegrasi(kode, { aktif, konfigurasi, rahasia }) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  if (!(kode in integrasiLama)) integrasiLama[kode] = await queryOne('SELECT * FROM integrasi WHERE kode = ?', [kode]);
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [kode, aktif ? 1 : 0, JSON.stringify(konfigurasi), encryptSecret(rahasia)],
  );
  invalidateIntegrasi(kode);
}

function persiapan() {
  siap ??= (async () => {
    // Server tiruan WhatsApp Cloud API (Graph): POST /v21.0/<phone>/messages.
    let n = 0;
    mock = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        if (req.method === 'POST' && /\/v21\.0\/\d+\/messages$/.test(req.url) && req.headers.authorization === 'Bearer tok-uji') {
          terkirim.push(JSON.parse(data));
          n += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.UJI${T}${n}` }] }));
        }
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 100, message: 'tidak dikenal' } }));
      });
    });
    mock.listen(0);
    await new Promise((r) => mock.once('listening', r));
    mockBase = `http://127.0.0.1:${mock.address().port}`;

    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.admin = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    const dokter = await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND deleted_at IS NULL ORDER BY id LIMIT 1");
    ids.nakes = dokter.id;
    await buatPengguna('verif', ['obat_kosong.verifikasi', 'obat_kosong.lihat']);
    await buatPengguna('kasir', ['obat_kosong.bayar']);
    await buatPengguna('dokter', ['resep_ulang.lihat', 'resep_ulang.validasi'], { nakesId: dokter.id });
    await buatPengguna('tanpa', ['dashboard.lihat']);
    await buatPengguna('cs', ['wa_inbox.lihat', 'wa_inbox.balas']);

    const u1 = await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, ?, 'FARMASI', 'Q')", [`UJD1F${T}`, `Depo Uji D1 ${T}`]);
    const u2 = await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, ?, 'POLI', 'U')", [`UJD1P${T}`, `Poli Uji D1 ${T}`]);
    ids.depo = u1.insertId;
    ids.poli = u2.insertId;
    ids.unit.push(ids.depo, ids.poli);
    const b = await query(
      "INSERT INTO barang (kode, nama, jenis, satuan, golongan, is_fornas, is_kronis, harga_jual, stok_minimum) VALUES (?, ?, 'OBAT', 'Tablet', 'KERAS', 1, 1, 1000, 10)",
      [`UJD1B${T}`, `Obat Uji D1 ${T}`],
    );
    const b2 = await query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, is_fornas, harga_jual) VALUES (?, ?, 'OBAT', 'Tablet', 'BEBAS', 0, 500)", [`UJD1C${T}`, `Obat Uji Dua ${T}`]);
    ids.barang.push(b.insertId, b2.insertId);
    ids.obat = b.insertId;
    ids.obat2 = b2.insertId;
    await query("INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty) VALUES (?, ?, 'UJI', '2031-01-01', 5), (?, ?, 'UJI', '2031-01-01', 100)", [ids.obat, ids.depo, ids.obat2, ids.depo]);

    const pA = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_hp) VALUES (?, ?, 'P', '1980-05-17', ?)", [`9${NUM}1`, `Pasien Uji D1 ${T}`, HP_A]);
    const pB = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_hp) VALUES (?, ?, 'L', '1975-02-03', ?)", [`9${NUM}2`, `Keluarga Uji D1 ${T}`, `+62899${NUM}2`]);
    ids.pasienA = pA.insertId;
    ids.pasienB = pB.insertId;
    ids.pasien.push(pA.insertId, pB.insertId);
    await query('INSERT INTO pasien_notifikasi (pasien_id, izin_wa, izin_email) VALUES (?, 1, 0), (?, 1, 0)', [ids.pasienA, ids.pasienB]);
    const k = await query("INSERT INTO kunjungan (no_registrasi, jenis, pasien_id, penjamin_id, unit_id, dokter_id, status) VALUES (?, 'RJ', ?, 2, ?, ?, 'DILAYANI')", [`UJD1-${T}`, ids.pasienA, ids.poli, dokter.id]);
    ids.kunjungan.push(k.insertId);
    ids.kunj = k.insertId;

    await simpanIntegrasi('WHATSAPP_CLOUD', {
      aktif: true,
      konfigurasi: { phone_number_id: '1234567890', versi_api: 'v21.0', api_url: mockBase, bahasa_template: 'id', chatbot_aktif: true },
      rahasia: { access_token: 'tok-uji', app_secret: 'rahasia-app', verify_token: 'verif-uji' },
    });

    const { createApp } = await import('../src/app.js');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

const itemTelaah = { telaah: { administratif: { a: true }, farmasetik: { a: true }, klinis: { a: true } } };

// ============================================================================ N2-25 / N2-26
test('Racikan per resep: otomatis dari item, koreksi apoteker wajib beralasan', opts, async () => {
  await persiapan();
  const r1 = await call('admin', 'POST', '/farmasi/resep', {
    kunjungan_id: ids.kunj, depo_id: ids.depo,
    items: [{ barang_id: ids.obat2, qty: 10, signa: '3x1 bks', racikan_grup: 'R1', racikan_nama: 'Puyer', racikan_jumlah: 10 }],
  });
  assert.equal(r1.status, 201, JSON.stringify(r1.json));
  ids.resep.push(r1.json.data.id);
  assert.equal(Number(r1.json.data.racikan), 1);
  const r2 = await call('admin', 'POST', '/farmasi/resep', { kunjungan_id: ids.kunj, depo_id: ids.depo, items: [{ barang_id: ids.obat2, qty: 4, signa: '2x1' }] });
  assert.equal(r2.status, 201, JSON.stringify(r2.json));
  ids.resep.push(r2.json.data.id);
  assert.equal(Number(r2.json.data.racikan), 0);
  const tanpaAlasan = await call('admin', 'POST', `/farmasi/resep/${r2.json.data.id}/telaah`, { ...itemTelaah, racikan: true });
  assert.equal(tanpaAlasan.status, 400);
  const ok = await call('admin', 'POST', `/farmasi/resep/${r2.json.data.id}/telaah`, { ...itemTelaah, racikan: true, racikan_alasan: 'Tablet digerus untuk anak' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(Number(ok.json.data.racikan), 1);
  assert.equal(ok.json.data.racikan_sumber, 'APOTEKER');
});

test('Kekosongan wajib dicatat saat penyiapan; pasien JKN + FORNAS + beli luar → hak penggantian', opts, async () => {
  await persiapan();
  const r = (await call('admin', 'POST', '/farmasi/resep', { kunjungan_id: ids.kunj, depo_id: ids.depo, items: [{ barang_id: ids.obat, qty: 30, signa: '1x1' }, { barang_id: ids.obat2, qty: 5, signa: '3x1' }] })).json.data;
  ids.resep.push(r.id);
  ids.resepKosong = r.id;
  await call('admin', 'POST', `/farmasi/resep/${r.id}/telaah`, itemTelaah);
  const itObat = r.items.find((i) => i.barang_id === ids.obat);
  const itObat2 = r.items.find((i) => i.barang_id === ids.obat2);
  const items = [{ id: itObat.id, qty_diberikan: 5 }, { id: itObat2.id, qty_diberikan: 5 }];
  const tanpa = await call('admin', 'POST', `/farmasi/resep/${r.id}/siapkan`, { items });
  assert.equal(tanpa.status, 422);
  assert.equal(tanpa.json.error.code, 'KEKOSONGAN_WAJIB');
  const salahItem = await call('admin', 'POST', `/farmasi/resep/${r.id}/siapkan`, { items, kekosongan: [{ item_id: itObat2.id, alasan: 'STOK_KOSONG', tindak_lanjut: 'TIDAK_ADA' }] });
  assert.equal(salahItem.status, 400);
  const gantiTanpaKonfirmasi = await call('admin', 'POST', `/farmasi/resep/${r.id}/siapkan`, { items, kekosongan: [{ item_id: itObat.id, alasan: 'STOK_KURANG', tindak_lanjut: 'DIGANTI', pengganti_barang_id: ids.obat2 }] });
  assert.equal(gantiTanpaKonfirmasi.status, 400);
  const beliLuarKlinis = await call('admin', 'POST', `/farmasi/resep/${r.id}/siapkan`, { items, kekosongan: [{ item_id: itObat.id, alasan: 'PERMINTAAN_PASIEN', tindak_lanjut: 'BELI_LUAR' }] });
  assert.equal(beliLuarKlinis.status, 400);
  const ok = await call('admin', 'POST', `/farmasi/resep/${r.id}/siapkan`, { items, kekosongan: [{ item_id: itObat.id, alasan: 'STOK_KURANG', tindak_lanjut: 'BELI_LUAR', catatan: 'Sisa 25 tablet' }] });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.data.status, 'DISIAPKAN');
  const k = ok.json.data.kekosongan[0];
  assert.equal(k.jenis, 'SEBAGIAN');
  assert.equal(Number(k.qty_kurang), 25);
  assert.equal(Number(k.stok_saat_dicatat), 5);
  assert.equal(Number(k.hak_penggantian), 1);
  assert.equal(k.penggantian_status, 'MENUNGGU_BUKTI');
  ids.kosong = k.id;
});

test('Penggantian JKN: bukti → verifikasi petugas lain → bayar kasir lain; izin & batas', opts, async () => {
  await persiapan();
  const id = ids.kosong;
  assert.equal((await call('tanpa', 'GET', `/farmasi/kekosongan/${id}`)).status, 403);
  const lebih = await call('admin', 'POST', `/farmasi/kekosongan/${id}/bukti`, { beli_apotek: 'Apotek Sehat', beli_no_nota: 'N-1', beli_tanggal: new Date().toISOString().slice(0, 10), beli_qty: 30, beli_nominal: 75000 });
  assert.equal(lebih.status, 400, 'jumlah melebihi kekurangan');
  const kosongNominal = await call('admin', 'POST', `/farmasi/kekosongan/${id}/bukti`, { beli_apotek: 'Apotek Sehat', beli_no_nota: 'N-1', beli_tanggal: '2026-11-17', beli_qty: 25, beli_nominal: null });
  assert.equal(kosongNominal.status, 422);
  const { formatDate } = await import('../src/utils/date.js');
  const bukti = await call('admin', 'POST', `/farmasi/kekosongan/${id}/bukti`, { beli_apotek: 'Apotek Sehat', beli_no_nota: 'N-1', beli_tanggal: formatDate(), beli_qty: 25, beli_nominal: '75.000' });
  assert.equal(bukti.status, 200, JSON.stringify(bukti.json));
  assert.equal(bukti.json.data.penggantian_status, 'MENUNGGU_VERIFIKASI');
  assert.equal(Number(bukti.json.data.beli_nominal), 75000);
  // Pencatat bukti tidak boleh memverifikasi sendiri (admin '*' juga dicegah).
  assert.equal((await call('admin', 'POST', `/farmasi/kekosongan/${id}/verifikasi`, { setuju: true })).status, 409);
  assert.equal((await call('kasir', 'POST', `/farmasi/kekosongan/${id}/verifikasi`, { setuju: true })).status, 403);
  assert.equal((await call('verif', 'POST', `/farmasi/kekosongan/${id}/verifikasi`, { setuju: true, nominal_disetujui: 80000 })).status, 400);
  const v = await call('verif', 'POST', `/farmasi/kekosongan/${id}/verifikasi`, { setuju: true, nominal_disetujui: 70000, catatan: 'Sesuai HET' });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  assert.equal(v.json.data.penggantian_status, 'DISETUJUI');
  assert.equal((await call('kasir', 'POST', `/farmasi/kekosongan/${id}/bayar`, { metode: 'TRANSFER', penerima: 'Pasien' })).status, 400, 'transfer wajib referensi');
  const bayar = await call('kasir', 'POST', `/farmasi/kekosongan/${id}/bayar`, { metode: 'TUNAI', penerima: 'Pasien Uji' });
  assert.equal(bayar.status, 200, JSON.stringify(bayar.json));
  assert.equal(bayar.json.data.penggantian_status, 'DIBAYAR');
  assert.match(bayar.json.data.bayar_no_bukti, /^PGO-\d{8}-\d{4}$/);
  assert.equal((await call('kasir', 'POST', `/farmasi/kekosongan/${id}/bayar`, { metode: 'TUNAI', penerima: 'Pasien Uji' })).status, 409);
  // Kasir murni hanya melihat baris ber-hak penggantian.
  const list = await call('kasir', 'GET', '/farmasi/kekosongan?q=' + encodeURIComponent(`Obat Uji D1 ${T}`));
  assert.equal(list.status, 200);
  assert.ok(list.json.data.every((x) => Number(x.hak_penggantian) === 1));
  const rekap = await call('admin', 'GET', `/farmasi/kekosongan/rekap?depo_id=${ids.depo}`);
  assert.equal(rekap.status, 200);
  assert.equal(rekap.json.data.item_kekosongan, 1);
  assert.equal((await call('admin', 'GET', '/laporan/kekosongan-obat')).status, 200);
  const kritis = await call('admin', 'GET', `/farmasi/stok-kritis?depo_id=${ids.depo}`);
  assert.equal(kritis.status, 200);
  assert.ok(kritis.json.data.some((x) => x.id === ids.obat), 'obat FORNAS stok 5 ≤ minimum 10 → kritis');
  assert.equal((await call('admin', 'GET', '/farmasi/stok-kritis')).status, 422);
});

test('Waktu tunggu obat: capaian % per jenis racikan/non-racikan & per depo', opts, async () => {
  await persiapan();
  const sekarang = new Date();
  const fmt = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
  const { formatDateTime } = await import('../src/utils/date.js');
  const jamLalu = (m) => formatDateTime(new Date(sekarang.getTime() - m * 60_000));
  void fmt;
  for (const [racikan, menit] of [[1, 50], [0, 40], [0, 20]]) {
    const r = await query(
      "INSERT INTO resep (no_resep, kunjungan_id, pasien_id, depo_id, jenis, status, racikan, waktu_resep, waktu_telaah, waktu_siap, waktu_serah) VALUES (?, ?, ?, ?, 'RAWAT_JALAN', 'DISERAHKAN', ?, ?, ?, ?, ?)",
      [`UJD1W${T}${racikan}${menit}`, ids.kunj, ids.pasienA, ids.depo, racikan, jamLalu(menit + 1), jamLalu(menit - 2), jamLalu(5), jamLalu(1)],
    );
    ids.resep.push(r.insertId);
  }
  const w = await call('admin', 'GET', `/farmasi/waktu-tunggu?depo_id=${ids.depo}`);
  assert.equal(w.status, 200, JSON.stringify(w.json));
  assert.equal(w.json.data.racikan.jumlah, 1);
  assert.equal(w.json.data.racikan.persen_memenuhi, 100);
  assert.equal(w.json.data.non_racikan.jumlah, 2);
  assert.equal(w.json.data.non_racikan.persen_memenuhi, 50);
  assert.equal(w.json.data.melebihi_standar.length, 1);
  assert.equal((await call('admin', 'GET', '/farmasi/waktu-tunggu?group=pasien')).status, 422);
  assert.equal((await call('tanpa', 'GET', '/farmasi/waktu-tunggu')).status, 403);
  const lap = await call('admin', 'GET', `/laporan/waktu-tunggu-obat?unit_id=${ids.depo}`);
  assert.equal(lap.status, 200);
  assert.equal(lap.json.data.rows.length, 2);
});

// ============================================================================ N2-24
test('ETA antrean & notifikasi "giliran ±N lagi" (dedup, opt-out)', opts, async () => {
  await persiapan();
  const { formatDate } = await import('../src/utils/date.js');
  const tgl = formatDate();
  for (let i = 1; i <= 4; i++) {
    const r = await query(
      "INSERT INTO antrean (tanggal, jenis, unit_id, nomor, kode, pasien_id, created_at) VALUES (?, 'POLI', ?, ?, ?, ?, NOW() - INTERVAL 30 MINUTE)",
      [tgl, ids.poli, i, `U-${String(i).padStart(3, '0')}`, i === 4 ? ids.pasienA : null],
    );
    ids.antrean.push(r.insertId);
  }
  const { estimasiAntrean, resetEtaCache } = await import('../src/modules/antrean/eta.js');
  resetEtaCache();
  const a = await queryOne('SELECT * FROM antrean WHERE id = ?', [ids.antrean[3]]);
  const e = await estimasiAntrean(a);
  assert.equal(e.di_depan, 3);
  assert.ok(e.estimasi_menit >= 3, JSON.stringify(e));

  const { cekGiliran } = await import('../src/modules/notifikasi/proaktif.js');
  assert.equal(await cekGiliran('POLI', ids.poli), 1);
  const n = await queryOne("SELECT * FROM notifikasi_antrian WHERE ref_tipe = 'antrean_giliran' AND ref_id = ?", [ids.antrean[3]]);
  assert.ok(n, 'pesan giliran diantrikan');
  assert.match(n.isi, /±3 pasien lagi/);
  assert.equal(await cekGiliran('POLI', ids.poli), 0, 'tidak dikirim dua kali');

  // Opt-out: antrean baru pasien yang sama tidak dikirimi pesan.
  const { catatOptout, antrikan } = await import('../src/modules/notifikasi/notifikasi.service.js');
  await catatOptout({ kanal: 'WA', tujuan: HP_A, sumber: 'PETUGAS', alasan: 'uji' });
  const r = await antrikan({ kanal: 'WA', tujuan: HP_A, pasienId: ids.pasienA, isi: 'uji', refTipe: 'uji_d1', refId: 1 });
  assert.equal(r.id, null);
  assert.match(r.alasan, /opt-out/);
  const { hapusOptout } = await import('../src/modules/notifikasi/notifikasi.service.js');
  assert.equal(await hapusOptout('WA', WA_A), true);
});

test('Survei otomatis: undangan sekali pakai setelah kunjungan selesai', opts, async () => {
  await persiapan();
  ids.urlPublikLama = (await queryOne("SELECT nilai FROM notifikasi_kebijakan WHERE kunci = 'url_publik'"))?.nilai ?? '';
  await query("UPDATE notifikasi_kebijakan SET nilai = JSON_QUOTE(?) WHERE kunci = 'url_publik'", ['https://simrs.uji.local']);
  const { invalidateKebijakanNotif } = await import('../src/modules/notifikasi/kebijakan.js');
  invalidateKebijakanNotif();
  const { undangSurvei } = await import('../src/modules/notifikasi/proaktif.js');
  assert.match((await undangSurvei(ids.kunj)).alasan, /belum selesai/);
  await query("UPDATE kunjungan SET status = 'SELESAI', waktu_selesai = NOW() WHERE id = ?", [ids.kunj]);
  const u = await undangSurvei(ids.kunj);
  assert.ok(u.token, JSON.stringify(u));
  assert.match((await undangSurvei(ids.kunj)).alasan, /sudah pernah/);
  const n = await queryOne("SELECT isi FROM notifikasi_antrian WHERE ref_tipe = 'survei_kunjungan' AND ref_id = ?", [ids.kunj]);
  assert.ok(n.isi.includes(`/survei?u=${u.token}`));
  assert.equal((await call(null, 'GET', '/kepuasan/publik/undangan?u=salah-token-123456789012')).status, 404);
  const f = await call(null, 'GET', `/kepuasan/publik/undangan?u=${u.token}`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  const { buatTokenForm } = await import('../src/modules/kepuasan/module.js');
  const jawaban = Object.fromEntries(f.json.data.template.pertanyaan.map((q) => [q.kode, 4]));
  const body = { unit: f.json.data.unit.kode, form_token: buatTokenForm(ids.poli, Date.now() - 5000), jawaban, undangan: u.token };
  const kirim = await call(null, 'POST', '/kepuasan/publik/respon', body, { 'X-Forwarded-For': `10.9.${NUM.slice(-2) % 200}.1` });
  assert.equal(kirim.status, 200, JSON.stringify(kirim.json));
  const ulang = await call(null, 'GET', `/kepuasan/publik/undangan?u=${u.token}`);
  assert.equal(ulang.status, 409);
  const s = await queryOne('SELECT kunjungan_id FROM survei_respon WHERE undangan_id = (SELECT id FROM survei_undangan WHERE kunjungan_id = ?)', [ids.kunj]);
  assert.equal(Number(s.kunjungan_id), ids.kunj);
  await query("UPDATE kunjungan SET status = 'DILAYANI', waktu_selesai = NULL WHERE id = ?", [ids.kunj]);
});

// ============================================================================ N2-31 / N3-06
function tandaTangan(body, secret = 'rahasia-app') {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}
let urut = 0;
async function pesanMasuk(teks, { pilihanId = null } = {}) {
  urut += 1;
  const msg = pilihanId
    ? { from: WA_A, id: `wamid.IN${T}${urut}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: pilihanId, title: teks } } }
    : { from: WA_A, id: `wamid.IN${T}${urut}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: teks } };
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', contacts: [{ wa_id: WA_A, profile: { name: 'Uji' } }], messages: [msg] } }] }] });
  const before = terkirim.length;
  const r = await call(null, 'POST', '/notifikasi/wa/webhook', body, { 'X-Hub-Signature-256': tandaTangan(body) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const { tungguAntreanChatbot } = await import('../src/modules/notifikasi/chatbot.js');
  await tungguAntreanChatbot();
  return terkirim.slice(before);
}
const teksDari = (b) => b?.text?.body ?? b?.interactive?.body?.text ?? '';

test('Webhook Cloud API: verifikasi langganan & tanda tangan', opts, async () => {
  await persiapan();
  assert.equal((await call(null, 'GET', '/notifikasi/wa/webhook?hub.mode=subscribe&hub.verify_token=salah&hub.challenge=123')).status, 403);
  const v = await call(null, 'GET', '/notifikasi/wa/webhook?hub.mode=subscribe&hub.verify_token=verif-uji&hub.challenge=987654');
  assert.equal(v.status, 200);
  assert.equal(String(v.json), '987654');
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
  assert.equal((await call(null, 'POST', '/notifikasi/wa/webhook', body, { 'X-Hub-Signature-256': tandaTangan(body, 'palsu') })).status, 401);
  assert.equal((await call(null, 'POST', '/notifikasi/wa/webhook', body)).status, 401);
  assert.equal((await call(null, 'POST', '/notifikasi/wa/webhook', body, { 'X-Hub-Signature-256': tandaTangan(body) })).status, 200);
  // Gateway generik tidak aktif → 503.
  assert.equal((await call(null, 'POST', '/notifikasi/wa/gateway-masuk', { from: WA_A, text: 'halo' })).status, 503);
});

test('Chatbot: menu, identifikasi aman, cek antrean, pengaduan bertiket, alih ke petugas, STOP; status baca', opts, async () => {
  await persiapan();
  let out = await pesanMasuk('halo');
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'interactive', 'menu daftar (list)');
  assert.equal(out[0].to, WA_A);
  out = await pesanMasuk('Cek antrean', { pilihanId: 'm_antrean' });
  assert.match(teksDari(out[0]), /TANGGAL LAHIR/);
  out = await pesanMasuk('01-01-1990');
  assert.match(teksDari(out[0]), /tidak cocok/i);
  out = await pesanMasuk('17-05-1980');
  assert.match(teksDari(out[0]), /U-004/, teksDari(out[0]));
  assert.match(teksDari(out[0]), /3 antrean di depan/);
  const pc = await queryOne('SELECT * FROM wa_percakapan WHERE wa_id = ?', [WA_A]);
  assert.equal(Number(pc.pasien_id), ids.pasienA);

  out = await pesanMasuk('4');
  assert.match(teksDari(out[0]), /tuliskan pengaduan/i);
  out = await pesanMasuk('pendek');
  assert.match(teksDari(out[0]), /terlalu singkat/);
  out = await pesanMasuk('Antrean farmasi lama sekali, lebih dari dua jam menunggu obat.');
  const m = /(KMP-\d{8}-\d{4})/.exec(teksDari(out[0]));
  assert.ok(m, teksDari(out[0]));
  const k = await queryOne('SELECT * FROM komplain WHERE no_komplain = ?', [m[1]]);
  ids.komplain.push(k.id);
  assert.equal(k.kanal, 'WHATSAPP');
  assert.equal(Number(k.pasien_id), ids.pasienA);

  // Status dibaca untuk pesan bot terakhir.
  const wamid = (await queryOne("SELECT wamid FROM wa_pesan WHERE percakapan_id = ? AND arah = 'KELUAR' AND wamid IS NOT NULL ORDER BY id DESC LIMIT 1", [pc.id])).wamid;
  const st = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: wamid, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: WA_A }] } }] }] });
  assert.equal((await call(null, 'POST', '/notifikasi/wa/webhook', st, { 'X-Hub-Signature-256': tandaTangan(st) })).status, 200);
  assert.equal((await queryOne('SELECT status FROM wa_pesan WHERE wamid = ?', [wamid])).status, 'DIBACA');

  // Alih ke petugas → inbox.
  out = await pesanMasuk('5');
  assert.match(teksDari(out[0]), /diteruskan ke petugas/);
  await pesanMasuk('Tolong dibantu ya');
  assert.equal((await call('tanpa', 'GET', '/notifikasi/wa/percakapan')).status, 403);
  const list = await call('cs', 'GET', '/notifikasi/wa/percakapan?status=PERLU');
  assert.equal(list.status, 200);
  const row = list.json.data.find((x) => x.id === pc.id);
  assert.ok(row && row.status === 'MENUNGGU_PETUGAS');
  assert.ok(!row.wa_id.includes(WA_A), 'nomor disamarkan');
  assert.equal((await call('cs', 'POST', `/notifikasi/wa/percakapan/${pc.id}/balas`, { teks: 'Halo' })).status, 409, 'harus ambil alih dulu');
  assert.equal((await call('cs', 'POST', `/notifikasi/wa/percakapan/${pc.id}/ambil`)).status, 200);
  assert.equal((await call('admin', 'POST', `/notifikasi/wa/percakapan/${pc.id}/ambil`)).status, 409, 'sedang dilayani petugas lain');
  const before = terkirim.length;
  const bal = await call('cs', 'POST', `/notifikasi/wa/percakapan/${pc.id}/balas`, { teks: 'Baik, kami bantu cek.' });
  assert.equal(bal.status, 200, JSON.stringify(bal.json));
  assert.equal(terkirim.at(-1).text.body, 'Baik, kami bantu cek.');
  assert.ok(terkirim.length > before);
  const det = await call('cs', 'GET', `/notifikasi/wa/percakapan/${pc.id}`);
  assert.ok(det.json.data.pesan.some((p) => p.pengirim === 'PETUGAS'));
  assert.equal((await call('cs', 'POST', `/notifikasi/wa/percakapan/${pc.id}/selesai`)).status, 200);

  out = await pesanMasuk('STOP');
  assert.match(teksDari(out[0]), /tidak akan menerima/);
  assert.ok(await queryOne("SELECT id FROM notifikasi_optout WHERE kanal = 'WA' AND tujuan = ?", [WA_A]));
  await pesanMasuk('MULAI');
  assert.equal(await queryOne("SELECT id FROM notifikasi_optout WHERE kanal = 'WA' AND tujuan = ?", [WA_A]), null);
});

test('Pengiriman notifikasi di luar jendela 24 jam memakai template HSM terpetakan', opts, async () => {
  await persiapan();
  await query('UPDATE wa_percakapan SET terakhir_masuk_at = NOW() - INTERVAL 2 DAY WHERE wa_id = ?', [WA_A]);
  const { kirimLangsung } = await import('../src/modules/notifikasi/notifikasi.service.js');
  await assert.rejects(kirimLangsung({ kanal: 'WA', tujuan: HP_A, isi: 'x', templateKode: 'GILIRAN_DEKAT_WA', variabel: {} }), /template HSM/);
  await query("UPDATE notifikasi_template SET wa_template_nama = 'giliran_dekat_uji' WHERE kode = 'GILIRAN_DEKAT_WA'");
  try {
    const r = await kirimLangsung({ kanal: 'WA', tujuan: HP_A, isi: 'x', templateKode: 'GILIRAN_DEKAT_WA', variabel: { nama: 'A', kode: 'U-1', unit: 'Poli', sisa: 2, eta: 15 } });
    assert.equal(r.provider, 'WA_CLOUD');
    const b = terkirim.at(-1);
    assert.equal(b.type, 'template');
    assert.equal(b.template.name, 'giliran_dekat_uji');
    assert.deepEqual(b.template.components[0].parameters.map((p) => p.text), ['A', 'U-1', 'Poli', '2', '15']);
  } finally {
    await query("UPDATE notifikasi_template SET wa_template_nama = NULL WHERE kode = 'GILIRAN_DEKAT_WA'");
  }
});

// ============================================================================ N3-07
test('Portal: resep ulang obat kronis divalidasi dokter', opts, async () => {
  await persiapan();
  await sesiPortal('pA', ids.pasienA);
  const r = await query(
    "INSERT INTO resep (no_resep, kunjungan_id, pasien_id, dokter_id, depo_id, jenis, status, waktu_resep, waktu_serah) VALUES (?, ?, ?, ?, ?, 'RAWAT_JALAN', 'DISERAHKAN', NOW() - INTERVAL 20 DAY, NOW() - INTERVAL 20 DAY)",
    [`UJD1K${T}`, ids.kunj, ids.pasienA, ids.nakes, ids.depo],
  );
  ids.resep.push(r.insertId);
  const it = await query("INSERT INTO resep_item (resep_id, barang_id, qty, qty_diberikan, signa, kronis) VALUES (?, ?, 30, 30, '1x1', 1)", [r.insertId, ids.obat]);
  const obat = await call('pA', 'GET', '/portal/resep-ulang/obat');
  assert.equal(obat.status, 200);
  assert.ok(obat.json.data.some((g) => g.resep_id === r.insertId));
  assert.equal((await call('pA', 'POST', '/portal/resep-ulang', { resep_id: r.insertId, item_ids: [] })).status, 422);
  const ok = await call('pA', 'POST', '/portal/resep-ulang', { resep_id: r.insertId, item_ids: [it.insertId], catatan: 'Obat habis 3 hari lagi' });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal((await call('pA', 'POST', '/portal/resep-ulang', { resep_id: r.insertId, item_ids: [it.insertId] })).status, 409, 'satu permintaan aktif');
  const id = ok.json.data.id;
  assert.equal((await call('admin', 'POST', `/portal/admin/resep-ulang/${id}/putuskan`, { setuju: true })).status, 403, 'bukan dokter/apoteker');
  assert.equal((await call('dokter', 'POST', `/portal/admin/resep-ulang/${id}/putuskan`, { setuju: false })).status, 422, 'tolak wajib alasan');
  const p = await call('dokter', 'POST', `/portal/admin/resep-ulang/${id}/putuskan`, { setuju: true, catatan: 'Kontrol tetap bulan depan' });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.data.status, 'DISETUJUI');
  assert.equal(p.json.data.diputuskan_peran, 'DOKTER');
  const mine = await call('pA', 'GET', '/portal/resep-ulang');
  assert.equal(mine.json.data[0].status, 'DISETUJUI');
  assert.equal(mine.json.data[0].items.length, 1);
});

test('Portal: pengingat obat terjadwal tanpa ganda; edukasi dikelola admin', opts, async () => {
  await persiapan();
  assert.equal((await call('pA', 'POST', '/portal/pengingat', { nama_obat: 'Amlodipin', jam: ['25:00'], mulai: '2026-11-17' })).status, 422);
  const { formatDate } = await import('../src/utils/date.js');
  const now = new Date();
  const jam = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const g = await call('pA', 'POST', '/portal/pengingat', { nama_obat: 'Amlodipin 5 mg', dosis: '1 tablet', jam: [jam], mulai: formatDate() });
  assert.equal(g.status, 201, JSON.stringify(g.json));
  const { prosesPengingat } = await import('../src/modules/notifikasi/proaktif.js');
  await prosesPengingat(now);
  await prosesPengingat(now);
  const kirim = await query('SELECT * FROM portal_pengingat_kirim WHERE pengingat_id = ?', [g.json.data.id]);
  assert.equal(kirim.length, 1);
  assert.ok(await queryOne("SELECT id FROM notifikasi_antrian WHERE ref_tipe = 'pengingat_obat' AND ref_id = ?", [kirim[0].id]));

  assert.equal((await call('admin', 'POST', '/portal/admin/edukasi', { judul: `Edukasi ${T}`, kategori: 'Hipertensi', isi: 'Minum obat teratur setiap hari.', url_video: 'http://video' })).status, 422);
  const e = await call('admin', 'POST', '/portal/admin/edukasi', { judul: `Edukasi ${T}`, kategori: 'Hipertensi', isi: 'Minum obat teratur setiap hari, jangan berhenti sendiri.', terbit: true });
  assert.equal(e.status, 201, JSON.stringify(e.json));
  ids.edukasi.push(e.json.data.id);
  assert.equal((await call('tanpa', 'POST', '/portal/admin/edukasi', { judul: 'x', kategori: 'y', isi: 'z'.repeat(30) })).status, 403);
  const list = await call('pA', 'GET', '/portal/edukasi');
  assert.ok(list.json.data.materi.some((m) => m.id === e.json.data.id));
  assert.equal((await call('pA', 'GET', `/portal/edukasi/${e.json.data.id}`)).status, 200);
});

test('Portal: akses keluarga atas persetujuan, hak terbatas, beraudit, dapat dicabut', opts, async () => {
  await persiapan();
  await sesiPortal('pB', ids.pasienB);
  const rmB = (await queryOne('SELECT no_rm FROM pasien WHERE id = ?', [ids.pasienB])).no_rm;
  const dasar = { hubungan: 'SUAMI_ISTRI', hak: ['ANTREAN', 'RESEP_ULANG'], setuju: true };
  assert.equal((await call('pA', 'POST', '/portal/keluarga/undang', { ...dasar, no_rm_keluarga: rmB, tanggal_lahir_keluarga: '1975-02-04' })).status, 404);
  assert.equal((await call('pA', 'POST', '/portal/keluarga/undang', { ...dasar, setuju: false, no_rm_keluarga: rmB, tanggal_lahir_keluarga: '1975-02-03' })).status, 422);
  const u = await call('pA', 'POST', '/portal/keluarga/undang', { ...dasar, no_rm_keluarga: rmB, tanggal_lahir_keluarga: '1975-02-03' });
  assert.equal(u.status, 201, JSON.stringify(u.json));
  assert.equal((await call('pA', 'POST', '/portal/keluarga/undang', { ...dasar, no_rm_keluarga: rmB, tanggal_lahir_keluarga: '1975-02-03' })).status, 409);
  const aksesId = u.json.data.id;
  assert.equal((await call('pB', 'POST', '/portal/konteks', { akses_id: aksesId })).status, 403, 'belum diterima');
  assert.equal((await call('pB', 'POST', `/portal/keluarga/${aksesId}/terima`)).status, 200);
  assert.equal((await call('pB', 'POST', '/portal/konteks', { akses_id: aksesId })).status, 200);
  const me = await call('pB', 'GET', '/portal/me');
  assert.equal(me.json.data.konteks.akses_id, aksesId);
  assert.equal(me.json.data.no_rm, (await queryOne('SELECT no_rm FROM pasien WHERE id = ?', [ids.pasienA])).no_rm);
  assert.equal((await call('pB', 'GET', '/portal/antrean')).status, 200);
  const hasil = await call('pB', 'GET', '/portal/hasil');
  assert.equal(hasil.status, 403);
  assert.equal(hasil.json.error.code, 'HAK_KELUARGA');
  assert.equal((await call('pB', 'PUT', '/portal/preferensi', { izin_wa: false, izin_email: false })).status, 403);
  assert.equal((await call('pB', 'GET', '/portal/keluarga')).status, 403, 'kelola akses hanya di akun sendiri');
  const jejak = await queryOne("SELECT COUNT(*) AS n FROM audit_log WHERE aksi = 'PORTAL_WALI' AND entitas_id = ? AND created_at >= NOW() - INTERVAL 5 MINUTE", [String(ids.pasienA)]);
  assert.ok(Number(jejak.n) >= 2, 'akses wali tercatat');
  assert.equal((await call('pA', 'POST', `/portal/keluarga/${aksesId}/cabut`, {})).status, 200);
  const habis = await call('pB', 'GET', '/portal/antrean');
  assert.equal(habis.status, 403);
  assert.equal(habis.json.error.code, 'AKSES_KELUARGA_BERAKHIR');
  const sendiri = await call('pB', 'GET', '/portal/me');
  assert.equal(sendiri.json.data.konteks, null);
});

test('Portal: komplain online bertiket masuk register pengaduan & tanggapan terlihat pasien', opts, async () => {
  await persiapan();
  assert.equal((await call('pA', 'POST', '/portal/komplain', { kategori: 'ADMINISTRASI', deskripsi: 'pendek' })).status, 422);
  const k = await call('pA', 'POST', '/portal/komplain', { kategori: 'ADMINISTRASI', unit_id: ids.poli, deskripsi: 'Pendaftaran online gagal berkali-kali saat memilih jadwal dokter.' });
  assert.equal(k.status, 201, JSON.stringify(k.json));
  assert.match(k.json.data.no_komplain, /^KMP-\d{8}-\d{4}$/);
  ids.komplain.push(k.json.data.id);
  const row = await queryOne('SELECT kanal, pasien_id, pelapor_pasien_id FROM komplain WHERE id = ?', [k.json.data.id]);
  assert.equal(row.kanal, 'PORTAL');
  assert.equal(Number(row.pelapor_pasien_id), ids.pasienA);
  const t = await call('admin', 'POST', `/kepuasan/komplain/${k.json.data.id}/tanggapi`, { tanggapan: 'Mohon maaf, sudah kami perbaiki.' });
  assert.equal(t.status, 200);
  await tunggu(300);
  const mine = await call('pA', 'GET', '/portal/komplain');
  const x = mine.json.data.find((r) => r.id === k.json.data.id);
  assert.equal(x.tanggapan, 'Mohon maaf, sudah kami perbaiki.');
  assert.ok(await queryOne("SELECT id FROM notifikasi_antrian WHERE ref_tipe = 'komplain_tanggap' AND ref_id = ?", [k.json.data.id]), 'pemberitahuan tanggapan diantrikan');
});

after(async () => {
  if (dbOk && siap) {
    const del = async (sql, arr) => {
      if (!arr || (Array.isArray(arr) && !arr.length)) return;
      await query(sql, [arr]).catch((e) => console.error('[cleanup]', e.message));
    };
    const pc = await query('SELECT id FROM wa_percakapan WHERE wa_id = ?', [WA_A]).catch(() => []);
    await del('DELETE FROM komplain WHERE id IN (?)', ids.komplain);
    await query('DELETE FROM komplain WHERE pasien_id IN (?) OR pelapor_pasien_id IN (?)', [ids.pasien, ids.pasien]).catch(() => {});
    if (pc.length) await query('DELETE FROM komplain WHERE wa_percakapan_id IN (?)', [pc.map((p) => p.id)]).catch(() => {});
    await query('DELETE FROM wa_percakapan WHERE wa_id = ?', [WA_A]).catch(() => {});
    await query("DELETE FROM notifikasi_optout WHERE tujuan = ?", [WA_A]).catch(() => {});
    await del('DELETE FROM notifikasi_antrian WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM portal_edukasi WHERE id IN (?)', ids.edukasi);
    await del('DELETE FROM portal_akses_keluarga WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM portal_pengingat_obat WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM portal_resep_ulang WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM portal_sesi WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM survei_respon WHERE kunjungan_id IN (?)', ids.kunjungan);
    await del('DELETE FROM survei_undangan WHERE kunjungan_id IN (?)', ids.kunjungan);
    await del('DELETE FROM resep_kekosongan WHERE resep_id IN (?)', ids.resep);
    await del('DELETE FROM cdss_override WHERE resep_id IN (?)', ids.resep);
    await del('DELETE FROM resep_item WHERE resep_id IN (?)', ids.resep);
    await del('DELETE FROM resep WHERE id IN (?)', ids.resep);
    await del('DELETE FROM antrean WHERE unit_id IN (?)', ids.unit);
    await del('DELETE FROM kunjungan_waktu WHERE kunjungan_id IN (?)', ids.kunjungan);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM kunjungan WHERE id IN (?)', ids.kunjungan);
    await del('DELETE FROM stok_mutasi WHERE barang_id IN (?)', ids.barang);
    await del('DELETE FROM stok WHERE barang_id IN (?)', ids.barang);
    await del('DELETE FROM barang WHERE id IN (?)', ids.barang);
    await del('DELETE FROM pasien_notifikasi WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM pasien WHERE id IN (?)', ids.pasien);
    await del('DELETE FROM unit WHERE id IN (?)', ids.unit);
    await del('DELETE FROM pengguna WHERE id IN (?)', ids.pengguna);
    await del('DELETE FROM peran WHERE id IN (?)', ids.peran);
    if (ids.urlPublikLama !== undefined) await query("UPDATE notifikasi_kebijakan SET nilai = JSON_QUOTE(?) WHERE kunci = 'url_publik'", [String(ids.urlPublikLama)]).catch(() => {});
    const { invalidateKebijakanNotif } = await import('../src/modules/notifikasi/kebijakan.js');
    invalidateKebijakanNotif();
    for (const [kode, lama] of Object.entries(integrasiLama)) {
      if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, JSON.stringify(lama.konfigurasi), lama.rahasia, kode]).catch(() => {});
      else await query('DELETE FROM integrasi WHERE kode = ?', [kode]).catch(() => {});
    }
  }
  server?.close();
  mock?.close();
  await pool.end();
});
