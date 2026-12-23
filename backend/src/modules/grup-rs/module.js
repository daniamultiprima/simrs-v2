/**
 * GRUP RS / MULTI-RS — ARSITEKTUR FEDERASI  →  /api/v1/grup-rs   (ANALISIS-GAP-2026-NOV N3-04)
 *
 * Setiap RS tetap SATU instalasi + SATU database (tidak multi-tenant). Satu instalasi berperan HUB,
 * yang lain ANGGOTA; terhubung lewat API M2M bertanda tangan HMAC per permintaan (m2m.js).
 * Lihat docs/GRUP-RS.md.
 *
 * M2M (tanpa cookie; tanda tangan X-Grup-*; batas laju per kunci; setiap panggilan → grup_m2m_log):
 *   Di HUB (dipanggil anggota):  POST /m2m/hub/aktivasi · GET /m2m/hub/direktori · POST /m2m/hub/master/laporan
 *                                POST /m2m/hub/rujukan · POST /m2m/hub/rujukan/status · POST /m2m/hub/putus
 *   Di ANGGOTA (dipanggil hub):  GET /m2m/anggota/ping · GET /m2m/anggota/kpi?periode&keuangan
 *                                POST /m2m/anggota/master/paket · POST /m2m/anggota/rujukan/masuk
 *                                POST /m2m/anggota/rujukan/status · POST /m2m/anggota/rotasi · POST /m2m/anggota/cabut
 *   PUBLIK (anggota):            POST /sso/masuk {token}   (SSO grup; batas laju per IP)
 *
 * Sesi pengguna:
 *   GET    /konfigurasi                         (grup_rs.*)        PUT /konfigurasi/hub · POST /konfigurasi/aktivasi
 *   PATCH  /konfigurasi/opsi · POST /konfigurasi/putus · POST /konfigurasi/reset           (grup_rs.kelola)
 *   GET/POST /anggota · PATCH /anggota/:id · POST /anggota/:id/{terbitkan-ulang|rotasi|cabut|uji}  (hub, kelola)
 *   GET    /dashboard?periode · GET /dashboard/rs/:kode?bulan · POST /kpi/tarik            (hub, grup_rs.lihat)
 *   GET    /log-m2m                                                                       (grup_rs.kelola)
 *   GET    /master/jenis · /master/sumber · /master/paket[/:id] · POST /master/paket[/:id/terbit|kirim-ulang] · DELETE
 *   GET    /master/masuk[/:id] · POST /master/masuk/:id/keputusan · GET /master/sinkron-log   (grup_rs.master)
 *   GET    /rujukan/direktori · /rujukan · /rujukan/:id · /rujukan/:id/kandidat-pasien
 *   POST   /rujukan/kirim · /rujukan/:id/{terima|tolak|batal|kirim-ulang}      (grup_rs.rujukan + rujukan.*)
 *   GET    /sso/tujuan · POST /sso/buka                                                    (hub, grup_rs.sso)
 *   GET/POST/PATCH/DELETE /sso/pemetaan · GET /sso/akun · POST /sso/akun/:id/nonaktif      (anggota, kelola)
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ok, created, paramId, pageMeta, parsePaging } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { partialUpdate } from '../../core/crud.js';
import { BadRequest, Forbidden } from '../../core/errors.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { securityLog } from '../../middlewares/request-context.js';
import { formatDate } from '../../utils/date.js';
import { bolehNilaiUang } from '../laporan/laporan.akses.js';
import { setAuthCookies } from '../auth/auth.routes.js';
import { bersihkanNonce, logMasuk, m2mLimiter, verifikasiM2M } from './m2m.js';
import { bacaKonfigurasi, konfigurasiPublik, kodeSimpul } from './konfigurasi.js';
import { PERIODE_RE, hitungKpiLokal } from './kpi.js';
import * as hub from './hub.service.js';
import * as agt from './anggota.service.js';
import * as master from './master.service.js';
import * as rjk from './rujukan.service.js';
import * as sso from './sso.service.js';
import { KPI_INTERVAL_MENIT, dashboard, drilldown, logM2M } from './dashboard.service.js';
import { DEF_JENIS, JENIS_MASTER } from './master-jenis.js';

const router = Router();
const meta = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });
const alasanSchema = z.object({ alasan: z.string().trim().min(3, 'Alasan wajib diisi (min. 3 karakter)').max(255) }).strict();

// =============================================================================
// M2M — HUB (dipanggil anggota)
// =============================================================================
const m2mHub = Router();
m2mHub.use(logMasuk, m2mLimiter, verifikasiM2M((id, req) => hub.cariKunciHub(id, { izinkanMenunggu: req.path === '/aktivasi' })));
const m2mAudit = (req, aksi, entitas, entitasId, data) => audit(req, { aksi, entitas, entitasId, data: { m2m: req.m2m?.mitraKode, ...data } });

m2mHub.post('/aktivasi', validate({ body: z.object({ versi_aplikasi: z.string().max(40).optional() }).strict() }), async (req, res) => {
  const r = await hub.prosesAktivasi(req.m2m.anggota, req.body, { requestId: req.id });
  await m2mAudit(req, 'AKTIVASI', 'grup_anggota', req.m2m.anggota.id, { versi: req.body.versi_aplikasi ?? null });
  ok(res, r);
});
m2mHub.get('/direktori', async (req, res) => ok(res, await rjk.direktoriHub(req.m2m.mitraKode)));
m2mHub.post(
  '/master/laporan',
  validate({ body: z.object({ uid: z.uuid(), ringkasan: z.object({ diterapkan: z.number().int().min(0), ditolak: z.number().int().min(0), menunggu: z.number().int().min(0), status: z.enum(['BARU', 'SEBAGIAN', 'SELESAI']) }).strict() }).strict() }),
  async (req, res) => ok(res, await hub.terimaLaporanMaster(req.m2m.anggota, req.body)),
);
m2mHub.post('/rujukan', validate({ body: rjk.relaiRujukanSchema }), async (req, res) => {
  const r = await rjk.relaiRujukan(req.m2m.anggota, req.body, { requestId: req.id });
  await m2mAudit(req, 'RELAI', 'grup_rujukan_rute', req.body.uid, { tujuan: req.body.tujuan_kode });
  ok(res, r);
});
m2mHub.post('/rujukan/status', validate({ body: rjk.statusSchema }), async (req, res) => {
  const r = await rjk.relaiStatus(req.m2m.anggota, req.body, { requestId: req.id });
  await m2mAudit(req, 'RELAI', 'grup_rujukan_rute', req.body.uid, { status: req.body.status });
  ok(res, r);
});
m2mHub.post('/putus', validate({ body: alasanSchema }), async (req, res) => {
  const r = await agt.catatPutusDiHub(req.m2m.anggota, req.body.alasan);
  await m2mAudit(req, 'PUTUS', 'grup_anggota', req.m2m.anggota.id, { alasan: req.body.alasan });
  ok(res, r);
});

// =============================================================================
// M2M — ANGGOTA (dipanggil hub)
// =============================================================================
const m2mAgt = Router();
m2mAgt.use(logMasuk, m2mLimiter, verifikasiM2M((id, req) => agt.cariKunciAnggota(id, { izinkanMenunggu: req.path === '/ping' })));

m2mAgt.get('/ping', async (_req, res) => ok(res, await agt.ping()));
m2mAgt.get(
  '/kpi',
  validate({ query: z.object({ periode: z.string().regex(PERIODE_RE, 'Periode YYYY-MM'), keuangan: z.enum(['0', '1']).default('0') }).strict() }),
  async (req, res) => {
    const konf = await bacaKonfigurasi();
    // Keuangan hanya bila hub meminta DAN anggota mengizinkan (anggota yang memutuskan).
    const keuangan = req.validQuery.keuangan === '1' && Boolean(konf.bagikan_keuangan);
    ok(res, await hitungKpiLokal({ periode: req.validQuery.periode, keuangan }));
  },
);
m2mAgt.post('/master/paket', validate({ body: master.paketMasukSchema }), async (req, res) => {
  const r = await master.terimaPaket(req.body, { hubKode: req.m2m.mitraKode });
  if (!r.duplikat) await m2mAudit(req, 'CREATE', 'grup_master_masuk', r.id, { uid: req.body.uid, jenis: req.body.jenis, versi: req.body.versi, item: req.body.items.length });
  ok(res, r);
});
m2mAgt.post('/rujukan/masuk', validate({ body: rjk.rujukanMasukSchema }), async (req, res) => {
  const r = await rjk.simpanMasuk(req.body, req.m2m.konf);
  await m2mAudit(req, 'CREATE', 'grup_rujukan', r.id, { uid: req.body.uid, asal: req.body.asal_kode });
  ok(res, r);
});
m2mAgt.post('/rujukan/status', validate({ body: rjk.statusSchema }), async (req, res) => {
  const r = await rjk.terapkanStatusMasuk(req.body);
  await m2mAudit(req, 'UPDATE', 'grup_rujukan', req.body.uid, { status: req.body.status, diabaikan: r.diabaikan });
  ok(res, r);
});
m2mAgt.post('/rotasi', validate({ body: z.object({ kunci: z.record(z.string(), z.unknown()) }).strict() }), async (req, res) => {
  const r = await agt.terimaRotasi(req.body);
  await m2mAudit(req, 'ROTASI', 'grup_rs_konfigurasi', 1, {});
  ok(res, r);
});
m2mAgt.post('/cabut', validate({ body: alasanSchema }), async (req, res) => {
  const r = await agt.terimaCabut(req.body);
  await m2mAudit(req, 'CABUT', 'grup_rs_konfigurasi', 1, { alasan: req.body.alasan });
  securityLog('GRUP_DICABUT_HUB', req, { code: 'DICABUT' });
  ok(res, r);
});

router.use('/m2m/hub', m2mHub);
router.use('/m2m/anggota', m2mAgt);

// =============================================================================
// SSO PUBLIK (anggota)
// =============================================================================
const ssoLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak percobaan SSO. Coba lagi sebentar.' } },
});
router.post('/sso/masuk', ssoLimiter, validate({ body: z.object({ token: z.string().min(20).max(4000) }).strict() }), async (req, res) => {
  try {
    const r = await sso.masuk(req.body.token, meta(req));
    if (r.perlu2fa) {
      securityLog('LOGIN_PERLU_2FA', req, { username: r.klaim.usr, code: 'SSO_GRUP' });
      return ok(res, { perlu_2fa: true, tantangan: r.tantangan });
    }
    setAuthCookies(res, r);
    req.user = r.user;
    await audit(req, { aksi: 'LOGIN', entitas: 'pengguna', entitasId: r.user.id, data: { metode: 'SSO_GRUP', hub: r.klaim.iss, username_hub: r.klaim.usr, peran_hub: r.klaim.peran, mfa_hub: Number(r.klaim.mfa) === 1 } });
    return ok(res, { id: r.user.id, username: r.user.username, nama: r.user.nama });
  } catch (err) {
    await audit(req, { aksi: 'LOGIN_GAGAL', entitas: 'pengguna', data: { metode: 'SSO_GRUP', code: err.code ?? null } });
    securityLog('LOGIN_SSO_GRUP_GAGAL', req, { code: err.code });
    throw err;
  }
});

// =============================================================================
// SESI PENGGUNA
// =============================================================================
router.use(requireAuth);
const SEMUA = requirePermission('grup_rs.lihat', 'grup_rs.kelola', 'grup_rs.master', 'grup_rs.rujukan', 'grup_rs.sso');
const LIHAT = requirePermission('grup_rs.lihat', 'grup_rs.kelola');
const KELOLA = requirePermission('grup_rs.kelola');
const MASTER = requirePermission('grup_rs.master');
const SSO = requirePermission('grup_rs.sso');
const RUJUKAN_LIHAT = [requirePermission('grup_rs.rujukan'), requirePermission('rujukan.lihat', 'rujukan.kelola')];
const RUJUKAN_KELOLA = [requirePermission('grup_rs.rujukan'), requirePermission('rujukan.kelola')];
const halaman = (req) => parsePaging(req.query);
const opsiEnum = (v, daftar) => (typeof v === 'string' && daftar.includes(v) ? v : null);

// ---- Konfigurasi --------------------------------------------------------------------------
router.get('/konfigurasi', SEMUA, async (req, res) => {
  const konf = await bacaKonfigurasi();
  ok(res, { ...konfigurasiPublik(konf, { lengkap: hasPermission(req.user.izin, 'grup_rs.kelola') }), simpul: kodeSimpul(konf), kpi_interval_menit: KPI_INTERVAL_MENIT });
});

const hubSchema = z
  .object({
    kode_rs: z.string().trim().toUpperCase().regex(hub.KODE_RS_RE, 'Kode RS: huruf besar/angka/_/- (2–20 karakter)'),
    nama_rs: z.string().trim().min(3, 'Nama wajib diisi').max(150),
    url_api: z.url({ error: 'URL API tidak valid' }).max(255).transform((s) => s.replace(/\/+$/, '')),
    ikut_layanan: z.boolean().default(false),
    izinkan_privat: z.boolean().default(false),
  })
  .strict();
router.put('/konfigurasi/hub', KELOLA, validate({ body: hubSchema }), async (req, res) => {
  await hub.cekUrl(req.body.url_api, 'URL API hub', { izinkan_privat: req.body.izinkan_privat });
  const konf = await agt.aturHub(req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'grup_rs_konfigurasi', entitasId: 1, data: { peran: 'HUB', ...req.body } });
  ok(res, konfigurasiPublik(konf, { lengkap: true }));
});

router.post(
  '/konfigurasi/aktivasi',
  KELOLA,
  validate({ body: z.object({ paket_aktivasi: z.string().trim().min(20, 'Tempel paket aktivasi dari hub').max(4000), izinkan_privat: z.boolean().default(false) }).strict() }),
  async (req, res) => {
    try {
      const r = await agt.aktivasi(req.body, { user: req.user, requestId: req.id });
      await audit(req, { aksi: 'AKTIVASI', entitas: 'grup_rs_konfigurasi', entitasId: 1, data: { hub: r.hub.kode, kode_rs: r.kode_rs } });
      ok(res, r);
    } catch (err) {
      await audit(req, { aksi: 'AKTIVASI', entitas: 'grup_rs_konfigurasi', entitasId: 1, data: { gagal: err.code ?? 'GALAT' } });
      throw err;
    }
  },
);

router.patch(
  '/konfigurasi/opsi',
  KELOLA,
  validate({ body: z.object({ bagikan_keuangan: z.boolean().optional(), sso_aktif: z.boolean().optional(), sso_percaya_2fa_hub: z.boolean().optional(), izinkan_privat: z.boolean().optional() }).strict() }),
  async (req, res) => {
    const konf = await agt.ubahOpsi(req.body, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'grup_rs_konfigurasi', entitasId: 1, data: req.body });
    ok(res, konfigurasiPublik(konf, { lengkap: true }));
  },
);

router.post('/konfigurasi/putus', KELOLA, validate({ body: alasanSchema }), async (req, res) => {
  const r = await agt.putus(req.body.alasan, { requestId: req.id });
  await audit(req, { aksi: 'PUTUS', entitas: 'grup_rs_konfigurasi', entitasId: 1, data: { alasan: req.body.alasan, ...r } });
  ok(res, r);
});

router.post('/konfigurasi/reset', KELOLA, async (req, res) => {
  const r = await agt.reset(req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'grup_rs_konfigurasi', entitasId: 1, data: { reset: true } });
  ok(res, r);
});

// ---- Registri anggota (hub) --------------------------------------------------------------------
router.get('/anggota', KELOLA, async (_req, res) => ok(res, await hub.daftarAnggota()));

router.post('/anggota', KELOLA, validate({ body: hub.anggotaSchema }), async (req, res) => {
  const r = await hub.tambahAnggota(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'grup_anggota', entitasId: r.anggota.id, data: { kode: r.anggota.kode, url_api: r.anggota.url_api, izin_keuangan: r.anggota.izin_keuangan } });
  created(res, r);
});

router.patch('/anggota/:id', KELOLA, validate({ body: partialUpdate(hub.anggotaSchema.omit({ kode: true })) }), async (req, res) => {
  const r = await hub.ubahAnggota(paramId(req), req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'grup_anggota', entitasId: r.id, data: req.body });
  ok(res, r);
});

router.post('/anggota/:id/terbitkan-ulang', KELOLA, async (req, res) => {
  const r = await hub.terbitkanUlang(paramId(req));
  await audit(req, { aksi: 'ROTASI', entitas: 'grup_anggota', entitasId: r.anggota.id, data: { mode: 'TERBIT_ULANG' } });
  securityLog('GRUP_KUNCI_TERBIT_ULANG', req, { target: r.anggota.kode });
  ok(res, r);
});

router.post('/anggota/:id/rotasi', KELOLA, async (req, res) => {
  const r = await hub.rotasiKunci(paramId(req), { requestId: req.id });
  await audit(req, { aksi: 'ROTASI', entitas: 'grup_anggota', entitasId: r.id, data: { mode: 'OTOMATIS' } });
  ok(res, r);
});

router.post('/anggota/:id/cabut', KELOLA, validate({ body: alasanSchema }), async (req, res) => {
  const r = await hub.cabutAnggota(paramId(req), req.body.alasan, { requestId: req.id });
  await audit(req, { aksi: 'CABUT', entitas: 'grup_anggota', entitasId: r.anggota.id, data: { alasan: req.body.alasan, diberitahu: r.diberitahu } });
  securityLog('GRUP_ANGGOTA_DICABUT', req, { target: r.anggota.kode });
  ok(res, r);
});

router.post('/anggota/:id/uji', KELOLA, async (req, res) => ok(res, await hub.ujiAnggota(paramId(req), { requestId: req.id })));

// ---- Dashboard & KPI (hub) ---------------------------------------------------------------------
const periodeQuery = (req) => {
  const p = typeof req.query.periode === 'string' && PERIODE_RE.test(req.query.periode) ? req.query.periode : formatDate().slice(0, 7);
  return p;
};
router.get('/dashboard', LIHAT, async (req, res) => ok(res, await dashboard(periodeQuery(req), { uang: bolehNilaiUang(req.user) })));

router.get('/dashboard/rs/:kode', LIHAT, async (req, res) => {
  const kode = String(req.params.kode).toUpperCase();
  if (!hub.KODE_RS_RE.test(kode)) throw BadRequest('Kode RS tidak valid');
  const bulan = Math.min(24, Math.max(1, Number.parseInt(String(req.query.bulan ?? '12'), 10) || 12));
  ok(res, await drilldown(kode, { bulan, uang: bolehNilaiUang(req.user) }));
});

router.post(
  '/kpi/tarik',
  LIHAT,
  validate({ body: z.object({ anggota_id: z.number().int().positive().nullable().optional(), periode: z.string().regex(PERIODE_RE, 'Periode YYYY-MM').optional(), bulan_mundur: z.number().int().min(0).max(11).default(0) }).strict() }),
  async (req, res) => {
    // Tarik mundur (backfill) membebani anggota → hanya pengelola grup.
    if (req.body.bulan_mundur > 0 && !hasPermission(req.user.izin, 'grup_rs.kelola')) throw Forbidden('Tarik KPI beberapa bulan sekaligus memerlukan izin grup_rs.kelola');
    const periode = req.body.periode ?? formatDate().slice(0, 7);
    if (periode > formatDate().slice(0, 7)) throw BadRequest('Periode belum berjalan');
    const r = await hub.tarikKpi({ anggotaId: req.body.anggota_id ?? null, periode, bulanMundur: req.body.bulan_mundur, requestId: req.id });
    await audit(req, { aksi: 'SYNC', entitas: 'grup_kpi_snapshot', entitasId: periode, data: { anggota_id: req.body.anggota_id ?? null, bulan_mundur: req.body.bulan_mundur, sukses: r.sukses, gagal: r.gagal } });
    ok(res, r);
  },
);

router.get('/log-m2m', KELOLA, async (req, res) => {
  const pg = halaman(req);
  const r = await logM2M({ arah: opsiEnum(req.query.arah, ['MASUK', 'KELUAR']), mitra: typeof req.query.mitra === 'string' && hub.KODE_RS_RE.test(req.query.mitra) ? req.query.mitra : null, limit: pg.limit, offset: pg.offset });
  ok(res, r.rows, pageMeta(pg, r.total));
});

// ---- Master bersama ------------------------------------------------------------------------
router.get('/master/jenis', MASTER, (_req, res) => ok(res, JENIS_MASTER.map((j) => ({ jenis: j, label: DEF_JENIS[j].label, izin_lokal: DEF_JENIS[j].izinLokal }))));

router.get('/master/sumber', MASTER, async (req, res) => {
  const jenis = opsiEnum(req.query.jenis, JENIS_MASTER);
  if (!jenis) throw BadRequest('Jenis master tidak dikenal');
  ok(res, await master.cariSumber(jenis, req.query.q));
});

router.get('/master/paket', MASTER, async (req, res) => {
  const pg = halaman(req);
  const r = await master.daftarPaket({ status: opsiEnum(req.query.status, ['DRAFT', 'TERBIT']), jenis: opsiEnum(req.query.jenis, JENIS_MASTER), limit: pg.limit, offset: pg.offset });
  ok(res, r.rows, pageMeta(pg, r.total));
});

router.post('/master/paket', MASTER, validate({ body: master.paketSchema }), async (req, res) => {
  const p = await master.buatPaket(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'grup_master_paket', entitasId: p.id, data: { jenis: p.jenis, judul: p.judul, item: p.jumlah_item } });
  created(res, p);
});

router.get('/master/paket/:id', MASTER, async (req, res) => ok(res, await master.detailPaket(paramId(req))));

router.post('/master/paket/:id/terbit', MASTER, async (req, res) => {
  const r = await master.terbitkanPaket(paramId(req), req.user, { requestId: req.id });
  await audit(req, { aksi: 'TERBIT', entitas: 'grup_master_paket', entitasId: r.paket.id, data: { jenis: r.paket.jenis, versi: r.paket.versi, terkirim: r.terkirim, gagal: r.gagal } });
  ok(res, r);
});

router.post('/master/paket/:id/kirim-ulang', MASTER, async (req, res) => ok(res, await master.kirimUlangPaket(paramId(req), { requestId: req.id })));

router.delete('/master/paket/:id', MASTER, async (req, res) => {
  const r = await master.hapusPaket(paramId(req));
  await audit(req, { aksi: 'DELETE', entitas: 'grup_master_paket', entitasId: r.id });
  ok(res, r);
});

router.get('/master/masuk', MASTER, async (req, res) => {
  const pg = halaman(req);
  const r = await master.daftarMasuk({ status: opsiEnum(req.query.status, ['BARU', 'SEBAGIAN', 'SELESAI']), jenis: opsiEnum(req.query.jenis, JENIS_MASTER), limit: pg.limit, offset: pg.offset });
  ok(res, r.rows, pageMeta(pg, r.total));
});

router.get('/master/masuk/:id', MASTER, async (req, res) => ok(res, await master.detailMasuk(paramId(req))));

router.post('/master/masuk/:id/keputusan', MASTER, validate({ body: master.keputusanSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await master.putuskan(id, req.body, req.user, { requestId: req.id });
  await audit(req, { aksi: 'SYNC', entitas: 'grup_master_masuk', entitasId: id, data: { ringkas: r.ringkas, item: req.body.items.map((i) => `${i.kunci}:${i.keputusan}`).slice(0, 100) } });
  ok(res, r);
});

router.get('/master/sinkron-log', MASTER, async (req, res) => {
  const pg = halaman(req);
  const r = await master.sinkronLog({ jenis: opsiEnum(req.query.jenis, JENIS_MASTER), kunci: typeof req.query.kunci === 'string' ? req.query.kunci.slice(0, 60) : null, limit: pg.limit, offset: pg.offset });
  ok(res, r.rows, pageMeta(pg, r.total));
});

// ---- Rujukan internal grup ----------------------------------------------------------------------
router.get('/rujukan/direktori', ...RUJUKAN_LIHAT, async (req, res) => ok(res, await rjk.direktori({ requestId: req.id })));

router.get('/rujukan', ...RUJUKAN_LIHAT, async (req, res) => {
  const pg = halaman(req);
  const r = await rjk.daftar({ arah: opsiEnum(req.query.arah, ['KELUAR', 'MASUK']), status: opsiEnum(req.query.status, ['MENUNGGU', 'DITERIMA', 'DITOLAK', 'BATAL']), limit: pg.limit, offset: pg.offset });
  ok(res, r.rows, pageMeta(pg, r.total));
});

router.post('/rujukan/kirim', ...RUJUKAN_KELOLA, validate({ body: z.object({ rujukan_id: z.number().int().positive('Rujukan wajib dipilih'), tujuan_kode: z.string().trim().toUpperCase().regex(hub.KODE_RS_RE, 'RS tujuan wajib dipilih') }).strict() }), async (req, res) => {
  const r = await rjk.kirim(req.body, req.user, req);
  await audit(req, { aksi: 'CREATE', entitas: 'grup_rujukan', entitasId: r.id, data: { rujukan_id: req.body.rujukan_id, tujuan: req.body.tujuan_kode, terkirim: r.terkirim } });
  created(res, r);
});

router.get('/rujukan/:id', ...RUJUKAN_LIHAT, async (req, res) => ok(res, await rjk.detail(paramId(req), req.user, req)));

router.get('/rujukan/:id/kandidat-pasien', ...RUJUKAN_KELOLA, async (req, res) => ok(res, await rjk.kandidatPasien(paramId(req), req.user)));

router.post('/rujukan/:id/terima', ...RUJUKAN_KELOLA, validate({ body: z.object({ pasien_id: z.number().int().positive('Pasien lokal wajib dipilih') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const r = await rjk.terima(id, req.body, req.user, req);
  await audit(req, { aksi: 'UPDATE', entitas: 'grup_rujukan', entitasId: id, data: { status: 'DITERIMA', rujukan_id: r.rujukan_id } });
  ok(res, r);
});

router.post('/rujukan/:id/tolak', ...RUJUKAN_KELOLA, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await rjk.tolak(id, req.body.alasan, req.user, req);
  await audit(req, { aksi: 'UPDATE', entitas: 'grup_rujukan', entitasId: id, data: { status: 'DITOLAK', alasan: req.body.alasan } });
  ok(res, r);
});

router.post('/rujukan/:id/batal', ...RUJUKAN_KELOLA, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await rjk.batal(id, req.body.alasan, req.user, req);
  await audit(req, { aksi: 'UPDATE', entitas: 'grup_rujukan', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  ok(res, r);
});

router.post('/rujukan/:id/kirim-ulang', ...RUJUKAN_KELOLA, async (req, res) => ok(res, await rjk.kirimUlang(paramId(req), { requestId: req.id })));

// ---- SSO ----------------------------------------------------------------------------------------
router.get('/sso/tujuan', SSO, async (_req, res) => ok(res, await sso.tujuanSso()));

router.post('/sso/buka', SSO, validate({ body: z.object({ anggota_id: z.number().int().positive() }).strict() }), async (req, res) => {
  const r = await sso.terbitkanToken(req.user, req.body.anggota_id, req.sessionFamily);
  await audit(req, { aksi: 'SSO_GRUP', entitas: 'grup_anggota', entitasId: req.body.anggota_id, data: { tujuan: r.kode, jti: r.jti } });
  ok(res, { url: r.url, berlaku_detik: r.berlaku_detik });
});

router.get('/sso/pemetaan', KELOLA, async (_req, res) => ok(res, await sso.daftarPemetaan()));

router.post('/sso/pemetaan', KELOLA, validate({ body: sso.pemetaanSchema }), async (req, res) => {
  const r = await sso.simpanPemetaan(null, req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'grup_sso_pemetaan', entitasId: r.id, data: req.body });
  created(res, r);
});

router.patch('/sso/pemetaan/:id', KELOLA, validate({ body: partialUpdate(sso.pemetaanSchema) }), async (req, res) => {
  const id = paramId(req);
  const r = await sso.simpanPemetaan(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'grup_sso_pemetaan', entitasId: id, data: { ...req.body, akun_dicabut: r.cabutAkun } });
  ok(res, r);
});

router.delete('/sso/pemetaan/:id', KELOLA, async (req, res) => {
  const r = await sso.hapusPemetaan(paramId(req));
  await audit(req, { aksi: 'DELETE', entitas: 'grup_sso_pemetaan', entitasId: r.id, data: { akun_dicabut: r.akun_dicabut } });
  ok(res, r);
});

router.get('/sso/akun', KELOLA, async (_req, res) => ok(res, await sso.daftarAkun()));

router.post('/sso/akun/:id/nonaktif', KELOLA, async (req, res) => {
  const r = await sso.nonaktifkanAkun(paramId(req));
  await audit(req, { aksi: 'UPDATE', entitas: 'pengguna', entitasId: r.pengguna_id, data: { aktif: false, sumber: 'SSO_GRUP' } });
  ok(res, r);
});

// =============================================================================
// PEKERJA LATAR (ber-kunci lintas instans — core/pekerja.js). Tidak berjalan di NODE_ENV=test.
// =============================================================================
if (process.env.NODE_ENV !== 'test') {
  jadwalkanPekerja('grup-rs-kpi', KPI_INTERVAL_MENIT * 60_000, () => hub.pekerjaKpi(), { awalMs: 90_000 });
  jadwalkanPekerja('grup-rs-kirim', 60_000, async () => {
    const konf = await bacaKonfigurasi();
    const out = { nonce: await bersihkanNonce(), jti: await sso.bersihkanJti() };
    if (konf.peran === 'HUB') out.distribusi = await hub.pekerjaDistribusi();
    if (konf.peran === 'ANGGOTA') out.laporan = await master.pekerjaLaporan();
    if (kodeSimpul(konf)) out.rujukan = await rjk.pekerjaOutbox();
    return out;
  });
}

export default { prefix: '/grup-rs', router };
