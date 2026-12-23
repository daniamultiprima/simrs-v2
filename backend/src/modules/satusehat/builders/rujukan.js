/**
 * SATUSEHAT RUJUKAN — Playbook "Rujukan Pasien" v6.1 (21-08-2026), fungsi MURNI (tanpa DB/jaringan).
 * Sumber: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rujukan/ + berkas playbook
 * (PDF "Playbook Rujukan Pasien - Rawat Jalan, Rawat Inap, dan Rawat Darurat", dibaca 2026-11-17).
 * Diuji di tests/satusehat-b3.test.js.
 *
 * Kode PERSIS dari playbook (Bab C & Lampiran):
 *   Task.code (http://terminology.kemkes.go.id): referral-pre-request "Referral pre request" (Tabel 2),
 *     request-referral-candidate "Request for referral candidate" (Tabel 3–5),
 *     referral-approval-request "Referral approval request" (Tabel 8).
 *   Task.status/intent/priority: requested · instance-order · routine.
 *   Task.input.type: primary-diagnosis / secondary-diagnosis (valueCoding ICD-10), referral-criteria &
 *     area (valueReference "#id" → contained QuestionnaireResponse), referral-task (valueReference Organization),
 *     Tipe Perawatan: SNOMED 119270007 "Management procedure" → 737481003 / 737492002 / 385868005,
 *     Kelompok Layanan: kemkes TK000562 "Kelompok Layanan" → Lampiran 4 (TK000563–TK000586).
 *   Task.output: referral-criteria / area (Questionnaire), candidate-referral-facility (Organization),
 *     extension providerAttribute distance (km/m) · strata (dasar/madya/utama/paripurna) · bpjs-code;
 *     bed-availability (§2.2); response-referral-task → http://hl7.org/fhir/task-status accepted/rejected.
 *   Bundle.meta.tag kemkes referral-request "Referral request" (RJ) / referral-approval "Referral approval" (RI/IGD);
 *     Bundle.type transaction.
 *   ServiceRequest: status active, intent original-order, category SNOMED 3457005 "Patient referral",
 *     code Lampiran 1 (737492002 / 737481003 / 385868005 / 409014006 / 408989004), requester & performer
 *     Organization, performerType SNOMED occupation, locationCode jenis faskes + transportasi Lampiran 2
 *     (49122002 / 1285128001 / 465341007 / 71783008 / 90748009 / 74964007) + text No. registrasi ambulans,
 *     reasonReference Condition, basedOn CarePlan, identifier No. kartu asuransi
 *     https://sys-ids.kemkes.go.id/insurance-subscriber/{Org asuransi}.
 *     Balikan Nomor Rujukan Nasional: http://sys-ids.kemkes.go.id/referral-number-satusehat.
 *     Rujuk balik (§3): category tambahan http://terminology.kemkes.go.id/CodeSystem/clinical-term SR000007
 *     "Rujuk balik" → balikan http://sys-ids.kemkes.go.id/srb-number.
 *   CarePlan: identifier http://sys-ids.kemkes.go.id/careplan/authoring-organization = Org ID perujuk,
 *     author = petugas perujuk, category[0] Lampiran 3 (736271009 / 736353004 / kemkes TK000068 /
 *     773430001 / 736282001), category[1] 3457005, status active, intent plan, addresses Condition,
 *     activity.detail kind ServiceRequest|Appointment|DeviceRequest + status not-started, contributor = Org perujuk (v6.1).
 *   Fasyankes rujukan: PATCH Task (op replace — satu-satunya operasi PATCH yang didukung SATUSEHAT),
 *     Encounter.basedOn = ServiceRequest permintaan rujukan.
 *
 * ASUMSI (dicatat di laporan; perlu konfirmasi dengan kredensial SATUSEHAT Rujukan):
 *  - Respons SATUSEHAT Rujukan (Task kriteria/rekomendasi) dibaca dari balikan POST bila sudah memuat output,
 *    atau dicari dengan GET Task?based-on=Task/{id} (parameter pencarian standar FHIR R4).
 *  - URL extension providerAttribute/bed-availability tidak dipublikasikan → dibaca berdasarkan akhiran url.
 *  - Task tugas rujukan menaut CarePlan lewat Task.basedOn; Task rekomendasi disertakan apa adanya (PUT).
 *  - Kode "jenis pelayanan" pada CarePlan.activity memakai kode Lampiran 1 (tipe perawatan) karena kode
 *    Lampiran Standar Terminologi "Kebutuhan Rujukan" tidak dipublikasikan di halaman/playbook.
 *  - Alasan penolakan/penundaan dikirim di Task.note (elemen Task resmi), selain output accepted/rejected.
 *  - Rujukan maternal/neonatal mengikuti alur rawat inap (persetujuan faskes tujuan).
 */
import { CS, SYS, fhirDateTime, uuid } from '../fhir.util.js';
import { clean, ref } from './fhir-dasar.js';

export const SIS = {
  nomorRujukan: 'http://sys-ids.kemkes.go.id/referral-number-satusehat',
  nomorRujukBalik: 'http://sys-ids.kemkes.go.id/srb-number',
  asuransi: (org) => `https://sys-ids.kemkes.go.id/insurance-subscriber/${org}`,
  careplanPerujuk: 'http://sys-ids.kemkes.go.id/careplan/authoring-organization',
  taskStatus: 'http://hl7.org/fhir/task-status',
};

export const TASK_KODE = {
  PRA: { system: CS.kemkes, code: 'referral-pre-request', display: 'Referral pre request' },
  KANDIDAT: { system: CS.kemkes, code: 'request-referral-candidate', display: 'Request for referral candidate' },
  TUGAS: { system: CS.kemkes, code: 'referral-approval-request', display: 'Referral approval request' },
};
const KEMKES = (code, display) => ({ system: CS.kemkes, code, display });
export const IO = {
  primer: KEMKES('primary-diagnosis', 'Primary diagnosis'),
  sekunder: KEMKES('secondary-diagnosis', 'Secondary diagnosis'),
  kriteria: KEMKES('referral-criteria', 'Referral criteria'),
  area: KEMKES('area', 'Area'),
  kandidat: KEMKES('candidate-referral-facility', 'Candidate referral facility'),
  tugas: KEMKES('referral-task', 'Referral task'),
  respon: KEMKES('response-referral-task', 'Response referral task'),
  kelompok: KEMKES('TK000562', 'Kelompok Layanan'),
  tipePerawatan: { system: CS.snomed, code: '119270007', display: 'Management procedure' },
};
const REFERRAL = { system: CS.snomed, code: '3457005', display: 'Patient referral' };
const RUJUK_BALIK = { system: CS.kemkesClinicalTerm, code: 'SR000007', display: 'Rujuk balik' };

/** Tipe perawatan → kode Lampiran 1 (ServiceRequest.code), Lampiran 3 (CarePlan.category), Task input. */
export const TIPE_PERAWATAN = {
  RAWAT_JALAN: {
    label: 'Rawat jalan',
    alur: 'RJ',
    sr: { system: CS.snomed, code: '737492002', display: 'Outpatient care management' },
    careplan: { system: CS.snomed, code: '736271009', display: 'Outpatient care plan' },
    kind: 'Appointment',
  },
  RAWAT_INAP: {
    label: 'Rawat inap',
    alur: 'PERSETUJUAN',
    sr: { system: CS.snomed, code: '737481003', display: 'Inpatient care management' },
    careplan: { system: CS.snomed, code: '736353004', display: 'Inpatient care plan' },
    kind: 'ServiceRequest',
  },
  RAWAT_DARURAT: {
    label: 'Rawat darurat',
    alur: 'PERSETUJUAN',
    sr: { system: CS.snomed, code: '385868005', display: 'Emergency treatment management' },
    careplan: { system: CS.kemkes, code: 'TK000068', display: 'Emergency care plan' },
    kind: 'ServiceRequest',
  },
  MATERNAL: {
    label: 'Maternal',
    alur: 'PERSETUJUAN',
    sr: { system: CS.snomed, code: '409014006', display: 'Delivery care management' },
    careplan: { system: CS.snomed, code: '773430001', display: 'Obstetric care plan' },
    kind: 'ServiceRequest',
    taskInput: '737481003',
  },
  NEONATAL: {
    label: 'Neonatal',
    alur: 'PERSETUJUAN',
    sr: { system: CS.snomed, code: '408989004', display: 'Newborn care management' },
    careplan: { system: CS.snomed, code: '736282001', display: 'Neonatal critical care plan' },
    kind: 'ServiceRequest',
    taskInput: '737481003',
  },
};
/** Nilai Task.input "Tipe Perawatan" (Tabel 4 butir 13) — hanya 3 kode. */
const TIPE_INPUT = {
  '737481003': 'Inpatient care management',
  '737492002': 'Outpatient care management',
  '385868005': 'Emergency treatment management',
};
export function kodeTipeInput(tipe) {
  const t = TIPE_PERAWATAN[tipe];
  const code = t?.taskInput ?? t?.sr.code;
  return TIPE_INPUT[code] ? { system: CS.snomed, code, display: TIPE_INPUT[code] } : null;
}

/** Lampiran 4 — Kelompok Layanan (Task.input.valueCoding). TK000562 adalah tipe input-nya. */
export const KELOMPOK_LAYANAN = [
  ['TK000563', 'Kelompok Layanan Jantung dan Pembuluh Darah'],
  ['TK000564', 'Kelompok Layanan Paru-Pernapasan'],
  ['TK000565', 'Kelompok Layanan Uronefro-Ginjal'],
  ['TK000566', 'Kelompok Layanan Neonatus'],
  ['TK000567', 'Kelompok Layanan Neoplasma'],
  ['TK000568', 'Kelompok Layanan Ibu dan Ginekologi'],
  ['TK000569', 'Kelompok Layanan Muskuloskeletal dan Jaringan Lunak'],
  ['TK000570', 'Kelompok Layanan THT'],
  ['TK000571', 'Kelompok Layanan Mata'],
  ['TK000572', 'Kelompok Layanan Kulit dan Kelamin'],
  ['TK000573', 'Kelompok Layanan Saraf Neurosain'],
  ['TK000574', 'Kelompok Layanan Infeksi dan Parasit'],
  ['TK000575', 'Kelompok Layanan Pencernaan dan Hepatobiliar'],
  ['TK000576', 'Kelompok Layanan Hematologi'],
  ['TK000577', 'Kelompok Layanan Alergi dan Rhematologi'],
  ['TK000578', 'Kelompok Layanan Rekonstruksi dan Estetika'],
  ['TK000579', 'Kelompok Layanan Keracunan'],
  ['TK000580', 'Kelompok Layanan Endocrine, Nutrition, dan Metabolik'],
  ['TK000581', 'Kelompok Layanan Luka Bakar - Burn'],
  ['TK000582', 'Kelompok Layanan Trauma'],
  ['TK000583', 'Kelompok Layanan Jiwa'],
  ['TK000584', 'Kelompok Layanan Gigi dan Mulut'],
  ['TK000585', 'Kelompok Layanan Forensik'],
  ['TK000586', 'Kelompok Layanan Rehabilitasi'],
].map(([code, display]) => ({ code, display }));
export const kelompokLayanan = (code) => KELOMPOK_LAYANAN.find((k) => k.code === code) ?? null;

/** Lampiran 2 — Jenis transportasi rujukan (ServiceRequest.locationCode). Display SNOMED (tx.fhir.org). */
export const TRANSPORTASI = {
  49122002: { display: 'Ambulance', label: 'Ambulans' },
  1285128001: { display: 'Emergency and resuscitation ambulance', label: 'Ambulans gawat darurat (PSC)' },
  465341007: { display: 'Automobile ambulance', label: 'Ambulans transport' },
  71783008: { display: 'Automobile', label: 'Mobil' },
  90748009: { display: 'Motorcycle', label: 'Motor' },
  74964007: { display: 'Other', label: 'Lain-lain' },
};
/** Jenis fasyankes rujukan (locationCode v3-RoleCode — sama dengan fase TINDAK_LANJUT). */
const JENIS_FASKES = {
  FKRTL: { system: CS.roleCode, code: 'HOSP', display: 'Hospital' },
  FKTP: { system: CS.roleCode, code: 'PC', display: 'Primary care clinic' },
};

const SCTID_RE = /^\d{6,18}$/;
const orgRef = (id, display) => ref('Organization', id, display);
const kode = (c) => (c?.coding ?? []).map((x) => x.code);
const punyaKode = (cc, code) => kode(cc).includes(code);

// ---- Task pra permintaan & pencarian kandidat ---------------------------------------------------
function dasarTask(code, { orgId, encounterId, waktu }) {
  const t = fhirDateTime(waktu ?? new Date());
  return {
    resourceType: 'Task',
    status: 'requested',
    intent: 'instance-order',
    priority: 'routine',
    code: { coding: [code] },
    encounter: encounterId ? ref('Encounter', encounterId) : undefined,
    authoredOn: t,
    lastModified: t,
    requester: orgRef(orgId),
    owner: orgRef(orgId),
  };
}
const inputDiagnosis = (tipe, d) => ({ type: { coding: [tipe] }, valueCoding: { system: CS.icd10, code: d.kode, display: d.nama ?? d.kode } });

/** Tabel 2: Task pra permintaan kandidat (diagnosis primer). */
export function buildTaskPraPermintaan({ orgId, encounterId, diagnosis, waktu }) {
  return clean({ ...dasarTask(TASK_KODE.PRA, { orgId, encounterId, waktu }), input: [inputDiagnosis(IO.primer, diagnosis)] });
}

/** Ambil Questionnaire dari output Task (kriteria & jejaring wilayah) beserta kandidat rekomendasi. */
export function bacaTaskSatusehat(task) {
  const contained = Array.isArray(task?.contained) ? task.contained : [];
  const byRef = (r) => contained.find((c) => r && `#${c.id}` === r) ?? null;
  const out = { taskId: task?.id ?? null, status: task?.status ?? null, kriteria: null, area: null, kandidat: [], respon: null };
  for (const o of task?.output ?? []) {
    if (punyaKode(o.type, IO.kriteria.code)) out.kriteria = byRef(o.valueReference?.reference);
    else if (punyaKode(o.type, IO.area.code)) out.area = byRef(o.valueReference?.reference);
    else if (punyaKode(o.type, IO.kandidat.code)) {
      const r = String(o.valueReference?.reference ?? '');
      const m = r.match(/^Organization\/([A-Za-z0-9\-.]{1,64})$/);
      if (!m) continue;
      const attr = atributPenyedia(o.extension);
      out.kandidat.push({ org_id: m[1], nama: o.valueReference?.display ?? null, ...attr });
    } else if (punyaKode(o.type, IO.respon.code)) {
      const c = o.valueCoding?.code;
      if (c === 'accepted' || c === 'rejected') out.respon = c;
    }
  }
  return out;
}

/** extension providerAttribute (distance/strata/bpjs-code) & bed-availability — dibaca dari akhiran url. */
function atributPenyedia(ext) {
  const hasil = { jarak: null, jarak_satuan: null, strata: null, kode_bpjs: null, tempat_tidur: null };
  const jalan = (list) => {
    for (const e of Array.isArray(list) ? list : []) {
      const url = String(e?.url ?? '');
      const akhir = url.split('/').pop();
      if (akhir === 'distance' && e.valueQuantity) {
        const v = Number(e.valueQuantity.value);
        hasil.jarak = Number.isFinite(v) ? v : null;
        hasil.jarak_satuan = ['km', 'm'].includes(e.valueQuantity.code) ? e.valueQuantity.code : (e.valueQuantity.unit ?? null);
      } else if (akhir === 'strata' && e.valueCode) hasil.strata = String(e.valueCode).toLowerCase();
      else if (akhir === 'bpjs-code' && e.valueCode) hasil.kode_bpjs = String(e.valueCode);
      else if (/bed-availability$/i.test(url)) hasil.tempat_tidur = e;
      if (e?.extension) jalan(e.extension);
    }
  };
  jalan(ext);
  return hasil;
}

// ---- QuestionnaireResponse dari Questionnaire SATUSEHAT -----------------------------------------
const NILAI = ['valueBoolean', 'valueDecimal', 'valueInteger', 'valueDate', 'valueDateTime', 'valueTime', 'valueString', 'valueUri', 'valueCoding', 'valueQuantity', 'valueReference'];
/** Kunci stabil sebuah answerOption (dipakai UI untuk memilih). */
export function kunciOpsi(opt) {
  if (opt?.valueCoding) return `${opt.valueCoding.system ?? ''}|${opt.valueCoding.code ?? ''}`;
  for (const k of NILAI) if (opt?.[k] !== undefined) return `${k}:${typeof opt[k] === 'object' ? JSON.stringify(opt[k]) : opt[k]}`;
  return '';
}
const opsiNilai = (opt) => {
  for (const k of NILAI) if (opt?.[k] !== undefined) return { [k]: opt[k] };
  return null;
};

/**
 * Bentuk QuestionnaireResponse (contained) dari Questionnaire + jawaban petugas {linkId: nilai}.
 * Nilai: boolean | number | string | kunci opsi (choice) | array (repeats).
 * @returns {{ qr: object, errors: string[] }}
 */
export function buildQuestionnaireResponse(questionnaire, jawaban, { id, pasienIhs, waktu } = {}) {
  const errors = [];
  const isi = (items) => {
    const out = [];
    for (const it of items ?? []) {
      if (it.type === 'display') continue;
      if (it.type === 'group') {
        const anak = isi(it.item);
        if (anak.length) out.push({ linkId: it.linkId, text: it.text, item: anak });
        else if (it.required) errors.push(`Kelompok "${it.text ?? it.linkId}" wajib diisi`);
        continue;
      }
      const raw = jawaban?.[it.linkId];
      const daftar = (Array.isArray(raw) ? raw : [raw]).filter((v) => v !== undefined && v !== null && v !== '');
      if (!daftar.length) {
        if (it.required) errors.push(`Pertanyaan "${it.text ?? it.linkId}" wajib dijawab`);
        continue;
      }
      if (daftar.length > 1 && !it.repeats) {
        errors.push(`Pertanyaan "${it.text ?? it.linkId}" hanya boleh satu jawaban`);
        continue;
      }
      const answer = [];
      for (const v of daftar) {
        const a = nilaiJawaban(it, v);
        if (!a) errors.push(`Jawaban "${it.text ?? it.linkId}" tidak valid`);
        else answer.push(a);
      }
      if (answer.length === daftar.length) out.push({ linkId: it.linkId, text: it.text, answer, item: undefined });
    }
    return out;
  };
  const item = isi(questionnaire?.item);
  const qr = clean({
    resourceType: 'QuestionnaireResponse',
    id,
    questionnaire: typeof questionnaire?.url === 'string' ? questionnaire.url : undefined,
    status: 'completed',
    subject: pasienIhs ? ref('Patient', pasienIhs) : undefined,
    authored: fhirDateTime(waktu ?? new Date()),
    item,
  });
  return { qr, errors };
}

function nilaiJawaban(it, v) {
  const opsi = it.answerOption ?? [];
  switch (it.type) {
    case 'boolean':
      return typeof v === 'boolean' ? { valueBoolean: v } : v === 'true' || v === 'false' ? { valueBoolean: v === 'true' } : null;
    case 'integer': {
      const n = Number(v);
      return Number.isInteger(n) ? { valueInteger: n } : null;
    }
    case 'decimal': {
      const n = Number(v);
      return Number.isFinite(n) ? { valueDecimal: n } : null;
    }
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? { valueDate: String(v) } : null;
    case 'string':
    case 'text': {
      const s = String(v).trim();
      return s && s.length <= 2000 ? { valueString: s } : null;
    }
    case 'choice':
    case 'open-choice': {
      const o = opsi.find((x) => kunciOpsi(x) === String(v));
      if (o) return opsiNilai(o);
      if (it.type === 'open-choice' && String(v).trim()) return { valueString: String(v).trim().slice(0, 500) };
      return null;
    }
    default:
      return null;
  }
}

/** Tabel 4: Task pencarian kandidat fasyankes rujukan. */
export function buildTaskPencarian({ orgId, encounterId, pasienIhs, primer, sekunder = [], kriteria, area, tipePerawatan, kelompokLayanan: kl, waktu }) {
  const errors = [];
  const contained = [];
  const input = [inputDiagnosis(IO.primer, primer), ...sekunder.map((d) => inputDiagnosis(IO.sekunder, d))];
  for (const [nama, q, io, display] of [
    ['kriteria', kriteria, IO.kriteria, 'Respon Kriteria Rujukan'],
    ['area', area, IO.area, 'Jejaring Wilayah Rujukan'],
  ]) {
    if (!q?.questionnaire) continue;
    const { qr, errors: e } = buildQuestionnaireResponse(q.questionnaire, q.jawaban, { id: `qr-${nama}`, pasienIhs, waktu });
    errors.push(...e);
    contained.push(qr);
    input.push({ type: { coding: [io] }, valueReference: { reference: `#qr-${nama}`, display } });
  }
  const tipe = kodeTipeInput(tipePerawatan);
  if (!tipe) errors.push('Tipe perawatan tidak dikenal');
  else input.push({ type: { coding: [IO.tipePerawatan] }, valueCoding: tipe });
  if (kl) {
    const k = kelompokLayanan(kl);
    if (!k) errors.push(`Kelompok layanan ${kl} tidak dikenal`);
    else input.push({ type: { coding: [IO.kelompok] }, valueCoding: { system: CS.kemkes, ...k } });
  }
  const task = clean({
    ...dasarTask(TASK_KODE.KANDIDAT, { orgId, encounterId, waktu }),
    contained: contained.length ? contained : undefined,
    for: ref('Patient', pasienIhs),
    input,
  });
  return { task, errors };
}

// ---- CarePlan & ServiceRequest permintaan rujukan -----------------------------------------------
/** Rencana rujukan (Tabel 6 butir 3). */
export function buildCarePlanRujukan({ orgId, tipePerawatan, pasien, encounterId, kondisi = [], kriteriaKlinis = [], penulis, waktu, judul, deskripsi }) {
  const t = TIPE_PERAWATAN[tipePerawatan];
  return clean({
    resourceType: 'CarePlan',
    identifier: [{ system: SIS.careplanPerujuk, value: orgId }],
    status: 'active',
    intent: 'plan',
    category: [{ coding: [t.careplan] }, { coding: [REFERRAL] }],
    title: judul,
    description: deskripsi || undefined,
    subject: ref('Patient', pasien.ihs, pasien.nama),
    encounter: encounterId ? ref('Encounter', encounterId) : undefined,
    created: fhirDateTime(waktu),
    author: penulis?.ihs ? ref('Practitioner', penulis.ihs, penulis.nama) : undefined,
    contributor: [orgRef(orgId)],
    addresses: [...kondisi, ...kriteriaKlinis].length ? [...kondisi, ...kriteriaKlinis] : undefined,
    activity: [{ detail: { kind: t.kind, code: { coding: [t.sr] }, status: 'not-started', description: t.label } }],
  });
}

/**
 * Permintaan rujukan / rujuk balik (Tabel 6 butir 2, Tabel 9).
 * @param {object} p
 */
export function buildServiceRequestRujukan(p) {
  const t = TIPE_PERAWATAN[p.tipePerawatan];
  const errors = [];
  if (!t) errors.push('Tipe perawatan tidak dikenal');
  if (!p.orgTujuan) errors.push('Faskes tujuan (Organization ID SATUSEHAT) belum dipilih');
  if (p.jenisNakes && !SCTID_RE.test(p.jenisNakes)) errors.push('Kode jenis tenaga kesehatan (SNOMED) tidak valid');
  if (p.transportasi && !TRANSPORTASI[p.transportasi]) errors.push('Kode jenis transportasi tidak dikenal (Lampiran 2)');
  if (errors.length) return { resource: null, errors };
  const locationCode = [];
  if (JENIS_FASKES[p.faskesTipe]) locationCode.push({ coding: [JENIS_FASKES[p.faskesTipe]] });
  if (p.transportasi) {
    locationCode.push({ coding: [{ system: CS.snomed, code: String(p.transportasi), display: TRANSPORTASI[p.transportasi].display }], text: p.noAmbulans || undefined });
  }
  const identifier = [{ system: SYS.servicerequest(p.orgId), value: p.noRujukan }];
  if (p.noKartu && p.orgAsuransi) identifier.push({ system: SIS.asuransi(p.orgAsuransi), value: p.noKartu });
  const resource = clean({
    resourceType: 'ServiceRequest',
    identifier,
    status: 'active',
    intent: 'original-order',
    priority: p.tipePerawatan === 'RAWAT_DARURAT' ? 'stat' : 'routine',
    category: [{ coding: [REFERRAL] }, ...(p.rujukBalik ? [{ coding: [RUJUK_BALIK] }] : [])],
    code: { coding: [t.sr], text: p.teks },
    subject: ref('Patient', p.pasien.ihs, p.pasien.nama),
    encounter: p.encounterId ? ref('Encounter', p.encounterId) : undefined,
    authoredOn: fhirDateTime(p.waktu),
    requester: orgRef(p.orgId),
    performer: [orgRef(p.orgTujuan, p.namaTujuan)],
    performerType: p.jenisNakes ? { coding: [{ system: CS.snomed, code: p.jenisNakes }] } : undefined,
    locationCode: locationCode.length ? locationCode : undefined,
    reasonReference: p.kondisi?.length ? p.kondisi : undefined,
    supportingInfo: p.pendukung?.length ? p.pendukung : undefined,
    basedOn: p.careplanRef ? [p.careplanRef] : undefined,
    note: p.catatan ? [{ text: p.catatan }] : undefined,
  });
  return { resource, errors };
}

const tag = (code, display) => ({ tag: [{ system: CS.kemkes, code, display }] });

/** Bundle permintaan rujukan rawat jalan: CarePlan + ServiceRequest (basedOn CarePlan). */
export function buildBundlePermintaanRujukan({ careplan, serviceRequest, careplanId, serviceRequestId }) {
  const cpUrl = careplanId ? `CarePlan/${careplanId}` : `urn:uuid:${uuid()}`;
  const entry = [];
  if (!careplanId) entry.push({ fullUrl: cpUrl, resource: careplan, request: { method: 'POST', url: 'CarePlan' } });
  const sr = { ...serviceRequest, basedOn: [{ reference: cpUrl }] };
  entry.push(
    serviceRequestId
      ? { fullUrl: `ServiceRequest/${serviceRequestId}`, resource: { ...sr, id: serviceRequestId }, request: { method: 'PUT', url: `ServiceRequest/${serviceRequestId}` } }
      : { fullUrl: `urn:uuid:${uuid()}`, resource: sr, request: { method: 'POST', url: 'ServiceRequest' } },
  );
  return { resourceType: 'Bundle', type: 'transaction', meta: tag('referral-request', 'Referral request'), entry };
}

/**
 * Bundle tugas rujukan (RI/IGD, Tabel 8): Task referral-approval-request per kandidat terpilih +
 * CarePlan rencana rujukan + Task rekomendasi (apa adanya).
 */
export function buildBundleTugasRujukan({ orgId, encounterId, pasien, kandidat, kondisi = [], careplan, careplanId, rekomendasi, waktu }) {
  const cpUrl = careplanId ? `CarePlan/${careplanId}` : `urn:uuid:${uuid()}`;
  const entry = [];
  if (!careplanId) entry.push({ fullUrl: cpUrl, resource: careplan, request: { method: 'POST', url: 'CarePlan' } });
  for (const k of kandidat) {
    const task = clean({
      ...dasarTask(TASK_KODE.TUGAS, { orgId, encounterId, waktu }),
      owner: orgRef(k.org_id, k.nama ?? undefined),
      for: ref('Patient', pasien.ihs, pasien.nama),
      basedOn: [{ reference: cpUrl }],
      reasonReference: kondisi.length ? kondisi : undefined,
      input: [{ type: { coding: [IO.tugas] }, valueReference: orgRef(k.org_id, k.nama ?? undefined) }],
    });
    entry.push({ fullUrl: `urn:uuid:${uuid()}`, resource: task, request: { method: 'POST', url: 'Task' } });
  }
  if (rekomendasi?.id && /^[A-Za-z0-9\-.]{1,64}$/.test(rekomendasi.id)) {
    entry.push({ fullUrl: `Task/${rekomendasi.id}`, resource: rekomendasi, request: { method: 'PUT', url: `Task/${rekomendasi.id}` } });
  }
  return { resourceType: 'Bundle', type: 'transaction', meta: tag('referral-approval', 'Referral approval'), entry };
}

/** Tabel 8 (2.3.2): respon faskes rujukan — PATCH Task (op replace). */
export function buildPatchResponTugas(keputusan, alasan) {
  if (!['accepted', 'rejected'].includes(keputusan)) throw new Error('Keputusan harus accepted atau rejected');
  const ops = [
    {
      op: 'replace',
      path: '/output',
      value: [{ type: { coding: [IO.respon] }, valueCoding: { system: SIS.taskStatus, code: keputusan, display: keputusan === 'accepted' ? 'Accepted' : 'Rejected' } }],
    },
  ];
  if (alasan) ops.push({ op: 'replace', path: '/note', value: [{ text: String(alasan).slice(0, 1000) }] });
  return ops;
}

/** Ambil nilai identifier dengan system tertentu (Nomor Rujukan Nasional / Nomor Rujuk Balik). */
export const nilaiIdentifier = (resource, system) => (resource?.identifier ?? []).find((i) => i?.system === system && i?.value)?.value ?? null;

/** Ringkas Task tugas rujukan MASUK (owner = RS ini) untuk kotak masuk. */
export function bacaTaskMasuk(task) {
  const requester = String(task?.requester?.reference ?? '');
  const pasien = String(task?.for?.reference ?? '');
  const basedOn = (task?.basedOn ?? []).map((b) => String(b?.reference ?? '')).find((r) => r.startsWith('CarePlan/')) ?? null;
  return {
    task_id: task?.id ?? null,
    org_perujuk: requester.startsWith('Organization/') ? requester.slice(13) : null,
    nama_perujuk: task?.requester?.display ?? null,
    pasien_ihs: pasien.startsWith('Patient/') ? pasien.slice(8) : null,
    careplan_id: basedOn ? basedOn.slice(9) : null,
    diagnosis: (task?.reasonReference ?? []).map((r) => ({ reference: r.reference ?? null, display: r.display ?? null })),
    status: task?.status ?? null,
    authored: task?.authoredOn ?? null,
  };
}

/** Ringkas ServiceRequest rujukan MASUK (dicari dengan Nomor Rujukan Nasional). */
export function bacaServiceRequestMasuk(sr) {
  const requester = String(sr?.requester?.reference ?? '');
  const pasien = String(sr?.subject?.reference ?? '');
  const cp = (sr?.basedOn ?? []).map((b) => String(b?.reference ?? '')).find((r) => r.startsWith('CarePlan/')) ?? null;
  const tipe = Object.entries(TIPE_PERAWATAN).find(([, t]) => punyaKode(sr?.code, t.sr.code))?.[0] ?? null;
  return {
    service_request_id: sr?.id ?? null,
    nomor_rujukan: nilaiIdentifier(sr, SIS.nomorRujukan) ?? nilaiIdentifier(sr, SIS.nomorRujukBalik),
    org_perujuk: requester.startsWith('Organization/') ? requester.slice(13) : null,
    nama_perujuk: sr?.requester?.display ?? null,
    pasien_ihs: pasien.startsWith('Patient/') ? pasien.slice(8) : null,
    careplan_id: cp ? cp.slice(9) : null,
    tipe_perawatan: tipe,
    rujuk_balik: (sr?.category ?? []).some((c) => punyaKode(c, RUJUK_BALIK.code)),
    diagnosis: (sr?.reasonReference ?? []).map((r) => ({ reference: r.reference ?? null, display: r.display ?? null })),
    catatan: (sr?.note ?? []).map((n) => n?.text).filter(Boolean).join('\n') || null,
    performer: (sr?.performer ?? []).map((p) => String(p?.reference ?? '')),
  };
}
