/**
 * MUTU & KESELAMATAN PASIEN — /api/v1/mutu
 * Dasar: Permenkes 6/2026 Ps. 67–68 (pengukuran & pelaporan indikator mutu,
 * pelaporan insiden keselamatan pasien, manajemen risiko), STARKES (PMKP).
 *
 * INDIKATOR
 *   GET    /indikator?kategori=INM|RS|UNIT     POST /indikator     PATCH /indikator/:id
 *   GET    /capaian?periode=YYYY-MM&kategori=&unit_id=
 *   PUT    /capaian                             input manual numerator/denominator + analisis
 *   POST   /capaian/hitung-otomatis             { periode, unit_id?, timpa? }
 *   GET    /dashboard?tahun=&kategori=&unit_id= run chart 12 bulan vs target
 * INSIDEN (IKP)
 *   GET    /ikp/matriks         GET /ikp   GET /ikp/rekap   GET /ikp/:id
 *   POST   /ikp                 (semua petugas yang login boleh melapor)
 *   PATCH  /ikp/:id             verifikasi, investigasi/RCA, tindak lanjut (ikp.kelola)
 *   POST   /ikp/:id/status      { status }
 * RISIKO
 *   GET /risiko  POST /risiko  PATCH /risiko/:id  DELETE /risiko/:id  GET /risiko/heatmap
 * LUARAN KLINIS & AUDIT KLINIS (N2-18)  → luaran.routes.js, audit-klinis.routes.js
 *   GET /luaran · GET /luaran/kasus · /audit-klinis/…
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { AUTO, rentangPeriode, hitungNilai, tercapai } from './inm-auto.js';
import { gradingRisiko, matriksUntukUi, TINDAK } from './matriks.js';
import { luaranRouter } from './luaran.routes.js';
import { auditKlinisRouter } from './audit-klinis.routes.js';

const router = Router();
/** unit_id dari query: bilangan bulat positif, selain itu 400 (bukan NaN ke SQL → 500 "Unknown column NaN"). */
const idUnit = (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw BadRequest('Unit tidak valid');
  return n;
};
router.use(requireAuth);

const periodeRe = /^\d{4}-(0[1-9]|1[0-2])$/;

// =============================================================================
// INDIKATOR
// =============================================================================
const indikatorSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,30}$/, 'Huruf besar, angka, strip'),
  nama: zx.str(200),
  kategori: z.enum(['INM', 'RS', 'UNIT']),
  unit_id: zx.optId(),
  definisi: zx.optStr(4000),
  numerator: zx.str(500),
  denominator: zx.str(500),
  satuan: z.enum(['PERSEN', 'MENIT', 'RASIO', 'SKOR']).default('PERSEN'),
  arah: z.enum(['NAIK', 'TURUN']).default('NAIK'),
  target: zx.num(z.number().min(0).max(100_000)),
  sumber_data: z.enum(['MANUAL', 'OTOMATIS', 'CAMPURAN']).default('MANUAL'),
  auto_kode: z.enum(Object.keys(AUTO)).nullable().optional(),
  urutan: zx.numOr(0, z.number().int()),
  aktif: zx.bool().default(true),
});

router.get('/indikator', requirePermission('mutu.lihat'), async (req, res) => {
  const p = [];
  let w = '1=1';
  if (req.query.kategori) {
    w += ' AND i.kategori = ?';
    p.push(String(req.query.kategori));
  }
  ok(res, await query(`SELECT i.*, u.nama AS unit_nama FROM mutu_indikator i LEFT JOIN unit u ON u.id = i.unit_id WHERE ${w} ORDER BY FIELD(i.kategori,'INM','RS','UNIT'), i.urutan, i.kode`, p));
});

router.post('/indikator', requirePermission('mutu.kelola'), validate({ body: indikatorSchema }), async (req, res) => {
  const b = req.body;
  if (b.kategori === 'UNIT' && !b.unit_id) throw BadRequest('Indikator unit wajib memilih unit');
  const r = await query(
    `INSERT INTO mutu_indikator (kode, nama, kategori, unit_id, definisi, numerator, denominator, satuan, arah, target, sumber_data, auto_kode, urutan, aktif)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [b.kode, b.nama, b.kategori, b.unit_id ?? null, b.definisi ?? null, b.numerator, b.denominator, b.satuan, b.arah, b.target, b.sumber_data, b.auto_kode ?? null, b.urutan, b.aktif ? 1 : 0],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'mutu_indikator', entitasId: r.insertId, data: b });
  created(res, await queryOne('SELECT * FROM mutu_indikator WHERE id = ?', [r.insertId]));
});

router.patch('/indikator/:id', requirePermission('mutu.kelola'), validate({ body: partialUpdate(indikatorSchema) }), async (req, res) => {
  const id = paramId(req);
  const ind = await queryOne('SELECT kategori FROM mutu_indikator WHERE id = ?', [id]);
  if (!ind) throw NotFound('Indikator');
  const b = req.body;
  // Indikator nasional: kode & kategori dikunci; target/definisi boleh disesuaikan bila regulasi berubah.
  if (ind.kategori === 'INM' && (b.kode || (b.kategori && b.kategori !== 'INM'))) throw Forbidden('Kode & kategori indikator mutu nasional tidak dapat diubah');
  const entries = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (entries.length) await query(`UPDATE mutu_indikator SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'mutu_indikator', entitasId: id, data: b });
  ok(res, await queryOne('SELECT * FROM mutu_indikator WHERE id = ?', [id]));
});

router.get('/capaian', requirePermission('mutu.lihat'), async (req, res) => {
  const periode = String(req.query.periode ?? formatDate().slice(0, 7));
  if (!periodeRe.test(periode)) throw BadRequest('Periode harus YYYY-MM');
  const unitId = Number(req.query.unit_id ?? 0) || 0;
  const p = [unitId, periode];
  let w = 'i.aktif = 1';
  if (req.query.kategori) {
    w += ' AND i.kategori = ?';
    p.push(String(req.query.kategori));
  }
  const rows = await query(
    `SELECT i.*, c.id AS capaian_id, c.numerator AS c_num, c.denominator AS c_den, c.nilai, c.sumber, c.analisis, c.updated_at AS capaian_updated
       FROM mutu_indikator i
       LEFT JOIN mutu_capaian c ON c.indikator_id = i.id AND c.unit_id = ? AND c.periode = ?
      WHERE ${w} ORDER BY FIELD(i.kategori,'INM','RS','UNIT'), i.urutan, i.kode`,
    p,
  );
  ok(res, rows.map((r) => ({ ...r, tercapai: tercapai(r.arah, r.nilai, r.target) })));
});

const capaianSchema = z.object({
  indikator_id: zx.id(),
  unit_id: zx.numOr(0, z.number().int().min(0)), // 0 = tingkat RS
  periode: z.string().regex(periodeRe, 'Periode YYYY-MM'),
  numerator: zx.num(z.number().min(0).max(1e9)),
  denominator: zx.num(z.number().min(0).max(1e9)),
  analisis: zx.optStr(4000),
});

async function simpanCapaian({ indikator_id, unit_id, periode, numerator, denominator, analisis, sumber, userId }) {
  const ind = await queryOne('SELECT satuan FROM mutu_indikator WHERE id = ?', [indikator_id]);
  if (!ind) throw NotFound('Indikator');
  const nilai = hitungNilai(ind.satuan, numerator, denominator);
  await query(
    `INSERT INTO mutu_capaian (indikator_id, unit_id, periode, numerator, denominator, nilai, sumber, analisis, input_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE numerator = VALUES(numerator), denominator = VALUES(denominator), nilai = VALUES(nilai),
       sumber = VALUES(sumber), analisis = COALESCE(VALUES(analisis), analisis), input_by = VALUES(input_by)`,
    [indikator_id, unit_id, periode, numerator, denominator, nilai, sumber, analisis ?? null, userId],
  );
  return nilai;
}

router.put('/capaian', requirePermission('mutu.input'), validate({ body: capaianSchema }), async (req, res) => {
  const b = req.body;
  if (b.numerator > b.denominator) {
    const ind = await queryOne('SELECT satuan FROM mutu_indikator WHERE id = ?', [b.indikator_id]);
    if (ind?.satuan === 'PERSEN') throw BadRequest('Numerator tidak boleh melebihi denominator untuk indikator persentase');
  }
  const nilai = await simpanCapaian({ ...b, sumber: 'MANUAL', userId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'mutu_capaian', entitasId: `${b.indikator_id}:${b.unit_id}:${b.periode}`, data: b });
  ok(res, { ...b, nilai });
});

router.post(
  '/capaian/hitung-otomatis',
  requirePermission('mutu.input'),
  validate({ body: z.object({ periode: z.string().regex(periodeRe), unit_id: zx.numOr(0, z.number().int().min(0)), timpa: zx.bool().default(false) }) }),
  async (req, res) => {
    const { periode, unit_id, timpa } = req.body;
    const { dari, sampai } = rentangPeriode(periode);
    const inds = await query("SELECT id, kode, auto_kode FROM mutu_indikator WHERE aktif = 1 AND auto_kode IS NOT NULL AND sumber_data <> 'MANUAL'");
    const hasil = [];
    for (const ind of inds) {
      const fn = AUTO[ind.auto_kode];
      if (!fn) continue;
      const existing = await queryOne('SELECT sumber FROM mutu_capaian WHERE indikator_id = ? AND unit_id = ? AND periode = ?', [ind.id, unit_id, periode]);
      if (existing?.sumber === 'MANUAL' && !timpa) {
        hasil.push({ kode: ind.kode, dilewati: 'Sudah diinput manual' });
        continue;
      }
      const { numerator, denominator } = await fn({ dari, sampai, unitId: unit_id });
      const nilai = await simpanCapaian({ indikator_id: ind.id, unit_id, periode, numerator, denominator, sumber: 'OTOMATIS', userId: req.user.id });
      hasil.push({ kode: ind.kode, numerator, denominator, nilai });
    }
    await audit(req, { aksi: 'UPDATE', entitas: 'mutu_capaian', entitasId: periode, data: { otomatis: true, unit_id } });
    ok(res, hasil);
  },
);

router.get('/dashboard', requirePermission('mutu.lihat'), async (req, res) => {
  const tahun = Number(req.query.tahun) || new Date().getFullYear();
  if (tahun < 2000 || tahun > 2100) throw BadRequest('Tahun tidak valid');
  const unitId = Number(req.query.unit_id ?? 0) || 0;
  const p = [];
  let w = 'i.aktif = 1';
  if (req.query.kategori) {
    w += ' AND i.kategori = ?';
    p.push(String(req.query.kategori));
  }
  const inds = await query(`SELECT * FROM mutu_indikator i WHERE ${w} ORDER BY FIELD(i.kategori,'INM','RS','UNIT'), i.urutan`, p);
  const caps = inds.length
    ? await query('SELECT indikator_id, periode, nilai, numerator, denominator FROM mutu_capaian WHERE unit_id = ? AND periode LIKE ? AND indikator_id IN (?)', [unitId, `${tahun}-%`, inds.map((i) => i.id)])
    : [];
  ok(res, inds.map((i) => {
    const seri = Array.from({ length: 12 }, (_, m) => {
      const periode = `${tahun}-${String(m + 1).padStart(2, '0')}`;
      const c = caps.find((x) => x.indikator_id === i.id && x.periode === periode);
      return { periode, nilai: c?.nilai ?? null, numerator: c?.numerator ?? null, denominator: c?.denominator ?? null, tercapai: tercapai(i.arah, c?.nilai, i.target) };
    });
    const terisi = seri.filter((s) => s.nilai != null);
    return { ...i, seri, bulan_tercapai: terisi.filter((s) => s.tercapai).length, bulan_terisi: terisi.length };
  }));
});

// =============================================================================
// INSIDEN KESELAMATAN PASIEN
// =============================================================================
const ikpSchema = z.object({
  jenis: z.enum(['KTD', 'KNC', 'KTC', 'KPC', 'SENTINEL']),
  tanggal_insiden: zx.datetime('Waktu insiden wajib diisi'),
  unit_id: zx.id('Lokasi (unit) wajib dipilih'),
  pasien_id: zx.optId(),
  kunjungan_id: zx.optId(),
  kategori: zx.optStr(60),
  kronologi: zx.str(5000, 'Kronologi wajib diisi'),
  tindakan_segera: zx.optStr(3000),
  // Formulir laporan insiden internal (PMK 11/2017): tindakan dilakukan oleh & orang pertama yang melapor.
  tindakan_oleh: z.preprocess((v) => (v === '' ? null : v), z.enum(['TIM', 'DOKTER', 'PERAWAT', 'PETUGAS_LAIN']).nullable().optional()),
  pelapor_pertama: z.preprocess((v) => (v === '' ? null : v), z.enum(['KARYAWAN', 'PASIEN', 'KELUARGA', 'PENGUNJUNG', 'LAINNYA']).nullable().optional()),
  dampak: zx.num(z.number().int().min(1).max(5)),
  probabilitas: zx.num(z.number().int().min(1).max(5)),
  anonim: zx.bool().default(false),
});

const canKelola = (req) => hasPermission(req.user.izin, 'ikp.kelola');

/** Sembunyikan identitas pelapor bila anonim (identitas tetap tercatat untuk audit internal). */
const maskIkp = (row, req) => ({
  ...row,
  pelapor_nama: row.anonim && row.pelapor_id !== req.user.id ? 'Anonim' : row.pelapor_nama,
  pelapor_id: row.anonim && row.pelapor_id !== req.user.id ? null : row.pelapor_id,
  milik_saya: row.pelapor_id === req.user.id,
  tindak_saran: TINDAK[row.grading],
});

const SELECT_IKP = `
  SELECT i.*, u.nama AS unit_nama, pl.nama AS pelapor_nama, p.no_rm, p.nama AS pasien_nama, v.nama AS verifikator_nama
    FROM ikp i JOIN unit u ON u.id = i.unit_id JOIN pengguna pl ON pl.id = i.pelapor_id
    LEFT JOIN pasien p ON p.id = i.pasien_id LEFT JOIN pengguna v ON v.id = i.verifikator_id`;

router.get('/ikp/matriks', (_req, res) => ok(res, { matriks: matriksUntukUi(), tindak: TINDAK }));

// Filter tanggal divalidasi (tanggal rusak dari URL → 422, bukan 500 'Incorrect DATETIME value').
const rentangQuery = z.object({ dari: zx.optDate(), sampai: zx.optDate() }).passthrough();

router.get('/ikp', validate({ query: rentangQuery }), async (req, res) => {
  const where = ['i.deleted_at IS NULL'];
  const p = [];
  // Tanpa ikp.kelola, pengguna hanya melihat laporannya sendiri.
  if (!canKelola(req)) {
    where.push('i.pelapor_id = ?');
    p.push(req.user.id);
  }
  for (const [q, col] of [['status', 'i.status'], ['jenis', 'i.jenis'], ['grading', 'i.grading'], ['unit_id', 'i.unit_id']]) {
    if (req.query[q]) {
      where.push(`${col} = ?`);
      p.push(String(req.query[q]));
    }
  }
  if (req.query.dari) {
    where.push('i.tanggal_insiden >= ?');
    p.push(String(req.query.dari));
  }
  if (req.query.sampai) {
    where.push('i.tanggal_insiden < DATE_ADD(?, INTERVAL 1 DAY)');
    p.push(String(req.query.sampai));
  }
  if (req.query.q) {
    where.push('(i.no_laporan LIKE ? OR i.kronologi LIKE ?)');
    p.push(likeParam(String(req.query.q)), likeParam(String(req.query.q)));
  }
  const rows = await query(`${SELECT_IKP} WHERE ${where.join(' AND ')} ORDER BY i.tanggal_insiden DESC LIMIT 500`, p);
  ok(res, rows.map((r) => maskIkp(r, req)));
});

router.get('/ikp/rekap', requirePermission('ikp.kelola', 'mutu.lihat'), validate({ query: rentangQuery }), async (req, res) => {
  const dari = String(req.query.dari ?? `${new Date().getFullYear()}-01-01`);
  const sampai = String(req.query.sampai ?? formatDate());
  const base = 'FROM ikp WHERE deleted_at IS NULL AND tanggal_insiden >= ? AND tanggal_insiden < DATE_ADD(?, INTERVAL 1 DAY)';
  const [perJenis, perGrading, perUnit, perKategori] = await Promise.all([
    query(`SELECT jenis, COUNT(*) n ${base} GROUP BY jenis`, [dari, sampai]),
    query(`SELECT grading, COUNT(*) n ${base} GROUP BY grading`, [dari, sampai]),
    query(`SELECT u.nama unit, COUNT(*) n FROM ikp i JOIN unit u ON u.id = i.unit_id WHERE i.deleted_at IS NULL AND i.tanggal_insiden >= ? AND i.tanggal_insiden < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY u.nama ORDER BY n DESC`, [dari, sampai]),
    query(`SELECT COALESCE(kategori,'Lainnya') kategori, COUNT(*) n ${base} GROUP BY kategori ORDER BY n DESC`, [dari, sampai]),
  ]);
  ok(res, { dari, sampai, perJenis, perGrading, perUnit, perKategori });
});

router.get('/ikp/:id', async (req, res) => {
  const row = await queryOne(`${SELECT_IKP} WHERE i.id = ? AND i.deleted_at IS NULL`, [paramId(req)]);
  if (!row) throw NotFound('Laporan insiden');
  if (!canKelola(req) && row.pelapor_id !== req.user.id) throw Forbidden();
  ok(res, maskIkp(row, req));
});

router.post('/ikp', validate({ body: ikpSchema }), async (req, res) => {
  const b = req.body;
  if (new Date(b.tanggal_insiden.replace(' ', 'T')) > new Date(Date.now() + 5 * 60_000)) throw BadRequest('Waktu insiden tidak boleh di masa depan');
  // Pasien terkait: kunjungan menentukan pasien (tolak pasangan yang tidak cocok), dan
  // pasien rahasia tetap mengikuti aturan akses — respons memuat nama & No. RM pasien.
  if (b.kunjungan_id) {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [b.kunjungan_id]);
    if (!k) throw NotFound('Kunjungan');
    if (b.pasien_id && Number(b.pasien_id) !== Number(k.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien yang dipilih');
    b.pasien_id = k.pasien_id;
  }
  if (b.pasien_id) await assertAksesPasien(req.user, b.pasien_id, { req, aksi: 'TULIS', sumber: 'Laporan IKP' });
  const grading = gradingRisiko(b.dampak, b.probabilitas, b.jenis);
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'IKP');
    const r = await query(
      `INSERT INTO ikp (no_laporan, jenis, tanggal_insiden, unit_id, pasien_id, kunjungan_id, kategori, kronologi, tindakan_segera, tindakan_oleh, pelapor_pertama, dampak, probabilitas, grading, pelapor_id, anonim)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.jenis, b.tanggal_insiden, b.unit_id, b.pasien_id ?? null, b.kunjungan_id ?? null, b.kategori ?? null, b.kronologi, b.tindakan_segera ?? null, b.tindakan_oleh ?? null, b.pelapor_pertama ?? null,
        b.dampak, b.probabilitas, grading, req.user.id, b.anonim ? 1 : 0],
      conn,
    );
    return r.insertId;
  });
  // Audit tidak menyimpan isi kronologi (bisa memuat data sensitif).
  await audit(req, { aksi: 'CREATE', entitas: 'ikp', entitasId: id, data: { jenis: b.jenis, grading } });
  created(res, maskIkp(await queryOne(`${SELECT_IKP} WHERE i.id = ?`, [id]), req));
});

const ikpKelolaSchema = z.object({
  jenis: z.enum(['KTD', 'KNC', 'KTC', 'KPC', 'SENTINEL']).optional(),
  kategori: zx.optStr(60),
  dampak: zx.num(z.number().int().min(1).max(5)).optional(),
  probabilitas: zx.num(z.number().int().min(1).max(5)).optional(),
  jenis_investigasi: z.enum(['SEDERHANA', 'RCA']).nullable().optional(),
  tenggat_investigasi: zx.optDate(),
  rca: z
    .object({
      lima_mengapa: z.array(z.string().max(500)).max(7).default([]),
      // partialRecord: zod 4 `z.record(z.enum(...))` mewajibkan SEMUA kunci — tulang ikan boleh diisi sebagian.
      tulang_ikan: z.partialRecord(z.enum(['manusia', 'metode', 'alat', 'lingkungan', 'material', 'manajemen']), z.string().max(1000)).default({}),
      akar_masalah: z.string().max(2000).optional(),
    })
    .nullable()
    .optional(),
  tindak_lanjut: zx.optStr(5000),
  rekomendasi: zx.optStr(5000),
  dilaporkan_eksternal_at: zx.datetime().nullable().optional(),
});

router.patch('/ikp/:id', requirePermission('ikp.kelola'), validate({ body: ikpKelolaSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM ikp WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Laporan insiden');
    if (row.status === 'SELESAI') throw Conflict('Laporan yang sudah selesai tidak dapat diubah');
    const next = { ...row, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
    const grading = gradingRisiko(next.dampak, next.probabilitas, next.jenis);
    const entries = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === 'rca' && v ? JSON.stringify(v) : v]);
    entries.push(['grading', grading]);
    await query(`UPDATE ikp SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'ikp', entitasId: id, data: { fields: Object.keys(b) } });
  ok(res, maskIkp(await queryOne(`${SELECT_IKP} WHERE i.id = ?`, [id]), req));
});

const IKP_ALUR = { DILAPORKAN: ['DIVERIFIKASI', 'DITOLAK'], DIVERIFIKASI: ['INVESTIGASI', 'SELESAI'], INVESTIGASI: ['SELESAI'], SELESAI: [], DITOLAK: [] };

router.post('/ikp/:id/status', requirePermission('ikp.kelola'), validate({ body: z.object({ status: z.enum(['DIVERIFIKASI', 'INVESTIGASI', 'SELESAI', 'DITOLAK']), catatan: zx.optStr(500) }) }), async (req, res) => {
  const id = paramId(req);
  const { status } = req.body;
  await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM ikp WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Laporan insiden');
    if (!IKP_ALUR[row.status]?.includes(status)) throw Conflict(`Status tidak bisa diubah dari ${row.status} ke ${status}`);
    if (row.pelapor_id === req.user.id && status === 'DIVERIFIKASI') throw Forbidden('Laporan tidak boleh diverifikasi oleh pelapornya sendiri');
    if (status === 'DIVERIFIKASI') {
      const t = TINDAK[row.grading];
      const tenggat = new Date(Date.now() + t.hari * 86_400_000);
      await query('UPDATE ikp SET status = ?, verifikator_id = ?, diverifikasi_at = ?, jenis_investigasi = COALESCE(jenis_investigasi, ?), tenggat_investigasi = COALESCE(tenggat_investigasi, ?) WHERE id = ?',
        [status, req.user.id, formatDateTime(), t.investigasi, formatDate(tenggat), id], conn);
    } else if (status === 'SELESAI') {
      // Grading kuning/merah wajib RCA lengkap (akar masalah) & tindak lanjut sebelum ditutup.
      if (!row.tindak_lanjut) throw Conflict('Tindak lanjut wajib diisi sebelum laporan ditutup');
      if (['KUNING', 'MERAH'].includes(row.grading) && !row.rca?.akar_masalah) throw Conflict('Grading kuning/merah wajib RCA dengan akar masalah sebelum ditutup');
      await query('UPDATE ikp SET status = ?, selesai_at = ? WHERE id = ?', [status, formatDateTime(), id], conn);
    } else {
      await query('UPDATE ikp SET status = ? WHERE id = ?', [status, id], conn);
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'ikp', entitasId: id, data: req.body });
  ok(res, maskIkp(await queryOne(`${SELECT_IKP} WHERE i.id = ?`, [id]), req));
});

// =============================================================================
// MANAJEMEN RISIKO
// =============================================================================
const skor = zx.num(z.number().int().min(1).max(5));
const risikoSchema = z.object({
  unit_id: zx.id('Unit wajib dipilih'),
  kategori: z.enum(['KLINIS', 'NON_KLINIS', 'KEUANGAN', 'SDM', 'FASILITAS', 'HUKUM', 'REPUTASI', 'TEKNOLOGI']),
  risiko: zx.str(255),
  penyebab: zx.optStr(3000),
  akibat: zx.optStr(3000),
  dampak: skor,
  probabilitas: skor,
  pengendalian: zx.optStr(3000),
  dampak_residual: skor.nullable().optional(),
  probabilitas_residual: skor.nullable().optional(),
  pic_id: zx.optId(),
  tenggat: zx.optDate(),
  status: z.enum(['TERBUKA', 'DIMITIGASI', 'DITUTUP']).default('TERBUKA'),
});

const SELECT_RISIKO = `SELECT r.*, u.nama AS unit_nama, pc.nama AS pic_nama FROM risiko_register r JOIN unit u ON u.id = r.unit_id LEFT JOIN pengguna pc ON pc.id = r.pic_id`;
// Grading residual hanya bila dampak & probabilitas residual KEDUANYA terisi (salah satu kosong → tidak dinilai,
// bukan dianggap 1 — itu akan menampilkan risiko residual "rendah" yang menyesatkan).
const withGrade = (r) => ({
  ...r,
  grading: gradingRisiko(r.dampak, r.probabilitas),
  grading_residual: r.dampak_residual && r.probabilitas_residual ? gradingRisiko(r.dampak_residual, r.probabilitas_residual) : null,
});
/** Dampak & probabilitas residual diisi berpasangan (keduanya atau tidak sama sekali). */
function assertResidualBerpasangan(d) {
  if ((d.dampak_residual == null) !== (d.probabilitas_residual == null)) {
    throw BadRequest('Dampak & kemungkinan residual harus diisi keduanya (atau dikosongkan keduanya)');
  }
}

router.get('/risiko', requirePermission('risiko.kelola', 'mutu.lihat'), async (req, res) => {
  const where = ['r.deleted_at IS NULL'];
  const p = [];
  for (const [q, col] of [['unit_id', 'r.unit_id'], ['status', 'r.status'], ['kategori', 'r.kategori']]) {
    if (req.query[q]) {
      where.push(`${col} = ?`);
      p.push(String(req.query[q]));
    }
  }
  const rows = await query(`${SELECT_RISIKO} WHERE ${where.join(' AND ')} ORDER BY r.skor_inheren DESC, r.id DESC LIMIT 500`, p);
  ok(res, rows.map(withGrade));
});

router.get('/risiko/heatmap', requirePermission('risiko.kelola', 'mutu.lihat'), async (req, res) => {
  const p = [];
  let w = "deleted_at IS NULL AND status <> 'DITUTUP'";
  if (req.query.unit_id) {
    w += ' AND unit_id = ?';
    p.push(idUnit(req.query.unit_id));
  }
  const kolom = req.query.residual === 'true' ? ['dampak_residual', 'probabilitas_residual'] : ['dampak', 'probabilitas'];
  const rows = await query(`SELECT ${kolom[0]} AS d, ${kolom[1]} AS p, COUNT(*) AS n FROM risiko_register WHERE ${w} AND ${kolom[0]} IS NOT NULL AND ${kolom[1]} IS NOT NULL GROUP BY d, p`, p);
  ok(res, matriksUntukUi().map((baris) => ({ ...baris, sel: baris.sel.map((s) => ({ ...s, jumlah: Number(rows.find((r) => r.d === s.dampak && r.p === baris.probabilitas)?.n ?? 0) })) })));
});

router.post('/risiko', requirePermission('risiko.kelola'), validate({ body: risikoSchema }), async (req, res) => {
  const b = req.body;
  assertResidualBerpasangan(b);
  const cols = Object.keys(risikoSchema.shape).filter((k) => b[k] !== undefined);
  const r = await query(`INSERT INTO risiko_register (${cols.join(', ')}, created_by) VALUES (${cols.map(() => '?').join(', ')}, ?)`, [...cols.map((c) => b[c]), req.user.id]);
  await audit(req, { aksi: 'CREATE', entitas: 'risiko_register', entitasId: r.insertId, data: b });
  created(res, withGrade(await queryOne(`${SELECT_RISIKO} WHERE r.id = ?`, [r.insertId])));
});

router.patch('/risiko/:id', requirePermission('risiko.kelola'), validate({ body: partialUpdate(risikoSchema) }), async (req, res) => {
  const id = paramId(req);
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (!entries.length) throw BadRequest('Tidak ada perubahan');
  if (req.body.dampak_residual !== undefined || req.body.probabilitas_residual !== undefined) {
    const lama = await queryOne('SELECT dampak_residual, probabilitas_residual FROM risiko_register WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!lama) throw NotFound('Risiko');
    assertResidualBerpasangan({ ...lama, ...Object.fromEntries(entries) });
  }
  const r = await query(`UPDATE risiko_register SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ? AND deleted_at IS NULL`, [...entries.map(([, v]) => v), id]);
  if (!r.affectedRows) throw NotFound('Risiko');
  await audit(req, { aksi: 'UPDATE', entitas: 'risiko_register', entitasId: id, data: req.body });
  ok(res, withGrade(await queryOne(`${SELECT_RISIKO} WHERE r.id = ?`, [id])));
});

router.delete('/risiko/:id', requirePermission('risiko.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE risiko_register SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Risiko');
  await audit(req, { aksi: 'DELETE', entitas: 'risiko_register', entitasId: id });
  ok(res, { id });
});

router.use(luaranRouter);
router.use(auditKlinisRouter);

export default { prefix: '/mutu', router };
