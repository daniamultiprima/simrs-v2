#!/usr/bin/env node
/**
 * SERVER TIRUAN SATUSEHAT RME & KYC (paket G3, N3-17) — HANYA UNTUK PENGEMBANGAN / QA.
 *
 * Meniru bentuk dokumentasi publik (bukan server resmi):
 *   POST /oauth2/v1/accesstoken?grant_type=client_credentials        → { access_token, expires_in }
 *   GET  /fhir-r4/v1/<Resource>?subject|patient=<IHS>                 → Bundle searchset contoh
 *        (Immunization → 500 bila atur({ gagal: ['Immunization'] }) untuk menguji hasil SEBAGIAN)
 *   POST /kyc/v1/generate-url   application/json { agent_name, agent_nik, public_key } → { metadata, data:{ token, url } }
 *                               text/plain (armor terenkripsi untuk public key tiruan) → respons terenkripsi
 *                               dengan public_key klien (format sesuai asumsi kyc.crypto.js)
 *   POST /kyc/v1/challenge-code { metadata:{ method:'request_per_nik' }, data:{ nik, name } } → challenge_code
 *
 * Dipakai tests/satusehat-rme-g3.test.js (in-process), atau mandiri:
 *   node scripts/mock-integrasi/g3-satusehat-rme-tiruan.js [--port 4996]
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dekripsi, enkripsi, tampakTerenkripsi } from '../../src/modules/satusehat-rme/kyc.crypto.js';

const bacaBody = (req) =>
  new Promise((resolve) => {
    const c = [];
    req.on('data', (d) => c.push(d));
    req.on('end', () => resolve(Buffer.concat(c).toString('utf8')));
  });
const kirim = (res, status, obj, tipe = 'application/json') => {
  res.writeHead(status, { 'Content-Type': tipe });
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
};

/** Contoh resource per jenis (subject = IHS yang diminta). */
function contoh(tipe, ihs) {
  const pasien = { reference: `Patient/${ihs}` };
  const data = {
    Encounter: [{ resourceType: 'Encounter', id: 'enc-luar-1', status: 'finished', class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' }, subject: pasien, period: { start: '2026-09-01T02:00:00+00:00', end: '2026-09-01T03:00:00+00:00' }, serviceProvider: { reference: 'Organization/ORG-LAIN', display: 'Puskesmas Contoh' } }],
    Condition: [
      { resourceType: 'Condition', id: 'cond-luar-1', clinicalStatus: { coding: [{ code: 'active' }] }, category: [{ coding: [{ code: 'encounter-diagnosis' }] }], code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10', code: 'E11.9', display: 'Type 2 diabetes mellitus without complications' }] }, subject: pasien, recordedDate: '2026-09-01T02:30:00+00:00' },
      { resourceType: 'Condition', id: 'cond-luar-2', code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10', code: 'I10', display: 'Essential (primary) hypertension' }] }, subject: pasien, recordedDate: '2026-10-01T02:30:00+00:00' },
    ],
    AllergyIntolerance: [{ resourceType: 'AllergyIntolerance', id: 'alg-luar-1', clinicalStatus: { coding: [{ code: 'active' }] }, category: ['medication'], criticality: 'high', code: { text: 'Amoksisilin' }, patient: pasien, recordedDate: '2026-08-01', reaction: [{ manifestation: [{ text: 'Ruam' }] }] }],
    MedicationRequest: [{ resourceType: 'MedicationRequest', id: 'mr-luar-1', status: 'completed', contained: [{ resourceType: 'Medication', id: 'obat-1', code: { coding: [{ system: 'http://sys-ids.kemkes.go.id/kfa', code: '93001019', display: 'Metformin 500 mg' }] } }], medicationReference: { reference: '#obat-1' }, subject: pasien, authoredOn: '2026-09-01T03:00:00+00:00', dosageInstruction: [{ text: '2 x 1 tablet' }] }],
    MedicationStatement: [],
    Immunization: [{ resourceType: 'Immunization', id: 'imm-luar-1', status: 'completed', vaccineCode: { coding: [{ code: 'VAKSIN', display: 'Hepatitis B' }] }, patient: pasien, occurrenceDateTime: '2020-01-01' }],
    Composition: [{ resourceType: 'Composition', id: 'comp-luar-1', status: 'final', type: { coding: [{ system: 'http://loinc.org', code: '18842-5', display: 'Discharge summary' }] }, title: 'Resume Medis Rawat Jalan', subject: pasien, date: '2026-09-01T03:10:00+00:00', author: [{ display: 'dr. Contoh' }], section: [{ title: 'Anamnesis', text: { div: '<div xmlns="http://www.w3.org/1999/xhtml"><p>Kontrol DM</p><script>alert(1)</script></div>' } }] }],
  };
  return data[tipe] ?? [];
}

export async function satusehatRmeTiruan({ port = 0 } = {}) {
  const kunci = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const st = { gagal: new Set(), log: [] };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const body = await bacaBody(req);
    st.log.push({ method: req.method, path: u.pathname, query: u.search, tipe: req.headers['content-type'] ?? null, auth: req.headers.authorization ?? null });
    if (u.pathname === '/oauth2/v1/accesstoken') return kirim(res, 200, { access_token: 'tiruan-token', expires_in: '3599', token_type: 'BearerToken' });
    if (req.headers.authorization !== 'Bearer tiruan-token') return kirim(res, 401, { fault: { faultstring: 'Invalid Access Token', detail: { errorcode: 'keymanagement.service.invalid_access_token' } } });
    const m = /^\/fhir-r4\/v1\/([A-Za-z]+)$/.exec(u.pathname);
    if (m && req.method === 'GET') {
      if (st.gagal.has(m[1])) return kirim(res, 500, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'exception', diagnostics: 'Galat tiruan' }] });
      const ihs = u.searchParams.get('subject') ?? u.searchParams.get('patient');
      const entri = contoh(m[1], ihs).map((r) => ({ fullUrl: `${m[1]}/${r.id}`, resource: r }));
      return kirim(res, 200, { resourceType: 'Bundle', type: 'searchset', total: entri.length, entry: entri });
    }
    if (u.pathname === '/kyc/v1/generate-url' && req.method === 'POST') {
      let isi;
      try {
        isi = JSON.parse(tampakTerenkripsi(body) ? dekripsi(body, kunci.privateKey) : body);
      } catch {
        return kirim(res, 400, { metadata: { code: '400', message: 'Bad Request' }, data: {} });
      }
      if (!isi.agent_name || !/^\d{16}$/.test(String(isi.agent_nik ?? '')) || !String(isi.public_key ?? '').includes('BEGIN PUBLIC KEY')) {
        return kirim(res, 400, { metadata: { code: '400', message: 'Bad Request' }, data: {} });
      }
      const token = crypto.randomUUID();
      const balas = { metadata: { code: '200', message: 'OK' }, data: { agent_name: isi.agent_name, agent_nik: isi.agent_nik, token, url: `https://tiruan.kyc.local/kyc/v1/validation-web/${token}` } };
      if (tampakTerenkripsi(body)) return kirim(res, 200, enkripsi(JSON.stringify(balas), isi.public_key), 'text/plain');
      return kirim(res, 200, balas);
    }
    if (u.pathname === '/kyc/v1/challenge-code' && req.method === 'POST') {
      let isi;
      try {
        isi = JSON.parse(body);
      } catch {
        isi = null;
      }
      if (isi?.metadata?.method !== 'request_per_nik' || !/^\d{16}$/.test(String(isi?.data?.nik ?? ''))) return kirim(res, 400, { metadata: { code: '400', message: 'Bad Request' }, data: {} });
      return kirim(res, 200, { metadata: { code: '200', message: 'OK' }, data: { nik: isi.data.nik, name: isi.data.name, ihs_number: 'P02478375538', challenge_code: '804821', created_timestamp: '2026-11-18T10:00:00+07:00', expired_timestamp: '2026-11-18T10:05:00+07:00' } });
    }
    return kirim(res, 404, { message: 'tidak ada' });
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    publicKey: kunci.publicKey,
    log: st.log,
    atur: ({ gagal = [] } = {}) => {
      st.gagal = new Set(gagal);
    },
    tutup: () => new Promise((r) => server.close(r)),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port');
  const t = await satusehatRmeTiruan({ port: i > 0 ? Number(process.argv[i + 1]) : 4996 });
  console.log(`SIAP satusehat-rme-tiruan ${t.base}\nPublic key KYC tiruan:\n${t.publicKey}`);
}
