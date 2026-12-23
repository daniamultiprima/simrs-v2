/**
 * PEMBANGUN RESOURCE FHIR R4 untuk lapisan baca-saja internal — fungsi MURNI
 * (baris database → JSON FHIR). Diuji di tests/fhir-api.test.js.
 *
 * Acuan: HL7 FHIR R4 4.0.1 (https://hl7.org/fhir/R4/) — Patient, Encounter, Composition,
 * DocumentReference, Bundle (searchset), OperationOutcome, CapabilityStatement.
 * Kode & sistem identifier diselaraskan dengan profil SATUSEHAT (modules/satusehat/fhir.util.js)
 * agar konsumen yang sudah mengenal SATUSEHAT tidak perlu pemetaan ulang.
 *
 * Aturan FHIR JSON yang dijaga: tanpa null, tanpa string/array/objek kosong (lihat `bersih`),
 * waktu dateTime UTC "+00:00", tanggal "YYYY-MM-DD".
 */
import { CS, fhirDate, fhirDateTime, xhtml } from '../satusehat/fhir.util.js';
import { DISCHARGE, RESUME_SECTION, RESUME_TYPE, kelasEncounter, statusEncounter } from '../satusehat/bundle.builder.js';
import { idOpak, uuidOpak } from './fhir.auth.js';

/** Sistem identifier lokal SIMRS (bukan milik Kemkes — konsumen internal saja). */
export const SYS_LOKAL = {
  noRm: 'urn:simrs:no-rm',
  noRegistrasi: 'urn:simrs:no-registrasi',
  noBpjs: 'urn:simrs:no-bpjs',
  dokumen: 'urn:simrs:dokumen',
};

/** Hapus null/undefined/''/[]/{} secara rekursif (FHIR melarang nilai kosong). */
export function bersih(v) {
  if (Array.isArray(v)) {
    const a = v.map(bersih).filter((x) => x !== undefined);
    return a.length ? a : undefined;
  }
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      const y = bersih(x);
      if (y !== undefined) o[k] = y;
    }
    return Object.keys(o).length ? o : undefined;
  }
  if (v === null || v === undefined || v === '') return undefined;
  return v;
}

const meta = (updated) => ({ lastUpdated: fhirDateTime(updated) ?? undefined });

// =============================================================================
// Patient
// =============================================================================
/**
 * @param {object} p baris pasien
 * @param {{ lengkap: boolean }} opt  lengkap = klien punya scope simrs/identitas-lengkap.read
 */
export function patientResource(p, { lengkap = false } = {}) {
  const identifier = [
    { use: 'usual', type: { coding: [{ system: CS.v2_0203, code: 'MR', display: 'Medical record number' }] }, system: SYS_LOKAL.noRm, value: p.no_rm },
    p.ihs_number ? { use: 'official', system: CS.ihsNumber, value: p.ihs_number } : null,
    lengkap && p.nik ? { use: 'official', system: CS.nik, value: p.nik } : null,
    lengkap && p.no_bpjs ? { use: 'secondary', system: SYS_LOKAL.noBpjs, value: p.no_bpjs } : null,
  ];
  return bersih({
    resourceType: 'Patient',
    id: idOpak('Patient', p.id),
    meta: meta(p.updated_at),
    identifier,
    active: !p.deleted_at,
    name: [{ use: 'official', text: p.nama }],
    telecom: lengkap ? [p.no_hp ? { system: 'phone', value: p.no_hp, use: 'mobile' } : null, p.email ? { system: 'email', value: p.email } : null] : undefined,
    gender: p.jenis_kelamin === 'L' ? 'male' : p.jenis_kelamin === 'P' ? 'female' : 'unknown',
    birthDate: fhirDate(p.tanggal_lahir),
    ...(Number(p.is_meninggal) ? (p.tanggal_meninggal ? { deceasedDateTime: fhirDateTime(p.tanggal_meninggal) } : { deceasedBoolean: true }) : { deceasedBoolean: false }),
    address: lengkap && p.alamat ? [{ use: 'home', text: p.alamat, postalCode: p.kode_pos ?? undefined, country: 'ID' }] : undefined,
  });
}

// =============================================================================
// Encounter
// =============================================================================
export function encounterResource(k, { rs } = {}) {
  const cls = kelasEncounter(k);
  const status = statusEncounter(k.jenis, k.status);
  const dd = status === 'finished' ? DISCHARGE[k.cara_pulang] : null;
  return bersih({
    resourceType: 'Encounter',
    id: idOpak('Encounter', k.id),
    meta: meta(k.updated_at),
    identifier: [{ use: 'usual', system: SYS_LOKAL.noRegistrasi, value: k.no_registrasi }],
    status,
    class: { system: CS.actCode, code: cls.code, display: cls.display },
    subject: { reference: `Patient/${idOpak('Patient', k.pasien_id)}`, display: k.pasien_nama },
    participant: k.dokter_nama
      ? [{ type: [{ coding: [{ system: CS.participationType, code: 'ATND', display: 'attender' }] }], individual: { display: k.dokter_nama } }]
      : undefined,
    period: { start: fhirDateTime(k.waktu_daftar), end: status === 'finished' || status === 'cancelled' ? fhirDateTime(k.waktu_selesai) : undefined },
    reasonCode: k.keluhan_utama ? [{ text: k.keluhan_utama }] : undefined,
    location: k.unit_nama ? [{ location: { display: k.unit_nama } }] : undefined,
    hospitalization: dd ? { dischargeDisposition: { coding: [{ system: CS.dischargeDisposition, code: dd.code, display: dd.display }], text: dd.text } } : undefined,
    serviceProvider: rs ? { display: rs } : undefined,
  });
}

// =============================================================================
// Composition (resume medis — asesmen RESUME_MEDIS)
// =============================================================================
const parseJson = (v) => {
  if (v && typeof v === 'object') return v;
  try {
    return JSON.parse(v ?? 'null');
  } catch {
    return null;
  }
};

export function compositionResource(a, { rs } = {}) {
  const d = parseJson(a.data) ?? {};
  const t = RESUME_TYPE[a.kunjungan_jenis] ?? RESUME_TYPE.RJ;
  const section = RESUME_SECTION.filter(([kunci]) => d[kunci]).map(([kunci, code, display, title]) => ({
    title,
    code: { coding: [{ system: CS.loinc, code, display }] },
    text: { status: 'additional', div: `<div xmlns="http://www.w3.org/1999/xhtml">${xhtml(d[kunci])}</div>` },
  }));
  return bersih({
    resourceType: 'Composition',
    id: idOpak('Composition', a.id),
    meta: meta(a.updated_at),
    identifier: { system: SYS_LOKAL.dokumen, value: `RESUME-${a.no_registrasi}` },
    status: 'final',
    type: { coding: [{ system: CS.loinc, code: t.code, display: t.display }] },
    category: [{ coding: [{ system: CS.loinc, code: 'LP173421-1', display: 'Report' }] }],
    subject: { reference: `Patient/${idOpak('Patient', a.pasien_id)}`, display: a.pasien_nama },
    encounter: { reference: `Encounter/${idOpak('Encounter', a.kunjungan_id)}` },
    date: fhirDateTime(a.waktu),
    author: [{ display: a.penulis_nama || a.dokter_nama || 'Dokter penanggung jawab' }],
    title: t.title,
    custodian: rs ? { display: rs } : undefined,
    // Composition.section wajib berisi minimal 1 bagian bila resume ada isinya; resume kosong tetap dikembalikan tanpa section.
    section: section.length ? section : undefined,
  });
}

// =============================================================================
// DocumentReference (dokumen TTE & lampiran pasien/kunjungan)
// =============================================================================
const JENIS_TTE = {
  RESUME_MEDIS: { code: '18842-5', display: 'Discharge summary', text: 'Resume medis' },
  RINGKASAN_PULANG: { code: '18842-5', display: 'Discharge summary', text: 'Ringkasan pulang' },
  SURAT: { code: '11488-4', display: 'Consult note', text: 'Surat keterangan' },
  HASIL_PENUNJANG: { code: '11502-2', display: 'Laboratory report', text: 'Hasil penunjang' },
  CONSENT: { code: '59284-0', display: 'Consent Document', text: 'Persetujuan (consent)' },
  LAINNYA: null,
};

/** Profil & kode IHE MHD (https://profiles.ihe.net/ITI/MHD/) — paket G3/N3-18. */
export const MHD = {
  profilDocRef: 'https://profiles.ihe.net/ITI/MHD/StructureDefinition/IHE.MHD.Minimal.DocumentReference',
  profilFolder: 'https://profiles.ihe.net/ITI/MHD/StructureDefinition/IHE.MHD.Minimal.Folder',
  listTypes: 'https://profiles.ihe.net/ITI/MHD/CodeSystem/MHDlistTypes',
  formatCode: 'http://ihe.net/fhir/ihe.formatcode.fhir/CodeSystem/formatcode',
  rfc3986: 'urn:ietf:rfc:3986',
  confidentiality: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality',
};

/** Label kerahasiaan (v3-Confidentiality): pasien rahasia → R (restricted), selain itu N (normal). */
export const securityLabel = (rahasia) => [
  { coding: [{ system: MHD.confidentiality, code: Number(rahasia) ? 'R' : 'N', display: Number(rahasia) ? 'restricted' : 'normal' }] },
];

/**
 * @param {object} r baris gabungan (sumber 'TTE' | 'LAMPIRAN'); opsional `hash_sha1` (Base64 SHA-1 isi berkas)
 *                   & `is_rahasia` (label kerahasiaan)
 * @param {{ base: string }} opt base URL FHIR (untuk attachment.url Binary)
 *
 * Diselaraskan dengan IHE MHD "Minimal DocumentReference": masterIdentifier = uniqueId dokumen
 * (urn:uuid, dari ID berkas — berubah bila berkas diganti, mis. versi bertanda tangan), identifier
 * entryUUID (urn:uuid, stabil per DocumentReference), status, subject, date, securityLabel,
 * content.attachment (contentType, language, url, size, hash SHA-1 Base64, creation) & content.format
 * (mimeTypeSufficient). Identifier lokal `urn:simrs:dokumen` tetap ada (kompatibel konsumen lama).
 */
export function documentReferenceResource(r, { base }) {
  const tte = r.sumber === 'TTE';
  const jenis = tte ? JENIS_TTE[r.jenis] : null;
  const lampiranId = tte ? r.lampiran_ttd_id ?? r.lampiran_asli_id : r.id;
  const tipe = tte ? 'DocTte' : 'DocumentReference';
  return bersih({
    resourceType: 'DocumentReference',
    id: idOpak(tipe, r.id),
    meta: { ...meta(r.updated_at ?? r.created_at), profile: [MHD.profilDocRef] },
    masterIdentifier: lampiranId ? { system: MHD.rfc3986, value: `urn:uuid:${uuidOpak('Berkas', lampiranId)}` } : undefined,
    identifier: [
      { use: 'official', system: MHD.rfc3986, value: `urn:uuid:${uuidOpak(tipe, r.id)}` },
      { use: 'secondary', system: SYS_LOKAL.dokumen, value: `${tte ? 'TTE' : 'LAMPIRAN'}-${r.id}` },
    ],
    status: 'current',
    docStatus: tte ? (r.status === 'DITANDATANGANI' ? 'final' : 'preliminary') : undefined,
    type: jenis ? { coding: [{ system: CS.loinc, code: jenis.code, display: jenis.display }], text: jenis.text } : { text: tte ? r.judul : 'Lampiran' },
    category: [{ text: tte ? 'Dokumen bertanda tangan elektronik' : r.entitas === 'kunjungan' ? 'Lampiran kunjungan' : 'Lampiran pasien' }],
    subject: { reference: `Patient/${idOpak('Patient', r.pasien_id)}` },
    date: fhirDateTime(tte ? r.ditandatangani_at ?? r.created_at : r.created_at),
    description: tte ? r.judul : r.keterangan ?? r.nama_asli,
    securityLabel: r.is_rahasia === undefined ? undefined : securityLabel(r.is_rahasia),
    content: [
      {
        attachment: {
          contentType: r.mime,
          language: 'id',
          size: r.ukuran != null ? Number(r.ukuran) : undefined,
          hash: r.hash_sha1 ?? undefined,
          title: r.nama_asli,
          creation: fhirDateTime(r.lampiran_created_at ?? r.created_at),
          url: lampiranId ? `${base}/Binary/${idOpak('Binary', lampiranId)}` : undefined,
        },
        format: { system: MHD.formatCode, code: 'urn:ihe:iti:xds:2017:mimeTypeSufficient', display: 'mimeType Sufficient' },
      },
    ],
    context: r.kunjungan_id ? { encounter: [{ reference: `Encounter/${idOpak('Encounter', r.kunjungan_id)}` }] } : undefined,
  });
}

/**
 * IHE MHD Minimal Folder (List) — satu folder per kunjungan berisi DocumentReference kunjungan tsb.
 * @param {{ kunjungan_id:number, pasien_id:number, no_registrasi:string, waktu_daftar:any, unit_nama?:string, is_rahasia?:number, updated_at?:any }} k
 * @param {object[]} dokumen baris sqlDokumen (sumber, id) milik kunjungan
 */
export function listFolderResource(k, dokumen) {
  return bersih({
    resourceType: 'List',
    id: idOpak('List', k.kunjungan_id),
    meta: { ...meta(k.updated_at ?? k.waktu_daftar), profile: [MHD.profilFolder] },
    identifier: [
      { use: 'official', system: MHD.rfc3986, value: `urn:uuid:${uuidOpak('List', k.kunjungan_id)}` },
      { use: 'usual', system: SYS_LOKAL.noRegistrasi, value: k.no_registrasi },
    ],
    status: 'current',
    mode: 'working',
    title: `Dokumen kunjungan ${k.no_registrasi}${k.unit_nama ? ` — ${k.unit_nama}` : ''}`,
    code: { coding: [{ system: MHD.listTypes, code: 'folder', display: 'Folder as a FHIR List' }] },
    subject: { reference: `Patient/${idOpak('Patient', k.pasien_id)}` },
    encounter: { reference: `Encounter/${idOpak('Encounter', k.kunjungan_id)}` },
    date: fhirDateTime(k.waktu_daftar),
    entry: dokumen.map((d) => ({ item: { reference: `DocumentReference/${idOpak(d.sumber === 'TTE' ? 'DocTte' : 'DocumentReference', d.id)}` } })),
  });
}

/**
 * IHE PIXm ($ihe-pix, ITI-83) — Parameters berisi targetIdentifier (semua identifier pasien kecuali
 * domain sumber, disaring targetSystem) dan satu targetId (referensi Patient).
 * @param {{ identifiers: {system:string, value:string}[], patientId:string }} a
 */
export function pixParameters({ identifiers, patientId }) {
  return {
    resourceType: 'Parameters',
    parameter: [
      ...identifiers.map((i) => ({ name: 'targetIdentifier', valueIdentifier: { use: 'official', system: i.system, value: i.value } })),
      { name: 'targetId', valueReference: { reference: `Patient/${patientId}` } },
    ],
  };
}

// =============================================================================
// Bundle, OperationOutcome, CapabilityStatement
// =============================================================================
export function searchBundle({ base, resourceType, resources, total, selfQuery, count, offset }) {
  const link = [{ relation: 'self', url: `${base}/${resourceType}${selfQuery ? `?${selfQuery}` : ''}` }];
  const q = (off) => {
    const p = new URLSearchParams(selfQuery);
    p.set('_count', String(count));
    p.set('_offset', String(off));
    return `${base}/${resourceType}?${p.toString()}`;
  };
  if (offset + count < total) link.push({ relation: 'next', url: q(offset + count) });
  if (offset > 0) link.push({ relation: 'previous', url: q(Math.max(0, offset - count)) });
  return bersih({
    resourceType: 'Bundle',
    meta: { lastUpdated: new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00') },
    type: 'searchset',
    total,
    link,
    entry: resources.map((r) => ({ fullUrl: `${base}/${r.resourceType}/${r.id}`, resource: r, search: { mode: 'match' } })),
  }) ?? { resourceType: 'Bundle', type: 'searchset', total: 0 };
}

export function operationOutcome(code, diagnostics, severity = 'error') {
  return { resourceType: 'OperationOutcome', issue: [{ severity, code, diagnostics }] };
}

export function capabilityStatement({ base, tokenUrl, software }) {
  const res = (type, params) => ({
    type,
    interaction: [{ code: 'read' }, { code: 'search-type' }],
    searchParam: params.map(([name, t, documentation]) => ({ name, type: t, documentation })),
  });
  return {
    resourceType: 'CapabilityStatement',
    status: 'active',
    date: '2026-11-17',
    publisher: software,
    kind: 'instance',
    software: { name: software, version: '2.0.0' },
    implementation: {
      description:
        'SIMRS v2 — lapisan FHIR R4 internal baca-saja (mesin-ke-mesin). Selaras sebagian IHE ITI: PDQm (ITI-78) Patient Demographics Supplier, PIXm (ITI-83) $ihe-pix, MHD Document Responder (ITI-66/67/68, profil Minimal). Tanpa pencarian alamat & tanpa SubmissionSet.',
      url: base,
    },
    fhirVersion: '4.0.1',
    format: ['application/fhir+json'],
    rest: [
      {
        mode: 'server',
        security: {
          extension: [
            {
              url: 'http://fhir-registry.smarthealthit.org/StructureDefinition/oauth-uris',
              extension: [{ url: 'token', valueUri: tokenUrl }],
            },
          ],
          service: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/restful-security-service', code: 'OAuth', display: 'OAuth' }] }],
          description: 'OAuth2 client_credentials (Basic auth atau form) → Bearer token 15 menit; atau header X-API-Key: <client_id>.<secret>. Scope system/<Resource>.read; pencarian demografi PDQm: simrs/pdq-demografi.read.',
        },
        resource: [
          {
            ...res('Patient', [
              ['_id', 'token', 'ID opak'],
              ['identifier', 'token', `${SYS_LOKAL.noRm}|… · ${CS.nik}|… · ${CS.ihsNumber}|… (IHE PDQm/PIXm)`],
              ['family', 'string', 'PDQm — awal kata nama (:exact didukung); wajib + birthdate; scope simrs/pdq-demografi.read'],
              ['given', 'string', 'PDQm — awal kata nama (:exact didukung)'],
              ['name', 'string', 'PDQm — awal kata nama (:exact didukung)'],
              ['birthdate', 'date', 'PDQm — eq/ge/le/gt/lt YYYY-MM-DD'],
              ['gender', 'token', 'PDQm — male | female | unknown'],
              ['telecom', 'token', 'PDQm — [phone|email|]nilai (butuh simrs/identitas-lengkap.read)'],
              ['mothersMaidenName', 'string', 'PDQm — awal kata nama ibu kandung'],
              ['active', 'token', 'PDQm — true | false'],
            ]),
            operation: [
              {
                name: 'ihe-pix',
                definition: 'https://profiles.ihe.net/ITI/PIXm/OperationDefinition/IHE.PIXm.pix',
                documentation: 'IHE PIXm ITI-83: GET Patient/$ihe-pix?sourceIdentifier=<system>|<nilai>[&targetSystem=<system>] — rujukan silang No. RM, NIK, IHS (& No. BPJS dengan scope identitas lengkap).',
              },
            ],
          },
          res('Encounter', [['_id', 'token', 'ID opak'], ['patient', 'reference', 'Patient/{id}'], ['date', 'date', 'ge/le/gt/lt/eq YYYY-MM-DD (waktu daftar)'], ['identifier', 'token', `${SYS_LOKAL.noRegistrasi}|…`]]),
          res('Composition', [['_id', 'token', 'ID opak'], ['patient', 'reference', 'Patient/{id}'], ['encounter', 'reference', 'Encounter/{id}']]),
          res('DocumentReference', [
            ['_id', 'token', 'ID opak'],
            ['patient', 'reference', 'Patient/{id} (IHE MHD ITI-67)'],
            ['patient.identifier', 'token', 'MHD — <system>|<nilai> identifier pasien'],
            ['encounter', 'reference', 'Encounter/{id}'],
            ['status', 'token', 'MHD — current (superseded/entered-in-error → kosong)'],
            ['date', 'date', 'MHD — ge/le/gt/lt/eq YYYY-MM-DD'],
            ['type', 'token', 'MHD — [http://loinc.org|]kode LOINC jenis dokumen'],
          ]),
          res('List', [
            ['_id', 'token', 'ID opak'],
            ['patient', 'reference', 'Patient/{id} (IHE MHD ITI-66)'],
            ['patient.identifier', 'token', 'MHD — <system>|<nilai>'],
            ['code', 'token', `MHD — folder | submissionset (${MHD.listTypes})`],
            ['status', 'token', 'current'],
            ['date', 'date', 'ge/le/gt/lt/eq YYYY-MM-DD (waktu kunjungan)'],
          ]),
        ],
      },
    ],
  };
}
