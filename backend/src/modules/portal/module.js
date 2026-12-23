/**
 * PORTAL PASIEN — /api/v1/portal  (PUBLIK, terpisah dari login petugas)
 *
 * Tanpa sesi:
 *   POST /portal/otp/minta        { identitas (No. RM / NIK), tanggal_lahir }
 *   POST /portal/otp/verifikasi   { request_id, kode }  → set cookie portal_session
 *   POST /portal/checkin          { kode_booking }      (anjungan, hari-H)
 * Dengan sesi portal:
 *   GET  /portal/me · POST /portal/logout · PUT /portal/preferensi
 *   GET  /portal/jadwal · GET /portal/penjamin · GET/POST /portal/booking · POST /portal/booking/:id/batal
 *   GET  /portal/antrean · GET /portal/riwayat
 *   GET  /portal/hasil · GET /portal/hasil/:id
 *   GET  /portal/tagihan · GET /portal/tagihan/:id
 *   GET  /portal/surat · GET /portal/surat/:id
 *   /portal/pembayaran-online/*   bayar tagihan via QRIS / halaman pembayaran (modules/payment-gateway/pg.portal.js)
 *   N3-07 (portal.lanjutan.js): /resep-ulang, /pengingat, /edukasi, /komplain, /keluarga, /konteks
 * Akses keluarga/wali: fitur data pasien dibatasi hak akses (perluHak), pengaturan akun hanya pemilik
 * (hanyaPemilik), dan SETIAP permintaan wali dicatat di audit (PORTAL_WALI).
 * Petugas (login staf):
 *   GET  /portal/admin/booking · POST /portal/admin/booking/:id/checkin
 *   GET  /portal/admin/rilis · POST /portal/admin/rilis { tipe, id, rilis }
 *   /portal/admin/resep-ulang, /portal/admin/edukasi, /portal/admin/akses-keluarga (portal.admin-lanjutan.js)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import {
  PORTAL_COOKIE, aturPassword, bukaKunciAdmin, cookieOpts, hapusPassword, hapusPasswordAdmin, infoKeamanan, loginPassword, logoutPortal,
  metodeLogin, mintaOtp, requirePortal, resetPasswordAdmin, statusAkunAdmin, verifikasiOtp,
} from './portal.auth.js';
import * as svc from './portal.service.js';
import { portalPembayaranRouter } from '../payment-gateway/pg.portal.js';
import { hanyaPemilik, perluHak } from './portal.keluarga.js';
import { portalLanjutanRouter } from './portal.lanjutan.js';
import { adminLanjutanRouter } from './portal.admin-lanjutan.js';
import { variasiNoRm } from '../pasien/no-rm.js';
import { portalTumbuhKembangRouter } from '../tumbuh-kembang/portal.js';

const router = Router();

// Jangan pernah meng-cache respons portal di proxy/browser bersama.
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

/** Catat akses portal ke audit (tanpa data medis). */
// Catatan: req.ip adalah getter Express → disalin eksplisit (spread tidak menyalin getter).
const reqLite = (req) => ({ ip: req.ip, id: req.id, user: null });
// entitasId = pasien yang datanya diakses; bila lewat akses keluarga, identitas wali ikut dicatat.
const auditPortal = (req, aksi, data) =>
  audit(reqLite(req), {
    aksi: `PORTAL_${aksi}`.slice(0, 20),
    entitas: 'portal',
    entitasId: req.portal?.pasienId ?? null,
    data: req.portal?.akses ? { ...data, wali_pasien_id: req.portal.pemilikId, akses_id: req.portal.akses.id } : data,
  });

// Batas sederhana untuk check-in anjungan (per IP).
const ciHits = new Map();
function limitCheckin(req, _res, next) {
  const now = Date.now();
  const arr = (ciHits.get(req.ip) ?? []).filter((t) => now - t < 60_000);
  arr.push(now);
  ciHits.set(req.ip, arr);
  if (arr.length > 20) return next(new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak percobaan, tunggu sebentar'));
  next();
}

// =============================================================================
// LOGIN OTP
// =============================================================================
const mintaSchema = z.object({
  // No. RM (boleh tanpa nol di depan), No. kartu BPJS (13 digit), atau NIK (16 digit); spasi/titik/tanda hubung dibuang.
  identitas: z.preprocess(
    (v) => (typeof v === 'string' ? v.replace(/[\s.\-]/g, '') : v),
    z.string().regex(/^(\d{1,10}|\d{13}|\d{16})$/, 'Masukkan No. RM, No. kartu BPJS (13 digit), atau NIK (16 digit)'),
  ),
  tanggal_lahir: zx.date('Tanggal lahir wajib diisi'),
  // Tujuan kode dipilih pasien: WA atau EMAIL (kosong → otomatis).
  kanal: z.enum(['WA', 'EMAIL']).nullable().optional(),
});
// Metode masuk yang tersedia (password / kode WA / kode email) — diatur Super Admin & status kanal pengirim.
router.get('/metode-login', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  return ok(res, await metodeLogin());
});
router.post('/otp/minta', validate({ body: mintaSchema }), async (req, res) => {
  const r = await mintaOtp(req.body, { ip: req.ip });
  return ok(res, r);
});

// Masuk dengan PASSWORD (opsional — dibuat pasien di menu Akun setelah masuk dengan kode).
const loginSchema = mintaSchema.omit({ kanal: true }).extend({ password: z.string().min(1, 'Password wajib diisi').max(200) });
router.post('/login', validate({ body: loginSchema }), async (req, res) => {
  const s = await loginPassword(req.body, { ip: req.ip, userAgent: req.get('user-agent') });
  res.cookie(PORTAL_COOKIE, s.token, cookieOpts(s.maks));
  req.portal = { pasienId: s.pasienId };
  await auditPortal(req, 'LOGIN', { metode: 'PASSWORD' });
  // wajib_ganti_password: masuk dengan password sementara dari RS → portal meminta pasien menggantinya.
  return ok(res, { ...(await svc.profil(s.pasienId)), wajib_ganti_password: s.wajibGanti });
});

const verifSchema = z.object({ request_id: z.string().min(10).max(100), kode: z.string().trim().regex(/^\d{6}$/, 'Kode terdiri dari 6 angka') });
router.post('/otp/verifikasi', validate({ body: verifSchema }), async (req, res) => {
  const s = await verifikasiOtp(req.body, { ip: req.ip, userAgent: req.get('user-agent') });
  res.cookie(PORTAL_COOKIE, s.token, cookieOpts(s.maks));
  req.portal = { pasienId: s.pasienId };
  await auditPortal(req, 'LOGIN', { metode: 'KODE' });
  return ok(res, await svc.profil(s.pasienId));
});

router.post('/checkin', limitCheckin, validate({ body: z.object({ kode_booking: z.string().trim().min(5).max(30) }) }), async (req, res) => {
  const r = await svc.checkin(req.body, { id: null });
  await audit(reqLite(req), { aksi: 'CHECKIN', entitas: 'portal_booking', data: { kode: req.body.kode_booking, no_registrasi: r.no_registrasi } });
  return ok(res, r);
});

// =============================================================================
// PETUGAS (login staf) — dipasang sebelum middleware sesi portal
// =============================================================================
const admin = Router();
admin.use(requireAuth);

admin.get('/booking', requirePermission('portal.kelola', 'pendaftaran.lihat'), async (req, res) => {
  const tanggal = typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal) ? req.query.tanggal : null;
  const where = ['1=1'];
  const params = [];
  if (tanggal) {
    where.push('b.tanggal = ?');
    params.push(tanggal);
  }
  if (req.query.status) {
    where.push('b.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.q) {
    where.push('(b.kode_booking = ? OR p.no_rm IN (?) OR p.nama LIKE ?)');
    const q = String(req.query.q).trim().slice(0, 60);
    // No. RM boleh diketik tanpa nol di depan / berpemisah.
    params.push(q.toUpperCase(), variasiNoRm(q), `%${q.replace(/[\\%_]/g, '\\$&').toUpperCase()}%`);
  }
  const rows = await query(
    `SELECT b.*, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama, pj.nama AS penjamin_nama, k.no_registrasi
       FROM portal_booking b JOIN pasien p ON p.id = b.pasien_id JOIN unit u ON u.id = b.unit_id JOIN penjamin pj ON pj.id = b.penjamin_id
       LEFT JOIN kunjungan k ON k.id = b.kunjungan_id
      WHERE ${where.join(' AND ')} ORDER BY b.tanggal DESC, u.nama, b.nomor_urut LIMIT 500`,
    params,
  );
  return ok(res, rows);
});

admin.post('/booking/:id/checkin', requirePermission('pendaftaran.tambah', 'portal.kelola'), async (req, res) => {
  const b = await queryOne('SELECT kode_booking FROM portal_booking WHERE id = ?', [paramId(req)]);
  if (!b) throw NotFound('Booking');
  const r = await svc.checkin({ kode_booking: b.kode_booking }, req.user);
  await audit(req, { aksi: 'CHECKIN', entitas: 'portal_booking', entitasId: paramId(req), data: r });
  return ok(res, r);
});

/** Daftar hasil & surat yang bisa dirilis (status selesai), dengan status rilisnya. */
admin.get('/rilis', requirePermission('portal.kelola', 'lab.validasi', 'radiologi.validasi', 'surat.tambah'), async (req, res) => {
  const tipe = req.query.tipe === 'SURAT' ? 'SURAT' : 'PENUNJANG';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const like = `%${q.replace(/[\\%_]/g, '\\$&').toUpperCase()}%`;
  const rows =
    tipe === 'SURAT'
      ? await query(
          `SELECT s.id, s.no_surat AS nomor, s.jenis, s.tanggal AS waktu, s.rilis_portal, s.rilis_at, p.no_rm, p.nama AS pasien_nama
             FROM surat s JOIN pasien p ON p.id = s.pasien_id
            WHERE s.deleted_at IS NULL ${q ? 'AND (p.nama LIKE ? OR p.no_rm IN (?) OR s.no_surat LIKE ?)' : ''}
            ORDER BY s.id DESC LIMIT 200`,
          q ? [like, variasiNoRm(q), like] : [],
        )
      : await query(
          `SELECT o.id, o.no_order AS nomor, o.jenis, o.waktu_selesai AS waktu, o.rilis_portal, o.rilis_at, p.no_rm, p.nama AS pasien_nama
             FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
            WHERE o.status = 'SELESAI' ${q ? 'AND (p.nama LIKE ? OR p.no_rm IN (?) OR o.no_order LIKE ?)' : ''}
            ORDER BY o.waktu_selesai DESC LIMIT 200`,
          q ? [like, variasiNoRm(q), like] : [],
        );
  return ok(res, rows);
});

const rilisSchema = z.object({ tipe: z.enum(['PENUNJANG', 'SURAT']), id: zx.id(), rilis: zx.bool() });
admin.post('/rilis', validate({ body: rilisSchema }), async (req, res) => {
  const { tipe, id, rilis } = req.body;
  const allowed =
    hasPermission(req.user.izin, 'portal.kelola') ||
    (tipe === 'SURAT' ? hasPermission(req.user.izin, 'surat.tambah') : hasPermission(req.user.izin, 'lab.validasi') || hasPermission(req.user.izin, 'radiologi.validasi'));
  if (!allowed) throw Forbidden();
  if (tipe === 'PENUNJANG') {
    const o = await queryOne('SELECT status FROM order_penunjang WHERE id = ?', [id]);
    if (!o) throw NotFound('Order');
    if (rilis && o.status !== 'SELESAI') throw BadRequest('Hanya hasil yang sudah divalidasi yang dapat dirilis');
    await query('UPDATE order_penunjang SET rilis_portal = ?, rilis_at = IF(? = 1, NOW(), NULL), rilis_by = ? WHERE id = ?', [rilis ? 1 : 0, rilis ? 1 : 0, req.user.id, id]);
  } else {
    const r = await query('UPDATE surat SET rilis_portal = ?, rilis_at = IF(? = 1, NOW(), NULL), rilis_by = ? WHERE id = ? AND deleted_at IS NULL', [rilis ? 1 : 0, rilis ? 1 : 0, req.user.id, id]);
    if (!r.affectedRows) throw NotFound('Surat');
  }
  await audit(req, { aksi: 'UPDATE', entitas: tipe === 'SURAT' ? 'surat' : 'order_penunjang', entitasId: id, data: { rilis_portal: rilis } });
  return ok(res, { tipe, id, rilis });
});

// ---- Akun portal pasien (Super Admin): reset password lupa, buka kunci, hapus password -----------------
// Wajib alasan; password TIDAK pernah dicatat di audit. Password dari RS bersifat sementara (wajib diganti pasien).
const alasanAdmin = z.string().trim().min(5, 'Alasan wajib diisi (minimal 5 karakter)').max(255);
admin.get('/pasien/:id/akun', requirePermission('sistem.kelola'), async (req, res) => ok(res, await statusAkunAdmin(paramId(req))));
admin.post(
  '/pasien/:id/akun/password',
  requirePermission('sistem.kelola'),
  validate({ body: z.object({ password_baru: z.string().max(200).nullable().optional(), alasan: alasanAdmin }) }),
  async (req, res) => {
    const pasienId = paramId(req);
    const r = await resetPasswordAdmin(pasienId, { password_baru: req.body.password_baru || null }, req.user.id);
    await audit(req, { aksi: 'RESET_PW_PORTAL', entitas: 'portal_akun', entitasId: pasienId, data: { alasan: req.body.alasan, dibuat_sistem: Boolean(r.password) } });
    return ok(res, { password_sementara: r.password, status: await statusAkunAdmin(pasienId) });
  },
);
admin.post('/pasien/:id/akun/buka-kunci', requirePermission('sistem.kelola'), validate({ body: z.object({ alasan: alasanAdmin }) }), async (req, res) => {
  const pasienId = paramId(req);
  await bukaKunciAdmin(pasienId);
  await audit(req, { aksi: 'BUKA_KUNCI_PORTAL', entitas: 'portal_akun', entitasId: pasienId, data: { alasan: req.body.alasan } });
  return ok(res, await statusAkunAdmin(pasienId));
});
admin.post('/pasien/:id/akun/hapus-password', requirePermission('sistem.kelola'), validate({ body: z.object({ alasan: alasanAdmin }) }), async (req, res) => {
  const pasienId = paramId(req);
  await hapusPasswordAdmin(pasienId);
  await audit(req, { aksi: 'HAPUS_PW_PORTAL', entitas: 'portal_akun', entitasId: pasienId, data: { alasan: req.body.alasan } });
  return ok(res, await statusAkunAdmin(pasienId));
});

admin.use(adminLanjutanRouter);

router.use('/admin', admin);

// =============================================================================
// AREA PASIEN (wajib sesi portal)
// =============================================================================
const me = Router();
me.use(requirePortal);
// Setiap permintaan wali/keluarga atas data pasien lain tercatat (siapa, data siapa, apa).
me.use((req, _res, next) => {
  if (!req.portal.akses) return next();
  auditPortal(req, 'WALI', { method: req.method, path: req.path.slice(0, 100) }).then(() => next(), next);
});

me.get('/me', async (req, res) => {
  const p = await svc.profil(req.portal.pasienId);
  const a = req.portal.akses;
  if (!a) return ok(res, { ...p, konteks: null });
  const pemilik = await queryOne('SELECT nama, no_rm FROM pasien WHERE id = ?', [req.portal.pemilikId]);
  // Wali tidak melihat pengaturan notifikasi pasien (hanya pasien yang boleh mengubahnya).
  return ok(res, { ...p, notifikasi: null, konteks: { akses_id: a.id, hak: a.hak, hubungan: a.hubungan, pemilik_nama: pemilik?.nama ?? null, pemilik_no_rm: pemilik?.no_rm ?? null } });
});
me.post('/logout', async (req, res) => {
  await logoutPortal(req.cookies?.[PORTAL_COOKIE]);
  await auditPortal(req, 'LOGOUT', {});
  res.clearCookie(PORTAL_COOKIE, cookieOpts());
  return ok(res, null);
});
// Keamanan akun: password opsional (hanya pemilik akun, bukan akses keluarga).
me.get('/akun/keamanan', hanyaPemilik, async (req, res) => ok(res, await infoKeamanan(req.portal.pemilikId, req.portal.sesiId)));
me.put(
  '/akun/password',
  hanyaPemilik,
  validate({ body: z.object({ password_baru: z.string().max(200), password_lama: z.string().max(200).nullable().optional() }) }),
  async (req, res) => {
    const r = await aturPassword(req.portal.pemilikId, req.portal.sesiId, req.body);
    await auditPortal(req, r.baru ? 'PW_DIBUAT' : 'PW_DIUBAH', {});
    return ok(res, r);
  },
);
me.post('/akun/password/hapus', hanyaPemilik, validate({ body: z.object({ password_lama: z.string().max(200).nullable().optional() }) }), async (req, res) => {
  const r = await hapusPassword(req.portal.pemilikId, req.portal.sesiId, req.body ?? {});
  await auditPortal(req, 'PW_DIHAPUS', {});
  return ok(res, r);
});
me.put('/preferensi', hanyaPemilik, validate({ body: z.object({ izin_wa: zx.bool(), izin_email: zx.bool() }) }), async (req, res) => {
  await svc.setPreferensi(req.portal.pasienId, req.body);
  await auditPortal(req, 'PREFERENSI', req.body);
  return ok(res, req.body);
});

me.get('/jadwal', async (req, res) => ok(res, await svc.jadwal({ unit_id: req.query.unit_id })));
me.get('/penjamin', async (_req, res) => ok(res, await svc.penjaminBooking()));
me.get('/booking', perluHak('BOOKING'), async (req, res) => ok(res, await svc.bookingSaya(req.portal.pasienId)));
const bookingSchema = z.object({ jadwal_id: zx.id('Pilih jadwal'), tanggal: zx.date(), penjamin_id: zx.id('Pilih cara bayar'), keluhan: zx.optStr(300) });
me.post('/booking', perluHak('BOOKING'), validate({ body: bookingSchema }), async (req, res) => {
  const r = await svc.buatBooking(req.portal.pasienId, req.body);
  await auditPortal(req, 'BOOKING', { kode: r.kode_booking, tanggal: r.tanggal });
  return created(res, r);
});
me.post('/booking/:id/batal', perluHak('BOOKING'), async (req, res) => {
  await svc.batalBooking(req.portal.pasienId, paramId(req));
  await auditPortal(req, 'BATAL_BOOK', { id: paramId(req) });
  return ok(res, { id: paramId(req) });
});

me.get('/antrean', perluHak('ANTREAN'), async (req, res) => ok(res, await svc.antreanSaya(req.portal.pasienId)));
me.get('/riwayat', perluHak('RIWAYAT'), async (req, res) => {
  await auditPortal(req, 'RIWAYAT', {});
  return ok(res, await svc.riwayat(req.portal.pasienId));
});
me.get('/hasil', perluHak('HASIL'), async (req, res) => ok(res, await svc.daftarHasil(req.portal.pasienId)));
me.get('/hasil/:id', perluHak('HASIL'), async (req, res) => {
  const r = await svc.detailHasil(req.portal.pasienId, paramId(req));
  await auditPortal(req, 'HASIL', { order_id: r.id });
  return ok(res, r);
});
me.get('/tagihan', perluHak('TAGIHAN'), async (req, res) => ok(res, await svc.daftarTagihan(req.portal.pasienId)));
me.get('/tagihan/:id', perluHak('TAGIHAN'), async (req, res) => {
  const r = await svc.detailTagihan(req.portal.pasienId, paramId(req));
  await auditPortal(req, 'TAGIHAN', { tagihan_id: r.id });
  return ok(res, r);
});
// Pembayaran online tagihan (QRIS / halaman pembayaran) — modules/payment-gateway/pg.portal.js
me.use('/pembayaran-online', perluHak('TAGIHAN'), portalPembayaranRouter);
me.get('/surat', perluHak('SURAT'), async (req, res) => ok(res, await svc.daftarSurat(req.portal.pasienId)));
me.get('/surat/:id', perluHak('SURAT'), async (req, res) => {
  const r = await svc.detailSurat(req.portal.pasienId, paramId(req));
  await auditPortal(req, 'SURAT', { surat_id: r.id });
  return ok(res, r);
});

// Grafik pertumbuhan & hasil skrining perkembangan anak (PMK 2/2020, PMK 66/2014) — baca saja.
me.use('/tumbuh-kembang', perluHak('RIWAYAT'), portalTumbuhKembangRouter);
me.use(portalLanjutanRouter({ auditPortal }));

router.use(me);

export default { prefix: '/portal', router };
