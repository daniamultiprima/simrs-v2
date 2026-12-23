/**
 * DATA PEGAWAI — /api/v1/sdm/pegawai
 *
 *   GET    /                 daftar (cari nama/NIP/NIK, filter unit/status/aktif)
 *   GET    /options          untuk dropdown
 *   GET    /:id              detail + riwayat + pendidikan + keluarga + kredensial ringkas
 *   POST   /                 tambah
 *   PATCH  /:id              ubah (perubahan unit/jabatan/grade/status otomatis tercatat di riwayat)
 *   POST   /:id/keluar       catat pegawai berhenti (nonaktif, tanggal & alasan)
 *   POST|DELETE /:id/pendidikan[/:rid], /:id/keluarga[/:rid], /:id/riwayat
 */
import { Router } from 'express';
import { z } from 'zod';
import { zs } from '../../core/standar/skema.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission, invalidateUserCache } from '../../middlewares/auth.js';
import { NAMA_PEGAWAI_SQL, getPegawai, ymd } from './common.js';
import { bolehLihatPiiPegawai, maskPegawai } from '../../core/mask.js';

/** KEAMANAN (UU 27/2022 PDP): NIK, HP, alamat, rekening, NPWP, BPJS pegawai utuh hanya bagi pengelola SDM. */
const PII_PENUH = ['sdm.kelola'];
const samarkanPegawai = (row, user) => (bolehLihatPiiPegawai(user, PII_PENUH) ? row : maskPegawai(row));

export const pegawaiRouter = Router();

const PTKP = ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3'];
const STATUS = ['TETAP', 'KONTRAK', 'MITRA', 'MAGANG', 'PARUH_WAKTU'];

export const pegawaiSchema = z.object({
  // NIP: nomor induk pegawai RS (bukan selalu NIP ASN 18 digit) — huruf/angka . / -
  nip: zx.str(30, 'NIP wajib diisi').transform((s) => s.toUpperCase()).pipe(z.string().regex(/^[A-Z0-9][A-Z0-9 ./-]{2,29}$/, 'NIP 3–30 karakter: huruf, angka, spasi, titik, garis miring, tanda hubung')),
  nik: z.preprocess((v) => (v === '' ? null : v), zx.nik().nullable().optional()),
  nama: zs.namaOrang({ wajib: true, maks: 150 }),
  gelar_depan: zx.optStr(30),
  gelar_belakang: zx.optStr(60),
  jenis_kelamin: z.enum(['L', 'P'], { error: 'Jenis kelamin wajib dipilih' }),
  tempat_lahir: zs.teks(80),
  tanggal_lahir: zs.tanggalLahir(),
  agama: zx.optStr(40),
  status_kawin: zx.optStr(40),
  ptkp: z.enum(PTKP).default('TK/0'),
  // Standar data: NPWP 16 digit (PMK 112/2022), HP E.164, email RFC 5322.
  npwp: zs.npwp(),
  no_hp: zs.telepon(),
  email: zs.email(),
  alamat: zs.teks(255),
  bank_nama: zx.optStr(60),
  bank_rekening: zx.rekening(), // disimpan digit saja, 5–20 digit
  bank_atas_nama: zx.optStr(150),
  no_bpjs_kes: zs.noBpjs(),
  // No. KPJ BPJS Ketenagakerjaan: panjang resmi tidak terdokumentasi di repo → longgar, digit saja 8–13.
  no_bpjs_tk: z.preprocess(
    (v) => (v === null || (typeof v === 'string' && v.trim() === '') ? null : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : v),
    z
      .string({ error: 'No. BPJS Ketenagakerjaan hanya boleh angka' })
      .trim()
      .refine((s) => /^[\d\s.-]+$/.test(s) && /^\d{8,13}$/.test(s.replace(/\D/g, '')), 'No. BPJS Ketenagakerjaan (KPJ) harus 8–13 digit angka')
      .transform((s) => s.replace(/\D/g, ''))
      .nullable()
      .optional(),
  ),
  ikut_bpjs_kes: zx.bool().default(true),
  ikut_bpjs_tk: zx.bool().default(true),
  ikut_jp: zx.bool().default(true),
  status_kepegawaian: z.enum(STATUS).default('KONTRAK'),
  tanggal_masuk: zx.date('Tanggal masuk wajib diisi'),
  unit_id: zx.optId(),
  jabatan_id: zx.optId(),
  grade_id: zx.optId(),
  atasan_pegawai_id: zx.optId(),
  nakes_id: zx.optId(),
  pengguna_id: zx.optId(),
  aktif: zx.bool().default(true),
});

const COLUMNS = Object.keys(pegawaiSchema.shape);
const bool01 = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);

const SELECT = `
  SELECT p.*, ${NAMA_PEGAWAI_SQL('p')} AS nama_lengkap, u.nama AS unit_nama, j.nama AS jabatan_nama, g.nama AS grade_nama,
         a.nama AS atasan_nama, n.nama AS nakes_nama, pg.username AS pengguna_username
    FROM sdm_pegawai p
    LEFT JOIN unit u ON u.id = p.unit_id
    LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id
    LEFT JOIN sdm_grade g ON g.id = p.grade_id
    LEFT JOIN sdm_pegawai a ON a.id = p.atasan_pegawai_id
    LEFT JOIN nakes n ON n.id = p.nakes_id
    LEFT JOIN pengguna pg ON pg.id = p.pengguna_id`;

pegawaiRouter.get('/', requirePermission('sdm.lihat', 'sdm.kelola', 'gaji.proses'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { nama: 'p.nama', nip: 'p.nip', masuk: 'p.tanggal_masuk' }, defaultSort: 'p.nama', defaultDir: 'ASC' });
  const where = ['p.deleted_at IS NULL'];
  const params = [];
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.nip LIKE ? OR p.nik = ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), paging.search);
  }
  for (const [q, col] of [['unit_id', 'p.unit_id'], ['status_kepegawaian', 'p.status_kepegawaian'], ['jabatan_id', 'p.jabatan_id']]) {
    if (req.query[q]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[q]));
    }
  }
  if (req.query.aktif !== 'semua') where.push(req.query.aktif === 'false' ? 'p.aktif = 0' : 'p.aktif = 1');
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM sdm_pegawai p ${w}`, params),
  ]);
  // Sembunyikan data sensitif (rekening, NIK) dari daftar — hanya di detail.
  return ok(res, rows.map(({ bank_rekening, ...r }) => samarkanPegawai({ ...r, bank_rekening: bank_rekening ? `••••${String(bank_rekening).slice(-4)}` : null }, req.user)), pageMeta(paging, count.total));
});

pegawaiRouter.get('/options', requirePermission('sdm.lihat', 'sdm.kelola', 'sdm.jadwal', 'gaji.proses', 'sdm.setujui'), async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const params = [];
  let w = 'p.deleted_at IS NULL AND p.aktif = 1';
  if (q) {
    w += ' AND (p.nama LIKE ? OR p.nip LIKE ?)';
    params.push(likeParam(q), likeParam(q));
  }
  if (req.query.unit_id) {
    w += ' AND p.unit_id = ?';
    params.push(Number(req.query.unit_id));
  }
  const rows = await query(
    `SELECT p.id AS value, CONCAT(${NAMA_PEGAWAI_SQL('p')}, ' — ', p.nip) AS label, p.unit_id, p.nakes_id, p.pengguna_id FROM sdm_pegawai p WHERE ${w} ORDER BY p.nama LIMIT 50`,
    params,
  );
  return ok(res, rows);
});

pegawaiRouter.get('/:id', requirePermission('sdm.lihat', 'sdm.kelola', 'gaji.proses'), async (req, res) => {
  const id = paramId(req);
  const p = await queryOne(`${SELECT} WHERE p.id = ? AND p.deleted_at IS NULL`, [id]);
  if (!p) throw NotFound('Pegawai');
  const [riwayat, pendidikan, keluarga, kredensial] = await Promise.all([
    query(
      `SELECT r.*, u.nama AS unit_nama, j.nama AS jabatan_nama, g.nama AS grade_nama FROM sdm_riwayat r
         LEFT JOIN unit u ON u.id = r.unit_id LEFT JOIN sdm_jabatan j ON j.id = r.jabatan_id LEFT JOIN sdm_grade g ON g.id = r.grade_id
        WHERE r.pegawai_id = ? ORDER BY r.tanggal DESC, r.id DESC`,
      [id],
    ),
    query('SELECT * FROM sdm_pendidikan WHERE pegawai_id = ? ORDER BY tahun_lulus DESC', [id]),
    query('SELECT * FROM sdm_keluarga WHERE pegawai_id = ? ORDER BY id', [id]),
    query('SELECT * FROM sdm_kredensial WHERE pegawai_id = ? AND deleted_at IS NULL ORDER BY jenis, berlaku_sampai', [id]),
  ]);
  // Saran status PTKP dari data keluarga (maks 3 tanggungan).
  const tanggungan = Math.min(3, keluarga.filter((k) => k.is_tanggungan).length);
  const kawin = keluarga.some((k) => ['SUAMI', 'ISTRI'].includes(k.hubungan));
  // Pegawai wanita kawin: PTKP hanya untuk dirinya (TK/0) — tanggungan keluarga dihitung pada
  // suami (PMK 168/2023 jo. PMK 101/2016), kecuali ada keterangan suami tidak berpenghasilan.
  const saran_ptkp = kawin && p.jenis_kelamin === 'P' ? 'TK/0' : `${kawin && p.jenis_kelamin === 'L' ? 'K' : 'TK'}/${tanggungan}`;
  const penuh = bolehLihatPiiPegawai(req.user, PII_PENUH);
  return ok(res, { ...(penuh ? p : maskPegawai(p)), riwayat, pendidikan, keluarga: penuh ? keluarga : keluarga.map(maskPegawai), kredensial, saran_ptkp, pii_disamarkan: !penuh });
});

/** Validasi relasi & keunikan sebelum simpan. */
async function cekRelasi(conn, d, selfId = 0) {
  if (d.atasan_pegawai_id && d.atasan_pegawai_id === selfId) throw BadRequest('Atasan tidak boleh diri sendiri');
  // Cegah rantai atasan melingkar (A → B → A) yang membuat persetujuan berjenjang tidak jelas.
  if (d.atasan_pegawai_id && selfId) {
    let cur = d.atasan_pegawai_id;
    for (let i = 0; i < 20 && cur; i++) {
      if (Number(cur) === Number(selfId)) throw BadRequest('Rantai atasan melingkar — pegawai ini tercatat sebagai atasan (langsung/tidak langsung) dari atasan yang dipilih');
      cur = (await queryOne('SELECT atasan_pegawai_id FROM sdm_pegawai WHERE id = ?', [cur], conn))?.atasan_pegawai_id;
    }
  }
  if (d.nip) {
    const dup = await queryOne('SELECT id FROM sdm_pegawai WHERE nip = ? AND id <> ? AND deleted_at IS NULL', [d.nip, selfId], conn);
    if (dup) throw Conflict(`NIP ${d.nip} sudah dipakai pegawai lain`);
  }
  if (d.nik) {
    const dup = await queryOne('SELECT nama FROM sdm_pegawai WHERE nik = ? AND id <> ? AND deleted_at IS NULL', [d.nik, selfId], conn);
    if (dup) throw Conflict(`NIK sudah terdaftar atas nama ${dup.nama}`);
  }
  for (const [col, label] of [['nakes_id', 'Data nakes'], ['pengguna_id', 'Akun pengguna']]) {
    if (!d[col]) continue;
    const dup = await queryOne(`SELECT nama FROM sdm_pegawai WHERE ${col} = ? AND id <> ? AND deleted_at IS NULL`, [d[col], selfId], conn);
    if (dup) throw Conflict(`${label} tersebut sudah terhubung ke pegawai ${dup.nama}`);
  }
}

/**
 * Samakan atasan di tabel pengguna (dipakai rantai persetujuan berjenjang)
 * bila pegawai & atasannya sama-sama punya akun.
 */
async function sinkronAtasan(conn, pegawaiId) {
  const r = await queryOne(
    `SELECT p.pengguna_id AS uid, a.pengguna_id AS atasan_uid FROM sdm_pegawai p LEFT JOIN sdm_pegawai a ON a.id = p.atasan_pegawai_id WHERE p.id = ?`,
    [pegawaiId],
    conn,
  );
  if (r?.uid && r.atasan_uid !== r.uid) {
    await query('UPDATE pengguna SET atasan_id = ? WHERE id = ?', [r.atasan_uid ?? null, r.uid], conn);
    invalidateUserCache(r.uid);
  }
}

pegawaiRouter.post('/', requirePermission('sdm.kelola'), validate({ body: pegawaiSchema }), async (req, res) => {
  const d = req.body;
  if (d.tanggal_lahir && d.tanggal_masuk <= d.tanggal_lahir) throw BadRequest('Tanggal masuk harus setelah tanggal lahir');
  const id = await transaction(async (conn) => {
    await cekRelasi(conn, d);
    const cols = COLUMNS.filter((c) => d[c] !== undefined);
    const r = await query(
      `INSERT INTO sdm_pegawai (${cols.join(', ')}, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?)`,
      [...cols.map((c) => bool01(d[c])), req.user.id],
      conn,
    );
    await query(
      'INSERT INTO sdm_riwayat (pegawai_id, jenis, tanggal, unit_id, jabatan_id, grade_id, status, keterangan, created_by) VALUES (?, "STATUS", ?, ?, ?, ?, ?, "Mulai bekerja", ?)',
      [r.insertId, d.tanggal_masuk, d.unit_id ?? null, d.jabatan_id ?? null, d.grade_id ?? null, d.status_kepegawaian, req.user.id],
      conn,
    );
    await sinkronAtasan(conn, r.insertId);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_pegawai', entitasId: id, data: { nip: d.nip, nama: d.nama } });
  return created(res, await queryOne(`${SELECT} WHERE p.id = ?`, [id]));
});

pegawaiRouter.patch('/:id', requirePermission('sdm.kelola'), validate({ body: partialUpdate(pegawaiSchema).extend({ no_sk: zx.optStr(60), tanggal_efektif: zx.optDate() }) }), async (req, res) => {
  const id = paramId(req);
  const { no_sk, tanggal_efektif, ...d } = req.body;
  await transaction(async (conn) => {
    const old = await getPegawai(id, conn);
    await cekRelasi(conn, d, id);
    const cols = COLUMNS.filter((c) => d[c] !== undefined);
    if (cols.length) await query(`UPDATE sdm_pegawai SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => bool01(d[c])), id], conn);
    // Riwayat otomatis untuk perubahan penting.
    // Tanggal lokal RS (WIB) — toISOString() memakai UTC sehingga 00:00–07:00 tercatat kemarin.
    const tgl = tanggal_efektif ?? ymd(new Date());
    const cat = (jenis, ket) =>
      query('INSERT INTO sdm_riwayat (pegawai_id, jenis, tanggal, unit_id, jabatan_id, grade_id, status, no_sk, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        id, jenis, tgl, d.unit_id ?? old.unit_id, d.jabatan_id ?? old.jabatan_id, d.grade_id ?? old.grade_id, d.status_kepegawaian ?? old.status_kepegawaian, no_sk ?? null, ket, req.user.id,
      ], conn);
    if (d.unit_id !== undefined && d.unit_id !== old.unit_id) await cat('MUTASI', 'Mutasi unit');
    if (d.jabatan_id !== undefined && d.jabatan_id !== old.jabatan_id) await cat('JABATAN', 'Perubahan jabatan');
    if (d.grade_id !== undefined && d.grade_id !== old.grade_id) await cat('GRADE', 'Perubahan grade');
    if (d.status_kepegawaian !== undefined && d.status_kepegawaian !== old.status_kepegawaian) await cat('STATUS', `Status ${old.status_kepegawaian} → ${d.status_kepegawaian}`);
    if (d.atasan_pegawai_id !== undefined || d.pengguna_id !== undefined) await sinkronAtasan(conn, id);
    // Akun pegawai ini berubah → bawahannya juga menunjuk akun atasan yang baru (rantai persetujuan).
    if (d.pengguna_id !== undefined && d.pengguna_id !== old.pengguna_id) {
      for (const b of await query('SELECT id FROM sdm_pegawai WHERE atasan_pegawai_id = ? AND deleted_at IS NULL', [id], conn)) await sinkronAtasan(conn, b.id);
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_pegawai', entitasId: id, data: { ...d, bank_rekening: d.bank_rekening ? '***' : undefined } });
  return ok(res, await queryOne(`${SELECT} WHERE p.id = ?`, [id]));
});

pegawaiRouter.post('/:id/keluar', requirePermission('sdm.kelola'), validate({ body: z.object({ tanggal_keluar: zx.date(), alasan_keluar: zx.str(255) }) }), async (req, res) => {
  const id = paramId(req);
  const p = await getPegawai(id);
  if (req.body.tanggal_keluar < String(p.tanggal_masuk).slice(0, 10)) throw BadRequest('Tanggal keluar sebelum tanggal masuk');
  await transaction(async (conn) => {
    await query('UPDATE sdm_pegawai SET tanggal_keluar = ?, alasan_keluar = ?, aktif = 0 WHERE id = ?', [req.body.tanggal_keluar, req.body.alasan_keluar, id], conn);
    await query('INSERT INTO sdm_riwayat (pegawai_id, jenis, tanggal, status, keterangan, created_by) VALUES (?, "STATUS", ?, "KELUAR", ?, ?)', [id, req.body.tanggal_keluar, req.body.alasan_keluar, req.user.id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_pegawai', entitasId: id, data: req.body });
  return ok(res, { id });
});

// ---- Sub data: pendidikan, keluarga, riwayat manual ------------------------
const pendidikanSchema = z.object({ jenjang: zx.str(20), institusi: zx.str(150), jurusan: zx.optStr(150), tahun_lulus: zx.optNum(z.number().int().min(1950).max(2100)), no_ijazah: zx.optStr(60) });
const keluargaSchema = z.object({ nama: zx.str(150), hubungan: z.enum(['SUAMI', 'ISTRI', 'ANAK', 'ORANG_TUA', 'LAINNYA']), nik: z.preprocess((v) => (v === '' ? null : v), zx.nik().nullable().optional()), tanggal_lahir: z.preprocess((v) => (v === '' ? null : v), zx.dateLalu().nullable().optional()), is_tanggungan: zx.bool().default(false) });
const riwayatSchema = z.object({ jenis: z.enum(['JABATAN', 'MUTASI', 'STATUS', 'GRADE']), tanggal: zx.date(), unit_id: zx.optId(), jabatan_id: zx.optId(), grade_id: zx.optId(), status: zx.optStr(20), no_sk: zx.optStr(60), keterangan: zx.optStr(255) });

for (const [path, table, schema] of [['pendidikan', 'sdm_pendidikan', pendidikanSchema], ['keluarga', 'sdm_keluarga', keluargaSchema], ['riwayat', 'sdm_riwayat', riwayatSchema]]) {
  pegawaiRouter.post(`/:id/${path}`, requirePermission('sdm.kelola'), validate({ body: schema }), async (req, res) => {
    const id = paramId(req);
    await getPegawai(id);
    if (table === 'sdm_keluarga' && req.body.is_tanggungan) {
      const n = await queryOne('SELECT COUNT(*) AS n FROM sdm_keluarga WHERE pegawai_id = ? AND is_tanggungan = 1', [id]);
      if (n.n >= 3) throw BadRequest('Tanggungan PTKP maksimal 3 orang');
    }
    const d = { ...req.body, pegawai_id: id, ...(table === 'sdm_riwayat' ? { created_by: req.user.id } : {}) };
    const cols = Object.keys(d).filter((c) => d[c] !== undefined);
    const r = await query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => bool01(d[c])));
    await audit(req, { aksi: 'CREATE', entitas: table, entitasId: r.insertId, data: d });
    return created(res, { id: r.insertId });
  });
  pegawaiRouter.delete(`/:id/${path}/:rid`, requirePermission('sdm.kelola'), async (req, res) => {
    const r = await query(`DELETE FROM ${table} WHERE id = ? AND pegawai_id = ?`, [paramId(req, 'rid'), paramId(req)]);
    if (!r.affectedRows) throw NotFound('Data');
    await audit(req, { aksi: 'DELETE', entitas: table, entitasId: req.params.rid });
    return ok(res, { id: Number(req.params.rid) });
  });
}
