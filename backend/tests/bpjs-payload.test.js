/**
 * Uji format payload bridging BPJS (VClaim 2.0, Antrean RS, Aplicares, Apotek Online, iCare)
 * & E-Klaim: setiap body keluar dibentuk dari data domain contoh lalu dicek bentuknya PERSIS
 * (nama field, nesting, tipe, format tanggal) terhadap katalog resmi. `fetch` ditiru —
 * tidak ada panggilan jaringan sungguhan & tidak perlu kredensial.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_bpjs node --test tests/bpjs-payload.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import LZString from 'lz-string';
import { makeSignature, deriveKey, decryptResponse, encryptForTest } from '../src/modules/bpjs/bpjs.crypto.js';
import { callWithConfig } from '../src/modules/bpjs/bpjs.client.js';
import { eklaimCall, eklaimEncrypt, eklaimDecrypt, keyFromHex, isDuplikatSep } from '../src/modules/bpjs/eklaim.js';
import * as PL from '../src/modules/bpjs/bpjs.payload.js';
import { pool } from '../src/db/pool.js';

after(() => pool.end());

const TGL = /^\d{4}-\d{2}-\d{2}$/;
const TGL_JAM = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const USER = { nama: 'Petugas Pendaftaran Rumah Sakit Umum Daerah', username: 'loket1' };

// =============================================================================
// 1. KRIPTOGRAFI — vektor diketahui (dihitung terpisah dengan OpenSSL CLI)
// =============================================================================
// printf '12345&1730000000' | openssl dgst -sha256 -hmac 'rahasia-uji' -binary | base64
const SIG_VEKTOR = '9II9PpuZRVkr949nN0nY7eexPFSB6nVrPWWbXoIxD4g=';
// printf '12345rahasia-uji1730000000' | openssl dgst -sha256
const KEY_VEKTOR = 'd15731f92f7181bfe84dde1cb1525f6d8568c60ebe94d60b36e2e7f81467ee32';
// Ciphertext respons tiruan; `openssl enc -d -aes-256-cbc -K <KEY_VEKTOR> -iv <16 byte awal>` → LZ_VEKTOR
const CIPHER_VEKTOR =
  'rXXcoZxOGiffB8S34HtMnxGtRy53PCDSBJ3sCrr13oemWZFhjCnfUw0wIWde5uh0b7kbt0rzMTfi6umI72+VYDxAuc3/4cTnLFOarghJpZwxeDeRSWcm43/9eS/YyIuazcMMB51Xi90oB+pY63zAsg==';
const LZ_VEKTOR = 'N4IgDgpgzhBOAuBDEAuUA7A9gaUQgrqiAAykCMATAMwAsArAGwDsAHAJzEgA0I6iAtshQgAqgCkAkgAIAagFFsAFQDyAJRABfDUA';

test('kripto: signature HMAC-SHA256("consId&timestamp") cocok vektor OpenSSL', () => {
  assert.equal(makeSignature('12345', 'rahasia-uji', '1730000000'), SIG_VEKTOR);
});

test('kripto: kunci AES = SHA-256(consId+secret+timestamp), IV = 16 byte pertama', () => {
  const { key, iv } = deriveKey('12345', 'rahasia-uji', '1730000000');
  assert.equal(key.toString('hex'), KEY_VEKTOR);
  assert.equal(iv.toString('hex'), KEY_VEKTOR.slice(0, 32));
});

test('kripto: dekripsi vektor diketahui (AES-256-CBC → LZString) menghasilkan JSON peserta', () => {
  const { key, iv } = deriveKey('12345', 'rahasia-uji', '1730000000');
  const d = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const lz = Buffer.concat([d.update(Buffer.from(CIPHER_VEKTOR, 'base64')), d.final()]).toString('utf8');
  assert.equal(lz, LZ_VEKTOR);
  assert.deepEqual(JSON.parse(LZString.decompressFromEncodedURIComponent(lz)), { peserta: { noKartu: '0001234567890', nama: 'UJI VEKTOR' } });
  assert.deepEqual(decryptResponse(CIPHER_VEKTOR, '12345', 'rahasia-uji', '1730000000'), { peserta: { noKartu: '0001234567890', nama: 'UJI VEKTOR' } });
});

// =============================================================================
// 2. KLIEN HTTP dengan fetch tiruan — header, Content-Type, body, dekripsi
// =============================================================================
const CONS = '54321';
const SECRET = 'secret-tiruan';
const UKEY = 'userkey-tiruan';
const cfg = (kode, over = {}) => ({ kode, baseUrl: 'https://bpjs.tiruan/svc', consId: CONS, secret: SECRET, userKey: UKEY, mode: 'DEV', ...over });

/** Pasang fetch tiruan; `jawab(req)` mengembalikan objek JSON respons. */
function tiruFetch(jawab) {
  const asli = globalThis.fetch;
  const log = [];
  globalThis.fetch = async (url, init) => {
    const req = { url, method: init.method, headers: init.headers, body: init.body };
    log.push(req);
    const json = jawab(req);
    return new Response(typeof json === 'string' ? json : JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { log, pulihkan: () => (globalThis.fetch = asli) };
}

test('klien VClaim: POST SEP — header lengkap, Content-Type form, body JSON, respons didekripsi', async () => {
  const f = tiruFetch((req) => ({ metaData: { code: '200', message: 'Sukses' }, response: encryptForTest({ sep: { noSep: '0301R0111126V000001' } }, CONS, SECRET, req.headers['X-timestamp']) }));
  try {
    const body = PL.sepInsertBody({ noKartu: '0001234567890', tglSep: '2026-11-04', jnsPelayanan: '2', noMR: '000123', diagAwal: 'a09', noTelp: '0812' }, USER);
    const r = await callWithConfig(cfg('BPJS_VCLAIM'), { method: 'POST', path: '/SEP/2.0/insert', body, contentType: 'form' });
    const req = f.log[0];
    assert.equal(req.url, 'https://bpjs.tiruan/svc/SEP/2.0/insert');
    assert.equal(req.method, 'POST');
    assert.equal(req.headers['X-cons-id'], CONS);
    assert.match(req.headers['X-timestamp'], /^\d{10}$/, 'timestamp detik UTC (10 digit)');
    assert.ok(Math.abs(Number(req.headers['X-timestamp']) - Date.now() / 1000) < 5);
    assert.equal(req.headers['X-signature'], makeSignature(CONS, SECRET, req.headers['X-timestamp']));
    assert.equal(req.headers.user_key, UKEY);
    assert.equal(req.headers['Content-Type'], 'Application/x-www-form-urlencoded');
    assert.deepEqual(JSON.parse(req.body), body);
    assert.equal(r.response.sep.noSep, '0301R0111126V000001');
  } finally {
    f.pulihkan();
  }
});

test('klien VClaim: GET tanpa body tetapi tetap Content-Type form (katalog)', async () => {
  const f = tiruFetch(() => ({ metaData: { code: '200', message: 'OK' }, response: null }));
  try {
    await callWithConfig(cfg('BPJS_VCLAIM'), { method: 'GET', path: '/referensi/propinsi', body: { abaikan: true } });
    assert.equal(f.log[0].body, undefined);
    assert.equal(f.log[0].headers['Content-Type'], 'Application/x-www-form-urlencoded');
  } finally {
    f.pulihkan();
  }
});

test('klien VClaim: metaData 201 (mis. rujukan tidak ditemukan) → 422 dengan pesan BPJS', async () => {
  const f = tiruFetch(() => ({ metaData: { code: '201', message: 'Data Tidak Ditemukan' }, response: null }));
  try {
    await assert.rejects(callWithConfig(cfg('BPJS_VCLAIM'), { method: 'GET', path: '/Rujukan/X' }), (e) => e.status === 422 && /Data Tidak Ditemukan/.test(e.message) && e.details.bpjsCode === '201');
  } finally {
    f.pulihkan();
  }
});

test('klien Antrean RS: POST updatewaktu memakai application/json, metadata huruf kecil & kode angka', async () => {
  const f = tiruFetch(() => ({ metadata: { code: 200, message: 'Ok.' } }));
  try {
    const body = PL.updateWaktuBody({ kodeBooking: '20261104INT3001', taskId: 3, waktu: new Date('2026-11-04T08:00:00+07:00') });
    const r = await callWithConfig(cfg('BPJS_ANTREAN'), { method: 'POST', path: '/antrean/updatewaktu', body, contentType: 'json' });
    assert.equal(f.log[0].headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(f.log[0].body), { kodebooking: '20261104INT3001', taskid: 3, waktu: 1793754000000 });
    assert.equal(r.meta.code, '200');
  } finally {
    f.pulihkan();
  }
});

test('klien Antrean RS: ref/* (metadata code 1) terenkripsi didekripsi; dashboard tidak terenkripsi', async () => {
  const f = tiruFetch((req) =>
    req.url.endsWith('/ref/poli')
      ? { metadata: { code: 1, message: 'OK' }, response: encryptForTest([{ kdpoli: 'INT', nmpoli: 'PENYAKIT DALAM' }], CONS, SECRET, req.headers['X-timestamp']) }
      : { metadata: { code: 200, message: 'OK' }, response: { list: [] } },
  );
  try {
    const a = await callWithConfig(cfg('BPJS_ANTREAN'), { method: 'GET', path: '/ref/poli', contentType: 'json' });
    assert.equal(a.response[0].kdpoli, 'INT');
    const b = await callWithConfig(cfg('BPJS_ANTREAN'), { method: 'GET', path: '/dashboard/waktutunggu/tanggal/2026-11-04/waktu/rs', contentType: 'json', encrypted: false });
    assert.deepEqual(b.response, { list: [] });
    assert.equal(f.log[0].headers['Content-Type'], undefined, 'GET JSON tanpa Content-Type');
  } finally {
    f.pulihkan();
  }
});

test('klien Aplicares: JSON, tidak terenkripsi, metadata code 1, user_key opsional', async () => {
  const f = tiruFetch(() => ({ metadata: { code: 1, message: 'OK' } }));
  try {
    await callWithConfig(cfg('BPJS_APLICARES'), { method: 'POST', path: '/rest/bed/update/0301R011', body: PL.aplicaresBedBody({ kode_kelas: 'KL1', kode_ruang: 'MAW-K1', nama_ruang: 'Mawar Kelas 1', kapasitas: 10, tersedia: 3 }), contentType: 'json', encrypted: false, userKey: 'opsional' });
    await callWithConfig(cfg('BPJS_APLICARES', { userKey: null }), { method: 'GET', path: '/rest/ref/kelas', contentType: 'json', encrypted: false, userKey: 'opsional' });
    assert.equal(f.log[0].headers.user_key, UKEY);
    assert.equal(f.log[1].headers.user_key, undefined);
    assert.equal(f.log[0].headers['Content-Type'], 'application/json');
  } finally {
    f.pulihkan();
  }
});

// =============================================================================
// 3. VCLAIM 2.0 — bentuk body
// =============================================================================
const SEP_RJ = {
  noKartu: '0001234567890', tglSep: '2026-11-04', ppkPelayanan: '0301R011', jnsPelayanan: '2',
  klsRawat: { klsRawatHak: '3', klsRawatNaik: '1', pembiayaan: '1', penanggungJawab: 'Pribadi' }, // diabaikan untuk RJ
  noMR: '000123', rujukan: { asalRujukan: '1', tglRujukan: '2026-10-20', noRujukan: '0301U0011026P000123', ppkRujukan: '0301U001' },
  catatan: 'uji', diagAwal: 'i10', poli: { tujuan: 'int', eksekutif: '0' }, cob: { cob: '0' }, katarak: { katarak: '0' },
  jaminan: { lakaLantas: '0', noLP: 'X', penjamin: { tglKejadian: '2026-11-01', keterangan: 'x', suplesi: { suplesi: '1', noSepSuplesi: 'X', lokasiLaka: { kdPropinsi: '1', kdKabupaten: '2', kdKecamatan: '3' } } } },
  tujuanKunj: '0', flagProcedure: '1', kdPenunjang: '7', assesmentPel: '', skdp: { noSurat: '', kodeDPJP: '' }, dpjpLayan: '31574', noTelp: '0812-3456-7890',
};

test('SEP insert RJ: struktur persis katalog SEP 2.0 & aturan pengosongan', () => {
  assert.deepEqual(PL.sepInsertBody(SEP_RJ, USER), {
    request: {
      t_sep: {
        noKartu: '0001234567890', tglSep: '2026-11-04', ppkPelayanan: '0301R011', jnsPelayanan: '2',
        klsRawat: { klsRawatHak: '3', klsRawatNaik: '', pembiayaan: '', penanggungJawab: '' },
        noMR: '000123',
        rujukan: { asalRujukan: '1', tglRujukan: '2026-10-20', noRujukan: '0301U0011026P000123', ppkRujukan: '0301U001' },
        catatan: 'uji', diagAwal: 'I10', poli: { tujuan: 'INT', eksekutif: '0' }, cob: { cob: '0' }, katarak: { katarak: '0' },
        jaminan: { lakaLantas: '0', noLP: '', penjamin: { tglKejadian: '', keterangan: '', suplesi: { suplesi: '0', noSepSuplesi: '', lokasiLaka: { kdPropinsi: '', kdKabupaten: '', kdKecamatan: '' } } } },
        tujuanKunj: '0', flagProcedure: '', kdPenunjang: '', assesmentPel: '', skdp: { noSurat: '', kodeDPJP: '' },
        dpjpLayan: '31574', noTelp: '081234567890', user: 'Petugas Pendaftaran Rumah Saki',
      },
    },
  });
});

test('SEP insert RI: poli & dpjpLayan kosong, naik kelas terisi, SPRI di skdp', () => {
  const t = PL.sepInsertBody({ ...SEP_RJ, jnsPelayanan: '1', poli: { tujuan: 'INT' }, skdp: { noSurat: '0301R0111126K000010', kodeDPJP: '31574' } }, USER).request.t_sep;
  assert.equal(t.jnsPelayanan, '1');
  assert.equal(t.poli.tujuan, '');
  assert.equal(t.dpjpLayan, '');
  assert.deepEqual(t.klsRawat, { klsRawatHak: '3', klsRawatNaik: '1', pembiayaan: '1', penanggungJawab: 'Pribadi' });
  assert.deepEqual(t.skdp, { noSurat: '0301R0111126K000010', kodeDPJP: '31574' });
  for (const k of ['noKartu', 'tglSep', 'jnsPelayanan', 'noMR', 'diagAwal', 'tujuanKunj', 'noTelp', 'user']) assert.equal(typeof t[k], 'string', k);
});

test('SEP insert: KLL (lakaLantas 1) mempertahankan data kejadian; tujuanKunj 1 mempertahankan prosedur', () => {
  const t = PL.sepInsertBody({ ...SEP_RJ, tujuanKunj: '1', jaminan: { ...SEP_RJ.jaminan, lakaLantas: '1' } }, USER).request.t_sep;
  assert.equal(t.jaminan.noLP, 'X');
  assert.equal(t.jaminan.penjamin.tglKejadian, '2026-11-01');
  assert.deepEqual(t.jaminan.penjamin.suplesi, { suplesi: '1', noSepSuplesi: 'X', lokasiLaka: { kdPropinsi: '1', kdKabupaten: '2', kdKecamatan: '3' } });
  assert.equal(t.flagProcedure, '1');
  assert.equal(t.kdPenunjang, '7');
});

test('SEP update 2.0: tanpa noLP / tujuanKunj / skdp (tidak ada di katalog update)', () => {
  const t = PL.sepUpdateBody('0301R0111126V000001', SEP_RJ, USER).request.t_sep;
  assert.deepEqual(Object.keys(t), ['noSep', 'klsRawat', 'noMR', 'catatan', 'diagAwal', 'poli', 'cob', 'katarak', 'jaminan', 'dpjpLayan', 'noTelp', 'user']);
  assert.deepEqual(Object.keys(t.jaminan), ['lakaLantas', 'penjamin']);
});

test('SEP hapus & update tanggal pulang (meninggal vs persetujuan dokter)', () => {
  assert.deepEqual(PL.sepDeleteBody('X1', USER), { request: { t_sep: { noSep: 'X1', user: 'Petugas Pendaftaran Rumah Saki' } } });
  const m = PL.sepTglPulangBody('X1', { statusPulang: '4', noSuratMeninggal: '12/SK/XI/2026', tglMeninggal: '2026-11-04', tglPulang: '2026-11-04 10:00:00' }, USER).request.t_sep;
  assert.deepEqual(m, { noSep: 'X1', statusPulang: '4', noSuratMeninggal: '12/SK/XI/2026', tglMeninggal: '2026-11-04', tglPulang: '2026-11-04', noLPManual: '', user: 'Petugas Pendaftaran Rumah Saki' });
  const p = PL.sepTglPulangBody('X1', { statusPulang: '1', noSuratMeninggal: 'abaikan', tglMeninggal: '2026-11-04', tglPulang: '2026-11-05' }, USER).request.t_sep;
  assert.equal(p.noSuratMeninggal, '');
  assert.equal(p.tglMeninggal, '');
  assert.equal(PL.statusPulangSep('MENINGGAL'), '4');
  assert.equal(PL.statusPulangSep('APS'), '3');
  assert.equal(PL.statusPulangSep('ATAS_PERSETUJUAN'), '1');
});

test('Rencana kontrol: v1 tanpa formPRB, v2 dengan formPRB; update membawa noSuratKontrol', () => {
  const d = { noSEP: '0301R0111126V000001', kodeDokter: '31574', poliKontrol: 'int', tglRencanaKontrol: '2026-11-18' };
  assert.deepEqual(PL.rencanaKontrolReq(d, USER), {
    path: '/RencanaKontrol/insert',
    body: { request: { noSEP: '0301R0111126V000001', kodeDokter: '31574', poliKontrol: 'INT', tglRencanaKontrol: '2026-11-18', user: 'Petugas Pendaftaran Rumah Saki' } },
  });
  const v2 = PL.rencanaKontrolReq({ ...d, formPRB: { kdStatusPRB: '07', data: { GDP: 78 } } }, USER, '0301R0111126K000002');
  assert.equal(v2.path, '/RencanaKontrol/v2/Update');
  assert.equal(v2.body.request.noSuratKontrol, '0301R0111126K000002');
  assert.deepEqual(v2.body.request.formPRB, { kdStatusPRB: '07', data: { GDP: 78 } });
  assert.deepEqual(PL.kontrolDeleteBody('K1', USER), { request: { t_suratkontrol: { noSuratKontrol: 'K1', user: 'Petugas Pendaftaran Rumah Saki' } } });
});

test('SPRI insert/update', () => {
  assert.deepEqual(PL.spriBody({ noKartu: '0001234567890', kodeDokter: '31574', poliKontrol: 'int', tglRencanaKontrol: '2026-11-04' }, USER), {
    request: { noKartu: '0001234567890', kodeDokter: '31574', poliKontrol: 'INT', tglRencanaKontrol: '2026-11-04', user: 'Petugas Pendaftaran Rumah Saki' },
  });
  assert.deepEqual(Object.keys(PL.spriBody({ kodeDokter: '1', poliKontrol: 'INT', tglRencanaKontrol: '2026-11-04' }, USER, 'S1').request), ['noSPRI', 'kodeDokter', 'poliKontrol', 'tglRencanaKontrol', 'user']);
});

test('Rujukan keluar 2.0 insert & update; rujuk balik tanpa poli', () => {
  const d = { noSep: 'S1', tglRujukan: '2026-11-04', tglRencanaKunjungan: '2026-11-06', ppkDirujuk: '0301R002', jnsPelayanan: '2', catatan: '', diagRujukan: 'i10', tipeRujukan: '0', poliRujukan: 'jan' };
  assert.deepEqual(Object.keys(PL.rujukanKeluarBody(d, USER).request.t_rujukan), ['noSep', 'tglRujukan', 'tglRencanaKunjungan', 'ppkDirujuk', 'jnsPelayanan', 'catatan', 'diagRujukan', 'tipeRujukan', 'poliRujukan', 'user']);
  assert.equal(PL.rujukanKeluarBody(d, USER, 'R1').request.t_rujukan.noRujukan, 'R1');
  assert.equal(PL.rujukanKeluarBody({ ...d, tipeRujukan: '2' }, USER).request.t_rujukan.poliRujukan, '');
});

test('PRB insert: t_prb dengan obat {kdObat, signa1, signa2, jmlObat} string', () => {
  const b = PL.prbBody({ noSep: 'S1', noKartu: '0001234567890', alamat: 'Jl. Uji', email: '', programPRB: '01', kodeDPJP: '31574', keterangan: '', saran: 'kontrol FKTP', obat: [{ kdObat: '12345', signa1: 1, signa2: 1, jmlObat: 30 }] }, USER);
  assert.deepEqual(b.request.t_prb.obat, [{ kdObat: '12345', signa1: '1', signa2: '1', jmlObat: '30' }]);
  assert.deepEqual(Object.keys(b.request.t_prb), ['noSep', 'noKartu', 'alamat', 'email', 'programPRB', 'kodeDPJP', 'keterangan', 'saran', 'user', 'obat']);
  assert.equal(PL.programPrbDariDiagnosa('E11.9').kode, '01');
  assert.equal(PL.programPrbDariDiagnosa('I10').kode, '02');
  assert.equal(PL.programPrbDariDiagnosa('A09'), null);
});

test('LPK insert: struktur t_lpk & level diagnosis', () => {
  const b = PL.lpkBody({ noSep: 'S1', tglMasuk: '2026-11-01 08:00:00', tglKeluar: '2026-11-04', poli: { poli: 'int' }, diagnosa: [{ kode: 'i10', level: '1' }, { kode: 'e11', level: '2' }], procedure: [{ kode: '89.52' }], DPJP: '31574' }, USER).request.t_lpk;
  assert.equal(b.tglMasuk, '2026-11-01');
  assert.deepEqual(b.diagnosa, [{ kode: 'I10', level: '1' }, { kode: 'E11', level: '2' }]);
  assert.deepEqual(b.rencanaTL, { tindakLanjut: '1', dirujukKe: { kodePPK: '' }, kontrolKembali: { tglKontrol: '', poli: '' } });
  assert.deepEqual(Object.keys(b), ['noSep', 'tglMasuk', 'tglKeluar', 'jaminan', 'poli', 'perawatan', 'diagnosa', 'procedure', 'rencanaTL', 'DPJP', 'user']);
});

test('Random answer (validasi alternatif) & iCare body', () => {
  assert.deepEqual(PL.randomAnswerBody({ noKartu: '0001234567890', tglSep: '2026-11-04', jenPel: '2', ppkPelSep: '0301R011', tglLahir: '1980-01-02', ppkPst: '0301U001' }, USER), {
    request: { t_sep: { noKartu: '0001234567890', tglSep: '2026-11-04', jenPel: '2', ppkPelSep: '0301R011', tglLahir: '1980-01-02', ppkPst: '0301U001', user: 'Petugas Pendaftaran Rumah Saki' } },
  });
  assert.deepEqual(PL.icareBody('0001234567890', '31574'), { param: '0001234567890', kodedokter: 31574 });
});

test('Draf SEP dari kunjungan: RJ, kontrol, RI ber-SPRI, IGD', () => {
  const k = { id: 9, jenis: 'RJ', cara_masuk: 'RUJUKAN_FKTP', no_rujukan: 'R1', no_kartu: '0001234567890', no_rm: '000123', poli_bpjs: 'INT', dpjp_bpjs: '31574', kelas_hak_bpjs: '2', no_hp: '0812-1' };
  const rj = PL.sepDraftDariKunjungan(k, { kodePpk: '0301R011', tanggal: '2026-11-04', diagAwal: 'I10' });
  assert.equal(rj.poli.tujuan, 'INT');
  assert.equal(rj.dpjpLayan, '31574');
  assert.equal(rj.klsRawat.klsRawatHak, '2');
  assert.equal(rj.noTelp, '08121');
  assert.equal(rj.diagAwal, 'I10');
  const kt = PL.sepDraftDariKunjungan({ ...k, cara_masuk: 'KONTROL' }, { kodePpk: '0301R011', tanggal: '2026-11-04', suratKontrol: { nomor: 'SK1', kodeDokter: '31574' } });
  assert.deepEqual(kt.skdp, { noSurat: 'SK1', kodeDPJP: '31574' });
  assert.equal(kt.assesmentPel, '5');
  const ri = PL.sepDraftDariKunjungan({ ...k, jenis: 'RI' }, { kodePpk: '0301R011', tanggal: '2026-11-04', spri: { nomor: 'SPRI1', kodeDokter: '31574', tanggal: '2026-11-04' } });
  assert.deepEqual(ri.rujukan, { asalRujukan: '2', tglRujukan: '2026-11-04', noRujukan: 'SPRI1', ppkRujukan: '0301R011' });
  assert.equal(ri.poli.tujuan, '');
  assert.equal(ri.dpjpLayan, '');
  // No. surat kontrol diketik di pendaftaran sebagai "no. rujukan" → dikenali sebagai SKDP, rujukan asal dikosongkan.
  const kt2 = PL.sepDraftDariKunjungan({ ...k, cara_masuk: 'KONTROL', no_rujukan: '0301R0111126K000002' }, { kodePpk: '0301R011', tanggal: '2026-11-04' });
  assert.deepEqual(kt2.skdp, { noSurat: '0301R0111126K000002', kodeDPJP: '31574' });
  assert.equal(kt2.rujukan.noRujukan, '');
  assert.equal(PL.SURAT_KONTROL_RE.test('0301U0011126P000123'), false);
  const igd = PL.sepDraftDariKunjungan({ ...k, jenis: 'IGD' }, { kodePpk: '0301R011', tanggal: '2026-11-04' });
  assert.equal(igd.poli.tujuan, 'IGD');
  assert.equal(igd.rujukan.ppkRujukan, '0301R011');
});

// =============================================================================
// 4. ANTREAN RS
// =============================================================================
test('Antrean add: field & tipe sesuai katalog (JKN)', () => {
  const k = {
    tanggal: '2026-11-04', kode_poli: 'INT', nama_poli: 'Penyakit Dalam', kode_dokter: '31574', nama_dokter: 'dr. Uji, Sp.PD', no_kartu: '0001234567890', nik: '3201010101800001',
    no_hp: '0812 3456 789', no_rm: '000123', is_pasien_baru: 0, cara_masuk: 'KONTROL', no_rujukan: 'SK1', kode: 'A-003', nomor: 3, penjamin_jenis: 'BPJS',
  };
  const b = PL.antreanAddBody(k, { jam_mulai: '08:00:00', jam_selesai: '12:00:00', kuota: 30, kuota_jkn: 20 }, { jkn: 3, non: 1 }, '20261104INT3003');
  assert.deepEqual(Object.keys(b), [
    'kodebooking', 'jenispasien', 'nomorkartu', 'nik', 'nohp', 'kodepoli', 'namapoli', 'pasienbaru', 'norm', 'tanggalperiksa', 'kodedokter', 'namadokter', 'jampraktek',
    'jeniskunjungan', 'nomorreferensi', 'nomorantrean', 'angkaantrean', 'estimasidilayani', 'sisakuotajkn', 'kuotajkn', 'sisakuotanonjkn', 'kuotanonjkn', 'keterangan',
  ]);
  assert.equal(b.jenispasien, 'JKN');
  assert.equal(b.kodedokter, 31574);
  assert.equal(b.jampraktek, '08:00-12:00');
  assert.match(b.tanggalperiksa, TGL);
  assert.equal(b.jeniskunjungan, 3);
  assert.equal(b.nohp, '08123456789');
  assert.equal(b.estimasidilayani, new Date('2026-11-04T08:00:00').getTime() + 2 * 10 * 60_000);
  assert.equal(String(b.estimasidilayani).length, 13, 'epoch milidetik');
  assert.deepEqual([b.sisakuotajkn, b.kuotajkn, b.sisakuotanonjkn, b.kuotanonjkn], [17, 20, 9, 10]);
  for (const f of ['pasienbaru', 'kodedokter', 'jeniskunjungan', 'angkaantrean', 'estimasidilayani', 'sisakuotajkn', 'kuotajkn', 'sisakuotanonjkn', 'kuotanonjkn']) assert.equal(typeof b[f], 'number', f);
});

test('Antrean add: pasien NON JKN tanpa nomor kartu & referensi', () => {
  const b = PL.antreanAddBody({ tanggal: '2026-11-04', kode_poli: 'INT', kode_dokter: '1', no_kartu: '0001234567890', no_rujukan: 'R', nomor: 1, kode: 'A-001', penjamin_jenis: 'UMUM' }, null, { jkn: 0, non: 1 }, 'KB');
  assert.equal(b.jenispasien, 'NON JKN');
  assert.equal(b.nomorkartu, '');
  assert.equal(b.nomorreferensi, '');
  assert.equal(b.jampraktek, '08:00-14:00');
});

test('Update waktu: milidetik, jenisresep opsional, urutan waktu dijaga', () => {
  assert.deepEqual(PL.updateWaktuBody({ kodeBooking: 'KB', taskId: 5, waktu: 1793667600000.4, jenisResep: 'Racikan' }), { kodebooking: 'KB', taskid: 5, waktu: 1793667600000, jenisresep: 'Racikan' });
  assert.equal('jenisresep' in PL.updateWaktuBody({ kodeBooking: 'KB', taskId: 4, waktu: 1 }), false);
  assert.equal(PL.waktuTaskBerurutan(1000, 1000), 2000);
  assert.equal(PL.waktuTaskBerurutan(5000, 1000), 5000);
  assert.equal(PL.waktuTaskBerurutan(5000, null), 5000);
  assert.equal(PL.jenisResepAntrean([]), 'Tidak ada');
  assert.equal(PL.jenisResepAntrean([{ racikan_grup: null }, { racikan_grup: 'R1' }]), 'Racikan');
  assert.equal(PL.jenisResepAntrean([{ racikan_grup: null }]), 'Non racikan');
});

test('Antrean farmasi & jadwal dokter', () => {
  assert.deepEqual(PL.antreanFarmasiBody({ kodeBooking: 'KB', jenisResep: 'Non racikan', nomorAntrean: '7' }), { kodebooking: 'KB', jenisresep: 'non racikan', nomorantrean: 7, keterangan: '' });
  assert.deepEqual(PL.jadwalDokterBody({ kodePoli: 'INT', kodeDokter: '31574', jadwal: [{ hari: 1, jam_mulai: '08:00:00', jam_selesai: '12:00:00' }] }), {
    kodepoli: 'INT', kodesubspesialis: 'INT', kodedokter: 31574, jadwal: [{ hari: '1', buka: '08:00', tutup: '12:00' }],
  });
  assert.equal(PL.jenisKunjunganAntrean('RUJUKAN_FKTP'), 1);
  assert.equal(PL.jenisKunjunganAntrean('RUJUKAN_INTERNAL'), 2);
  assert.equal(PL.jenisKunjunganAntrean('RUJUKAN_FKRTL'), 4);
});

// =============================================================================
// 5. APLICARES & APOTEK ONLINE
// =============================================================================
test('Aplicares bed: semua angka dikirim sebagai string', () => {
  assert.deepEqual(PL.aplicaresBedBody({ kode_kelas: 'KL3', kode_ruang: 'MLT-K3', nama_ruang: 'Melati Kelas 3', kapasitas: 12, tersedia: 4 }), {
    kodekelas: 'KL3', koderuang: 'MLT-K3', namaruang: 'Melati Kelas 3', kapasitas: '12', tersedia: '4', tersediapria: '0', tersediawanita: '0', tersediapriawanita: '4',
  });
});

test('Apotek Online: simpan resep (KDJNSOBAT, tanggal-jam, NORESEP 5 digit)', () => {
  const b = PL.apotekResepBody({ tglSjp: '2026-11-04 10:11:12', noSep: '0301R0111126V000001', poliBpjs: 'int', jenisObat: '2', noResep: '0001234', user: USER, tglResep: '2026-11-04 09:00:00', tglPelayanan: '2026-11-04', kodeDokter: '31574' });
  assert.deepEqual(b, {
    TGLSJP: '2026-11-04 10:11:12', REFASALSJP: '0301R0111126V000001', POLIRSP: 'INT', KDJNSOBAT: '2', NORESEP: '01234', IDUSERSJP: 'Petugas Pendaftaran Rumah Saki',
    TGLRSP: '2026-11-04 09:00:00', TGLPELRSP: '2026-11-04 00:00:00', KdDokter: '31574', iterasi: '0',
  });
  for (const f of ['TGLSJP', 'TGLRSP', 'TGLPELRSP']) assert.match(b[f], TGL_JAM);
});

test('Apotek Online: obat non racikan & racikan (urutan & tipe field)', () => {
  const nr = PL.apotekObatBody({ noSjp: '0301A00111260000001', noResep: '01234', kodeObat: '11250805294', namaObat: 'Amlodipin 10 mg', signa1: 1, signa2: 1, jumlah: 23, hari: 23 });
  assert.deepEqual(Object.keys(nr), ['NOSJP', 'NORESEP', 'KDOBT', 'NMOBAT', 'SIGNA1OBT', 'SIGNA2OBT', 'JMLOBT', 'JHO', 'CatKhsObt']);
  assert.equal(typeof nr.JMLOBT, 'number');
  const r = PL.apotekObatBody({ noSjp: 'N', noResep: '01234', kodeObat: 'K', namaObat: 'X', signa1: 3, signa2: 1, jumlah: 10, hari: 3, racikan: { jenis: 'R.01', permintaan: 10 } });
  assert.deepEqual(Object.keys(r), ['NOSJP', 'NORESEP', 'JNSROBT', 'KDOBT', 'NMOBAT', 'SIGNA1OBT', 'SIGNA2OBT', 'PERMINTAAN', 'JMLOBT', 'JHO', 'CatKhsObt']);
  assert.deepEqual(PL.pecahSigna('3x1 sesudah makan'), { signa1: 3, signa2: 1 });
  assert.deepEqual(PL.pecahSigna('2 × 0,5'), { signa1: 2, signa2: 0.5 });
  assert.equal(PL.hariObat(23, 1, 1), 23);
  assert.equal(PL.hariObat(46, 2, 1), 23);
  assert.deepEqual(PL.apotekHapusResepBody({ noSjp: 'A', noSep: 'B', noResep: 'C' }), { nosjp: 'A', refasalsjp: 'B', noresep: 'C' });
  assert.deepEqual(PL.apotekDaftarResepBody({ kodeApotek: '0301A001', dari: '2026-11-01', sampai: '2026-11-30' }), { kdppk: '0301A001', KdJnsObat: '0', JnsTgl: 'TGLPELSJP', TglMulai: '2026-11-01 00:00:00', TglAkhir: '2026-11-30 23:59:59' });
});

// =============================================================================
// 6. E-KLAIM
// =============================================================================
const KUNJ = {
  no_sep: '0301R0111126V000001', no_kartu: '0001234567890', no_rm: '000123', nama: 'PASIEN UJI', tanggal_lahir: '1980-01-02', jenis_kelamin: 'P',
  waktu_daftar: '2026-11-01 08:05:00', waktu_selesai: '2026-11-04 10:00:00', jenis: 'RI', asal_jenis: 'IGD', cara_masuk: 'DATANG_SENDIRI', cara_pulang: 'ATAS_PERSETUJUAN',
  kelas_bpjs: '2', dokter_nama: 'dr. Uji', sistole: 130, diastole: 85,
};

test('E-Klaim new_claim: format tanggal & gender', () => {
  assert.deepEqual(PL.eklaimNewClaimData(KUNJ), { nomor_kartu: '0001234567890', nomor_sep: '0301R0111126V000001', nomor_rm: '000123', nama_pasien: 'PASIEN UJI', tgl_lahir: '1980-01-02 00:00:00', gender: '2' });
});

test('E-Klaim set_claim_data: field wajib manual 5.8, diagnosa primer di depan, tarif_rs 18 kategori string', () => {
  const tarif = PL.kelompokTarifRs([
    { sumber: 'KAMAR', subtotal: 900000, kelas_kode: 'KELAS2' },
    { sumber: 'KAMAR', subtotal: 500000, kelas_kode: 'ICU' },
    { sumber: 'TINDAKAN', subtotal: 2500000, kategori_layanan: 'OPERASI' },
    { sumber: 'TINDAKAN', subtotal: 150000, kategori_layanan: 'VISITE' },
    { sumber: 'TINDAKAN', subtotal: 75000.4, kategori_layanan: 'TINDAKAN' },
    { sumber: 'LAB', subtotal: 120000 },
    { sumber: 'RADIOLOGI', subtotal: 200000 },
    { sumber: 'OBAT', subtotal: 60000, jenis_barang: 'OBAT' },
    { sumber: 'OBAT', subtotal: 40000, jenis_barang: 'OBAT', kronis: 1 },
    { sumber: 'OBAT', subtotal: 30000, jenis_barang: 'BMHP' },
    { sumber: 'ADMINISTRASI', subtotal: 25000 },
  ]);
  assert.deepEqual(Object.keys(tarif), PL.TARIF_RS_KEYS);
  assert.equal(tarif.kamar, '900000');
  assert.equal(tarif.rawat_intensif, '500000');
  assert.equal(tarif.prosedur_bedah, '2500000');
  assert.equal(tarif.konsultasi, '150000');
  assert.equal(tarif.prosedur_non_bedah, '75000');
  assert.equal(tarif.obat_kronis, '40000');
  assert.equal(tarif.bmhp, '30000');
  assert.equal(tarif.penunjang, '25000');
  for (const v of Object.values(tarif)) assert.equal(typeof v, 'string');

  const d = PL.eklaimClaimData(KUNJ, { diagnosa: [{ kode: 'e11.9', tipe: 'SEKUNDER' }, { kode: 'I10', tipe: 'PRIMER' }], prosedur: [{ kode: '89.52' }] }, tarif, { kode_tarif: 'BP', coder_nik: '3201010101800002' });
  assert.equal(d.diagnosa, 'I10#E11.9');
  assert.equal(d.procedure, '89.52');
  assert.match(d.tgl_masuk, TGL_JAM);
  assert.match(d.tgl_pulang, TGL_JAM);
  assert.equal(d.jenis_rawat, '1');
  assert.equal(d.kelas_rawat, '2');
  assert.equal(d.cara_masuk, 'emd');
  assert.equal(d.discharge_status, '1');
  assert.equal(d.sistole, 130);
  assert.deepEqual([d.payor_id, d.payor_cd, d.cob_cd, d.kode_tarif, d.coder_nik], ['3', 'JKN', '#', 'BP', '3201010101800002']);
  for (const f of ['nomor_sep', 'nomor_kartu', 'tgl_masuk', 'tgl_pulang', 'cara_masuk', 'jenis_rawat', 'kelas_rawat', 'discharge_status', 'diagnosa', 'procedure', 'tarif_rs', 'nama_dokter', 'kode_tarif', 'payor_id', 'payor_cd', 'cob_cd', 'coder_nik'])
    assert.ok(f in d, `field ${f}`);
  const rj = PL.eklaimClaimData({ ...KUNJ, jenis: 'IGD', cara_pulang: 'MENINGGAL' }, { diagnosa: [], prosedur: [] }, tarif);
  assert.equal(rj.jenis_rawat, '3');
  assert.equal(rj.kelas_rawat, '3');
  assert.equal(rj.discharge_status, '4');
  assert.equal(rj.procedure, '#');
  assert.equal(PL.caraMasukEklaim('RUJUKAN_FKTP', 'RJ'), 'gp');
  assert.equal(PL.caraMasukEklaim('RUJUKAN_FKRTL', 'RJ'), 'hosp-trans');
});

test('E-Klaim hasil grouper: format 5.8 (response.cbg) & iDRG 5.10 (response_inacbg)', () => {
  const lama = PL.hasilGrouperInacbg({ response: { cbg: { code: 'I-4-10-I', description: 'Hipertensi ringan', tariff: '2345600' } }, special_cmg_option: [] });
  assert.deepEqual([lama.kode, lama.tarif, lama.severity], ['I-4-10-I', 2345600, 'I']);
  const baru = PL.hasilGrouperInacbg({ metadata: { code: 200 }, response_inacbg: { cbg: { code: 'K-1-17-II', description: 'X' }, base_tariff: '4000000', tariff: '4100000' }, special_cmg_option: [{ code: 'RR04' }] });
  assert.deepEqual([baru.kode, baru.tarif, baru.severity, baru.specialCmgOption.length], ['K-1-17-II', 4100000, 'II', 1]);
});

test('E-Klaim ws.php: payload terenkripsi {metadata:{method,…}, data}, respons dibungkus BEGIN/END diverifikasi', async () => {
  const hex = crypto.randomBytes(32).toString('hex');
  const key = keyFromHex(hex);
  const ecfg = { kode: 'EKLAIM', aktif: true, konfigurasi: { base_url: 'http://eklaim.tiruan/E-Klaim/ws.php' }, rahasia: { encryption_key: hex } };
  const f = tiruFetch((req) => {
    const masuk = eklaimDecrypt(req.body, key);
    const res = masuk.metadata.method === 'new_claim'
      ? { metadata: { code: 400, message: 'Duplikasi nomor SEP', error_no: 'E2007' } }
      : { metadata: { code: 200, message: 'Ok' }, response_inacbg: { cbg: { code: 'I-4-10-I' }, tariff: '100' } };
    return `----BEGIN ENCRYPTED DATA----\n${eklaimEncrypt(res, key).match(/.{1,76}/g).join('\n')}\n----END ENCRYPTED DATA----\n`;
  });
  try {
    const g = await eklaimCall('grouper', { nomor_sep: 'S1' }, { meta: { stage: '1', grouper: 'inacbg' }, cfg: ecfg, full: true });
    assert.equal(g.response_inacbg.cbg.code, 'I-4-10-I');
    const req = f.log[0];
    assert.equal(req.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.deepEqual(eklaimDecrypt(req.body, key), { metadata: { method: 'grouper', stage: '1', grouper: 'inacbg' }, data: { nomor_sep: 'S1' } });
    await assert.rejects(eklaimCall('new_claim', PL.eklaimNewClaimData(KUNJ), { cfg: ecfg }), (e) => isDuplikatSep(e));
  } finally {
    f.pulihkan();
  }
});
