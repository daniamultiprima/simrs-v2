/**
 * Uji modul PEMULASARAAN JENAZAH.
 *   - Fungsi murni: transisi status, deteksi pulang meninggal, prasyarat serah terima, lama simpan.
 *   - E2E dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     register otomatis dari event kunjungan.selesai (meninggal), slot tunggal, layanan ditagihkan
 *     ke tagihan kunjungan, forensik menahan serah terima, jenazah tanpa identitas (tagihan terpisah).
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_int node --test tests/jenazah.test.js
 * Bagian E2E dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 280 belum dijalankan.
 * Data uji berawalan "TJNZ" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const svc = await import('../src/modules/jenazah/jenazah.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jenazah'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 280 tidak tersedia' };

// ---------------------------------------------------------------------------
// Fungsi murni
// ---------------------------------------------------------------------------
test('Transisi status jenazah sah & tidak sah', () => {
  assert.doesNotThrow(() => svc.assertTransisi('DITERIMA', 'DISIMPAN'));
  assert.doesNotThrow(() => svc.assertTransisi('DISIMPAN', 'DIPULASARA'));
  assert.doesNotThrow(() => svc.assertTransisi('DIPULASARA', 'DISIMPAN'));
  assert.doesNotThrow(() => svc.assertTransisi('DIPULASARA', 'DISERAHKAN'));
  assert.throws(() => svc.assertTransisi('DISERAHKAN', 'DISIMPAN'), /tidak bisa/);
  assert.throws(() => svc.assertTransisi('DISIMPAN', 'BATAL'), /tidak bisa/);
  assert.throws(() => svc.assertTransisi('BATAL', 'DITERIMA'), /tidak bisa/);
});

test('Deteksi pulang meninggal & asal register', () => {
  assert.equal(svc.isPulangMeninggal({ cara_pulang: 'MENINGGAL' }), true);
  assert.equal(svc.isPulangMeninggal({ keadaan_pulang: 'MENINGGAL_LEBIH_48' }), true);
  assert.equal(svc.isPulangMeninggal({ cara_pulang: 'ATAS_PERSETUJUAN', keadaan_pulang: 'SEMBUH' }), false);
  assert.equal(svc.asalDariJenis('RI'), 'RAWAT_INAP');
  assert.equal(svc.asalDariJenis('IGD'), 'IGD');
});

test('Prasyarat serah terima: forensik menahan, NIK 16 digit, jenazah tanpa identitas hanya ke instansi', () => {
  const dasar = { penerima_nama: 'Budi', penerima_hubungan: 'Anak' };
  assert.match(svc.cekSerahTerima({ forensik_status: 'DIMINTA', identitas_diketahui: 1 }, dasar), /forensik/);
  assert.equal(svc.cekSerahTerima({ forensik_status: 'SELESAI', identitas_diketahui: 1 }, dasar), null);
  assert.match(svc.cekSerahTerima({ forensik_status: 'TIDAK_ADA', identitas_diketahui: 1 }, { ...dasar, penerima_nik: '123' }), /16 digit/);
  assert.match(svc.cekSerahTerima({ forensik_status: 'TIDAK_ADA', identitas_diketahui: 1 }, { penerima_nama: 'X' }), /Hubungan/);
  assert.match(svc.cekSerahTerima({ forensik_status: 'TIDAK_ADA', identitas_diketahui: 0 }, dasar), /tanpa identitas/);
  assert.equal(svc.cekSerahTerima({ forensik_status: 'TIDAK_ADA', identitas_diketahui: 0 }, { penerima_nama: 'Aiptu Sigit', penerima_hubungan: 'Polsek Kota' }), null);
});

test('Lama simpan dihitung per hari (dibulatkan ke atas, minimal 1)', () => {
  assert.equal(svc.lamaSimpanHari(null), 0);
  assert.equal(svc.lamaSimpanHari('2026-11-01 08:00:00', '2026-11-01 09:00:00'), 1);
  assert.equal(svc.lamaSimpanHari('2026-11-01 08:00:00', '2026-11-03 09:00:00'), 3);
});

// ---------------------------------------------------------------------------
// E2E
// ---------------------------------------------------------------------------
let server;
let base;
let cookie;
const ids = { pasien: [], kunjungan: [], jenazah: [], tagihan: [], slot: [] };
const T = `TJNZ${Date.now().toString().slice(-7)}`;

after(async () => {
  if (dbOk) {
    try {
      const jz = ids.jenazah.length ? ids.jenazah : [0];
      const tg = (await query('SELECT DISTINCT tagihan_id FROM jenazah_layanan WHERE jenazah_id IN (?)', [jz])).map((r) => r.tagihan_id);
      const tAll = [...new Set([...tg, ...ids.tagihan, ...(await query('SELECT id FROM tagihan WHERE kunjungan_id IN (?)', [ids.kunjungan.length ? ids.kunjungan : [0]])).map((r) => r.id)])];
      await query('DELETE FROM jenazah_layanan WHERE jenazah_id IN (?)', [jz]);
      await query('DELETE FROM jenazah WHERE id IN (?)', [jz]);
      if (tAll.length) {
        await query('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [tAll]);
        await query('DELETE FROM tagihan WHERE id IN (?)', [tAll]);
      }
      if (ids.kunjungan.length) await query('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      if (ids.pasien.length) {
        await query('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.pasien]).catch(() => {});
        await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      }
      if (ids.slot.length) await query('DELETE FROM jenazah_slot WHERE id IN (?)', [ids.slot]);
      await query("DELETE FROM tarif_layanan WHERE layanan_id IN (SELECT id FROM layanan WHERE kode IN ('JNZ-MANDI','JNZ-KAFAN')) AND berlaku_mulai = '2000-01-01'");
    } catch (err) {
      console.error('[bersih jenazah]', err.message);
    }
  }
  server?.close();
  await pool.end();
});

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  for (const kode of ['JNZ-MANDI', 'JNZ-KAFAN']) {
    await query("INSERT IGNORE INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, berlaku_mulai) SELECT id, NULL, 150000, '2000-01-01' FROM layanan WHERE kode = ?", [kode]);
  }
  for (const n of [1, 2]) ids.slot.push((await query("INSERT INTO jenazah_slot (kode, nama) VALUES (?, 'Slot uji')", [`${T}-${n}`])).insertId);
}

const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

async function pasienMeninggal() {
  const unit = await queryOne("SELECT id FROM unit WHERE aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const p = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, agama) VALUES (?, 'ALM. UJI JENAZAH', 'L', '1950-01-01', 'ISLAM')", [`${T}${ids.pasien.length}`.slice(-12)]);
  ids.pasien.push(p.insertId);
  const k = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_selesai, cara_pulang, keadaan_pulang)
     VALUES (?, ?, 'IGD', ?, ?, 'SELESAI', NOW() - INTERVAL 2 HOUR, NOW() - INTERVAL 1 HOUR, 'MENINGGAL', 'MENINGGAL_KURANG_48')`,
    [`${T}-K${ids.kunjungan.length}`, p.insertId, unit.id, pj.id],
  );
  ids.kunjungan.push(k.insertId);
  return { pasienId: p.insertId, kunjunganId: k.insertId };
}

test('E2E: pasien meninggal → register otomatis → slot → layanan → forensik menahan serah terima', opts, async () => {
  await siapkan();
  const { kunjunganId } = await pasienMeninggal();
  const { emitEvent } = await import('../src/core/events.js');
  emitEvent('kunjungan.selesai', { kunjunganId, jenis: 'IGD' });
  let j = null;
  for (let i = 0; i < 40 && !j; i++) {
    await new Promise((r) => setTimeout(r, 50));
    j = await queryOne('SELECT * FROM jenazah WHERE kunjungan_id = ?', [kunjunganId]);
  }
  assert.ok(j, 'register otomatis terbentuk');
  ids.jenazah.push(j.id);
  assert.equal(j.status, 'DITERIMA');
  assert.equal(j.asal, 'IGD');
  assert.equal(j.penagihan, 'KUNJUNGAN');
  // Idempoten: event ganda tidak membuat register kedua.
  assert.equal(await svc.registerDariKunjungan(kunjunganId), j.id);

  let r = await api('POST', `/jenazah/${j.id}/simpan`, { slot_id: ids.slot[0] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DISIMPAN');

  // Slot sudah terisi → jenazah lain ditolak.
  const lain = await pasienMeninggal();
  const j2 = await svc.registerDariKunjungan(lain.kunjunganId);
  ids.jenazah.push(j2);
  r = await api('POST', `/jenazah/${j2}/simpan`, { slot_id: ids.slot[0] });
  assert.equal(r.status, 409);

  const papan = await api('GET', '/jenazah/papan');
  assert.equal(papan.json.data.find((s) => s.id === ids.slot[0]).jenazah_id, j.id);

  // Layanan pemulasaraan → masuk tagihan kunjungan.
  const mandi = await queryOne("SELECT id FROM layanan WHERE kode = 'JNZ-MANDI'");
  r = await api('POST', `/jenazah/${j.id}/layanan`, { layanan_id: mandi.id, qty: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.layanan.length, 1);
  const item = await queryOne("SELECT ti.harga, t.kunjungan_id FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE ti.ref_tipe = 'jenazah_layanan' AND ti.ref_id = ? AND ti.deleted_at IS NULL", [r.json.data.layanan[0].id]);
  assert.equal(Number(item.harga), 150000);
  assert.equal(Number(item.kunjungan_id), kunjunganId);
  // Layanan non-JNZ ditolak.
  const lainLay = await queryOne("SELECT id FROM layanan WHERE kode NOT LIKE 'JNZ-%' ORDER BY id LIMIT 1");
  if (lainLay) assert.equal((await api('POST', `/jenazah/${j.id}/layanan`, { layanan_id: lainLay.id })).status, 400);

  r = await api('POST', `/jenazah/${j.id}/pulasara`);
  assert.equal(r.json.data.status, 'DIPULASARA');

  r = await api('POST', `/jenazah/${j.id}/forensik`, { jenis: 'VISUM_LUAR', penyidik_instansi: 'Polres Uji', penyidik_no_surat: 'B/123/XI/2026', penyidik_tgl_surat: '2026-11-01' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const serah = { penerima_nama: 'Anak Almarhum', penerima_hubungan: 'Anak', penerima_nik: '3271010101010001', transportasi: 'AMBULANS_RS' };
  r = await api('POST', `/jenazah/${j.id}/serah`, serah);
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /forensik/);

  r = await api('POST', `/jenazah/${j.id}/forensik/selesai`, { catatan: 'VeR selesai' });
  assert.equal(r.json.data.forensik_status, 'SELESAI');
  r = await api('POST', `/jenazah/${j.id}/serah`, serah);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DISERAHKAN');
  assert.ok(r.json.data.keluar_slot_at);
  // Slot kosong kembali → jenazah kedua boleh masuk.
  r = await api('POST', `/jenazah/${j2}/simpan`, { slot_id: ids.slot[0] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // Setelah diserahkan tidak bisa diubah lagi.
  assert.equal((await api('POST', `/jenazah/${j.id}/pulasara`)).status, 409);
});

test('E2E: jenazah tanpa identitas (kiriman luar) → wajib ciri-ciri, tagihan terpisah, serah ke instansi', opts, async () => {
  await siapkan();
  let r = await api('POST', '/jenazah', { asal: 'KIRIMAN_LUAR', identitas_diketahui: false, asal_instansi: 'Polsek Uji' });
  assert.equal(r.status, 400);
  r = await api('POST', '/jenazah', { asal: 'KIRIMAN_LUAR', identitas_diketahui: false, jenis_kelamin: 'L', perkiraan_umur: '± 40 tahun', ciri_ciri: 'Tato naga lengan kanan, kaos biru', asal_instansi: 'Polsek Uji' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const j = r.json.data;
  ids.jenazah.push(j.id);
  assert.equal(j.penagihan, 'TERPISAH');
  assert.match(j.nama, /Tanpa identitas/);

  const kafan = await queryOne("SELECT id FROM layanan WHERE kode = 'JNZ-KAFAN'");
  r = await api('POST', `/jenazah/${j.id}/layanan`, { layanan_id: kafan.id, qty: 2 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const t = await queryOne('SELECT t.id, t.kunjungan_id, t.total FROM jenazah jz JOIN tagihan t ON t.id = jz.tagihan_id WHERE jz.id = ?', [j.id]);
  ids.tagihan.push(t.id);
  assert.equal(t.kunjungan_id, null);
  assert.equal(Number(t.total), 300000);

  // Hapus layanan → item tagihan ikut terhapus.
  r = await api('DELETE', `/jenazah/layanan/${r.json.data.layanan[0].id}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(Number((await queryOne('SELECT total FROM tagihan WHERE id = ?', [t.id])).total), 0);

  r = await api('POST', `/jenazah/${j.id}/serah`, { penerima_nama: 'Seseorang', penerima_hubungan: 'Teman' });
  assert.equal(r.status, 409);
  r = await api('POST', `/jenazah/${j.id}/serah`, { penerima_nama: 'Bripka Uji', penerima_hubungan: 'Polsek Uji (penyidik)' });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  const rekap = await api('GET', '/jenazah/rekap?dari=2000-01-01&sampai=2099-12-31');
  assert.ok(rekap.json.data.tanpa_identitas >= 1);
});
