/**
 * VALIDATOR FORMAT permintaan keluar SIMRS (dipakai server tiruan scripts/mock-integrasi).
 *
 * Setiap fungsi mengembalikan daftar masalah (string). Daftar kosong = sesuai spesifikasi.
 * Acuan: katalog trust-mark BPJS (VClaim 2.0, Antrean RS, Aplicares, Apotek Online, iCare),
 * playbook/IG SATUSEHAT (FHIR R4), juknis RS Online v3, dokumentasi Midtrans/Xendit/Stripe.
 * Lihat docs/BPJS.md & docs/SATUSEHAT.md.
 */
import crypto from 'node:crypto';

// ---- Bentuk JSON mini --------------------------------------------------------
// Spesifikasi: 'str' (string, boleh kosong) · 'str+' (string tidak kosong) · 'date' (yyyy-MM-dd)
// · 'date?' (yyyy-MM-dd atau '') · 'int' · 'num' · 'ms' (epoch milidetik 13 digit) · /regex/ (string)
// · 'enum:a|b' · { objek } · [spesifikasi item] · 'any'. Akhiran '?' pada kunci = boleh tidak ada.
const RE_TGL = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function cocokBentuk(nilai, spec, jalur = '$', masalah = []) {
  if (spec === 'any') return masalah;
  if (spec instanceof RegExp) {
    if (typeof nilai !== 'string' || !spec.test(nilai)) masalah.push(`${jalur}: harus string sesuai ${spec} (dapat ${JSON.stringify(nilai)})`);
    return masalah;
  }
  if (Array.isArray(spec)) {
    if (!Array.isArray(nilai)) masalah.push(`${jalur}: harus array`);
    else nilai.forEach((v, i) => cocokBentuk(v, spec[0], `${jalur}[${i}]`, masalah));
    return masalah;
  }
  if (spec && typeof spec === 'object') {
    if (!nilai || typeof nilai !== 'object' || Array.isArray(nilai)) {
      masalah.push(`${jalur}: harus objek`);
      return masalah;
    }
    for (const [kRaw, sub] of Object.entries(spec)) {
      const opsional = kRaw.endsWith('?');
      const k = opsional ? kRaw.slice(0, -1) : kRaw;
      if (!(k in nilai)) {
        if (!opsional) masalah.push(`${jalur}.${k}: wajib ada`);
        continue;
      }
      cocokBentuk(nilai[k], sub, `${jalur}.${k}`, masalah);
    }
    const dikenal = new Set(Object.keys(spec).map((k) => k.replace(/\?$/, '')));
    for (const k of Object.keys(nilai)) if (!dikenal.has(k)) masalah.push(`${jalur}.${k}: kunci tidak ada di katalog`);
    return masalah;
  }
  const t = String(spec);
  if (t.startsWith('enum:')) {
    // Tipe (string vs number) diperiksa terpisah: semuaString() untuk VClaim, cekAngkaAntrean() untuk Antrean.
    const opsi = t.slice(5).split('|');
    if (!['string', 'number'].includes(typeof nilai) || !opsi.includes(String(nilai))) masalah.push(`${jalur}: harus salah satu ${opsi.map((o) => o || '""').join('/')} (dapat ${JSON.stringify(nilai)})`);
    return masalah;
  }
  if (t === 'str' && typeof nilai !== 'string') masalah.push(`${jalur}: harus string (dapat ${typeof nilai} ${JSON.stringify(nilai)})`);
  if (t === 'str+' && (typeof nilai !== 'string' || !nilai.trim())) masalah.push(`${jalur}: harus string tidak kosong (dapat ${JSON.stringify(nilai)})`);
  if (t === 'date' && (typeof nilai !== 'string' || !RE_TGL.test(nilai))) masalah.push(`${jalur}: harus tanggal yyyy-MM-dd (dapat ${JSON.stringify(nilai)})`);
  if (t === 'date?' && (typeof nilai !== 'string' || (nilai !== '' && !RE_TGL.test(nilai)))) masalah.push(`${jalur}: harus yyyy-MM-dd atau "" (dapat ${JSON.stringify(nilai)})`);
  if (t === 'int' && !Number.isInteger(nilai)) masalah.push(`${jalur}: harus bilangan bulat (dapat ${typeof nilai} ${JSON.stringify(nilai)})`);
  if (t === 'num' && typeof nilai !== 'number') masalah.push(`${jalur}: harus angka (dapat ${typeof nilai})`);
  if (t === 'ms' && !(Number.isInteger(nilai) && String(nilai).length === 13)) masalah.push(`${jalur}: harus epoch milidetik 13 digit (dapat ${JSON.stringify(nilai)})`);
  return masalah;
}

// ---- BPJS: header & tanda tangan ---------------------------------------------
/**
 * @param {Record<string,string>} h header (huruf kecil, dari node:http)
 * @param {{ consId:string, secret:string, userKey:string }} kred
 * @param {{ userKey:'wajib'|'opsional'|'tidak', contentType:'form'|'json'|null, method:string }} opt
 */
export function cekHeaderBpjs(h, kred, { userKey = 'wajib', contentType = 'form', method = 'GET' } = {}) {
  const m = [];
  if (h['x-cons-id'] !== kred.consId) m.push(`X-cons-id salah/kosong (${h['x-cons-id'] ?? '-'})`);
  const ts = h['x-timestamp'];
  if (!/^\d{10}$/.test(ts ?? '')) m.push(`X-timestamp harus detik UTC 10 digit (dapat ${ts ?? '-'})`);
  else if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) m.push('X-timestamp berselisih > 5 menit dari waktu server');
  const sig = crypto.createHmac('sha256', kred.secret).update(`${kred.consId}&${ts}`).digest('base64');
  if (h['x-signature'] !== sig) m.push('X-signature tidak cocok (HMAC-SHA256 base64 dari "consId&timestamp")');
  if (userKey === 'wajib' && h.user_key !== kred.userKey) m.push('user_key salah/kosong');
  if (userKey === 'opsional' && h.user_key != null && h.user_key !== kred.userKey) m.push('user_key salah');
  const ct = h['content-type'] ?? '';
  if (contentType === 'form' && ct.toLowerCase() !== 'application/x-www-form-urlencoded') m.push(`Content-Type harus Application/x-www-form-urlencoded (dapat ${ct || '-'})`);
  if (contentType === 'json' && method !== 'GET' && !/^application\/json/i.test(ct)) m.push(`Content-Type harus application/json (dapat ${ct || '-'})`);
  return m;
}

// ---- BPJS VClaim 2.0: bentuk body per endpoint --------------------------------
const NOKA = /^\d{13}$/;
const USER = 'str+';
const LOKASI = { kdPropinsi: 'str', kdKabupaten: 'str', kdKecamatan: 'str' };
const KLS = { klsRawatHak: 'enum:1|2|3', klsRawatNaik: 'str', pembiayaan: 'str', penanggungJawab: 'str' };

export const SPEK_VCLAIM = {
  'POST /SEP/2.0/insert': {
    request: {
      t_sep: {
        noKartu: NOKA, tglSep: 'date', ppkPelayanan: 'str+', jnsPelayanan: 'enum:1|2', klsRawat: KLS, noMR: 'str+',
        rujukan: { asalRujukan: 'enum:1|2', tglRujukan: 'date?', noRujukan: 'str', ppkRujukan: 'str' },
        catatan: 'str', diagAwal: /^[A-Z]\d{2}(\.?\d{1,2})?$/, poli: { tujuan: 'str', eksekutif: 'enum:0|1' }, cob: { cob: 'enum:0|1' },
        katarak: { katarak: 'enum:0|1' },
        jaminan: { lakaLantas: 'enum:0|1|2|3', noLP: 'str', penjamin: { tglKejadian: 'date?', keterangan: 'str', suplesi: { suplesi: 'enum:0|1', noSepSuplesi: 'str', lokasiLaka: LOKASI } } },
        tujuanKunj: 'enum:0|1|2', flagProcedure: 'enum:|0|1', kdPenunjang: 'enum:|1|2|3|4|5|6|7|8|9|10|11|12', assesmentPel: 'enum:|1|2|3|4|5',
        skdp: { noSurat: 'str', kodeDPJP: 'str' }, dpjpLayan: 'str', noTelp: /^\d{6,15}$/, user: USER,
      },
    },
  },
  'PUT /SEP/2.0/update': {
    request: {
      t_sep: {
        noSep: 'str+', klsRawat: KLS, noMR: 'str+', catatan: 'str', diagAwal: /^[A-Z]\d{2}(\.?\d{1,2})?$/, poli: { tujuan: 'str', eksekutif: 'enum:0|1' },
        cob: { cob: 'enum:0|1' }, katarak: { katarak: 'enum:0|1' },
        jaminan: { lakaLantas: 'enum:0|1|2|3', penjamin: { tglKejadian: 'date?', keterangan: 'str', suplesi: { suplesi: 'enum:0|1', noSepSuplesi: 'str', lokasiLaka: LOKASI } } },
        dpjpLayan: 'str', noTelp: /^\d{6,15}$/, user: USER,
      },
    },
  },
  'DELETE /SEP/2.0/delete': { request: { t_sep: { noSep: 'str+', user: USER } } },
  'PUT /SEP/2.0/updtglplg': {
    request: { t_sep: { noSep: 'str+', statusPulang: 'enum:1|3|4|5', noSuratMeninggal: 'str', tglMeninggal: 'date?', tglPulang: 'date', noLPManual: 'str', user: USER } },
  },
  'POST /RencanaKontrol/InsertSPRI': { request: { kodeDokter: 'str+', poliKontrol: 'str+', tglRencanaKontrol: 'date', user: USER, noKartu: NOKA } },
  'PUT /RencanaKontrol/UpdateSPRI': { request: { noSPRI: 'str+', kodeDokter: 'str+', poliKontrol: 'str+', tglRencanaKontrol: 'date', user: USER } },
  'POST /RencanaKontrol/insert': { request: { noSEP: 'str+', kodeDokter: 'str+', poliKontrol: 'str+', tglRencanaKontrol: 'date', user: USER } },
  'PUT /RencanaKontrol/Update': { request: { noSuratKontrol: 'str+', noSEP: 'str+', kodeDokter: 'str+', poliKontrol: 'str+', tglRencanaKontrol: 'date', user: USER } },
  'DELETE /RencanaKontrol/Delete': { request: { t_suratkontrol: { noSuratKontrol: 'str+', user: USER } } },
  'POST /PRB/insert': {
    request: {
      t_prb: {
        noSep: 'str+', noKartu: NOKA, alamat: 'str+', email: 'str', programPRB: 'str+', kodeDPJP: 'str+', keterangan: 'str', saran: 'str', user: USER,
        obat: [{ kdObat: 'str+', signa1: 'str+', signa2: 'str+', jmlObat: 'str+' }],
      },
    },
  },
  'POST /LPK/insert': {
    request: {
      t_lpk: {
        noSep: 'str+', tglMasuk: 'date', tglKeluar: 'date', jaminan: 'enum:1', poli: { poli: 'str' },
        perawatan: { ruangRawat: 'str', kelasRawat: 'str', spesialistik: 'str', caraKeluar: 'str', kondisiPulang: 'str' },
        diagnosa: [{ kode: 'str+', level: 'enum:1|2' }], procedure: [{ kode: 'str+' }],
        rencanaTL: { tindakLanjut: 'enum:1|2|3|4', dirujukKe: { kodePPK: 'str' }, kontrolKembali: { tglKontrol: 'date?', poli: 'str' } },
        DPJP: 'str+', user: USER,
      },
    },
  },
};
SPEK_VCLAIM['PUT /LPK/update'] = SPEK_VCLAIM['POST /LPK/insert'];
// Rujukan keluar FKRTL (VClaim 2.0). tipeRujukan 0 penuh · 1 partial · 2 rujuk balik; jnsPelayanan 1 RI · 2 RJ.
const RUJUKAN_KELUAR = {
  tglRujukan: 'date', tglRencanaKunjungan: 'date', ppkDirujuk: /^[0-9A-Z]{8}$/, jnsPelayanan: 'enum:1|2', catatan: 'str',
  diagRujukan: /^[A-Z]\d{2}(\.?\d{1,2})?$/, tipeRujukan: 'enum:0|1|2', poliRujukan: 'str', user: USER,
};
SPEK_VCLAIM['POST /Rujukan/2.0/insert'] = { request: { t_rujukan: { noSep: 'str+', ...RUJUKAN_KELUAR } } };
SPEK_VCLAIM['PUT /Rujukan/2.0/Update'] = { request: { t_rujukan: { noRujukan: /^[0-9A-Z]{19}$/, ...RUJUKAN_KELUAR } } };
SPEK_VCLAIM['DELETE /Rujukan/delete'] = { request: { t_rujukan: { noRujukan: /^[0-9A-Z]{19}$/, user: USER } } };
// Rujukan khusus (katalog VClaim): insert & delete keduanya POST; diagnosa "P;KODE" (primer) / "S;KODE" (sekunder).
SPEK_VCLAIM['POST /Rujukan/Khusus/insert'] = { noRujukan: /^[0-9A-Z]{19}$/, diagnosa: [{ kode: /^[PS];[A-Z]\d{2}(\.?\d{1,2})?$/ }], procedure: [{ kode: 'str+' }], user: USER };
SPEK_VCLAIM['POST /Rujukan/Khusus/delete'] = { request: { t_rujukan: { idRujukan: 'str+', noRujukan: /^[0-9A-Z]{19}$/, user: USER } } };

/** Aturan lintas-kolom rujukan keluar (ditolak BPJS walau bentuknya benar). */
export function cekRujukanKeluar(kunci, body) {
  const t = body?.request?.t_rujukan;
  if (!t || !/^(POST \/Rujukan\/2\.0\/insert|PUT \/Rujukan\/2\.0\/Update)$/.test(kunci)) return [];
  const m = [];
  if (t.tipeRujukan === '2' && t.poliRujukan !== '') m.push('rujuk balik (tipeRujukan 2): poliRujukan harus ""');
  if ((t.tipeRujukan === '0' || t.tipeRujukan === '1') && !String(t.poliRujukan ?? '').trim()) m.push('rujukan penuh/partial: poliRujukan wajib diisi');
  if (RE_TGL.test(t.tglRujukan ?? '') && RE_TGL.test(t.tglRencanaKunjungan ?? '') && t.tglRencanaKunjungan < t.tglRujukan) m.push('tglRencanaKunjungan tidak boleh sebelum tglRujukan');
  return m;
}

/** Path GET VClaim yang dikenal + validasi segmen. */
export function cekPathVclaim(method, path) {
  const m = [];
  let r;
  if ((r = /^\/Peserta\/nik\/([^/]+)\/tglSEP\/([^/]+)$/.exec(path))) {
    if (!/^\d{16}$/.test(r[1])) m.push('NIK harus 16 digit');
    if (!RE_TGL.test(r[2])) m.push('tglSEP harus yyyy-MM-dd');
  } else if ((r = /^\/Peserta\/nokartu\/([^/]+)\/tglSEP\/([^/]+)$/.exec(path))) {
    if (!NOKA.test(r[1])) m.push('No. kartu harus 13 digit');
    if (!RE_TGL.test(r[2])) m.push('tglSEP harus yyyy-MM-dd');
  }
  return m;
}

// ---- Antrean RS ---------------------------------------------------------------
export const SPEK_ANTREAN = {
  'POST /antrean/add': {
    kodebooking: 'str+', jenispasien: 'enum:JKN|NON JKN', nomorkartu: 'str', nik: /^\d{16}$/, nohp: 'str+', kodepoli: 'str+', namapoli: 'str+',
    pasienbaru: 'enum:0|1', norm: 'str+', tanggalperiksa: 'date', kodedokter: 'int', namadokter: 'str+', jampraktek: /^\d{2}:\d{2}-\d{2}:\d{2}$/,
    jeniskunjungan: 'enum:1|2|3|4', nomorreferensi: 'str', nomorantrean: 'str+', angkaantrean: 'int', estimasidilayani: 'ms',
    sisakuotajkn: 'int', kuotajkn: 'int', sisakuotanonjkn: 'int', kuotanonjkn: 'int', keterangan: 'str',
  },
  'POST /antrean/updatewaktu': { kodebooking: 'str+', taskid: 'enum:1|2|3|4|5|6|7|99', waktu: 'ms', 'jenisresep?': 'enum:Tidak ada|Racikan|Non racikan' },
  'POST /antrean/batal': { kodebooking: 'str+', keterangan: 'str+' },
  'POST /antrean/farmasi/add': { kodebooking: 'str+', jenisresep: 'enum:racikan|non racikan', nomorantrean: 'int', keterangan: 'str' },
  'POST /antrean/getlisttask': { kodebooking: 'str+' },
  'POST /jadwaldokter/updatejadwaldokter': {
    kodepoli: 'str+', kodesubspesialis: 'str+', kodedokter: 'int', jadwal: [{ hari: 'enum:1|2|3|4|5|6|7|8', buka: /^\d{2}:\d{2}$/, tutup: /^\d{2}:\d{2}$/ }],
  },
};
// Bilangan JSON: enum angka harus bertipe number (bukan string) untuk Antrean RS.
export function cekAngkaAntrean(path, body) {
  const m = [];
  const angka = { '/antrean/add': ['pasienbaru', 'jeniskunjungan', 'kodedokter', 'angkaantrean', 'estimasidilayani', 'sisakuotajkn', 'kuotajkn', 'sisakuotanonjkn', 'kuotanonjkn'], '/antrean/updatewaktu': ['taskid', 'waktu'], '/antrean/farmasi/add': ['nomorantrean'] }[path] ?? [];
  for (const k of angka) if (body && k in body && typeof body[k] !== 'number') m.push(`$.${k}: harus number (dapat ${typeof body[k]})`);
  return m;
}

// ---- Aplicares -----------------------------------------------------------------
export const SPEK_APLICARES = {
  kodekelas: 'str+', koderuang: 'str+', namaruang: 'str+', kapasitas: /^\d+$/, tersedia: /^\d+$/, tersediapria: /^\d+$/, tersediawanita: /^\d+$/, tersediapriawanita: /^\d+$/,
};

// ---- Apotek Online ---------------------------------------------------------------
const TGLJAM = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
export const SPEK_APOTEK = {
  'POST /sjpresep/v3/insert': { TGLSJP: TGLJAM, REFASALSJP: 'str+', POLIRSP: 'str+', KDJNSOBAT: 'enum:1|2|3', NORESEP: /^\d{1,5}$/, IDUSERSJP: 'str+', TGLRSP: TGLJAM, TGLPELRSP: TGLJAM, KdDokter: 'str+', iterasi: 'enum:0|1|2' },
  'POST /obatnonracikan/v3/insert': { NOSJP: 'str+', NORESEP: /^\d{1,5}$/, KDOBT: 'str+', NMOBAT: 'str+', SIGNA1OBT: 'num', SIGNA2OBT: 'num', JMLOBT: 'num', JHO: 'num', CatKhsObt: 'str' },
  'POST /obatracikan/v3/insert': { NOSJP: 'str+', NORESEP: /^\d{1,5}$/, JNSROBT: 'str+', KDOBT: 'str+', NMOBAT: 'str+', SIGNA1OBT: 'num', SIGNA2OBT: 'num', PERMINTAAN: 'num', JMLOBT: 'num', JHO: 'num', CatKhsObt: 'str' },
};

// ---- SATUSEHAT (FHIR R4) ---------------------------------------------------------
const RE_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(\+00:00|Z)$/;
const RE_REF = /^(Patient|Practitioner|Organization|Location|Encounter|Condition|Observation|Procedure|ServiceRequest|Specimen|DiagnosticReport|Medication|MedicationRequest|MedicationDispense|AllergyIntolerance|Composition|ClinicalImpression|CarePlan|QuestionnaireResponse|NutritionOrder|Immunization|ImagingStudy|EpisodeOfCare|RelatedPerson)\/[A-Za-z0-9\-.]{1,64}$/;
const RE_UUID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Telusuri resource FHIR: null/kosong, format waktu, referensi. */
function telusurFhir(v, jalur, ctx, masalah) {
  if (v === null) return void masalah.push(`${jalur}: null tidak boleh ada di FHIR`);
  if (typeof v === 'string') {
    if (v === '') masalah.push(`${jalur}: string kosong tidak boleh ada di FHIR`);
    else if (/^\d{4}-\d{2}-\d{2}T/.test(v) && !RE_UTC.test(v)) masalah.push(`${jalur}: waktu harus UTC +00:00 (dapat ${v})`);
    return;
  }
  if (Array.isArray(v)) {
    if (!v.length) masalah.push(`${jalur}: array kosong tidak boleh ada di FHIR`);
    v.forEach((x, i) => telusurFhir(x, `${jalur}[${i}]`, ctx, masalah));
    return;
  }
  if (typeof v === 'object') {
    if (!Object.keys(v).length) masalah.push(`${jalur}: objek kosong tidak boleh ada di FHIR`);
    for (const [k, x] of Object.entries(v)) {
      if (k === 'reference' && typeof x === 'string') {
        if (x.startsWith('urn:uuid:')) {
          if (!RE_UUID.test(x)) masalah.push(`${jalur}.reference: urn:uuid tidak valid (${x})`);
          else if (!ctx.fullUrls.has(x)) masalah.push(`${jalur}.reference: ${x} tidak ada di fullUrl bundle`);
        } else if (x.startsWith('#')) {
          if (!ctx.contained.has(x.slice(1))) masalah.push(`${jalur}.reference: contained ${x} tidak ada`);
        } else if (!RE_REF.test(x)) masalah.push(`${jalur}.reference: format referensi tidak valid (${x})`);
        else if (x.startsWith('Patient/')) ctx.pasien.add(x);
      }
      if (k === 'birthDate' && typeof x === 'string' && !RE_TGL.test(x)) masalah.push(`${jalur}.birthDate harus YYYY-MM-DD`);
      telusurFhir(x, `${jalur}.${k}`, ctx, masalah);
    }
  }
}

const sistem = (cc) => (cc?.coding ?? []).map((c) => c.system);
const LOINC = 'http://loinc.org';
const ICD10 = 'http://hl7.org/fhir/sid/icd-10';
const ICD9 = 'http://hl7.org/fhir/sid/icd-9-cm';
const SNOMED = 'http://snomed.info/sct';
const UCUM = 'http://unitsofmeasure.org';
const KFA = 'http://sys-ids.kemkes.go.id/kfa';

/** Aturan khusus per resource. */
function cekResource(r, jalur, org, masalah) {
  const t = r?.resourceType;
  if (!t) return void masalah.push(`${jalur}: resourceType wajib`);
  const subj = r.subject?.reference ?? r.patient?.reference;
  const butuhSubjek = ['Encounter', 'Condition', 'Observation', 'Procedure', 'ServiceRequest', 'Specimen', 'DiagnosticReport', 'MedicationRequest', 'MedicationDispense', 'AllergyIntolerance', 'Composition', 'ClinicalImpression', 'CarePlan', 'NutritionOrder', 'Immunization', 'QuestionnaireResponse'];
  if (butuhSubjek.includes(t) && !subj && t !== 'QuestionnaireResponse') masalah.push(`${jalur} ${t}: subject/patient wajib`);
  const butuhEnc = ['Condition', 'Observation', 'Procedure', 'ServiceRequest', 'DiagnosticReport', 'MedicationRequest', 'Composition', 'ClinicalImpression', 'CarePlan', 'Immunization', 'NutritionOrder'];
  const enc = r.encounter?.reference ?? r.context?.reference;
  if (butuhEnc.includes(t) && !enc) masalah.push(`${jalur} ${t}: encounter wajib`);
  if (t === 'Encounter') {
    if (!['arrived', 'triaged', 'in-progress', 'onleave', 'finished', 'cancelled'].includes(r.status)) masalah.push(`${jalur} Encounter.status tidak valid (${r.status})`);
    if (r.class?.system !== 'http://terminology.hl7.org/CodeSystem/v3-ActCode' || !['AMB', 'EMER', 'IMP'].includes(r.class?.code)) masalah.push(`${jalur} Encounter.class harus v3-ActCode AMB/EMER/IMP`);
    if (!(r.identifier ?? []).some((i) => i.system === `http://sys-ids.kemkes.go.id/encounter/${org}` && i.value)) masalah.push(`${jalur} Encounter.identifier system encounter/${org} wajib`);
    if (!(r.participant ?? []).some((p) => /^Practitioner\//.test(p.individual?.reference ?? ''))) masalah.push(`${jalur} Encounter.participant Practitioner wajib`);
    if (!(r.location ?? []).some((l) => /^Location\//.test(l.location?.reference ?? ''))) masalah.push(`${jalur} Encounter.location wajib`);
    if (r.serviceProvider?.reference !== `Organization/${org}`) masalah.push(`${jalur} Encounter.serviceProvider harus Organization/${org}`);
    if (!r.period?.start) masalah.push(`${jalur} Encounter.period.start wajib`);
    if (!Array.isArray(r.statusHistory) || !r.statusHistory.length) masalah.push(`${jalur} Encounter.statusHistory wajib`);
    if (r.status === 'finished' && !r.period?.end) masalah.push(`${jalur} Encounter finished tanpa period.end`);
    for (const d of r.diagnosis ?? []) if (!/^(Condition\/|urn:uuid:)/.test(d.condition?.reference ?? '')) masalah.push(`${jalur} Encounter.diagnosis.condition harus Condition`);
  }
  if (t === 'Condition') {
    const s = sistem(r.code);
    if (!s.length) masalah.push(`${jalur} Condition.code.coding wajib`);
    if (s.some((x) => ![ICD10, SNOMED].includes(x))) masalah.push(`${jalur} Condition.code system harus ICD-10/SNOMED (${s.join(',')})`);
    for (const c of r.code?.coding ?? []) if (c.system === ICD10 && !/^[A-Z]\d{2}(\.\d{1,2})?$/.test(c.code ?? '')) masalah.push(`${jalur} kode ICD-10 tidak valid (${c.code})`);
    if (!r.clinicalStatus) masalah.push(`${jalur} Condition.clinicalStatus wajib`);
    if (!r.category) masalah.push(`${jalur} Condition.category wajib`);
  }
  if (t === 'Observation') {
    if (!sistem(r.code).length) masalah.push(`${jalur} Observation.code wajib`);
    if (!r.category) masalah.push(`${jalur} Observation.category wajib`);
    if (!r.effectiveDateTime && !r.effectivePeriod && !r.issued) masalah.push(`${jalur} Observation.effective[x] wajib`);
    const vs = (r.category ?? []).some((c) => (c.coding ?? []).some((x) => x.code === 'vital-signs'));
    if (vs && !sistem(r.code).includes(LOINC)) masalah.push(`${jalur} Observation vital-signs harus LOINC`);
    if (r.valueQuantity) {
      if (r.valueQuantity.system !== UCUM || !r.valueQuantity.code) masalah.push(`${jalur} valueQuantity harus UCUM (system+code)`);
      if (typeof r.valueQuantity.value !== 'number') masalah.push(`${jalur} valueQuantity.value harus angka`);
    }
    if (!(r.performer ?? []).length && vs) masalah.push(`${jalur} Observation.performer wajib`);
  }
  if (t === 'Procedure') {
    const s = sistem(r.code);
    if (s.some((x) => ![ICD9, SNOMED, 'http://terminology.kemkes.go.id/CodeSystem/kptl'].includes(x))) masalah.push(`${jalur} Procedure.code system tidak dikenal (${s.join(',')})`);
  }
  if (t === 'MedicationRequest' || t === 'MedicationDispense') {
    const m = r.medicationReference?.reference;
    if (!m) masalah.push(`${jalur} ${t}.medicationReference wajib`);
    for (const c of r.contained ?? []) if (c.resourceType === 'Medication' && !sistem(c.code).includes(KFA)) masalah.push(`${jalur} Medication contained tanpa kode KFA`);
    if (!(r.identifier ?? []).some((i) => /\/prescription\//.test(i.system ?? ''))) masalah.push(`${jalur} ${t}.identifier prescription/{org} wajib`);
  }
  if (t === 'Medication' && !sistem(r.code).includes(KFA)) masalah.push(`${jalur} Medication.code harus KFA`);
  if (t === 'Immunization') {
    if (!sistem(r.vaccineCode).includes(KFA)) masalah.push(`${jalur} Immunization.vaccineCode harus KFA`);
    if (!r.occurrenceDateTime) masalah.push(`${jalur} Immunization.occurrenceDateTime wajib`);
    if (!['completed', 'entered-in-error', 'not-done'].includes(r.status)) masalah.push(`${jalur} Immunization.status tidak valid`);
  }
  if (t === 'AllergyIntolerance') {
    // SATUSEHAT AllergyIntolerance: category* & code* wajib; obat/vaksin → KFA (golongan: WHO ATC),
    // makanan/lingkungan → SNOMED CT (atau istilah klinis Kemkes); identifier allergy/{org}.
    const KAT = ['food', 'medication', 'environment', 'biologic'];
    const kat = r.category ?? [];
    if (!kat.length || kat.some((c) => !KAT.includes(c))) masalah.push(`${jalur} AllergyIntolerance.category wajib (food|medication|environment|biologic)`);
    const s = sistem(r.code);
    const ATC = 'http://www.whocc.no/atc';
    const KEMKES_CT = 'http://terminology.kemkes.go.id/CodeSystem/clinical-term';
    if (!s.length) masalah.push(`${jalur} AllergyIntolerance.code.coding wajib`);
    for (const c of r.code?.coding ?? []) {
      if (![KFA, ATC, SNOMED, KEMKES_CT].includes(c.system)) masalah.push(`${jalur} AllergyIntolerance.code system tidak dikenal (${c.system})`);
      if (c.system === KFA && !/^9[123]\d{6}$/.test(c.code ?? '')) masalah.push(`${jalur} kode KFA alergi obat tidak valid (${c.code})`);
      if (c.system === SNOMED && !/^\d{6,18}$/.test(c.code ?? '')) masalah.push(`${jalur} SCTID alergen tidak valid (${c.code})`);
      if (c.system === ATC && !/^[A-Z]\d{2}[A-Z]{0,2}(\d{2})?$/.test(c.code ?? '')) masalah.push(`${jalur} kode ATC alergen tidak valid (${c.code})`);
      if (!c.display) masalah.push(`${jalur} AllergyIntolerance.code.coding.display wajib`);
    }
    if (kat.some((c) => c === 'medication' || c === 'biologic') && s.some((x) => ![KFA, ATC].includes(x))) masalah.push(`${jalur} alergi obat/vaksin harus berkode KFA/ATC`);
    if (kat.some((c) => c === 'food' || c === 'environment') && s.some((x) => ![SNOMED, KEMKES_CT].includes(x))) masalah.push(`${jalur} alergi makanan/lingkungan harus berkode SNOMED CT`);
    if (!(r.identifier ?? []).some((i) => i.system === `http://sys-ids.kemkes.go.id/allergy/${org}` && i.value)) masalah.push(`${jalur} AllergyIntolerance.identifier allergy/${org} wajib`);
    const vs = r.verificationStatus?.coding?.[0];
    if (vs && (vs.system !== 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification' || !['unconfirmed', 'confirmed', 'refuted', 'entered-in-error'].includes(vs.code))) masalah.push(`${jalur} verificationStatus tidak valid`);
    const cs = r.clinicalStatus?.coding?.[0];
    if (cs && (cs.system !== 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical' || !['active', 'inactive', 'resolved'].includes(cs.code))) masalah.push(`${jalur} clinicalStatus tidak valid`);
    if (vs?.code === 'entered-in-error' && cs) masalah.push(`${jalur} clinicalStatus tidak boleh ada bila entered-in-error`);
    if (r.criticality && !['low', 'high', 'unable-to-assess'].includes(r.criticality)) masalah.push(`${jalur} criticality tidak valid`);
    if (r.type && !['allergy', 'intolerance'].includes(r.type)) masalah.push(`${jalur} type tidak valid`);
    for (const re of r.reaction ?? []) {
      if (!(re.manifestation ?? []).length) masalah.push(`${jalur} reaction.manifestation wajib`);
      for (const m of re.manifestation ?? []) if (!sistem(m).includes(SNOMED)) masalah.push(`${jalur} reaction.manifestation harus SNOMED CT`);
      if (re.severity && !['mild', 'moderate', 'severe'].includes(re.severity)) masalah.push(`${jalur} reaction.severity tidak valid`);
    }
    if (r.onsetDateTime && !/^\d{4}(-\d{2}(-\d{2})?)?$|T/.test(r.onsetDateTime)) masalah.push(`${jalur} onsetDateTime tidak valid`);
  }
  if (t === 'Composition') {
    if (!sistem(r.type).includes(LOINC)) masalah.push(`${jalur} Composition.type harus LOINC`);
    if (!(r.author ?? []).length) masalah.push(`${jalur} Composition.author wajib`);
    if (!r.date) masalah.push(`${jalur} Composition.date wajib`);
  }
  if (t === 'Location') {
    if (!(r.identifier ?? []).some((i) => i.system === `http://sys-ids.kemkes.go.id/location/${org}`)) masalah.push(`${jalur} Location.identifier location/${org} wajib`);
    if (typeof r.position?.longitude !== 'number' || typeof r.position?.latitude !== 'number') masalah.push(`${jalur} Location.position (angka) wajib`);
    if (!r.managingOrganization?.reference) masalah.push(`${jalur} Location.managingOrganization wajib`);
  }
  if (t === 'Organization') {
    if (r.partOf?.reference !== `Organization/${org}`) masalah.push(`${jalur} Organization.partOf harus Organization/${org}`);
    if (!(r.identifier ?? []).some((i) => i.system === `http://sys-ids.kemkes.go.id/organization/${org}`)) masalah.push(`${jalur} Organization.identifier organization/${org} wajib`);
  }
  if (t === 'Patient' && !(r.identifier ?? []).some((i) => /fhir\.kemkes\.go\.id\/id\/(nik|nik-ibu)$/.test(i.system ?? ''))) masalah.push(`${jalur} Patient.identifier nik/nik-ibu wajib`);
}

/** Validasi body FHIR (resource tunggal atau Bundle transaction). */
export function cekFhir(method, path, body, org) {
  const masalah = [];
  if (!body || typeof body !== 'object') return ['body FHIR kosong'];
  const ctx = { fullUrls: new Set(), contained: new Set(), pasien: new Set() };
  if (body.resourceType === 'Bundle') {
    if (path !== '' && path !== '/') masalah.push(`Bundle harus di-POST ke root FHIR (dapat ${path})`);
    if (body.type !== 'transaction') masalah.push(`Bundle.type harus transaction (dapat ${body.type})`);
    for (const [i, e] of (body.entry ?? []).entries()) {
      if (!RE_UUID.test(e.fullUrl ?? '')) masalah.push(`entry[${i}].fullUrl harus urn:uuid (dapat ${e.fullUrl})`);
      if (ctx.fullUrls.has(e.fullUrl)) masalah.push(`entry[${i}].fullUrl ganda`);
      ctx.fullUrls.add(e.fullUrl);
      if (!['POST', 'PUT'].includes(e.request?.method)) masalah.push(`entry[${i}].request.method harus POST/PUT`);
      const rt = e.resource?.resourceType;
      if (e.request?.method === 'POST' && e.request?.url !== rt) masalah.push(`entry[${i}].request.url harus ${rt} (dapat ${e.request?.url})`);
      if (e.request?.method === 'PUT' && !String(e.request?.url ?? '').startsWith(`${rt}/`)) masalah.push(`entry[${i}].request.url PUT harus ${rt}/{id}`);
    }
    for (const [i, e] of (body.entry ?? []).entries()) {
      ctx.contained = new Set((e.resource?.contained ?? []).map((c) => c.id));
      telusurFhir(e.resource, `entry[${i}](${e.resource?.resourceType})`, ctx, masalah);
      cekResource(e.resource, `entry[${i}]`, org, masalah);
    }
    if (!body.entry?.length) masalah.push('Bundle tanpa entry');
  } else {
    ctx.contained = new Set((body.contained ?? []).map((c) => c.id));
    telusurFhir(body, body.resourceType ?? '$', ctx, masalah);
    cekResource(body, '', org, masalah);
    const rt = path.split(/[/?]/).filter(Boolean)[0];
    if (rt && rt !== body.resourceType) masalah.push(`path ${path} tidak cocok dengan resourceType ${body.resourceType}`);
    if (method === 'PUT' && body.id && !path.endsWith(`/${body.id}`)) masalah.push(`PUT ${path}: id body (${body.id}) ≠ id di URL`);
    if (method === 'PUT' && !body.id) masalah.push(`PUT ${path}: body tanpa id`);
  }
  if (ctx.pasien.size > 1) masalah.push(`referensi ke >1 Patient dalam satu kiriman: ${[...ctx.pasien].join(', ')}`);
  return masalah;
}

// ---- SIRANAP / RS Online v3 ---------------------------------------------------
export const SPEK_SIRANAP = {
  id_tt: 'str+', ruang: 'str+', jumlah_ruang: /^\d+$/, jumlah: /^\d+$/, terpakai: /^\d+$/, terpakai_suspek: /^\d+$/, terpakai_konfirmasi: /^\d+$/,
  antrian: /^\d+$/, prepare: /^\d+$/, prepare_plan: /^\d+$/, covid: 'enum:0|1', 'id_t_tt?': 'str+',
};

/** Katalog VClaim/Apotek memakai string untuk SEMUA nilai daun (kecuali yang ditandai angka). */
export function semuaString(v, jalur = '$', masalah = [], kecuali = new Set()) {
  if (v == null) masalah.push(`${jalur}: null`);
  else if (Array.isArray(v)) v.forEach((x, i) => semuaString(x, `${jalur}[${i}]`, masalah, kecuali));
  else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) semuaString(x, `${jalur}.${k}`, masalah, kecuali);
  else if (typeof v !== 'string' && !kecuali.has(jalur.split('.').pop())) masalah.push(`${jalur}: harus string (dapat ${typeof v})`);
  return masalah;
}

// ---- HL7 v2 ORM^O01 lewat MLLP (gateway LIS / broker Modality Worklist) -------------
// Acuan: HL7 v2.3.1 bab 2 (MSH, terminator segmen CR) & bab 4 (ORM^O01: PID, PV1, ORC, OBR);
// IHE RAD-4 "Procedure Scheduled": OBR-18 Accession Number (DICOM 0008,0050, VR SH ≤ 16 karakter),
// OBR-19 Requested Procedure ID, OBR-20 Scheduled Procedure Step ID, OBR-24 modalitas DICOM.
// Parser di sini SENGAJA ditulis terpisah dari src/modules/hl7 (oracle independen).
const MODALITAS_DICOM = new Set(['CR', 'DX', 'CT', 'MR', 'US', 'MG', 'XA', 'NM', 'PT', 'RF', 'OT', 'ES', 'IO', 'PX', 'RG', 'SC', 'BMD']);

/** Pecah pesan HL7 → { seg(name) → [field[]] } (MSH: field[1] = '|'). */
function pecahHl7(teks) {
  const segs = String(teks).split('\r').filter(Boolean);
  const out = [];
  for (const s of segs) {
    const p = s.split('|');
    out.push(p[0] === 'MSH' ? ['MSH', '|', ...p.slice(1)] : p);
  }
  return out;
}
const komp = (f, n) => String(f ?? '').split('~')[0].split('^')[n - 1] ?? '';

/**
 * Validasi ORM^O01 (atau NMD^N02 uji koneksi).
 * @returns {{ masalah: string[], info: { tipe:string, controlId:string, versi:string, kontrol:string[], acsn:string[], radiologi:boolean } }}
 */
export function cekPesanHl7(teks) {
  const masalah = [];
  const info = { tipe: '', controlId: '', versi: '', kontrol: [], acsn: [], radiologi: false };
  if (/\n/.test(teks)) masalah.push('terminator segmen harus CR (0x0D), bukan LF');
  if (!String(teks).startsWith('MSH|^~\\&|')) masalah.push('pesan harus diawali "MSH|^~\\&|"');
  const segs = pecahHl7(String(teks).replace(/\n/g, '\r'));
  const ambil = (n) => segs.filter((s) => s[0] === n);
  const msh = ambil('MSH')[0];
  if (!msh) return { masalah: [...masalah, 'segmen MSH tidak ada'], info };
  info.tipe = `${komp(msh[9], 1)}^${komp(msh[9], 2)}`;
  info.controlId = msh[10] ?? '';
  info.versi = msh[12] ?? '';
  if (!/^\d{8}(\d{4}(\d{2})?)?$/.test(msh[7] ?? '')) masalah.push(`MSH-7 waktu harus YYYYMMDD[HHMM[SS]] (dapat ${msh[7] ?? '-'})`);
  if (!info.controlId || info.controlId.length > 20) masalah.push('MSH-10 control id wajib (≤ 20 karakter)');
  if (!['P', 'T', 'D'].includes(msh[11] ?? '')) masalah.push(`MSH-11 processing id harus P/T/D (dapat ${msh[11] ?? '-'})`);
  if (!/^2\.\d(\.\d)?$/.test(info.versi)) masalah.push(`MSH-12 versi HL7 tidak valid (${info.versi || '-'})`);
  if (!komp(msh[3], 1)) masalah.push('MSH-3 sending application wajib');
  if (info.tipe === 'NMD^N02') return { masalah, info };
  if (info.tipe !== 'ORM^O01') masalah.push(`MSH-9 harus ORM^O01 (dapat ${info.tipe})`);
  const pid = ambil('PID')[0];
  if (!pid) masalah.push('segmen PID wajib');
  else {
    if (!komp(pid[3], 1)) masalah.push('PID-3 (No. RM) wajib');
    if (komp(pid[3], 5) !== 'MR') masalah.push('PID-3.5 identifier type harus MR');
    if (pid[8] && !['M', 'F', 'U', 'O', 'A', 'N'].includes(pid[8])) masalah.push(`PID-8 jenis kelamin tidak valid (${pid[8]})`);
    if (pid[7] && !/^\d{8}$/.test(pid[7])) masalah.push(`PID-7 tanggal lahir harus YYYYMMDD (${pid[7]})`);
  }
  if (!ambil('PV1').length) masalah.push('segmen PV1 wajib');
  const orc = ambil('ORC');
  const obr = ambil('OBR');
  if (!obr.length) masalah.push('minimal satu OBR');
  if (orc.length !== obr.length) masalah.push(`jumlah ORC (${orc.length}) harus sama dengan OBR (${obr.length})`);
  const urut = segs.map((s) => s[0]).filter((n) => n === 'ORC' || n === 'OBR').join(',');
  if (urut && !/^(ORC,OBR)(,ORC,OBR)*$/.test(urut)) masalah.push('setiap ORC harus langsung diikuti OBR');
  for (const [i, o] of orc.entries()) {
    info.kontrol.push(o[1]);
    if (!['NW', 'CA', 'XO', 'SC'].includes(o[1] ?? '')) masalah.push(`ORC[${i}]-1 order control harus NW/CA (dapat ${o[1] ?? '-'})`);
    if (!komp(o[2], 1)) masalah.push(`ORC[${i}]-2 placer order number wajib`);
  }
  info.radiologi = obr.some((o) => MODALITAS_DICOM.has(o[24] ?? '') || (o[18] ?? '') !== '');
  for (const [i, o] of obr.entries()) {
    if (!komp(o[2], 1)) masalah.push(`OBR[${i}]-2 placer order number wajib`);
    if (!komp(o[4], 1)) masalah.push(`OBR[${i}]-4 universal service id (kode pemeriksaan) wajib`);
    if (info.radiologi) {
      const acsn = o[18] ?? '';
      info.acsn.push(acsn);
      if (!acsn) masalah.push(`OBR[${i}]-18 Accession Number wajib untuk order radiologi`);
      else if (acsn.length > 16 || !/^[\x20-\x7E]+$/.test(acsn) || acsn.includes('\\')) masalah.push(`OBR[${i}]-18 Accession Number harus ≤ 16 karakter ASCII tanpa "\\" (VR SH) — dapat "${acsn}"`);
      if (!MODALITAS_DICOM.has(o[24] ?? '')) masalah.push(`OBR[${i}]-24 harus kode modalitas DICOM (dapat ${o[24] || '-'})`);
      if ((o[19] ?? '') && o[19].length > 16) masalah.push(`OBR[${i}]-19 Requested Procedure ID ≤ 16 karakter`);
    }
  }
  return { masalah, info };
}

/** ACK HL7 untuk server tiruan. */
export function ackHl7(teksAsal, kode, catatan = '') {
  const msh = pecahHl7(String(teksAsal)).find((s) => s[0] === 'MSH') ?? [];
  const now = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const lines = [`MSH|^~\\&|TIRUAN|TIRUAN|${komp(msh[3], 1)}|${komp(msh[4], 1)}|${now}||ACK^${komp(msh[9], 2)}|T${Date.now()}|P|${msh[12] || '2.3.1'}`, `MSA|${kode}|${msh[10] ?? ''}|${String(catatan).replace(/[|^~\\&\r\n]/g, ' ').slice(0, 80)}`];
  return `${lines.join('\r')}\r`;
}

// ---- E-KLAIM: berkas klaim elektronik & naik kelas (Manual WS E-Klaim 5.8) ----------------------
// [klaim-elektronik / P1-01, P2-06] file_upload: metadata { method, nomor_sep, file_class, file_name },
// data = base64 berkas. file_delete/file_get/get_claim_status/claim_print: data { nomor_sep[, file_id] }.
// set_claim_data: kelima parameter naik kelas wajib bersamaan bila upgrade_class_ind = "1" (galat E2064).
export const FILE_CLASS_EKLAIM = ['resume_medis', 'ruang_rawat', 'laboratorium', 'radiologi', 'penunjang_lain', 'resep_obat', 'tagihan', 'kartu_identitas', 'dokumen_kipi', 'bebas_biaya', 'surat_kematian', 'lain_lain'];
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Validasi permintaan E-Klaim untuk metode berkas/status/cetak & data naik kelas. */
export function cekEklaim(method, metadata = {}, data = {}) {
  const m = [];
  const sep = () => {
    if (!data || typeof data !== 'object' || typeof data.nomor_sep !== 'string' || !data.nomor_sep) m.push(`${method}: data.nomor_sep wajib (string)`);
  };
  switch (method) {
    case 'file_upload': {
      if (typeof metadata.nomor_sep !== 'string' || !metadata.nomor_sep) m.push('file_upload: metadata.nomor_sep wajib');
      if (!FILE_CLASS_EKLAIM.includes(metadata.file_class)) m.push(`file_upload: metadata.file_class tidak dikenal (${metadata.file_class})`);
      if (typeof metadata.file_name !== 'string' || !metadata.file_name.trim()) m.push('file_upload: metadata.file_name wajib');
      else if (/[\/]/.test(metadata.file_name)) m.push('file_upload: file_name tidak boleh memuat path');
      if (typeof data !== 'string' || !B64.test(data)) m.push('file_upload: data harus string base64 berkas (bukan objek)');
      else {
        const buf = Buffer.from(data, 'base64');
        const pdf = buf.subarray(0, 5).toString('latin1') === '%PDF-';
        const jpg = buf[0] === 0xff && buf[1] === 0xd8;
        const png = buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG';
        if (!pdf && !jpg && !png) m.push('file_upload: isi base64 bukan PDF/JPEG/PNG');
      }
      break;
    }
    case 'file_delete':
      sep();
      if (data?.file_id == null || String(data.file_id) === '') m.push('file_delete: data.file_id wajib');
      else if (typeof data.file_id !== 'string') m.push('file_delete: data.file_id dikirim sebagai string');
      break;
    case 'file_get':
    case 'get_claim_status':
    case 'claim_print':
      sep();
      break;
    case 'set_claim_data':
      if (String(data?.upgrade_class_ind ?? '') === '1') {
        if (!['kelas_1', 'kelas_2', 'vip', 'vvip'].includes(data.upgrade_class_class)) m.push(`set_claim_data.upgrade_class_class harus kelas_1/kelas_2/vip/vvip (dapat ${JSON.stringify(data.upgrade_class_class)})`);
        if (!/^\d+$/.test(String(data.upgrade_class_los ?? ''))) m.push('set_claim_data.upgrade_class_los harus bilangan bulat (hari)');
        if (!['peserta', 'pemberi_kerja', 'asuransi_tambahan'].includes(data.upgrade_class_payor)) m.push('set_claim_data.upgrade_class_payor wajib peserta/pemberi_kerja/asuransi_tambahan (E2064)');
        const pct = Number(data.add_payment_pct);
        if (data.add_payment_pct === undefined || data.add_payment_pct === '' || !Number.isFinite(pct)) m.push('set_claim_data.add_payment_pct wajib (angka) bila naik kelas');
        else if (pct < 0 || pct > 75) m.push('set_claim_data.add_payment_pct di luar 0–75 (PMK 3/2023)');
        else if (pct > 0 && !['vip', 'vvip'].includes(data.upgrade_class_class)) m.push('set_claim_data.add_payment_pct hanya untuk naik ke VIP/VVIP');
      } else if (data && 'upgrade_class_ind' in data && !['0', ''].includes(String(data.upgrade_class_ind))) m.push('set_claim_data.upgrade_class_ind harus "0" atau "1"');
      break;
    default:
  }
  return m;
}
