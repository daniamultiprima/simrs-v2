/**
 * FASE GIGI — odontogram (N2-12). Fungsi MURNI, diuji di tests/satusehat-usecase-b2.test.js.
 *
 * Sumber: Playbook Rawat Jalan Gigi v1.5 (7 Agu 2024) https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rawat-jalan-gigi/
 * + Lampiran Terminologi Gigi (Lampiran 1 gigi FDI → SNOMED, 4 permukaan, 5 keadaan, 6 bahan restorasi,
 * 7 restorasi, 8 bahan protesa, 9 protesa, 10 oklusi). Display bodySite = display SNOMED CT (pola
 * "Structure of permanent|deciduous maxillary|mandibular right|left <gigi> tooth", diverifikasi seluruhnya
 * di tx.fhir.org 2026-11-17). Sumber data: odonto_pemeriksaan berstatus FINAL.
 *
 *  Odontogram per gigi/permukaan: Observation category exam, code clinical-term OC000061
 *    "Pemeriksaan Odontogram", valueBoolean true, bodySite = gigi, component permukaan (LOINC 32889-8)
 *    + component kondisi: Keadaan 278544002 / Bahan Restorasi 432680005 / Restorasi 251335007 /
 *    Bahan Protesa 256509009 / Protesa LOINC 34026-5.
 *  Oklusi 25272006 · Torus palatinus 46752004 · Torus mandibularis 11625007 · Palatum LOINC 32460-8 ·
 *  Diastema 734009000 · Gigi anomali 81256000 · Lain-lain OC000060 · D/M/F-T 251319000/251317003/251318008.
 *
 * ASUMSI: satu Observation per gigi × permukaan × kondisi (playbook tidak merinci pemecahan);
 * permukaan Insisal (I) tidak punya kode di Lampiran 4 → dikirim tanpa komponen permukaan (peringatan);
 * kondisi migrasi/rotasi (mig/rot) hanya ada di value set oklusi → tidak dikirim per gigi (peringatan);
 * def-t gigi sulung tidak punya kode → tidak dikirim; nilai D/M/F dikirim valueInteger (Tabel 2).
 */
import { CS, fhirDateTime } from '../fhir.util.js';
import { prasyaratDasar, refEncounter, refNakes, refPasien } from './fhir-dasar.js';
import { KAT_EXAM, KCT, aktif, cc, hasilKosong, nonaktif, obs, pengumpul } from './usecase-dasar.js';

/** Lampiran 1 — kode SNOMED per gigi FDI. */
const KODE_GIGI = {
  11: '422653006', 12: '424877001', 13: '860767006', 14: '57826002', 15: '36492000', 16: '865995000', 17: '863902006', 18: '68085002',
  21: '424399000', 22: '423185002', 23: '860780009', 24: '61897005', 25: '23226009', 26: '865988009', 27: '863901004', 28: '87704003',
  31: '425106001', 32: '423331005', 33: '860782001', 34: '2400006', 35: '24573005', 36: '866006002', 37: '863898000', 38: '74344005',
  41: '424575004', 42: '423937004', 43: '860785004', 44: '80140008', 45: '8873007', 46: '866005003', 47: '863899008', 48: '38994002',
  51: '88824007', 52: '65624003', 53: '30618001', 54: '17505006', 55: '27855007',
  61: '51678005', 62: '43622005', 63: '73937000', 64: '45234009', 65: '51943008',
  71: '89552004', 72: '14770005', 73: '43281008', 74: '38896004', 75: '49330006',
  81: '67834006', 82: '22445006', 83: '6062009', 84: '58646007', 85: '61868007',
};
const NAMA_TETAP = ['', 'central incisor', 'lateral incisor', 'canine', 'first premolar', 'second premolar', 'first molar', 'second molar', 'third molar'];
const NAMA_SULUNG = ['', 'central incisor', 'lateral incisor', 'canine', 'first molar', 'second molar'];

/** FDI → [kode SNOMED, display]; null bila bukan nomor gigi sah. */
export function gigiSnomed(fdi) {
  const kode = KODE_GIGI[Number(fdi)];
  if (!kode) return null;
  const q = Math.floor(Number(fdi) / 10);
  const n = Number(fdi) % 10;
  const sulung = q >= 5;
  const rahang = [1, 2, 5, 6].includes(q) ? 'maxillary' : 'mandibular';
  const sisi = [1, 4, 5, 8].includes(q) ? 'right' : 'left';
  return [kode, `Structure of ${sulung ? 'deciduous' : 'permanent'} ${rahang} ${sisi} ${(sulung ? NAMA_SULUNG : NAMA_TETAP)[n]} tooth`];
}

/** Lampiran 4 — permukaan (B & V → Buccalis; P & L → Palatal-lingual). */
export const PERMUKAAN_SNOMED = {
  M: ['710099007', 'Mesial'],
  D: ['46053002', 'Distal'],
  O: ['257885003', 'Occlusion-action'],
  B: ['302990001', 'Buccalis'],
  V: ['302990001', 'Buccalis'],
  P: ['255579002', 'Palatal-lingual'],
  L: ['255579002', 'Palatal-lingual'],
};
const K_KEADAAN = cc(CS.snomed, '278544002', 'Tooth finding');
const K_BAHAN = cc(CS.snomed, '432680005', 'Dental filling material');
const K_RESTORASI = cc(CS.snomed, '251335007', 'Dental restoration or prosthesis shade');
const K_BAHAN_PROTESA = cc(CS.snomed, '256509009', 'Maxillofacial prosthesis and appliance material');
const K_PROTESA = cc(CS.loinc, '34026-5', 'Dental prosthesis');
const sn = (code, display) => ({ system: CS.snomed, code, display });
const kct = (code, display) => ({ system: KCT, code, display });
/** Kode kondisi odontogram v2 → [komponen, coding nilai] (Lampiran 5–9). */
export const KONDISI_GIGI = {
  car: [K_KEADAAN, sn('80967001', 'Dental caries')],
  non: [K_KEADAAN, kct('OV000090', 'Gigi tidak ada/ tidak diketahui')],
  une: [K_KEADAAN, sn('278658009', 'Tooth Unerupted')],
  pre: [K_KEADAAN, sn('278660006', 'Tooth partially erupted')],
  ano: [K_KEADAAN, kct('OV000091', 'Anomali')],
  cfr: [K_KEADAAN, sn('278590005', 'Fractured dental crown')],
  nvt: [K_KEADAAN, kct('OV000092', 'Gigi Non-Vital')],
  rrx: [K_KEADAAN, kct('OV000093', 'Sisa Akar')],
  mis: [K_KEADAAN, sn('234948008', 'Tooth absent')],
  amf: [K_BAHAN, sn('256447001', 'Amalgam (silver) dental filling material')],
  gif: [K_BAHAN, sn('256454007', 'Glass-ionomer dental material')],
  cof: [K_BAHAN, sn('256452006', 'Composite dental filling material')],
  fis: [K_BAHAN, sn('256455008', 'Fissure sealant material')],
  inl: [K_RESTORASI, sn('272287005', 'Inlay dental restoration')],
  onl: [K_RESTORASI, sn('277487004', 'Onlay dental restoration')],
  rct: [K_RESTORASI, sn('706370006', 'Root canal post')],
  fmc: [K_RESTORASI, sn('468240009', 'Dental crown, metal')],
  poc: [K_RESTORASI, sn('468254001', 'Dental crown, ceramic')],
  mpc: [K_RESTORASI, sn('468778007', 'Metal dental crown with ceramic coating')],
  gmc: [K_RESTORASI, sn('272291000', 'Full gold crown')],
  ipx: [K_RESTORASI, sn('468993001', 'Dental implant system')],
  meb: [K_RESTORASI, kct('OV000094', 'Metal Bridge')],
  pob: [K_RESTORASI, kct('OV000095', 'Porcelain Bridge')],
  pon: [K_RESTORASI, sn('260930001', 'Pontic')],
  abu: [K_RESTORASI, sn('707144009', 'Finding of condition of abutment tooth')],
  prd: [K_PROTESA, sn('272256008', 'Partial denture')],
  fld: [K_PROTESA, sn('272253000', 'Full/full dentures')],
  acr: [K_BAHAN_PROTESA, sn('256511000', 'Acrylic dental material')],
};
export const OKLUSI = { NORMAL_BITE: sn('278683009', 'No malocclusion'), CROSS_BITE: sn('109495004', 'Crossbite'), STEEP_BITE: sn('60476005', 'Deep overbite') };
export const TORUS_PALATINUS = {
  TIDAK_ADA: kct('OV000074', 'Tidak ada Torus Palatinus'), KECIL: kct('OV000075', 'Torus Palatinus Kecil'), SEDANG: kct('OV000076', 'Torus Palatinus Sedang'),
  BESAR: kct('OV000077', 'Torus Palatinus Besar'), MULTIPEL: kct('OV000078', 'Multiple Torus Palatinus'),
};
export const TORUS_MANDIBULARIS = {
  TIDAK_ADA: kct('OV000079', 'Tidak ada Torus Mandibularis'), SISI_KIRI: kct('OV000080', 'Torus Mandibularis Sisi Kiri'),
  SISI_KANAN: kct('OV000081', 'Torus Mandibularis Sisi Kanan'), KEDUA_SISI: kct('OV000082', 'Torus Mandibularis pada Kedua Sisi'),
};
export const PALATUM = { DALAM: kct('OV000083', 'Palatum Dalam'), SEDANG: kct('OV000084', 'Palatum Sedang'), RENDAH: kct('OV000085', 'Palatum Rendah') };

/** Pecah isi odonto_gigi menjadi daftar temuan { gigi, permukaan|null, kode }. */
export function temuanGigi(gigi = []) {
  const out = [];
  for (const g of gigi) {
    if (g.kondisi) out.push({ gigi: Number(g.gigi), permukaan: null, kode: g.kondisi });
    for (const [p, kode] of Object.entries(g.permukaan ?? {})) if (kode) out.push({ gigi: Number(g.gigi), permukaan: p, kode });
  }
  return out;
}

export function buildGigi(data, ctx) {
  const o = data.useCase?.odontogram;
  if (!o) return hasilKosong();
  if (!aktif(data, 'GIGI')) return nonaktif('Gigi');
  const missing = [];
  const warnings = [];
  prasyaratDasar(data, ctx, missing);
  const encounter = refEncounter(ctx, missing);
  if (!refNakes(o.dokter)) missing.push(`Dokter gigi pemeriksa (${o.dokter?.nama ?? '-'}) belum memiliki IHS`);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };
  const c = pengumpul(ctx, data);
  const dasar = { category: KAT_EXAM, subject: refPasien(data), encounter, performer: [refNakes(o.dokter)], effective: fhirDateTime(o.tanggal) };
  const lewat = new Set();

  for (const t of temuanGigi(o.gigi)) {
    const g = gigiSnomed(t.gigi);
    const k = KONDISI_GIGI[t.kode];
    if (!g) continue;
    if (!k) {
      lewat.add(`kondisi "${t.kode}"`);
      continue;
    }
    const component = [];
    if (t.permukaan) {
      const p = PERMUKAAN_SNOMED[t.permukaan];
      if (p) component.push({ code: cc(CS.loinc, '32889-8', 'Surface [Identifier] Tooth'), valueCodeableConcept: cc(CS.snomed, p[0], p[1]) });
      else lewat.add(`permukaan ${t.permukaan} (dikirim tanpa komponen permukaan)`);
    }
    component.push({ code: k[0], valueCodeableConcept: { coding: [k[1]] } });
    c.add(`odonto_${t.gigi}_${t.permukaan ?? 'G'}_${t.kode}`, o.id, obs({ ...dasar, code: cc(KCT, 'OC000061', 'Pemeriksaan Odontogram'), bodySite: cc(CS.snomed, g[0], g[1]), component, value: { valueBoolean: true } }));
  }
  if (lewat.size) warnings.push(`Odontogram: tidak ada padanan kode playbook untuk ${[...lewat].join(', ')}`);

  const tunggal = (entitas, code, value) => c.add(entitas, o.id, obs({ ...dasar, code, value }));
  if (OKLUSI[o.oklusi]) tunggal('odonto_oklusi', cc(CS.snomed, '25272006', 'Dental occlusion'), { valueCodeableConcept: { coding: [OKLUSI[o.oklusi]] } });
  if (TORUS_PALATINUS[o.torus_palatinus]) tunggal('odonto_torus_pal', cc(CS.snomed, '46752004', 'Torus palatinus'), { valueCodeableConcept: { coding: [TORUS_PALATINUS[o.torus_palatinus]] } });
  if (TORUS_MANDIBULARIS[o.torus_mandibularis]) tunggal('odonto_torus_man', cc(CS.snomed, '11625007', 'Torus mandibularis'), { valueCodeableConcept: { coding: [TORUS_MANDIBULARIS[o.torus_mandibularis]] } });
  if (PALATUM[o.palatum]) tunggal('odonto_palatum', cc(CS.loinc, '32460-8', 'Physical findings of Palate'), { valueCodeableConcept: { coding: [PALATUM[o.palatum]] } });
  const ada = (v) => String(v ?? '').trim();
  tunggal('odonto_diastema', cc(CS.snomed, '734009000', 'Diastema of teeth'), {
    valueCodeableConcept: ada(o.diastema) ? { coding: [kct('OV000087', 'Ada Diastema')], text: ada(o.diastema).slice(0, 255) } : { coding: [kct('OV000086', 'Tidak Ada Diastema')] },
  });
  tunggal('odonto_anomali', cc(CS.snomed, '81256000', 'Anomaly of tooth position'), {
    valueCodeableConcept: ada(o.gigi_anomali) ? { coding: [kct('OV000089', 'Ada Gigi Anomali')], text: ada(o.gigi_anomali).slice(0, 255) } : { coding: [kct('OV000088', 'Tidak Ada Gigi Anomali')] },
  });
  if (ada(o.lain_lain)) tunggal('odonto_lain', cc(KCT, 'OC000060', 'Kondisi Gigi dan Mulut Lainnya'), { valueString: ada(o.lain_lain).slice(0, 2000) });
  tunggal('odonto_dmf_d', cc(CS.snomed, '251319000', 'Decayed tooth count'), { valueInteger: Number(o.d_tetap ?? 0) });
  tunggal('odonto_dmf_m', cc(CS.snomed, '251317003', 'Missing tooth count'), { valueInteger: Number(o.m_tetap ?? 0) });
  tunggal('odonto_dmf_f', cc(CS.snomed, '251318008', 'Filled tooth count'), { valueInteger: Number(o.f_tetap ?? 0) });
  return c.hasil(warnings, []);
}
