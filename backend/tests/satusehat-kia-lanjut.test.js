// Fase SATUSEHAT KIA_LANJUT (ANC/PNC + BBL) — perangkaian builder, sakelar use case, idempotensi lintas kunjungan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildKiaLanjut, identifierKiaEncounter } from '../src/modules/satusehat/builders/kia-lanjut.js';
import { kunci } from '../src/modules/satusehat/builders/fhir-dasar.js';

const kehamilan = { id: 7, gravida: 2, partus: 1, abortus: 0, hpht: '2026-05-01', hpl: '2027-02-05', tb_cm: 155, bb_sebelum_hamil: 52, status: 'AKTIF' };
const anc = {
  id: 31, kehamilan_id: 7, kunjungan_id: 100, pasien_id: 5, tanggal: '2026-07-10', usia_kehamilan_minggu: 10, usia_kehamilan_hari: 0, trimester: 1, kunjungan_ke: 1,
  bb_kg: 54, td_sistolik: 110, td_diastolik: 70, lila_cm: 22.5, hb: 11.2, td_diberikan: 'T2', pemeriksa_ihs: 'N100', pemeriksa_nama: 'Bidan Uji', kehamilan,
};
const dataDasar = (aktif, ekstra = {}) => ({
  pasien: { ihs: 'P1', nama: 'Ibu Uji' },
  useCase: { aktif, kiaLanjut: { anc: [anc], nifas: [], tdModulImun: false, kfaTd: { code: '93023091', display: 'Td' }, bbl: null, sentLintas: new Map(), ...ekstra } },
});
const ctx = { orgId: 'ORG1', encounterId: 'ENC1', sent: new Set(), sentIds: new Map() };
const jenis = (b) => b.bundle.entry.map((e) => e.resource.resourceType);

test('ANC aktif: EpisodeOfCare + observasi (Td lewat modul Imunisasi); identifier Encounter K1M', () => {
  const d = dataDasar({ ANC_PNC: true });
  const h = buildKiaLanjut(d, ctx);
  assert.deepEqual(h.missing, []);
  const t = jenis(h);
  assert.equal(t.filter((x) => x === 'EpisodeOfCare').length, 1);
  // Td tidak dari form ANC (SATUSEHAT wajib lotNumber/expirationDate) → peringatan arahkan ke modul Imunisasi.
  assert.ok(!t.includes('Immunization'));
  assert.match(h.warnings.join(' '), /modul Imunisasi/);
  assert.ok(t.filter((x) => x === 'Observation').length >= 8);
  assert.ok(h.meta.some((m) => m.entitas === 'kia_hamil_11996-6' && m.entitas_id === 7));
  assert.ok(h.meta.some((m) => m.entitas === 'kia_anc_8480-6' && m.entitas_id === 31));
  // Kunci idempoten unik per entitas+id+type (UNIQUE satusehat_resource).
  const kunciMeta = h.meta.map((m) => kunci(m.entitas, m.entitas_id, m.resourceType));
  assert.equal(new Set(kunciMeta).size, kunciMeta.length);
  assert.deepEqual(identifierKiaEncounter(d).map((i) => i.value), ['K1M']);
});

test('ANC nonaktif → tidak ada bundle, ada peringatan; identifier Encounter tidak ditambah', () => {
  const d = dataDasar({ ANC_PNC: false });
  const h = buildKiaLanjut(d, ctx);
  assert.equal(h.bundle, null);
  assert.match(h.warnings.join(' '), /nonaktif/);
  assert.deepEqual(identifierKiaEncounter(d), []);
});

test('EpisodeOfCare & G/P/A yang terkirim di kunjungan lain tidak dikirim ulang', () => {
  const lintas = new Map([[kunci('kia_anc_episode', 7, 'EpisodeOfCare'), 'EOC-1'], [kunci('kia_hamil_11996-6', 7, 'Observation'), 'OBS-1']]);
  const h = buildKiaLanjut(dataDasar({ ANC_PNC: true }, { sentLintas: lintas }), ctx);
  assert.ok(!jenis(h).includes('EpisodeOfCare'));
  assert.ok(!h.meta.some((m) => m.entitas === 'kia_hamil_11996-6'));
});

test('Td juga dicatat di modul Imunisasi → tidak ada peringatan ganda & Immunization ANC tidak dikirim', () => {
  const h = buildKiaLanjut(dataDasar({ ANC_PNC: true }, { tdModulImun: true }), ctx);
  assert.ok(!jenis(h).includes('Immunization'));
  assert.ok(!h.warnings.some((w) => /catat juga di modul Imunisasi/.test(w)));
});

test('Prasyarat: tanpa Encounter terkirim → missing', () => {
  const h = buildKiaLanjut(dataDasar({ ANC_PNC: true }), { ...ctx, encounterId: null });
  assert.equal(h.bundle, null);
  assert.ok(h.missing.length > 0);
});

test('BBL aktif: SHK + vitamin K + KN dirangkai; tanpa data → kosong', () => {
  const bbl = {
    esensial: { id: 1, pasien_id: 9, vitk_status: 'DIBERIKAN', vitk_waktu: '2026-11-20 08:00:00', vitk_dosis_mg: 1, vitk_rute: 'IM' },
    skrining: [{ id: 3, jenis: 'SHK', status: 'DIKIRIM', waktu_pengambilan: '2026-11-22 09:00:00', no_spesimen: 'KS-1', lab_tujuan: 'Lab Uji' }],
    kn: [{ id: 4, kn_ke: 1, waktu: '2026-11-21 10:00:00', bb_gram: 3100, suhu_c: 36.8 }],
  };
  const d = { pasien: { ihs: 'P9', nama: 'By Ny Uji' }, useCase: { aktif: { BBL: true }, kiaLanjut: { anc: [], nifas: [], tdModulImun: false, bbl, sentLintas: new Map() } } };
  const h = buildKiaLanjut(d, ctx);
  const t = jenis(h);
  for (const r of ['ServiceRequest', 'Specimen', 'Procedure', 'Observation']) assert.ok(t.includes(r), r);
  const kosong = buildKiaLanjut({ pasien: d.pasien, useCase: { aktif: {}, kiaLanjut: { anc: [], nifas: [], bbl: null } } }, ctx);
  assert.equal(kosong.bundle, null);
});

// ---- Temuan uji sandbox SATUSEHAT (26-11-2026): EpisodeOfCare ----
test('EpisodeOfCare baru: selalu POST "active" dengan dateTime (bukan tanggal saja), walau kehamilan sudah selesai', () => {
  const selesai = { ...kehamilan, status: 'SELESAI', tanggal_selesai: '2027-01-30', waktu_persalinan: '2027-01-30 09:40:00' };
  const h = buildKiaLanjut(dataDasar({ ANC_PNC: true }, { anc: [{ ...anc, kehamilan: selesai }] }), ctx);
  const eoc = h.bundle.entry.find((e) => e.resource.resourceType === 'EpisodeOfCare');
  assert.equal(eoc.request.method, 'POST');
  assert.equal(eoc.resource.status, 'active');
  assert.match(eoc.resource.period.start, /T\d{2}:\d{2}:\d{2}/);
  assert.ok(!eoc.resource.period.end);
});

test('EpisodeOfCare ANC sudah terkirim + persalinan → JSON Patch "finished" sekali (bukan PUT di bundle); tidak diulang', () => {
  const selesai = { ...kehamilan, status: 'SELESAI', tanggal_selesai: '2027-01-30', waktu_persalinan: '2027-01-30 09:40:00' };
  const lintas = new Map([[kunci('kia_anc_episode', 7, 'EpisodeOfCare'), 'EOC-ANC-1']]);
  const nifas = { id: 5, kehamilan_id: 7, kf_ke: 1, waktu: '2027-01-30 16:00:00', kehamilan: selesai };
  const h = buildKiaLanjut(dataDasar({ ANC_PNC: true }, { anc: [], nifas: [nifas], sentLintas: lintas }), ctx);
  assert.ok(!(h.bundle?.entry ?? []).some((e) => e.request.method === 'PUT'));
  assert.equal(h.patches.length, 1);
  assert.equal(h.patches[0].path, '/EpisodeOfCare/EOC-ANC-1');
  assert.deepEqual(h.patches[0].ops[0], { op: 'replace', path: '/status', value: 'finished' });
  assert.match(h.patches[0].ops[1].value, /^2027-01-30T/);
  assert.equal(h.patches[0].meta.entitas, 'kia_anc_episode_selesai');
  const lintas2 = new Map([...lintas, [kunci('kia_anc_episode_selesai', 7, 'EpisodeOfCare'), 'EOC-ANC-1']]);
  const h2 = buildKiaLanjut(dataDasar({ ANC_PNC: true }, { anc: [], nifas: [nifas], sentLintas: lintas2 }), ctx);
  assert.equal(h2.patches?.length ?? 0, 0);
});

test('USG obstetri FINAL ikut fase KIA_LANJUT (ANC_PNC aktif): Observation biometri, kunci usg_<LOINC>', () => {
  const usg = { id: 12, jenis: 'OBSTETRI', status: 'FINAL', waktu: '2026-11-20 09:00:00', dokter_ihs: 'N100', dokter_nama: 'dr. Uji, Sp.OG',
    uk_usg_hari: 259, hpl_usg: '2026-12-11', detail: { janin: [{ bpd_mm: 90, hc_mm: 320, ac_mm: 310, fl_mm: 70, djj: 140, presentasi: 'KEPALA' }] }, hasil_hitung: { janin: [{ tbj: { gram: 2900 } }], afi_cm: 12 } };
  const h = buildKiaLanjut(dataDasar({ ANC_PNC: true }, { anc: [], usg: [usg] }), ctx);
  const kodeUsg = h.meta.filter((m) => m.entitas.startsWith('usg_')).map((m) => m.entitas);
  for (const k of ['usg_11820-8', 'usg_11984-2', 'usg_11979-2', 'usg_11963-6', 'usg_11727-5', 'usg_11948-7', 'usg_11627-7', 'usg_11888-5', 'usg_11781-2']) assert.ok(kodeUsg.includes(k), k);
  assert.ok(h.meta.every((m) => !m.entitas.startsWith('usg_') || m.entitas_id === 12));
  // Use case nonaktif → tidak dikirim.
  assert.equal(buildKiaLanjut(dataDasar({ ANC_PNC: false }, { anc: [], usg: [usg] }), ctx).bundle, null);
});
