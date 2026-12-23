/**
 * Pemasangan rute telekonsultasi PORTAL PASIEN di /api/v1/portal/telekonsultasi.
 * Cookie sesi portal ber-path /api/v1/portal sehingga rute pasien harus berada di bawah /portal
 * (pola yang sama dengan modul pdp-portal). Logika: modules/telekonsultasi/portal.routes.js.
 */
import { portalTeleRouter } from '../telekonsultasi/portal.routes.js';

export default { prefix: '/portal/telekonsultasi', router: portalTeleRouter };
