/**
 * APLIKASI PETUGAS (PWA) — /api/v1/aplikasi-petugas  (N2-30)
 *
 * Worklist "Pasien saya" (izin pasien_saya.lihat):
 *   GET    /pasien-saya?jenis=RI|RJ|IGD&hubungan=DPJP|KONSULEN|PENUGASAN&tugas=1
 *   GET    /pasien-saya/cari?q=                    kunjungan aktif untuk ditandai (≥ 2 karakter)
 *   GET    /pasien-saya/penugasan                  penugasan saya
 *   POST   /pasien-saya/penugasan                  { kunjungan_id, peran, catatan? } tandai diri ke pasien
 *   DELETE /pasien-saya/penugasan/:id              lepas penugasan (milik sendiri)
 *
 * Notifikasi push perangkat (izin notifikasi_push.terima):
 *   GET    /push/kunci                             kunci publik VAPID (503 INTEGRASI_NONAKTIF bila belum siap)
 *   GET    /push/langganan                         perangkat saya yang berlangganan
 *   POST   /push/langganan                         { endpoint, keys:{p256dh, auth}, vapid_kunci } (terikat sesi login)
 *   POST   /push/langganan/cabut                   { endpoint } — dipanggil sebelum logout / saat mematikan notifikasi
 *   DELETE /push/langganan/:id                     cabut perangkat lain milik sendiri
 *   GET    /push/preferensi · PUT /push/preferensi { nonaktif: ['CPPT', …] }
 *   POST   /push/uji                               kirim notifikasi uji ke perangkat sendiri (maks 1×/30 detik)
 *
 * Admin (izin sistem.integrasi):
 *   GET    /push/status                            status integrasi, jumlah langganan, terkirim 24 jam
 *   POST   /push/vapid                             { ganti?, subject? } bangkitkan pasangan kunci VAPID
 *
 * Pekerja `web-push` (tiap 20 detik, ber-kunci lintas instans) — lihat push.service.js.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError } from '../../core/errors.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import * as PUSH from './push.service.js';
import * as PS from './pasien-saya.service.js';

const router = Router();
router.use(requireAuth);

const LIHAT = requirePermission('pasien_saya.lihat');
const TERIMA = requirePermission('notifikasi_push.terima');
const ADMIN = requirePermission('sistem.integrasi');

// ---- Pasien saya ---------------------------------------------------------------------------
router.get(
  '/pasien-saya',
  LIHAT,
  validate({
    query: z.object({
      jenis: z.enum(['RI', 'RJ', 'IGD']).optional(),
      hubungan: z.enum(['DPJP', 'KONSULEN', 'PENUGASAN']).optional(),
      tugas: zx.bool().optional(),
    }),
  }),
  async (req, res) => ok(res, await PS.daftarPasienSaya(req.user, req.validQuery)),
);

router.get(
  '/pasien-saya/cari',
  LIHAT,
  validate({ query: z.object({ q: z.string().trim().min(2, 'Ketik minimal 2 karakter').max(60) }) }),
  async (req, res) => ok(res, await PS.cariKunjunganAktif(req.user, req.validQuery.q)),
);

router.get('/pasien-saya/penugasan', LIHAT, async (req, res) => ok(res, await PS.penugasanSaya(req.user)));

router.post(
  '/pasien-saya/penugasan',
  LIHAT,
  validate({
    body: z.object({
      kunjungan_id: zx.id('Pasien wajib dipilih'),
      peran: z.enum(Object.keys(PS.PERAN_PENUGASAN), { error: 'Peran tidak valid' }),
      catatan: zx.optStr(150),
    }),
  }),
  async (req, res) => {
    // Hak akses kunjungan (unit kerja, pasien rahasia/break-the-glass) + log akses RM.
    const k = await kunjunganAkses(req, req.body.kunjungan_id, 'BACA');
    const r = await PS.tambahPenugasan(req.user, k, req.body);
    await audit(req, { aksi: 'CREATE', entitas: 'pasien_saya_penugasan', entitasId: r.id, data: { kunjungan_id: k.id, peran: r.peran } });
    return created(res, r);
  },
);

router.delete('/pasien-saya/penugasan/:id', LIHAT, async (req, res) => {
  const r = await PS.hapusPenugasan(req.user, paramId(req));
  await audit(req, { aksi: 'DELETE', entitas: 'pasien_saya_penugasan', entitasId: r.id, data: { kunjungan_id: r.kunjungan_id, peran: r.peran } });
  return ok(res, { id: r.id });
});

// ---- Push: pengguna ------------------------------------------------------------------------
router.get('/push/kunci', TERIMA, async (_req, res) => {
  const cfg = await PUSH.konfigPush();
  res.set('Cache-Control', 'no-store');
  return ok(res, { public_key: cfg.publicKey });
});

router.get('/push/langganan', TERIMA, async (req, res) => ok(res, await PUSH.daftarLangganan(req.user.id)));

const b64u = (label, min, max) => z.string({ error: `${label} wajib` }).trim().min(min).max(max).regex(/^[A-Za-z0-9_-]+=*$/, `${label} harus base64url`);
router.post(
  '/push/langganan',
  TERIMA,
  validate({
    body: z.object({
      endpoint: z.string({ error: 'Endpoint wajib' }).trim().min(10).max(1000),
      keys: z.object({ p256dh: b64u('Kunci p256dh', 80, 120), auth: b64u('Auth secret', 16, 40) }),
      vapid_kunci: b64u('Kunci VAPID', 80, 100),
    }),
  }),
  async (req, res) => {
    const r = await PUSH.simpanLangganan(req.user, req.sessionFamily ?? null, req.body, req.get('user-agent'));
    await audit(req, { aksi: 'CREATE', entitas: 'push_langganan', entitasId: r.id, data: { perangkat: r.perangkat } });
    return created(res, r);
  },
);

router.post('/push/langganan/cabut', TERIMA, validate({ body: z.object({ endpoint: z.string().trim().min(10).max(1000) }) }), async (req, res) => {
  const n = await PUSH.cabutLanggananEndpoint(req.user.id, req.body.endpoint);
  if (n) await audit(req, { aksi: 'DELETE', entitas: 'push_langganan', entitasId: 'perangkat-ini', data: { dicabut: n } });
  return ok(res, { dicabut: n });
});

router.delete('/push/langganan/:id', TERIMA, async (req, res) => {
  const id = paramId(req);
  const n = await PUSH.cabutLanggananId(req.user.id, id);
  if (!n) throw new AppError(404, 'NOT_FOUND', 'Perangkat tidak ditemukan');
  await audit(req, { aksi: 'DELETE', entitas: 'push_langganan', entitasId: id });
  return ok(res, { id });
});

router.get('/push/preferensi', TERIMA, async (req, res) => ok(res, await PUSH.getPreferensi(req.user)));
router.put(
  '/push/preferensi',
  TERIMA,
  validate({ body: z.object({ nonaktif: z.array(z.string().trim().toUpperCase().max(20)).max(10) }) }),
  async (req, res) => {
    const r = await PUSH.setPreferensi(req.user, req.body.nonaktif);
    await audit(req, { aksi: 'UPDATE', entitas: 'push_preferensi', entitasId: req.user.id, data: { nonaktif: req.body.nonaktif } });
    return ok(res, r);
  },
);

// Batas uji: 1× per 30 detik per akun (mencegah membanjiri layanan push).
const ujiTerakhir = new Map();
router.post('/push/uji', TERIMA, async (req, res) => {
  const kini = Date.now();
  if (kini - (ujiTerakhir.get(req.user.id) ?? 0) < 30_000) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Tunggu 30 detik sebelum mengirim uji berikutnya.');
  ujiTerakhir.set(req.user.id, kini);
  if (ujiTerakhir.size > 5000) ujiTerakhir.clear();
  return ok(res, await PUSH.kirimUji(req.user));
});

// ---- Push: admin ---------------------------------------------------------------------------
router.get('/push/status', ADMIN, async (_req, res) => ok(res, await PUSH.statusAdmin()));

router.post(
  '/push/vapid',
  ADMIN,
  validate({
    body: z.object({
      ganti: zx.bool().default(false),
      subject: z
        .string()
        .trim()
        .max(200)
        .refine((s) => /^mailto:[^\s@]+@[^\s@]+$/i.test(s) || /^https:\/\/\S+$/i.test(s), 'Kontak VAPID: mailto:alamat@rs.id atau https://…')
        .optional(),
    }),
  }),
  async (req, res) => {
    const r = await PUSH.bangkitkanVapid(req.body, req.user.id);
    // Audit TIDAK memuat kunci privat.
    await audit(req, { aksi: 'UPDATE', entitas: 'integrasi', entitasId: PUSH.KODE, data: { vapid_dibangkitkan: true, dirotasi: r.dirotasi, langganan_dihapus: r.langganan_dihapus } });
    return ok(res, r);
  },
);

if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('web-push', 20_000, () => PUSH.prosesPush(), { awalMs: 15_000 });

export default { prefix: '/aplikasi-petugas', router };
