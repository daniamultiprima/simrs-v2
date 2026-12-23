/**
 * Modul LOGISTIK & PENGADAAN — dipasang otomatis di /api/v1/logistik (lihat src/routes.js).
 * /logistik/pemerintah → impor e-Katalog/INAPROC & ekspor SAKTI/SIMAK-BMN (N3-19, pengadaan-pemerintah.routes.js).
 */
import { Router } from 'express';
import { logistikRouter } from './logistik.routes.js';
import { pengadaanPemerintahRouter } from './pengadaan-pemerintah.routes.js';
import { persediaanRouter } from './persediaan.routes.js';

const router = Router();
router.use('/pemerintah', pengadaanPemerintahRouter);
router.use('/persediaan', persediaanRouter);
router.use(logistikRouter);

export default { prefix: '/logistik', router };
