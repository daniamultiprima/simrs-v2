/**
 * Uji BRIDGING TPA / ASURANSI SWASTA (N3-05, migrasi 745) dengan server TPA tiruan in-process
 * (scripts/mock-integrasi/g2-tpa-tiruan.js — meniru KONTRAK ADAPTER GENERIK, bukan API resmi TPA).
 *
 *  1. Fungsi murni: pemetaan status, estimasi GL (plafon + risk sharing), pemakaian GL & saran tambahan,
 *     aturan transisi status.
 *  2. Host-to-host: INTEGRASI_NONAKTIF (503) → eligibilitas → buka kasus → GL awal (angka dari kontrak:
 *     plafon & risk sharing 5%) → tambahan PENDING → webhook (tanda tangan salah 401, sah 200, duplikat
 *     idempoten) → LOG final (fast-track, dari simulasi kontrak tagihan berjalan) → klaim (409 sebelum
 *     tagihan final & bila melebihi LOG final) → klaim diterima.
 *  3. Polling status, GAGAL_KIRIM (HTTP 500) + kirim ulang, pembatalan kasus.
 *  4. TPA manual (tanpa slot): eligibilitas & keputusan dicatat petugas.
 *  5. Izin 403, validasi 422, 404, konflik 409.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/tpa-g2.test.js
 * Dilewati bila DB tidak terjangkau / migrasi 745 belum jalan / DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const C = await import('../src/modules/tpa/tpa.calc.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM tpa_kasus LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 745 tidak tersedia' };

const SLOT = 'TPA_6';
const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { pasien: [], kunjungan: [], penjamin: [], kontrak: [], mitra: [], peran: [], pengguna: [] };
const cookies = {};
let server;
let base;
let tiruan;
let siap = null;
let n = 0;

async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', Cookie: cookies[siapa] },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const tokenUntuk = async (id) => {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [id]);
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
};

async function aturIntegrasi(aktif) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const konfigurasi = {
    base_url: tiruan.url, kode_provider: 'RSUJI', auth: 'API_KEY',
    path_eligibilitas: '/eligibility', path_gl_awal: '/guarantee/initial', path_tambahan: '/guarantee/additional',
    path_final: '/guarantee/final', path_klaim: '/claim', path_status: '/status', path_batal: '/guarantee/cancel',
  };
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [SLOT, aktif ? 1 : 0, JSON.stringify(konfigurasi), encryptSecret({ api_key: tiruan.apiKey, webhook_secret: tiruan.webhookSecret })],
  );
  invalidateIntegrasi(SLOT);
}

/** Kunjungan + tagihan TERBUKA (item-item `[sumber, harga]`). */
async function kunjunganTagihan(penjaminId, items, { jenis = 'RI' } = {}) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', '1985-05-05')", [`T${T}${n}`, `UJITPA PASIEN ${n}`])).insertId;
  ids.pasien.push(pasienId);
  const kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status) VALUES (?, ?, ?, ?, ?, 'DILAYANI')", [`UJITPA-${T}-${n}`, pasienId, jenis, ids.unit, penjaminId])).insertId;
  ids.kunjungan.push(kid);
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  let tid = null;
  for (const [sumber, harga] of items) tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber, deskripsi: `UJITPA ${sumber}`, unitId: ids.unit, qty: 1, harga }));
  return { pasienId, kid, tid };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const { tpaTiruan } = await import('../scripts/mock-integrasi/g2-tpa-tiruan.js');
    const admin = await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
    cookies.sa = await tokenUntuk(admin.id);
    // Pengguna tanpa izin TPA (uji 403).
    const peran = (await query("INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, JSON_ARRAY('dashboard.lihat', 'tpa.lihat'))", [`UJTPA_${T}`, `Uji TPA ${T}`])).insertId;
    ids.peran.push(peran);
    const pg = (await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'Uji TPA lihat', 'x', ?)", [`ujtpa.${T}`.toLowerCase(), peran])).insertId;
    ids.pengguna.push(pg);
    cookies.lihat = await tokenUntuk(pg);

    ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'RAWAT_INAP')", [`UJTPA${T}`, `Ruang Uji TPA ${T}`])).insertId;
    for (const s of ['A', 'B']) ids.penjamin.push((await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'ASURANSI')", [`UJTPA${s}${T}`, `Asuransi Uji TPA ${s} ${T}`])).insertId);
    // Kontrak penjamin A: plafon per kunjungan Rp10 jt, risk sharing 5% (maks RI Rp3 jt).
    ids.kontrak.push((await query(
      `INSERT INTO kontrak_penjamin (penjamin_id, no_kontrak, nama, berlaku_mulai, berlaku_sampai, jenis_tagihan, termin_hari, plafon_kunjungan, plafon_tahunan, rs_aktif, rs_persen, rs_maks_rj, rs_maks_ri, rs_berlaku_mulai, aktif)
       VALUES (?, ?, 'Kontrak uji TPA', '2026-01-01', '2099-12-31', 'KOLEKTIF', 30, 10000000, 50000000, 1, 5, 300000, 3000000, '2026-03-22', 1)`,
      [ids.penjamin[0], `KUJTPA${T}`],
    )).insertId);

    const app = createApp();
    await new Promise((r) => {
      server = app.listen(0, '127.0.0.1', r);
    });
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    tiruan = await tpaTiruan({ simrsUrl: `http://127.0.0.1:${server.address().port}`, slot: SLOT });
  })();
  return siap;
}

after(async () => {
  if (dbOk && siap) {
    const ks = ids.kunjungan.length ? await query('SELECT id FROM tpa_kasus WHERE kunjungan_id IN (?)', [ids.kunjungan]) : [];
    if (ks.length) await query('DELETE FROM tpa_transaksi WHERE kasus_id IN (?)', [ks.map((r) => r.id)]).catch(() => {});
    if (ids.mitra.length) await query('DELETE FROM tpa_webhook_masuk WHERE tpa_id IN (?)', [ids.mitra]).catch(() => {});
    if (ids.kunjungan.length) await query('DELETE FROM tpa_kasus WHERE kunjungan_id IN (?)', [ids.kunjungan]).catch(() => {});
    if (ids.pasien.length) await query('DELETE FROM tpa_eligibilitas WHERE pasien_id IN (?)', [ids.pasien]).catch(() => {});
    if (ids.mitra.length) {
      await query('DELETE FROM tpa_penjamin WHERE tpa_id IN (?)', [ids.mitra]).catch(() => {});
      await query('DELETE FROM tpa_mitra WHERE id IN (?)', [ids.mitra]).catch(() => {});
    }
    await query('DELETE FROM integrasi WHERE kode = ?', [SLOT]).catch(() => {});
    await query('DELETE FROM integrasi_log WHERE kode = ?', [SLOT]).catch(() => {});
    for (const kid of ids.kunjungan) {
      const t = await queryOne('SELECT id FROM tagihan WHERE kunjungan_id = ?', [kid]);
      if (t) {
        await query('DELETE FROM tagihan_kontrak WHERE tagihan_id = ?', [t.id]).catch(() => {});
        await query('DELETE FROM tagihan_item WHERE tagihan_id = ?', [t.id]).catch(() => {});
        await query('DELETE FROM tagihan WHERE id = ?', [t.id]).catch(() => {});
      }
      await query('DELETE FROM ri_rencana_pulang WHERE kunjungan_id = ?', [kid]).catch(() => {});
      await query('DELETE FROM akses_rm_log WHERE kunjungan_id = ?', [kid]).catch(() => {});
      await query('DELETE FROM kunjungan WHERE id = ?', [kid]).catch(() => {});
    }
    for (const id of ids.pasien) {
      await query('DELETE FROM akses_rm_log WHERE pasien_id = ?', [id]).catch(() => {});
      await query('DELETE FROM pasien WHERE id = ?', [id]).catch(() => {});
    }
    for (const id of ids.kontrak) await query('DELETE FROM kontrak_penjamin WHERE id = ?', [id]).catch(() => query('UPDATE kontrak_penjamin SET aktif = 0 WHERE id = ?', [id]).catch(() => {}));
    for (const id of ids.penjamin) await query('DELETE FROM penjamin WHERE id = ?', [id]).catch(() => query('UPDATE penjamin SET aktif = 0 WHERE id = ?', [id]).catch(() => {}));
    if (ids.unit) await query('DELETE FROM unit WHERE id = ?', [ids.unit]).catch(() => query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {}));
    for (const id of ids.pengguna) await query('DELETE FROM pengguna WHERE id = ?', [id]).catch(() => {});
    for (const id of ids.peran) await query('DELETE FROM peran WHERE id = ?', [id]).catch(() => {});
  }
  await tiruan?.tutup();
  server?.close();
  const { tutupPekerja } = await import('../src/core/pekerja.js');
  await tutupPekerja();
  await pool.end();
});

// =============================================================================
// 1. FUNGSI MURNI
// =============================================================================
test('calc: pemetaan status TPA (tidak dikenal = MENUNGGU, tidak pernah disetujui diam-diam)', () => {
  assert.equal(C.petakanStatus('approved'), 'DISETUJUI');
  assert.equal(C.petakanStatus('REJECTED'), 'DITOLAK');
  assert.equal(C.petakanStatus('PENDING'), 'MENUNGGU');
  assert.equal(C.petakanStatus('ANEH'), 'MENUNGGU');
  assert.equal(C.petakanStatus(''), 'MENUNGGU');
  assert.equal(C.petakanStatus('OK', { setuju: 'OK,ACC' }), 'DISETUJUI');
  assert.equal(C.petakanStatus('APPROVED', { setuju: 'OK' }), 'MENUNGGU');
  assert.equal(C.nilaiEligible('Y'), true);
  assert.equal(C.nilaiEligible('N'), false);
  assert.equal(C.ambilField({ a: { b: 3 } }, 'a.b'), 3);
  assert.equal(C.ambilField({ a: 1 }, '__proto__.x'), undefined);
});

test('calc: estimasi GL dibatasi plafon kontrak & dikurangi risk sharing (invarian)', () => {
  const rs = { persen: 5, maks: 3_000_000 };
  const a = C.estimasiPengajuan({ estimasi: 8_000_000, plafonKunjungan: 10_000_000, sisaPlafonTahunan: 50_000_000, riskSharing: rs });
  assert.deepEqual([a.risk_sharing, a.nilai_diajukan, a.bagian_pasien], [400_000, 7_600_000, 400_000]);
  const b = C.estimasiPengajuan({ estimasi: 15_000_000, plafonKunjungan: 10_000_000, sisaPlafonTahunan: 4_000_000, riskSharing: null });
  assert.deepEqual([b.plafon_berlaku, b.kelebihan_plafon, b.nilai_diajukan, b.bagian_pasien], [4_000_000, 11_000_000, 4_000_000, 11_000_000]);
  const c = C.estimasiPengajuan({ estimasi: 100_000_000, riskSharing: rs });
  assert.equal(c.risk_sharing, 3_000_000);
  for (const x of [a, b, c]) assert.equal(x.nilai_diajukan + x.bagian_pasien, x.estimasi);
});

test('calc: pemakaian GL & saran tambahan', () => {
  assert.equal(C.pemakaianGl({ tanggungan: 500_000, nilaiGl: 0 }).level, 'BELUM_ADA_GL');
  assert.equal(C.pemakaianGl({ tanggungan: 700_000, nilaiGl: 1_000_000 }).level, 'AMAN');
  const w = C.pemakaianGl({ tanggungan: 900_000, nilaiGl: 1_000_000, ambangPersen: 80 });
  assert.deepEqual([w.level, w.persen, w.saran_tambahan], ['WASPADA', 90, 200_000]);
  const m = C.pemakaianGl({ tanggungan: 1_500_000, nilaiGl: 1_000_000, ambangPersen: 80 });
  assert.deepEqual([m.level, m.kekurangan, m.saran_tambahan], ['MELEWATI', 500_000, 900_000]);
  assert.equal(C.nilaiGlSetelahTambahan(1_000_000, 500_000, false), 1_500_000);
  assert.equal(C.nilaiGlSetelahTambahan(1_000_000, 1_800_000, true), 1_800_000);
  assert.equal(C.kategoriPersetujuan(1_000_000, 600_000), 'DISETUJUI_SEBAGIAN');
});

test('calc: aturan transisi pengajuan', () => {
  const k = (status, o = {}) => ({ status, jenisLayanan: 'RI', wajibGlRi: true, adaMenunggu: false, ...o });
  assert.equal(C.alasanTidakBoleh('GL_AWAL', k('BARU')), null);
  assert.ok(C.alasanTidakBoleh('GL_AWAL', k('GL_DISETUJUI')));
  assert.ok(C.alasanTidakBoleh('TAMBAHAN', k('BARU')));
  assert.equal(C.alasanTidakBoleh('TAMBAHAN', k('GL_DISETUJUI')), null);
  assert.ok(C.alasanTidakBoleh('FINAL', k('BARU')), 'RI wajib GL dulu');
  assert.equal(C.alasanTidakBoleh('FINAL', k('BARU', { jenisLayanan: 'RJ' })), null);
  assert.equal(C.alasanTidakBoleh('FINAL', k('FINAL_DISETUJUI')), null, 'revisi LOG final');
  assert.ok(C.alasanTidakBoleh('KLAIM', k('GL_DISETUJUI')));
  assert.equal(C.alasanTidakBoleh('KLAIM', k('FINAL_DISETUJUI')), null);
  assert.ok(C.alasanTidakBoleh('TAMBAHAN', k('GL_DISETUJUI', { adaMenunggu: true })));
  assert.ok(C.alasanTidakBoleh('GL_AWAL', k('BATAL')));
});

// =============================================================================
// 2. ALUR HOST-TO-HOST
// =============================================================================
const ctx = {};

test('master TPA: validasi 422, izin 403, slot & pemetaan penjamin', opts, async () => {
  await persiapan();
  assert.equal((await call('sa', 'POST', '/tpa/mitra', { kode: 'x', nama: '' })).status, 422);
  assert.equal((await call('lihat', 'POST', '/tpa/mitra', { kode: `H${T}`, nama: 'TPA H2H' })).status, 403);
  const m = await call('sa', 'POST', '/tpa/mitra', { kode: `H${T}`, nama: `TPA H2H ${T}`, slot_integrasi: SLOT, ambang_tambahan_persen: 80 });
  assert.equal(m.status, 201, JSON.stringify(m.json));
  ctx.mitra = m.json.data.id;
  ids.mitra.push(ctx.mitra);
  const dobel = await call('sa', 'POST', '/tpa/mitra', { kode: `H2${T}`, nama: 'Slot sama', slot_integrasi: SLOT });
  assert.equal(dobel.status, 409, 'slot satu TPA saja');
  assert.equal((await call('sa', 'PUT', `/tpa/mitra/${ctx.mitra}/penjamin`, { penjamin_id: ids.penjamin[0] })).status, 422, 'kode payor wajib');
  const pm = await call('sa', 'PUT', `/tpa/mitra/${ctx.mitra}/penjamin`, { penjamin_id: ids.penjamin[0], kode_payor: 'ASRUJI' });
  assert.equal(pm.status, 200);
  assert.equal(pm.json.data.penjamin.length, 1);
  const info = await call('sa', 'GET', `/tpa/penjamin/${ids.penjamin[0]}/info`);
  assert.equal(info.json.data.lewat_tpa, true);
  assert.equal(info.json.data.mode, 'HOST_TO_HOST');
  assert.equal((await call('sa', 'PATCH', `/tpa/mitra/${ctx.mitra}`, { catatan: 'uji patch' })).json.data.ambang_tambahan_persen, 80, 'PATCH tidak mereset field lain');
  assert.equal((await call('sa', 'GET', '/tpa/mitra/999999999')).status, 404);
});

test('eligibilitas: 503 INTEGRASI_NONAKTIF lalu ELIGIBLE / TIDAK_ELIGIBLE dari TPA', opts, async () => {
  await persiapan();
  const kt = await kunjunganTagihan(ids.penjamin[0], [['KAMAR', 3_000_000]]);
  Object.assign(ctx, { k1: kt });
  await aturIntegrasi(false);
  const nonaktif = await call('sa', 'POST', '/tpa/eligibilitas', { pasien_id: kt.pasienId, penjamin_id: ids.penjamin[0], jenis_layanan: 'RI', no_peserta: 'POL-001' });
  assert.equal(nonaktif.status, 503);
  assert.equal(nonaktif.json.error.code, 'INTEGRASI_NONAKTIF');
  await aturIntegrasi(true);
  assert.equal((await call('sa', 'POST', '/tpa/eligibilitas', { pasien_id: kt.pasienId, penjamin_id: ids.penjamin[0] })).status, 422);
  const el = await call('sa', 'POST', '/tpa/eligibilitas', { pasien_id: kt.pasienId, penjamin_id: ids.penjamin[0], jenis_layanan: 'RI', no_peserta: 'POL-001' });
  assert.equal(el.status, 200, JSON.stringify(el.json));
  assert.equal(el.json.data.hasil, 'ELIGIBLE');
  assert.equal(el.json.data.kontrak.dijamin, true, 'angka kontrak internal ikut ditampilkan');
  assert.equal(Number(el.json.data.kontrak.plafon_kunjungan), 10_000_000);
  tiruan.atur({ eligible: { 'POL-XX': { eligible: false } } });
  const tidak = await call('sa', 'POST', '/tpa/eligibilitas', { pasien_id: kt.pasienId, penjamin_id: ids.penjamin[0], jenis_layanan: 'RI', no_peserta: 'POL-XX' });
  assert.equal(tidak.json.data.hasil, 'TIDAK_ELIGIBLE');
  const req = tiruan.rekaman.find((r) => r.path === '/eligibility');
  assert.equal(req.body.kode_payor, 'ASRUJI');
  assert.equal(req.body.kode_provider, 'RSUJI');
  const log = await queryOne("SELECT request FROM integrasi_log WHERE kode = ? AND pesan = 'eligibilitas' ORDER BY id DESC LIMIT 1", [SLOT]);
  assert.ok(!String(log.request).includes('UJITPA PASIEN'), 'log integrasi tanpa nama pasien');
  assert.ok(!String(log.request).includes(tiruan.apiKey), 'log tanpa rahasia');
});

test('kasus + GL awal: nilai dari kontrak (plafon & risk sharing 5%), 409 ganda', opts, async () => {
  await persiapan();
  const { kid } = ctx.k1;
  assert.equal((await call('sa', 'POST', '/tpa/kasus', { kunjungan_id: kid, penjamin_id: ids.penjamin[1] })).status, 422, 'penjamin bukan milik kunjungan');
  const ks = await call('sa', 'POST', '/tpa/kasus', { kunjungan_id: kid, no_peserta: 'POL-001' });
  assert.equal(ks.status, 201, JSON.stringify(ks.json));
  ctx.kasus = ks.json.data.id;
  assert.ok(ks.json.data.eligibilitas_id, 'eligibilitas terakhir ditautkan');
  assert.equal((await call('sa', 'POST', '/tpa/kasus', { kunjungan_id: kid, no_peserta: 'POL-001' })).status, 409);
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/gl-awal`, { estimasi_biaya: 0 })).status, 422);
  assert.equal((await call('lihat', 'POST', `/tpa/kasus/${ctx.kasus}/gl-awal`, { estimasi_biaya: 8_000_000 })).status, 403);
  const gl = await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/gl-awal`, { estimasi_biaya: 8_000_000 });
  assert.equal(gl.status, 200, JSON.stringify(gl.json));
  assert.equal(gl.json.data.status, 'DISETUJUI');
  const kirim = tiruan.rekaman.filter((r) => r.path === '/guarantee/initial').at(-1).body;
  assert.equal(kirim.estimasi_biaya, 8_000_000);
  assert.equal(kirim.nilai_diajukan, 7_600_000, '8 jt − risk sharing 5% (POJK 36/2025)');
  assert.equal(kirim.bagian_pasien_estimasi, 400_000);
  const d = await call('sa', 'GET', `/tpa/kasus/${ctx.kasus}`);
  assert.equal(d.json.data.status, 'GL_DISETUJUI');
  assert.equal(Number(d.json.data.nilai_gl), 7_600_000);
  assert.ok(d.json.data.ref_gl_tpa);
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/gl-awal`, { estimasi_biaya: 8_000_000 })).status, 409);
});

test('tambahan: pemakaian GL dari simulasi kontrak tagihan berjalan, PENDING → webhook (401 / 200 / duplikat)', opts, async () => {
  await persiapan();
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  await transaction((conn) => addItem(conn, { kunjunganId: ctx.k1.kid, sumber: 'TINDAKAN', deskripsi: 'UJITPA operasi', unitId: ids.unit, qty: 1, harga: 6_000_000 }));
  const d = await call('sa', 'GET', `/tpa/kasus/${ctx.kasus}`);
  // Tagihan 9 jt ≤ plafon 10 jt; risk sharing 5% = 450 rb → tanggungan 8,55 jt vs GL 7,6 jt.
  assert.equal(d.json.data.angka.tagihan.sumber, 'SIMULASI_KONTRAK');
  assert.equal(d.json.data.angka.tagihan.tanggungan, 8_550_000);
  assert.equal(d.json.data.angka.tagihan.risk_sharing, 450_000);
  assert.equal(d.json.data.angka.pemakaian_gl.level, 'MELEWATI');
  assert.ok(d.json.data.angka.pemakaian_gl.saran_tambahan > 950_000);

  tiruan.atur({ keputusan: { tambahan: 'PENDING' } });
  const tb = await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/tambahan`, { nilai_tambahan: 2_000_000, alasan: 'Tindakan operasi tambahan' });
  assert.equal(tb.status, 200, JSON.stringify(tb.json));
  assert.equal(tb.json.data.status, 'MENUNGGU');
  ctx.refTambahan = tb.json.data.ref_rs;
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/tambahan`, { nilai_tambahan: 1_000_000, alasan: 'dobel' })).status, 409, 'masih menunggu');
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/final`, {})).status, 409, 'final ditahan selama tambahan menunggu');

  // Tanda tangan salah → 401, tidak mengubah apa pun.
  const rusak = await tiruan.kirimWebhook({ event_id: `EVX${T}`, ref_rs: ctx.refTambahan, data: { status: 'APPROVED', approved_amount: 2_000_000 } }, { rusak: true });
  assert.equal(rusak.status, 401);
  const basi = await tiruan.kirimWebhook({ event_id: `EVY${T}`, ref_rs: ctx.refTambahan, data: { status: 'APPROVED' } }, { timestamp: Math.floor(Date.now() / 1000) - 3600 });
  assert.equal(basi.status, 401, 'timestamp di luar toleransi (anti replay)');
  // Tanpa header X-Requested-With (mesin-ke-mesin) tetap diterima karena dikecualikan dari CSRF.
  const ev = `EV${T}`;
  const wh = await tiruan.putuskan(ctx.refTambahan, { status: 'SETUJU', nilai: 2_000_000, eventId: ev });
  assert.equal(wh.status, 200, JSON.stringify(wh.json));
  assert.equal(wh.json.data.hasil, 'DITERAPKAN');
  const ulang = await tiruan.kirimWebhook({ event_id: ev, ref_rs: ctx.refTambahan, data: { status: 'APPROVED', approved_amount: 2_000_000 } });
  assert.equal(ulang.json.data.hasil, 'DUPLIKAT');
  const k = await queryOne('SELECT status, nilai_gl FROM tpa_kasus WHERE id = ?', [ctx.kasus]);
  assert.equal(k.status, 'GL_DISETUJUI');
  assert.equal(Number(k.nilai_gl), 9_600_000);
  assert.equal((await call('sa', 'POST', '/tpa/webhook/TPA_9', {})).status, 404);
});

test('fast-track: daftar RI menjelang pulang & LOG final dari tagihan berjalan', opts, async () => {
  await persiapan();
  await query("INSERT INTO ri_rencana_pulang (kunjungan_id, estimasi_pulang, estimasi_sumber, order_pulang_at) VALUES (?, CURDATE(), 'DPJP', NOW())", [ctx.k1.kid]);
  const ft = await call('sa', 'GET', '/tpa/fast-track?hanya_rencana_pulang=true');
  assert.equal(ft.status, 200);
  const baris = ft.json.data.find((r) => r.kunjungan_id === ctx.k1.kid);
  assert.ok(baris, 'pasien dengan order pulang tampil');
  assert.equal(baris.langkah, 'AJUKAN_FINAL');
  const fn = await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/final`, {});
  assert.equal(fn.status, 200, JSON.stringify(fn.json));
  const kirim = tiruan.rekaman.filter((r) => r.path === '/guarantee/final').at(-1).body;
  assert.equal(kirim.nilai_diajukan, 8_550_000);
  assert.equal(kirim.risk_sharing, 450_000);
  assert.equal(kirim.total_tagihan, 9_000_000);
  assert.equal(kirim.tanggal_pulang_rencana?.length, 10);
  const k = await queryOne('SELECT status, nilai_final FROM tpa_kasus WHERE id = ?', [ctx.kasus]);
  assert.equal(k.status, 'FINAL_DISETUJUI');
  assert.equal(Number(k.nilai_final), 8_550_000);
});

test('klaim: 409 sebelum tagihan final & bila melebihi LOG final, lalu terkirim', opts, async () => {
  await persiapan();
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/klaim`, {})).status, 409, 'tagihan belum final');
  const { terapkanKontrakJikaAda } = await import('../src/modules/kontrak/kontrak.service.js');
  await transaction(async (conn) => {
    await terapkanKontrakJikaAda(conn, ctx.k1.tid);
    await query("UPDATE tagihan SET status = 'FINAL', difinalkan_at = NOW() WHERE id = ?", [ctx.k1.tid], conn);
  });
  const t = await queryOne('SELECT ditanggung FROM tagihan WHERE id = ?', [ctx.k1.tid]);
  assert.equal(Number(t.ditanggung), 8_550_000, 'billing tidak diubah modul TPA — hasil kontrak sama');
  await query('UPDATE tpa_kasus SET nilai_final = 8000000 WHERE id = ?', [ctx.kasus]);
  const lebih = await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/klaim`, {});
  assert.equal(lebih.status, 409);
  assert.match(lebih.json.error.message, /melebihi LOG final/);
  await query('UPDATE tpa_kasus SET nilai_final = 8550000 WHERE id = ?', [ctx.kasus]);
  assert.equal((await call('lihat', 'POST', `/tpa/kasus/${ctx.kasus}/klaim`, {})).status, 403);
  const kl = await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/klaim`, {});
  assert.equal(kl.status, 200, JSON.stringify(kl.json));
  const kirim = tiruan.rekaman.filter((r) => r.path === '/claim').at(-1).body;
  assert.equal(kirim.nilai_klaim, 8_550_000);
  assert.equal(kirim.item.length, 2);
  const k = await queryOne('SELECT status, nilai_klaim FROM tpa_kasus WHERE id = ?', [ctx.kasus]);
  assert.equal(k.status, 'KLAIM_DITERIMA');
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ctx.kasus}/batal`, { alasan: 'uji batal setelah klaim' })).status, 409);
  const kp = await call('sa', 'GET', `/tpa/kunjungan/${ctx.k1.kid}`);
  assert.equal(kp.json.data.kasus.length, 1);
});

test('polling status, GAGAL_KIRIM + kirim ulang, pembatalan', opts, async () => {
  await persiapan();
  const { putaranPolling } = await import('../src/modules/tpa/tpa.service.js');
  const kt = await kunjunganTagihan(ids.penjamin[0], [['KAMAR', 1_000_000]]);
  const ks = (await call('sa', 'POST', '/tpa/kasus', { kunjungan_id: kt.kid, no_peserta: 'POL-002' })).json.data.id;
  // HTTP 500 dari TPA → 502, transaksi GAGAL_KIRIM, kasus kembali BARU.
  tiruan.atur({ gagalHttp: { '/guarantee/initial': 500 } });
  const g = await call('sa', 'POST', `/tpa/kasus/${ks}/gl-awal`, { estimasi_biaya: 2_000_000 });
  assert.equal(g.status, 502);
  assert.equal((await queryOne('SELECT status FROM tpa_kasus WHERE id = ?', [ks])).status, 'BARU');
  assert.equal((await queryOne("SELECT status FROM tpa_transaksi WHERE kasus_id = ? ORDER BY id DESC LIMIT 1", [ks])).status, 'GAGAL_KIRIM');
  tiruan.atur({ gagalHttp: { '/guarantee/initial': 0 }, keputusan: { gl_awal: 'PENDING' } });
  const g2 = await call('sa', 'POST', `/tpa/kasus/${ks}/gl-awal`, { estimasi_biaya: 2_000_000 });
  assert.equal(g2.json.data.status, 'MENUNGGU');
  await tiruan.putuskan(g2.json.data.ref_rs, { status: 'SEBAGIAN', nilai: 1_000_000, kirimWebhook: false });
  const p = await putaranPolling();
  assert.ok(p.diproses >= 1);
  const tr = await queryOne('SELECT status, nilai_disetujui, diputus_sumber FROM tpa_transaksi WHERE ref_rs = ?', [g2.json.data.ref_rs]);
  assert.deepEqual([tr.status, Number(tr.nilai_disetujui), tr.diputus_sumber], ['DISETUJUI_SEBAGIAN', 1_000_000, 'POLLING']);
  const cek = await call('sa', 'POST', `/tpa/transaksi/${(await queryOne('SELECT id FROM tpa_transaksi WHERE ref_rs = ?', [g2.json.data.ref_rs])).id}/cek-status`);
  assert.equal(cek.json.data.aksi, 'ABAIKAN', 'keputusan final tidak ditimpa');
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ks}/batal`, { alasan: 'x' })).status, 422);
  const b = await call('sa', 'POST', `/tpa/kasus/${ks}/batal`, { alasan: 'Pasien beralih bayar pribadi' });
  assert.equal(b.status, 200);
  assert.equal(b.json.data.dikirim_ke_tpa, true);
  assert.equal((await call('sa', 'POST', `/tpa/kasus/${ks}/tambahan`, { nilai_tambahan: 100_000, alasan: 'setelah batal' })).status, 409);
  tiruan.atur({ keputusan: { gl_awal: 'SETUJU' } });
});

// =============================================================================
// 3. TPA MANUAL (tanpa koneksi host-to-host)
// =============================================================================
test('TPA manual: eligibilitas & keputusan LOG dicatat petugas (RJ tanpa GL awal)', opts, async () => {
  await persiapan();
  const m = await call('sa', 'POST', '/tpa/mitra', { kode: `M${T}`, nama: `TPA Manual ${T}` });
  ids.mitra.push(m.json.data.id);
  await call('sa', 'PUT', `/tpa/mitra/${m.json.data.id}/penjamin`, { penjamin_id: ids.penjamin[1], kode_payor: 'MAN01' });
  const kt = await kunjunganTagihan(ids.penjamin[1], [['TINDAKAN', 750_000]], { jenis: 'RJ' });
  const e0 = await call('sa', 'POST', '/tpa/eligibilitas', { pasien_id: kt.pasienId, penjamin_id: ids.penjamin[1], jenis_layanan: 'RJ', no_peserta: 'M-9' });
  assert.equal(e0.status, 422, 'TPA manual wajib isi hasil cek');
  const e1 = await call('sa', 'POST', '/tpa/eligibilitas', { pasien_id: kt.pasienId, penjamin_id: ids.penjamin[1], jenis_layanan: 'RJ', no_peserta: 'M-9', manual: { eligible: true, ref_tpa: 'PORTAL-1' } });
  assert.equal(e1.json.data.sumber, 'MANUAL');
  const ks = (await call('sa', 'POST', '/tpa/kasus', { kunjungan_id: kt.kid, no_peserta: 'M-9' })).json.data;
  assert.equal(ks.mode, 'MANUAL');
  const f = await call('sa', 'POST', `/tpa/kasus/${ks.id}/final`, {});
  assert.equal(f.status, 200, JSON.stringify(f.json));
  assert.equal(f.json.data.manual, true);
  // Tanpa kontrak aktif: seluruh biaya diasumsikan ditanggung (dengan peringatan).
  const trx = await queryOne('SELECT id, nilai_diajukan, rincian FROM tpa_transaksi WHERE kasus_id = ?', [ks.id]);
  assert.equal(Number(trx.nilai_diajukan), 750_000);
  assert.equal((await call('sa', 'POST', `/tpa/transaksi/${trx.id}/cek-status`)).status, 409);
  assert.equal((await call('sa', 'POST', `/tpa/transaksi/${trx.id}/keputusan`, { status: 'DISETUJUI', nilai_disetujui: 700_000 })).status, 422, 'No. LOG wajib');
  assert.equal((await call('sa', 'POST', `/tpa/transaksi/${trx.id}/keputusan`, { status: 'DITOLAK' })).status, 422, 'alasan tolak wajib');
  const kp = await call('sa', 'POST', `/tpa/transaksi/${trx.id}/keputusan`, { status: 'DISETUJUI', nilai_disetujui: 700_000, ref_tpa: 'LOG-778' });
  assert.equal(kp.status, 200, JSON.stringify(kp.json));
  assert.equal(kp.json.data.status, 'DISETUJUI_SEBAGIAN');
  assert.equal((await call('sa', 'POST', `/tpa/transaksi/${trx.id}/keputusan`, { status: 'DISETUJUI', nilai_disetujui: 700_000, ref_tpa: 'LOG-778' })).status, 409);
  const k = await queryOne('SELECT status, nilai_final, ref_final_tpa FROM tpa_kasus WHERE id = ?', [ks.id]);
  assert.deepEqual([k.status, Number(k.nilai_final), k.ref_final_tpa], ['FINAL_DISETUJUI', 700_000, 'LOG-778']);
  const wl = await call('sa', 'GET', `/tpa/kasus?aktif=false&q=${encodeURIComponent(`UJITPA-${T}`)}`);
  const wlAktif = await call('sa', 'GET', `/tpa/kasus?q=${encodeURIComponent(`UJITPA-${T}`)}`);
  assert.equal(wlAktif.json.data.length, 1, 'bawaan: kasus berjalan saja (klaim diterima & batal disembunyikan)');
  assert.equal(wl.json.data.length, 3);
  assert.equal(wl.json.meta.total, 3);
  const lg = await call('sa', 'GET', `/tpa/transaksi?tpa_id=${m.json.data.id}`);
  assert.equal(lg.json.data.length, 1);
  assert.equal((await call('sa', 'GET', '/tpa/kasus/999999999')).status, 404);
  assert.equal((await call('sa', 'DELETE', `/tpa/mitra/${m.json.data.id}`)).status, 409, 'kasus berjalan → tidak bisa dihapus');
});
