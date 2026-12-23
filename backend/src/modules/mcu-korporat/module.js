/**
 * PORTAL MCU KORPORAT (N3-16) — /api/v1/mcu-korporat
 *   /portal/*  sisi HR perusahaan (login email + kata sandi + OTP; cookie korporat_session) — portal.routes.js
 *   /admin/*   sisi petugas RS (login petugas, izin mcu_korporat.*) — admin.routes.js
 */
import { Router } from 'express';
import { portalKorporatRouter } from './portal.routes.js';
import { adminKorporatRouter } from './admin.routes.js';

const router = Router();
router.use('/portal', portalKorporatRouter);
router.use('/admin', adminKorporatRouter);

export default { prefix: '/mcu-korporat', router };
