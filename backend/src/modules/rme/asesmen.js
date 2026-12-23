/**
 * ASESMEN — isian formulir dinamis (form_template) per kunjungan.
 * Menggantikan ±40 tabel asesmen di v1 (asesmen awal, gizi, kebidanan, EWS, ICU, dll).
 *
 *   GET    /rme/form-template?jenis=RJ|IGD|RI   template aktif yang berlaku
 *   GET    /rme/kunjungan/:kid/asesmen          daftar asesmen kunjungan
 *   GET    /rme/asesmen/:id                     detail (+ skema template versi saat diisi)
 *   POST   /rme/kunjungan/:kid/asesmen          { template_id, data, waktu? }
 *   PATCH  /rme/asesmen/:id                     { data, waktu? }  (penulis, ≤ 24 jam)
 *   DELETE /rme/asesmen/:id                     { alasan }  (soft delete)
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
import { assertKunjunganAktif, getKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { validateAsesmen } from './asesmen.validator.js';
import { skemaAsesmen } from './asesmen.versi.js';
import { alasanSchema, assertAuthorWindow, notifyRme, now } from './rme.common.js';

const dataSchema = z.record(z.string().max(80), z.unknown()).refine((o) => Object.keys(o).length <= 300, 'Terlalu banyak isian');

const createSchema = z.object({
  template_id: zx.id('Formulir wajib dipilih'),
  data: dataSchema,
  waktu: zx.datetimeLalu().optional(),
  petugas_id: zx.optId(),
});
const updateSchema = z.object({ data: dataSchema, waktu: zx.datetimeLalu().optional() });

const SELECT = `
  SELECT a.id, a.kunjungan_id, a.template_id, a.template_versi, a.waktu, a.data, a.petugas_id, a.created_by, a.created_at, a.updated_at,
         ft.kode AS template_kode, ft.nama AS template_nama, ft.kategori AS template_kategori,
         ${NAMA_NAKES_SQL('n')} AS petugas_nama
    FROM asesmen a
    JOIN form_template ft ON ft.id = a.template_id
    LEFT JOIN nakes n ON n.id = a.petugas_id`;

/** Validasi + bersihkan data; lempar 422 dengan pesan per field jika gagal. */
function cleanData(template, raw) {
  const { errors, data } = validateAsesmen(template.skema, raw);
  if (Object.keys(errors).length) throw ValidationError(errors);
  // Formulir tanpa isian wajib tetap tidak boleh disimpan kosong (skor bawaan bukan isian).
  if (!Object.keys(data).some((k) => !k.startsWith('_skor_'))) throw ValidationError({ _: 'Isi minimal satu isian formulir' });
  return data;
}

export const asesmenRouter = Router();

asesmenRouter.get('/form-template', requirePermission('rme.lihat'), async (req, res) => {
  const jenis = ['RJ', 'IGD', 'RI'].includes(String(req.query.jenis)) ? String(req.query.jenis) : null;
  const rows = await query(
    `SELECT id, kode, nama, kategori, berlaku_untuk, skema, versi, urutan FROM form_template
      WHERE aktif = 1 ${jenis ? 'AND JSON_CONTAINS(berlaku_untuk, JSON_QUOTE(?))' : ''} ORDER BY urutan, nama`,
    jenis ? [jenis] : [],
  );
  return ok(res, rows);
});

asesmenRouter.get('/kunjungan/:kid/asesmen', requirePermission('rme.lihat'), async (req, res) => {
  const rows = await query(`${SELECT} WHERE a.kunjungan_id = ? AND a.deleted_at IS NULL ORDER BY a.waktu DESC, a.id DESC`, [paramId(req, 'kid')]);
  return ok(res, rows);
});

asesmenRouter.get('/asesmen/:id', requirePermission('rme.lihat'), async (req, res) => {
  const row = await queryOne(`${SELECT} WHERE a.id = ? AND a.deleted_at IS NULL`, [paramId(req)]);
  if (!row) throw NotFound('Asesmen');
  // Skema versi SAAT DIISI (bukan versi terkini) — isian lama tetap tampil & tercetak utuh setelah template diubah.
  const { skema, versiSekarang } = await skemaAsesmen(row.template_id, row.template_versi);
  return ok(res, { ...row, skema, versi_template_sekarang: versiSekarang });
});

asesmenRouter.post('/kunjungan/:kid/asesmen', requirePermission('rme.tulis'), validate({ body: createSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;

  const { id, k } = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(kid, conn);
    const tpl = await queryOne('SELECT id, skema, versi, berlaku_untuk, aktif, nama FROM form_template WHERE id = ?', [b.template_id], conn);
    if (!tpl || !tpl.aktif) throw NotFound('Formulir');
    if (Array.isArray(tpl.berlaku_untuk) && !tpl.berlaku_untuk.includes(k.jenis)) {
      throw Conflict(`Formulir "${tpl.nama}" tidak berlaku untuk kunjungan ${k.jenis}`);
    }
    const data = cleanData(tpl, b.data);
    const r = await query(
      'INSERT INTO asesmen (kunjungan_id, template_id, template_versi, waktu, data, petugas_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [kid, tpl.id, tpl.versi, b.waktu ?? now(), JSON.stringify(data), req.user.nakesId ?? b.petugas_id ?? null, req.user.id],
      conn,
    );
    return { id: r.insertId, k };
  });

  notifyRme(k, 'asesmen');
  await audit(req, { aksi: 'CREATE', entitas: 'asesmen', entitasId: id, data: { kunjungan_id: kid, template_id: b.template_id } });
  return created(res, await queryOne(`${SELECT} WHERE a.id = ?`, [id]));
});

asesmenRouter.patch('/asesmen/:id', requirePermission('rme.tulis'), validate({ body: updateSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM asesmen WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Asesmen');
  assertAuthorWindow(row, req, 'Asesmen');
  await assertKunjunganAktif(row.kunjungan_id);
  // Ubah memakai skema versi saat diisi (formulir yang ditampilkan ke pengguna) — bukan versi terkini.
  const { skema } = await skemaAsesmen(row.template_id, row.template_versi);
  const data = cleanData({ skema }, req.body.data);
  await query('UPDATE asesmen SET data = ?, waktu = COALESCE(?, waktu) WHERE id = ?', [JSON.stringify(data), req.body.waktu ?? null, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'asesmen', entitasId: id, data: { sebelum: row.data, sesudah: data } });
  notifyRme(await getKunjungan(row.kunjungan_id), 'asesmen');
  return ok(res, await queryOne(`${SELECT} WHERE a.id = ?`, [id]));
});

asesmenRouter.delete('/asesmen/:id', requirePermission('rme.tulis', 'rme.hapus'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM asesmen WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Asesmen');
  assertAuthorWindow(row, req, 'Asesmen');
  const k = await assertKunjunganAktif(row.kunjungan_id);
  await query('UPDATE asesmen SET deleted_at = NOW() WHERE id = ?', [id]);
  notifyRme(k, 'asesmen');
  await audit(req, { aksi: 'DELETE', entitas: 'asesmen', entitasId: id, data: { alasan: req.body.alasan, isi: row.data } });
  return ok(res, { id });
});
