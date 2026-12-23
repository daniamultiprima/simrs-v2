/**
 * FARMASI KLINIS & KESELAMATAN OBAT — /api/v1/farmasi-klinis   (migrasi 650–654)
 *
 *   /obat, /formularium, /lasa, /kebijakan, /serah-obat   formularium.routes.js
 *   /ppra/*                                               ppra.routes.js
 *   /meso/*                                               meso.routes.js
 *   /pto/*                                                pto.routes.js
 *   /udd/*                                                udd.routes.js
 *   /ppra-empiris/*                                       ppra-empiris.routes.js (RL 3.19.8 PPRA, N1-11)
 *
 * Semua sub-router mensyaratkan login (requireAuth di sini); izin per rute di masing-masing file.
 */
import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.js';
import { formulariumRouter } from './formularium.routes.js';
import { ppraRouter } from './ppra.routes.js';
import { mesoRouter } from './meso.routes.js';
import { ptoRouter } from './pto.routes.js';
import { uddRouter } from './udd.routes.js';
import { ppraEmpirisRouter } from './ppra-empiris.routes.js';

const router = Router();
router.use(requireAuth);
router.use('/ppra', ppraRouter);
router.use('/meso', mesoRouter);
router.use('/pto', ptoRouter);
router.use('/udd', uddRouter);
router.use('/ppra-empiris', ppraEmpirisRouter);
router.use('/', formulariumRouter);

export default { prefix: '/farmasi-klinis', router };
