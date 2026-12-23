/**
 * Endpoint SHIFT KASIR  →  /api/v1/billing/shift   (shift.service.js)
 *
 *   GET   /saya                    shift BUKA milik saya + ringkasan berjalan + flag wajib_shift
 *   GET   /?dari=&sampai=&kasir_id=&status=   daftar shift (kasir: miliknya; supervisor/keuangan: semua)
 *   GET   /rekening-setor          rekening bank tujuan setoran (tanpa saldo — kasir tidak perlu izin kas & bank)
 *   GET   /:id                     detail + ringkasan + daftar transaksi (laporan shift / cetak)
 *   POST  /buka                    { modal_awal, loket?, catatan? }
 *   POST  /:id/tutup               { fisik_tunai?, pecahan?: {"100000": 3, ...}, catatan? (wajib bila selisih) }
 *   POST  /:id/buka-kembali        { alasan }  (kasir.shift_kelola; belum disetor) — jurnal selisih dibalik
 *   POST  /:id/setor               { rekening_tujuan_id, jumlah, tanggal?, referensi?, catatan? } — TRANSFER kas → bank
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import * as shift from './shift.service.js';

export const shiftRouter = Router();

// Pengguna yang memegang uang kasir: penerima pembayaran / deposit; supervisor; keuangan (lihat).
const PEMEGANG_KAS = ['kasir.bayar', 'kasir.deposit', 'kasir.shift_kelola'];

shiftRouter.get('/saya', requirePermission(...PEMEGANG_KAS, 'kasir.lihat'), async (req, res) => ok(res, await shift.shiftSaya(req.user.id)));

shiftRouter.get('/', requirePermission(...PEMEGANG_KAS, 'kasbank.lihat'), async (req, res) => ok(res, await shift.listShift(req.query, req.user)));

shiftRouter.get('/rekening-setor', requirePermission(...PEMEGANG_KAS, 'kasbank.kelola'), async (_req, res) =>
  ok(res, await shift.rekeningSetor()),
);

shiftRouter.get('/:id', requirePermission(...PEMEGANG_KAS, 'kasbank.lihat'), async (req, res) => ok(res, await shift.detailShift(paramId(req), req.user)));

shiftRouter.post(
  '/buka',
  requirePermission('kasir.bayar', 'kasir.deposit'),
  validate({ body: z.object({ modal_awal: zx.optNum(z.number().min(0, 'Modal awal tidak boleh negatif').max(999_999_999)), loket: zx.optStr(60), catatan: zx.optStr(255) }) }),
  async (req, res) => {
    const r = await shift.bukaShift(req.user, req.body);
    await audit(req, { aksi: 'CREATE', entitas: 'kasir_shift', entitasId: r.id, data: req.body });
    return created(res, await shift.detailShift(r.id, req.user));
  },
);

const pecahanSchema = z.record(z.string().regex(/^\d+$/, 'Nominal pecahan harus angka'), z.number().int().min(0).max(100000)).optional();

shiftRouter.post(
  '/:id/tutup',
  requirePermission(...PEMEGANG_KAS),
  validate({ body: z.object({ fisik_tunai: zx.optNum(z.number().min(0).max(999_999_999_999)), pecahan: pecahanSchema, catatan: zx.optStr(255) }) }),
  async (req, res) => {
    const id = paramId(req);
    const r = await shift.tutupShift(id, req.user, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'kasir_shift', entitasId: id, data: { status: 'TUTUP', ...r } });
    return ok(res, await shift.detailShift(id, req.user));
  },
);

shiftRouter.post(
  '/:id/buka-kembali',
  requirePermission('kasir.shift_kelola'),
  validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(200) }) }),
  async (req, res) => {
    const id = paramId(req);
    await shift.bukaKembaliShift(id, req.user, req.body.alasan);
    await audit(req, { aksi: 'UPDATE', entitas: 'kasir_shift', entitasId: id, data: { status: 'BUKA', alasan: req.body.alasan } });
    return ok(res, await shift.detailShift(id, req.user));
  },
);

shiftRouter.post(
  '/:id/setor',
  requirePermission(...PEMEGANG_KAS, 'kasbank.kelola'),
  validate({
    body: z.object({
      rekening_tujuan_id: zx.id('Rekening bank tujuan wajib dipilih'),
      jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(999_999_999_999)),
      tanggal: zx.optDate(),
      referensi: zx.optStr(60),
      catatan: zx.optStr(150),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const r = await shift.setorShift(id, req.user, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'kasir_shift', entitasId: id, data: { status: 'DISETOR', transaksi_kas_id: r.setoran.id, jumlah: req.body.jumlah } });
    return ok(res, await shift.detailShift(id, req.user));
  },
);
