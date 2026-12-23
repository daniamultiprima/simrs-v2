/**
 * DIAGNOSIS (ICD-10) & PROSEDUR (ICD-9-CM).
 *
 *   GET    /rme/kunjungan/:kid/diagnosa
 *   POST   /rme/kunjungan/:kid/diagnosa   { icd10_kode, tipe?, kasus?, keterangan? }
 *   PATCH  /rme/diagnosa/:id              { tipe?, kasus?, keterangan? }
 *   DELETE /rme/diagnosa/:id              { alasan }
 *   GET/POST /rme/kunjungan/:kid/prosedur,  DELETE /rme/prosedur/:id { alasan }
 *
 * Aturan:
 *  - Tepat SATU diagnosis PRIMER per kunjungan. Menambah/menjadikan PRIMER yang
 *    baru otomatis menurunkan primer lama menjadi SEKUNDER (dalam transaksi).
 *  - Diagnosis pertama otomatis PRIMER.
 *  - Kasus BARU/LAMA otomatis: LAMA jika kode yang sama pernah dicatat pada
 *    kunjungan pasien sebelumnya (dasar laporan morbiditas RL 4/RL 5).
 *  - Penghapusan kode diagnosis (koreksi koding) dicatat lengkap di audit log
 *    beserta alasannya, sehingga jejaknya tetap bisa ditelusuri.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { cekKodingKunjungan } from '../master/icd.koding.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { emitEvent } from '../../core/events.js';
import { alasanSchema, notifyRme, now } from './rme.common.js';

const TIPE = ['PRIMER', 'SEKUNDER', 'KOMPLIKASI', 'PENYEBAB_LUAR'];

const diagnosaSchema = z.object({
  icd10_kode: z.string({ error: 'Kode ICD-10 wajib dipilih' }).trim().toUpperCase().min(3).max(10),
  tipe: z.enum(TIPE).optional(),
  kasus: z.enum(['BARU', 'LAMA']).optional(),
  keterangan: zx.optStr(255),
});
const diagnosaUpdateSchema = z.object({ tipe: z.enum(TIPE).optional(), kasus: z.enum(['BARU', 'LAMA']).optional(), keterangan: zx.optStr(255) });

const prosedurSchema = z.object({
  icd9_kode: z.string({ error: 'Kode ICD-9-CM wajib dipilih' }).trim().min(2).max(10),
  waktu: zx.datetimeLalu().optional(),
  dokter_id: zx.optId(),
  keterangan: zx.optStr(255),
});

const SELECT_DX = `
  SELECT d.*, i.nama AS icd10_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama
    FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode LEFT JOIN nakes n ON n.id = d.dokter_id`;
const ORDER_DX = "ORDER BY FIELD(d.tipe, 'PRIMER', 'SEKUNDER', 'KOMPLIKASI', 'PENYEBAB_LUAR'), d.id";
const SELECT_PX = `
  SELECT p.*, i.nama AS icd9_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama
    FROM prosedur p JOIN icd9cm i ON i.kode = p.icd9_kode LEFT JOIN nakes n ON n.id = p.dokter_id`;

/**
 * Aturan koding ICD-10 (WHO Vol. 2; juga dipakai verifikasi klaim INA-CBG):
 * kode penyebab luar Bab XX (V01–Y98) hanya sebagai kode tambahan, tidak boleh
 * menjadi diagnosis utama; tipe PENYEBAB_LUAR hanya untuk kode V/W/X/Y.
 */
const isPenyebabLuar = (kode) => /^[VWXY]/.test(String(kode));
function assertTipeKoding(kode, tipe) {
  if (tipe === 'PRIMER' && isPenyebabLuar(kode)) throw ValidationError({ tipe: 'Kode penyebab luar (V01–Y98) tidak boleh menjadi diagnosis utama' });
  if (tipe === 'PENYEBAB_LUAR' && !isPenyebabLuar(kode)) throw ValidationError({ tipe: 'Tipe "Penyebab luar" hanya untuk kode V01–Y98' });
}

/** Turunkan primer lain menjadi sekunder (dipanggil di dalam transaksi). */
async function demotePrimer(conn, kid, exceptId = 0) {
  await query("UPDATE diagnosa SET tipe = 'SEKUNDER' WHERE kunjungan_id = ? AND tipe = 'PRIMER' AND id <> ?", [kid, exceptId], conn);
}

export const diagnosaRouter = Router();

diagnosaRouter.get('/kunjungan/:kid/diagnosa', requirePermission('rme.lihat'), async (req, res) => {
  return ok(res, await query(`${SELECT_DX} WHERE d.kunjungan_id = ? ${ORDER_DX}`, [paramId(req, 'kid')]));
});

diagnosaRouter.post('/kunjungan/:kid/diagnosa', requirePermission('rme.tulis'), validate({ body: diagnosaSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;

  const { id, k } = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(kid, conn);
    // Kunci kunjungan → dua dokter menambah PRIMER bersamaan tidak menghasilkan dua primer.
    await queryOne('SELECT id FROM kunjungan WHERE id = ? FOR UPDATE', [kid], conn);
    const icd = await queryOne('SELECT kode FROM icd10 WHERE kode = ? AND aktif = 1', [b.icd10_kode], conn);
    if (!icd) throw NotFound(`Kode ICD-10 ${b.icd10_kode}`);
    const dup = await queryOne('SELECT id FROM diagnosa WHERE kunjungan_id = ? AND icd10_kode = ?', [kid, b.icd10_kode], conn);
    if (dup) throw Conflict(`Diagnosis ${b.icd10_kode} sudah tercatat pada kunjungan ini`);

    // Otomatis: kode penyebab luar → PENYEBAB_LUAR; selain itu PRIMER bila belum ada diagnosis utama.
    const adaPrimer = await queryOne("SELECT COUNT(*) AS n FROM diagnosa WHERE kunjungan_id = ? AND tipe = 'PRIMER'", [kid], conn);
    const tipe = b.tipe ?? (isPenyebabLuar(b.icd10_kode) ? 'PENYEBAB_LUAR' : adaPrimer.n === 0 ? 'PRIMER' : 'SEKUNDER');
    assertTipeKoding(b.icd10_kode, tipe);
    let kasus = b.kasus;
    if (!kasus) {
      const pernah = await queryOne(
        `SELECT 1 AS ada FROM diagnosa d JOIN kunjungan k2 ON k2.id = d.kunjungan_id
          WHERE k2.pasien_id = ? AND k2.id <> ? AND k2.status <> 'BATAL' AND d.icd10_kode = ? LIMIT 1`,
        [k.pasien_id, kid, b.icd10_kode],
        conn,
      );
      kasus = pernah ? 'LAMA' : 'BARU';
    }
    if (tipe === 'PRIMER') await demotePrimer(conn, kid);
    const r = await query(
      'INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe, kasus, keterangan, dokter_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [kid, b.icd10_kode, tipe, kasus, b.keterangan ?? null, req.user.nakesId ?? k.dokter_id ?? null, req.user.id],
      conn,
    );
    return { id: r.insertId, k };
  });

  notifyRme(k, 'diagnosa');
  // Pelaporan wajib (SITB/SIHA/W1) mendengar event ini — dikirim setelah transaksi commit.
  emitEvent('diagnosa.dibuat', { diagnosaId: id, kunjunganId: kid, icd10Kode: b.icd10_kode });
  await audit(req, { aksi: 'CREATE', entitas: 'diagnosa', entitasId: id, data: { kunjungan_id: kid, ...b } });
  // Aturan koding ICD (jenis kelamin, umur, asterisk/accpdx, gejala sbg utama, cedera tanpa penyebab luar)
  // → PERINGATAN saja; larangan wajib (penyebab luar sbg utama) sudah ditegakkan assertTipeKoding.
  const peringatan_koding = await cekKodingKunjungan(kid).catch(() => []);
  return created(res, { ...(await queryOne(`${SELECT_DX} WHERE d.id = ?`, [id])), peringatan_koding });
});

diagnosaRouter.patch('/diagnosa/:id', requirePermission('rme.tulis'), validate({ body: diagnosaUpdateSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const kd = await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM diagnosa WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Diagnosis');
    const k = await assertKunjunganAktif(row.kunjungan_id, conn);
    if (b.tipe) assertTipeKoding(row.icd10_kode, b.tipe);
    // Kunci kunjungan → konsisten dengan POST (tepat satu PRIMER walau dua dokter mengubah bersamaan).
    await queryOne('SELECT id FROM kunjungan WHERE id = ? FOR UPDATE', [row.kunjungan_id], conn);
    if (b.tipe === 'PRIMER') await demotePrimer(conn, row.kunjungan_id, id);
    const cols = ['tipe', 'kasus', 'keterangan'].filter((c) => b[c] !== undefined);
    if (cols.length) await query(`UPDATE diagnosa SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => b[c]), id], conn);
    // Primer diturunkan → sekunder tertua lain dinaikkan (sama dengan aturan hapus), agar tidak tanpa diagnosis utama.
    if (row.tipe === 'PRIMER' && b.tipe && b.tipe !== 'PRIMER') {
      await query("UPDATE diagnosa SET tipe = 'PRIMER' WHERE kunjungan_id = ? AND tipe = 'SEKUNDER' AND id <> ? ORDER BY id LIMIT 1", [row.kunjungan_id, id], conn);
    }
    return k;
  });
  notifyRme(kd, 'diagnosa');
  await audit(req, { aksi: 'UPDATE', entitas: 'diagnosa', entitasId: id, data: b });
  const row = await queryOne(`${SELECT_DX} WHERE d.id = ?`, [id]);
  const peringatan_koding = row ? await cekKodingKunjungan(row.kunjungan_id).catch(() => []) : [];
  return ok(res, { ...row, peringatan_koding });
});

diagnosaRouter.delete('/diagnosa/:id', requirePermission('rme.tulis'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM diagnosa WHERE id = ?', [id]);
  if (!row) throw NotFound('Diagnosis');
  const kd = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(row.kunjungan_id, conn);
    await queryOne('SELECT id FROM kunjungan WHERE id = ? FOR UPDATE', [row.kunjungan_id], conn);
    const r = await query('DELETE FROM diagnosa WHERE id = ?', [id], conn);
    if (!r.affectedRows) throw NotFound('Diagnosis'); // sudah dihapus pengguna lain
    // Jika primer dihapus, sekunder tertua dinaikkan menjadi primer.
    if (row.tipe === 'PRIMER') {
      await query("UPDATE diagnosa SET tipe = 'PRIMER' WHERE kunjungan_id = ? AND tipe = 'SEKUNDER' ORDER BY id LIMIT 1", [row.kunjungan_id], conn);
    }
    await audit(req, { aksi: 'DELETE', entitas: 'diagnosa', entitasId: id, data: { alasan: req.body.alasan, data_lama: row } }, conn);
    return k;
  });
  notifyRme(kd, 'diagnosa');
  return ok(res, { id });
});

// ---- Prosedur ICD-9-CM -------------------------------------------------------

diagnosaRouter.get('/kunjungan/:kid/prosedur', requirePermission('rme.lihat'), async (req, res) => {
  return ok(res, await query(`${SELECT_PX} WHERE p.kunjungan_id = ? ORDER BY p.waktu, p.id`, [paramId(req, 'kid')]));
});

diagnosaRouter.post('/kunjungan/:kid/prosedur', requirePermission('rme.tulis'), validate({ body: prosedurSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  const k = await assertKunjunganAktif(kid);
  const icd = await queryOne('SELECT kode FROM icd9cm WHERE kode = ? AND aktif = 1', [b.icd9_kode]);
  if (!icd) throw NotFound(`Kode ICD-9-CM ${b.icd9_kode}`);
  const r = await query(
    'INSERT INTO prosedur (kunjungan_id, icd9_kode, waktu, dokter_id, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    [kid, b.icd9_kode, b.waktu ?? now(), b.dokter_id ?? req.user.nakesId ?? k.dokter_id ?? null, b.keterangan ?? null, req.user.id],
  );
  notifyRme(k, 'prosedur');
  await audit(req, { aksi: 'CREATE', entitas: 'prosedur', entitasId: r.insertId, data: { kunjungan_id: kid, ...b } });
  return created(res, await queryOne(`${SELECT_PX} WHERE p.id = ?`, [r.insertId]));
});

diagnosaRouter.delete('/prosedur/:id', requirePermission('rme.tulis'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM prosedur WHERE id = ?', [id]);
  if (!row) throw NotFound('Prosedur');
  const k = await assertKunjunganAktif(row.kunjungan_id);
  const r = await query('DELETE FROM prosedur WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Prosedur');
  notifyRme(k, 'prosedur');
  await audit(req, { aksi: 'DELETE', entitas: 'prosedur', entitasId: id, data: { alasan: req.body.alasan, data_lama: row } });
  return ok(res, { id });
});
