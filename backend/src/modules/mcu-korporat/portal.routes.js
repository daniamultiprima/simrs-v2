/**
 * PORTAL MCU KORPORAT — sisi HR perusahaan  →  /api/v1/mcu-korporat/portal   (N3-16)
 *
 * Tanpa sesi:
 *   POST /masuk               { email, password }         → OTP dikirim, { tantangan, kanal, tujuan }
 *   POST /masuk/verifikasi    { tantangan, kode }         → cookie korporat_session
 * Dengan sesi (cookie httpOnly, path /api/v1/mcu-korporat/portal):
 *   GET  /saya · POST /keluar · POST /ganti-password { lama, baru }
 *   GET  /paket?tanggal=                                     paket MCU sesuai kontrak perusahaan   [PENGAJUAN]
 *   GET  /peserta?dari&sampai&status&bagian&kesimpulan&q&page [PESERTA]
 *   GET  /peserta/ekspor?…                                   semua baris (≤ 5000) untuk unduhan Excel [PESERTA]
 *   GET  /peserta/:id                                        kesimpulan; hasil rinci bila karyawan setuju [PESERTA]
 *   GET  /rekap?dari&sampai                                  rekap per departemen (kelaikan kerja) [REKAP]
 *   GET  /pengajuan · GET /pengajuan/:id · POST /pengajuan · POST /pengajuan/:id/batal               [PENGAJUAN]
 *   GET  /tagihan · GET /tagihan/:id                         invoice korporat (sudah dikirim RS)   [TAGIHAN]
 *
 * Setiap akses data peserta/tagihan dicatat di audit_log (entitas 'mcu_korporat', entitas_id = akun).
 * Kata sandi sementara wajib diganti sebelum fitur lain bisa dipakai (403 GANTI_PASSWORD).
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { looksLikeFormula } from '../../core/spreadsheet.js';
import { assertPasswordPolicy } from '../auth/password-policy.js';
import { formatIssues, validate } from '../../middlewares/validate.js';
import { AppError } from '../../core/errors.js';
import { queryOne } from '../../db/pool.js';
import {
  KORPORAT_COOKIE, cookieOpts, gantiPassword, keluar, masuk, perluHak, requireKorporat, verifikasi, wajibSudahGanti,
} from './korporat.auth.js';
import * as svc from './korporat.service.js';

const router = Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const reqLite = (req) => ({ ip: req.ip, id: req.id, user: null });
const auditHr = (req, aksi, data = {}) =>
  audit(reqLite(req), { aksi: `KORP_${aksi}`.slice(0, 20), entitas: 'mcu_korporat', entitasId: req.korporat?.akunId ?? null, data: { pengguna_hr_id: req.korporat?.penggunaId ?? null, ...data } });

// =============================================================================
// MASUK (2 langkah)
// =============================================================================
const masukSchema = z.object({ email: z.string().trim().toLowerCase().email('Email tidak valid').max(120), password: z.string().min(1, 'Kata sandi wajib diisi').max(200) });
router.post('/masuk', validate({ body: masukSchema }), async (req, res) => {
  try {
    const r = await masuk(req.body, { ip: req.ip });
    await audit(reqLite(req), { aksi: 'KORP_MASUK_1', entitas: 'mcu_korporat', data: { email: req.body.email, kanal: r.kanal } });
    return ok(res, r);
  } catch (err) {
    if (err instanceof AppError && [401, 423].includes(err.status)) await audit(reqLite(req), { aksi: 'KORP_GAGAL', entitas: 'mcu_korporat', data: { email: req.body.email, kode: err.code } });
    throw err;
  }
});

const verifSchema = z.object({ tantangan: z.string().trim().min(10).max(100), kode: z.string().trim().regex(/^\d{6}$/, 'Kode 6 digit') });
router.post('/masuk/verifikasi', validate({ body: verifSchema }), async (req, res) => {
  const r = await verifikasi(req.body, { ip: req.ip, userAgent: req.get('user-agent') });
  res.cookie(KORPORAT_COOKIE, r.token, cookieOpts(r.maks));
  await audit(reqLite(req), { aksi: 'KORP_LOGIN', entitas: 'mcu_korporat', data: { pengguna_hr_id: r.penggunaId } });
  return ok(res, { masuk: true });
});

// =============================================================================
// AREA BERSESI
// =============================================================================
const me = Router();
me.use(requireKorporat);

me.get('/saya', async (req, res) => {
  const k = req.korporat;
  const akun = await queryOne(
    `SELECT a.id, COALESCE(a.nama_tampilan, pj.nama) AS perusahaan, pj.kode AS kode_perusahaan, u.jabatan, u.login_terakhir_at
       FROM mcu_korporat_akun a JOIN penjamin pj ON pj.id = a.penjamin_id JOIN mcu_korporat_pengguna u ON u.id = ? WHERE a.id = ?`,
    [k.penggunaId, k.akunId],
  );
  return ok(res, { nama: k.nama, email: k.email, hak: k.hak, harus_ganti_password: k.harusGanti, perusahaan: akun?.perusahaan, kode_perusahaan: akun?.kode_perusahaan, jabatan: akun?.jabatan ?? null, rs: await svc.identitasRs() });
});

me.post('/keluar', async (req, res) => {
  await keluar(req.cookies?.[KORPORAT_COOKIE]);
  await auditHr(req, 'LOGOUT');
  res.clearCookie(KORPORAT_COOKIE, cookieOpts());
  return ok(res, null);
});

const gantiSchema = z
  .object({
    lama: z.string().min(1, 'Kata sandi lama wajib diisi').max(200),
    baru: z.string().min(8, 'Minimal 8 karakter').max(200).regex(/[A-Za-z]/, 'Harus mengandung huruf').regex(/\d/, 'Harus mengandung angka'),
    ulangi: z.string().max(200),
  })
  .refine((b) => b.baru === b.ulangi, { path: ['ulangi'], message: 'Ulangi kata sandi tidak sama' });
me.post('/ganti-password', validate({ body: gantiSchema }), async (req, res) => {
  await assertPasswordPolicy(req.body.baru, 'baru');
  await gantiPassword(req.korporat.penggunaId, req.korporat.sesiId, req.body);
  await auditHr(req, 'GANTI_PW');
  return ok(res, { diganti: true });
});

// Semua fitur di bawah ini hanya setelah kata sandi sementara diganti.
me.use(wajibSudahGanti);

const tgl = /^\d{4}-\d{2}-\d{2}$/;
const qStr = (v, re) => (typeof v === 'string' && re.test(v) ? v : undefined);
function filterPeserta(req) {
  return {
    dari: qStr(req.query.dari, tgl),
    sampai: qStr(req.query.sampai, tgl),
    status: qStr(req.query.status, /^(TERDAFTAR|PEMERIKSAAN|MENUNGGU_KESIMPULAN|SELESAI|BATAL)$/),
    kesimpulan: qStr(req.query.kesimpulan, /^(FIT|FIT_CATATAN|TEMPORARY_UNFIT|UNFIT)$/),
    bagian: typeof req.query.bagian === 'string' && req.query.bagian.trim() ? req.query.bagian.trim().slice(0, 100) : undefined,
    q: typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim().slice(0, 60) : undefined,
  };
}

me.get('/paket', perluHak('PENGAJUAN'), async (req, res) => {
  const t = qStr(req.query.tanggal, tgl);
  return ok(res, await svc.paketKontrak(req.korporat.penjaminId, t));
});

me.get('/peserta', perluHak('PESERTA'), async (req, res) => {
  const paging = parsePaging(req.query);
  const f = filterPeserta(req);
  const { rows, total } = await svc.daftarPesertaHr(req.korporat.penjaminId, f, paging);
  await auditHr(req, 'PESERTA', { filter: f, jumlah: rows.length, peserta_ids: rows.map((r) => r.id).slice(0, 100) });
  return ok(res, rows, pageMeta(paging, total));
});

me.get('/peserta/ekspor', perluHak('PESERTA'), async (req, res) => {
  const f = filterPeserta(req);
  const rows = await svc.eksporPesertaHr(req.korporat.penjaminId, f);
  await auditHr(req, 'EKSPOR', { filter: f, jumlah: rows.length });
  return ok(res, rows);
});

me.get('/peserta/:id', perluHak('PESERTA'), async (req, res) => {
  const d = await svc.detailPesertaHr(req.korporat.penjaminId, paramId(req));
  await auditHr(req, d.rinci ? 'HASIL_RINCI' : 'KESIMPULAN', { peserta_id: d.id, no_mcu: d.no_mcu });
  return ok(res, d);
});

me.get('/rekap', perluHak('REKAP'), validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }) }), async (req, res) => {
  const { dari, sampai } = req.validQuery;
  svc.assertTanggal(dari, sampai);
  await auditHr(req, 'REKAP', { dari, sampai });
  return ok(res, await svc.rekapHr(req.korporat.penjaminId, { dari, sampai }));
});

// ---- Pengajuan peserta & jadwal ----------------------------------------------------------
/** Satu baris peserta: identitas minimal untuk mencari/membuat data pasien + data kepegawaian. */
const barisSchema = z.object({
  nik: zs.nik().refine((v) => Boolean(v), 'NIK wajib diisi (16 digit)'),
  nama: zs.namaOrang({ wajib: true, pesanWajib: 'Nama wajib diisi', kapital: true }),
  jenis_kelamin: z.enum(['L', 'P'], { error: 'Jenis kelamin L/P' }),
  tanggal_lahir: zs.tanggalLahir({ wajib: true }),
  tempat_lahir: zs.teks(80),
  no_hp: zs.telepon(),
  email: zs.email(),
  nip_karyawan: zx.optStr(40),
  bagian: zx.optStr(100),
  jabatan: zx.optStr(100),
});
const pengajuanSchema = z.object({
  paket_id: zx.id('Paket MCU wajib dipilih'),
  tanggal: zx.date('Tanggal MCU wajib diisi'),
  batch: zx.optStr(60),
  catatan: zx.optStr(500),
  rows: z.array(z.record(z.string(), z.any())).min(1, 'Tidak ada baris peserta').max(500, 'Maksimal 500 peserta per pengajuan'),
});

me.get('/pengajuan', perluHak('PENGAJUAN'), async (req, res) => {
  const paging = parsePaging(req.query);
  const { rows, total } = await svc.daftarPengajuan({ akunId: req.korporat.akunId, status: qStr(req.query.status, /^(DIAJUKAN|SELESAI|DITOLAK|DIBATALKAN)$/) }, paging);
  return ok(res, rows, pageMeta(paging, total));
});

me.get('/pengajuan/:id', perluHak('PENGAJUAN'), async (req, res) => {
  const { penjamin_id: _p, ...j } = await svc.detailPengajuan(paramId(req), { akunId: req.korporat.akunId });
  return ok(res, j);
});

me.post('/pengajuan', perluHak('PENGAJUAN'), validate({ body: pengajuanSchema }), async (req, res) => {
  // Validasi per baris: semua galat dilaporkan sekaligus (baris + kolom), tidak ada pengajuan setengah.
  const galat = [];
  const valid = [];
  const nikSeen = new Map();
  req.body.rows.forEach((row, i) => {
    const rumus = Object.entries(row ?? {}).filter(([, v]) => looksLikeFormula(v)).map(([k]) => k);
    if (rumus.length) {
      galat.push({ baris: i + 1, detail: Object.fromEntries(rumus.map((k) => [k, 'Nilai tampak seperti rumus spreadsheet'])) });
      return;
    }
    const p = barisSchema.safeParse(row);
    if (!p.success) {
      galat.push({ baris: i + 1, detail: formatIssues(p.error.issues) });
      return;
    }
    if (nikSeen.has(p.data.nik)) {
      galat.push({ baris: i + 1, detail: { nik: `NIK sama dengan baris ${nikSeen.get(p.data.nik)}` } });
      return;
    }
    nikSeen.set(p.data.nik, i + 1);
    valid.push(p.data);
  });
  if (galat.length) throw new AppError(422, 'VALIDATION_ERROR', `${galat.length} baris tidak valid — perbaiki lalu kirim ulang`, { baris: galat.slice(0, 200) });
  const r = await svc.buatPengajuan(req.korporat, { ...req.body, rows: valid });
  await auditHr(req, 'PENGAJUAN', { pengajuan_id: r.id, no: r.no_pengajuan, jumlah: valid.length, tanggal: req.body.tanggal });
  const { penjamin_id: _p, ...j } = await svc.detailPengajuan(r.id, { akunId: req.korporat.akunId });
  return created(res, j);
});

me.post('/pengajuan/:id/batal', perluHak('PENGAJUAN'), async (req, res) => {
  await svc.batalPengajuanHr(req.korporat, paramId(req));
  await auditHr(req, 'BATAL_AJU', { pengajuan_id: paramId(req) });
  return ok(res, { id: paramId(req), status: 'DIBATALKAN' });
});

// ---- Tagihan korporat ---------------------------------------------------------------------
me.get('/tagihan', perluHak('TAGIHAN'), async (req, res) => ok(res, await svc.daftarTagihanHr(req.korporat.penjaminId)));
me.get('/tagihan/:id', perluHak('TAGIHAN'), async (req, res) => {
  const d = await svc.detailTagihanHr(req.korporat.penjaminId, paramId(req));
  await auditHr(req, 'TAGIHAN', { invoice_id: d.id });
  return ok(res, d);
});

router.use(me);

export const portalKorporatRouter = router;
