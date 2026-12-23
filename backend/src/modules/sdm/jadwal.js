/**
 * JADWAL DINAS (roster) — /api/v1/sdm/jadwal
 *
 *   GET  /?unit_id=&bulan=2026-11          grid: pegawai × tanggal + shift + hari libur + peringatan
 *   PUT  /sel                              { pegawai_id, tanggal, shift_ids[] } — isi satu sel
 *   POST /salin-minggu                     { unit_id, dari, ke } — salin pola 7 hari (tanggal Senin)
 *   POST /terbit                           { unit_id, bulan } — terbitkan (DRAFT → TERBIT)
 *   GET  /tukar?status=                    daftar permintaan tukar dinas
 *   POST /tukar                            { jadwal_id, pengganti_id, alasan }
 *   POST /tukar/:id/setujui | /tolak
 *
 * Aturan: tumpang tindih shift = DITOLAK; jeda < 8 jam & > 40 jam/minggu = PERINGATAN.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { getParam } from '../penggajian/param.js';
import { periksaJadwal } from './jadwal.logic.js';
import { NAMA_PEGAWAI_SQL, assertBolehMengajukan, assertBolehMenyetujui, getPegawai, rentangTanggal, ymd } from './common.js';
import { setujuiSchema, tolakSchema } from './pengajuan.js';
import { hasPermission } from '../../config/permissions.js';

export const jadwalRouter = Router();

const bulanRe = /^\d{4}-(0[1-9]|1[0-2])$/;
function batasBulan(bulan) {
  if (!bulanRe.test(String(bulan))) throw BadRequest('Format bulan YYYY-MM');
  const [y, m] = bulan.split('-').map(Number);
  return { awal: `${bulan}-01`, akhir: ymd(new Date(y, m, 0)) };
}

/** Ambil jadwal (dengan jam shift) seorang pegawai dalam rentang ±2 hari di sekitar periode. */
async function jadwalPegawai(pegawaiId, awal, akhir, conn) {
  return query(
    `SELECT j.id, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, j.shift_id, s.kode, s.jam_mulai, s.jam_selesai, s.is_libur
       FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id
      WHERE j.pegawai_id = ? AND j.tanggal BETWEEN DATE_SUB(?, INTERVAL 7 DAY) AND DATE_ADD(?, INTERVAL 2 DAY)`,
    [pegawaiId, awal, akhir],
    conn,
  );
}

async function opsiPeriksa() {
  const p = await getParam();
  return { minIstirahatJam: p.MIN_ISTIRAHAT_JAM ?? 8, maksJamMinggu: p.MAKS_JAM_MINGGU ?? 40 };
}

jadwalRouter.get('/', requirePermission('sdm.lihat', 'sdm.jadwal'), async (req, res) => {
  const unitId = Number(req.query.unit_id);
  if (!unitId) throw BadRequest('Pilih unit');
  const { awal, akhir } = batasBulan(String(req.query.bulan ?? ''));
  const [pegawai, shifts, jadwal, libur] = await Promise.all([
    query(
      `SELECT p.id, ${NAMA_PEGAWAI_SQL('p')} AS nama, p.nip, j.nama AS jabatan_nama FROM sdm_pegawai p LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id
        WHERE p.deleted_at IS NULL AND p.aktif = 1 AND (p.unit_id = ? OR p.id IN (SELECT pegawai_id FROM sdm_jadwal WHERE unit_id = ? AND tanggal BETWEEN ? AND ?))
        ORDER BY p.nama`,
      [unitId, unitId, awal, akhir],
    ),
    query('SELECT id, kode, nama, jam_mulai, jam_selesai, is_libur, warna FROM sdm_shift WHERE aktif = 1 ORDER BY is_libur, jam_mulai'),
    query(
      `SELECT j.id, j.pegawai_id, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, j.shift_id, j.status, s.kode, s.jam_mulai, s.jam_selesai, s.is_libur
         FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id WHERE j.unit_id = ? AND j.tanggal BETWEEN ? AND ?`,
      [unitId, awal, akhir],
    ),
    query("SELECT DATE_FORMAT(tanggal, '%Y-%m-%d') AS tanggal, nama, jenis FROM sdm_hari_libur WHERE tanggal BETWEEN ? AND ?", [awal, akhir]),
  ]);
  // Peringatan per pegawai (hanya dalam bulan ini).
  const opt = await opsiPeriksa();
  const peringatan = [];
  for (const p of pegawai) {
    const r = periksaJadwal(jadwal.filter((j) => j.pegawai_id === p.id), opt);
    for (const w of [...r.errors, ...r.warnings]) peringatan.push({ pegawai_id: p.id, nama: p.nama, ...w, level: r.errors.includes(w) ? 'error' : 'warning' });
  }
  const status = jadwal.length === 0 ? 'KOSONG' : jadwal.every((j) => j.status === 'TERBIT') ? 'TERBIT' : 'DRAFT';
  return ok(res, { awal, akhir, pegawai, shifts, jadwal, libur, peringatan, status });
});

const selSchema = z.object({
  pegawai_id: zx.id(),
  tanggal: zx.date(),
  unit_id: zx.id(),
  shift_ids: z.array(z.coerce.number().int().positive()).max(3),
});

/** Simpan satu sel; kembalikan peringatan. Tumpang tindih → 422. */
async function simpanSel(conn, { pegawai_id, tanggal, unit_id, shift_ids }, userId) {
  await query('DELETE FROM sdm_jadwal WHERE pegawai_id = ? AND tanggal = ?', [pegawai_id, tanggal], conn);
  for (const sid of [...new Set(shift_ids)]) {
    await query('INSERT INTO sdm_jadwal (pegawai_id, tanggal, shift_id, unit_id, status, updated_by) VALUES (?, ?, ?, ?, "DRAFT", ?)', [pegawai_id, tanggal, sid, unit_id, userId], conn);
  }
  const rows = await jadwalPegawai(pegawai_id, tanggal, tanggal, conn);
  const r = periksaJadwal(rows, await opsiPeriksa());
  const errs = r.errors.filter((e) => Math.abs(new Date(e.tanggal) - new Date(tanggal)) <= 86_400_000 * 1.5);
  if (errs.length) throw ValidationError({ shift_ids: errs.map((e) => e.pesan).join('; ') });
  return r.warnings.filter((w) => Math.abs(new Date(w.tanggal) - new Date(tanggal)) <= 86_400_000 * 7);
}

jadwalRouter.put('/sel', requirePermission('sdm.jadwal'), validate({ body: selSchema }), async (req, res) => {
  const peg = await getPegawai(req.body.pegawai_id);
  if (!peg.aktif) throw BadRequest('Pegawai tidak aktif');
  const warnings = await transaction((conn) => simpanSel(conn, req.body, req.user.id));
  return ok(res, { warnings });
});

jadwalRouter.post('/salin-minggu', requirePermission('sdm.jadwal'), validate({ body: z.object({ unit_id: zx.id(), dari: zx.date(), ke: zx.date() }) }), async (req, res) => {
  const { unit_id, dari, ke } = req.body;
  if (new Date(`${dari}T00:00`).getDay() !== 1 || new Date(`${ke}T00:00`).getDay() !== 1) throw BadRequest('Tanggal "dari" dan "ke" harus hari Senin');
  const sumber = await query(
    `SELECT pegawai_id, DATEDIFF(tanggal, ?) AS offset, shift_id FROM sdm_jadwal WHERE unit_id = ? AND tanggal BETWEEN ? AND DATE_ADD(?, INTERVAL 6 DAY)`,
    [dari, unit_id, dari, dari],
  );
  if (!sumber.length) throw BadRequest('Minggu sumber belum memiliki jadwal');
  const hari = rentangTanggal(ke, ymd(new Date(new Date(`${ke}T00:00`).getTime() + 6 * 86_400_000)));
  const peringatan = [];
  await transaction(async (conn) => {
    const perSel = new Map();
    for (const s of sumber) {
      const key = `${s.pegawai_id}|${hari[s.offset]}`;
      perSel.set(key, [...(perSel.get(key) ?? []), s.shift_id]);
    }
    for (const [key, shift_ids] of perSel) {
      const [pid, tanggal] = key.split('|');
      const w = await simpanSel(conn, { pegawai_id: Number(pid), tanggal, unit_id, shift_ids }, req.user.id);
      peringatan.push(...w);
    }
  });
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_jadwal', data: { salin: { unit_id, dari, ke } } });
  return ok(res, { disalin: sumber.length, peringatan });
});

jadwalRouter.post('/terbit', requirePermission('sdm.jadwal'), validate({ body: z.object({ unit_id: zx.id(), bulan: z.string().regex(bulanRe) }) }), async (req, res) => {
  const { awal, akhir } = batasBulan(req.body.bulan);
  // Jadwal yang masih bertabrakan tidak boleh diterbitkan.
  const rows = await query(
    `SELECT j.pegawai_id, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, s.kode, s.jam_mulai, s.jam_selesai, s.is_libur
       FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id WHERE j.unit_id = ? AND j.tanggal BETWEEN ? AND ?`,
    [req.body.unit_id, awal, akhir],
  );
  const opt = await opsiPeriksa();
  const byPeg = Map.groupBy(rows, (r) => r.pegawai_id);
  for (const [, list] of byPeg) {
    const r = periksaJadwal(list, opt);
    if (r.errors.length) throw Conflict(`Masih ada jadwal bertabrakan: ${r.errors[0].pesan} (${r.errors[0].tanggal})`);
  }
  const r = await query("UPDATE sdm_jadwal SET status = 'TERBIT', updated_by = ? WHERE unit_id = ? AND tanggal BETWEEN ? AND ?", [req.user.id, req.body.unit_id, awal, akhir]);
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_jadwal', data: { terbit: req.body } });
  return ok(res, { diterbitkan: r.affectedRows });
});

// ---- Tukar dinas -------------------------------------------------------------
/** Petugas SDM/jadwal/pejabat penyetuju melihat semua; atasan lain hanya permintaan bawahan langsungnya. */
jadwalRouter.get('/tukar', async (req, res) => {
  const params = [];
  const where = ['1=1'];
  const lihatSemua = ['sdm.lihat', 'sdm.jadwal', 'sdm.setujui'].some((iz) => hasPermission(req.user.izin, iz));
  if (!lihatSemua) {
    where.push('pm.atasan_pegawai_id IN (SELECT id FROM sdm_pegawai WHERE pengguna_id = ?)');
    params.push(req.user.id);
  }
  if (req.query.status) {
    where.push('t.status = ?');
    params.push(String(req.query.status));
  }
  const w = where.join(' AND ');
  const rows = await query(
    `SELECT t.*, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tanggal, s.kode AS shift_kode, s.nama AS shift_nama,
            ${NAMA_PEGAWAI_SQL('pm')} AS pemohon_nama, ${NAMA_PEGAWAI_SQL('pg')} AS pengganti_nama, u.nama AS disetujui_nama
       FROM sdm_tukar_dinas t JOIN sdm_jadwal j ON j.id = t.jadwal_id JOIN sdm_shift s ON s.id = j.shift_id
       JOIN sdm_pegawai pm ON pm.id = t.pemohon_id JOIN sdm_pegawai pg ON pg.id = t.pengganti_id
       LEFT JOIN pengguna u ON u.id = t.disetujui_by
      WHERE ${w} ORDER BY t.id DESC LIMIT 300`,
    params,
  );
  return ok(res, rows);
});

jadwalRouter.post('/tukar', validate({ body: z.object({ jadwal_id: zx.id(), pengganti_id: zx.id(), alasan: zx.str(255) }) }), async (req, res) => {
  const j = await queryOne("SELECT j.*, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tgl FROM sdm_jadwal j WHERE j.id = ?", [req.body.jadwal_id]);
  if (!j) throw NotFound('Jadwal');
  await assertBolehMengajukan(req.user, j.pegawai_id);
  if (j.pegawai_id === req.body.pengganti_id) throw BadRequest('Pengganti tidak boleh diri sendiri');
  if (j.tgl < ymd(new Date())) throw BadRequest('Jadwal yang sudah lewat tidak bisa ditukar');
  const pengganti = await getPegawai(req.body.pengganti_id);
  if (!pengganti.aktif) throw BadRequest('Pegawai pengganti tidak aktif');
  const pending = await queryOne("SELECT id FROM sdm_tukar_dinas WHERE jadwal_id = ? AND status = 'DIAJUKAN'", [j.id]);
  if (pending) throw Conflict('Jadwal ini sudah diajukan untuk ditukar');
  const r = await query('INSERT INTO sdm_tukar_dinas (jadwal_id, pemohon_id, pengganti_id, alasan, pemohon_user_id) VALUES (?, ?, ?, ?, ?)', [j.id, j.pegawai_id, req.body.pengganti_id, req.body.alasan, req.user.id]);
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_tukar_dinas', entitasId: r.insertId, data: req.body });
  return created(res, { id: r.insertId });
});

async function putuskanTukar(req, setuju) {
  const id = paramId(req);
  return transaction(async (conn) => {
    const t = await queryOne('SELECT * FROM sdm_tukar_dinas WHERE id = ? FOR UPDATE', [id], conn);
    if (!t) throw NotFound('Permintaan tukar dinas');
    if (t.status !== 'DIAJUKAN') throw Conflict(`Permintaan sudah ${t.status.toLowerCase()}`);
    const pemohon = await getPegawai(t.pemohon_id, conn);
    await assertBolehMenyetujui(req.user, pemohon, t.pemohon_user_id, conn);
    // Pegawai pengganti juga pihak berkepentingan → tidak boleh memutuskan.
    const pengganti = await getPegawai(t.pengganti_id, conn);
    if (pengganti.pengguna_id && Number(pengganti.pengguna_id) === Number(req.user.id)) throw Forbidden('Pegawai pengganti tidak dapat memutuskan permintaan tukar dinas');
    if (setuju) {
      const j = await queryOne("SELECT j.*, DATE_FORMAT(j.tanggal, '%Y-%m-%d') AS tgl FROM sdm_jadwal j WHERE j.id = ? FOR UPDATE", [t.jadwal_id], conn);
      if (!j || j.pegawai_id !== t.pemohon_id) throw Conflict('Jadwal sudah berubah, ajukan ulang');
      const dup = await queryOne('SELECT id FROM sdm_jadwal WHERE pegawai_id = ? AND tanggal = ? AND shift_id = ?', [t.pengganti_id, j.tgl, j.shift_id], conn);
      if (dup) throw Conflict('Pengganti sudah memiliki shift yang sama pada tanggal tsb');
      await query('UPDATE sdm_jadwal SET pegawai_id = ?, updated_by = ? WHERE id = ?', [t.pengganti_id, req.user.id, j.id], conn);
      // Pastikan pengganti tidak jadi bertabrakan.
      const r = periksaJadwal(await jadwalPegawai(t.pengganti_id, j.tgl, j.tgl, conn), await opsiPeriksa());
      if (r.errors.length) throw Conflict(`Pengganti bentrok jadwal: ${r.errors[0].pesan}`);
    }
    await query('UPDATE sdm_tukar_dinas SET status = ?, disetujui_by = ?, disetujui_at = NOW(), catatan = ? WHERE id = ?', [setuju ? 'DISETUJUI' : 'DITOLAK', req.user.id, req.body?.catatan ?? null, id], conn);
    return id;
  });
}
jadwalRouter.post('/tukar/:id/setujui', validate({ body: setujuiSchema }), async (req, res) => {
  const id = await putuskanTukar(req, true);
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_tukar_dinas', entitasId: id, data: { status: 'DISETUJUI' } });
  return ok(res, { id, status: 'DISETUJUI' });
});
jadwalRouter.post('/tukar/:id/tolak', validate({ body: tolakSchema }), async (req, res) => {
  const id = await putuskanTukar(req, false);
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_tukar_dinas', entitasId: id, data: { status: 'DITOLAK' } });
  return ok(res, { id, status: 'DITOLAK' });
});
