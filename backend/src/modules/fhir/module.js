/**
 * LAPISAN FHIR R4 INTERNAL BACA-SAJA (mesin-ke-mesin) — /api/v1/fhir   (backlog P2-19)
 *
 * Untuk sistem lain di lingkungan RS (TTE, bridging klaim, data warehouse, aplikasi mitra)
 * yang perlu membaca RME dalam format standar HL7 FHIR R4 (https://hl7.org/fhir/R4/).
 * TIDAK ADA operasi tulis.
 *
 *   POST /fhir/oauth/token                 OAuth2 client_credentials (RFC 6749 §4.4)
 *   GET  /fhir/r4/metadata                 CapabilityStatement (publik)
 *   GET  /fhir/r4/Patient/:id              ?identifier=<system>|<nilai> · ?_id=
 *        IHE PDQm (ITI-78): ?family/given/name[:exact] + birthdate, gender, telecom, mothersMaidenName, active
 *        (pencarian demografi butuh scope simrs/pdq-demografi.read & kriteria minimum — anti enumerasi)
 *   GET  /fhir/r4/Patient/$ihe-pix         IHE PIXm (ITI-83) ?sourceIdentifier=<system>|<nilai>&targetSystem=…
 *   GET  /fhir/r4/Encounter/:id            ?patient= · ?date=ge2026-01-01&date=le… · ?identifier= · ?_id=
 *   GET  /fhir/r4/Composition/:id          ?patient= · ?encounter=   (resume medis)
 *   GET  /fhir/r4/DocumentReference/:id    ?patient= · ?patient.identifier= · ?encounter= · ?status= · ?date= · ?type=
 *                                          (dokumen TTE & lampiran; IHE MHD ITI-67, profil Minimal)
 *   GET  /fhir/r4/List/:id                 ?patient= · ?patient.identifier= · ?code=folder|submissionset · ?status= · ?date=
 *                                          (folder dokumen per kunjungan; IHE MHD ITI-66)
 *   GET  /fhir/r4/Binary/:id               isi berkas (butuh scope DocumentReference; IHE MHD ITI-68)
 *   Paging: _count (maks 100, bawaan 20) & _offset; tautan next/previous di Bundle.
 *
 *   Admin (sesi pengguna, izin fhir_api.*):
 *   GET    /fhir/klien            GET /fhir/klien/scope          POST /fhir/klien
 *   PATCH  /fhir/klien/:id        POST /fhir/klien/:id/rotasi    POST /fhir/klien/:id/cabut
 *   GET    /fhir/akses-log?klien_id=&aksi=&page=
 *
 * KEAMANAN (lihat docs/KEAMANAN.md §Klien API FHIR & docs/INTEROPERABILITAS.md §2):
 *   - Bearer token (JWT 15 menit, kunci terpisah) atau X-API-Key; scope diperiksa per endpoint.
 *   - Pasien rahasia (pasien.is_rahasia) TIDAK terlihat (404/tidak muncul di pencarian) kecuali
 *     scope simrs/pasien-rahasia.read. NIK/BPJS/telepon/alamat hanya dengan simrs/identitas-lengkap.read.
 *   - ID resource opak (bukan nomor urut database).
 *   - Batas laju per klien (FHIR_RATE_LIMIT/menit, bawaan 120) & per IP di endpoint token.
 *   - Setiap permintaan dicatat di fhir_akses_log (termasuk ID pasien yang datanya keluar);
 *     penerbitan token & perubahan klien dicatat di audit_log. Token/secret tidak pernah dicatat.
 *   - Parameter pencarian yang tidak dikenal DITOLAK (400) agar filter yang salah ketik tidak
 *     diam-diam mengembalikan seluruh data.
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, Conflict, NotFound } from '../../core/errors.js';
import { partialUpdate, zx } from '../../core/crud.js';
import { streamFile } from '../../core/files.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { CS } from '../satusehat/fhir.util.js';
import {
  CLIENT_ID_RE, SCOPE_KATALOG, TOKEN_TTL_DETIK, alasanKlienDitolak, buatClientId, buatSecret, cocokSecret, hashSecret, idInternal,
  idOpak, ipValid, lupakanKlien, muatKlien, normalScope, punyaScope, sempitkanScope, terbitkanToken, verifikasiToken,
} from './fhir.auth.js';
import {
  MHD, SYS_LOKAL, capabilityStatement, compositionResource, documentReferenceResource, encounterResource, listFolderResource, operationOutcome, patientResource,
  pixParameters, searchBundle,
} from './fhir.resources.js';
import { buatAnggaran, hashLampiranSha1 } from './fhir.ihe.js';

const FHIR_JSON = 'application/fhir+json; charset=utf-8';
const angkaEnv = (nama, bawaan) => {
  const n = Number(process.env[nama]);
  return Number.isInteger(n) && n > 0 ? n : bawaan;
};

/** Error FHIR (dirender sebagai OperationOutcome). */
class FhirError extends Error {
  constructor(status, code, pesan, headers = {}) {
    super(pesan);
    this.status = status;
    this.issueCode = code;
    this.headers = headers;
  }
}
const tidakAda = (tipe) => new FhirError(404, 'not-found', `${tipe} tidak ditemukan`);
const salahParam = (pesan) => new FhirError(400, 'invalid', pesan);

function kirimFhir(res, status, body, headers = {}) {
  res.status(status);
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.setHeader('Content-Type', FHIR_JSON);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(JSON.stringify(body));
}

/** Base URL FHIR untuk fullUrl/tautan. FHIR_BASE_URL (env) diutamakan; host dari request divalidasi. */
function baseUrl(req) {
  const env = String(process.env.FHIR_BASE_URL ?? '').replace(/\/+$/, '');
  if (/^https?:\/\/[^\s]+$/i.test(env)) return env;
  const host = String(req.get('host') ?? '');
  return `${req.protocol}://${/^[A-Za-z0-9.\-:[\]]{1,255}$/.test(host) ? host : 'localhost'}/api/v1/fhir/r4`;
}

async function namaRs() {
  try {
    return (await getAllSettings())?.rumah_sakit?.nama ?? null;
  } catch {
    return null;
  }
}

// ---- Jejak akses ---------------------------------------------------------------
async function logAkses(req, { aksi, resource = null, resourceId = null, parameter = null, pasienIds = [], jumlah = 0, status = 200, klien = req.fhirKlien }) {
  try {
    await query(
      `INSERT INTO fhir_akses_log (klien_id, client_id, aksi, resource, resource_id, parameter, pasien_ids, jumlah, status_http, ip, request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [klien?.id ?? null, klien?.client_id ?? null, aksi, resource, resourceId ? String(resourceId).slice(0, 64) : null,
        parameter ? String(parameter).slice(0, 500) : null, pasienIds.length ? JSON.stringify([...new Set(pasienIds)].slice(0, 200)) : null,
        jumlah, status, req.ip ?? null, req.id ?? null],
    );
  } catch (err) {
    console.error('[fhir_akses_log] gagal:', err.message);
  }
}

const terakhirDipakai = new Map();
async function tandaiDipakai(klien) {
  const now = Date.now();
  if (now - (terakhirDipakai.get(klien.id) ?? 0) < 60_000) return;
  terakhirDipakai.set(klien.id, now);
  await query('UPDATE fhir_api_klien SET terakhir_dipakai_at = NOW() WHERE id = ?', [klien.id]).catch(() => {});
}

// =============================================================================
// TOKEN (OAuth2 client_credentials)
// =============================================================================
const router = Router();

const tokenLimiter = rateLimit({
  windowMs: 60_000,
  limit: angkaEnv('FHIR_TOKEN_RATE_LIMIT', 30),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).set('Cache-Control', 'no-store').json({ error: 'slow_down', error_description: 'Terlalu banyak permintaan token' }),
});

function errorToken(res, status, error, desc, basic = false) {
  // RFC 6749 §5.2: invalid_client → 401 + WWW-Authenticate (skema yang dipakai klien).
  if (status === 401) res.setHeader('WWW-Authenticate', basic ? 'Basic realm="simrs-fhir"' : 'Basic realm="simrs-fhir", error="invalid_client"');
  return res.status(status).set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' }).json({ error, error_description: desc });
}

/** Kredensial klien dari header Basic (RFC 6749 §2.3.1: komponen di-form-urlencode) atau body. */
function kredensialKlien(req) {
  const h = String(req.get('authorization') ?? '');
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(h);
  if (m) {
    const teks = Buffer.from(m[1], 'base64').toString('utf8');
    const i = teks.indexOf(':');
    if (i < 0) return { basic: true };
    try {
      return { basic: true, id: decodeURIComponent(teks.slice(0, i).replace(/\+/g, ' ')), secret: decodeURIComponent(teks.slice(i + 1).replace(/\+/g, ' ')) };
    } catch {
      return { basic: true };
    }
  }
  return { basic: false, id: req.body?.client_id, secret: req.body?.client_secret };
}

router.post('/oauth/token', tokenLimiter, async (req, res) => {
  if (!req.is('application/x-www-form-urlencoded')) return errorToken(res, 400, 'invalid_request', 'Gunakan Content-Type application/x-www-form-urlencoded');
  const body = req.body ?? {};
  if (body.grant_type !== 'client_credentials') return errorToken(res, 400, 'unsupported_grant_type', 'Hanya grant_type=client_credentials');
  const kred = kredensialKlien(req);
  const id = typeof kred.id === 'string' ? kred.id : '';
  const klien = await muatKlien(id);
  const tolak = alasanKlienDitolak(klien, req.ip);
  if (tolak || !cocokSecret(kred.secret, klien?.secret_hash)) {
    await logAkses(req, { aksi: 'TOKEN', status: 401, parameter: tolak ?? 'secret salah', klien: klien ?? { client_id: CLIENT_ID_RE.test(id) ? id : null } });
    return errorToken(res, 401, 'invalid_client', 'Otentikasi klien gagal', kred.basic);
  }
  const s = sempitkanScope(klien.scopes, body.scope);
  if (s.error) {
    await logAkses(req, { aksi: 'TOKEN', status: 400, parameter: s.error, klien });
    return errorToken(res, 400, 'invalid_scope', s.error);
  }
  const { token, jti } = terbitkanToken(klien, s.scopes);
  await Promise.all([
    logAkses(req, { aksi: 'TOKEN', status: 200, parameter: s.scopes.join(' '), klien }),
    audit(req, { aksi: 'TOKEN', entitas: 'fhir_api_klien', entitasId: klien.id, data: { client_id: klien.client_id, scope: s.scopes, jti } }),
    tandaiDipakai(klien),
  ]);
  return res.status(200).set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' }).json({ access_token: token, token_type: 'Bearer', expires_in: TOKEN_TTL_DETIK, scope: s.scopes.join(' ') });
});

// =============================================================================
// FHIR R4 (baca-saja)
// =============================================================================
const r4 = Router();
router.use('/r4', r4);

r4.get('/metadata', (req, res) => {
  const base = baseUrl(req);
  return kirimFhir(res, 200, capabilityStatement({ base, tokenUrl: base.replace(/\/r4$/, '/oauth/token'), software: 'SIMRS v2' }));
});

const WWW_BEARER = (err) => `Bearer realm="simrs-fhir"${err ? `, error="${err}"` : ''}`;

/** Otentikasi Bearer / X-API-Key → req.fhirKlien, req.fhirScopes. */
async function otentikasi(req, _res, next) {
  const auth = String(req.get('authorization') ?? '');
  const apiKey = req.get('x-api-key');
  let klien = null;
  let scopes = [];
  let alasan = null;
  if (/^Bearer\s+/i.test(auth)) {
    const p = verifikasiToken(auth.replace(/^Bearer\s+/i, '').trim());
    if (!p) alasan = 'Token tidak valid / kedaluwarsa';
    else {
      klien = await muatKlien(p.sub);
      alasan = alasanKlienDitolak(klien, req.ip);
      if (!alasan && (Number(p.cid) !== Number(klien.id) || Number(p.iat) < klien.berlaku_sejak)) alasan = 'Token sudah dicabut (secret dirotasi / klien dicabut)';
      // Scope efektif = scope token ∩ izin klien SAAT INI (izin yang dicabut admin langsung berlaku).
      if (!alasan) scopes = String(p.scope ?? '').split(' ').filter((s) => punyaScope(klien.scopes, s));
    }
  } else if (apiKey) {
    const [cid, ...rest] = String(apiKey).split('.');
    klien = await muatKlien(cid);
    alasan = alasanKlienDitolak(klien, req.ip) ?? (cocokSecret(rest.join('.'), klien?.secret_hash) ? null : 'API key salah');
    if (!alasan) scopes = [...klien.scopes];
  } else {
    return next(new FhirError(401, 'login', 'Butuh otentikasi: Authorization: Bearer <token> atau X-API-Key', { 'WWW-Authenticate': WWW_BEARER() }));
  }
  if (alasan) {
    await logAkses(req, { aksi: 'DITOLAK', status: 401, parameter: alasan, klien: klien ?? null });
    return next(new FhirError(401, 'login', alasan, { 'WWW-Authenticate': WWW_BEARER('invalid_token') }));
  }
  req.fhirKlien = klien;
  req.fhirScopes = scopes;
  void tandaiDipakai(klien);
  next();
}

const klienLimiter = rateLimit({
  windowMs: 60_000,
  limit: angkaEnv('FHIR_RATE_LIMIT', 120),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `fhir:${req.fhirKlien.client_id}`,
  handler: async (req, res) => {
    await logAkses(req, { aksi: 'DITOLAK', status: 429, parameter: 'batas laju' });
    return kirimFhir(res, 429, operationOutcome('throttled', 'Terlalu banyak permintaan dari klien ini. Coba lagi sebentar.'));
  },
});

r4.use(otentikasi, klienLimiter);

/** Wajib scope baca untuk resource; tolak 403 (insufficient_scope). */
function butuhScope(resource) {
  return async (req, _res, next) => {
    if (punyaScope(req.fhirScopes, `system/${resource}.read`)) return next();
    await logAkses(req, { aksi: 'DITOLAK', resource, status: 403, parameter: `scope system/${resource}.read tidak ada` });
    return next(new FhirError(403, 'forbidden', `Scope system/${resource}.read dibutuhkan`, { 'WWW-Authenticate': WWW_BEARER('insufficient_scope') }));
  };
}
const bolehRahasia = (req) => punyaScope(req.fhirScopes, 'simrs/pasien-rahasia.read');
const identitasLengkap = (req) => punyaScope(req.fhirScopes, 'simrs/identitas-lengkap.read');

// ---- Parameter pencarian --------------------------------------------------------
const PARAM_UMUM = new Set(['_count', '_offset', '_format']);
/** Ambil parameter (nilai berulang → array), tolak yang tidak dikenal. */
function bacaParam(req, dikenal) {
  const out = {};
  for (const [k, v] of Object.entries(req.query)) {
    if (!dikenal.includes(k) && !PARAM_UMUM.has(k)) throw salahParam(`Parameter pencarian tidak didukung: ${k}`);
    out[k] = Array.isArray(v) ? v.map(String) : [String(v)];
  }
  if (out._format && !/^(json|application\/(fhir\+)?json)$/.test(out._format[0])) throw new FhirError(406, 'not-supported', 'Hanya format JSON');
  const tunggal = (k) => {
    if (!out[k]) return undefined;
    if (out[k].length > 1) throw salahParam(`Parameter ${k} hanya boleh sekali`);
    return out[k][0];
  };
  const count = tunggal('_count') === undefined ? 20 : Number(tunggal('_count'));
  const offset = tunggal('_offset') === undefined ? 0 : Number(tunggal('_offset'));
  if (!Number.isInteger(count) || count < 0 || count > 100) throw salahParam('_count harus 0–100');
  if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) throw salahParam('_offset tidak valid');
  return { out, tunggal, count, offset };
}

/** "Patient/<id>" atau "<id>" → id internal (null bila tidak valid). */
function refInternal(nilai, tipe) {
  const m = new RegExp(`^(?:${tipe}/)?([0-9a-f]{32})$`).exec(String(nilai ?? ''));
  return m ? idInternal(tipe, m[1]) : null;
}

/** Parameter tanggal FHIR (prefix ge/le/gt/lt/eq + YYYY-MM-DD) → potongan SQL. */
function filterTanggal(nilai, kolom) {
  const where = [];
  const params = [];
  for (const v of nilai ?? []) {
    const m = /^(eq|ge|le|gt|lt)?(\d{4}-\d{2}-\d{2})$/.exec(v);
    if (!m) throw salahParam(`date tidak valid: ${v} (pakai ge/le/gt/lt/eq + YYYY-MM-DD)`);
    const [, op = 'eq', tgl] = m;
    if (op === 'eq') {
      where.push(`${kolom} >= ? AND ${kolom} < DATE_ADD(?, INTERVAL 1 DAY)`);
      params.push(tgl, tgl);
    } else if (op === 'ge') {
      where.push(`${kolom} >= ?`);
      params.push(tgl);
    } else if (op === 'gt') {
      where.push(`${kolom} >= DATE_ADD(?, INTERVAL 1 DAY)`);
      params.push(tgl);
    } else if (op === 'lt') {
      where.push(`${kolom} < ?`);
      params.push(tgl);
    } else {
      where.push(`${kolom} < DATE_ADD(?, INTERVAL 1 DAY)`);
      params.push(tgl);
    }
  }
  return { where, params };
}

const selfQuery = (req) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) if (k !== '_offset') for (const x of Array.isArray(v) ? v : [v]) p.append(k, String(x));
  return p.toString();
};

async function kirimBundle(req, res, { resourceType, resources, total, count, offset, pasienIds, parameter }) {
  await logAkses(req, { aksi: 'SEARCH', resource: resourceType, parameter, pasienIds, jumlah: resources.length });
  return kirimFhir(res, 200, searchBundle({ base: baseUrl(req), resourceType, resources, total, selfQuery: selfQuery(req), count, offset }));
}

async function kirimResource(req, res, resource, pasienId) {
  await logAkses(req, { aksi: 'READ', resource: resource.resourceType, resourceId: resource.id, pasienIds: pasienId ? [pasienId] : [], jumlah: 1 });
  return kirimFhir(res, 200, resource);
}

// ---- Patient ------------------------------------------------------------------------
const PASIEN_COLS = 'p.id, p.no_rm, p.nik, p.no_bpjs, p.ihs_number, p.nama, p.jenis_kelamin, p.tanggal_lahir, p.is_meninggal, p.tanggal_meninggal, p.no_hp, p.email, p.alamat, p.kode_pos, p.updated_at, p.deleted_at';
const IDENT_PASIEN = {
  [SYS_LOKAL.noRm]: { kolom: 'p.no_rm', re: /^[A-Za-z0-9-]{1,12}$/ },
  [CS.nik]: { kolom: 'p.nik', re: /^\d{16}$/ },
  [CS.ihsNumber]: { kolom: 'p.ihs_number', re: /^[A-Za-z0-9\-.]{1,30}$/ },
  [SYS_LOKAL.noBpjs]: { kolom: 'p.no_bpjs', re: /^\d{13}$/, lengkap: true },
};

r4.get('/Patient/:id', butuhScope('Patient'), async (req, res) => {
  if (req.params.id === '$ihe-pix') return ihePix(req, res);
  const id = idInternal('Patient', req.params.id);
  const p = id ? await queryOne(`SELECT ${PASIEN_COLS}, p.is_rahasia FROM pasien p WHERE p.id = ? AND p.deleted_at IS NULL`, [id]) : null;
  if (!p || (p.is_rahasia && !bolehRahasia(req))) throw tidakAda('Patient');
  return kirimResource(req, res, patientResource(p, { lengkap: identitasLengkap(req) }), p.id);
});

/** Parameter identifier "<system>|<nilai>" (tanpa system = No. RM) → { def, nilai, sys } — tervalidasi. */
function identifierPasien(req, v, label = 'identifier') {
  const i = v.lastIndexOf('|');
  const sys = i >= 0 ? v.slice(0, i) : SYS_LOKAL.noRm;
  const nilai = i >= 0 ? v.slice(i + 1) : v;
  const def = IDENT_PASIEN[sys];
  if (!def) throw salahParam(`Sistem ${label} tidak didukung: ${sys}`);
  if (def.lengkap && !identitasLengkap(req)) throw new FhirError(403, 'forbidden', 'Pencarian No. BPJS butuh scope simrs/identitas-lengkap.read');
  if (!def.re.test(nilai)) throw salahParam(`Format nilai ${label} tidak valid`);
  return { def, nilai, sys };
}

/** Potongan SQL pencarian string FHIR pada kolom nama (awal kata; :exact = sama persis; tidak peka huruf). */
function filterNama(kolom, nilai, exact) {
  const v = String(nilai).trim().replace(/\s+/g, ' ');
  if (!v || v.length > 100) throw salahParam('Nilai pencarian nama kosong / terlalu panjang');
  if (exact) return { sql: `UPPER(${kolom}) = UPPER(?)`, params: [v] };
  const where = [];
  const params = [];
  for (const kata of v.split(' ').slice(0, 5)) {
    const esc = kata.replace(/[\\%_]/g, (c) => `\\${c}`);
    where.push(`(UPPER(${kolom}) LIKE UPPER(?) OR UPPER(${kolom}) LIKE UPPER(?))`);
    params.push(`${esc}%`, `% ${esc}%`);
  }
  return { sql: where.join(' AND '), params };
}

const PARAM_NAMA = ['family', 'family:exact', 'given', 'given:exact', 'name', 'name:exact'];
const PARAM_PDQ = [...PARAM_NAMA, 'birthdate', 'gender', 'telecom', 'mothersMaidenName', 'active'];
const GENDER = { male: 'L', female: 'P' };

r4.get('/Patient', butuhScope('Patient'), async (req, res) => {
  const { out, tunggal, count, offset } = bacaParam(req, ['identifier', '_id', ...PARAM_PDQ]);
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (!bolehRahasia(req)) where.push('p.is_rahasia = 0');
  const namaParam = PARAM_NAMA.filter((k) => out[k]);
  const demografi = Boolean(namaParam.length || out.birthdate || out.gender || out.telecom || out.mothersMaidenName || out.active);
  if (!out.identifier && !out._id && !demografi) throw salahParam('Pencarian Patient wajib memakai identifier, _id, atau parameter demografi IHE PDQm');
  // Kriteria minimum pencarian demografi (anti enumerasi): nama + tanggal lahir, atau telecom persis — kecuali
  // sudah dipersempit identifier/_id. Diperiksa SEBELUM scope agar galat kriteria selalu 400.
  if (demografi && !out.identifier && !out._id && !((namaParam.length || out.mothersMaidenName) && out.birthdate) && !out.telecom) {
    throw salahParam('Pencarian demografi (IHE PDQm) wajib minimal nama (family/given/name) + birthdate, atau telecom');
  }
  if (demografi && !punyaScope(req.fhirScopes, 'simrs/pdq-demografi.read')) {
    await logAkses(req, { aksi: 'DITOLAK', resource: 'Patient', status: 403, parameter: 'scope simrs/pdq-demografi.read tidak ada' });
    throw new FhirError(403, 'forbidden', 'Pencarian demografi (IHE PDQm) butuh scope simrs/pdq-demografi.read', { 'WWW-Authenticate': WWW_BEARER('insufficient_scope') });
  }
  if (out._id) {
    const id = idInternal('Patient', tunggal('_id'));
    where.push('p.id = ?');
    params.push(id ?? 0);
  }
  if (out.identifier) {
    const { def, nilai } = identifierPasien(req, tunggal('identifier'));
    where.push(`${def.kolom} = ?`);
    params.push(nilai);
  }
  for (const k of namaParam) {
    for (const v of out[k]) {
      const f = filterNama('p.nama', v, k.endsWith(':exact'));
      where.push(f.sql);
      params.push(...f.params);
    }
  }
  if (out.mothersMaidenName) {
    const f = filterNama('p.nama_ibu', tunggal('mothersMaidenName'), false);
    where.push(f.sql);
    params.push(...f.params);
  }
  if (out.birthdate) {
    const t = filterTanggal(out.birthdate, 'p.tanggal_lahir');
    where.push(...t.where);
    params.push(...t.params);
  }
  if (out.gender) {
    const g = tunggal('gender');
    if (!['male', 'female', 'unknown', 'other'].includes(g)) throw salahParam('gender: male | female | unknown | other');
    if (GENDER[g]) {
      where.push('p.jenis_kelamin = ?');
      params.push(GENDER[g]);
    } else where.push(g === 'other' ? '1 = 0' : "p.jenis_kelamin NOT IN ('L','P')");
  }
  if (out.active) {
    const a = tunggal('active');
    if (!['true', 'false'].includes(a)) throw salahParam('active: true | false');
    if (a === 'false') where.push('1 = 0'); // pasien terhapus tidak pernah dipublikasikan
  }
  if (out.telecom) {
    if (!identitasLengkap(req)) throw new FhirError(403, 'forbidden', 'Pencarian telecom butuh scope simrs/identitas-lengkap.read');
    const v = tunggal('telecom');
    const i = v.indexOf('|');
    const sys = i >= 0 ? v.slice(0, i) : '';
    const nilai = (i >= 0 ? v.slice(i + 1) : v).trim();
    if (!nilai || nilai.length > 120) throw salahParam('Nilai telecom tidak valid');
    if (sys && !['phone', 'email'].includes(sys)) throw salahParam('telecom: sistem phone | email');
    if (sys === 'email' || (!sys && nilai.includes('@'))) {
      where.push('LOWER(p.email) = LOWER(?)');
      params.push(nilai);
    } else {
      const angka = nilai.replace(/[^\d+]/g, '');
      if (!/^\+?\d{6,15}$/.test(angka)) throw salahParam('Nomor telepon tidak valid');
      // Tersimpan bisa 08…, +628…, atau 628… — cocokkan ketiganya.
      const lokal = angka.startsWith('+62') ? `0${angka.slice(3)}` : angka.startsWith('62') ? `0${angka.slice(2)}` : angka;
      where.push('(p.no_hp = ? OR p.no_hp = ? OR p.no_hp = ?)');
      params.push(lokal, `+62${lokal.slice(1)}`, `62${lokal.slice(1)}`);
    }
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    count ? query(`SELECT ${PASIEN_COLS} FROM pasien p ${w} ORDER BY p.id LIMIT ? OFFSET ?`, [...params, count, offset]) : [],
    queryOne(`SELECT COUNT(*) AS n FROM pasien p ${w}`, params),
  ]);
  const lengkap = identitasLengkap(req);
  // Parameter dicatat tanpa nilai pribadi (nama, tanggal lahir, telepon disamarkan).
  const jejak = Object.keys(out)
    .filter((k) => !['_count', '_offset', '_format'].includes(k))
    .map((k) => (k === 'identifier' ? `identifier=${String(out.identifier[0]).split('|')[0]}|***` : `${k}=***`));
  return kirimBundle(req, res, {
    resourceType: 'Patient', resources: rows.map((p) => patientResource(p, { lengkap })), total: Number(c.n), count, offset,
    pasienIds: rows.map((p) => p.id), parameter: jejak.join('&'),
  });
});

// ---- IHE PIXm: Patient/$ihe-pix (ITI-83) ---------------------------------------------------
/**
 * Rujukan silang identifier pasien (No. RM, IHS, NIK, No. BPJS) — https://profiles.ihe.net/ITI/PIXm/ITI-83.html
 *   400 code-invalid: sistem sourceIdentifier tidak dikenal · 404 not-found: pasien tidak ditemukan ·
 *   403 code-invalid: targetSystem tidak dikenal. Sebagai TARGET, NIK & No. BPJS hanya dengan scope
 *   simrs/identitas-lengkap.read (sama dengan Patient); sebagai SUMBER, No. BPJS butuh scope tsb.
 *   Identifier domain sumber tidak diulang di respons.
 */
async function ihePix(req, res) {
  const { out, tunggal } = bacaParam(req, ['sourceIdentifier', 'targetSystem']);
  if (!out.sourceIdentifier) throw salahParam('Parameter sourceIdentifier wajib (format <system>|<nilai>)');
  const src = tunggal('sourceIdentifier');
  const iSys = src.lastIndexOf('|');
  if (iSys < 1) throw new FhirError(400, 'code-invalid', 'sourceIdentifier wajib menyertakan system (Assigning Authority): <system>|<nilai>');
  if (!IDENT_PASIEN[src.slice(0, iSys)]) throw new FhirError(400, 'code-invalid', 'sourceIdentifier Assigning Authority not found');
  const lengkap = identitasLengkap(req);
  const sumber = identifierPasien(req, src, 'sourceIdentifier');
  const target = [...new Set((out.targetSystem ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean))];
  for (const t of target) {
    const def = IDENT_PASIEN[t];
    if (!def) throw new FhirError(403, 'code-invalid', `targetSystem not found: ${t}`);
    if ((def.lengkap || t === CS.nik) && !lengkap) throw new FhirError(403, 'forbidden', `targetSystem ${t} butuh scope simrs/identitas-lengkap.read`);
  }
  const p = await queryOne(
    `SELECT ${PASIEN_COLS} FROM pasien p WHERE ${sumber.def.kolom} = ? AND p.deleted_at IS NULL${bolehRahasia(req) ? '' : ' AND p.is_rahasia = 0'} ORDER BY p.id LIMIT 1`,
    [sumber.nilai],
  );
  const jejak = `$ihe-pix sourceIdentifier=${sumber.sys}|***${target.length ? ` targetSystem=${target.join(',')}` : ''}`;
  if (!p) {
    await logAkses(req, { aksi: 'OPERASI', resource: 'Patient', status: 404, parameter: jejak });
    throw new FhirError(404, 'not-found', 'sourceIdentifier Patient Identifier not found');
  }
  const semua = [
    { system: SYS_LOKAL.noRm, value: p.no_rm },
    p.ihs_number ? { system: CS.ihsNumber, value: p.ihs_number } : null,
    lengkap && p.nik ? { system: CS.nik, value: p.nik } : null,
    lengkap && p.no_bpjs ? { system: SYS_LOKAL.noBpjs, value: p.no_bpjs } : null,
  ].filter(Boolean);
  const identifiers = semua.filter((i) => i.system !== sumber.sys && (!target.length || target.includes(i.system)));
  const pid = idOpak('Patient', p.id);
  await logAkses(req, { aksi: 'OPERASI', resource: 'Patient', resourceId: pid, status: 200, pasienIds: [p.id], jumlah: 1, parameter: jejak });
  return kirimFhir(res, 200, pixParameters({ identifiers, patientId: pid }));
}

// ---- Encounter ----------------------------------------------------------------------
const KUNJ_SELECT = `
  SELECT k.id, k.no_registrasi, k.pasien_id, k.jenis, k.status, k.waktu_daftar, k.waktu_mulai, k.waktu_selesai, k.cara_pulang, k.keluhan_utama, k.updated_at,
         p.nama AS pasien_nama, u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama
    FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes n ON n.id = k.dokter_id`;

r4.get('/Encounter/:id', butuhScope('Encounter'), async (req, res) => {
  const id = idInternal('Encounter', req.params.id);
  const k = id ? await queryOne(`${KUNJ_SELECT} WHERE k.id = ? AND p.deleted_at IS NULL${bolehRahasia(req) ? '' : ' AND p.is_rahasia = 0'}`, [id]) : null;
  if (!k) throw tidakAda('Encounter');
  return kirimResource(req, res, encounterResource(k, { rs: await namaRs() }), k.pasien_id);
});

r4.get('/Encounter', butuhScope('Encounter'), async (req, res) => {
  const { out, tunggal, count, offset } = bacaParam(req, ['patient', 'date', 'identifier', '_id']);
  if (!out.patient && !out.identifier && !out._id) throw salahParam('Pencarian Encounter wajib memakai patient, identifier, atau _id');
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (!bolehRahasia(req)) where.push('p.is_rahasia = 0');
  if (out.patient) {
    where.push('k.pasien_id = ?');
    params.push(refInternal(tunggal('patient'), 'Patient') ?? 0);
  }
  if (out._id) {
    where.push('k.id = ?');
    params.push(idInternal('Encounter', tunggal('_id')) ?? 0);
  }
  if (out.identifier) {
    const v = tunggal('identifier');
    const i = v.lastIndexOf('|');
    if (i >= 0 && v.slice(0, i) !== SYS_LOKAL.noRegistrasi) throw salahParam(`Sistem identifier tidak didukung: ${v.slice(0, i)}`);
    where.push('k.no_registrasi = ?');
    params.push(i >= 0 ? v.slice(i + 1) : v);
  }
  const tgl = filterTanggal(out.date, 'k.waktu_daftar');
  where.push(...tgl.where);
  params.push(...tgl.params);
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c, rs] = await Promise.all([
    count ? query(`${KUNJ_SELECT} ${w} ORDER BY k.waktu_daftar DESC, k.id DESC LIMIT ? OFFSET ?`, [...params, count, offset]) : [],
    queryOne(`SELECT COUNT(*) AS n FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id ${w}`, params),
    namaRs(),
  ]);
  return kirimBundle(req, res, {
    resourceType: 'Encounter', resources: rows.map((k) => encounterResource(k, { rs })), total: Number(c.n), count, offset,
    pasienIds: rows.map((k) => k.pasien_id), parameter: Object.keys(out).join(','),
  });
});

// ---- Composition (resume medis) -------------------------------------------------------
const RESUME_SELECT = `
  SELECT a.id, a.kunjungan_id, a.waktu, a.data, a.updated_at, k.no_registrasi, k.jenis AS kunjungan_jenis, k.pasien_id, p.nama AS pasien_nama,
         ${NAMA_NAKES_SQL('np')} AS penulis_nama, ${NAMA_NAKES_SQL('nd')} AS dokter_nama
    FROM asesmen a JOIN form_template ft ON ft.id = a.template_id AND ft.kode = 'RESUME_MEDIS'
    JOIN kunjungan k ON k.id = a.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
    LEFT JOIN nakes np ON np.id = a.petugas_id LEFT JOIN nakes nd ON nd.id = k.dokter_id`;

r4.get('/Composition/:id', butuhScope('Composition'), async (req, res) => {
  const id = idInternal('Composition', req.params.id);
  const a = id ? await queryOne(`${RESUME_SELECT} WHERE a.id = ? AND a.deleted_at IS NULL AND p.deleted_at IS NULL${bolehRahasia(req) ? '' : ' AND p.is_rahasia = 0'}`, [id]) : null;
  if (!a) throw tidakAda('Composition');
  return kirimResource(req, res, compositionResource(a, { rs: await namaRs() }), a.pasien_id);
});

r4.get('/Composition', butuhScope('Composition'), async (req, res) => {
  const { out, tunggal, count, offset } = bacaParam(req, ['patient', 'encounter', '_id']);
  if (!out.patient && !out.encounter && !out._id) throw salahParam('Pencarian Composition wajib memakai patient, encounter, atau _id');
  const where = ['a.deleted_at IS NULL', 'p.deleted_at IS NULL'];
  const params = [];
  if (!bolehRahasia(req)) where.push('p.is_rahasia = 0');
  if (out.patient) {
    where.push('k.pasien_id = ?');
    params.push(refInternal(tunggal('patient'), 'Patient') ?? 0);
  }
  if (out.encounter) {
    where.push('a.kunjungan_id = ?');
    params.push(refInternal(tunggal('encounter'), 'Encounter') ?? 0);
  }
  if (out._id) {
    where.push('a.id = ?');
    params.push(idInternal('Composition', tunggal('_id')) ?? 0);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c, rs] = await Promise.all([
    count ? query(`${RESUME_SELECT} ${w} ORDER BY a.waktu DESC, a.id DESC LIMIT ? OFFSET ?`, [...params, count, offset]) : [],
    queryOne(
      `SELECT COUNT(*) AS n FROM asesmen a JOIN form_template ft ON ft.id = a.template_id AND ft.kode = 'RESUME_MEDIS'
         JOIN kunjungan k ON k.id = a.kunjungan_id JOIN pasien p ON p.id = k.pasien_id ${w}`,
      params,
    ),
    namaRs(),
  ]);
  return kirimBundle(req, res, {
    resourceType: 'Composition', resources: rows.map((a) => compositionResource(a, { rs })), total: Number(c.n), count, offset,
    pasienIds: rows.map((a) => a.pasien_id), parameter: Object.keys(out).join(','),
  });
});

// ---- DocumentReference & Binary (IHE MHD ITI-67/68) ----------------------------------------------
/**
 * Dokumen = (1) dokumen TTE (tte_dokumen, selain DIBATALKAN; berkas = PDF bertanda tangan bila ada)
 *         + (2) lampiran entitas pasien/kunjungan (unggahan berkas RM).
 * `filter` → { tte: [sql, params], lampiran: [sql, params] }.
 * Kolom `berkas_path` & `berkas_id` hanya untuk menghitung hash (tidak pernah dikirim ke klien).
 */
function sqlDokumen(filter) {
  const tte = `
    SELECT 'TTE' AS sumber, t.id, t.jenis, t.judul, t.status, t.pasien_id, t.kunjungan_id, t.lampiran_asli_id, t.lampiran_ttd_id,
           t.ditandatangani_at, t.created_at, t.updated_at, l.mime, l.ukuran, l.nama_asli, l.created_at AS lampiran_created_at,
           NULL AS entitas, NULL AS keterangan, p.is_rahasia, l.id AS berkas_id, l.path AS berkas_path,
           COALESCE(t.ditandatangani_at, t.created_at) AS tgl_dokumen
      FROM tte_dokumen t JOIN lampiran l ON l.id = COALESCE(t.lampiran_ttd_id, t.lampiran_asli_id) JOIN pasien p ON p.id = t.pasien_id
     WHERE t.status <> 'DIBATALKAN' AND l.deleted_at IS NULL AND p.deleted_at IS NULL ${filter.tte[0]}`;
  const lam = `
    SELECT 'LAMPIRAN' AS sumber, l.id, NULL AS jenis, NULL AS judul, NULL AS status, p.id AS pasien_id, k.id AS kunjungan_id, NULL AS lampiran_asli_id,
           NULL AS lampiran_ttd_id, NULL AS ditandatangani_at, l.created_at, l.created_at AS updated_at, l.mime, l.ukuran, l.nama_asli,
           l.created_at AS lampiran_created_at, l.entitas, l.keterangan, p.is_rahasia, l.id AS berkas_id, l.path AS berkas_path,
           l.created_at AS tgl_dokumen
      FROM lampiran l LEFT JOIN kunjungan k ON l.entitas = 'kunjungan' AND k.id = l.entitas_id
      JOIN pasien p ON p.id = IF(l.entitas = 'pasien', l.entitas_id, k.pasien_id)
     WHERE l.entitas IN ('pasien', 'kunjungan') AND l.deleted_at IS NULL AND p.deleted_at IS NULL ${filter.lampiran[0]}`;
  return { sql: `${tte} UNION ALL ${lam}`, params: [...filter.tte[1], ...filter.lampiran[1]] };
}

/** Baris dokumen → DocumentReference (+ hash SHA-1 bila dalam anggaran baca). */
async function dokumenKeResource(rows, base) {
  const anggaran = buatAnggaran();
  const out = [];
  for (const r of rows) {
    const hash = await hashLampiranSha1({ id: r.berkas_id, path: r.berkas_path }, anggaran);
    const { berkas_path: _p, berkas_id: _b, tgl_dokumen: _t, ...bersihBaris } = r;
    out.push(documentReferenceResource({ ...bersihBaris, hash_sha1: hash }, { base }));
  }
  return out;
}

r4.get('/DocumentReference/:id', butuhScope('DocumentReference'), async (req, res) => {
  const d = idInternal(['DocumentReference', 'DocTte'], req.params.id);
  if (!d) throw tidakAda('DocumentReference');
  const rahasia = bolehRahasia(req) ? '' : ' AND p.is_rahasia = 0';
  const f = d.tipe === 'DocTte'
    ? { tte: [`AND t.id = ?${rahasia}`, [d.id]], lampiran: ['AND 1 = 0', []] }
    : { tte: ['AND 1 = 0', []], lampiran: [`AND l.id = ?${rahasia}`, [d.id]] };
  const { sql, params } = sqlDokumen(f);
  const r = await queryOne(sql, params);
  if (!r) throw tidakAda('DocumentReference');
  const [resource] = await dokumenKeResource([r], baseUrl(req));
  return kirimResource(req, res, resource, r.pasien_id);
});

/** Kode LOINC jenis dokumen TTE yang dipublikasikan (DocumentReference.type). */
const LOINC_JENIS_TTE = { '18842-5': ['RESUME_MEDIS', 'RINGKASAN_PULANG'], '11488-4': ['SURAT'], '11502-2': ['HASIL_PENUNJANG'], '59284-0': ['CONSENT'] };

/** patient / patient.identifier (MHD) → ID internal pasien (0 bila tidak cocok). */
async function pasienDariParam(req, out, tunggal) {
  if (out.patient && out['patient.identifier']) throw salahParam('Pakai salah satu: patient atau patient.identifier');
  if (out.patient) return refInternal(tunggal('patient'), 'Patient') ?? 0;
  if (out['patient.identifier']) {
    const { def, nilai } = identifierPasien(req, tunggal('patient.identifier'), 'patient.identifier');
    const p = await queryOne(`SELECT p.id FROM pasien p WHERE ${def.kolom} = ? AND p.deleted_at IS NULL ORDER BY p.id LIMIT 1`, [nilai]);
    return p?.id ?? 0;
  }
  return null;
}

/** Parameter status MHD: hanya "current" yang dipublikasikan. */
function statusCurrent(out) {
  if (!out.status) return true;
  const nilai = out.status.flatMap((v) => v.split(',')).map((v) => v.trim());
  const asing = nilai.filter((v) => !['current', 'superseded', 'entered-in-error'].includes(v));
  if (asing.length) throw salahParam(`status tidak dikenal: ${asing.join(', ')}`);
  return nilai.includes('current');
}

r4.get('/DocumentReference', butuhScope('DocumentReference'), async (req, res) => {
  const { out, tunggal, count, offset } = bacaParam(req, ['patient', 'patient.identifier', 'encounter', 'status', 'date', 'type', '_id']);
  if (!out.patient && !out['patient.identifier'] && !out.encounter && !out._id) throw salahParam('Pencarian DocumentReference wajib memakai patient, patient.identifier, encounter, atau _id');
  const tw = [];
  const tp = [];
  const lw = [];
  const lp = [];
  const keduanya = (sqlT, sqlL, ...vals) => {
    tw.push(sqlT);
    lw.push(sqlL);
    tp.push(...vals);
    lp.push(...vals);
  };
  if (!bolehRahasia(req)) keduanya('AND p.is_rahasia = 0', 'AND p.is_rahasia = 0');
  if (!statusCurrent(out)) keduanya('AND 1 = 0', 'AND 1 = 0');
  const pid = await pasienDariParam(req, out, tunggal);
  if (pid !== null) {
    tw.push('AND t.pasien_id = ?');
    tp.push(pid);
    lw.push('AND p.id = ?');
    lp.push(pid);
  }
  if (out.encounter) {
    const kid = refInternal(tunggal('encounter'), 'Encounter') ?? 0;
    tw.push('AND t.kunjungan_id = ?');
    tp.push(kid);
    lw.push("AND l.entitas = 'kunjungan' AND l.entitas_id = ?");
    lp.push(kid);
  }
  if (out._id) {
    const d = idInternal(['DocumentReference', 'DocTte'], tunggal('_id'));
    if (!d) keduanya('AND 1 = 0', 'AND 1 = 0');
    else if (d.tipe === 'DocTte') {
      tw.push('AND t.id = ?');
      tp.push(d.id);
      lw.push('AND 1 = 0');
    } else {
      tw.push('AND 1 = 0');
      lw.push('AND l.id = ?');
      lp.push(d.id);
    }
  }
  if (out.date) {
    const ft = filterTanggal(out.date, 'COALESCE(t.ditandatangani_at, t.created_at)');
    const fl = filterTanggal(out.date, 'l.created_at');
    tw.push(...ft.where.map((x) => `AND ${x}`));
    tp.push(...ft.params);
    lw.push(...fl.where.map((x) => `AND ${x}`));
    lp.push(...fl.params);
  }
  if (out.type) {
    const kode = out.type.flatMap((v) => v.split(',')).map((v) => {
      const i = v.lastIndexOf('|');
      if (i >= 0 && v.slice(0, i) && v.slice(0, i) !== CS.loinc) throw salahParam(`Sistem type tidak didukung: ${v.slice(0, i)} (pakai ${CS.loinc})`);
      return i >= 0 ? v.slice(i + 1) : v;
    });
    const jenis = kode.flatMap((k) => LOINC_JENIS_TTE[k] ?? []);
    if (!jenis.length) keduanya('AND 1 = 0', 'AND 1 = 0');
    else {
      tw.push(`AND t.jenis IN (${jenis.map(() => '?').join(',')})`);
      tp.push(...jenis);
      lw.push('AND 1 = 0'); // lampiran tidak berkode jenis
    }
  }
  const { sql, params } = sqlDokumen({ tte: [tw.join(' '), tp], lampiran: [lw.join(' '), lp] });
  const [rows, c] = await Promise.all([
    count ? query(`SELECT * FROM (${sql}) d ORDER BY d.tgl_dokumen DESC, d.sumber, d.id DESC LIMIT ? OFFSET ?`, [...params, count, offset]) : [],
    queryOne(`SELECT COUNT(*) AS n FROM (${sql}) d`, params),
  ]);
  return kirimBundle(req, res, {
    resourceType: 'DocumentReference', resources: await dokumenKeResource(rows, baseUrl(req)), total: Number(c.n), count, offset,
    pasienIds: rows.map((r) => r.pasien_id), parameter: Object.keys(out).map((k) => (k === 'patient.identifier' ? `${k}=${String(out[k][0]).split('|')[0]}|***` : k)).join(','),
  });
});

// ---- List — folder dokumen per kunjungan (IHE MHD ITI-66) -------------------------------------
const FOLDER_SELECT = `
  SELECT k.id AS kunjungan_id, k.pasien_id, k.no_registrasi, k.waktu_daftar, k.updated_at, u.nama AS unit_nama, p.is_rahasia
    FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id`;
/** Kunjungan yang punya minimal satu dokumen terpublikasi. */
const ADA_DOKUMEN = `(EXISTS (SELECT 1 FROM tte_dokumen t JOIN lampiran l ON l.id = COALESCE(t.lampiran_ttd_id, t.lampiran_asli_id)
                              WHERE t.kunjungan_id = k.id AND t.status <> 'DIBATALKAN' AND l.deleted_at IS NULL)
                  OR EXISTS (SELECT 1 FROM lampiran l WHERE l.entitas = 'kunjungan' AND l.entitas_id = k.id AND l.deleted_at IS NULL))`;

async function isiFolder(kunjunganIds, rahasiaBoleh) {
  if (!kunjunganIds.length) return new Map();
  const ph = kunjunganIds.map(() => '?').join(',');
  const rahasia = rahasiaBoleh ? '' : ' AND p.is_rahasia = 0';
  const { sql, params } = sqlDokumen({
    tte: [`AND t.kunjungan_id IN (${ph})${rahasia}`, kunjunganIds],
    lampiran: [`AND l.entitas = 'kunjungan' AND l.entitas_id IN (${ph})${rahasia}`, kunjunganIds],
  });
  const rows = await query(`SELECT d.sumber, d.id, d.kunjungan_id FROM (${sql}) d ORDER BY d.tgl_dokumen, d.sumber, d.id`, params);
  const peta = new Map();
  for (const r of rows) {
    if (!peta.has(r.kunjungan_id)) peta.set(r.kunjungan_id, []);
    peta.get(r.kunjungan_id).push(r);
  }
  return peta;
}

r4.get('/List/:id', butuhScope('List'), async (req, res) => {
  const id = idInternal('List', req.params.id);
  const k = id ? await queryOne(`${FOLDER_SELECT} WHERE k.id = ? AND p.deleted_at IS NULL${bolehRahasia(req) ? '' : ' AND p.is_rahasia = 0'} AND ${ADA_DOKUMEN}`, [id]) : null;
  if (!k) throw tidakAda('List');
  const isi = await isiFolder([k.kunjungan_id], bolehRahasia(req));
  return kirimResource(req, res, listFolderResource(k, isi.get(k.kunjungan_id) ?? []), k.pasien_id);
});

r4.get('/List', butuhScope('List'), async (req, res) => {
  const { out, tunggal, count, offset } = bacaParam(req, ['patient', 'patient.identifier', 'code', 'status', 'date', '_id']);
  if (!out.patient && !out['patient.identifier'] && !out._id) throw salahParam('Pencarian List wajib memakai patient, patient.identifier, atau _id');
  const where = ['p.deleted_at IS NULL', ADA_DOKUMEN];
  const params = [];
  if (!bolehRahasia(req)) where.push('p.is_rahasia = 0');
  if (!statusCurrent(out)) where.push('1 = 0');
  if (out.code) {
    const kode = out.code.flatMap((v) => v.split(',')).map((v) => {
      const i = v.lastIndexOf('|');
      if (i >= 0 && v.slice(0, i) && v.slice(0, i) !== MHD.listTypes) throw salahParam(`Sistem code tidak didukung: ${v.slice(0, i)}`);
      return i >= 0 ? v.slice(i + 1) : v;
    });
    const asing = kode.filter((x) => !['folder', 'submissionset'].includes(x));
    if (asing.length) throw salahParam(`code tidak dikenal: ${asing.join(', ')} (folder | submissionset)`);
    // SubmissionSet tidak disimpan SIMRS (dokumen tidak dikirim lewat ITI-65) → hanya folder.
    if (!kode.includes('folder')) where.push('1 = 0');
  }
  const pid = await pasienDariParam(req, out, tunggal);
  if (pid !== null) {
    where.push('k.pasien_id = ?');
    params.push(pid);
  }
  if (out._id) {
    where.push('k.id = ?');
    params.push(idInternal('List', tunggal('_id')) ?? 0);
  }
  const tgl = filterTanggal(out.date, 'k.waktu_daftar');
  where.push(...tgl.where);
  params.push(...tgl.params);
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    count ? query(`${FOLDER_SELECT} ${w} ORDER BY k.waktu_daftar DESC, k.id DESC LIMIT ? OFFSET ?`, [...params, count, offset]) : [],
    queryOne(`SELECT COUNT(*) AS n FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id ${w}`, params),
  ]);
  const isi = await isiFolder(rows.map((r) => r.kunjungan_id), bolehRahasia(req));
  return kirimBundle(req, res, {
    resourceType: 'List', resources: rows.map((k) => listFolderResource(k, isi.get(k.kunjungan_id) ?? [])), total: Number(c.n), count, offset,
    pasienIds: rows.map((r) => r.pasien_id), parameter: Object.keys(out).map((k) => (k === 'patient.identifier' ? `${k}=${String(out[k][0]).split('|')[0]}|***` : k)).join(','),
  });
});

r4.get('/Binary/:id', butuhScope('DocumentReference'), async (req, res) => {
  const id = idInternal('Binary', req.params.id);
  // Hanya berkas yang memang dipublikasikan sebagai DocumentReference (lampiran pasien/kunjungan atau berkas TTE).
  const row = id
    ? await queryOne(
        `SELECT l.id, l.path, l.mime, l.ukuran, l.nama_asli, p.id AS pasien_id, p.is_rahasia
           FROM lampiran l
           LEFT JOIN tte_dokumen t ON t.id = (SELECT MIN(x.id) FROM tte_dokumen x WHERE (x.lampiran_ttd_id = l.id OR x.lampiran_asli_id = l.id) AND x.status <> 'DIBATALKAN')
           LEFT JOIN kunjungan k ON l.entitas = 'kunjungan' AND k.id = l.entitas_id
           JOIN pasien p ON p.id = COALESCE(t.pasien_id, IF(l.entitas = 'pasien', l.entitas_id, k.pasien_id))
          WHERE l.id = ? AND l.deleted_at IS NULL AND p.deleted_at IS NULL AND (t.id IS NOT NULL OR l.entitas IN ('pasien', 'kunjungan'))`,
        [id],
      )
    : null;
  if (!row || (row.is_rahasia && !bolehRahasia(req))) throw tidakAda('Binary');
  await logAkses(req, { aksi: 'BINARY', resource: 'Binary', resourceId: req.params.id, pasienIds: [row.pasien_id], jumlah: 1 });
  return streamFile(res, row, { download: true });
});

r4.use((req, res) => kirimFhir(res, 404, operationOutcome('not-supported', `Resource/operasi ${req.method} ${req.path} tidak didukung (baca-saja)`)));

// Galat di bawah /r4 → OperationOutcome (bukan format JSON aplikasi).
// eslint-disable-next-line no-unused-vars
r4.use((err, req, res, _next) => {
  if (err instanceof FhirError) return kirimFhir(res, err.status, operationOutcome(err.issueCode, err.message), err.headers);
  if (err instanceof AppError) return kirimFhir(res, err.status, operationOutcome(err.status === 404 ? 'not-found' : 'processing', err.message));
  console.error('[fhir r4]', err);
  return kirimFhir(res, 500, operationOutcome('exception', 'Kesalahan server'));
});

// =============================================================================
// ADMIN KLIEN (sesi pengguna)
// =============================================================================
const admin = Router();
admin.use(requireAuth);
const lihat = requirePermission('fhir_api.lihat', 'fhir_api.kelola');
const kelola = requirePermission('fhir_api.kelola');

const scopesSchema = z
  .array(z.string().trim())
  .min(1, 'Pilih minimal satu scope')
  .max(10)
  .transform((a, ctx) => {
    const out = [];
    for (const s of a) {
      const n = normalScope(s);
      if (!n) ctx.addIssue({ code: 'custom', message: `Scope tidak dikenal: ${s}` });
      else if (!out.includes(n)) out.push(n);
    }
    if (!out.some((s) => s.startsWith('system/'))) ctx.addIssue({ code: 'custom', message: 'Minimal satu scope resource (system/…)' });
    return out;
  });
const ipSchema = z
  .array(z.string().trim())
  .max(20, 'Maksimal 20 alamat')
  .refine((a) => a.every(ipValid), 'Alamat IP/CIDR tidak valid (contoh 10.10.1.5 atau 10.10.0.0/16)')
  .default([]);
const klienSchema = z.object({
  nama: zx.str(120, 'Nama klien wajib diisi'),
  deskripsi: zx.optStr(500),
  scopes: scopesSchema,
  ip_izin: ipSchema,
  kedaluwarsa_at: z.preprocess((v) => (v === '' ? null : v), zx.datetime().nullable().optional()),
  aktif: zx.bool().default(true),
});

const KLIEN_COLS = `k.id, k.client_id, k.secret_akhir, k.nama, k.deskripsi, k.scopes, k.ip_izin, k.aktif, k.kedaluwarsa_at, k.token_berlaku_sejak,
  k.terakhir_dipakai_at, k.dicabut_at, k.alasan_cabut, k.created_at, k.updated_at, u.nama AS dibuat_oleh`;
const klienById = (id) => queryOne(`SELECT ${KLIEN_COLS} FROM fhir_api_klien k LEFT JOIN pengguna u ON u.id = k.created_by WHERE k.id = ?`, [id]);

admin.get('/scope', lihat, (_req, res) => ok(res, SCOPE_KATALOG));

admin.get('/', lihat, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'k.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (paging.search) {
    where.push('(k.nama LIKE ? OR k.client_id LIKE ?)');
    params.push(`%${paging.search}%`, `%${paging.search}%`);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`SELECT ${KLIEN_COLS} FROM fhir_api_klien k LEFT JOIN pengguna u ON u.id = k.created_by ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM fhir_api_klien k ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

admin.post('/', kelola, validate({ body: klienSchema }), async (req, res) => {
  const b = req.body;
  const secret = buatSecret();
  const clientId = buatClientId();
  const r = await query(
    `INSERT INTO fhir_api_klien (client_id, secret_hash, secret_akhir, nama, deskripsi, scopes, ip_izin, aktif, kedaluwarsa_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [clientId, hashSecret(secret), secret.slice(-4), b.nama, b.deskripsi ?? null, JSON.stringify(b.scopes), b.ip_izin.length ? JSON.stringify(b.ip_izin) : null,
      b.aktif ? 1 : 0, b.kedaluwarsa_at ?? null, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'fhir_api_klien', entitasId: r.insertId, data: { client_id: clientId, nama: b.nama, scopes: b.scopes, ip_izin: b.ip_izin, kedaluwarsa_at: b.kedaluwarsa_at ?? null } });
  // Secret hanya dikirim SEKALI di respons ini.
  return created(res, { ...(await klienById(r.insertId)), client_secret: secret });
});

admin.patch('/:id', kelola, validate({ body: partialUpdate(klienSchema) }), async (req, res) => {
  const id = paramId(req);
  const cur = await klienById(id);
  if (!cur) throw NotFound('Klien API');
  if (cur.dicabut_at) throw Conflict('Klien sudah dicabut dan tidak bisa diubah. Buat klien baru.');
  const b = req.body;
  const ubah = {
    nama: b.nama,
    deskripsi: b.deskripsi === undefined ? undefined : (b.deskripsi ?? null),
    scopes: b.scopes === undefined ? undefined : JSON.stringify(b.scopes),
    ip_izin: b.ip_izin === undefined ? undefined : b.ip_izin.length ? JSON.stringify(b.ip_izin) : null,
    kedaluwarsa_at: b.kedaluwarsa_at === undefined ? undefined : (b.kedaluwarsa_at ?? null),
    aktif: b.aktif === undefined ? undefined : b.aktif ? 1 : 0,
  };
  const cols = Object.keys(ubah).filter((k) => ubah[k] !== undefined);
  if (cols.length) {
    await query(`UPDATE fhir_api_klien SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => ubah[c]), id]);
    lupakanKlien(cur.client_id);
    await audit(req, { aksi: 'UPDATE', entitas: 'fhir_api_klien', entitasId: id, data: b });
  }
  return ok(res, await klienById(id));
});

admin.post('/:id/rotasi', kelola, async (req, res) => {
  const id = paramId(req);
  const cur = await klienById(id);
  if (!cur) throw NotFound('Klien API');
  if (cur.dicabut_at) throw Conflict('Klien sudah dicabut');
  const secret = buatSecret();
  // Token lama ikut gugur (token_berlaku_sejak = sekarang).
  await query('UPDATE fhir_api_klien SET secret_hash = ?, secret_akhir = ?, token_berlaku_sejak = NOW() WHERE id = ?', [hashSecret(secret), secret.slice(-4), id]);
  lupakanKlien(cur.client_id);
  await audit(req, { aksi: 'UPDATE', entitas: 'fhir_api_klien', entitasId: id, data: { rotasi_secret: true, client_id: cur.client_id } });
  return ok(res, { ...(await klienById(id)), client_secret: secret });
});

admin.post('/:id/cabut', kelola, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  const cur = await klienById(id);
  if (!cur) throw NotFound('Klien API');
  if (cur.dicabut_at) throw Conflict('Klien sudah dicabut');
  await query('UPDATE fhir_api_klien SET aktif = 0, dicabut_at = NOW(), alasan_cabut = ?, token_berlaku_sejak = NOW() WHERE id = ?', [req.body.alasan, id]);
  lupakanKlien(cur.client_id);
  await audit(req, { aksi: 'DELETE', entitas: 'fhir_api_klien', entitasId: id, data: { client_id: cur.client_id, alasan: req.body.alasan } });
  return ok(res, await klienById(id));
});

router.use('/klien', admin);

const AKSI_LOG = ['TOKEN', 'READ', 'SEARCH', 'BINARY', 'OPERASI', 'DITOLAK'];
router.get('/akses-log', requireAuth, lihat, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'l.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.klien_id) {
    where.push('l.klien_id = ?');
    params.push(Number(req.query.klien_id) || 0);
  }
  const aksi = String(req.query.aksi ?? '').toUpperCase();
  if (AKSI_LOG.includes(aksi)) {
    where.push('l.aksi = ?');
    params.push(aksi);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(
      `SELECT l.id, l.klien_id, l.client_id, k.nama AS klien_nama, l.aksi, l.resource, l.resource_id, l.parameter, l.pasien_ids, l.jumlah, l.status_http, l.ip, l.created_at
         FROM fhir_akses_log l LEFT JOIN fhir_api_klien k ON k.id = l.klien_id ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM fhir_akses_log l ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

export default { prefix: '/fhir', router };
