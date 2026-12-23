/**
 * BRIDGING BPJS KESEHATAN — pintu masuk modul (dipasang di /api/v1/bpjs oleh routes.js).
 *
 *   /bpjs/ws-rs/*         WS RS untuk dipanggil BPJS / Mobile JKN (TANPA login cookie, pakai token)
 *   /bpjs/*               VClaim 2.0: referensi, peserta, SEP, rujukan, kontrol/SPRI, PRB, LPK, monitoring
 *   /bpjs/dokumen         salinan lokal dokumen BPJS yang diterbitkan
 *   /bpjs/antrean/*       antrean online: booking, status TaskID, dashboard BPJS, sinkron jadwal
 *   /bpjs/aplicares/*     ketersediaan kamar
 *   /bpjs/apotek/*        Apotek Online (dasar)
 *   /bpjs/mapping/*       pemetaan kode poli & dokter BPJS
 *   /bpjs/riwayat-kunjungan/:kid  riwayat integrasi BPJS satu kunjungan (SEP, TaskID, klaim, log) — baca saja
 *
 * Kredensial dibaca dari brankas terenkripsi (Konsol Sistem → Integrasi).
 * Jika integrasi belum aktif, endpoint menjawab 503 INTEGRASI_NONAKTIF.
 */
import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.js';
import { registerTester } from '../../core/integrasi.js';
import { callWithConfig, loadConfig, SERVICE_DEFAULTS } from './bpjs.client.js';
import { eklaimCall } from './eklaim.js';
import { vclaimRouter, dokumenRouter } from './vclaim.routes.js';
import { wsrsRouter } from './wsrs.routes.js';
import { antreanOnlineRouter } from './antrean-online.routes.js';
import { aplicaresRouter, registerAplicaresListener } from './aplicares.js';
import { apotekRouter } from './apotek.js';
import { mappingRouter } from './mapping.routes.js';
import { riwayatKunjunganRouter } from './riwayat-kunjungan.routes.js';
import { registerAntreanListeners, startTaskWorker } from './bpjs.antrean.js';

export const bpjsRouter = Router();

// 1. Publik (server-ke-server) — harus dipasang SEBELUM requireAuth.
bpjsRouter.use('/ws-rs', wsrsRouter);

// 2. Pengguna SIMRS (login).
bpjsRouter.use(requireAuth);
bpjsRouter.use('/dokumen', dokumenRouter);
bpjsRouter.use('/antrean', antreanOnlineRouter);
bpjsRouter.use('/aplicares', aplicaresRouter);
bpjsRouter.use('/apotek', apotekRouter);
bpjsRouter.use('/mapping', mappingRouter);
// Riwayat integrasi BPJS per kunjungan (tab Integrasi ruang kerja RME) — baca saja.
bpjsRouter.use('/riwayat-kunjungan', riwayatKunjunganRouter);
bpjsRouter.use('/', vclaimRouter);

// ---- Pendengar event & pekerja berkala -------------------------------------
registerAntreanListeners();
registerAplicaresListener();
startTaskWorker();

// ---- Uji koneksi (tombol "Uji koneksi" di Konsol Sistem) ---------------------
/** Uji dengan konfigurasi yang tersimpan walau integrasi belum diaktifkan. */
function bpjsTester(kode, path) {
  return async (cfg) => {
    const c = await loadConfig(kode, { cfg });
    const { meta } = await callWithConfig(c, { ...SERVICE_DEFAULTS[kode], method: 'GET', path });
    return { ok: true, pesan: `Terhubung (${c.mode}) — ${meta.message}` };
  };
}
registerTester('BPJS_VCLAIM', bpjsTester('BPJS_VCLAIM', '/referensi/propinsi'));
registerTester('BPJS_ANTREAN', bpjsTester('BPJS_ANTREAN', '/ref/poli'));
registerTester('BPJS_APLICARES', bpjsTester('BPJS_APLICARES', '/rest/ref/kelas'));
registerTester('BPJS_APOTEK', bpjsTester('BPJS_APOTEK', '/referensi/dpho'));
registerTester('EKLAIM', async (cfg) => {
  await eklaimCall('search_diagnosis', { keyword: 'A09' }, { cfg });
  return { ok: true, pesan: 'Terhubung ke E-Klaim' };
});
