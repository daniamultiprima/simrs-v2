// Regresi temuan uji SANDBOX SATUSEHAT (26-11-2026) — format yang lolos server tiruan tetapi ditolak Kemenkes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quantityObat, bentukSediaan, kodeAlergen, ATC_KE_SNOMED, alergiResource } from '../src/modules/satusehat/bundle.builder.js';

const DRUG_FORM = 'http://terminology.hl7.org/CodeSystem/v3-orderableDrugForm';

test('Jumlah obat: satuan kemasan dipetakan ke kode sediaan; tak terpetakan → nilai saja (bukan unit tanpa system)', () => {
  assert.deepEqual(quantityObat(2, 'Ampul', 'Injeksi'), { value: 2, unit: 'SOL', system: DRUG_FORM, code: 'SOL' });
  assert.equal(quantityObat(1, 'Kolf', 'Infus').code, 'IVSOL');
  assert.equal(quantityObat(1, 'Vial', 'Serbuk Injeksi').code, 'SOL');
  assert.equal(quantityObat(1, 'Botol', 'Sirup').code, 'SYRUP'); // satuan kemasan → bentuk sediaan barang
  assert.equal(quantityObat(10, 'Bungkus', null).code, 'POWD'); // racikan puyer
  assert.deepEqual(quantityObat(1, 'Botol', null), { value: 1 }); // RuleNumber 10348/10050: tanpa unit tak berkode
  assert.equal(bentukSediaan('Nebul').code, 'INHLSOL');
  for (const s of ['Tablet', 'Kapsul', 'Ampul', 'Vial', 'Kolf', 'Flakon', 'Pen', 'Sachet', 'Nebul', 'Tube', 'Supositoria']) {
    const q = quantityObat(1, s, s === 'Tube' ? 'Salep Mata' : null);
    assert.ok(!q.unit || q.system === DRUG_FORM, `${s}: unit tanpa system`);
  }
});

test('Alergi golongan ATC dikirim sebagai SNOMED (SATUSEHAT menolak sistem ATC)', () => {
  assert.deepEqual(kodeAlergen({ kode_sistem: 'ATC', kode: 'J01C' }), { system: 'http://snomed.info/sct', code: '764146007', display: 'Penicillin' });
  assert.equal(kodeAlergen({ kode_sistem: 'ATC', kode: 'Z99' }), null);
  assert.equal(kodeAlergen({ kode_sistem: 'KFA', kode: '91000237', kode_display: 'Amoxicillin' }).system, 'http://sys-ids.kemkes.go.id/kfa');
  assert.equal(kodeAlergen({ kode_sistem: null, kode: null }), null);
  for (const [, [kode]] of Object.entries(ATC_KE_SNOMED)) assert.match(kode, /^\d{6,18}$/);
  const r = alergiResource(
    { id: 1, kategori: 'OBAT', jenis: 'ALERGI', nama_zat: 'Golongan penisilin', kode_sistem: 'ATC', kode: 'J01C', kode_display: 'PENICILLINS', status_klinis: 'AKTIF', status_verifikasi: 'BELUM_TERKONFIRMASI', created_at: '2026-11-18 10:00:00' },
    { pasien: { ihs: 'P1' }, dokter: { ihs: 'N1', nama: 'dr. Uji' } },
    { orgId: 'ORG' },
    { reference: 'Encounter/E1' },
  );
  assert.equal(r.code.coding[0].system, 'http://snomed.info/sct');
  assert.ok(!JSON.stringify(r).includes('whocc'));
  assert.ok(r.recorder, 'recorder wajib (RuleNumber 10375)');
});

test('Satuan hasil lab → UCUM sah (SATUSEHAT menolak "10³/µL")', async () => {
  const { quantityLab } = await import('../src/modules/satusehat/bundle.builder.js');
  assert.equal(quantityLab(7.2, '10³/µL').code, '10*3/uL');
  assert.equal(quantityLab(4.5, '10⁶/µL').code, '10*6/uL');
  assert.equal(quantityLab(140, 'mEq/L').code, 'meq/L');
  assert.equal(quantityLab(12, 'g/dL').code, 'g/dL');
  assert.deepEqual(quantityLab(3, '/LPB'), { value: 3, unit: '/LPB' }); // bukan UCUM → tanpa system/code
});

test('Pemuat data meneruskan cara_masuk ke builder (telekonsultasi → Encounter.class VR)', async (t) => {
  const { query, pool } = await import('../src/db/pool.js');
  const { loadKunjunganData } = await import('../src/modules/satusehat/satusehat.data.js');
  const { kelasEncounter } = await import('../src/modules/satusehat/bundle.builder.js');
  t.after(() => pool.end?.());
  const [k] = await query("SELECT id, cara_masuk FROM kunjungan ORDER BY id LIMIT 1").catch(() => []);
  if (!k) return t.skip('DB uji tanpa kunjungan');
  const d = await loadKunjunganData(k.id);
  assert.ok('cara_masuk' in d.kunjungan, 'cara_masuk harus ikut (dipakai kelasEncounter)');
  assert.equal(kelasEncounter({ jenis: 'RJ', cara_masuk: 'TELEKONSULTASI', kelas_encounter_tele: 'VR' }).code, 'VR');
});
