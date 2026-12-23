/**
 * ASUHAN KEPERAWATAN (SDKI – SLKI – SIKI) — /api/v1/askep
 *
 *   GET    /master/diagnosa?q=                 daftar diagnosis keperawatan (SDKI)
 *   GET    /master/diagnosa/:kode              detail + saran luaran (SLKI) & intervensi (SIKI)
 *   GET    /master/luaran?q=  /master/intervensi?q=
 *   GET    /kunjungan/:kid                     rencana asuhan + implementasi + evaluasi
 *   POST   /kunjungan/:kid/rencana             { diagnosa_kode, penyebab, tanda_gejala, luaran, intervensi, target_waktu }
 *   PATCH  /rencana/:id                        { status?, target_waktu?, luaran?, intervensi? }
 *   DELETE /rencana/:id                        { alasan } (soft, penulis ≤ 24 jam)
 *   POST   /rencana/:id/implementasi           { waktu?, tindakan }
 *   POST   /rencana/:id/evaluasi               { waktu?, shift, s, o, a, p, status_masalah }
 *   DELETE /catatan/:id                        { alasan } (soft, penulis ≤ 24 jam)
 *
 * ⚠️ Isi master SDKI/SLKI/SIKI hanya ringkasan; Komite Keperawatan wajib
 * memverifikasi terhadap buku PPNI terbaru.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDateTime } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kunjunganAkses, nakesPelaku } from '../klinis-common/akses.js';

const router = Router();
router.use(requireAuth);

const EDIT_JAM = 24;
const parseDb = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);

function assertPenulis(row, req, what) {
  if (Number(row.created_by) !== Number(req.user.id)) throw Forbidden(`${what} hanya dapat dihapus oleh penulisnya`);
  if (Date.now() - parseDb(row.created_at).getTime() > EDIT_JAM * 3_600_000) throw Conflict(`${what} sudah lewat ${EDIT_JAM} jam dan terkunci`);
}
const notify = (kid) => emitTo(`kunjungan:${kid}`, 'rme:update', { kunjunganId: kid, tipe: 'askep' });

// ---- Master -------------------------------------------------------------------
router.get('/master/diagnosa', requirePermission('rme.lihat', 'askep.tulis'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const rows = await query(
    `SELECT kode AS value, CONCAT(kode, ' — ', nama) AS label, kode, nama, kategori FROM askep_diagnosa
      WHERE aktif = 1 ${q ? 'AND (kode LIKE ? OR nama LIKE ?)' : ''} ORDER BY nama LIMIT 100`,
    q ? [likeParam(q), likeParam(q)] : [],
  );
  return ok(res, rows);
});

router.get('/master/diagnosa/:kode', requirePermission('rme.lihat', 'askep.tulis'), async (req, res) => {
  const dx = await queryOne('SELECT * FROM askep_diagnosa WHERE kode = ?', [String(req.params.kode)]);
  if (!dx) throw NotFound('Diagnosis keperawatan');
  const luaran = await query('SELECT DISTINCT l.* FROM askep_pemetaan m JOIN askep_luaran l ON l.kode = m.luaran_kode WHERE m.diagnosa_kode = ?', [dx.kode]);
  const intervensi = await query('SELECT DISTINCT i.* FROM askep_pemetaan m JOIN askep_intervensi i ON i.kode = m.intervensi_kode WHERE m.diagnosa_kode = ?', [dx.kode]);
  return ok(res, { ...dx, luaran, intervensi });
});

router.get('/master/luaran', requirePermission('rme.lihat', 'askep.tulis'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  return ok(res, await query(`SELECT kode AS value, CONCAT(kode, ' — ', nama) AS label, kode, nama, kriteria FROM askep_luaran WHERE aktif = 1 ${q ? 'AND (kode LIKE ? OR nama LIKE ?)' : ''} ORDER BY nama LIMIT 100`, q ? [likeParam(q), likeParam(q)] : []));
});

router.get('/master/intervensi', requirePermission('rme.lihat', 'askep.tulis'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  return ok(res, await query(`SELECT kode AS value, CONCAT(kode, ' — ', nama) AS label, kode, nama, tindakan FROM askep_intervensi WHERE aktif = 1 ${q ? 'AND (kode LIKE ? OR nama LIKE ?)' : ''} ORDER BY nama LIMIT 100`, q ? [likeParam(q), likeParam(q)] : []));
});

// ---- Per kunjungan --------------------------------------------------------------
router.get('/kunjungan/:kid', requirePermission('rme.lihat', 'askep.tulis'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const rencana = await query(
    `SELECT r.*, d.nama AS diagnosa_nama, ${NAMA_NAKES_SQL('n')} AS petugas_nama FROM askep_rencana r
       JOIN askep_diagnosa d ON d.kode = r.diagnosa_kode LEFT JOIN nakes n ON n.id = r.petugas_id
      WHERE r.kunjungan_id = ? AND r.deleted_at IS NULL ORDER BY r.status = 'AKTIF' DESC, r.created_at DESC`,
    [k.id],
  );
  const catatan = rencana.length
    ? await query(
        `SELECT c.*, ${NAMA_NAKES_SQL('n')} AS petugas_nama FROM askep_catatan c LEFT JOIN nakes n ON n.id = c.petugas_id
          WHERE c.rencana_id IN (?) AND c.deleted_at IS NULL ORDER BY c.waktu DESC`,
        [rencana.map((r) => r.id)],
      )
    : [];
  // Nama luaran & intervensi untuk tampilan.
  const kodeL = [...new Set(rencana.flatMap((r) => (r.luaran ?? []).map((l) => l.kode)))];
  const kodeI = [...new Set(rencana.flatMap((r) => r.intervensi ?? []))];
  const namaL = new Map((kodeL.length ? await query('SELECT kode, nama FROM askep_luaran WHERE kode IN (?)', [kodeL]) : []).map((x) => [x.kode, x.nama]));
  const namaI = new Map((kodeI.length ? await query('SELECT kode, nama, tindakan FROM askep_intervensi WHERE kode IN (?)', [kodeI]) : []).map((x) => [x.kode, x]));
  return ok(
    res,
    rencana.map((r) => ({
      ...r,
      luaran: (r.luaran ?? []).map((l) => ({ ...l, nama: namaL.get(l.kode) ?? l.kode })),
      intervensi_detail: (r.intervensi ?? []).map((kode) => ({ kode, nama: namaI.get(kode)?.nama ?? kode, tindakan: namaI.get(kode)?.tindakan ?? null })),
      catatan: catatan.filter((c) => c.rencana_id === r.id),
    })),
  );
});

const skala = zx.num(z.number().int().min(1, 'Skala 1–5').max(5, 'Skala 1–5'));
const luaranSchema = z
  .array(z.object({ kode: zx.str(10), kriteria: z.array(z.object({ nama: zx.str(150), awal: skala.optional(), target: skala })).max(20).default([]) }))
  .min(1, 'Pilih minimal satu luaran (SLKI)')
  .max(10);
const rencanaSchema = z.object({
  diagnosa_kode: zx.str(10, 'Pilih diagnosis keperawatan'),
  penyebab: zx.optStr(255),
  tanda_gejala: zx.optStr(500),
  luaran: luaranSchema,
  intervensi: z.array(zx.str(10)).min(1, 'Pilih minimal satu intervensi (SIKI)').max(15),
  target_waktu: zx.optStr(60),
  petugas_id: zx.optId(),
});

async function validasiKode(d) {
  if (d.diagnosa_kode && !(await queryOne('SELECT kode FROM askep_diagnosa WHERE kode = ? AND aktif = 1', [d.diagnosa_kode]))) throw ValidationError({ diagnosa_kode: 'Diagnosis keperawatan tidak dikenal' });
  if (d.luaran) {
    const kode = d.luaran.map((l) => l.kode);
    const ada = await query('SELECT kode FROM askep_luaran WHERE kode IN (?)', [kode]);
    if (ada.length !== new Set(kode).size) throw ValidationError({ luaran: 'Ada kode luaran (SLKI) yang tidak dikenal' });
  }
  if (d.intervensi) {
    const ada = await query('SELECT kode FROM askep_intervensi WHERE kode IN (?)', [d.intervensi]);
    if (ada.length !== new Set(d.intervensi).size) throw ValidationError({ intervensi: 'Ada kode intervensi (SIKI) yang tidak dikenal' });
  }
}

router.post('/kunjungan/:kid/rencana', requirePermission('askep.tulis'), validate({ body: rencanaSchema }), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'TULIS');
  const b = req.body;
  await validasiKode(b);
  const dup = await queryOne("SELECT id FROM askep_rencana WHERE kunjungan_id = ? AND diagnosa_kode = ? AND status = 'AKTIF' AND deleted_at IS NULL", [k.id, b.diagnosa_kode]);
  if (dup) throw Conflict('Diagnosis keperawatan ini sudah ada dalam rencana aktif');
  const petugasId = nakesPelaku(req, b.petugas_id, 'Perawat');
  const r = await query(
    'INSERT INTO askep_rencana (kunjungan_id, diagnosa_kode, penyebab, tanda_gejala, luaran, intervensi, target_waktu, petugas_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [k.id, b.diagnosa_kode, b.penyebab ?? null, b.tanda_gejala ?? null, JSON.stringify(b.luaran), JSON.stringify([...new Set(b.intervensi)]), b.target_waktu ?? null, petugasId, req.user.id],
  );
  notify(k.id);
  await audit(req, { aksi: 'CREATE', entitas: 'askep_rencana', entitasId: r.insertId, data: { diagnosa: b.diagnosa_kode } });
  return created(res, await queryOne('SELECT * FROM askep_rencana WHERE id = ?', [r.insertId]));
});

router.patch(
  '/rencana/:id',
  requirePermission('askep.tulis'),
  validate({ body: z.object({ status: z.enum(['AKTIF', 'TERATASI', 'DIHENTIKAN']).optional(), target_waktu: zx.optStr(60), luaran: luaranSchema.optional(), intervensi: z.array(zx.str(10)).min(1).max(15).optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const row = await queryOne('SELECT * FROM askep_rencana WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) throw NotFound('Rencana asuhan');
    await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
    await validasiKode(req.body);
    // Mengaktifkan kembali tidak boleh menghasilkan dua rencana AKTIF untuk diagnosis yang sama.
    if (req.body.status === 'AKTIF' && row.status !== 'AKTIF') {
      const dup = await queryOne("SELECT id FROM askep_rencana WHERE kunjungan_id = ? AND diagnosa_kode = ? AND status = 'AKTIF' AND deleted_at IS NULL AND id <> ?", [row.kunjungan_id, row.diagnosa_kode, id]);
      if (dup) throw Conflict('Diagnosis keperawatan ini sudah ada dalam rencana aktif');
    }
    const map = { status: req.body.status, target_waktu: req.body.target_waktu, luaran: req.body.luaran ? JSON.stringify(req.body.luaran) : undefined, intervensi: req.body.intervensi ? JSON.stringify([...new Set(req.body.intervensi)]) : undefined };
    const e = Object.entries(map).filter(([, v]) => v !== undefined);
    if (e.length) await query(`UPDATE askep_rencana SET ${e.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), id]);
    notify(row.kunjungan_id);
    await audit(req, { aksi: 'UPDATE', entitas: 'askep_rencana', entitasId: id, data: req.body });
    return ok(res, await queryOne('SELECT * FROM askep_rencana WHERE id = ?', [id]));
  },
);

router.delete('/rencana/:id', requirePermission('askep.tulis'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM askep_rencana WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Rencana asuhan');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  assertPenulis(row, req, 'Rencana asuhan');
  await query('UPDATE askep_rencana SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [req.body.alasan, id]);
  notify(row.kunjungan_id);
  await audit(req, { aksi: 'DELETE', entitas: 'askep_rencana', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});

const implSchema = z.object({ waktu: zx.datetime().optional(), tindakan: zx.str(3000, 'Tindakan yang dilakukan wajib diisi'), petugas_id: zx.optId() });
const evalSchema = z
  .object({
    waktu: zx.datetime().optional(),
    shift: z.enum(['PAGI', 'SORE', 'MALAM'], { error: 'Pilih shift' }),
    s: zx.optStr(3000),
    o: zx.optStr(3000),
    a: zx.optStr(3000),
    p: zx.optStr(3000),
    status_masalah: z.enum(['TERATASI', 'TERATASI_SEBAGIAN', 'BELUM_TERATASI'], { error: 'Pilih status masalah' }),
    petugas_id: zx.optId(),
  })
  .refine((d) => d.s || d.o || d.a || d.p, { path: ['a'], message: 'Isi minimal satu bagian SOAP' });

async function tambahCatatan(req, res, jenis, b) {
  const id = paramId(req);
  const r0 = await queryOne('SELECT * FROM askep_rencana WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r0) throw NotFound('Rencana asuhan');
  await kunjunganAkses(req, r0.kunjungan_id, 'TULIS');
  if (r0.status !== 'AKTIF') throw Conflict('Rencana asuhan sudah ditutup (teratasi/dihentikan) — buat rencana baru bila masalah muncul kembali');
  const petugasId = nakesPelaku(req, b.petugas_id, 'Perawat');
  const waktu = b.waktu ?? formatDateTime();
  if (parseDb(waktu).getTime() > Date.now() + 5 * 60_000) throw ValidationError({ waktu: 'Waktu tidak boleh di masa depan' });
  const r = await query(
    `INSERT INTO askep_catatan (rencana_id, kunjungan_id, jenis, waktu, shift, tindakan, s, o, a, p, status_masalah, petugas_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, r0.kunjungan_id, jenis, waktu, b.shift ?? null, b.tindakan ?? null, b.s ?? null, b.o ?? null, b.a ?? null, b.p ?? null, b.status_masalah ?? null, petugasId, req.user.id],
  );
  // Masalah teratasi → rencana ikut ditutup otomatis.
  if (jenis === 'EVALUASI' && b.status_masalah === 'TERATASI') await query("UPDATE askep_rencana SET status = 'TERATASI' WHERE id = ? AND status = 'AKTIF'", [id]);
  notify(r0.kunjungan_id);
  await audit(req, { aksi: 'CREATE', entitas: 'askep_catatan', entitasId: r.insertId, data: { jenis, rencana_id: id } });
  return created(res, await queryOne('SELECT * FROM askep_catatan WHERE id = ?', [r.insertId]));
}

router.post('/rencana/:id/implementasi', requirePermission('askep.tulis'), validate({ body: implSchema }), (req, res) => tambahCatatan(req, res, 'IMPLEMENTASI', req.body));
router.post('/rencana/:id/evaluasi', requirePermission('askep.tulis'), validate({ body: evalSchema }), (req, res) => tambahCatatan(req, res, 'EVALUASI', req.body));

router.delete('/catatan/:id', requirePermission('askep.tulis'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM askep_catatan WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Catatan asuhan');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  assertPenulis(row, req, 'Catatan asuhan');
  await query('UPDATE askep_catatan SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [req.body.alasan, id]);
  notify(row.kunjungan_id);
  await audit(req, { aksi: 'DELETE', entitas: 'askep_catatan', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});

export default { prefix: '/askep', router };
