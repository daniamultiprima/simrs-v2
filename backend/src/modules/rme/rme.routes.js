/**
 * REKAM MEDIS ELEKTRONIK (RME) — /api/v1/rme
 *
 * Setiap bagian ada di file tersendiri agar mudah dicari:
 *   ttv.js        tanda vital + NEWS2 (ews.js)
 *   triase.js     triase IGD
 *   cppt.js       CPPT SOAP + verifikasi DPJP
 *   asesmen.js    formulir asesmen dinamis (asesmen.validator.js)
 *   diagnosa.js   diagnosis ICD-10 & prosedur ICD-9-CM
 *   tindakan.js   tindakan → tagihan otomatis
 *   resume.js     resume medis & timeline
 *
 * Izin: rme.lihat (baca), rme.tulis (tulis), rme.verifikasi (DPJP), rme.hapus.
 * Catatan klinis tidak pernah dihapus permanen (kecuali koreksi koding ICD,
 * yang tetap tercatat lengkap di audit log beserta alasannya).
 */
import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.js';
import { rmeAccessGuard } from './rme.common.js';
import { ttvRouter } from './ttv.js';
import { triaseRouter } from './triase.js';
import { cpptRouter } from './cppt.js';
import { asesmenRouter } from './asesmen.js';
import { diagnosaRouter } from './diagnosa.js';
import { tindakanRouter } from './tindakan.js';
import { resumeRouter } from './resume.js';

export const rmeRouter = Router();
rmeRouter.use(requireAuth);
// KEAMANAN: periksa akses (unit kerja, pasien rahasia) & catat log akses RM.
rmeRouter.use(rmeAccessGuard);

rmeRouter.use(ttvRouter);
rmeRouter.use(triaseRouter);
rmeRouter.use(cpptRouter);
rmeRouter.use(asesmenRouter);
rmeRouter.use(diagnosaRouter);
rmeRouter.use(tindakanRouter);
rmeRouter.use(resumeRouter);
