/**
 * TTE VIA SATUSEHAT (N2-16a) — /api/v1/tte/satusehat  (Playbook TTE v1.1, SANDBOX)
 *
 *   GET  /satusehat/dokumen?status=BELUM|MENUNGGU_TTD|...&sumber=TTE|CONSENT&q=   dokumen final + status SATUSEHAT
 *   GET  /satusehat/:sumber/:id                 detail: jenis playbook bawaan/pilihan, target terkirim, penanda tangan
 *   POST /satusehat/:sumber/:id/kirim  {jenis?, target_id?, pasien_menandatangani?}  → Task + QR "Task/{id}"
 *   POST /satusehat/:sumber/:id/cek             cek hasil penandatanganan (GET Task)
 *   sumber = tte (tte_dokumen) | consent (consent)
 */
import { Router } from 'express';
import { z } from 'zod';
import { queryOne } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { JENIS_TTE } from '../satusehat/builders/tte.js';
import * as svc from './satusehat-tte.service.js';

export const satusehatTteRouter = Router();
const lihat = requirePermission('tte.lihat', 'tte.kelola', 'tte.unggah', 'satusehat_interop.lihat', 'consent.lihat');
const kirim = requirePermission('tte.kelola', 'tte.unggah', 'satusehat_interop.kirim');

const STATUS = ['BELUM', 'DRAFT', 'PROSES', 'MENUNGGU_TTD', 'DITANDATANGANI', 'DITOLAK', 'GAGAL_TTD', 'GAGAL'];
satusehatTteRouter.get('/dokumen', lihat, async (req, res) => {
  const paging = parsePaging(req.query);
  const status = String(req.query.status ?? '').toUpperCase();
  const sumber = String(req.query.sumber ?? '').toUpperCase();
  const r = await svc.daftar({ status: STATUS.includes(status) ? status : null, sumber, q: paging.search, paging });
  return ok(res, r.rows, pageMeta(paging, r.total));
});

const sumberParam = (req) => {
  const s = String(req.params.sumber).toUpperCase();
  if (!svc.SUMBER.includes(s)) throw BadRequest('Sumber dokumen harus tte atau consent');
  return s;
};
async function aksesSumber(req, aksi = 'BACA') {
  const sumber = sumberParam(req);
  const id = paramId(req);
  const row =
    sumber === 'TTE'
      ? await queryOne('SELECT pasien_id FROM tte_dokumen WHERE id = ?', [id])
      : await queryOne('SELECT pasien_id FROM consent WHERE id = ?', [id]);
  if (!row) throw NotFound('Dokumen');
  if (row.pasien_id) await assertAksesPasien(req.user, row.pasien_id, { req, aksi, sumber: 'TTE SATUSEHAT' });
  return { sumber, id };
}

satusehatTteRouter.get('/:sumber/:id', lihat, async (req, res) => {
  const { sumber, id } = await aksesSumber(req);
  return ok(res, await svc.detail(sumber, id));
});

satusehatTteRouter.post(
  '/:sumber/:id/kirim',
  kirim,
  validate({
    body: z.object({
      jenis: z.preprocess((v) => (v === '' ? undefined : v), z.enum(Object.keys(JENIS_TTE)).optional()),
      target_id: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[A-Za-z0-9\-.]{1,64}$/, 'ID resource tidak valid').optional()),
      pasien_menandatangani: zx.bool().optional(),
    }),
  }),
  async (req, res) => {
    const { sumber, id } = await aksesSumber(req, 'TULIS');
    const out = await svc.kirim(sumber, id, req.body, req.user);
    await audit(req, { aksi: 'SEND', entitas: 'satusehat_tte', entitasId: out.satusehat?.id ?? null, data: { sumber, sumber_id: id, jenis: out.satusehat?.jenis, task_id: out.satusehat?.task_id } });
    return ok(res, out);
  },
);

satusehatTteRouter.post('/:sumber/:id/cek', lihat, async (req, res) => {
  const { sumber, id } = await aksesSumber(req);
  const row = await queryOne('SELECT id FROM satusehat_tte WHERE sumber = ? AND sumber_id = ?', [sumber, id]);
  if (!row) throw NotFound('Penandatanganan SATUSEHAT');
  const out = await svc.cekStatus(row.id, req.user.id);
  await audit(req, { aksi: 'SYNC', entitas: 'satusehat_tte', entitasId: row.id, data: { status: out.status } });
  return ok(res, out);
});
