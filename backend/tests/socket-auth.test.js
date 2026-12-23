/**
 * Otorisasi room Socket.IO: room publik vs room staf (tanpa DB untuk kasus non-kunjungan).
 *   node --test tests/socket-auth.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bolehJoin } from '../src/realtime/socket.js';

const staf = (izin, nakesId = null) => ({ id: 7, izin, nakesId, unitIds: [] });

test('anonim hanya boleh room publik (display:*, antrean:*)', async () => {
  assert.equal(await bolehJoin(null, 'display:kamar'), true);
  assert.equal(await bolehJoin(null, 'antrean:POLI-3'), true);
  for (const r of ['unit:KEAMANAN', 'farmasi:1', 'lab:2', 'radiologi:2', 'kasir:all', 'unit:RI', 'unit:nakes-5', 'kunjungan:1']) {
    assert.equal(await bolehJoin(null, r), false, r);
  }
});

test('room modul butuh izin modulnya', async () => {
  assert.equal(await bolehJoin(staf(['farmasi.lihat']), 'farmasi:1'), true);
  assert.equal(await bolehJoin(staf(['farmasi.lihat']), 'kasir:all'), false);
  assert.equal(await bolehJoin(staf(['pa.lihat']), 'lab:4'), true); // PA memakai room lab
  assert.equal(await bolehJoin(staf(['kasir.lihat']), 'radiologi:2'), false);
});

test('room keamanan hanya peninjau keamanan; room pribadi nakes hanya pemiliknya', async () => {
  assert.equal(await bolehJoin(staf(['rme.lihat']), 'unit:KEAMANAN'), false);
  assert.equal(await bolehJoin(staf(['keamanan.btg_tinjau']), 'unit:KEAMANAN'), true);
  assert.equal(await bolehJoin(staf([], 5), 'unit:nakes-5'), true);
  assert.equal(await bolehJoin(staf([], 5), 'unit:nakes-6'), false);
  assert.equal(await bolehJoin(staf([]), 'unit:nakes-6'), false);
  assert.equal(await bolehJoin(staf([]), 'unit:RI'), true);
});

test('kunjungan: id tidak valid ditolak tanpa query', async () => {
  assert.equal(await bolehJoin(staf(['*']), 'kunjungan:abc'), false);
  assert.equal(await bolehJoin(staf(['*']), 'kunjungan:0'), false);
});
