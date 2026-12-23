/**
 * PPI (Pencegahan & Pengendalian Infeksi) — /api/v1/ppi
 *
 *   GET  /sensus?dari=&sampai=&unit_id=     PUT /sensus (upsert per tanggal & ruangan)
 *   GET  /sensus/saran?unit_id=&tanggal=     jumlah pasien RI aktif (bantu isi sensus)
 *   GET  /kejadian   POST /kejadian   DELETE /kejadian/:id  { alasan }
 *   GET  /audit      POST /audit      DELETE /audit/:id
 *   GET  /rekap?dari=&sampai=&unit_id=       laju HAIs & kepatuhan
 *
 * Rumus (surveilans HAIs):
 *   ISK  = kasus ISK / hari-kateter urin × 1000
 *   IADP = kasus IADP / hari-CVL × 1000
 *   VAP  = kasus VAP / hari-ventilator × 1000
 *   Phlebitis = kasus phlebitis / hari-infus perifer × 1000
 *   IDO  = kasus IDO / jumlah pasien pasca operasi × 100 (%)
 *   Kepatuhan kebersihan tangan / APD = patuh / peluang × 100 (%) → sumber INM 1 & 2
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';

const router = Router();
router.use(requireAuth);
/** unit_id dari query: bilangan bulat positif, selain itu 400 (bukan NaN ke SQL → 500 "Unknown column NaN"). */
const idUnit = (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw BadRequest('Unit tidak valid');
  return n;
};

// Harus tanggal kalender yang ada: 2026-02-31 lolos regex tetapi membuat MySQL melempar 500 "Incorrect DATETIME value".
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** Rentang tanggal dari query (default bulan berjalan), dibatasi maks 366 hari. */
function rentang(q) {
  const today = formatDate();
  const dari = isDate(q.dari) ? String(q.dari) : `${today.slice(0, 7)}-01`;
  const sampai = isDate(q.sampai) ? String(q.sampai) : today;
  if (dari > sampai) throw BadRequest('Tanggal awal melebihi tanggal akhir');
  if ((new Date(sampai) - new Date(dari)) / 86_400_000 > 366) throw BadRequest('Rentang maksimal 366 hari');
  return { dari, sampai };
}

/** Laju per 1000 hari-alat (atau per 100 untuk IDO). Pembagi 0 → null (bukan 0). */
export const laju = (kasus, hari, per = 1000) => (Number(hari) > 0 ? Math.round((Number(kasus) / Number(hari)) * per * 100) / 100 : null);

// ---- Sensus harian --------------------------------------------------------------
const sensusSchema = z
  .object({
    tanggal: zx.date(),
    unit_id: zx.id('Ruangan wajib dipilih'),
    jumlah_pasien: zx.num(z.number().int().min(0).max(1000)),
    kateter_urin: zx.num(z.number().int().min(0)).default(0),
    cvl: zx.num(z.number().int().min(0)).default(0),
    ventilator: zx.num(z.number().int().min(0)).default(0),
    infus_perifer: zx.num(z.number().int().min(0)).default(0),
    pasca_operasi: zx.num(z.number().int().min(0)).default(0),
  })
  .refine((d) => ['kateter_urin', 'cvl', 'ventilator', 'infus_perifer', 'pasca_operasi'].every((k) => d[k] <= d.jumlah_pasien), {
    message: 'Jumlah pasien terpasang alat tidak boleh melebihi jumlah pasien',
    path: ['jumlah_pasien'],
  });

router.get('/sensus', requirePermission('ppi.lihat'), async (req, res) => {
  const { dari, sampai } = rentang(req.query);
  const p = [dari, sampai];
  let w = '';
  if (req.query.unit_id) {
    w = ' AND s.unit_id = ?';
    p.push(idUnit(req.query.unit_id));
  }
  ok(res, await query(`SELECT s.*, u.nama AS unit_nama FROM ppi_sensus s JOIN unit u ON u.id = s.unit_id WHERE s.tanggal BETWEEN ? AND ?${w} ORDER BY s.tanggal DESC, u.nama`, p));
});

router.get('/sensus/saran', requirePermission('ppi.input'), async (req, res) => {
  const tanggal = isDate(req.query.tanggal) ? String(req.query.tanggal) : formatDate();
  const unitId = Number(req.query.unit_id);
  if (!Number.isSafeInteger(unitId) || unitId <= 0) throw BadRequest('Ruangan wajib dipilih');
  const r = await queryOne(
    `SELECT COUNT(*) n FROM kunjungan WHERE jenis = 'RI' AND unit_id = ? AND waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY)
       AND status <> 'BATAL' AND (waktu_selesai IS NULL OR waktu_selesai >= ?)`,
    [unitId, tanggal, tanggal],
  );
  ok(res, { jumlah_pasien: Number(r.n) });
});

router.put('/sensus', requirePermission('ppi.input'), validate({ body: sensusSchema }), async (req, res) => {
  const b = req.body;
  if (b.tanggal > formatDate()) throw BadRequest('Tanggal sensus tidak boleh di masa depan');
  await query(
    `INSERT INTO ppi_sensus (tanggal, unit_id, jumlah_pasien, kateter_urin, cvl, ventilator, infus_perifer, pasca_operasi, petugas_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE jumlah_pasien = VALUES(jumlah_pasien), kateter_urin = VALUES(kateter_urin), cvl = VALUES(cvl), ventilator = VALUES(ventilator),
       infus_perifer = VALUES(infus_perifer), pasca_operasi = VALUES(pasca_operasi), petugas_id = VALUES(petugas_id)`,
    [b.tanggal, b.unit_id, b.jumlah_pasien, b.kateter_urin, b.cvl, b.ventilator, b.infus_perifer, b.pasca_operasi, req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'ppi_sensus', entitasId: `${b.tanggal}:${b.unit_id}`, data: b });
  ok(res, b);
});

// ---- Kejadian HAIs -----------------------------------------------------------------
const kejadianSchema = z.object({
  tanggal: zx.date(),
  unit_id: zx.id('Ruangan wajib dipilih'),
  jenis: z.enum(['ISK', 'IADP', 'VAP', 'IDO', 'PHLEBITIS', 'HAP', 'DEKUBITUS']),
  pasien_id: zx.optId(),
  kunjungan_id: zx.optId(),
  hasil_kultur: zx.optStr(255),
  keterangan: zx.optStr(255),
});

router.get('/kejadian', requirePermission('ppi.lihat'), async (req, res) => {
  const { dari, sampai } = rentang(req.query);
  const p = [dari, sampai];
  let w = '';
  if (req.query.unit_id) {
    w += ' AND k.unit_id = ?';
    p.push(idUnit(req.query.unit_id));
  }
  if (req.query.jenis) {
    w += ' AND k.jenis = ?';
    p.push(String(req.query.jenis));
  }
  ok(res, await query(
    `SELECT k.*, u.nama AS unit_nama, ps.no_rm, ps.nama AS pasien_nama FROM ppi_kejadian k JOIN unit u ON u.id = k.unit_id LEFT JOIN pasien ps ON ps.id = k.pasien_id
      WHERE k.deleted_at IS NULL AND k.tanggal BETWEEN ? AND ?${w} ORDER BY k.tanggal DESC LIMIT 500`,
    p,
  ));
});

router.post('/kejadian', requirePermission('ppi.input'), validate({ body: kejadianSchema }), async (req, res) => {
  const b = req.body;
  if (b.tanggal > formatDate()) throw BadRequest('Tanggal kejadian tidak boleh di masa depan');
  if (b.kunjungan_id) {
    // Kunjungan menentukan pasien — tolak pasangan pasien/kunjungan yang tidak cocok.
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [b.kunjungan_id]);
    if (!k) throw NotFound('Kunjungan');
    if (b.pasien_id && Number(b.pasien_id) !== Number(k.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien yang dipilih');
    b.pasien_id = k.pasien_id;
  } else if (b.pasien_id && !(await queryOne('SELECT id FROM pasien WHERE id = ?', [b.pasien_id]))) {
    throw NotFound('Pasien');
  }
  const r = await query(
    'INSERT INTO ppi_kejadian (tanggal, unit_id, jenis, pasien_id, kunjungan_id, hasil_kultur, keterangan, petugas_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [b.tanggal, b.unit_id, b.jenis, b.pasien_id ?? null, b.kunjungan_id ?? null, b.hasil_kultur ?? null, b.keterangan ?? null, req.user.nakesId ?? null, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'ppi_kejadian', entitasId: r.insertId, data: { jenis: b.jenis, unit_id: b.unit_id } });
  created(res, await queryOne('SELECT * FROM ppi_kejadian WHERE id = ?', [r.insertId]));
});

router.delete('/kejadian/:id', requirePermission('ppi.input'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const r = await query("UPDATE ppi_kejadian SET deleted_at = NOW(), keterangan = LEFT(CONCAT(COALESCE(keterangan,''), ' [HAPUS: ', ?, ']'), 255) WHERE id = ? AND deleted_at IS NULL", [req.body.alasan, id]);
  if (!r.affectedRows) throw NotFound('Kejadian');
  await audit(req, { aksi: 'DELETE', entitas: 'ppi_kejadian', entitasId: id, data: { alasan: req.body.alasan } });
  ok(res, { id });
});

// ---- Audit kepatuhan -------------------------------------------------------------
const auditSchema = z
  .object({
    tanggal: zx.date(),
    unit_id: zx.id('Ruangan wajib dipilih'),
    jenis: z.enum(['KEBERSIHAN_TANGAN', 'APD']),
    profesi: z.enum(['DOKTER', 'PERAWAT', 'BIDAN', 'ANALIS', 'RADIOGRAFER', 'FARMASI', 'GIZI', 'CLEANING', 'LAINNYA']),
    peluang: zx.num(z.number().int().min(1, 'Minimal 1 peluang').max(10_000)),
    patuh: zx.num(z.number().int().min(0)),
    detail: z.record(z.string().max(40), z.object({ peluang: zx.num(z.number().int().min(0)), patuh: zx.num(z.number().int().min(0)) })).nullable().optional(),
  })
  .refine((d) => d.patuh <= d.peluang, { message: 'Jumlah patuh tidak boleh melebihi peluang', path: ['patuh'] });

router.get('/audit', requirePermission('ppi.lihat'), async (req, res) => {
  const { dari, sampai } = rentang(req.query);
  const p = [dari, sampai];
  let w = '';
  if (req.query.jenis) {
    w += ' AND a.jenis = ?';
    p.push(String(req.query.jenis));
  }
  if (req.query.unit_id) {
    w += ' AND a.unit_id = ?';
    p.push(idUnit(req.query.unit_id));
  }
  ok(res, await query(`SELECT a.*, u.nama AS unit_nama FROM ppi_audit a JOIN unit u ON u.id = a.unit_id WHERE a.deleted_at IS NULL AND a.tanggal BETWEEN ? AND ?${w} ORDER BY a.tanggal DESC LIMIT 500`, p));
});

router.post('/audit', requirePermission('ppi.input'), validate({ body: auditSchema }), async (req, res) => {
  const b = req.body;
  if (b.tanggal > formatDate()) throw BadRequest('Tanggal audit tidak boleh di masa depan');
  if (b.detail && Object.values(b.detail).some((d) => d.patuh > d.peluang)) throw BadRequest('Rincian: jumlah patuh tidak boleh melebihi peluang');
  const r = await query('INSERT INTO ppi_audit (tanggal, unit_id, jenis, profesi, peluang, patuh, detail, auditor_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    b.tanggal, b.unit_id, b.jenis, b.profesi, b.peluang, b.patuh, b.detail ? JSON.stringify(b.detail) : null, req.user.id,
  ]);
  await audit(req, { aksi: 'CREATE', entitas: 'ppi_audit', entitasId: r.insertId, data: b });
  created(res, await queryOne('SELECT * FROM ppi_audit WHERE id = ?', [r.insertId]));
});

router.delete('/audit/:id', requirePermission('ppi.input'), async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE ppi_audit SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Audit');
  await audit(req, { aksi: 'DELETE', entitas: 'ppi_audit', entitasId: id });
  ok(res, { id });
});

// ---- Rekap ---------------------------------------------------------------------------
router.get('/rekap', requirePermission('ppi.lihat'), async (req, res) => {
  const { dari, sampai } = rentang(req.query);
  const p = [dari, sampai];
  let w = '';
  if (req.query.unit_id) {
    w = ' AND unit_id = ?';
    p.push(idUnit(req.query.unit_id));
  }
  const [hari, kasus, kepatuhan] = await Promise.all([
    queryOne(`SELECT COALESCE(SUM(jumlah_pasien),0) pasien, COALESCE(SUM(kateter_urin),0) kateter, COALESCE(SUM(cvl),0) cvl, COALESCE(SUM(ventilator),0) ventilator,
                     COALESCE(SUM(infus_perifer),0) infus, COALESCE(SUM(pasca_operasi),0) operasi FROM ppi_sensus WHERE tanggal BETWEEN ? AND ?${w}`, p),
    query(`SELECT jenis, COUNT(*) n FROM ppi_kejadian WHERE deleted_at IS NULL AND tanggal BETWEEN ? AND ?${w} GROUP BY jenis`, p),
    query(`SELECT jenis, profesi, SUM(peluang) peluang, SUM(patuh) patuh FROM ppi_audit WHERE deleted_at IS NULL AND tanggal BETWEEN ? AND ?${w} GROUP BY jenis, profesi`, p),
  ]);
  const k = (j) => Number(kasus.find((x) => x.jenis === j)?.n ?? 0);
  const kp = (jenis) => {
    const rows = kepatuhan.filter((x) => x.jenis === jenis);
    const peluang = rows.reduce((s, r) => s + Number(r.peluang), 0);
    const patuh = rows.reduce((s, r) => s + Number(r.patuh), 0);
    return { peluang, patuh, persen: laju(patuh, peluang, 100), per_profesi: rows.map((r) => ({ profesi: r.profesi, peluang: Number(r.peluang), patuh: Number(r.patuh), persen: laju(r.patuh, r.peluang, 100) })) };
  };
  ok(res, {
    dari,
    sampai,
    hari_alat: { pasien: Number(hari.pasien), kateter_urin: Number(hari.kateter), cvl: Number(hari.cvl), ventilator: Number(hari.ventilator), infus_perifer: Number(hari.infus), pasca_operasi: Number(hari.operasi) },
    laju: {
      ISK: { kasus: k('ISK'), penyebut: Number(hari.kateter), nilai: laju(k('ISK'), hari.kateter), satuan: '‰ hari-kateter' },
      IADP: { kasus: k('IADP'), penyebut: Number(hari.cvl), nilai: laju(k('IADP'), hari.cvl), satuan: '‰ hari-CVL' },
      VAP: { kasus: k('VAP'), penyebut: Number(hari.ventilator), nilai: laju(k('VAP'), hari.ventilator), satuan: '‰ hari-ventilator' },
      PHLEBITIS: { kasus: k('PHLEBITIS'), penyebut: Number(hari.infus), nilai: laju(k('PHLEBITIS'), hari.infus), satuan: '‰ hari-infus' },
      IDO: { kasus: k('IDO'), penyebut: Number(hari.operasi), nilai: laju(k('IDO'), hari.operasi, 100), satuan: '% pasien operasi' },
    },
    kebersihan_tangan: kp('KEBERSIHAN_TANGAN'),
    apd: kp('APD'),
  });
});

export default { prefix: '/ppi', router };
