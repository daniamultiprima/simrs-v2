/**
 * PABRIK CRUD GENERIK untuk master data.
 *
 * Di v1 setiap master (agama, poliklinik, kamar, ...) punya 4–5 endpoint yang
 * isinya hampir sama persis (±1.000 endpoint copy-paste). Di v2 cukup
 * mendefinisikan KONFIGURASI satu kali, router dibuat otomatis:
 *
 *   GET    /            daftar (paginasi + cari + filter + urut)
 *   GET    /options     daftar ringkas untuk dropdown/combobox (maks 50)
 *   GET    /:id         detail
 *   POST   /            tambah
 *   PATCH  /:id         ubah sebagian
 *   DELETE /:id         hapus (soft delete jika tabel punya deleted_at)
 *
 * Catatan keamanan: nama tabel & kolom berasal dari konfigurasi developer
 * (bukan input pengguna), sedangkan semua NILAI memakai placeholder `?`.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam, paramId } from './http.js';
import { NotFound, ValidationError } from './errors.js';
import { audit } from './audit.js';
import { formatIssues } from '../middlewares/validate.js';
import { requireAuth, requirePermission } from '../middlewares/auth.js';
import { parseRupiah, bulatRupiah, validTanggal, cekNik, hanyaDigit } from './standar/index.js';
import { zs } from './standar/skema.js';
import { formatDate } from '../utils/date.js';

/**
 * @typedef {Object} CrudConfig
 * @property {string} table              Nama tabel
 * @property {string} label              Nama tampilan (untuk pesan error)
 * @property {import('zod').ZodObject} schema  Skema field yang boleh diisi
 * @property {string[]} searchable       Kolom untuk pencarian teks
 * @property {Record<string,string>} [sortable]  Peta sort → kolom
 * @property {string} [defaultSort]      mis. 'nama ASC'
 * @property {Record<string,string>} [filters]   Peta query param → kolom (filter sama-dengan)
 * @property {string} [columns]          Kolom SELECT (default 't.*'). Alias tabel utama selalu `t`.
 * @property {string} [from]             Klausa FROM + JOIN (default '<table> t'). Dipakai juga untuk COUNT & options
 *                                        sehingga kolom hasil JOIN bisa dicari/difilter.
 * @property {string} [optionLabel]      Ekspresi SQL untuk label dropdown
 * @property {boolean} [softDelete]      Default true jika tabel punya deleted_at
 * @property {string} [idColumn]         Default 'id'
 * @property {string} [permission]       Izin untuk ubah data (default 'master.kelola')
 * @property {string[]} [lihat]          KEAMANAN: izin (salah satu) untuk MEMBACA daftar/opsi/detail. Kosong = cukup login
 *                                        (hanya untuk master referensi umum yang dipakai lintas modul).
 * @property {(data:any, ctx:{req:any,id?:any}) => Promise<any>|any} [beforeSave] Hook transformasi
 * @property {(id:any, ctx:{req:any}) => Promise<void>|void} [beforeDelete] Hook sebelum hapus (lempar galat untuk menolak,
 *                                        mis. bed yang masih ditempati pasien)
 * @property {(ctx:{aksi:'CREATE'|'UPDATE'|'DELETE', id:any}) => void} [afterSave] Dipanggil setelah data tersimpan
 *                                        (mis. kirim event internal / segarkan layar TV). Galat diabaikan.
 * @property {(row:any, req:any) => any} [redact] KEAMANAN: samarkan kolom sensitif per baris sesuai izin
 *                                        pembaca (diterapkan pada daftar, opsi dropdown, & detail).
 */

/** @param {CrudConfig} cfg */
export function createCrudRouter(cfg) {
  const {
    table,
    label,
    schema,
    searchable = [],
    sortable = {},
    defaultSort = 't.id DESC',
    filters = {},
    softDelete = true,
    idColumn = 'id',
    permission = 'master.kelola',
    optionLabel = 't.nama',
    beforeSave,
    beforeDelete,
    afterSave,
    redact,
    lihat = [],
  } = cfg;
  // Penjaga baca: izin baca ATAU izin ubah (pengelola tentu boleh membaca datanya).
  const bolehBaca = lihat.length ? requirePermission(...lihat, permission) : (_req, _res, next) => next();
  const samarkan = (rows, req) => (redact ? rows.map((r) => redact(r, req)) : rows);
  const notifySaved = (aksi, id) => {
    try {
      afterSave?.({ aksi, id });
    } catch (err) {
      console.error(`[crud ${table}] afterSave gagal:`, err.message);
    }
  };

  const columns = cfg.columns ?? 't.*';
  const from = cfg.from ?? `${table} t`;
  const select = `SELECT ${columns} FROM ${from}`;
  const notDeleted = softDelete ? 't.deleted_at IS NULL' : '1=1';
  const updateSchema = partialUpdate(schema);
  const router = Router();

  router.use(requireAuth);

  /** Bangun klausa WHERE dari pencarian & filter. */
  function buildWhere(q, search) {
    const where = [notDeleted];
    const params = [];
    if (search && searchable.length) {
      // Per kata (maks. 5): setiap kata harus cocok di salah satu kolom — "paracetamol 500" menemukan
      // "Paracetamol" berkekuatan "500 mg" (dulu frasa utuh harus muncul berurutan di satu kolom).
      const kata = search.split(/\s+/).filter(Boolean).slice(0, 5);
      for (const k of kata.length ? kata : [search]) {
        where.push(`(${searchable.map((c) => `${c} LIKE ?`).join(' OR ')})`);
        searchable.forEach(() => params.push(likeParam(k)));
      }
    }
    for (const [param, column] of Object.entries(filters)) {
      const v = q[param];
      if (v === undefined || v === '') continue;
      if (Array.isArray(v)) {
        // ?jenis=POLI&jenis=IGD → jenis IN ('POLI','IGD')
        where.push(`${column} IN (?)`);
        params.push(v.map(String));
        continue;
      }
      where.push(`${column} = ?`);
      params.push(v === 'true' ? 1 : v === 'false' ? 0 : String(v));
    }
    return { whereSql: `WHERE ${where.join(' AND ')}`, params };
  }

  /**
   * Nilai kunci dari :id. Kunci bukan 'id' (mis. tanggal hari libur) divalidasi dengan skema kolomnya
   * bila ada — nilai tak sah = data tidak ada (404), bukan galat SQL 500.
   */
  function idDariParam(req) {
    if (idColumn === 'id') return paramId(req);
    const raw = String(req.params.id);
    const kolom = schema.shape?.[idColumn];
    if (kolom && !kolom.safeParse(raw).success) throw NotFound(label);
    return raw;
  }

  // ---- LIST -----------------------------------------------------------------
  router.get('/', bolehBaca, async (req, res) => {
    const paging = parsePaging(req.query, { sortable, defaultSort: defaultSort.split(' ')[0], defaultDir: defaultSort.split(' ')[1] ?? 'ASC' });
    const { whereSql, params } = buildWhere(req.query, paging.search);

    const [rows, countRow] = await Promise.all([
      query(`${select} ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
      queryOne(`SELECT COUNT(*) AS total FROM ${from} ${whereSql}`, params),
    ]);
    return ok(res, samarkan(rows, req), pageMeta(paging, countRow.total));
  });

  // ---- OPTIONS (dropdown) ---------------------------------------------------
  router.get('/options', bolehBaca, async (req, res) => {
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const { whereSql, params } = buildWhere(req.query, search);
    const hasAktif = 'aktif' in schema.shape;
    const aktifSql = hasAktif && req.query.all !== 'true' ? ' AND t.aktif = 1' : '';
    const rows = await query(
      `SELECT t.${idColumn} AS value, ${optionLabel} AS label, ${columns} FROM ${from} ${whereSql}${aktifSql} ORDER BY label ASC LIMIT 50`,
      params,
    );
    return ok(res, samarkan(rows, req));
  });

  // ---- DETAIL ---------------------------------------------------------------
  router.get('/:id', bolehBaca, async (req, res) => {
    const id = idDariParam(req);
    const row = await queryOne(`${select} WHERE t.${idColumn} = ? AND ${notDeleted}`, [id]);
    if (!row) throw NotFound(label);
    return ok(res, redact ? redact(row, req) : row);
  });

  /** Validasi + ubah objek JS (JSON → string) menjadi kolom SQL. */
  async function prepare(body, zodSchema, ctx) {
    const result = zodSchema.safeParse(body);
    if (!result.success) throw ValidationError(formatIssues(result.error.issues));
    let data = result.data;
    if (beforeSave) data = await beforeSave(data, ctx);
    const entries = Object.entries(data).filter(([, v]) => v !== undefined);
    return entries.map(([k, v]) => [k, v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v]);
  }

  // ---- CREATE ---------------------------------------------------------------
  router.post('/', requirePermission(permission), async (req, res) => {
    const entries = await prepare(req.body, schema, { req });
    const cols = entries.map(([k]) => `\`${k}\``).join(', ');
    const marks = entries.map(() => '?').join(', ');
    const result = await query(`INSERT INTO ${table} (${cols}) VALUES (${marks})`, entries.map(([, v]) => v));
    const id = idColumn === 'id' ? result.insertId : Object.fromEntries(entries)[idColumn];
    await audit(req, { aksi: 'CREATE', entitas: table, entitasId: id, data: Object.fromEntries(entries) });
    notifySaved('CREATE', id);
    const row = await queryOne(`${select} WHERE t.${idColumn} = ?`, [id]);
    return created(res, row);
  });

  // ---- UPDATE ---------------------------------------------------------------
  router.patch('/:id', requirePermission(permission), async (req, res) => {
    const id = idDariParam(req);
    const existing = await queryOne(`SELECT ${idColumn} FROM ${table} t WHERE t.${idColumn} = ? AND ${notDeleted}`, [id]);
    if (!existing) throw NotFound(label);

    const entries = await prepare(req.body, updateSchema, { req, id });
    if (entries.length) {
      const sets = entries.map(([k]) => `\`${k}\` = ?`).join(', ');
      await query(`UPDATE ${table} SET ${sets} WHERE ${idColumn} = ?`, [...entries.map(([, v]) => v), id]);
      await audit(req, { aksi: 'UPDATE', entitas: table, entitasId: id, data: Object.fromEntries(entries) });
      notifySaved('UPDATE', id);
    }
    const row = await queryOne(`${select} WHERE t.${idColumn} = ?`, [id]);
    return ok(res, row);
  });

  // ---- DELETE ---------------------------------------------------------------
  router.delete('/:id', requirePermission(permission), async (req, res) => {
    const id = idDariParam(req);
    if (beforeDelete) await beforeDelete(id, { req });
    const sql = softDelete
      ? `UPDATE ${table} SET deleted_at = NOW() WHERE ${idColumn} = ? AND deleted_at IS NULL`
      : `DELETE FROM ${table} WHERE ${idColumn} = ?`;
    const result = await query(sql, [id]);
    if (result.affectedRows === 0) throw NotFound(label);
    await audit(req, { aksi: 'DELETE', entitas: table, entitasId: id });
    notifySaved('DELETE', id);
    return ok(res, { id });
  });

  return router;
}

/**
 * Buat skema UPDATE (PATCH) dari skema CREATE.
 *
 * PENTING: di Zod 4, `.partial()` tetap menerapkan `.default()`. Artinya PATCH
 * { nama: 'X' } akan ikut mengirim aktif=true, golongan_darah='-', dst →
 * data yang tidak diubah pengguna ikut ter-reset. Fungsi ini membuang default
 * sehingga field yang tidak dikirim benar-benar tidak disentuh.
 *
 * @param {import('zod').ZodObject} schema
 */
export function partialUpdate(schema) {
  const shape = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const inner = field?.def?.type === 'default' ? field.removeDefault() : field;
    shape[key] = inner.optional();
  }
  return z.object(shape);
}

// -----------------------------------------------------------------------------
// Angka dari form/query/impor
// -----------------------------------------------------------------------------
/** null / undefined / "" / spasi = tidak ada nilai. */
const angkaKosong = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/**
 * Baca input angka → number, atau undefined bila bukan angka.
 *  - number apa adanya (NaN/Infinity → undefined); boolean → 1/0 (perilaku lama coerce)
 *  - teks angka biasa "12", "-3", "12.5", "1e3" → Number (sama dengan z.coerce.number)
 *  - format Indonesia yang TIDAK ambigu: memakai koma ("12,5" → 12.5, "1.250,5" → 1250.5) atau
 *    ≥ 2 titik ribuan ("1.250.000" → 1250000) → parseRupiah.
 * Teks SATU titik ("1.500", "0.125") tetap dibaca desimal (1.5, 0.125) seperti JSON/JS — membacanya
 * sebagai ribuan berbahaya untuk dosis/nilai klinis. Untuk nominal uang pakai zx.money()/zx.rupiah()
 * yang memang membaca "1.500" sebagai Rp 1.500.
 * @returns {number|undefined}
 */
export function bacaAngka(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s) return undefined;
  if (s.includes(',') || /^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) return parseRupiah(s) ?? undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

const WAJIB = Symbol('wajib');
/**
 * Preprocess angka: kosong → `kosong` (atau galat `pesan` bila wajib); bukan angka → galat
 * `pesanFormat`; selain itu → number. Skema tujuan (z.number()...) tidak pernah menerima null/""
 * sehingga tidak ada lagi null → 0 diam-diam.
 */
function praAngka({ kosong = WAJIB, pesan = 'Wajib diisi', pesanFormat = 'Harus angka', baca = bacaAngka, tolakUndefined = false } = {}) {
  return (v, ctx) => {
    if (angkaKosong(v)) {
      // Tidak dikirim: .optional()/.default() di LUAR sudah menangkapnya sebelum sampai sini.
      if (v === undefined && !tolakUndefined) return undefined;
      if (kosong === WAJIB) {
        ctx.addIssue({ code: 'custom', message: pesan });
        return v;
      }
      return kosong;
    }
    const n = baca(v);
    if (n === undefined) {
      ctx.addIssue({ code: 'custom', message: pesanFormat });
      return v;
    }
    return n;
  };
}

// -----------------------------------------------------------------------------
// Potongan skema Zod yang sering dipakai (agar konsisten di semua modul)
// -----------------------------------------------------------------------------
export const zx = {
  /** Teks wajib, otomatis di-trim. */
  str: (max = 255, msg = 'Wajib diisi') => z.string({ error: msg }).trim().min(1, msg).max(max, `Maksimal ${max} karakter`),
  /** Teks opsional; string kosong dianggap null. */
  optStr: (max = 255) =>
    z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(max, `Maksimal ${max} karakter`).nullable().optional()),
  /** Boolean yang menerima true/false/1/0/"true". */
  bool: () => z.preprocess((v) => (v === 'true' || v === 1 || v === '1' ? true : v === 'false' || v === 0 || v === '0' ? false : v), z.boolean()),
  /** ID (bigint) wajib. */
  id: (msg = 'Wajib dipilih') => z.coerce.number({ error: msg }).int().positive(msg),
  /** ID opsional. */
  optId: () => z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().positive().nullable().optional()),
  /**
   * ANGKA WAJIB. Pengganti `z.coerce.number()` untuk isian body: coerce mengubah null/"" menjadi 0,
   * sehingga isian tidak valid di form (mis. "12,5" di input type=number → NaN → JSON null) diam-diam
   * tersimpan 0 (stok ter-nol-kan, tarif Rp 0). Di sini null/""/spasi → "Wajib diisi", teks bukan
   * angka → "Harus angka". Batasan ditulis pada `skema` seperti biasa:
   *   qty: zx.num(z.number().positive('Jumlah harus > 0').max(10_000))
   *   urutan: zx.num(z.number().int()).default(0)   // tidak dikirim → 0; dikirim kosong → ditolak
   * Teks angka diterima (lihat bacaAngka: "12", "12.5", "12,5", "1.250,5", "1.250.000").
   * @param {import('zod').ZodType} [skema] skema angka tujuan (default z.number())
   * @param {string} [pesan] pesan bila kosong
   */
  num: (skema = z.number(), pesan = 'Wajib diisi') =>
    z.preprocess(praAngka({ pesan, tolakUndefined: !skema.safeParse(undefined).success }), skema),
  /**
   * ANGKA OPSIONAL: null/""/spasi → null (BUKAN 0); tidak dikirim → tidak disentuh.
   * Hasil sudah `.nullable().optional()`; tambahkan `.default(null)` bila perlu.
   *   kalori: zx.optNum(z.number().int().min(0).max(10_000))
   * @param {import('zod').ZodType} [skema]
   */
  optNum: (skema = z.number()) => z.preprocess(praAngka({ kosong: null }), skema.nullable().optional()),
  /**
   * ANGKA DENGAN NILAI BAWAAN: tidak dikirim ATAU dikirim kosong (null/"") → `nilai`.
   * Hanya untuk field yang kosongnya memang berarti "pakai bawaan" (urutan, sisi debit/kredit
   * jurnal yang tidak diisi, diskon tidak ada) — JANGAN untuk stok/harga/nilai klinis
   * (pakai zx.num(...).default(x) agar kosong ditolak). Aman untuk partialUpdate (PATCH).
   * @param {number|null} nilai
   * @param {import('zod').ZodType} [skema]
   */
  numOr: (nilai, skema = z.number()) => z.preprocess(praAngka({ kosong: nilai }), nilai === null ? skema.nullable() : skema).default(nilai),
  /**
   * Angka uang ≥ 0 (IDR, ISO 4217). Menerima juga teks format Indonesia ("Rp 1.250.000,50", "1.500" → 1500);
   * dibulatkan ke 2 desimal (sesuai kolom DECIMAL(14,2)) agar bebas derau float.
   * null/"" DITOLAK ("Wajib diisi"), bukan 0. `.default(0)` tetap berlaku bila field tidak dikirim.
   * Untuk tarif/tagihan yang wajib rupiah BULAT pakai zx.rupiah().
   */
  money: () =>
    z
      .preprocess(
        praAngka({ baca: (v) => (typeof v === 'string' ? (parseRupiah(v) ?? undefined) : bacaAngka(v)), pesanFormat: 'Nominal tidak valid', tolakUndefined: true }),
        z.number({ error: 'Nominal tidak valid' }).min(0, 'Tidak boleh negatif').max(999_999_999_999),
      )
      .transform((n) => bulatRupiah(n, 2)),
  /** Tanggal YYYY-MM-DD (ISO 8601) yang benar-benar ada di kalender. */
  date: (msg = 'Format tanggal YYYY-MM-DD') => z.string({ error: msg }).regex(/^\d{4}-\d{2}-\d{2}$/, msg).refine(validTanggal, 'Tanggal tidak ada di kalender'),
  optDate: () =>
    z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD').refine(validTanggal, 'Tanggal tidak ada di kalender').nullable().optional()),
  /** Datetime "YYYY-MM-DD HH:mm[:ss]" atau ISO → dinormalisasi ke format MySQL. */
  datetime: (msg = 'Waktu wajib diisi') =>
    z
      .string({ error: msg })
      .refine((s) => !Number.isNaN(Date.parse(s.replace(' ', 'T'))), 'Format waktu tidak valid')
      .transform((s) => {
        const d = new Date(s.replace(' ', 'T'));
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
      }),
  /**
   * Datetime kejadian klinis yang SUDAH terjadi (TTV, triase, CPPT, pulang, dsb.).
   * Tidak boleh di masa depan — toleransi 10 menit untuk selisih jam perangkat.
   */
  datetimeLalu: (msg = 'Waktu wajib diisi') =>
    zx.datetime(msg).refine((s) => new Date(s.replace(' ', 'T')).getTime() <= Date.now() + 10 * 60_000, 'Waktu tidak boleh melebihi waktu sekarang'),
  /** Tanggal YYYY-MM-DD yang tidak boleh melebihi hari ini (mis. tanggal kejadian, tanggal lahir). */
  dateLalu: (msg = 'Format tanggal YYYY-MM-DD') =>
    zx.date(msg).refine((s) => s <= formatDate(), 'Tanggal tidak boleh melebihi hari ini'), // hari ini zona RS (bukan UTC)
  /**
   * NIK 16 digit + struktur Dukcapil (provinsi, tanggal lahir, nomor urut) — lihat core/standar.
   * Sama dengan zs.nik: pemisah spasi/titik/tanda hubung ("3201 0101 …", "3201-…") diterima lalu
   * DINORMALISASI ke 16 digit; huruf ditolak. WAJIB secara bawaan — pemanggil membungkus dengan
   * preprocess('' → null) + .nullable().optional() bila opsional.
   */
  nik: (msg = 'NIK wajib diisi') =>
    z
      .string({ error: msg })
      .trim()
      .superRefine((s, ctx) => {
        const pesan = /^[\d\s.-]+$/.test(s) ? cekNik(s) : 'NIK harus 16 digit angka';
        if (pesan) ctx.addIssue({ code: 'custom', message: pesan });
      })
      .transform(hanyaDigit),
  /**
   * No. rekening bank (opsional): pemisah spasi/titik/tanda hubung diterima lalu DISIMPAN digit saja
   * (siap untuk file transfer bank / payroll), panjang 5–20 digit. ''/null → null.
   */
  rekening: () =>
    z.preprocess(
      (v) => (v === null || (typeof v === 'string' && v.trim() === '') ? null : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v),
      z
        .string({ error: 'No. rekening hanya boleh angka' })
        .trim()
        .superRefine((s, ctx) => {
          if (!/^[\d\s.-]+$/.test(s)) ctx.addIssue({ code: 'custom', message: 'No. rekening hanya boleh angka (spasi/titik/tanda hubung diabaikan)' });
          else if (hanyaDigit(s).length < 5 || hanyaDigit(s).length > 20) ctx.addIssue({ code: 'custom', message: 'No. rekening harus 5–20 digit angka' });
        })
        .transform(hanyaDigit)
        .nullable()
        .optional(),
    ),
  // ---- Standar data (core/standar/skema.js) — opsional bawaan; { wajib: true } untuk wajib ----
  /** Telepon → E.164 "+6281234567890". */
  telepon: zs.telepon,
  email: zs.email,
  /** RT/RW → 3 digit. */
  rtRw: zs.rtRw,
  kodePos: zs.kodePos,
  npwp: zs.npwp,
  /** Rupiah bulat (tarif/tagihan). */
  rupiah: zs.rupiah,
};
