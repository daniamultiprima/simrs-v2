/**
 * PPRA — PROGRAM PENGENDALIAN RESISTENSI ANTIMIKROBA (Permenkes 28/2021) — /api/v1/farmasi-klinis/ppra
 *
 *   GET    /permintaan?status=&q=&page=          daftar permintaan persetujuan antibiotik
 *   GET    /kunjungan/:kid                       permintaan & evaluasi satu kunjungan (panel resep RME)
 *   POST   /permintaan                           ajukan (dokter, ppra.ajukan) — opsi darurat (dosis awal)
 *   POST   /permintaan/:id/putuskan              { setuju, catatan, alternatif?, durasi_hari? } (Tim PPRA, ppra.setujui)
 *   POST   /permintaan/:id/batal                 { alasan } (peminta / ppra.kelola)
 *   GET    /evaluasi?dari=&sampai=               evaluasi kualitatif Gyssens
 *   POST   /evaluasi                             (ppra.evaluasi)
 *   GET    /laporan?dari=&sampai=&unit_id=       kuantitas DDD/100 hari rawat per antibiotik + AWaRe + Gyssens
 *
 * KEAMANAN: pemutus ≠ peminta (pemisahan tugas); akses kunjungan lewat kunjunganAkses (unit/rahasia/log).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { emitTo } from '../../realtime/socket.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { maskPribadi } from '../../core/mask.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { kebijakan } from './keselamatan.service.js';
import { GYSSENS } from './farmasi-klinis.rules.js';
import { laporanPpra } from './ppra.service.js';

export const ppraRouter = Router();

const LIHAT = ['ppra.lihat', 'ppra.ajukan', 'ppra.setujui', 'ppra.evaluasi', 'ppra.kelola'];

const SELECT = `
  SELECT pp.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi, k.no_registrasi, k.jenis AS kunjungan_jenis,
         u.nama AS unit_nama, b.kode AS barang_kode, b.nama AS barang_nama, b.kekuatan, b.atc_kode,
         ${NAMA_NAKES_SQL('n')} AS dokter_nama, pg1.nama AS diminta_nama, pg2.nama AS diputuskan_nama
    FROM ppra_permintaan pp
    JOIN pasien p ON p.id = pp.pasien_id
    JOIN kunjungan k ON k.id = pp.kunjungan_id
    JOIN unit u ON u.id = k.unit_id
    JOIN barang b ON b.id = pp.barang_id
    LEFT JOIN nakes n ON n.id = pp.dokter_id
    LEFT JOIN pengguna pg1 ON pg1.id = pp.diminta_oleh
    LEFT JOIN pengguna pg2 ON pg2.id = pp.diputuskan_oleh`;

// Room "unit:PPRA": pola room socket mensyaratkan "<awalan>:<kunci>" (room "ppra" polos tidak bisa diikuti
// klien sehingga notifikasi tidak pernah sampai). Isi hanya id & status — tanpa data pasien.
const notify = (row) => {
  emitTo('unit:PPRA', 'ppra:update', { id: row.id, status: row.status });
  if (row.kunjungan_id) emitTo(`kunjungan:${row.kunjungan_id}`, 'resep:update', { ppra: row.id });
};

ppraRouter.get('/permintaan', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { waktu: 'pp.created_at' }, defaultSort: 'pp.created_at', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const status = String(req.query.status ?? '');
  if (['MENUNGGU', 'DISETUJUI', 'DITOLAK', 'DIBATALKAN'].includes(status)) {
    where.push('pp.status = ?');
    params.push(status);
  }
  // Peresep tanpa izin lihat/putuskan hanya melihat permintaannya sendiri.
  if (!['ppra.lihat', 'ppra.setujui', 'ppra.evaluasi', 'ppra.kelola'].some((k) => hasPermission(req.user.izin, k))) {
    where.push('pp.diminta_oleh = ?');
    params.push(req.user.id);
  }
  if (paging.search) {
    where.push('(pp.no_permintaan LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR b.nama LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    query(`${SELECT} ${whereSql} ORDER BY (pp.status = 'MENUNGGU') DESC, pp.darurat DESC, ${paging.orderSql.replace('ORDER BY ', '')} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS n FROM ppra_permintaan pp JOIN pasien p ON p.id = pp.pasien_id JOIN barang b ON b.id = pp.barang_id ${whereSql}`, params),
  ]);
  return ok(res, maskPribadi(rows, req.user), pageMeta(paging, total.n));
});

ppraRouter.get('/kunjungan/:kid', requirePermission(...LIHAT, 'rme.lihat', 'farmasi.telaah'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const [permintaan, evaluasi] = await Promise.all([
    query(`${SELECT} WHERE pp.kunjungan_id = ? ORDER BY pp.id DESC`, [k.id]),
    query('SELECT e.*, b.nama AS barang_nama, pg.nama AS evaluator_nama FROM ppra_evaluasi e JOIN barang b ON b.id = e.barang_id LEFT JOIN pengguna pg ON pg.id = e.evaluator_id WHERE e.kunjungan_id = ? ORDER BY e.id DESC', [k.id]),
  ]);
  return ok(res, { permintaan, evaluasi, kebijakan: await kebijakan() });
});

const ajukanSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  barang_id: zx.id('Antibiotik wajib dipilih'),
  diagnosis_infeksi: zx.str(255, 'Diagnosis infeksi wajib diisi'),
  icd10_kode: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'Kode ICD-10 tidak valid').nullable().optional()),
  jenis_terapi: z.enum(['EMPIRIS', 'DEFINITIF', 'PROFILAKSIS'], { error: 'Jenis terapi wajib dipilih' }),
  kultur: z.enum(['BELUM_DIAMBIL', 'SUDAH_DIAMBIL', 'ADA_HASIL']).default('BELUM_DIAMBIL'),
  hasil_kultur: zx.optStr(500),
  dosis: zx.str(100, 'Dosis & frekuensi wajib diisi'),
  rute: zx.optStr(30),
  durasi_hari: zx.num(z.number().int().min(1, 'Minimal 1 hari').max(60, 'Maksimal 60 hari'), 'Lama terapi wajib diisi'),
  alasan: zx.str(500, 'Alasan klinis wajib diisi'),
  darurat: zx.bool().default(false),
});

ppraRouter.post('/permintaan', requirePermission('ppra.ajukan'), validate({ body: ajukanSchema }), async (req, res) => {
  const b = req.body;
  if (b.jenis_terapi === 'DEFINITIF' && (b.kultur !== 'ADA_HASIL' || !b.hasil_kultur)) throw ValidationError({ hasil_kultur: 'Terapi definitif wajib mencantumkan hasil kultur & kepekaan' });
  const k = await kunjunganAkses(req, b.kunjungan_id, 'TULIS');
  const kbj = await kebijakan();
  if (b.darurat && !kbj.ppra_darurat_izinkan) throw ValidationError({ darurat: 'Kebijakan RS tidak mengizinkan pemberian darurat sebelum persetujuan PPRA' });
  const row = await transaction(async (conn) => {
    const obat = await queryOne("SELECT id, nama, aware FROM barang WHERE id = ? AND deleted_at IS NULL AND jenis = 'OBAT'", [b.barang_id], conn);
    if (!obat) throw ValidationError({ barang_id: 'Obat tidak ditemukan' });
    if (!obat.aware) throw ValidationError({ barang_id: 'Obat ini belum dikategorikan AWaRe (bukan antibiotik terdaftar PPRA)' });
    const ada = await queryOne("SELECT no_permintaan FROM ppra_permintaan WHERE kunjungan_id = ? AND barang_id = ? AND status = 'MENUNGGU' FOR UPDATE", [k.id, obat.id], conn);
    if (ada) throw Conflict(`Permintaan ${ada.no_permintaan} untuk antibiotik ini masih menunggu keputusan`);
    const no = await nextDailyNo(conn, 'PPRA');
    const r = await query(
      `INSERT INTO ppra_permintaan (no_permintaan, kunjungan_id, pasien_id, barang_id, aware, dokter_id, diminta_oleh, diagnosis_infeksi, icd10_kode, jenis_terapi,
         kultur, hasil_kultur, dosis, rute, durasi_hari, alasan, darurat)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, k.id, k.pasien_id, obat.id, obat.aware, req.user.nakesId ?? k.dokter_id ?? null, req.user.id, b.diagnosis_infeksi, b.icd10_kode ?? null, b.jenis_terapi,
        b.kultur, b.hasil_kultur ?? null, b.dosis, b.rute ?? null, b.durasi_hari, b.alasan, b.darurat ? 1 : 0],
      conn,
    );
    return queryOne(`${SELECT} WHERE pp.id = ?`, [r.insertId], conn);
  });
  await audit(req, { aksi: 'CREATE', entitas: 'ppra_permintaan', entitasId: row.id, data: { ...b } });
  notify(row);
  return created(res, row);
});

ppraRouter.post(
  '/permintaan/:id/putuskan',
  requirePermission('ppra.setujui'),
  validate({ body: z.object({ setuju: zx.bool(), catatan: zx.optStr(500), alternatif: zx.optStr(255), durasi_hari: zx.optNum(z.number().int().min(1).max(60)) }) }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    if (!b.setuju && !b.catatan) throw ValidationError({ catatan: 'Alasan penolakan wajib diisi' });
    const row = await transaction(async (conn) => {
      const p = await queryOne('SELECT * FROM ppra_permintaan WHERE id = ? FOR UPDATE', [id], conn);
      if (!p) throw NotFound('Permintaan PPRA');
      if (p.status !== 'MENUNGGU') throw Conflict(`Permintaan sudah ${p.status.toLowerCase()}`);
      // Pemisahan tugas: peminta tidak boleh memutuskan permintaannya sendiri.
      if (Number(p.diminta_oleh) === Number(req.user.id)) throw Forbidden('Permintaan tidak boleh diputuskan oleh pengaju sendiri');
      const durasi = b.durasi_hari ?? p.durasi_hari;
      await query(
        `UPDATE ppra_permintaan SET status = ?, diputuskan_oleh = ?, diputuskan_at = NOW(), catatan_keputusan = ?, alternatif = ?,
                durasi_hari = ?, berlaku_sampai = IF(? = 'DISETUJUI', DATE_ADD(NOW(), INTERVAL ? DAY), NULL) WHERE id = ?`,
        [b.setuju ? 'DISETUJUI' : 'DITOLAK', req.user.id, b.catatan ?? null, b.alternatif ?? null, durasi, b.setuju ? 'DISETUJUI' : 'DITOLAK', durasi, id],
        conn,
      );
      return queryOne(`${SELECT} WHERE pp.id = ?`, [id], conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'ppra_permintaan', entitasId: id, data: { status: row.status, catatan: b.catatan ?? null } });
    notify(row);
    return ok(res, row);
  },
);

ppraRouter.post('/permintaan/:id/batal', requirePermission('ppra.ajukan', 'ppra.kelola'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  const row = await transaction(async (conn) => {
    const p = await queryOne('SELECT * FROM ppra_permintaan WHERE id = ? FOR UPDATE', [id], conn);
    if (!p) throw NotFound('Permintaan PPRA');
    if (p.status !== 'MENUNGGU') throw Conflict('Hanya permintaan yang menunggu yang dapat dibatalkan');
    if (Number(p.diminta_oleh) !== Number(req.user.id) && !hasPermission(req.user.izin, 'ppra.kelola')) throw Forbidden('Hanya pengaju yang dapat membatalkan');
    await query("UPDATE ppra_permintaan SET status = 'DIBATALKAN', catatan_keputusan = ? WHERE id = ?", [`[BATAL] ${req.body.alasan}`, id], conn);
    return queryOne(`${SELECT} WHERE pp.id = ?`, [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'ppra_permintaan', entitasId: id, data: { status: 'DIBATALKAN', alasan: req.body.alasan } });
  notify(row);
  return ok(res, row);
});

// ---- Evaluasi kualitatif (Gyssens) --------------------------------------------------
ppraRouter.get('/evaluasi', requirePermission('ppra.lihat', 'ppra.evaluasi', 'ppra.kelola', 'prognas.lihat'), async (req, res) => {
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dari)) ? String(req.query.dari) : formatDate(new Date(Date.now() - 30 * 86_400_000));
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.sampai)) ? String(req.query.sampai) : formatDate();
  const rows = await query(
    `SELECT e.*, b.nama AS barang_nama, b.aware, p.no_rm, p.nama AS pasien_nama, k.no_registrasi, pg.nama AS evaluator_nama
       FROM ppra_evaluasi e JOIN barang b ON b.id = e.barang_id JOIN kunjungan k ON k.id = e.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN pengguna pg ON pg.id = e.evaluator_id
      WHERE e.tanggal BETWEEN ? AND ? ORDER BY e.tanggal DESC, e.id DESC LIMIT 1000`,
    [dari, sampai],
  );
  return ok(res, maskPribadi(rows, req.user), { kategori: GYSSENS });
});

ppraRouter.post(
  '/evaluasi',
  requirePermission('ppra.evaluasi'),
  validate({
    body: z.object({
      kunjungan_id: zx.id('Kunjungan wajib dipilih'),
      barang_id: zx.id('Antibiotik wajib dipilih'),
      permintaan_id: zx.optId(),
      kategori: z.enum(Object.keys(GYSSENS), { error: 'Kategori Gyssens wajib dipilih' }),
      catatan: zx.optStr(500),
      tanggal: zx.dateLalu('Tanggal evaluasi wajib diisi'),
    }),
  }),
  async (req, res) => {
    const b = req.body;
    const k = await kunjunganAkses(req, b.kunjungan_id, 'BACA');
    const dipakai = await queryOne(
      "SELECT 1 AS ada FROM resep r JOIN resep_item ri ON ri.resep_id = r.id WHERE r.kunjungan_id = ? AND ri.barang_id = ? AND r.status <> 'BATAL' LIMIT 1",
      [k.id, b.barang_id],
    );
    if (!dipakai) throw BadRequest('Antibiotik ini tidak pernah diresepkan pada kunjungan tersebut');
    if (b.permintaan_id) {
      const p = await queryOne('SELECT id FROM ppra_permintaan WHERE id = ? AND kunjungan_id = ? AND barang_id = ?', [b.permintaan_id, k.id, b.barang_id]);
      if (!p) throw ValidationError({ permintaan_id: 'Permintaan PPRA tidak sesuai kunjungan/obat' });
    }
    const r = await query(
      'INSERT INTO ppra_evaluasi (kunjungan_id, barang_id, permintaan_id, kategori, catatan, evaluator_id, tanggal) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [k.id, b.barang_id, b.permintaan_id ?? null, b.kategori, b.catatan ?? null, req.user.id, b.tanggal],
    );
    await audit(req, { aksi: 'CREATE', entitas: 'ppra_evaluasi', entitasId: r.insertId, data: b });
    return created(res, await queryOne('SELECT * FROM ppra_evaluasi WHERE id = ?', [r.insertId]));
  },
);

// ---- Laporan kuantitatif & kualitatif ---------------------------------------------------
ppraRouter.get('/laporan', requirePermission('ppra.lihat', 'ppra.kelola', 'prognas.lihat'), async (req, res) => {
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dari)) ? String(req.query.dari) : `${formatDate().slice(0, 7)}-01`;
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.sampai)) ? String(req.query.sampai) : formatDate();
  if (sampai < dari) throw ValidationError({ sampai: 'Tanggal akhir sebelum tanggal awal' });
  if ((new Date(sampai) - new Date(dari)) / 86_400_000 > 366) throw ValidationError({ sampai: 'Rentang maksimal 1 tahun' });
  const unitId = Number(req.query.unit_id) || null;
  return ok(res, { ...(await laporanPpra({ dari, sampai, unitId })), dibuat: formatDateTime() });
});
