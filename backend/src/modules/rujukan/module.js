/**
 * RUJUKAN — /api/v1/rujukan  (Permenkes 16/2024: rujukan berbasis kompetensi)
 *
 * Rujukan tidak lagi berjenjang per kelas RS (A/B/C/D) melainkan diarahkan ke
 * RS yang KOMPETEN untuk kelompok layanan yang dibutuhkan pasien. Karena itu
 * setiap rujukan keluar mencatat alasan & kelompok kompetensi yang dibutuhkan,
 * dan sistem memperingatkan bila RS sendiri sudah tercatat kompeten.
 *
 *   GET    /rujukan?arah=&status=&dari=&sampai=&q=   daftar
 *   GET    /rujukan/kompetensi-profil                 profil kompetensi RS (per kelompok layanan)
 *   GET    /rujukan/:id                               detail (untuk cetak surat rujukan)
 *   POST   /rujukan                                   buat rujukan keluar / catat rujukan masuk / rujuk balik
 *   PATCH  /rujukan/:id                               ubah (selama belum SELESAI/BATAL)
 *   POST   /rujukan/:id/status {status, alasan?, stabilisasi?}  DIKIRIM / DITUNDA (masuk) / DITERIMA / DITOLAK / SELESAI / BATAL
 *   GET    /rujukan/draf-klinis/:kid · POST|PUT|DELETE /rujukan/:id/bpjs   rujuk ke RS lain dari kunjungan — lihat keluar.js
 *   /rujukan/satusehat/...                            SATUSEHAT Rujukan (Playbook v6.1) — lihat satusehat.routes.js
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { nextDailyNo } from '../../core/numbering.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { parseRange } from '../billing/billing.service.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { labelKelasJkn } from '../pengaturan/klasifikasi.rules.js';
import { formatDateTime } from '../../utils/date.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { satusehatRouter } from './satusehat.routes.js';
import { keluarRouter } from './keluar.js';

const ALASAN = ['KOMPETENSI', 'SARANA', 'TENAGA', 'TEMPAT_TIDUR', 'PERMINTAAN_PASIEN', 'LAINNYA'];
// DITUNDA hanya untuk rujukan MASUK: pasien belum dapat diterima (stabilisasi di faskes perujuk / menunggu bed).
// DIBUAT hanya untuk rujukan KELUAR yang sudah dicatat tetapi belum dikirim (belum bernomor BPJS / pasien belum berangkat).
const STATUS_NEXT = {
  DIBUAT: ['DIKIRIM', 'DITERIMA', 'DITOLAK', 'BATAL'],
  DIKIRIM: ['DITUNDA', 'DITERIMA', 'DITOLAK', 'BATAL'],
  DITUNDA: ['DITERIMA', 'DITOLAK', 'BATAL'],
  DITERIMA: ['SELESAI', 'BATAL'],
  DITOLAK: [],
  SELESAI: [],
  BATAL: [],
};

const schema = z.object({
  arah: z.enum(['KELUAR', 'MASUK']),
  jenis: z.enum(['RUJUKAN', 'RUJUK_BALIK']).default('RUJUKAN'),
  kunjungan_id: zx.optId(),
  pasien_id: zx.id('Pasien wajib dipilih'),
  faskes_kode: zx.optStr(30),
  faskes_nama: zx.str(150, 'Nama faskes wajib diisi'),
  faskes_tipe: z.enum(['FKTP', 'FKRTL', 'LAINNYA']).default('FKRTL'),
  poli_tujuan: zx.optStr(100),
  alasan: z.enum(ALASAN).default('KOMPETENSI'),
  kompetensi_kelompok: zx.optStr(120),
  diagnosa_kode: zx.optStr(10),
  diagnosa_teks: zx.optStr(255),
  ringkasan_klinis: zx.optStr(5000),
  pemeriksaan_penunjang: zx.optStr(5000),
  terapi: zx.optStr(5000),
  kondisi_saat_dirujuk: zx.optStr(2000),
  transportasi: zx.optStr(60),
  pendamping: zx.optStr(120),
  tanggal_rujukan: zx.datetime().optional(),
  no_rujukan_bpjs: zx.optStr(40),
  satusehat_id: zx.optStr(64),
  dokter_id: zx.optId(),
  // Rujuk ke RS lain dari kunjungan (migrasi 818).
  tipe_bpjs: z.preprocess((v) => (v === '' ? null : v), z.enum(['PENUH', 'PARTIAL', 'RUJUK_BALIK']).nullable().optional()),
  gawat_darurat: zx.bool().optional(),
  poli_tujuan_kode: zx.optStr(10),
  sarana_tujuan: zx.optStr(255),
  tgl_rencana_kunjungan: zx.optDate(),
  kondisi_stabil: z.preprocess((v) => (v === '' ? null : v === '1' || v === 1 ? true : v === '0' || v === 0 ? false : v), z.boolean().nullable().optional()),
  tindakan_stabilisasi: zx.optStr(3000),
  ttv_dirujuk: z
    .object({
      waktu: z.string().max(20).nullable().optional(),
      sistolik: zx.optNum(),
      diastolik: zx.optNum(),
      nadi: zx.optNum(),
      respirasi: zx.optNum(),
      suhu: zx.optNum(),
      spo2: zx.optNum(),
      gcs: zx.optNum(),
      kesadaran: z.string().max(40).nullable().optional(),
    })
    .nullable()
    .optional(),
  kontak_tujuan_nama: zx.optStr(150),
  kontak_tujuan_waktu: z.preprocess((v) => (v === '' ? null : v), zx.datetime().nullable().optional()),
  persetujuan: z.preprocess((v) => (v === '' ? null : v), z.enum(['SETUJU', 'DARURAT']).nullable().optional()),
  persetujuan_nama: zx.optStr(120),
  persetujuan_hubungan: zx.optStr(40),
});

const COLUMNS = Object.keys(schema.shape);
// Status awal rujukan KELUAR: DIBUAT (draf/belum dikirim) atau DIKIRIM (bawaan, perilaku lama).
const createSchema = schema.extend({ status: z.enum(['DIBUAT', 'DIKIRIM']).optional() });
/** Nilai kolom untuk SQL (JSON TTV diserialisasi). */
const nilaiKolom = (c, v) => (c === 'ttv_dirujuk' && v && typeof v === 'object' ? JSON.stringify(v) : v);

/**
 * Aturan rujukan keluar (PMK 47/2018 gawat darurat; PMK 290/2008 persetujuan).
 * Hanya isian yang dikirim yang diperiksa — rujukan lama / dari menu umum tetap bisa disimpan.
 */
function cekAturanKeluar(b) {
  if (b.arah !== 'KELUAR') return;
  const e = {};
  if (b.gawat_darurat && b.kondisi_stabil === false && !b.tindakan_stabilisasi) e.tindakan_stabilisasi = 'Pasien tidak stabil — catat tindakan stabilisasi sebelum/selama transport';
  if (b.gawat_darurat && b.status !== 'DIBUAT' && !b.kontak_tujuan_nama) e.kontak_tujuan_nama = 'Rujukan gawat darurat wajib dikonfirmasi ke faskes tujuan (nama petugas penerima)';
  if (b.persetujuan === 'SETUJU' && !b.persetujuan_nama) e.persetujuan_nama = 'Nama pasien/keluarga yang menyetujui wajib diisi';
  if (b.persetujuan === 'DARURAT' && !b.gawat_darurat) e.persetujuan = 'Rujukan tanpa persetujuan hanya untuk kondisi gawat darurat';
  if (b.tipe_bpjs === 'RUJUK_BALIK' && b.faskes_tipe && b.faskes_tipe !== 'FKTP') e.faskes_tipe = 'Rujuk balik ditujukan ke FKTP';
  if (b.tipe_bpjs === 'PARTIAL' && !b.sarana_tujuan) e.sarana_tujuan = 'Rujukan partial: sebutkan pemeriksaan/sarana yang dibutuhkan';
  if (b.tgl_rencana_kunjungan && b.tanggal_rujukan && b.tgl_rencana_kunjungan < String(b.tanggal_rujukan).slice(0, 10)) e.tgl_rencana_kunjungan = 'Rencana kunjungan tidak boleh sebelum tanggal rujukan';
  if (Object.keys(e).length) throw ValidationError(e);
}

const SELECT = `
  SELECT r.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.nik, p.no_bpjs, p.alamat AS pasien_alamat,
         k.no_registrasi, k.jenis AS kunjungan_jenis, k.no_sep, u.nama AS unit_nama,
         ${NAMA_NAKES_SQL('n')} AS dokter_nama, n.no_sip AS dokter_sip, i.nama AS diagnosa_nama
    FROM rujukan r
    JOIN pasien p ON p.id = r.pasien_id
    LEFT JOIN kunjungan k ON k.id = r.kunjungan_id
    LEFT JOIN unit u ON u.id = k.unit_id
    LEFT JOIN nakes n ON n.id = r.dokter_id
    LEFT JOIN icd10 i ON i.kode = r.diagnosa_kode`;

/** Cek konsistensi relasi (kunjungan milik pasien, ICD-10 ada). */
async function assertRelasi(b, conn) {
  if (b.kunjungan_id) {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [b.kunjungan_id], conn);
    if (!k) throw BadRequest('Kunjungan tidak ditemukan');
    if (b.pasien_id && k.pasien_id !== b.pasien_id) throw BadRequest('Kunjungan bukan milik pasien yang dipilih');
  }
  if (b.diagnosa_kode && !(await queryOne('SELECT kode FROM icd10 WHERE kode = ?', [b.diagnosa_kode], conn))) throw BadRequest('Kode ICD-10 tidak dikenal');
}

/** Peringatan bila RS sendiri sudah kompeten di kelompok yang dirujuk (dasar audit rujukan). */
async function peringatanKompetensi(b) {
  if (b.arah !== 'KELUAR' || b.alasan !== 'KOMPETENSI' || !b.kompetensi_kelompok) return null;
  const k = await queryOne(
    'SELECT tingkat, berlaku_sampai FROM kompetensi_layanan WHERE kelompok = ? AND aktif = 1 AND (berlaku_sampai IS NULL OR berlaku_sampai >= CURDATE())',
    [b.kompetensi_kelompok],
  );
  return k ? `RS ini tercatat kompeten tingkat ${k.tingkat} untuk "${b.kompetensi_kelompok}". Pastikan alasan rujukan (mis. tingkat kompetensi yang dibutuhkan lebih tinggi) tercatat di ringkasan klinis.` : null;
}

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('rujukan.lihat', 'rujukan.kelola');
const kelola = requirePermission('rujukan.kelola');
// SATUSEHAT Rujukan (N1-10) — dipasang sebelum /:id.
router.use('/satusehat', satusehatRouter);
// Rujuk ke RS lain dari kunjungan: draf klinis dari RME + nomor rujukan keluar BPJS (VClaim).
router.use(keluarRouter);

router.get('/', lihat, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'r.tanggal_rujukan', defaultDir: 'DESC' });
  const periode = parseRange(req.query.dari, req.query.sampai, { defaultDays: 30 });
  const where = ['r.deleted_at IS NULL', 'r.tanggal_rujukan >= ?', 'r.tanggal_rujukan < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [periode.dari, periode.sampai];
  for (const [q, col, allowed] of [
    ['arah', 'r.arah', ['KELUAR', 'MASUK']],
    ['status', 'r.status', Object.keys(STATUS_NEXT)],
    ['jenis', 'r.jenis', ['RUJUKAN', 'RUJUK_BALIK']],
    ['tipe_bpjs', 'r.tipe_bpjs', ['PENUH', 'PARTIAL', 'RUJUK_BALIK']],
    ['alasan', 'r.alasan', ALASAN],
  ]) {
    const v = String(req.query[q] ?? '').toUpperCase();
    if (v && allowed.includes(v)) {
      where.push(`${col} = ?`);
      params.push(v);
    }
  }
  if (req.query.gawat_darurat === '1') where.push('r.gawat_darurat = 1');
  if (req.query.bpjs === '1') where.push('r.no_rujukan_bpjs IS NOT NULL');
  if (req.query.kunjungan_id) {
    where.push('r.kunjungan_id = ?');
    params.push(Number(req.query.kunjungan_id));
  }
  if (paging.search) {
    where.push('(r.no_rujukan LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR r.faskes_nama LIKE ? OR r.no_rujukan_bpjs LIKE ?)');
    const s = likeParam(paging.search);
    params.push(s, likeParam(paging.search.toUpperCase()), s, s, s);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM rujukan r JOIN pasien p ON p.id = r.pasien_id ${w}`, params),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), periode });
});

router.get('/kompetensi-profil', requirePermission('rujukan.lihat', 'master.lihat'), async (_req, res) => {
  const [rows, settings] = await Promise.all([
    query(
      `SELECT k.*, CASE WHEN k.berlaku_sampai IS NULL THEN 'BERLAKU'
                        WHEN k.berlaku_sampai < CURDATE() THEN 'KEDALUWARSA'
                        WHEN k.berlaku_sampai < DATE_ADD(CURDATE(), INTERVAL 90 DAY) THEN 'SEGERA_BERAKHIR'
                        ELSE 'BERLAKU' END AS status_berlaku,
              (SELECT COUNT(*) FROM rujukan r WHERE r.kompetensi_kelompok = k.kelompok AND r.arah = 'KELUAR' AND r.deleted_at IS NULL
                  AND r.tanggal_rujukan >= DATE_SUB(CURDATE(), INTERVAL 1 YEAR)) AS rujukan_keluar_setahun
         FROM kompetensi_layanan k ORDER BY FIELD(k.tingkat,'PARIPURNA','UTAMA','MADYA','DASAR'), k.kelompok`,
    ),
    getAllSettings(),
  ]);
  const ringkas = { DASAR: 0, MADYA: 0, UTAMA: 0, PARIPURNA: 0 };
  for (const r of rows) if (r.aktif) ringkas[r.tingkat]++;
  // N2-19: kelas A–D kini = keterangan kelas tarif JKN di klasifikasi_rs (fallback nilai lama).
  return ok(res, { rumah_sakit: { nama: settings.rumah_sakit.nama, kode_rs: settings.rumah_sakit.kode_rs, kelas_transisi: labelKelasJkn(settings.klasifikasi_rs?.kelas_jkn) || settings.rumah_sakit.kelas }, ringkas, rows });
});

router.get('/:id', lihat, async (req, res) => {
  const row = await queryOne(`${SELECT} WHERE r.id = ? AND r.deleted_at IS NULL`, [paramId(req)]);
  if (!row) throw NotFound('Rujukan');
  await assertAksesPasien(req.user, row.pasien_id, { req, sumber: 'Rujukan' }); // KEAMANAN: pasien rahasia + log akses RM
  return ok(res, row);
});

router.post('/', kelola, validate({ body: createSchema }), async (req, res) => {
  const b = req.body;
  if (b.status === 'DIBUAT' && b.arah !== 'KELUAR') throw BadRequest('Status DIBUAT hanya untuk rujukan keluar');
  cekAturanKeluar(b);
  await assertAksesPasien(req.user, b.pasien_id, { req, aksi: 'TULIS', sumber: 'Rujukan' }); // KEAMANAN
  const out = await transaction(async (conn) => {
    await assertRelasi(b, conn);
    const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id], conn);
    if (!p) throw BadRequest('Pasien tidak ditemukan');
    const no = await nextDailyNo(conn, b.arah === 'KELUAR' ? 'RJK' : 'RJM');
    const cols = COLUMNS.filter((c) => b[c] !== undefined);
    const vals = cols.map((c) => nilaiKolom(c, b[c]));
    if (b.status) {
      cols.push('status');
      vals.push(b.status);
    }
    if (!b.tanggal_rujukan) {
      cols.push('tanggal_rujukan');
      vals.push(formatDateTime()); // waktu lokal RS (bukan UTC)
    }
    const r = await query(
      `INSERT INTO rujukan (no_rujukan, ${cols.join(', ')}, created_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)`,
      [no, ...vals, req.user.id],
      conn,
    );
    return { id: r.insertId, no_rujukan: no };
  });
  const peringatan = await peringatanKompetensi(b);
  await audit(req, { aksi: 'CREATE', entitas: 'rujukan', entitasId: out.id, data: { no: out.no_rujukan, arah: b.arah, faskes: b.faskes_nama } });
  return created(res, { ...(await queryOne(`${SELECT} WHERE r.id = ?`, [out.id])), peringatan });
});

router.patch('/:id', kelola, validate({ body: partialUpdate(schema.omit({ arah: true, pasien_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM rujukan WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!cur) throw NotFound('Rujukan');
  if (['SELESAI', 'BATAL', 'DITOLAK'].includes(cur.status)) throw Conflict(`Rujukan berstatus ${cur.status} tidak bisa diubah`);
  const b = { ...req.body, pasien_id: cur.pasien_id };
  // Aturan dicek atas gabungan data lama + perubahan (mis. hanya mengubah kondisi_stabil).
  const gab = { ...cur, ...req.body, arah: cur.arah };
  gab.gawat_darurat = Boolean(gab.gawat_darurat);
  if (req.body.kondisi_stabil === undefined) gab.kondisi_stabil = cur.kondisi_stabil === null ? null : Boolean(cur.kondisi_stabil);
  cekAturanKeluar(gab);
  await assertRelasi(b);
  const cols = Object.keys(req.body).filter((c) => req.body[c] !== undefined && COLUMNS.includes(c));
  if (cols.length) {
    await query(`UPDATE rujukan SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => nilaiKolom(c, req.body[c])), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'rujukan', entitasId: id, data: req.body });
  }
  return ok(res, await queryOne(`${SELECT} WHERE r.id = ?`, [id]));
});

router.post(
  '/:id/status',
  kelola,
  validate({ body: z.object({ status: z.enum(['DIKIRIM', 'DITUNDA', 'DITERIMA', 'DITOLAK', 'SELESAI', 'BATAL']), alasan: zx.optStr(255), stabilisasi: zx.optStr(2000) }) }),
  async (req, res) => {
    const id = paramId(req);
    const { status, alasan, stabilisasi } = req.body;
    if (['DITOLAK', 'BATAL', 'DITUNDA'].includes(status) && (!alasan || alasan.length < 3)) throw BadRequest('Alasan wajib diisi');
    if (status === 'DITUNDA' && (!stabilisasi || stabilisasi.length < 3)) throw BadRequest('Instruksi/kondisi stabilisasi wajib diisi saat menunda');
    const r = await transaction(async (conn) => {
      const cur = await queryOne('SELECT status, arah FROM rujukan WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
      if (!cur) throw NotFound('Rujukan');
      if (!STATUS_NEXT[cur.status].includes(status)) throw Conflict(`Status rujukan tidak bisa diubah dari ${cur.status} ke ${status}`);
      if (status === 'DITUNDA' && cur.arah !== 'MASUK') throw Conflict('Penundaan hanya untuk rujukan masuk');
      await query('UPDATE rujukan SET status = ?, alasan_status = ?, stabilisasi = ? WHERE id = ?', [status, alasan ?? null, status === 'DITUNDA' ? stabilisasi : null, id], conn);
      return { id, dari: cur.status, ke: status };
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'rujukan', entitasId: id, data: r });
    return ok(res, await queryOne(`${SELECT} WHERE r.id = ?`, [id]));
  },
);

export default { prefix: '/rujukan', router };
