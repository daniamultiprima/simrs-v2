/**
 * MODUL TAMBAHAN di folder penunjang — dimuat otomatis oleh routes.js (pola modules/<nama>/module.js).
 * Rute inti penunjang (/api/v1/penunjang) tetap dipasang dari penunjang.routes.js di routes.js; berkas ini
 * hanya memasang REKAM DOSIS RADIASI PASIEN (N1-12) di /api/v1/dosis-radiasi — lihat dosis-radiasi.routes.js.
 */
import { dosisRadiasiRouter } from './dosis-radiasi.routes.js';

export default { prefix: '/dosis-radiasi', router: dosisRadiasiRouter };
