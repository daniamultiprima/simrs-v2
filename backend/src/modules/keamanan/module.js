/**
 * KEAMANAN & AUDIT — /api/v1/keamanan
 *
 *   GET  /ringkasan                      angka keamanan (login gagal, BTG, sesi, 2FA, rantai audit)
 *   POST /btg                            akses darurat (break-the-glass) ke RM pasien rahasia
 *   GET  /btg  POST /btg/:id/tinjau      daftar & peninjauan akses darurat
 *   GET  /akses-rm                       log siapa membuka rekam medis (filter pasien/pengguna/tanggal)
 *   POST /pasien/:id/rahasia             tandai / lepas status rahasia pasien
 *   GET  /pengguna/:id/sesi              perangkat aktif seorang pengguna
 *   DELETE /pengguna/:id/sesi            paksa logout semua perangkat pengguna
 *   DELETE /sesi/:keluarga               cabut satu perangkat (pengguna lain)
 *   POST /pengguna/:id/reset-2fa         reset 2FA (HP hilang)
 *   GET  /login-log                      riwayat login berhasil/gagal
 *   GET  /integritas                     verifikasi rantai hash audit log
 *   GET  /backup                         status cadangan data terakhir
 *   GET  /anomali                        temuan deteksi anomali akses RM (filter status/jenis)
 *   GET  /anomali/:id/akses              rincian akses akun dalam jendela temuan (investigasi)
 *   POST /anomali/:id/tinjau             tinjauan temuan (WAJAR / TINDAK_LANJUT + catatan)
 *   POST /anomali/periksa                jalankan deteksi sekarang (selain jadwal 5 menit)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit, verifyChain, startAuditChainer } from '../../core/audit.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { zx } from '../../core/crud.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { securityLog } from '../../middlewares/request-context.js';
import { requireAuth, requirePermission, invalidateUserCache } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { deteksiAnomali, statusDeteksi, JENIS as JENIS_ANOMALI } from './anomali.js';
import { catatAksesRm } from '../kunjungan/kunjungan.helpers.js';
import * as authService from '../auth/auth.service.js';
import * as mfa from '../auth/mfa.service.js';
// Penerusan log keamanan ke SIEM (N2-36): registrasi integrasi, penerus securityLog/audit & pekerja.
import './siem.js';

const BTG_MENIT = 60;
const router = Router();
router.use(requireAuth);

// Rantai audit disambung berkala (cadangan bila ada baris tertinggal).
startAuditChainer();

// Hash password MD5 warisan v1 ("md5:") dibungkus bcrypt sesegera mungkin & diperiksa ulang harian
// (SATUSEHAT Security Assessment: password wajib hashing kuat — tidak boleh tersisa MD5 polos).
if (process.env.NODE_ENV !== 'test') {
  jadwalkanPekerja('bungkus-md5', 24 * 60 * 60_000, async () => {
    const r = await authService.bungkusSemuaMd5();
    if (r.dibungkus) console.log(`[keamanan] ${r.dibungkus} hash MD5 warisan v1 dibungkus bcrypt`);
    return r;
  }, { awalMs: 20_000 });
  // Deteksi anomali akses rekam medis (SATUSEHAT Security Assessment — monitoring akses data sensitif).
  jadwalkanPekerja('keamanan-anomali', 5 * 60_000, () => deteksiAnomali(), { awalMs: 60_000 });
}

/** Aturan hierarki: hanya boleh mengelola pengguna dengan level lebih rendah (Super Admin semua). */
async function assertBolehKelolaPengguna(actor, targetId) {
  const t = await queryOne('SELECT u.id, r.level FROM pengguna u JOIN peran r ON r.id = u.peran_id WHERE u.id = ? AND u.deleted_at IS NULL', [targetId]);
  if (!t) throw NotFound('Pengguna');
  if (actor.peran.level < 100 && t.level >= actor.peran.level) throw Forbidden('Anda tidak dapat mengelola pengguna dengan tingkat setara atau lebih tinggi');
  return t;
}

// Tanggal default memakai zona waktu RS (WIB) — toISOString() memakai UTC sehingga
// sebelum pukul 07.00 WIB "hari ini" bergeser ke kemarin & log hari ini tidak tampil.
export const tanggalRange = (q, hari = 7, now = new Date()) => {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const ok = (v) => re.test(String(v ?? '')) && !Number.isNaN(Date.parse(String(v)));
  const sampai = ok(q.sampai) ? String(q.sampai) : formatDate(now);
  const dari = ok(q.dari) ? String(q.dari) : formatDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - hari));
  const rentang = (Date.parse(sampai) - Date.parse(dari)) / 86_400_000;
  if (rentang < 0) throw BadRequest('Tanggal "dari" harus sebelum "sampai"');
  if (rentang > 366) throw BadRequest('Rentang tanggal maksimal 1 tahun');
  return { dari, sampai };
};

/** Angka id positif dari query string, atau null (cegah NaN masuk ke SQL → galat 500). */
const idQuery = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

// ---- Ringkasan -----------------------------------------------------------------
router.get('/ringkasan', requirePermission('keamanan.sesi', 'keamanan.akses_log', 'keamanan.btg_tinjau', 'keamanan.integritas', 'keamanan.backup'), async (_req, res) => {
  const [[gagal], [btg], [sesi], [tanpa2fa], [belum], [anm]] = await Promise.all([
    query("SELECT COUNT(*) AS n FROM audit_log WHERE aksi = 'LOGIN_GAGAL' AND created_at >= NOW() - INTERVAL 24 HOUR"),
    query('SELECT COUNT(*) AS n FROM akses_darurat WHERE ditinjau_at IS NULL'),
    query('SELECT COUNT(DISTINCT keluarga) AS n FROM sesi WHERE revoked_at IS NULL AND expired_at > NOW()'),
    query(
      `SELECT COUNT(*) AS n FROM pengguna u JOIN peran r ON r.id = u.peran_id LEFT JOIN pengguna_2fa f ON f.pengguna_id = u.id AND f.aktif = 1
        WHERE u.deleted_at IS NULL AND u.aktif = 1 AND r.level >= 80 AND f.pengguna_id IS NULL`,
    ),
    query('SELECT COUNT(*) AS n FROM audit_log WHERE seq IS NULL'),
    query("SELECT COUNT(*) AS n FROM keamanan_anomali WHERE status = 'BARU'").catch(() => [{ n: 0 }]),
  ]);
  return ok(res, {
    login_gagal_24jam: Number(gagal.n),
    btg_belum_ditinjau: Number(btg.n),
    perangkat_aktif: Number(sesi.n),
    admin_tanpa_2fa: Number(tanpa2fa.n),
    audit_belum_tersambung: Number(belum.n),
    anomali_belum_ditinjau: Number(anm.n),
  });
});

// ---- Break-the-glass -----------------------------------------------------------
const btgSchema = z
  .object({
    pasien_id: zx.optId(),
    kunjungan_id: zx.optId(),
    alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(10, 'Jelaskan alasan minimal 10 karakter').max(500),
  })
  .strict()
  .refine((b) => b.pasien_id || b.kunjungan_id, { path: ['pasien_id'], message: 'Pilih pasien atau kunjungan' });

router.post('/btg', validate({ body: btgSchema }), async (req, res) => {
  // Hanya tenaga yang memang boleh membaca RME yang dapat meminta akses darurat.
  if (!['rme.lihat', 'pasien.lihat'].some((c) => hasPermission(req.user.izin, c))) throw Forbidden();
  let pasienId = req.body.pasien_id ?? null;
  if (req.body.kunjungan_id) {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [req.body.kunjungan_id]);
    if (!k) throw NotFound('Kunjungan');
    pasienId = k.pasien_id;
  }
  const p = await queryOne('SELECT id, no_rm FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!p) throw NotFound('Pasien');
  const r = await query(
    'INSERT INTO akses_darurat (pengguna_id, pasien_id, kunjungan_id, alasan, ip, berlaku_sampai) VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))',
    [req.user.id, pasienId, req.body.kunjungan_id ?? null, req.body.alasan, req.ip, BTG_MENIT],
  );
  await catatAksesRm(req.user, { pasienId, kunjunganId: req.body.kunjungan_id ?? null, aksi: 'BTG', isBtg: true, req, sumber: 'Break-the-glass' });
  await audit(req, { aksi: 'BTG', entitas: 'pasien', entitasId: pasienId, data: { alasan: req.body.alasan, kunjungan_id: req.body.kunjungan_id ?? null } });
  securityLog('BREAK_THE_GLASS', req, { pasien_id: pasienId, no_rm: p.no_rm });
  // Beritahu peninjau (Komite Rekam Medis / Admin) secara realtime.
  emitTo('unit:KEAMANAN', 'btg:baru', { id: r.insertId, pengguna: req.user.nama, no_rm: p.no_rm });
  const row = await queryOne('SELECT id, berlaku_sampai FROM akses_darurat WHERE id = ?', [r.insertId]);
  return created(res, { ...row, menit: BTG_MENIT });
});

router.get('/btg', requirePermission('keamanan.btg_tinjau'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'a.id', defaultDir: 'DESC' });
  const where = req.query.status === 'belum' ? 'WHERE a.ditinjau_at IS NULL' : req.query.status === 'sudah' ? 'WHERE a.ditinjau_at IS NOT NULL' : '';
  const [rows, [c]] = await Promise.all([
    query(
      `SELECT a.*, u.nama AS pengguna_nama, u.username, p.no_rm, p.nama AS pasien_nama, t.nama AS peninjau_nama,
              (SELECT COUNT(*) FROM akses_rm_log l WHERE l.pengguna_id = a.pengguna_id AND l.pasien_id = a.pasien_id
                  AND l.created_at BETWEEN a.created_at AND a.berlaku_sampai) AS jumlah_akses
         FROM akses_darurat a JOIN pengguna u ON u.id = a.pengguna_id JOIN pasien p ON p.id = a.pasien_id
         LEFT JOIN pengguna t ON t.id = a.ditinjau_oleh ${where} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [paging.limit, paging.offset],
    ),
    query(`SELECT COUNT(*) AS total FROM akses_darurat a ${where}`),
  ]);
  return ok(res, rows, pageMeta(paging, Number(c.total)));
});

router.post('/btg/:id/tinjau', requirePermission('keamanan.btg_tinjau'), validate({ body: z.object({ catatan: z.string().trim().min(3, 'Catatan minimal 3 karakter').max(500) }).strict() }), async (req, res) => {
  const id = paramId(req);
  const a = await queryOne('SELECT pengguna_id, ditinjau_at FROM akses_darurat WHERE id = ?', [id]);
  if (!a) throw NotFound('Akses darurat');
  if (a.pengguna_id === req.user.id) throw Forbidden('Akses darurat tidak boleh ditinjau oleh penggunanya sendiri');
  if (a.ditinjau_at) throw Conflict('Akses darurat ini sudah ditinjau');
  // Kondisi "belum ditinjau" ikut di WHERE → dua peninjau bersamaan tidak saling menimpa.
  const r = await query('UPDATE akses_darurat SET ditinjau_oleh = ?, ditinjau_at = NOW(), catatan_tinjau = ? WHERE id = ? AND ditinjau_at IS NULL', [req.user.id, req.body.catatan, id]);
  if (!r.affectedRows) throw Conflict('Akses darurat ini sudah ditinjau');
  await audit(req, { aksi: 'UPDATE', entitas: 'akses_darurat', entitasId: id, data: { tinjau: req.body.catatan } });
  return ok(res, { id });
});

// ---- Anomali akses data sensitif (SATUSEHAT Security Assessment) -----------------------
router.get('/anomali', requirePermission('keamanan.akses_log'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'a.id', defaultDir: 'DESC' });
  const where = [];
  const params = [];
  if (req.query.status === 'baru') where.push("a.status = 'BARU'");
  else if (req.query.status === 'ditinjau') where.push("a.status = 'DITINJAU'");
  if (req.query.jenis) {
    if (!JENIS_ANOMALI.includes(String(req.query.jenis))) throw BadRequest('jenis tidak valid');
    where.push('a.jenis = ?');
    params.push(String(req.query.jenis));
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, [c], status] = await Promise.all([
    query(
      `SELECT a.*, u.nama AS pengguna_nama, u.username, r.nama AS peran_nama, t.nama AS peninjau_nama
         FROM keamanan_anomali a JOIN pengguna u ON u.id = a.pengguna_id JOIN peran r ON r.id = u.peran_id
         LEFT JOIN pengguna t ON t.id = a.ditinjau_oleh ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    query(`SELECT COUNT(*) AS total FROM keamanan_anomali a ${w}`, params),
    statusDeteksi(),
  ]);
  return ok(res, rows, { ...pageMeta(paging, Number(c.total)), deteksi: status });
});

router.get('/anomali/:id/akses', requirePermission('keamanan.akses_log'), async (req, res) => {
  const id = paramId(req);
  const a = await queryOne('SELECT id, jenis, pengguna_id, mulai, selesai FROM keamanan_anomali WHERE id = ?', [id]);
  if (!a) throw NotFound('Temuan anomali');
  const rows =
    a.jenis === 'BTG_BERULANG'
      ? await query(
          `SELECT d.id, d.created_at, 'BTG' AS aksi, d.alasan AS sumber, d.ip, p.no_rm, p.nama AS pasien_nama
             FROM akses_darurat d JOIN pasien p ON p.id = d.pasien_id
            WHERE d.pengguna_id = ? AND d.created_at BETWEEN ? AND ? ORDER BY d.id LIMIT 500`,
          [a.pengguna_id, a.mulai, a.selesai],
        )
      : await query(
          `SELECT l.id, l.created_at, l.aksi, l.sumber, l.ip, p.no_rm, p.nama AS pasien_nama
             FROM akses_rm_log l JOIN pasien p ON p.id = l.pasien_id
            WHERE l.pengguna_id = ? AND l.created_at BETWEEN ? AND ? ${a.jenis === 'CETAK_MASSAL' ? "AND l.aksi = 'CETAK'" : ''}
            ORDER BY l.id LIMIT 500`,
          [a.pengguna_id, a.mulai, a.selesai],
        );
  // Membuka rincian = mengakses daftar identitas pasien → tercatat di audit.
  await audit(req, { aksi: 'READ', entitas: 'keamanan_anomali', entitasId: id, data: { baris: rows.length } });
  return ok(res, rows);
});

const tinjauAnomaliSchema = z
  .object({
    hasil: z.enum(['WAJAR', 'TINDAK_LANJUT'], { error: 'Pilih hasil tinjauan' }),
    catatan: z.string().trim().min(5, 'Catatan minimal 5 karakter').max(1000),
  })
  .strict();

router.post('/anomali/:id/tinjau', requirePermission('keamanan.btg_tinjau'), validate({ body: tinjauAnomaliSchema }), async (req, res) => {
  const id = paramId(req);
  const a = await queryOne('SELECT pengguna_id, status FROM keamanan_anomali WHERE id = ?', [id]);
  if (!a) throw NotFound('Temuan anomali');
  if (Number(a.pengguna_id) === Number(req.user.id)) throw Forbidden('Temuan anomali tidak boleh ditinjau oleh akun yang bersangkutan');
  if (a.status === 'DITINJAU') throw Conflict('Temuan ini sudah ditinjau');
  const r = await query(
    "UPDATE keamanan_anomali SET status = 'DITINJAU', hasil_tinjau = ?, catatan_tinjau = ?, ditinjau_oleh = ?, ditinjau_at = NOW() WHERE id = ? AND status = 'BARU'",
    [req.body.hasil, req.body.catatan, req.user.id, id],
  );
  if (!r.affectedRows) throw Conflict('Temuan ini sudah ditinjau');
  await audit(req, { aksi: 'UPDATE', entitas: 'keamanan_anomali', entitasId: id, data: { hasil: req.body.hasil, catatan: req.body.catatan } });
  return ok(res, { id });
});

router.post('/anomali/periksa', requirePermission('keamanan.akses_log'), async (req, res) => {
  const hasil = await deteksiAnomali();
  await audit(req, { aksi: 'VERIFY', entitas: 'keamanan_anomali', entitasId: null, data: hasil });
  return ok(res, hasil);
});

// ---- Log akses rekam medis -----------------------------------------------------
router.get('/akses-rm', requirePermission('keamanan.akses_log'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'l.id', defaultDir: 'DESC' });
  const { dari, sampai } = tanggalRange(req.query, 30);
  const where = ['l.created_at >= ?', 'l.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [dari, sampai];
  for (const [k, col] of [['pasien_id', 'l.pasien_id'], ['pengguna_id', 'l.pengguna_id'], ['kunjungan_id', 'l.kunjungan_id']]) {
    if (req.query[k] === undefined || req.query[k] === '') continue;
    const v = idQuery(req.query[k]);
    if (v == null) throw BadRequest(`${k} tidak valid`);
    where.push(`${col} = ?`);
    params.push(v);
  }
  if (req.query.btg === 'true') where.push('l.is_btg = 1');
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, [c]] = await Promise.all([
    query(
      `SELECT l.*, u.nama AS pengguna_nama, u.username, r.nama AS peran_nama, p.no_rm, p.nama AS pasien_nama, k.no_registrasi
         FROM akses_rm_log l JOIN pengguna u ON u.id = l.pengguna_id JOIN peran r ON r.id = u.peran_id
         JOIN pasien p ON p.id = l.pasien_id LEFT JOIN kunjungan k ON k.id = l.kunjungan_id
         ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    query(`SELECT COUNT(*) AS total FROM akses_rm_log l ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, Number(c.total)));
});

// ---- Pasien rahasia ------------------------------------------------------------
router.post(
  '/pasien/:id/rahasia',
  requirePermission('akses.rahasia'),
  validate({ body: z.object({ is_rahasia: zx.bool(), alasan: zx.optStr(255) }).strict().refine((b) => !b.is_rahasia || (b.alasan ?? '').length >= 5, { path: ['alasan'], message: 'Alasan wajib diisi (min. 5 karakter)' }) }),
  async (req, res) => {
    const id = paramId(req);
    const r = await query('UPDATE pasien SET is_rahasia = ?, alasan_rahasia = ? WHERE id = ? AND deleted_at IS NULL', [req.body.is_rahasia ? 1 : 0, req.body.is_rahasia ? req.body.alasan : null, id]);
    if (!r.affectedRows) throw NotFound('Pasien');
    await audit(req, { aksi: 'UPDATE', entitas: 'pasien', entitasId: id, data: { is_rahasia: req.body.is_rahasia, alasan: req.body.alasan } });
    return ok(res, { id, is_rahasia: req.body.is_rahasia });
  },
);

// ---- Sesi pengguna lain ----------------------------------------------------------
router.get('/pengguna/:id/sesi', requirePermission('keamanan.sesi'), async (req, res) => {
  const id = paramId(req);
  await assertBolehKelolaPengguna(req.user, id);
  return ok(res, await authService.daftarSesi(id));
});

router.delete('/pengguna/:id/sesi', requirePermission('keamanan.sesi'), async (req, res) => {
  const id = paramId(req);
  if (id === req.user.id) throw Forbidden('Gunakan menu Akun → Keamanan untuk sesi Anda sendiri');
  await assertBolehKelolaPengguna(req.user, id);
  await authService.cabutSemua(id, { alasan: 'DICABUT' });
  await query('UPDATE pengguna SET token_versi = token_versi + 1 WHERE id = ?', [id]);
  invalidateUserCache(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'sesi', entitasId: id, data: { paksa_logout: true } });
  securityLog('PAKSA_LOGOUT', req, { target: id });
  return ok(res, { id });
});

router.delete('/sesi/:keluarga', requirePermission('keamanan.sesi'), async (req, res) => {
  const keluarga = paramId(req, 'keluarga');
  const s = await queryOne('SELECT pengguna_id FROM sesi WHERE keluarga = ? LIMIT 1', [keluarga]);
  if (!s) throw NotFound('Sesi');
  if (s.pengguna_id !== req.user.id) await assertBolehKelolaPengguna(req.user, s.pengguna_id);
  await authService.cabutKeluarga(keluarga, 'DICABUT');
  await audit(req, { aksi: 'UPDATE', entitas: 'sesi', entitasId: keluarga, data: { dicabut: true, pengguna_id: s.pengguna_id } });
  return ok(res, { keluarga });
});

router.post('/pengguna/:id/reset-2fa', requirePermission('keamanan.reset_2fa'), validate({ body: z.object({ alasan: z.string().trim().min(5, 'Alasan minimal 5 karakter').max(255) }).strict() }), async (req, res) => {
  const id = paramId(req);
  if (id === req.user.id) throw Forbidden('Tidak bisa me-reset 2FA akun sendiri');
  await assertBolehKelolaPengguna(req.user, id);
  await mfa.nonaktifkan(id);
  await authService.cabutSemua(id, { alasan: 'DICABUT' });
  await audit(req, { aksi: 'UPDATE', entitas: 'pengguna_2fa', entitasId: id, data: { reset: true, alasan: req.body.alasan } });
  securityLog('RESET_2FA', req, { target: id });
  return ok(res, { id });
});

// ---- Login log -----------------------------------------------------------------
router.get('/login-log', requirePermission('keamanan.sesi', 'audit.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'a.id', defaultDir: 'DESC' });
  const { dari, sampai } = tanggalRange(req.query, 7);
  const where = ["a.aksi IN ('LOGIN','LOGIN_GAGAL')", 'a.created_at >= ?', 'a.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [dari, sampai];
  if (req.query.gagal === 'true') where.push("a.aksi = 'LOGIN_GAGAL'");
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, [c]] = await Promise.all([
    query(`SELECT a.id, a.aksi, a.data, a.ip, a.created_at, u.nama AS pengguna_nama, u.username FROM audit_log a LEFT JOIN pengguna u ON u.id = a.pengguna_id ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    query(`SELECT COUNT(*) AS total FROM audit_log a ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, Number(c.total)));
});

// ---- Integritas audit ------------------------------------------------------------
router.get('/integritas', requirePermission('keamanan.integritas'), async (req, res) => {
  const hasil = await verifyChain();
  await audit(req, { aksi: 'VERIFIKASI', entitas: 'audit_log', data: { ok: hasil.ok, diperiksa: hasil.diperiksa } });
  if (!hasil.ok) securityLog('AUDIT_RUSAK', req, { rusak: hasil.rusak });
  return ok(res, hasil);
});

// ---- Status backup -------------------------------------------------------------
router.get('/backup', requirePermission('keamanan.backup', 'sistem.kelola'), async (_req, res) => {
  const dir = path.resolve(process.env.BACKUP_DIR || 'backups');
  try {
    const st = JSON.parse(await fs.readFile(path.join(dir, 'status.json'), 'utf8'));
    return ok(res, { ...st, dikonfigurasi: Boolean(process.env.BACKUP_KEY) });
  } catch {
    return ok(res, { terakhir: null, dikonfigurasi: Boolean(process.env.BACKUP_KEY), pesan: 'Belum ada backup tercatat. Jalankan `npm run backup` (jadwalkan harian).' });
  }
});

export default { prefix: '/keamanan', router };
