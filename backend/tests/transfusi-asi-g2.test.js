/**
 * Uji N3-14 (paket G2): TRANSFUSI CLOSED-LOOP DI SAMPING PASIEN & ASI PERAH (migrasi 748).
 *
 *  1. Aturan murni: pencocokan gelang/kantong (nomor internal & DIN ISBT 128), periksaBedside (pasien salah,
 *     golongan tidak kompatibel, kedaluwarsa, crossmatch inkompatibel/bersyarat/kedaluwarsa, batas waktu
 *     serah, TTV pra), jadwal observasi, tanda reaksi; ASI: kedaluwarsa awal & perpindahan (larang beku
 *     ulang), pemeriksaan pemberian (bayi salah, beku, volume).
 *  2. E2E (DB uji): permintaan → crossmatch → serah → pindai salah (tercatat) → petugas kedua sama /
 *     password salah / tanpa izin ditolak → mulai lama ditolak → mulai lewat verifikasi → observasi &
 *     reaksi; batas waktu serah; aturan (403/422); ASI: pasangan, label, simpan, larang beku ulang,
 *     pemberian bayi salah ditolak & tercatat, pemberian benar, pemusnahan; 403/404/409/422.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/transfusi-asi-g2.test.js
 * Bagian E2E dilewati bila DB uji tidak tersedia atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { cocokGelang, cocokKantong, dinIsbt128, periksaBedside, jadwalObservasi, tandaReaksi } from '../src/modules/bank-darah/bedside.rules.js';
import { kedaluwarsaAwal, hitungPindah, periksaPemberian, cocokGelangBayi } from '../src/modules/kia/asi.rules.js';

process.env.NODE_ENV = 'test';

// =============================================================================
// 1. ATURAN MURNI
// =============================================================================
const SEKARANG = new Date('2026-11-17T10:00:00');
const dasar = () => ({
  scanGelang: '00012345',
  scanKantong: 'PMI-2611-0001',
  tahap: 'MULAI',
  pasien: { no_rm: '00012345', golongan_darah: 'A', rhesus: '+' },
  kunjungan: { no_registrasi: 'RI-20261117-0001' },
  permintaan: { golongan_pasien: 'A', rhesus_pasien: '+', komponen_jenis: 'SEL_DARAH_MERAH', perlu_crossmatch: 1 },
  transfusi: { status: 'DISERAHKAN', diserahkan_at: '2026-11-17 09:50:00', persetujuan_dpjp: 0, permintaan_id: 7 },
  kantong: { no_kantong: 'PMI-2611-0001', golongan: 'O', rhesus: '+', tgl_kedaluwarsa: '2026-12-01', status: 'TERPAKAI', permintaan_id: 7, lolos_imltd: 1 },
  crossmatch: { hasil: 'KOMPATIBEL', diperiksa_at: '2026-11-17 08:00:00' },
  adaTtvPra: true,
  aturan: { batas_mulai_menit: 30, batas_crossmatch_jam: 72 },
  sekarang: SEKARANG,
});
const gagal = (h) => h.pemeriksaan.filter((c) => !c.ok).map((c) => c.kode);

test('Pencocokan gelang & label kantong (internal, ISBT 128 DIN)', () => {
  assert.ok(cocokGelang('12345', { no_rm: '00012345' }), 'nol di depan diabaikan untuk No. RM angka');
  assert.ok(cocokGelang('ri-20261117-0001', { no_rm: null, no_registrasi: 'RI-20261117-0001' }));
  assert.ok(!cocokGelang('00012346', { no_rm: '00012345' }));
  assert.ok(!cocokGelang('', { no_rm: '00012345' }));
  assert.ok(cocokKantong(' pmi-2611-0001 ', 'PMI-2611-0001'));
  assert.ok(!cocokKantong('PMI-2611-0002', 'PMI-2611-0001'));
  assert.equal(dinIsbt128('=A99992612345600'), 'A999926123456');
  assert.equal(dinIsbt128('A9999 26 123456'), 'A999926123456');
  assert.equal(dinIsbt128('PMI-2611-0001'), null);
  assert.ok(cocokKantong('=A99992612345600', 'A999926123456'), 'DIN dengan data identifier & flag = nomor kantong DIN');
  assert.ok(!cocokKantong('=A99992612345700', 'A999926123456'));
});

test('periksaBedside: semua cocok → lolos; setiap ketidakcocokan memblokir', () => {
  const ok = periksaBedside(dasar());
  assert.equal(ok.lolos, true, JSON.stringify(ok.pemeriksaan));
  assert.equal(ok.alasan, null);

  assert.deepEqual(gagal(periksaBedside({ ...dasar(), scanGelang: '00099999' })), ['PASIEN'], 'pasien salah');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), scanKantong: 'PMI-2611-0002' })), ['KANTONG'], 'kantong salah');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), kantong: { ...dasar().kantong, golongan: 'B' } })), ['GOLONGAN'], 'golongan tidak kompatibel');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), kantong: { ...dasar().kantong, rhesus: '+' }, permintaan: { ...dasar().permintaan, rhesus_pasien: '-' }, pasien: { ...dasar().pasien, rhesus: '-' } })), ['GOLONGAN'], 'Rh(−) menerima Rh(+)');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), pasien: { ...dasar().pasien, golongan_darah: 'B' } })), ['GOLONGAN'], 'data pasien ≠ hasil BDRS');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), pasien: { ...dasar().pasien, golongan_darah: '-', rhesus: '?' } })), [], 'golongan pasien belum diketahui di master tidak memblokir');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), kantong: { ...dasar().kantong, tgl_kedaluwarsa: '2026-11-16' } })), ['KEDALUWARSA']);
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), kantong: { ...dasar().kantong, lolos_imltd: 0 } })), ['IMLTD']);
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), crossmatch: { hasil: 'INKOMPATIBEL', diperiksa_at: '2026-11-17 08:00:00' } })), ['CROSSMATCH']);
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), crossmatch: { hasil: 'BERSYARAT', diperiksa_at: '2026-11-17 08:00:00' } })), ['CROSSMATCH'], 'bersyarat tanpa DPJP');
  const bersyarat = periksaBedside({ ...dasar(), crossmatch: { hasil: 'BERSYARAT', diperiksa_at: '2026-11-17 08:00:00' }, transfusi: { ...dasar().transfusi, persetujuan_dpjp: 1 } });
  assert.equal(bersyarat.lolos, true);
  assert.ok(bersyarat.peringatan.length > 0);
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), crossmatch: { hasil: 'KOMPATIBEL', diperiksa_at: '2026-11-13 08:00:00' } })), ['CROSSMATCH'], 'crossmatch > 72 jam');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), crossmatch: null })), ['CROSSMATCH']);
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), crossmatch: null, permintaan: { ...dasar().permintaan, komponen_jenis: 'PLASMA', perlu_crossmatch: 0 }, kantong: { ...dasar().kantong, golongan: 'AB' } })), [], 'FFP tanpa crossmatch, plasma AB untuk pasien A');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), transfusi: { ...dasar().transfusi, diserahkan_at: '2026-11-17 09:00:00' } })), ['WAKTU_SERAH'], '> 30 menit sejak diserahkan');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), transfusi: { ...dasar().transfusi, diserahkan_at: '2026-11-17 09:00:00' }, aturan: { batas_mulai_menit: null, batas_crossmatch_jam: null } })), [], 'batas waktu dimatikan');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), adaTtvPra: false })), ['TTV_PRA']);
  assert.ok(!periksaBedside({ ...dasar(), adaTtvPra: false, tahap: 'CEK' }).pemeriksaan.some((c) => c.kode === 'TTV_PRA'), 'tahap CEK tidak mewajibkan TTV pra');
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), transfusi: { ...dasar().transfusi, status: 'BERLANGSUNG' } })), ['PENYERAHAN']);
  assert.deepEqual(gagal(periksaBedside({ ...dasar(), kantong: { ...dasar().kantong, permintaan_id: 8 } })), ['PENYERAHAN']);
});

test('Jadwal observasi & tanda reaksi', () => {
  const aturan = { interval_obs_menit: 60, maks_durasi_jam: 4 };
  const t = { status: 'BERLANGSUNG', mulai_at: '2026-11-17 08:00:00', selesai_at: null };
  const obs = [{ fase: 'PRA', waktu: '2026-11-17 07:55:00' }, { fase: '15_MENIT', waktu: '2026-11-17 08:16:00' }];
  const j = jadwalObservasi(t, obs, aturan, new Date('2026-11-17T10:10:00'));
  assert.deepEqual(j.jadwal.map((x) => `${x.fase}:${x.status}`), ['PRA:SELESAI', '15_MENIT:SELESAI', 'SELAMA:TERLAMBAT', 'SELAMA:TERLAMBAT', 'SELAMA:BELUM']);
  assert.equal(j.melewati_durasi, false);
  assert.equal(jadwalObservasi(t, obs, aturan, new Date('2026-11-17T12:30:00')).melewati_durasi, true, 'lebih dari 4 jam');
  assert.deepEqual(jadwalObservasi({ status: 'DISERAHKAN', mulai_at: null, selesai_at: null }, [], aturan).jadwal.map((x) => x.status), ['BELUM']);

  const pra = { suhu: 36.8, sistolik: 120, nadi: 80 };
  assert.deepEqual(tandaReaksi(pra, { suhu: 38.4, sistolik: 85, nadi: 115, respirasi: 32 }).length, 4);
  assert.deepEqual(tandaReaksi(pra, { suhu: 37.2, sistolik: 118, nadi: 88 }), []);
});

test('ASI: kedaluwarsa per kondisi & larangan beku ulang', () => {
  const aturan = { SUHU_RUANG: { batas_jam: 4 }, KULKAS: { batas_jam: 96 }, FREEZER: { batas_jam: 4320 }, DICAIRKAN: { batas_jam: 24 }, DICAIRKAN_SUHU_RUANG: { batas_jam: 2 } };
  const perah = '2026-11-17 06:00:00';
  const e = (o) => o.kedaluwarsa.getTime();
  assert.equal(e(kedaluwarsaAwal({ kondisi: 'SUHU_RUANG', waktuPerah: perah, aturan })), new Date('2026-11-17T10:00:00').getTime());
  assert.equal(e(kedaluwarsaAwal({ kondisi: 'KULKAS', waktuPerah: perah, aturan })), new Date('2026-11-21T06:00:00').getTime());
  assert.equal(kedaluwarsaAwal({ kondisi: 'DICAIRKAN', waktuPerah: perah, aturan }).ok, false);

  // suhu ruang → kulkas (dari waktu perah), kulkas → freezer, freezer → cair 24 jam
  const k1 = hitungPindah({ dari: 'SUHU_RUANG', ke: 'KULKAS', waktu: '2026-11-17 08:00:00', waktuPerah: perah, kedaluwarsaLama: '2026-11-17 10:00:00', pernahBeku: false, aturan });
  assert.equal(e(k1), new Date('2026-11-21T06:00:00').getTime());
  const telat = hitungPindah({ dari: 'SUHU_RUANG', ke: 'KULKAS', waktu: '2026-11-17 11:00:00', waktuPerah: perah, kedaluwarsaLama: '2026-11-17 10:00:00', pernahBeku: false, aturan });
  assert.equal(telat.ok, false, 'sudah kedaluwarsa di suhu ruang');
  const beku = hitungPindah({ dari: 'KULKAS', ke: 'FREEZER', waktu: '2026-11-18 06:00:00', waktuPerah: perah, kedaluwarsaLama: '2026-11-21 06:00:00', pernahBeku: false, aturan });
  assert.ok(beku.ok && beku.pernahBeku);
  const cair = hitungPindah({ dari: 'FREEZER', ke: 'DICAIRKAN', waktu: '2026-12-01 06:00:00', waktuPerah: perah, kedaluwarsaLama: beku.kedaluwarsa, pernahBeku: true, aturan });
  assert.equal(e(cair), new Date('2026-12-02T06:00:00').getTime());
  assert.equal(cair.waktuCair.getTime(), new Date('2026-12-01T06:00:00').getTime());
  const ruang = hitungPindah({ dari: 'DICAIRKAN', ke: 'DICAIRKAN_SUHU_RUANG', waktu: '2026-12-01 10:00:00', waktuPerah: perah, kedaluwarsaLama: cair.kedaluwarsa, pernahBeku: true, aturan });
  assert.equal(e(ruang), new Date('2026-12-01T12:00:00').getTime());
  // tidak boleh beku ulang / kembali ke suhu ruang segar
  assert.match(hitungPindah({ dari: 'DICAIRKAN', ke: 'FREEZER', waktu: '2026-12-01 07:00:00', waktuPerah: perah, kedaluwarsaLama: cair.kedaluwarsa, pernahBeku: true, aturan }).pesan, /dibekukan ulang/);
  assert.equal(hitungPindah({ dari: 'KULKAS', ke: 'SUHU_RUANG', waktu: '2026-11-17 07:00:00', waktuPerah: perah, kedaluwarsaLama: '2026-11-21 06:00:00', pernahBeku: false, aturan }).ok, false);
});

test('ASI: pemeriksaan pemberian (bayi–ibu, beku, volume, kedaluwarsa)', () => {
  const bayi = { id: 10, no_rm: '00077777' };
  const kantong = { bayi_pasien_id: 10, status: 'TERSIMPAN', sisa_ml: 60, kondisi: 'KULKAS', kedaluwarsa_at: '2026-11-20 06:00:00' };
  const waktu = '2026-11-17 10:00:00';
  assert.ok(cocokGelangBayi('77777', { no_rm: '00077777' }));
  assert.equal(periksaPemberian({ scanGelang: '00077777', bayi, kunjunganBayi: null, kantong, volume: 30, waktu }).ok, true);
  assert.match(periksaPemberian({ scanGelang: '00077778', bayi, kunjunganBayi: null, kantong, volume: 30, waktu }).pesan, /bukan milik bayi/);
  assert.match(periksaPemberian({ scanGelang: '00077777', bayi, kunjunganBayi: null, kantong: { ...kantong, bayi_pasien_id: 11 }, volume: 30, waktu }).pesan, /BUKAN milik ibu/);
  assert.match(periksaPemberian({ scanGelang: '00077777', bayi, kunjunganBayi: null, kantong: { ...kantong, kondisi: 'FREEZER' }, volume: 30, waktu }).pesan, /beku/);
  assert.match(periksaPemberian({ scanGelang: '00077777', bayi, kunjunganBayi: null, kantong, volume: 61, waktu }).pesan, /melebihi/);
  assert.match(periksaPemberian({ scanGelang: '00077777', bayi, kunjunganBayi: null, kantong, volume: 30, waktu: '2026-11-21 06:00:00' }).pesan, /KEDALUWARSA/);
});

// =============================================================================
// 2. E2E (DB uji)
// =============================================================================
let dbOk = false;
let pool;
let query;
let queryOne;
let env;
try {
  ({ pool, query, queryOne } = await import('../src/db/pool.js'));
  ({ env } = await import('../src/config/env.js'));
  await query('SELECT 1 FROM darah_bedside_aturan LIMIT 1');
  await query('SELECT 1 FROM asi_kantong LIMIT 1');
  dbOk = Number(env.DB_PORT) !== 3306;
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji (dengan migrasi 748) tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], pasien: [], kunjungan: [], permintaan: [], unit: null, aturan: null };
const cookies = {};
const PASS = 'UjiG2-Transfusi!9';
let server;
let base;

after(async () => {
  if (dbOk) {
    const del = (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    if (ids.aturan) await del('UPDATE darah_bedside_aturan SET wajib_verifikasi = ?, batas_mulai_menit = ?, batas_crossmatch_jam = ?, maks_durasi_jam = ?, interval_obs_menit = ?, updated_by = NULL WHERE id = 1', [ids.aturan.wajib_verifikasi, ids.aturan.batas_mulai_menit, ids.aturan.batas_crossmatch_jam, ids.aturan.maks_durasi_jam, ids.aturan.interval_obs_menit]);
    if (ids.pasien.length) {
      await del('DELETE FROM asi_pindai_log WHERE bayi_pasien_id IN (?)', [ids.pasien]);
      await del('DELETE r FROM asi_kantong_riwayat r JOIN asi_kantong a ON a.id = r.kantong_id WHERE a.bayi_pasien_id IN (?)', [ids.pasien]);
      await del('DELETE FROM asi_kantong WHERE bayi_pasien_id IN (?)', [ids.pasien]);
      await del('DELETE FROM asi_pasangan WHERE bayi_pasien_id IN (?)', [ids.pasien]);
    }
    if (ids.permintaan.length) {
      await del('DELETE v FROM darah_bedside_verifikasi v JOIN darah_transfusi t ON t.id = v.transfusi_id WHERE t.permintaan_id IN (?)', [ids.permintaan]);
      await del('DELETE o FROM darah_transfusi_obs o JOIN darah_transfusi t ON t.id = o.transfusi_id WHERE t.permintaan_id IN (?)', [ids.permintaan]);
      await del('DELETE FROM darah_transfusi WHERE permintaan_id IN (?)', [ids.permintaan]);
      await del('DELETE FROM darah_crossmatch WHERE permintaan_id IN (?)', [ids.permintaan]);
    }
    await del('DELETE FROM darah_kantong WHERE no_kantong LIKE ?', [`G2T${T}%`]);
    if (ids.permintaan.length) await del('DELETE FROM darah_permintaan WHERE id IN (?)', [ids.permintaan]);
    if (ids.kunjungan.length) {
      await del('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [ids.kunjungan]);
      await del('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await del('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await del('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await del('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
    }
    if (ids.pasien.length) {
      await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.pasien]);
      await del('UPDATE pasien SET ibu_pasien_id = NULL WHERE id IN (?)', [ids.pasien]);
      await del('DELETE FROM pasien WHERE id IN (?)', [[...ids.pasien].reverse()]);
    }
    if (ids.pengguna.length) {
      await del('DELETE FROM sesi WHERE pengguna_id IN (?)', [ids.pengguna]);
      await del('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await del('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    if (ids.unit) await del('DELETE FROM unit WHERE id = ?', [ids.unit]);
  }
  server?.close();
  await pool?.end();
});

async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJG2T_${kode}_${T}`, `Uji G2 ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, peranId) {
  const { hashPassword } = await import('../src/modules/auth/auth.service.js');
  const username = `ujg2t.${nama}.${T}`.toLowerCase();
  const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [username, `Uji ${nama}`, await hashPassword(PASS), peranId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return { id: r.insertId, username };
}
async function buatPasien(nama, jk, extra = {}) {
  const r = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, ibu_pasien_id) VALUES (?, ?, ?, '2026-11-15', ?)", [`G2${T}${ids.pasien.length}`, nama, jk, extra.ibu ?? null]);
  ids.pasien.push(r.insertId);
  return queryOne('SELECT id, no_rm FROM pasien WHERE id = ?', [r.insertId]);
}
async function buatKunjungan(pasienId) {
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const r = await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RI', ?, ?, 'DILAYANI', NOW())", [`G2T-${T}-${ids.kunjungan.length}`, pasienId, ids.unit, pj.id]);
  ids.kunjungan.push(r.insertId);
  return r.insertId;
}

const api = (siapa, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
const okData = (r, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.json));
  return r.json.data;
};

let siap = null;
function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    ids.aturan = await queryOne('SELECT * FROM darah_bedside_aturan WHERE id = 1');
    await query('UPDATE darah_bedside_aturan SET wajib_verifikasi = 1, batas_mulai_menit = 30, batas_crossmatch_jam = 72, maks_durasi_jam = 4, interval_obs_menit = 60 WHERE id = 1');
    ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'RAWAT_INAP')", [`G2T${T}`, `Ruang Uji G2 ${T}`])).insertId;
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    const PERAWAT = ['transfusi.lihat', 'transfusi.verifikasi', 'darah.minta', 'darah.lihat', 'asi.lihat', 'asi.catat', 'rme.lihat'];
    const pr = await buatPeran('PRW', PERAWAT);
    ids.p1 = await buatPengguna('ns1', pr);
    ids.p2 = await buatPengguna('ns2', pr);
    ids.p3 = await buatPengguna('tanpa', await buatPeran('TANPA', ['darah.minta', 'darah.lihat', 'rme.lihat']));
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

test('E2E transfusi: pindai salah tercatat, double-check, mulai lewat verifikasi, observasi & reaksi', opts, async () => {
  await persiapan();
  const pasien = await buatPasien('PASIEN UJI G2 TRANSFUSI', 'P');
  const kid = await buatKunjungan(pasien.id);
  const prc = await queryOne("SELECT id FROM darah_komponen WHERE kode = 'PRC'");
  const exp = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  okData(await api('sa', 'POST', '/bank-darah/kantong/terima', {
    sumber: 'UTD Uji', kantong: [
      { no_kantong: `G2T${T}A`, komponen_id: prc.id, golongan: 'A', rhesus: '+', volume_ml: 250, tgl_kedaluwarsa: exp, lolos_imltd: true },
      { no_kantong: `G2T${T}B`, komponen_id: prc.id, golongan: 'O', rhesus: '+', volume_ml: 250, tgl_kedaluwarsa: exp, lolos_imltd: true },
    ],
  }), 201);
  const kA = (await queryOne('SELECT id FROM darah_kantong WHERE no_kantong = ?', [`G2T${T}A`])).id;
  const kB = (await queryOne('SELECT id FROM darah_kantong WHERE no_kantong = ?', [`G2T${T}B`])).id;
  const p = okData(await api('sa', 'POST', '/bank-darah/permintaan', { kunjungan_id: kid, komponen_id: prc.id, jumlah_kantong: 2, indikasi: 'Uji G2 anemia' }), 201);
  ids.permintaan.push(p.id);
  okData(await api('sa', 'POST', `/bank-darah/permintaan/${p.id}/golongan`, { golongan: 'A', rhesus: '+' }));
  for (const k of [kA, kB]) okData(await api('sa', 'POST', `/bank-darah/permintaan/${p.id}/crossmatch`, { kantong_id: k, mayor: 'NEGATIF', minor: 'NEGATIF', autokontrol: 'NEGATIF' }), 201);
  const s = okData(await api('sa', 'POST', `/bank-darah/permintaan/${p.id}/serah`, { kantong_id: kA, penerima: 'Ns. Uji' }), 201);
  const tA = s.transfusi.find((x) => x.kantong_id === kA).id;
  const BS = '/bank-darah/samping-pasien';

  // --- izin & validasi ---
  assert.equal((await api('tanpa', 'GET', `${BS}/worklist`)).status, 403);
  assert.equal((await api('ns1', 'GET', `${BS}/transfusi/999999999`)).status, 404);
  assert.equal((await api('ns1', 'POST', `${BS}/transfusi/${tA}/cek`, { scan_gelang: '', scan_kantong: '' })).status, 422);
  const wl = okData(await api('ns1', 'GET', `${BS}/worklist`));
  assert.ok(wl.some((r) => r.id === tA));
  const cari = okData(await api('ns1', 'GET', `${BS}/cari?scan=${encodeURIComponent(pasien.no_rm)}`));
  assert.deepEqual(cari.map((r) => r.id), [tA]);

  // --- pindai salah: pasien salah & kantong salah → tidak lolos, tercatat ---
  const c1 = okData(await api('ns1', 'POST', `${BS}/transfusi/${tA}/cek`, { scan_gelang: 'RM-LAIN', scan_kantong: `G2T${T}A` }));
  assert.equal(c1.lolos, false);
  assert.equal(c1.pemeriksaan.find((c) => c.kode === 'PASIEN').ok, false);
  const c2 = okData(await api('ns1', 'POST', `${BS}/transfusi/${tA}/cek`, { scan_gelang: pasien.no_rm, scan_kantong: `G2T${T}B` }));
  assert.equal(c2.pemeriksaan.find((c) => c.kode === 'KANTONG').ok, false);
  const c3 = okData(await api('ns1', 'POST', `${BS}/transfusi/${tA}/cek`, { scan_gelang: pasien.no_rm, scan_kantong: `G2T${T}A`, metode: 'KETIK' }));
  assert.equal(c3.lolos, true, JSON.stringify(c3.pemeriksaan));
  const logCek = await query('SELECT hasil FROM darah_bedside_verifikasi WHERE transfusi_id = ? ORDER BY id', [tA]);
  assert.deepEqual(logCek.map((r) => r.hasil), ['GAGAL', 'GAGAL', 'LOLOS']);

  const mulai = (body) => api('ns1', 'POST', `${BS}/transfusi/${tA}/mulai`, { scan_gelang: pasien.no_rm, scan_kantong: `G2T${T}A`, petugas2_username: ids.p2.username, petugas2_password: PASS, ...body });

  // --- TTV pra belum ada → ditolak ---
  let r = await mulai({});
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'VERIFIKASI_GAGAL');
  assert.equal(r.json.error.details.pemeriksaan.find((c) => c.kode === 'TTV_PRA').ok, false);
  okData(await api('ns1', 'POST', `/bank-darah/transfusi/${tA}/observasi`, { fase: 'PRA', sistolik: 118, diastolik: 76, nadi: 84, suhu: 36.7, respirasi: 18 }), 201);

  // --- petugas kedua = pelaksana / password salah / tanpa izin → ditolak ---
  r = await mulai({ petugas2_username: ids.p1.username });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /berbeda/);
  r = await mulai({ petugas2_password: 'salah-sekali' });
  assert.equal(r.status, 409);
  assert.equal((await queryOne('SELECT gagal_login FROM pengguna WHERE id = ?', [ids.p2.id])).gagal_login, 1, 'salah password petugas kedua dihitung (kebijakan kunci akun)');
  r = await mulai({ petugas2_username: ids.p3.username });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /tidak berwenang/);
  // --- gelang salah saat mulai → ditolak walau petugas kedua benar ---
  r = await mulai({ scan_gelang: 'RM-LAIN' });
  assert.equal(r.status, 409);
  // --- jalur lama ditolak selama verifikasi diwajibkan ---
  assert.equal((await api('ns1', 'POST', `/bank-darah/transfusi/${tA}/mulai`)).status, 409);
  assert.equal((await queryOne('SELECT status FROM darah_transfusi WHERE id = ?', [tA])).status, 'DISERAHKAN');

  // --- semua benar → BERLANGSUNG ---
  const m = okData(await mulai({}));
  assert.equal(m.lolos, true);
  const tf = await queryOne('SELECT status, verifikasi_id, pelaksana_by, pemeriksa2_by FROM darah_transfusi WHERE id = ?', [tA]);
  assert.equal(tf.status, 'BERLANGSUNG');
  assert.equal(tf.pelaksana_by, ids.p1.id);
  assert.equal(tf.pemeriksa2_by, ids.p2.id);
  assert.ok(tf.verifikasi_id);
  assert.equal((await queryOne('SELECT gagal_login FROM pengguna WHERE id = ?', [ids.p2.id])).gagal_login, 0, 'berhasil → hitungan gagal direset');
  assert.equal((await mulai({})).status, 409, 'tidak bisa dimulai dua kali');
  const gagalLog = await queryOne("SELECT COUNT(*) AS n FROM darah_bedside_verifikasi WHERE transfusi_id = ? AND tahap = 'MULAI' AND hasil = 'GAGAL'", [tA]);
  assert.ok(Number(gagalLog.n) >= 5);

  // --- monitoring: 15 menit demam → tanda reaksi → hentikan & lapor lewat endpoint bank darah ---
  okData(await api('ns1', 'POST', `/bank-darah/transfusi/${tA}/observasi`, { fase: '15_MENIT', sistolik: 116, diastolik: 74, nadi: 96, suhu: 38.3 }), 201);
  let d = okData(await api('ns1', 'GET', `${BS}/transfusi/${tA}`));
  assert.ok(d.observasi.find((o) => o.fase === '15_MENIT').tanda_reaksi.some((x) => /Demam/.test(x)));
  assert.equal(d.jadwal[0].status, 'SELESAI');
  assert.equal(d.pemeriksa2_nama, 'Uji ns2');
  okData(await api('ns1', 'POST', `/bank-darah/transfusi/${tA}/reaksi`, { jenis: 'Febris non-hemolitik', gejala: 'Demam 38,3 °C', hentikan: true, volume_masuk_ml: 60 }));
  d = okData(await api('ns1', 'GET', `${BS}/transfusi/${tA}`));
  assert.equal(d.status, 'DIHENTIKAN');
  assert.equal(d.reaksi, true);

  // --- kantong kedua: lewat batas 30 menit sejak diserahkan → ditolak ---
  const s2 = okData(await api('sa', 'POST', `/bank-darah/permintaan/${p.id}/serah`, { kantong_id: kB, penerima: 'Ns. Uji' }), 201);
  const tB = s2.transfusi.find((x) => x.kantong_id === kB).id;
  await query('UPDATE darah_transfusi SET diserahkan_at = NOW() - INTERVAL 2 HOUR WHERE id = ?', [tB]);
  const c4 = okData(await api('ns1', 'POST', `${BS}/transfusi/${tB}/cek`, { scan_gelang: pasien.no_rm, scan_kantong: `G2T${T}B` }));
  assert.deepEqual(c4.pemeriksaan.filter((c) => !c.ok).map((c) => c.kode), ['WAKTU_SERAH']);

  // --- aturan: perawat 403, admin 422/200 ---
  assert.equal((await api('ns1', 'PUT', `${BS}/aturan`, { wajib_verifikasi: true, maks_durasi_jam: 4, interval_obs_menit: 60 })).status, 403);
  assert.equal((await api('sa', 'PUT', `${BS}/aturan`, { wajib_verifikasi: true, maks_durasi_jam: 20, interval_obs_menit: 5 })).status, 422);
  const at = okData(await api('sa', 'PUT', `${BS}/aturan`, { wajib_verifikasi: true, batas_mulai_menit: null, batas_crossmatch_jam: 72, maks_durasi_jam: 4, interval_obs_menit: 30 }));
  assert.equal(at.batas_mulai_menit, null);
  const c5 = okData(await api('ns1', 'POST', `${BS}/transfusi/${tB}/cek`, { scan_gelang: pasien.no_rm, scan_kantong: `G2T${T}B` }));
  assert.equal(c5.lolos, true, 'batas waktu dimatikan → lolos');
});

test('E2E ASI perah: pasangan, label, simpan, larang beku ulang, pemberian bayi salah ditolak', opts, async () => {
  await persiapan();
  const ibu = await buatPasien('NY UJI G2 IBU', 'P');
  const ibu2 = await buatPasien('NY UJI G2 IBU DUA', 'P');
  const bayi = await buatPasien('BY NY UJI G2', 'L', { ibu: ibu.id });
  const bayi2 = await buatPasien('BY NY UJI G2 DUA', 'P', { ibu: ibu2.id });
  const bayi3 = await buatPasien('BY LUAR RS UJI G2', 'P');
  for (const b of [bayi, bayi2, bayi3]) await buatKunjungan(b.id);

  // --- izin ---
  assert.equal((await api('tanpa', 'GET', '/kia/asi/kantong')).status, 403);
  assert.equal((await api('ns1', 'PUT', '/kia/asi/aturan', { items: [{ kondisi: 'KULKAS', batas_jam: 48 }] })).status, 403);

  // --- pasangan ---
  assert.equal((await api('ns1', 'POST', '/kia/asi/kantong', { bayi_pasien_id: bayi.id, waktu_perah: new Date(Date.now() - 3600_000).toISOString(), volume_ml: 60, kondisi: 'KULKAS' })).status, 409, 'belum ada pasangan');
  const ps = okData(await api('ns1', 'POST', '/kia/asi/pasangan', { bayi_pasien_id: bayi.id, ibu_pasien_id: ibu.id }), 201);
  assert.equal(ps.sumber, 'DATA_KELAHIRAN');
  okData(await api('ns1', 'POST', '/kia/asi/pasangan', { bayi_pasien_id: bayi2.id, ibu_pasien_id: ibu2.id }), 201);
  assert.equal((await api('ns1', 'POST', '/kia/asi/pasangan', { bayi_pasien_id: bayi2.id, ibu_pasien_id: ibu.id })).status, 409, 'ibu menurut data kelahiran berbeda');
  assert.equal((await api('ns1', 'POST', '/kia/asi/pasangan', { bayi_pasien_id: bayi3.id, ibu_pasien_id: ibu.id })).status, 422, 'bayi luar RS wajib dasar verifikasi');
  assert.equal(okData(await api('ns1', 'POST', '/kia/asi/pasangan', { bayi_pasien_id: bayi3.id, ibu_pasien_id: ibu.id, dasar_verifikasi: 'Buku KIA no. 123/2026' }), 201).sumber, 'VERIFIKASI_MANUAL');

  // --- label: validasi, kedaluwarsa saat dicatat, sukses ---
  assert.equal((await api('ns1', 'POST', '/kia/asi/kantong', { bayi_pasien_id: bayi.id, volume_ml: 0, kondisi: 'KULKAS' })).status, 422);
  const lalu = (jam) => new Date(Date.now() - jam * 3600_000).toISOString();
  assert.equal((await api('ns1', 'POST', '/kia/asi/kantong', { bayi_pasien_id: bayi.id, waktu_perah: lalu(5), volume_ml: 50, kondisi: 'SUHU_RUANG' })).status, 409, 'sudah > 4 jam di suhu ruang');
  const k1 = okData(await api('ns1', 'POST', '/kia/asi/kantong', { bayi_pasien_id: bayi.id, waktu_perah: lalu(1), volume_ml: 60, kondisi: 'KULKAS', lokasi_simpan: 'Kulkas ASI Perina', suhu_c: 4 }), 201);
  assert.match(k1.no_label, /^ASI-\d{8}-\d{4}$/);
  const selisihJam = (new Date(k1.kedaluwarsa_at.replace(' ', 'T')) - new Date(k1.waktu_perah.replace(' ', 'T'))) / 3600_000;
  assert.equal(selisihJam, 96, 'kulkas 4 hari sejak diperah');
  const k2 = okData(await api('ns1', 'POST', '/kia/asi/kantong', { bayi_pasien_id: bayi.id, waktu_perah: lalu(2), volume_ml: 80, kondisi: 'KULKAS' }), 201);
  const kLain = okData(await api('ns1', 'POST', '/kia/asi/kantong', { bayi_pasien_id: bayi2.id, waktu_perah: lalu(1), volume_ml: 40, kondisi: 'KULKAS' }), 201);

  // --- simpan: beku → cair → beku ulang ditolak ---
  okData(await api('ns1', 'POST', `/kia/asi/kantong/${k2.id}/simpan`, { kondisi: 'FREEZER', lokasi_simpan: 'Freezer ASI', suhu_c: -20 }));
  const cair = okData(await api('ns1', 'POST', `/kia/asi/kantong/${k2.id}/simpan`, { kondisi: 'DICAIRKAN' }));
  assert.equal(cair.kondisi, 'DICAIRKAN');
  assert.equal(Number(cair.pernah_beku), 1);
  const rf = await api('ns1', 'POST', `/kia/asi/kantong/${k2.id}/simpan`, { kondisi: 'FREEZER' });
  assert.equal(rf.status, 409);
  assert.match(rf.json.error.message, /dibekukan ulang/);

  // --- pemberian ---
  assert.equal((await api('ns1', 'POST', '/kia/asi/beri', { bayi_pasien_id: bayi.id, scan_gelang: bayi.no_rm, scan_label: 'ASI-00000000-9999', volume_ml: 10 })).status, 404, 'label tidak dikenal');
  let r = await api('ns1', 'POST', '/kia/asi/beri', { bayi_pasien_id: bayi.id, scan_gelang: bayi.no_rm, scan_label: kLain.no_label, volume_ml: 10 });
  assert.equal(r.status, 409, 'ASI milik ibu lain');
  assert.match(r.json.error.message, /BUKAN milik ibu/);
  r = await api('ns1', 'POST', '/kia/asi/beri', { bayi_pasien_id: bayi.id, scan_gelang: bayi2.no_rm, scan_label: k1.no_label, volume_ml: 10 });
  assert.equal(r.status, 409, 'gelang bayi lain');
  r = await api('ns1', 'POST', '/kia/asi/beri', { bayi_pasien_id: bayi.id, scan_gelang: bayi.no_rm, scan_label: k1.no_label, volume_ml: 100 });
  assert.equal(r.status, 409, 'volume melebihi sisa');
  const b1 = okData(await api('ns1', 'POST', '/kia/asi/beri', { bayi_pasien_id: bayi.id, scan_gelang: bayi.no_rm, scan_label: k1.no_label.toLowerCase(), volume_ml: 25, rute: 'CANGKIR' }));
  assert.equal(b1.sisa_ml, 35);
  assert.equal(b1.status, 'TERSIMPAN');
  const b2 = okData(await api('ns1', 'POST', '/kia/asi/beri', { bayi_pasien_id: bayi.id, scan_gelang: bayi.no_rm, scan_label: k1.no_label, volume_ml: 20, dihangatkan: true }));
  assert.equal(b2.status, 'HABIS', 'sisa yang dihangatkan dibuang');
  assert.equal(b2.sisa_ml, 0);
  const log = await query('SELECT hasil FROM asi_pindai_log WHERE bayi_pasien_id = ? ORDER BY id', [bayi.id]);
  assert.deepEqual(log.map((x) => x.hasil), ['GAGAL', 'GAGAL', 'GAGAL', 'GAGAL', 'LOLOS', 'LOLOS']);
  assert.equal((await api('ns1', 'POST', '/kia/asi/beri', { bayi_pasien_id: bayi.id, scan_gelang: bayi.no_rm, scan_label: k1.no_label, volume_ml: 5 })).status, 409, 'kantong habis');

  // --- detail, daftar per bayi, pemusnahan ---
  const det = okData(await api('ns1', 'GET', `/kia/asi/kantong/${k1.id}`));
  assert.deepEqual(det.riwayat.map((x) => x.aksi), ['PERAH', 'BERI', 'BERI', 'BUANG']);
  const pb = okData(await api('ns1', 'GET', `/kia/asi/bayi/${bayi.id}`));
  assert.equal(pb.pasangan.ibu_pasien_id, ibu.id);
  assert.equal(pb.pemberian.length, 2);
  assert.equal((await api('ns1', 'POST', `/kia/asi/kantong/${k2.id}/buang`, { alasan: 'KEDALUWARSA' })).status, 409, 'belum kedaluwarsa');
  assert.equal((await api('ns1', 'POST', `/kia/asi/kantong/${k2.id}/buang`, { alasan: 'LAINNYA' })).status, 422, 'LAINNYA wajib catatan');
  assert.equal(okData(await api('ns1', 'POST', `/kia/asi/kantong/${k2.id}/buang`, { alasan: 'TERKONTAMINASI', catatan: 'Tutup botol terbuka' })).status, 'DIBUANG');
  await query('UPDATE asi_kantong SET kedaluwarsa_at = NOW() - INTERVAL 1 HOUR WHERE id = ?', [kLain.id]);
  const perlu = okData(await api('ns1', 'GET', '/kia/asi/kantong?status=PERLU_DIMUSNAHKAN'));
  assert.ok(perlu.some((x) => x.id === kLain.id));
  assert.equal(okData(await api('ns1', 'POST', `/kia/asi/kantong/${kLain.id}/buang`, { alasan: 'KEDALUWARSA' })).status, 'DIBUANG');
  assert.equal((await api('ns1', 'GET', '/kia/asi/kantong/999999999')).status, 404);

  // --- aturan (kelola) ---
  const pr = await buatPeran('KELOLA', ['asi.kelola']);
  await buatPengguna('kelola', pr);
  assert.equal((await api('kelola', 'PUT', '/kia/asi/aturan', { items: [{ kondisi: 'KULKAS', batas_jam: 0 }] })).status, 422);
  const awal = await queryOne("SELECT batas_jam, suhu_keterangan, sumber FROM asi_aturan_simpan WHERE kondisi = 'KULKAS'");
  const at = okData(await api('kelola', 'PUT', '/kia/asi/aturan', { items: [{ kondisi: 'KULKAS', batas_jam: 48, suhu_keterangan: '± 4 °C', sumber: 'Kebijakan NICU' }] }));
  assert.equal(at.find((x) => x.kondisi === 'KULKAS').batas_jam, 48);
  await query("UPDATE asi_aturan_simpan SET batas_jam = ?, suhu_keterangan = ?, sumber = ?, updated_by = NULL WHERE kondisi = 'KULKAS'", [awal.batas_jam, awal.suhu_keterangan, awal.sumber]);
});
