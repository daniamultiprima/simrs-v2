/**
 * TANDA-TANDA VITAL (TTV) + skor NEWS2 otomatis.
 *
 *   GET    /rme/kunjungan/:kid/ttv
 *   POST   /rme/kunjungan/:kid/ttv
 *   PATCH  /rme/ttv/:id
 *   DELETE /rme/ttv/:id   { alasan }
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { getKunjungan, assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { hitungNews2, risikoNews2 } from './ews.js';
import { alasanSchema, assertAuthorWindow, notifyRme, now } from './rme.common.js';
import { TTV } from '../../core/standar/index.js';
import { emitEvent } from '../../core/events.js';

/** Angka opsional dengan batas fisiologis; string kosong → null. */
const num = (min, max, label, int = true) =>
  zx.optNum((int ? z.number().int(`${label} harus bilangan bulat`) : z.number()).min(min, `${label} minimal ${min}`).max(max, `${label} maksimal ${max}`));

/** Batas fisiologis & presisi dari kamus standar TTV (core/standar/klinis: LOINC + UCUM). */
const ttvNum = (k) => num(TTV[k].min, TTV[k].maks, TTV[k].label, TTV[k].desimal === 0);

const ttvSchema = z
  .object({
    waktu: zx.datetimeLalu().optional(),
    sistolik: ttvNum('sistolik'),
    diastolik: ttvNum('diastolik'),
    nadi: ttvNum('nadi'),
    respirasi: ttvNum('respirasi'),
    suhu: ttvNum('suhu'),
    spo2: ttvNum('spo2'),
    oksigen_tambahan: zx.bool().default(false),
    kesadaran: z.preprocess((v) => (v === '' ? null : v), z.enum(['ALERT', 'VERBAL', 'PAIN', 'UNRESPONSIVE', 'CONFUSION']).nullable().optional()),
    gcs_e: num(1, 4, 'GCS E'),
    gcs_v: num(1, 5, 'GCS V'),
    gcs_m: num(1, 6, 'GCS M'),
    skala_nyeri: ttvNum('skala_nyeri'),
    berat_badan: ttvNum('berat_badan'),
    tinggi_badan: ttvNum('tinggi_badan'),
    gula_darah: zx.optStr(20),
    catatan: zx.optStr(255),
    petugas_id: zx.optId(),
  });

const COLS = ['sistolik', 'diastolik', 'nadi', 'respirasi', 'suhu', 'spo2', 'oksigen_tambahan', 'kesadaran', 'gcs_e', 'gcs_v', 'gcs_m', 'skala_nyeri', 'berat_badan', 'tinggi_badan', 'gula_darah', 'catatan'];

/** Minimal satu pengukuran harus diisi. */
function assertAdaIsi(d) {
  const ada = COLS.filter((c) => c !== 'oksigen_tambahan' && c !== 'catatan').some((c) => d[c] !== null && d[c] !== undefined && d[c] !== '');
  if (!ada) throw ValidationError({ _: 'Isi minimal satu tanda vital' });
  if (d.sistolik != null && d.diastolik != null && d.diastolik >= d.sistolik) {
    throw ValidationError({ diastolik: 'Diastolik harus lebih kecil dari sistolik' });
  }
}

/** Tambahkan nilai turunan untuk tampilan: risiko NEWS2, total GCS, IMT. */
export function decorateTtv(r) {
  const gcs = r.gcs_e && r.gcs_v && r.gcs_m ? r.gcs_e + r.gcs_v + r.gcs_m : null;
  const imt = r.berat_badan && r.tinggi_badan ? Math.round((r.berat_badan / (r.tinggi_badan / 100) ** 2) * 10) / 10 : null;
  const news = hitungNews2(r);
  return { ...r, gcs_total: gcs, imt, news2: { skor: r.skor_ews, risiko: risikoNews2(r.skor_ews, news.ada_skor_3), rincian: news.rincian, lengkap: news.lengkap } };
}

const SELECT = `SELECT t.*, n.nama AS petugas_nama FROM tanda_vital t LEFT JOIN nakes n ON n.id = t.petugas_id`;

export const ttvRouter = Router();

ttvRouter.get('/kunjungan/:kid/ttv', requirePermission('rme.lihat'), async (req, res) => {
  const kid = paramId(req, 'kid');
  const rows = await query(`${SELECT} WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu DESC LIMIT 200`, [kid]);
  return ok(res, rows.map(decorateTtv));
});

ttvRouter.post('/kunjungan/:kid/ttv', requirePermission('rme.tulis'), validate({ body: ttvSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const d = req.body;
  assertAdaIsi(d);
  const petugasId = req.user.nakesId ?? d.petugas_id ?? null; // TTV boleh tanpa nakes (mis. admin input ulang)
  const skor = hitungNews2(d).skor;

  const id = await transaction(async (conn) => {
    await assertKunjunganAktif(kid, conn);
    const r = await query(
      `INSERT INTO tanda_vital (kunjungan_id, waktu, ${COLS.join(', ')}, skor_ews, petugas_id, created_by)
       VALUES (?, ?, ${COLS.map(() => '?').join(', ')}, ?, ?, ?)`,
      [kid, d.waktu ?? now(), ...COLS.map((c) => (c === 'oksigen_tambahan' ? (d[c] ? 1 : 0) : (d[c] ?? null))), skor, petugasId, req.user.id],
      conn,
    );
    return r.insertId;
  });

  const k = await getKunjungan(kid);
  notifyRme(k, 'ttv');
  await audit(req, { aksi: 'CREATE', entitas: 'tanda_vital', entitasId: id, data: { kunjungan_id: kid, skor_ews: skor } });
  // NEWS2 → aktivasi RRT otomatis / peringatan (modules/rrt, migrasi 641).
  emitEvent('ttv.tersimpan', { ttvId: id, kunjunganId: kid, skor, userId: req.user.id });
  return created(res, decorateTtv(await queryOne(`${SELECT} WHERE t.id = ?`, [id])));
});

ttvRouter.patch('/ttv/:id', requirePermission('rme.tulis'), validate({ body: partialUpdate(ttvSchema) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM tanda_vital WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Data TTV');
  assertAuthorWindow(row, req, 'Data TTV');
  const k = await assertKunjunganAktif(row.kunjungan_id);

  const merged = { ...row, ...Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) };
  assertAdaIsi(merged);
  const cols = [...COLS, 'waktu'].filter((c) => req.body[c] !== undefined);
  const values = cols.map((c) => (c === 'oksigen_tambahan' ? (req.body[c] ? 1 : 0) : req.body[c]));
  await query(
    `UPDATE tanda_vital SET ${[...cols.map((c) => `${c} = ?`), 'skor_ews = ?'].join(', ')} WHERE id = ?`,
    [...values, hitungNews2(merged).skor, id],
  );
  notifyRme(k, 'ttv');
  await audit(req, { aksi: 'UPDATE', entitas: 'tanda_vital', entitasId: id, data: { sebelum: Object.fromEntries(cols.map((c) => [c, row[c]])), sesudah: req.body } });
  emitEvent('ttv.tersimpan', { ttvId: id, kunjunganId: row.kunjungan_id, skor: hitungNews2(merged).skor, userId: req.user.id });
  return ok(res, decorateTtv(await queryOne(`${SELECT} WHERE t.id = ?`, [id])));
});

ttvRouter.delete('/ttv/:id', requirePermission('rme.tulis', 'rme.hapus'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM tanda_vital WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Data TTV');
  assertAuthorWindow(row, req, 'Data TTV');
  // Kunjungan terkunci (selesai > 48 jam / batal) → rekam medis tidak boleh diubah, termasuk dihapus.
  const k = await assertKunjunganAktif(row.kunjungan_id);
  await query("UPDATE tanda_vital SET deleted_at = NOW(), catatan = LEFT(CONCAT(COALESCE(catatan, ''), ' [DIHAPUS: ', ?, ']'), 255) WHERE id = ?", [req.body.alasan, id]);
  notifyRme(k, 'ttv');
  await audit(req, { aksi: 'DELETE', entitas: 'tanda_vital', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});

// Ekspor untuk resume / ringkasan
export { SELECT as TTV_SELECT };
