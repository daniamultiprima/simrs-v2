/**
 * MODUL WILAYAH — status & pembaruan data wilayah Kemendagri (Super Admin).
 * Pencarian/pilihan wilayah untuk formulir ada di /lookup/wilayah (master.routes.js).
 *
 *   GET   /wilayah/status            versi data, jumlah per tingkat, jadwal otomatis
 *   POST  /wilayah/sinkron { paksa } cek & unduh versi terbaru dari sumber online
 *   POST  /wilayah/snapshot          muat ulang dari snapshot bawaan (tanpa internet)
 *   PUT   /wilayah/otomatis { otomatis }  aktif/nonaktifkan pembaruan mingguan
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { getStatus, imporSnapshot, setOtomatis, sinkronOnline, startPekerjaWilayah } from './wilayah.service.js';

const router = Router();
router.use(requireAuth);

router.get('/status', requirePermission('sistem.kelola', 'master.kelola'), async (_req, res) => ok(res, await getStatus()));

/** Bungkus galat "sedang berjalan" menjadi 409, galat jaringan menjadi pesan jelas. */
async function jalankan(fn) {
  try {
    return await fn();
  } catch (err) {
    if (/sedang berjalan/.test(err.message)) throw Conflict(err.message);
    throw Conflict(`Pembaruan data wilayah gagal: ${err.message}`);
  }
}

router.post('/sinkron', requirePermission('sistem.kelola'), validate({ body: z.object({ paksa: zx.bool().default(false) }) }), async (req, res) => {
  const hasil = await jalankan(() => sinkronOnline({ paksa: req.body.paksa }));
  await audit(req, { aksi: 'UPDATE', entitas: 'wilayah', data: { sumber: 'online', versi: hasil.versi?.sha, diperbarui: hasil.diperbarui } });
  return ok(res, { ...hasil, status: await getStatus() });
});

router.post('/snapshot', requirePermission('sistem.kelola'), async (req, res) => {
  const hasil = await jalankan(() => imporSnapshot());
  await audit(req, { aksi: 'UPDATE', entitas: 'wilayah', data: { sumber: 'snapshot', diproses: hasil.diproses } });
  return ok(res, { ...hasil, status: await getStatus() });
});

router.put('/otomatis', requirePermission('sistem.kelola'), validate({ body: z.object({ otomatis: zx.bool() }) }), async (req, res) => {
  await setOtomatis(req.body.otomatis);
  await audit(req, { aksi: 'UPDATE', entitas: 'wilayah', data: { otomatis: req.body.otomatis } });
  return ok(res, await getStatus());
});

// Isi otomatis saat tabel kosong + cek pembaruan mingguan.
startPekerjaWilayah();

export default { prefix: '/wilayah', router };
