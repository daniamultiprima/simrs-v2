/**
 * MASTER ICD-10 & ICD-9-CM — daftar, ubah, impor berkas resmi, sinkron BPJS.
 * Dipasang di /api/v1/master/icd (lihat master.routes.js).
 *
 *   GET   /status                      jumlah kode, flag, sumber, 10 impor terakhir, data bawaan, status VClaim
 *   GET   /:jenis?q&page&limit&aktif&sumber&flag   daftar (jenis = icd10 | icd9cm)
 *   POST  /:jenis                      tambah kode manual
 *   PATCH /:jenis/:kode                ubah nama (→ nama_manual=1, tidak ditimpa impor), aktif, flag
 *   POST  /import                      impor: multipart (field "file") ATAU JSON { teks | rows }
 *                                      + jenis, format (auto|csv|eklaim|cms|bawaan|rows), mode (preview|commit),
 *                                        kolom (pemetaan, JSON), sistem, bahasa (id|en), timpa_nama, sumber, versi
 *   POST  /sync-bpjs                   { kata_kunci: string[] (1–30), mode, timpa_nama? } → VClaim referensi diagnosa
 *
 * Pola preview → commit: kirim payload yang SAMA dua kali, hanya `mode` yang berbeda.
 * Izin: baca = master.lihat/master.kelola, tulis = master.kelola. Semua commit dicatat di audit log.
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { vclaim, seg } from '../bpjs/bpjs.client.js';
import { normalisasiKode, hitungFlagIcd10, prefiksKodeIcd } from './icd.rules.js';
import { imporIcd, ambilDiagnosaBpjs, hasilParseBpjs, statusIcd } from './icd.import.js';

export const icdRouter = Router();
icdRouter.use(requireAuth);

const LIHAT = requirePermission('master.lihat', 'master.kelola');
const KELOLA = requirePermission('master.kelola');
export const MAKS_FILE_MB = 15;

const unggah = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAKS_FILE_MB * 1024 * 1024, files: 1, fields: 20 },
  fileFilter: (_req, file, cb) =>
    /\.(txt|csv|tsv|tab|gz|dat)$/i.test(file.originalname) ? cb(null, true) : cb(BadRequest('Format berkas harus .txt, .csv, .tsv, atau .gz (Excel: simpan sebagai CSV)')),
}).single('file');
/** Jalankan multer hanya untuk multipart; JSON tetap lewat express.json. */
const mungkinUnggah = (req, res, next) => (req.is('multipart/form-data') ? unggah(req, res, (e) => next(e?.code === 'LIMIT_FILE_SIZE' ? BadRequest(`Ukuran berkas maksimal ${MAKS_FILE_MB} MB`) : e)) : next());

const boolish = z.preprocess((v) => v === true || v === 'true' || v === '1' || v === 1, z.boolean()).optional();
const imporSchema = z.object({
  jenis: z.enum(['icd10', 'icd9cm'], { error: 'jenis harus icd10 atau icd9cm' }),
  mode: z.enum(['preview', 'commit']).default('preview'),
  format: z.enum(['auto', 'csv', 'eklaim', 'cms', 'bawaan', 'rows']).default('auto'),
  teks: z.string().max(12 * 1024 * 1024).optional(),
  rows: z.array(z.record(z.string(), z.any())).max(20_000, 'Maksimal 20.000 baris per permintaan JSON — gunakan unggah berkas').optional(),
  kolom: z.preprocess((v) => (typeof v === 'string' && v.trim() ? JSON.parse(v) : v || {}), z.record(z.string(), z.union([z.string(), z.number()]))).optional(),
  sistem: z.string().trim().max(40).optional().nullable(),
  bahasa: z.enum(['id', 'en']).optional(),
  timpa_nama: boolish,
  sumber: z.string().trim().max(20).optional(),
  versi: z.string().trim().max(40).optional(),
  nama_file: z.string().trim().max(200).optional(),
});

function parseBody(schema, body) {
  let r;
  try {
    r = schema.safeParse(body ?? {});
  } catch {
    throw BadRequest('Pemetaan kolom (kolom) harus JSON yang valid');
  }
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
}

const ringkasAudit = (h) => ({ jenis: h.jenis, format: h.format, sumber: h.sumber, versi: h.versi, baru: h.baru, diperbarui: h.diperbarui, galat: h.galat, dilewati: h.dilewati, timpa_nama: h.timpa_nama });

// ---- Status --------------------------------------------------------------------
icdRouter.get('/status', LIHAT, async (_req, res) => ok(res, await statusIcd()));

// ---- Impor ---------------------------------------------------------------------
icdRouter.post('/import', KELOLA, mungkinUnggah, async (req, res) => {
  const b = parseBody(imporSchema, req.body);
  if (b.format !== 'bawaan' && !req.file && !b.teks && !b.rows) throw BadRequest('Unggah berkas (field "file") atau kirim `teks` / `rows`');
  const hasil = await imporIcd({ ...b, buffer: req.file?.buffer, nama_file: b.nama_file ?? req.file?.originalname }, { penggunaId: req.user.id });
  if (hasil.mode === 'commit') await audit(req, { aksi: 'IMPORT', entitas: b.jenis, entitasId: hasil.impor_id, data: ringkasAudit(hasil) });
  return ok(res, hasil);
});

// ---- Sinkron BPJS VClaim -------------------------------------------------------
const syncSchema = z.object({
  kata_kunci: z.array(z.string().trim().min(3, 'Kata kunci minimal 3 karakter').max(40)).min(1, 'Isi minimal satu kata kunci').max(30, 'Maksimal 30 kata kunci per sinkron'),
  mode: z.enum(['preview', 'commit']).default('preview'),
  timpa_nama: boolish,
});
icdRouter.post('/sync-bpjs', KELOLA, async (req, res) => {
  const b = parseBody(syncSchema, req.body);
  const kata = [...new Set(b.kata_kunci)];
  // INTEGRASI_NONAKTIF (503) diteruskan apa adanya → UI menampilkan "Bridging belum aktif".
  const { baris, perKata } = await ambilDiagnosaBpjs(kata, {
    panggil: async (k) => (await vclaim('GET', `/referensi/diagnosa/${seg(k)}`, undefined, req.user.id)).response,
  });
  const hasil = await imporIcd(
    { jenis: 'icd10', mode: baris.length ? b.mode : 'preview', format: 'bpjs', parsed: hasilParseBpjs(baris), timpa_nama: b.timpa_nama, sumber: 'BPJS', versi: 'VClaim', nama_file: `VClaim: ${kata.join(', ')}`.slice(0, 200) },
    { penggunaId: req.user.id },
  );
  if (hasil.mode === 'commit') await audit(req, { aksi: 'IMPORT', entitas: 'icd10', entitasId: hasil.impor_id, data: { ...ringkasAudit(hasil), kata_kunci: kata } });
  return ok(res, { ...hasil, per_kata_kunci: perKata });
});

// ---- Daftar / tambah / ubah -----------------------------------------------------
const TABEL = { icd10: 'icd10', icd9cm: 'icd9cm' };
function tabelDari(req) {
  const t = TABEL[req.params.jenis];
  if (!t) throw NotFound('Jenis ICD');
  return t;
}

icdRouter.get('/:jenis', LIHAT, async (req, res) => {
  const t = tabelDari(req);
  const paging = parsePaging(req.query, { sortable: { kode: 't.kode', nama: 't.nama' }, defaultSort: 't.kode', defaultDir: 'ASC' });
  const where = ['1=1'];
  const params = [];
  if (paging.search) {
    // Kode boleh diketik tanpa titik / huruf kecil ("o342" → O34.2, "8952" → 89.52).
    const kode = prefiksKodeIcd(t, paging.search) ?? paging.search;
    where.push('(t.kode LIKE ? OR t.nama LIKE ? OR t.nama_en LIKE ?)');
    params.push(`${kode.replace(/[\\%_]/g, '\\$&')}%`, likeParam(paging.search), likeParam(paging.search));
  }
  if (req.query.aktif === 'true' || req.query.aktif === 'false') where.push(`t.aktif = ${req.query.aktif === 'true' ? 1 : 0}`);
  if (req.query.sumber) {
    where.push("COALESCE(t.sumber, 'SEED') = ?");
    params.push(String(req.query.sumber).slice(0, 20));
  }
  const FLAG_SQL = { asterisk: 't.asterisk = 1', bukan_utama: "t.accpdx = 'N'", tidak_valid: 't.validcode = 0', nama_manual: 't.nama_manual = 1', im: 't.im = 1', jk: 't.jenis_kelamin IS NOT NULL' };
  if (req.query.flag && FLAG_SQL[req.query.flag] && (t === 'icd10' || ['tidak_valid', 'nama_manual', 'im'].includes(req.query.flag))) where.push(FLAG_SQL[req.query.flag]);
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`SELECT t.* FROM ${t} t ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM ${t} t ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, Number(c.total)));
});

const nullableBit = z.preprocess((v) => (v === '' || v === undefined ? undefined : v === null ? null : v === true || v === 1 || v === '1' ? 1 : 0), z.union([z.literal(0), z.literal(1), z.null()]).optional());
const ubahSchema = z.object({
  nama: z.string().trim().min(1, 'Nama wajib diisi').max(255).optional(),
  nama_en: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(255).nullable().optional()),
  aktif: z.preprocess((v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : v === undefined ? undefined : 0), z.union([z.literal(0), z.literal(1)]).optional()),
  validcode: nullableBit,
  im: nullableBit,
  accpdx: z.preprocess((v) => (v === '' ? null : v), z.enum(['Y', 'N']).nullable().optional()),
  asterisk: nullableBit,
  dagger: nullableBit,
  jenis_kelamin: z.preprocess((v) => (v === '' ? null : v), z.enum(['L', 'P']).nullable().optional()),
  umur_min_tahun: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(0).max(130).nullable().optional()),
  umur_maks_tahun: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(0).max(130).nullable().optional()),
});
const KOLOM_ICD9 = ['nama', 'nama_en', 'aktif', 'validcode', 'im'];

/** Batas umur min ≤ maks (nilai lama dipakai bila hanya salah satu yang dikirim). */
function cekUmur(data, lama = {}) {
  const min = data.umur_min_tahun !== undefined ? data.umur_min_tahun : lama.umur_min_tahun;
  const maks = data.umur_maks_tahun !== undefined ? data.umur_maks_tahun : lama.umur_maks_tahun;
  if (min != null && maks != null && Number(min) > Number(maks)) throw ValidationError({ umur_maks_tahun: 'Umur maks harus ≥ umur min' });
}

icdRouter.post('/:jenis', KELOLA, async (req, res) => {
  const t = tabelDari(req);
  const kode = normalisasiKode(t, req.body?.kode);
  if (!kode) throw ValidationError({ kode: `Format kode ${t === 'icd9cm' ? 'ICD-9-CM (mis. 89.52)' : 'ICD-10 (mis. A09 / J18.9)'} tidak valid` });
  const b = parseBody(ubahSchema.extend({ nama: z.string().trim().min(1, 'Nama wajib diisi').max(255) }), req.body);
  cekUmur(b);
  if (await queryOne(`SELECT kode FROM ${t} WHERE kode = ?`, [kode])) throw Conflict(`Kode ${kode} sudah ada`);
  const data = { kode, ...Object.fromEntries(Object.entries(b).filter(([k, v]) => v !== undefined && (t === 'icd10' || KOLOM_ICD9.includes(k)))), nama_manual: 1, sumber: 'MANUAL' };
  if (t === 'icd10') {
    const f = hitungFlagIcd10(kode);
    for (const k of ['bab', 'asterisk', 'accpdx', 'jenis_kelamin', 'penyebab_luar', 'umur_min_tahun', 'umur_maks_tahun']) if (data[k] === undefined) data[k] = f[k];
  }
  const cols = Object.keys(data);
  await query(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(data));
  await audit(req, { aksi: 'CREATE', entitas: t, entitasId: kode, data });
  return created(res, await queryOne(`SELECT * FROM ${t} WHERE kode = ?`, [kode]));
});

icdRouter.patch('/:jenis/:kode', KELOLA, async (req, res) => {
  const t = tabelDari(req);
  const kode = String(req.params.kode).slice(0, 10);
  const lama = await queryOne(`SELECT * FROM ${t} WHERE kode = ?`, [kode]);
  if (!lama) throw NotFound(`Kode ${kode}`);
  const b = parseBody(ubahSchema, req.body);
  const data = Object.fromEntries(Object.entries(b).filter(([k, v]) => v !== undefined && (t === 'icd10' || KOLOM_ICD9.includes(k))));
  cekUmur(data, lama);
  // Nama diubah RS → dikunci dari penimpaan impor berikutnya.
  if (data.nama !== undefined && data.nama !== lama.nama) data.nama_manual = 1;
  if (Object.keys(data).length) {
    await query(`UPDATE ${t} SET ${Object.keys(data).map((k) => `${k} = ?`).join(', ')} WHERE kode = ?`, [...Object.values(data), kode]);
    await audit(req, { aksi: 'UPDATE', entitas: t, entitasId: kode, data });
  }
  return ok(res, await queryOne(`SELECT * FROM ${t} WHERE kode = ?`, [kode]));
});
