/**
 * FASE KELAHIRAN — Data Kelahiran → akta kelahiran digital SIAK (N2-11) & FASE KIA — INC, Neonatus,
 * SHK (N2-12). Fungsi MURNI.
 *
 * Sumber (dibaca 2026-11-17):
 *  - Data Kelahiran v1.0 (26 Jun 2026, HANYA sandbox) https://satusehat.kemkes.go.id/platform/docs/id/interoperability/data-kelahiran/
 *    + Lampiran Terminologi Data Kelahiran (Lampiran 1–6).
 *  - INC v2.7, Neonatus v2.6, SHK v2.1 (2024) — interoperability/{inc,neonatus,shk}/.
 *
 * KELAHIRAN (per bayi lahir hidup, form akta status SIAP; dikirim pada kunjungan persalinan IBU):
 *   RelatedPerson ibu (v3-RoleCode NMTH) · ayah (NFTH) · pelapor (pelapor-kelahiran) · saksi (saksi-kelahiran)
 *   Observation bayi: 8339-4 (+interpretasi Lampiran 2) · 89269-5 · 72150-6 (Lampiran 3) · 57715-5 ·
 *     365475008 · 883-9 · 882-1 (Lampiran 6) · tgl-lapor-kelahiran; ibu: OC000013 penolong (Lampiran 4)
 *   DocumentReference surat-lahir / dokumen-buku-nikah / surat-kuasa (attachment base64)
 *   Task akta: status requested, intent instance-order, priority routine, SNOMED 444561001,
 *     requester & owner = Organization RS, for = Patient bayi, encounter = Encounter persalinan ibu.
 * KIA (dikirim pada kunjungan masing-masing):
 *   ibu  : 18185-9 usia gestasi · 93857-1 waktu persalinan · 57071-3 cara persalinan · OC000013 penolong ·
 *          11996-6 / 11977-6 / 69043-8 G-P-A (Catatan Kebidanan) — hanya bila ada catatan kelahiran
 *   bayi : APGAR 9272-6 / 9274-2 / 9271-8 (+interpretasi) · 8339-4 · 89269-5 · 8290-9 · 57715-5 ·
 *          76516-4 · Procedure IMD (440626008 / 431868002) · Procedure SHK 400984005 (kegiatan "shk")
 *
 * ASUMSI: (1) Observation bayi memakai Encounter bayi bila ada; bayi tanpa kunjungan sendiri (ibu tidak
 * rawat inap) memakai Encounter persalinan ibu (peringatan). (2) DocumentReference.identifier wajib
 * tetapi system-nya tidak dipublikasikan → http://sys-ids.kemkes.go.id/documentreference/{org} (pola
 * sys-ids resource lain). (3) Ekstensi Patient (Religion, FamilyRelationshipStatus, HeadofFamilyName),
 * nomor KK & DocumentReference.extension marriageDate TIDAK dikirim: URL ekstensinya tidak dipublikasikan
 * — disimpan lokal & dicetak. (4) LOINC golongan darah memakai http://loinc.org (playbook menulis https).
 * (5) Cara lahir "spontan dengan penyulit" tidak punya padanan kode → tidak dikirim (peringatan).
 * Bundle sampel/hasil SHK (ServiceRequest+Specimen DBS) tidak dikirim: field wajib (transportedTime,
 * lab rujukan) tidak tercatat di v2 — hasil TSH ber-LOINC 29575-8 tetap terkirim lewat fase LAB.
 */
import { CS, fhirDateTime } from '../fhir.util.js';
import { prasyaratDasar, ref, refEncounter, refNakes, refPasien } from './fhir-dasar.js';
import { KAT_LAB, KAT_SURVEY, KAT_VITAL, aktif, cc, hasilKosong, nonaktif, obs, pengumpul, qty } from './usecase-dasar.js';

const KT = CS.kemkes;
const KCT = 'http://terminology.kemkes.go.id/CodeSystem/clinical-term';
const ROLE = 'http://terminology.hl7.org/CodeSystem/v3-RoleCode';
const KT_SLASH = 'http://terminology.kemkes.go.id/'; // persis Tabel 6 (relasi pelapor & saksi)
const ORG_TYPE = 'http://terminology.kemkes.go.id/CodeSystem/organization-type';

/** Lampiran 3 — lokasi persalinan. */
export const LOKASI_PERSALINAN = {
  RUMAH: ['Rumah', CS.snomed, '264362003', 'Home'],
  POLINDES: ['Polindes', ORG_TYPE, 'OT000001', 'Polindes'],
  PUSTU: ['Pustu', ORG_TYPE, 'OT000002', 'Pustu'],
  PUSKESMAS: ['Puskesmas', ORG_TYPE, '102', 'Pusat Kesehatan Masyarakat'],
  KLINIK: ['Klinik', ORG_TYPE, '103', 'Klinik'],
  RUMAH_BERSALIN: ['Rumah Bersalin', ORG_TYPE, 'OT000008', 'Rumah Bersalin'],
  RSIA: ['Rumah Sakit Ibu dan Anak', CS.snomed, '82242000', 'Children’s hospital'],
  RUMAH_SAKIT: ['Rumah Sakit', ORG_TYPE, '104', 'Rumah Sakit'],
  RS_ODHA: ['RS ODHA', ORG_TYPE, 'OT000003', 'RS ODHA'],
  BPM: ['Bidan Praktek Mandiri', ORG_TYPE, 'OT000004', 'Bidan Praktek Mandiri'],
};
/** Lampiran 1 — agama bayi (disimpan lokal; ekstensi Religion tidak dikirim). */
export const AGAMA_BAYI = { ISLAM: 'Islam', PROTESTAN: 'Kristen (Protestan)', KATOLIK: 'Katolik', HINDU: 'Hindu', BUDDHA: 'Budha', KONGHUCU: 'Konghucu', PENGHAYAT: 'Penghayat' };
/** Lampiran 5 — status bayi dalam hubungan keluarga (lokal). */
export const HUBUNGAN_KELUARGA = { CHILD: 'Anak', INLAW: 'Menantu', GRNDCHILD: 'Cucu', EXT: 'Famili lain', O: 'Lainnya' };
const GOLDAR = { A: ['LA19710-5', 'Group A'], B: ['LA19709-7', 'Group B'], O: ['LA19708-9', 'Group O'], AB: ['LA28449-9', 'Group AB'] };
const GOLDAR_RH = {
  'A+': ['LA21325-8', 'A Pos'], 'A-': ['LA21326-6', 'A Neg'], 'B+': ['LA21327-4', 'B Pos'], 'B-': ['LA21328-2', 'B Neg'],
  'AB+': ['LA21323-3', 'AB Pos'], 'AB-': ['LA21324-1', 'AB Neg'], 'O+': ['LA21321-7', 'O Pos'], 'O-': ['LA21322-5', 'O Neg'],
};
export const DOKUMEN_AKTA = {
  SKL: ['surat-lahir', 'Surat Keterangan Lahir'],
  BUKU_NIKAH: ['dokumen-buku-nikah', 'Dokumen Buku Nikah'],
  SURAT_KUASA: ['surat-kuasa', 'Surat Kuasa'],
};
const PIHAK = {
  ibu: [ROLE, 'NMTH', 'natural mother'],
  ayah: [ROLE, 'NFTH', 'natural father'],
  pelapor: [KT_SLASH, 'pelapor-kelahiran', 'Pelapor Kelahiran'],
  saksi: [KT_SLASH, 'saksi-kelahiran', 'Saksi Kelahiran'],
};

/** Lampiran 2 (Data Kelahiran) / Lampiran 3 (INC) — interpretasi berat lahir. */
export function interpretasiBeratLahir(gram) {
  const g = Number(gram);
  if (!Number.isFinite(g) || g <= 0) return null;
  if (g >= 4000) return cc(CS.snomed, '276613009', 'High birth weight', 'BBLB');
  if (g >= 2500) return cc(CS.snomed, '276712009', 'Normal birth weight', 'BBLC');
  if (g >= 1500) return cc(CS.snomed, '276610007', 'Low birth weight infant', 'BBLR');
  if (g >= 1000) return cc(CS.snomed, '276611006', 'Very low birth weight infant', 'BBLSR');
  return cc(CS.snomed, '276612004', 'Extremely low birth weight', 'BLASR');
}
/** Interpretasi skor APGAR (INC v2.7). */
export function interpretasiApgar(skor) {
  const s = Number(skor);
  if (!Number.isInteger(s) || s < 0 || s > 10) return null;
  if (s <= 3) return cc(CS.snomed, '57284007', 'Severe birth asphyxia');
  if (s <= 6) return cc(CS.snomed, '77362009', 'Mild to moderate birth asphyxia');
  return cc(CS.snomed, '275307002', 'Apgar normal');
}
/** Penolong persalinan (Lampiran 4) dari profesi nakes. */
export function kodePenolong(p) {
  if (!p?.profesi) return null;
  if (p.profesi === 'BIDAN') return { system: CS.snomed, code: '309453006', display: 'Registered midwife' };
  if (p.profesi === 'DOKTER_SPESIALIS' && /obgyn|obstetri|kandungan|sp\.?\s*og|kebidanan/i.test(String(p.spesialisasi ?? ''))) return { system: CS.snomed, code: '11935004', display: 'Obstetrician Occupation' };
  if (['DOKTER', 'DOKTER_SPESIALIS'].includes(p.profesi)) return { system: CS.snomed, code: '309343006', display: 'Physician Occupation' };
  return { system: CS.snomed, code: '74964007', display: 'Other' };
}
/** Cara persalinan → 57071-3 Obstetric delivery method (INC). */
export const CARA_PERSALINAN = {
  SPONTAN: ['48782003', 'Delivery normal'],
  VAKUM: ['200138003', 'Vacuum extractor delivery - delivered'],
  FORSEP: ['200130005', 'Forceps delivery - delivered'],
  SC: ['200144004', 'Deliveries by cesarean'],
};
const jamLahir = (w) => String(w ?? '').slice(11, 19) || null;

function relatedPerson(peran, p, bayiRef) {
  const [system, code, display] = PIHAK[peran];
  const telecom = [p.no_hp && { system: 'phone', value: p.no_hp, use: 'mobile' }, p.email && { system: 'email', value: p.email, use: 'home' }].filter(Boolean);
  return {
    resourceType: 'RelatedPerson',
    active: true,
    identifier: [{ use: 'official', system: CS.nik, value: p.nik }],
    patient: bayiRef,
    relationship: [cc(system, code, display)],
    name: [{ use: 'official', text: p.nama }],
    ...(telecom.length ? { telecom } : {}),
    ...(p.tanggal_lahir ? { birthDate: String(p.tanggal_lahir).slice(0, 10) } : {}),
  };
}

/** Observation bayi (dipakai fase KELAHIRAN & KIA dengan kunci entitas yang sama → tidak dikirim dua kali). */
function obsBayi(c, l, dasar) {
  const out = [];
  if (l.berat_lahir_gram) out.push(c.add('kia_lahir_bb', l.id, obs({ ...dasar, category: KAT_VITAL, code: cc(CS.loinc, '8339-4', 'Birth weight Measured'), interpretation: interpretasiBeratLahir(l.berat_lahir_gram), value: { valueQuantity: qty(l.berat_lahir_gram, 'g') } })));
  if (l.panjang_badan_cm) out.push(c.add('kia_lahir_pb', l.id, obs({ ...dasar, category: KAT_VITAL, code: cc(CS.loinc, '89269-5', 'Body height Measured --at birth'), value: { valueQuantity: qty(l.panjang_badan_cm, 'cm') } })));
  if (jamLahir(l.waktu_lahir)) out.push(c.add('kia_lahir_jam', l.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '57715-5', 'Birth time'), value: { valueTime: jamLahir(l.waktu_lahir) } })));
  return out;
}

function obsPenolong(c, l, dasarIbu) {
  const kp = kodePenolong(l.penolong);
  if (!kp) return null;
  return c.add('kia_lahir_penolong', l.id, obs({ ...dasarIbu, category: KAT_SURVEY, code: cc(KCT, 'OC000013', 'Penolong Persalinan'), value: { valueCodeableConcept: { coding: [kp] } } }));
}

/** Encounter bayi (bila ada & terkirim) atau Encounter ibu. */
function encounterBayi(l, encIbu, warnings) {
  if (l.bayi?.encounter_id) return ref('Encounter', l.bayi.encounter_id);
  warnings.push(`Bayi ke-${l.urutan}: belum ada Encounter bayi sendiri — Observation bayi memakai Encounter persalinan ibu`);
  return encIbu;
}

export function buildKelahiran(data, ctx) {
  const list = (data.useCase?.kelahiran ?? []).filter((l) => l.akta?.status === 'SIAP' && l.status_lahir === 'HIDUP');
  if (!list.length) return hasilKosong();
  if (!aktif(data, 'KELAHIRAN')) return nonaktif('Data Kelahiran');
  const missing = [];
  const warnings = [];
  prasyaratDasar(data, ctx, missing);
  const encIbu = refEncounter(ctx, missing);
  for (const l of list) {
    if (!l.bayi?.ihs) missing.push(`Bayi ke-${l.urutan} (${l.bayi?.nama ?? 'belum terdaftar'}) belum memiliki IHS — daftarkan bayi ke SATUSEHAT dengan NIK ibu`);
    for (const k of ['skl', 'buku_nikah', 'surat_kuasa']) if (l.akta.dokumen?.[k]?.galat) missing.push(`Bayi ke-${l.urutan}: ${l.akta.dokumen[k].galat}`);
  }
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = pengumpul(ctx, data);
  const ibu = refPasien(data);
  for (const l of list) {
    const a = l.akta;
    const bayi = ref('Patient', l.bayi.ihs, l.bayi.nama);
    const effective = fhirDateTime(l.waktu_lahir);
    const performer = [refNakes(l.penolong)];
    const dasar = { subject: bayi, encounter: encounterBayi(l, encIbu, warnings), effective, performer };
    obsBayi(c, l, dasar);
    obsPenolong(c, l, { subject: ibu, encounter: encIbu, effective, performer });
    const lok = LOKASI_PERSALINAN[a.lokasi_persalinan];
    if (lok) c.add('kia_lahir_lokasi', l.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '72150-6', 'Delivery location'), value: { valueCodeableConcept: cc(lok[1], lok[2], lok[3], lok[0]) } }));
    if (a.anak_ke) c.add('kelahiran_anak_ke', l.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.snomed, '365475008', 'Place in family order'), value: { valueInteger: Number(a.anak_ke) } }));
    if (a.golongan_darah && GOLDAR[a.golongan_darah]) {
      const [kode, disp] = GOLDAR[a.golongan_darah];
      c.add('kelahiran_goldar', l.id, obs({ ...dasar, category: KAT_LAB, code: cc(CS.loinc, '883-9', 'ABO group [Type] in Blood'), value: { valueCodeableConcept: cc(CS.loinc, kode, disp, a.golongan_darah) } }));
      const rh = a.rhesus ? GOLDAR_RH[`${a.golongan_darah}${a.rhesus === 'POS' ? '+' : '-'}`] : null;
      if (rh) c.add('kelahiran_goldar_rh', l.id, obs({ ...dasar, category: KAT_LAB, code: cc(CS.loinc, '882-1', 'ABO and Rh group [Type] in Blood'), value: { valueCodeableConcept: cc(CS.loinc, rh[0], rh[1]) } }));
    }
    if (a.tanggal_lapor) c.add('kelahiran_tgl_lapor', l.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'tgl-lapor-kelahiran', 'Tanggal Lapor Kelahiran'), value: { valueDateTime: fhirDateTime(a.tanggal_lapor) } }));

    const pihak = a.pihak ?? {};
    for (const peran of ['ibu', 'ayah', 'pelapor']) if (pihak[peran]?.nik) c.add(`kelahiran_rp_${peran}`, l.id, relatedPerson(peran, pihak[peran], bayi));
    (pihak.saksi ?? []).slice(0, 2).forEach((s, i) => s?.nik && c.add(`kelahiran_rp_saksi${i + 1}`, l.id, relatedPerson('saksi', s, bayi)));

    for (const [kunciDok, [code, display]] of Object.entries(DOKUMEN_AKTA)) {
      const dok = a.dokumen?.[kunciDok.toLowerCase()];
      if (!dok?.data) continue;
      c.add(`kelahiran_doc_${kunciDok.toLowerCase()}`, l.id, {
        resourceType: 'DocumentReference',
        identifier: [{ system: `http://sys-ids.kemkes.go.id/documentreference/${ctx.orgId}`, value: `AKTA-${l.id}-${code}` }],
        status: 'current',
        docStatus: 'final',
        type: cc(KT, code, display),
        subject: bayi,
        date: fhirDateTime(dok.created_at) ?? effective,
        custodian: ref('Organization', ctx.orgId),
        content: [{ attachment: { contentType: dok.mime, data: dok.data, title: dok.nama } }],
        context: { encounter: [encIbu] },
      });
    }
    if (a.tanggal_perkawinan) warnings.push(`Bayi ke-${l.urutan}: tanggal perkawinan disimpan lokal (URL ekstensi marriageDate belum dipublikasikan)`);
    c.add('kelahiran_task', l.id, {
      resourceType: 'Task',
      status: 'requested',
      intent: 'instance-order',
      priority: 'routine',
      code: cc(CS.snomed, '444561001', 'Birth certificate'),
      for: bayi,
      encounter: encIbu,
      authoredOn: fhirDateTime(a.updated_at ?? a.created_at),
      lastModified: fhirDateTime(a.updated_at ?? a.created_at),
      requester: ref('Organization', ctx.orgId),
      owner: ref('Organization', ctx.orgId),
    });
  }
  return c.hasil(warnings, []);
}

export function buildKia(data, ctx) {
  const ibuList = data.useCase?.kelahiran ?? [];
  const bayiRow = data.useCase?.lahirBayi ?? null;
  const shk = data.useCase?.shk ?? [];
  if (!ibuList.length && !bayiRow && !shk.length) return hasilKosong();
  if (!aktif(data, 'KIA')) return nonaktif('INC/Neonatus/SHK');
  const missing = [];
  const warnings = [];
  prasyaratDasar(data, ctx, missing);
  const enc = refEncounter(ctx, missing);
  if (missing.length) return { bundle: null, meta: [], warnings, missing };
  const c = pengumpul(ctx, data);
  const subject = refPasien(data);

  // ---- INC: ibu (kunjungan persalinan) ----
  if (ibuList.length) {
    const pertama = ibuList[0];
    const dasar = (l) => ({ subject, encounter: enc, effective: fhirDateTime(l.waktu_lahir), performer: [refNakes(l.penolong)] });
    const gestasi = ibuList.find((l) => l.usia_gestasi_minggu);
    if (gestasi) c.add('kia_inc_gestasi', gestasi.id, obs({ ...dasar(gestasi), category: KAT_SURVEY, code: cc(CS.loinc, '18185-9', 'Gestational age'), value: { valueQuantity: qty(gestasi.usia_gestasi_minggu, 'wk') } }));
    for (const l of ibuList) {
      c.add('kia_inc_waktu', l.id, obs({ ...dasar(l), category: KAT_SURVEY, code: cc(CS.loinc, '93857-1', 'Date and time of obstetric delivery'), value: { valueDateTime: fhirDateTime(l.waktu_lahir) } }));
      const cara = CARA_PERSALINAN[l.cara_lahir];
      if (cara) c.add('kia_inc_cara', l.id, obs({ ...dasar(l), category: KAT_SURVEY, code: cc(CS.loinc, '57071-3', 'Obstetric delivery method'), value: { valueCodeableConcept: cc(CS.snomed, cara[0], cara[1]) } }));
      else warnings.push(`Bayi ke-${l.urutan}: cara persalinan "${l.cara_lahir}" tidak memiliki kode di playbook INC — tidak dikirim`);
      obsPenolong(c, l, dasar(l));
    }
    const kb = data.useCase?.kebidanan;
    if (kb?.data) {
      const d0 = { subject, encounter: enc, effective: fhirDateTime(kb.waktu), performer: [refNakes(kb.penulis) ?? refNakes(pertama.penolong)] };
      const angka = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v)));
      if (angka(kb.data.gravida) != null) c.add('kia_inc_gravida', kb.id, obs({ ...d0, category: KAT_SURVEY, code: cc(CS.loinc, '11996-6', '[#] Pregnancies'), value: { valueInteger: angka(kb.data.gravida) } }));
      if (angka(kb.data.para) != null) c.add('kia_inc_para', kb.id, obs({ ...d0, category: KAT_SURVEY, code: cc(CS.loinc, '11977-6', '[#] Parity'), value: { valueInteger: angka(kb.data.para) } }));
      if (angka(kb.data.abortus) != null) c.add('kia_inc_abortus', kb.id, obs({ ...d0, category: KAT_SURVEY, code: cc(CS.loinc, '69043-8', 'Other pregnancy outcomes #'), value: { valueInteger: angka(kb.data.abortus) } }));
    }
  }

  // ---- Neonatus: bayi (kunjungan bayi) ----
  if (bayiRow) {
    const l = bayiRow;
    const dasar = { subject, encounter: enc, effective: fhirDateTime(l.waktu_lahir), performer: [refNakes(l.penolong)] };
    for (const [k, code, display] of [['apgar_1', '9272-6', '1 minute Apgar Score'], ['apgar_5', '9274-2', '5 minute Apgar Score'], ['apgar_10', '9271-8', '10 minute Apgar Score']]) {
      if (l[k] == null) continue;
      c.add(`kia_neo_${k}`, l.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, code, display), interpretation: interpretasiApgar(l[k]), value: { valueQuantity: qty(l[k], '{score}') } }));
    }
    obsBayi(c, l, dasar);
    if (l.lingkar_kepala_cm) c.add('kia_neo_lk', l.id, obs({ ...dasar, category: KAT_VITAL, code: cc(CS.loinc, '8290-9', 'Head Occipital-frontal circumference --at birth- by Tape measure'), value: { valueQuantity: qty(l.lingkar_kepala_cm, 'cm') } }));
    if (l.usia_gestasi_minggu) c.add('kia_neo_gestasi', l.id, obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '76516-4', 'Gestational age--at birth'), value: { valueQuantity: qty(l.usia_gestasi_minggu, 'wk') } }));
    c.add('kia_lahir_imd', l.id, {
      resourceType: 'Procedure',
      status: l.imd ? 'completed' : 'not-done',
      category: cc(CS.snomed, '440626008', 'Procedure related to breastfeeding'),
      code: cc(CS.snomed, '431868002', 'Initiation of breastfeeding'),
      subject,
      encounter: enc,
      ...(l.imd ? { performedDateTime: fhirDateTime(l.waktu_lahir) } : {}),
      ...(refNakes(l.penolong) ? { performer: [{ actor: refNakes(l.penolong) }] } : {}),
    });
  }
  for (const n of shk) {
    c.add('kia_neo_shk', n.id, {
      resourceType: 'Procedure',
      status: 'completed',
      category: cc(CS.snomed, '103693007', 'Diagnostic procedure'),
      code: cc(CS.snomed, '400984005', 'Congenital hypothyroidism screening test'),
      subject,
      encounter: enc,
      performedDateTime: fhirDateTime(n.tanggal),
    });
  }
  return c.hasil(warnings, []);
}
