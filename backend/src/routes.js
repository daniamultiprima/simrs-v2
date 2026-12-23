/**
 * PETA SELURUH ENDPOINT API  →  /api/v1/<prefix>
 *
 * Setiap modul berada di folder src/modules/<nama>/ dan mengekspor satu Router.
 * Untuk mencari kode sebuah endpoint: lihat prefix di bawah, buka foldernya.
 *
 * ┌───────────────┬────────────────────────────────────────────────────────┐
 * │ Prefix        │ Isi                                                    │
 * ├───────────────┼────────────────────────────────────────────────────────┤
 * │ /auth         │ login, refresh, logout, profil, ganti password         │
 * │ /pengaturan   │ profil RS, branding (logo/warna), kop dokumen          │
 * │ /pengguna     │ akun pengguna                                          │
 * │ /peran        │ peran & hak akses                                      │
 * │ /master/*     │ master data (unit, nakes, kamar, layanan, obat, ...)   │
 * │ /lookup/*     │ wilayah, ICD-10, ICD-9, referensi (read-only)          │
 * │ /pasien       │ data induk pasien (No. RM)                             │
 * │ /antrean      │ ambil nomor, panggil, layar antrean                    │
 * │ /kunjungan    │ pendaftaran RJ/IGD/RI, worklist, status, pulang        │
 * │ /bpjs         │ bridging VClaim (peserta, rujukan, SEP)                │
 * │ /rme          │ rekam medis: TTV, triase, CPPT, asesmen, diagnosa, ... │
 * │ /rawat-inap   │ bed board, penempatan & pindah kamar                   │
 * │ /penunjang    │ order & hasil laboratorium / radiologi                 │
 * │ /farmasi      │ resep elektronik, telaah, penyerahan, stok             │
 * │ /billing      │ tagihan, pembayaran kasir                              │
 * │ /surat        │ surat keterangan (sakit, sehat, lahir, kematian, ...)  │
 * │ /laporan      │ laporan kunjungan, morbiditas, RL, keuangan            │
 * │ /dashboard    │ ringkasan angka untuk beranda                          │
 * │ /audit        │ jejak audit (siapa mengubah apa)                       │
 * │ /sistem       │ KONSOL SUPER ADMIN: integrasi/kredensial, menu, info   │
 * └───────────────┴────────────────────────────────────────────────────────┘
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Router } from 'express';
import { authRouter } from './modules/auth/auth.routes.js';
import { pengaturanRouter } from './modules/pengaturan/pengaturan.routes.js';
import { penggunaRouter, peranRouter } from './modules/pengguna/pengguna.routes.js';
import { masterRouter, lookupRouter } from './modules/master/master.routes.js';
import { pasienRouter } from './modules/pasien/pasien.routes.js';
import { antreanRouter } from './modules/antrean/antrean.routes.js';
import { kunjunganRouter } from './modules/kunjungan/kunjungan.routes.js';
import { bpjsRouter } from './modules/bpjs/bpjs.routes.js';
import { rmeRouter } from './modules/rme/rme.routes.js';
import { rawatInapRouter } from './modules/rawat-inap/rawat-inap.routes.js';
import { penunjangRouter } from './modules/penunjang/penunjang.routes.js';
import { farmasiRouter } from './modules/farmasi/farmasi.routes.js';
import { billingRouter } from './modules/billing/billing.routes.js';
import { suratRouter } from './modules/surat/surat.routes.js';
import { laporanRouter } from './modules/laporan/laporan.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { sistemRouter } from './modules/sistem/sistem.routes.js';

export const apiRouter = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/pengaturan', pengaturanRouter);
apiRouter.use('/pengguna', penggunaRouter);
apiRouter.use('/peran', peranRouter);
apiRouter.use('/master', masterRouter);
apiRouter.use('/lookup', lookupRouter);
apiRouter.use('/pasien', pasienRouter);
apiRouter.use('/antrean', antreanRouter);
apiRouter.use('/kunjungan', kunjunganRouter);
apiRouter.use('/bpjs', bpjsRouter);
apiRouter.use('/rme', rmeRouter);
apiRouter.use('/rawat-inap', rawatInapRouter);
apiRouter.use('/penunjang', penunjangRouter);
apiRouter.use('/farmasi', farmasiRouter);
apiRouter.use('/billing', billingRouter);
apiRouter.use('/surat', suratRouter);
apiRouter.use('/laporan', laporanRouter);
apiRouter.use('/dashboard', dashboardRouter);
apiRouter.use('/audit', auditRouter);
apiRouter.use('/sistem', sistemRouter);

// -----------------------------------------------------------------------------
// MODUL TAMBAHAN (dimuat otomatis)
// Setiap folder src/modules/<nama>/ yang memiliki file `module.js` dengan isi
//   export default { prefix: '/akuntansi', router }
// akan otomatis dipasang di /api/v1<prefix>. Modul baru tidak perlu mengubah file ini.
// -----------------------------------------------------------------------------
const modulesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'modules');
for (const name of fs.readdirSync(modulesDir).sort()) {
  const file = path.join(modulesDir, name, 'module.js');
  if (!fs.existsSync(file)) continue;
  const { default: mod } = await import(pathToFileURL(file).href);
  if (!mod?.prefix || !mod?.router) throw new Error(`modules/${name}/module.js harus mengekspor { prefix, router }`);
  apiRouter.use(mod.prefix, mod.router);
}
