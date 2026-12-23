/**
 * Uji LAPIS AKHIR PSEUDONIMISASI PROMPT AI (modules/ai/gerbang.js → siapkanPrompt).
 *
 * Kasus nyata: nama ruang rawat RS sering nama bunga (Melati, Mawar, Anggrek) yang juga nama pasien. Bagian
 * prompt yang dirakit dari data master (nama unit, layanan, obat, signa) tidak lewat penyamar per-kolom, sehingga
 * pasien "Melati" di "Ruang Melati" dulu SELALU ditolak gerbang (AI_PSEUDONIM_GAGAL). Lapis akhir menyamarkan
 * seluruh prompt: tidak ada identitas terkirim, pasien tetap terlayani, isi klinis utuh.
 * Fungsi murni — tanpa database.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
const { siapkanPrompt } = await import('../src/modules/ai/gerbang.js');
const { cekBocor } = await import('../src/modules/ai/pseudonim.js');
const { pool } = await import('../src/db/pool.js');

const identitas = {
  nama: 'Melati Kusumawardani',
  nik: '3201234567890123',
  no_rm: '00012345',
  no_bpjs: '0001234567890',
  no_hp: '081234567890',
  alamat: 'Jl. Anggrek Raya No. 5',
  tanggal_lahir: '1985-04-21',
  nama_lain: ['dr. Budi Santoso, Sp.PD'],
};

test('pasien "Melati" di "Ruang Melati": dulu diblokir, kini lolos tanpa nama terkirim', () => {
  const system = 'Anda asisten koding klinis. Jawab dalam JSON.';
  const pesan = [
    'Pasien: perempuan, umur 41 tahun.',
    'Jenis kunjungan: rawat inap (Ruang Melati), lama rawat 4 hari.',
    'Keluhan utama: demam 3 hari, batuk berdahak.',
    'Obat pulang: Parasetamol 500 mg 3x1 tablet bila demam',
  ].join('\n');
  // Perilaku lama (tanpa lapis akhir): token nama di nama ruang membuat gerbang menolak.
  assert.deepEqual(cekBocor(`${system}\n${pesan}`, identitas), ['Nama']);
  const r = siapkanPrompt({ system, pesan, identitas });
  assert.deepEqual(r.bocor, [], 'tidak ada identitas tersisa');
  assert.doesNotMatch(r.pesan, /melati/i, 'token nama pasien tidak terkirim');
  assert.match(r.pesan, /demam 3 hari, batuk berdahak/, 'isi klinis utuh');
  assert.match(r.pesan, /Parasetamol 500 mg 3x1 tablet/, 'obat & signa utuh');
  assert.equal(r.system, system, 'instruksi sistem tanpa identitas tidak berubah');
});

test('identitas lain di bagian mana pun prompt ikut disamarkan (NIK, No. RM, HP, alamat, nama nakes)', () => {
  const pesan = [
    'Signa: 1x1 — hubungi keluarga 0812-3456-7890 bila efek samping',
    'Catatan unit: pasien NIK 3201234567890123, RM 00012345, tinggal di Jl. Anggrek Raya No. 5',
    'DPJP: dr. Budi Santoso, Sp.PD',
  ].join('\n');
  const r = siapkanPrompt({ system: 'Ringkas.', pesan, identitas });
  assert.deepEqual(r.bocor, []);
  for (const bocor of ['3201234567890123', '00012345', '0812-3456-7890', 'Jl. Anggrek Raya No. 5', 'Budi', 'Santoso']) {
    assert.ok(!r.pesan.includes(bocor), `"${bocor}" tidak boleh terkirim`);
  }
});

test('tanpa identitas: prompt tidak berubah', () => {
  const r = siapkanPrompt({ system: 'A', pesan: 'Keluhan nyeri dada', identitas: undefined });
  assert.deepEqual(r, { system: 'A', pesan: 'Keluhan nyeri dada', bocor: [] });
});

after(() => pool.end());
