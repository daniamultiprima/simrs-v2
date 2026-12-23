/**
 * Portal pasien — jadwal & kartu imunisasi anak (KMK HK.01.07/MENKES/1098/2024).
 * Router ada di modules/imunisasi/portal.routes.js; dipasang di bawah /portal agar cookie portal_session terkirim.
 */
import router from '../imunisasi/portal.routes.js';

export default { prefix: '/portal/imunisasi', router };
