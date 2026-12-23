/**
 * KONSULTASI ANTAR DOKTER / POLI — /api/v1/konsul
 * (pengganti "konsul" & "jawaban konsul" v1)
 *
 *   POST   /                          { kunjungan_id, ke_nakes_id?, ke_unit_id?, jenis, urgensi, pertanyaan, ringkasan_klinis? }
 *   GET    /kunjungan/:kid             konsul milik kunjungan (timeline RME)
 *   GET    /inbox?kotak=masuk|terkirim&status=&q=   kotak masuk dokter
 *   GET    /:id                        detail
 *   POST   /:id/baca                   tandai dibaca
 *   POST   /:id/jawab                  { temuan, saran, rekomendasi }
 *   POST   /:id/batal                  { alasan } — oleh peminta, sebelum dijawab
 *
 * Notifikasi realtime ke dokter tujuan (room "unit:nakes-<id>") & unit tujuan.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { nextDailyNo } from '../../core/numbering.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kunjunganAkses, nakesPelaku, isSuperUser } from '../klinis-common/akses.js';
import { maskPribadi } from '../../core/mask.js';
import { kirimNotifStaf, labelPasien } from '../notif-staf/notif-staf.service.js';

const router = Router();
router.use(requireAuth);

const SELECT = `
  SELECT ks.*, k.no_registrasi, k.jenis AS kunjungan_jenis, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir,
         ${NAMA_NAKES_SQL('nd')} AS dari_nama, ud.nama AS dari_unit_nama,
         ${NAMA_NAKES_SQL('nk')} AS ke_nama, uk.nama AS ke_unit_nama, ${NAMA_NAKES_SQL('nj')} AS penjawab_nama
    FROM konsul ks
    JOIN kunjungan k ON k.id = ks.kunjungan_id
    JOIN pasien p ON p.id = k.pasien_id
    JOIN nakes nd ON nd.id = ks.dari_nakes_id
    JOIN unit ud ON ud.id = ks.dari_unit_id
    LEFT JOIN nakes nk ON nk.id = ks.ke_nakes_id
    LEFT JOIN unit uk ON uk.id = ks.ke_unit_id
    LEFT JOIN nakes nj ON nj.id = ks.dijawab_oleh`;

function kabari(ks, event) {
  const payload = { id: ks.id, no_konsul: ks.no_konsul, status: ks.status, urgensi: ks.urgensi };
  if (ks.ke_nakes_id) emitTo(`unit:nakes-${ks.ke_nakes_id}`, event, payload);
  if (ks.ke_unit_id) emitTo(`unit:${ks.ke_unit_id}`, event, payload);
  emitTo(`unit:nakes-${ks.dari_nakes_id}`, event, payload);
  emitTo(`kunjungan:${ks.kunjungan_id}`, 'rme:update', { kunjunganId: ks.kunjungan_id, tipe: 'konsul' });
}

/**
 * Lonceng notifikasi staf (modules/notif-staf): konsul MASUK → dokter tujuan (atau dokter berjadwal di
 * unit tujuan); konsul DIJAWAB → dokter peminta. Tidak pernah menggagalkan alur konsul.
 */
async function notifKonsul(ks, jenis, pelakuId) {
  try {
    const p = await queryOne('SELECT p.nama AS pasien_nama, p.no_rm, p.is_rahasia FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?', [ks.kunjungan_id]);
    const dasar = { tautan: '/konsul', entitas: 'konsul', entitasId: ks.id, kecualiPenggunaId: pelakuId };
    if (jenis === 'baru') {
      let nakesIds = ks.ke_nakes_id ? [ks.ke_nakes_id] : [];
      if (!nakesIds.length && ks.ke_unit_id) {
        nakesIds = (await query('SELECT DISTINCT nakes_id FROM jadwal_dokter WHERE unit_id = ? AND aktif = 1 LIMIT 50', [ks.ke_unit_id])).map((r) => r.nakes_id);
      }
      await kirimNotifStaf({
        ...dasar,
        jenis: 'KONSUL_MASUK',
        tingkat: ks.urgensi === 'CITO' ? 'PENTING' : 'INFO',
        judul: `Konsul masuk${ks.urgensi === 'CITO' ? ' (CITO)' : ''} — ${ks.no_konsul}`,
        pesan: labelPasien(p),
        nakesIds,
        kunci: `konsul:${ks.id}:baru`,
      });
    } else {
      await kirimNotifStaf({ ...dasar, jenis: 'KONSUL_DIJAWAB', judul: `Konsul dijawab — ${ks.no_konsul}`, pesan: labelPasien(p), nakesIds: [ks.dari_nakes_id], kunci: `konsul:${ks.id}:jawab` });
    }
  } catch (err) {
    console.error('[konsul] notifikasi staf gagal:', err.message);
  }
}

/** Apakah dokter ini tujuan konsul (langsung, atau dokter yang praktik di unit tujuan). */
async function isTujuan(user, ks) {
  if (isSuperUser(user)) return true;
  if (!user.nakesId) return false;
  if (ks.ke_nakes_id) return Number(ks.ke_nakes_id) === Number(user.nakesId);
  if (ks.ke_unit_id) {
    const [j] = await query('SELECT 1 AS ada FROM jadwal_dokter WHERE nakes_id = ? AND unit_id = ? AND aktif = 1 LIMIT 1', [user.nakesId, ks.ke_unit_id]);
    const unitUser = Array.isArray(user.unitIds) && user.unitIds.map(Number).includes(Number(ks.ke_unit_id));
    return Boolean(j) || unitUser;
  }
  return false;
}

const buatSchema = z
  .object({
    kunjungan_id: zx.id(),
    ke_nakes_id: zx.optId(),
    ke_unit_id: zx.optId(),
    dari_nakes_id: zx.optId(),
    jenis: z.enum(['KONSUL', 'RAWAT_BERSAMA', 'ALIH_RAWAT']).default('KONSUL'),
    urgensi: z.enum(['BIASA', 'CITO']).default('BIASA'),
    pertanyaan: zx.str(3000, 'Pertanyaan / alasan konsul wajib diisi'),
    ringkasan_klinis: zx.optStr(3000),
  })
  .refine((d) => d.ke_nakes_id || d.ke_unit_id, { path: ['ke_nakes_id'], message: 'Pilih dokter atau poli/unit tujuan' });

router.post('/', requirePermission('konsul.minta'), validate({ body: buatSchema }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, b.kunjungan_id, 'TULIS', conn);
    const dari = nakesPelaku(req, b.dari_nakes_id, 'Dokter peminta');
    if (b.ke_nakes_id && Number(b.ke_nakes_id) === dari) throw ValidationError({ ke_nakes_id: 'Tidak dapat konsul ke diri sendiri' });
    // Tujuan harus valid: dokter aktif / unit pelayanan aktif (sebelumnya id sembarang → error FK 500
    // atau konsul "nyasar" ke perawat yang tidak bisa menjawab).
    if (b.ke_nakes_id) {
      const ke = await queryOne("SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [b.ke_nakes_id], conn);
      if (!ke) throw ValidationError({ ke_nakes_id: 'Dokter tujuan tidak ditemukan / tidak aktif' });
    }
    if (b.ke_unit_id) {
      const ku = await queryOne('SELECT id FROM unit WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [b.ke_unit_id], conn);
      if (!ku) throw ValidationError({ ke_unit_id: 'Poli / unit tujuan tidak ditemukan' });
    }
    const no = await nextDailyNo(conn, 'KSL');
    const r = await query(
      `INSERT INTO konsul (no_konsul, kunjungan_id, dari_nakes_id, dari_unit_id, ke_nakes_id, ke_unit_id, jenis, urgensi, pertanyaan, ringkasan_klinis, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, k.id, dari, k.unit_id, b.ke_nakes_id ?? null, b.ke_unit_id ?? null, b.jenis, b.urgensi, b.pertanyaan, b.ringkasan_klinis ?? null, req.user.id],
      conn,
    );
    return queryOne('SELECT * FROM konsul WHERE id = ?', [r.insertId], conn);
  });
  kabari(out, 'konsul:baru');
  void notifKonsul(out, 'baru', req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'konsul', entitasId: out.id, data: { no: out.no_konsul, ke: b.ke_nakes_id ?? b.ke_unit_id } });
  return created(res, out);
});

router.get('/kunjungan/:kid', requirePermission('rme.lihat', 'konsul.minta', 'konsul.jawab'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  return ok(res, maskPribadi(await query(`${SELECT} WHERE ks.kunjungan_id = ? ORDER BY ks.created_at DESC`, [k.id]), req.user));
});

router.get('/inbox', requirePermission('konsul.jawab', 'konsul.minta'), async (req, res) => {
  const kotak = req.query.kotak === 'terkirim' ? 'terkirim' : 'masuk';
  const where = [];
  const params = [];
  const nakesId = req.user.nakesId;
  if (kotak === 'terkirim') {
    if (!nakesId && !isSuperUser(req.user)) return ok(res, []);
    if (nakesId) {
      where.push('ks.dari_nakes_id = ?');
      params.push(nakesId);
    }
  } else if (!isSuperUser(req.user)) {
    if (!nakesId) return ok(res, []);
    // Ditujukan langsung ke saya, ATAU ke unit tempat saya praktik / ditugaskan (tanpa dokter spesifik).
    const unitIds = new Set((Array.isArray(req.user.unitIds) ? req.user.unitIds : []).map(Number));
    for (const r of await query('SELECT DISTINCT unit_id FROM jadwal_dokter WHERE nakes_id = ? AND aktif = 1', [nakesId])) unitIds.add(Number(r.unit_id));
    where.push(`(ks.ke_nakes_id = ? ${unitIds.size ? 'OR (ks.ke_nakes_id IS NULL AND ks.ke_unit_id IN (?))' : ''})`);
    params.push(nakesId);
    if (unitIds.size) params.push([...unitIds]);
  }
  const status = String(req.query.status ?? '');
  if (['DIMINTA', 'DIBACA', 'DIJAWAB', 'BATAL'].includes(status)) {
    where.push('ks.status = ?');
    params.push(status);
  } else if (status === 'AKTIF') where.push("ks.status IN ('DIMINTA','DIBACA')");
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR ks.no_konsul LIKE ?)');
    params.push(likeParam(q.toUpperCase()), likeParam(q), likeParam(q));
  }
  const rows = await query(
    `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY (ks.status IN ('DIMINTA','DIBACA')) DESC, (ks.urgensi = 'CITO') DESC, ks.created_at DESC LIMIT 200`,
    params,
  );
  return ok(res, maskPribadi(rows, req.user));
});

async function ambil(req, id) {
  const [ks] = await query(`${SELECT} WHERE ks.id = ?`, [id]);
  if (!ks) throw NotFound('Konsultasi');
  await kunjunganAkses(req, ks.kunjungan_id, 'BACA');
  return ks;
}

router.get('/:id', requirePermission('konsul.jawab', 'konsul.minta', 'rme.lihat'), async (req, res) => ok(res, await ambil(req, paramId(req))));

router.post('/:id/baca', requirePermission('konsul.jawab'), async (req, res) => {
  const ks = await ambil(req, paramId(req));
  if (!(await isTujuan(req.user, ks))) throw Forbidden('Konsultasi ini tidak ditujukan kepada Anda');
  if (ks.status === 'DIMINTA') await query("UPDATE konsul SET status = 'DIBACA', dibaca_at = NOW() WHERE id = ? AND status = 'DIMINTA'", [ks.id]);
  const fresh = await ambil(req, ks.id);
  kabari(fresh, 'konsul:update');
  return ok(res, fresh);
});

const jawabSchema = z.object({
  jawaban_temuan: zx.str(5000, 'Temuan / hasil pemeriksaan wajib diisi'),
  jawaban_saran: zx.str(5000, 'Saran / rekomendasi terapi wajib diisi'),
  rekomendasi: z.enum(['TIDAK_ADA', 'RAWAT_BERSAMA', 'ALIH_RAWAT', 'KONSUL_LANJUT']).default('TIDAK_ADA'),
});

router.post('/:id/jawab', requirePermission('konsul.jawab'), validate({ body: jawabSchema }), async (req, res) => {
  const id = paramId(req);
  const out = await transaction(async (conn) => {
    const ks = await queryOne('SELECT * FROM konsul WHERE id = ? FOR UPDATE', [id], conn);
    if (!ks) throw NotFound('Konsultasi');
    await kunjunganAkses(req, ks.kunjungan_id, 'TULIS', conn);
    if (!(await isTujuan(req.user, ks))) throw Forbidden('Konsultasi ini tidak ditujukan kepada Anda');
    if (!['DIMINTA', 'DIBACA'].includes(ks.status)) throw Conflict(`Konsultasi sudah berstatus ${ks.status}`);
    const penjawab = nakesPelaku(req, ks.ke_nakes_id, 'Dokter penjawab');
    await query(
      "UPDATE konsul SET status = 'DIJAWAB', jawaban_temuan = ?, jawaban_saran = ?, rekomendasi = ?, dijawab_oleh = ?, dijawab_at = NOW(), dibaca_at = COALESCE(dibaca_at, NOW()) WHERE id = ?",
      [req.body.jawaban_temuan, req.body.jawaban_saran, req.body.rekomendasi, penjawab, id],
      conn,
    );
    return queryOne('SELECT * FROM konsul WHERE id = ?', [id], conn);
  });
  kabari(out, 'konsul:dijawab');
  void notifKonsul(out, 'jawab', req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'konsul', entitasId: id, data: { jawab: true, rekomendasi: req.body.rekomendasi } });
  return ok(res, await ambil(req, id));
});

router.post('/:id/batal', requirePermission('konsul.minta'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const ks = await ambil(req, id);
  if (Number(ks.created_by) !== Number(req.user.id) && !isSuperUser(req.user)) throw Forbidden('Hanya peminta yang dapat membatalkan konsultasi');
  if (!['DIMINTA', 'DIBACA'].includes(ks.status)) throw Conflict(`Konsultasi sudah berstatus ${ks.status}`);
  // Status dicek ulang secara atomik: konsul yang baru saja dijawab tidak boleh tertimpa BATAL.
  const r = await query("UPDATE konsul SET status = 'BATAL', alasan_batal = ? WHERE id = ? AND status IN ('DIMINTA','DIBACA')", [req.body.alasan, id]);
  if (!r.affectedRows) throw Conflict('Konsultasi sudah dijawab / dibatalkan');
  const fresh = await ambil(req, id);
  kabari(fresh, 'konsul:update');
  await audit(req, { aksi: 'UPDATE', entitas: 'konsul', entitasId: id, data: { batal: req.body.alasan } });
  return ok(res, fresh);
});

export default { prefix: '/konsul', router };
