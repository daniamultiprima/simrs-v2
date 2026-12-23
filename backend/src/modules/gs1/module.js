/**
 * PEMINDAI GS1 / UDI — /api/v1/gs1
 *
 *   POST /urai   { kode }   urai hasil pindai barcode (GS1 DataMatrix/GS1-128/QR/Digital Link/EAN)
 *                           + barang master yang cocok (GTIN; bila bukan GS1 → kode barang internal).
 *
 * Dipakai komponen pemindai di penerimaan barang logistik, pemberian obat (eMAR), dan implan kamar
 * operasi untuk pratinjau & isi otomatis. Keputusan akhir (cocok obat, tolak kedaluwarsa, simpan
 * lot/seri) tetap dilakukan ulang oleh endpoint penyimpan masing-masing.
 * Tidak memuat data pasien; data barang tanpa harga beli (lihat KOLOM_BARANG_GS1).
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http.js';
import { uraiDanCocokkan, MAKS_PANJANG_GS1 } from '../../core/gs1.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';

/** Izin modul yang memakai pemindai GS1. */
export const IZIN_URAI_GS1 = [
  'logistik.lihat', 'logistik.terima', 'logistik.gudang', 'logistik.pemasok', 'farmasi.stok', 'master.kelola',
  'emar.beri', 'ok.layani', 'implan.lihat',
];

const router = Router();
router.use(requireAuth);

router.post(
  '/urai',
  requirePermission(...IZIN_URAI_GS1),
  validate({ body: z.object({ kode: z.string({ error: 'Kode hasil pindai wajib diisi' }).min(1, 'Kode hasil pindai wajib diisi').max(MAKS_PANJANG_GS1, `Maksimal ${MAKS_PANJANG_GS1} karakter`) }) }),
  async (req, res) => {
    const { hasil, barang, cocok_lewat } = await uraiDanCocokkan(req.body.kode);
    return ok(res, { hasil, barang, cocok_lewat });
  },
);

export default { prefix: '/gs1', router };
