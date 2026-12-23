/**
 * SATUSEHAT RME — RIWAYAT LINTAS FASYANKES (baca-saja) & KYC SATUSEHAT MOBILE  →  /api/v1/satusehat-rme   (N3-17)
 *
 *   GET  /status                                  konfigurasi publik (tanpa rahasia)              satusehat_rme.*
 *   GET  /pasien/:id/persetujuan                  persetujuan pasien (riwayat)                    lihat | persetujuan | log
 *   POST /pasien/:id/persetujuan                  { cara, keterangan, berlaku_sampai?, ruang_lingkup? }   persetujuan
 *   POST /persetujuan/:id/cabut                   { alasan }                                     persetujuan
 *   GET  /persetujuan?status=&q=&page=            daftar persetujuan (halaman admin)              persetujuan | log
 *   GET  /kunjungan/:id/riwayat/status            prasyarat panel (tanpa memanggil SATUSEHAT)     lihat
 *   GET  /kunjungan/:id/riwayat?resource=a,b      BACA riwayat dari SATUSEHAT (dicatat)           lihat
 *   POST /kyc/url-validasi                        URL verifikasi profil (iframe) untuk petugas     kyc
 *   POST /kyc/kode-verifikasi                     { pasien_id } → kode verifikasi SATUSEHAT Mobile kyc
 *   GET  /log/akses?pasien_id=&page= · GET /log/kyc?page=                                         log
 *
 * Aturan: integrasi SATUSEHAT_RME nonaktif → 503 INTEGRASI_NONAKTIF; riwayat hanya dengan persetujuan
 * pasien AKTIF & belum kedaluwarsa (403 PERSETUJUAN_DIPERLUKAN) dan resource dalam ruang lingkupnya;
 * akses per kunjungan lewat kunjunganAkses (pembatasan unit, pasien rahasia, log akses RM).
 */
import { optinPersetujuan, optoutPersetujuan } from './consent.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { DAFTAR_RESOURCE, KODE, RESOURCE_RIWAYAT, bacaKonfigurasi } from './konfigurasi.js';
import { bacaRiwayat } from './riwayat.service.js';
import { generateUrl, kodeVerifikasi } from './kyc.service.js';

const router = Router();
router.use(requireAuth);
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const SEMUA = requirePermission('satusehat_rme.lihat', 'satusehat_rme.persetujuan', 'satusehat_rme.kyc', 'satusehat_rme.log');
const LIHAT_PERSETUJUAN = requirePermission('satusehat_rme.lihat', 'satusehat_rme.persetujuan', 'satusehat_rme.log');

const muatKonfig = async () => {
  const cfg = await getIntegrasi(KODE);
  return { cfg, k: bacaKonfigurasi(cfg) };
};

router.get('/status', SEMUA, async (_req, res) => {
  const { k } = await muatKonfig();
  const ss = await getIntegrasi('SATUSEHAT');
  return ok(res, {
    aktif: k.aktif,
    satusehat_aktif: ss.aktif,
    riwayat_aktif: k.riwayat_aktif,
    dasar_akses: k.dasar_akses,
    resource: k.resource,
    label_resource: Object.fromEntries(DAFTAR_RESOURCE.map((r) => [r, RESOURCE_RIWAYAT[r].label])),
    masa_persetujuan_hari: k.masa_persetujuan_hari,
    kyc_aktif: k.kyc_aktif,
    kyc_mode: k.kyc_mode,
    mode: k.mode_lingkungan,
  });
});

// =============================================================================
// PERSETUJUAN PASIEN
// =============================================================================
const COLS_PERSETUJUAN = `s.id, s.pasien_id, s.status, s.cara, s.ruang_lingkup, s.berlaku_sampai, s.keterangan, s.created_at, s.dicabut_at, s.alasan_cabut,
  s.ss_consent_status, s.ss_consent_id, s.ss_consent_pesan, s.ss_consent_at, s.ss_optout_status, s.ss_optout_pesan,
  s.status = 'AKTIF' AND s.berlaku_sampai >= CURDATE() AS berlaku, u.nama AS dicatat_oleh, uc.nama AS dicabut_oleh`;
const FROM_PERSETUJUAN = 'satusehat_riwayat_persetujuan s JOIN pengguna u ON u.id = s.dicatat_by LEFT JOIN pengguna uc ON uc.id = s.dicabut_by';
const bentukP = (r) => (r ? { ...r, berlaku: Boolean(Number(r.berlaku)), ruang_lingkup: Array.isArray(r.ruang_lingkup) ? r.ruang_lingkup : JSON.parse(r.ruang_lingkup ?? '[]') } : null);

/** Persetujuan yang sedang berlaku untuk pasien (null bila tidak ada). */
async function persetujuanBerlaku(pasienId) {
  return bentukP(
    await queryOne(`SELECT ${COLS_PERSETUJUAN} FROM ${FROM_PERSETUJUAN} WHERE s.pasien_id = ? AND s.status = 'AKTIF' AND s.berlaku_sampai >= CURDATE() ORDER BY s.id DESC LIMIT 1`, [pasienId]),
  );
}

router.get('/pasien/:id/persetujuan', LIHAT_PERSETUJUAN, async (req, res) => {
  const id = paramId(req);
  await assertAksesPasien(req.user, id, { req, sumber: 'Persetujuan riwayat SATUSEHAT' });
  const rows = await query(`SELECT ${COLS_PERSETUJUAN} FROM ${FROM_PERSETUJUAN} WHERE s.pasien_id = ? ORDER BY s.id DESC LIMIT 50`, [id]);
  return ok(res, { berlaku: await persetujuanBerlaku(id), riwayat: rows.map(bentukP) });
});

const persetujuanSchema = z.object({
  cara: z.enum(['TERTULIS', 'ELEKTRONIK_TTD', 'LISAN_DISAKSIKAN'], { error: 'Pilih cara persetujuan' }),
  keterangan: zx.str(255, 'Keterangan wajib diisi (nomor/tanggal formulir; nama saksi bila lisan)').refine((s) => s.length >= 5, 'Minimal 5 karakter'),
  berlaku_sampai: zx.optDate(),
  ruang_lingkup: z.array(z.enum(DAFTAR_RESOURCE, { error: 'Resource tidak dikenal' })).min(1, 'Pilih minimal satu jenis data').max(DAFTAR_RESOURCE.length).optional(),
});

router.post('/pasien/:id/persetujuan', requirePermission('satusehat_rme.persetujuan'), validate({ body: persetujuanSchema }), async (req, res) => {
  const id = paramId(req);
  await assertAksesPasien(req.user, id, { req, sumber: 'Persetujuan riwayat SATUSEHAT' });
  const { k } = await muatKonfig();
  const b = req.body;
  const hariIni = formatDate();
  const maks = formatDate(new Date(Date.now() + 730 * 86_400_000));
  const sampai = b.berlaku_sampai ?? formatDate(new Date(Date.now() + k.masa_persetujuan_hari * 86_400_000));
  if (sampai < hariIni) throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { berlaku_sampai: 'Tanggal berlaku tidak boleh di masa lalu' });
  if (sampai > maks) throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { berlaku_sampai: 'Masa berlaku maksimal 2 tahun' });
  const lingkup = [...new Set(b.ruang_lingkup ?? DAFTAR_RESOURCE)];
  const pasien = await queryOne('SELECT id, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!pasien) throw NotFound('Pasien');
  const baruId = await transaction(async (conn) => {
    await queryOne('SELECT id FROM pasien WHERE id = ? FOR UPDATE', [id], conn);
    // Persetujuan baru menggantikan yang lama (satu persetujuan aktif per pasien).
    await query(
      "UPDATE satusehat_riwayat_persetujuan SET status = 'DICABUT', dicabut_at = NOW(), dicabut_by = ?, alasan_cabut = 'Diganti persetujuan baru' WHERE pasien_id = ? AND status = 'AKTIF'",
      [req.user.id, id],
      conn,
    );
    const r = await query(
      'INSERT INTO satusehat_riwayat_persetujuan (pasien_id, cara, ruang_lingkup, berlaku_sampai, keterangan, dicatat_by) VALUES (?, ?, ?, ?, ?, ?)',
      [id, b.cara, JSON.stringify(lingkup), sampai, b.keterangan, req.user.id],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'satusehat_riwayat_persetujuan', entitasId: r.insertId, data: { pasien_id: id, cara: b.cara, berlaku_sampai: sampai, ruang_lingkup: lingkup } }, conn);
    return r.insertId;
  });
  // Teruskan ke Consent API SATUSEHAT (OPTIN) — best-effort, status tersimpan di baris persetujuan.
  await optinPersetujuan(baruId, { pasienId: id, agent: req.user.nama, penggunaId: req.user.id });
  return created(res, bentukP(await queryOne(`SELECT ${COLS_PERSETUJUAN} FROM ${FROM_PERSETUJUAN} WHERE s.id = ?`, [baruId])));
});

router.post(
  '/persetujuan/:id/cabut',
  requirePermission('satusehat_rme.persetujuan'),
  validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Minimal 3 karakter') }) }),
  async (req, res) => {
    const id = paramId(req);
    const cur = await queryOne('SELECT pasien_id, status FROM satusehat_riwayat_persetujuan WHERE id = ?', [id]);
    if (!cur) throw NotFound('Persetujuan');
    await assertAksesPasien(req.user, cur.pasien_id, { req, sumber: 'Persetujuan riwayat SATUSEHAT' });
    const r = await query(
      "UPDATE satusehat_riwayat_persetujuan SET status = 'DICABUT', dicabut_at = NOW(), dicabut_by = ?, alasan_cabut = ? WHERE id = ? AND status = 'AKTIF'",
      [req.user.id, req.body.alasan, id],
    );
    if (!r.affectedRows) throw Conflict('Persetujuan sudah dicabut');
    await audit(req, { aksi: 'UPDATE', entitas: 'satusehat_riwayat_persetujuan', entitasId: id, data: { status: 'DICABUT', alasan: req.body.alasan } });
    await optoutPersetujuan(id, { pasienId: cur.pasien_id, agent: req.user.nama, penggunaId: req.user.id });
    return ok(res, bentukP(await queryOne(`SELECT ${COLS_PERSETUJUAN} FROM ${FROM_PERSETUJUAN} WHERE s.id = ?`, [id])));
  },
);

router.get('/persetujuan', requirePermission('satusehat_rme.persetujuan', 'satusehat_rme.log'), async (req, res) => {
  const paging = parsePaging(req.query);
  const where = ['p.is_rahasia = 0'];
  const params = [];
  if (req.query.status === 'BERLAKU') where.push("s.status = 'AKTIF' AND s.berlaku_sampai >= CURDATE()");
  else if (req.query.status === 'DICABUT') where.push("s.status = 'DICABUT'");
  else if (req.query.status === 'KEDALUWARSA') where.push("s.status = 'AKTIF' AND s.berlaku_sampai < CURDATE()");
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.no_rm = ?)');
    params.push(`%${paging.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, paging.search);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`SELECT ${COLS_PERSETUJUAN}, p.no_rm, p.nama AS pasien_nama FROM ${FROM_PERSETUJUAN} JOIN pasien p ON p.id = s.pasien_id ${w} ORDER BY s.id DESC LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM satusehat_riwayat_persetujuan s JOIN pasien p ON p.id = s.pasien_id ${w}`, params),
  ]);
  return ok(res, rows.map(bentukP), pageMeta(paging, c.total));
});

// =============================================================================
// RIWAYAT (panel RME)
// =============================================================================
const LIHAT = requirePermission('satusehat_rme.lihat');

async function prasyarat(req, kunjunganId) {
  const kj = await kunjunganAkses(req, kunjunganId, 'BACA');
  const pasien = await queryOne('SELECT id, nama, ihs_number FROM pasien WHERE id = ?', [kj.pasien_id]);
  const { cfg, k } = await muatKonfig();
  const ss = await getIntegrasi('SATUSEHAT');
  return { kj, pasien, cfg, k, ss, persetujuan: await persetujuanBerlaku(kj.pasien_id) };
}

router.get('/kunjungan/:id/riwayat/status', LIHAT, async (req, res) => {
  const { pasien, k, ss, persetujuan } = await prasyarat(req, paramId(req));
  const kendala = [];
  if (!ss.aktif) kendala.push('Integrasi SATUSEHAT belum aktif');
  if (!k.riwayat_aktif) kendala.push('Pembacaan riwayat lintas fasyankes belum diaktifkan (Konsol Sistem → Integrasi → SATUSEHAT RME)');
  else if (!k.dasar_akses) kendala.push('Dasar akses data SATUSEHAT belum diisi di konfigurasi');
  if (!pasien.ihs_number) kendala.push('Pasien belum memiliki ID SATUSEHAT (IHS) — cari IHS dari NIK di data pasien');
  if (!persetujuan) kendala.push('Belum ada persetujuan pasien yang berlaku untuk membaca riwayat SATUSEHAT');
  return ok(res, {
    siap: kendala.length === 0,
    kendala,
    ihs_number: pasien.ihs_number ?? null,
    persetujuan,
    resource: k.resource.filter((r) => !persetujuan || persetujuan.ruang_lingkup.includes(r)),
    label_resource: Object.fromEntries(DAFTAR_RESOURCE.map((r) => [r, RESOURCE_RIWAYAT[r].label])),
    dasar_akses: k.dasar_akses,
  });
});

router.get('/kunjungan/:id/riwayat', LIHAT, async (req, res) => {
  const kunjunganId = paramId(req);
  const { kj, pasien, k, ss, persetujuan } = await prasyarat(req, kunjunganId);
  const catat = (status, pesan, extra = {}) =>
    query(
      'INSERT INTO satusehat_riwayat_akses (pasien_id, kunjungan_id, pengguna_id, persetujuan_id, resource, jumlah, status, pesan, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [kj.pasien_id, kunjunganId, req.user.id, persetujuan?.id ?? null, extra.resource ? JSON.stringify(extra.resource) : null, extra.jumlah ? JSON.stringify(extra.jumlah) : null, status, pesan ? String(pesan).slice(0, 500) : null, req.ip ?? null],
    );
  if (!ss.aktif || !k.riwayat_aktif || !k.dasar_akses) {
    throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Pembacaan riwayat SATUSEHAT belum diaktifkan atau dasar akses belum diisi. Super Admin: Konsol Sistem → Integrasi → SATUSEHAT RME.');
  }
  if (!persetujuan) {
    await catat('DITOLAK', 'Tanpa persetujuan pasien yang berlaku');
    throw new AppError(403, 'PERSETUJUAN_DIPERLUKAN', 'Riwayat SATUSEHAT hanya dapat dibaca dengan persetujuan pasien yang masih berlaku. Catat persetujuan pasien terlebih dahulu.');
  }
  if (!pasien.ihs_number || !/^[A-Za-z0-9-]{1,30}$/.test(pasien.ihs_number)) {
    throw new AppError(409, 'IHS_KOSONG', 'Pasien belum memiliki ID SATUSEHAT (IHS) yang valid. Cari IHS dari NIK pada data pasien terlebih dahulu.');
  }
  const diminta = typeof req.query.resource === 'string' && req.query.resource.trim()
    ? [...new Set(req.query.resource.split(',').map((s) => s.trim()).filter(Boolean))]
    : null;
  if (diminta) {
    const asing = diminta.filter((r) => !DAFTAR_RESOURCE.includes(r));
    if (asing.length) throw BadRequest(`Resource tidak dikenal: ${asing.join(', ')}`);
  }
  const boleh = k.resource.filter((r) => persetujuan.ruang_lingkup.includes(r));
  const resource = (diminta ?? boleh).filter((r) => boleh.includes(r));
  if (!resource.length) throw new AppError(403, 'DI_LUAR_LINGKUP', 'Jenis data yang diminta di luar ruang lingkup persetujuan pasien / konfigurasi RS.');
  const ssCfg = await getIntegrasi('SATUSEHAT');
  let r;
  try {
    r = await bacaRiwayat(ssCfg, { ihs: pasien.ihs_number, resource, maks: k.maks_entri, penggunaId: req.user.id });
  } catch (err) {
    await catat('GAGAL', err.message, { resource });
    throw err;
  }
  const jumlah = Object.fromEntries(Object.entries(r.hasil).map(([t, h]) => [t, h.galat ? null : h.entri.length]));
  await catat(r.status, r.status === 'BERHASIL' ? null : Object.entries(r.hasil).filter(([, h]) => h.galat).map(([t, h]) => `${t}: ${h.galat}`).join(' | '), { resource, jumlah });
  await audit(req, { aksi: 'READ', entitas: 'satusehat_riwayat', entitasId: kj.pasien_id, data: { kunjungan_id: kunjunganId, resource, jumlah, persetujuan_id: persetujuan.id } });
  return ok(res, {
    sumber: 'SATUSEHAT Platform (Kemenkes) — data dibaca langsung, tidak disimpan di SIMRS',
    dibaca_at: new Date().toISOString(),
    ihs_number: pasien.ihs_number,
    persetujuan_id: persetujuan.id,
    status: r.status,
    hasil: r.hasil,
  });
});

// =============================================================================
// KYC SATUSEHAT MOBILE
// =============================================================================
const KYC = requirePermission('satusehat_rme.kyc');

router.post('/kyc/url-validasi', KYC, async (req, res) => {
  const r = await generateUrl(req.user, { ip: req.ip });
  await audit(req, { aksi: 'CREATE', entitas: 'satusehat_kyc', data: { jenis: 'URL_VALIDASI', mode: r.mode } });
  return ok(res, r);
});

router.post('/kyc/kode-verifikasi', KYC, validate({ body: z.object({ pasien_id: zx.id('Pasien wajib dipilih') }) }), async (req, res) => {
  const pid = req.body.pasien_id;
  await assertAksesPasien(req.user, pid, { req, sumber: 'KYC SATUSEHAT Mobile' });
  const pasien = await queryOne('SELECT id, nama, nik, ihs_number, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL', [pid]);
  if (!pasien) throw NotFound('Pasien');
  if (pasien.is_meninggal) throw Conflict('Pasien tercatat meninggal dunia');
  const r = await kodeVerifikasi(req.user, pasien, { ip: req.ip });
  await audit(req, { aksi: 'CREATE', entitas: 'satusehat_kyc', entitasId: pid, data: { jenis: 'KODE_VERIFIKASI', ihs_sama: r.ihs_sama } });
  return ok(res, r);
});

// =============================================================================
// LOG
// =============================================================================
const LOG = requirePermission('satusehat_rme.log');

router.get('/log/akses', LOG, async (req, res) => {
  const paging = parsePaging(req.query);
  // Pasien rahasia hanya tampil bagi pemegang izin akses.rahasia.
  const where = [hasPermission(req.user.izin, 'akses.rahasia') ? '1=1' : 'p.is_rahasia = 0'];
  const params = [];
  if (Number(req.query.pasien_id) > 0) {
    where.push('a.pasien_id = ?');
    params.push(Number(req.query.pasien_id));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(
      `SELECT a.id, a.pasien_id, a.kunjungan_id, a.persetujuan_id, a.resource, a.jumlah, a.status, a.pesan, a.ip, a.created_at,
              p.no_rm, p.nama AS pasien_nama, u.nama AS pengguna_nama, k.no_registrasi
         FROM satusehat_riwayat_akses a JOIN pasien p ON p.id = a.pasien_id JOIN pengguna u ON u.id = a.pengguna_id
         LEFT JOIN kunjungan k ON k.id = a.kunjungan_id ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM satusehat_riwayat_akses a JOIN pasien p ON p.id = a.pasien_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

router.get('/log/kyc', LOG, async (req, res) => {
  const paging = parsePaging(req.query);
  const w = hasPermission(req.user.izin, 'akses.rahasia') ? '' : 'WHERE (p.id IS NULL OR p.is_rahasia = 0)';
  const [rows, c] = await Promise.all([
    query(
      `SELECT l.id, l.jenis, l.pasien_id, l.nik_samaran, l.ihs_number, l.status, l.kedaluwarsa_at, l.http_status, l.pesan, l.ip, l.created_at,
              p.no_rm, p.nama AS pasien_nama, u.nama AS pengguna_nama
         FROM satusehat_kyc_log l JOIN pengguna u ON u.id = l.pengguna_id LEFT JOIN pasien p ON p.id = l.pasien_id
        ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM satusehat_kyc_log l LEFT JOIN pasien p ON p.id = l.pasien_id ${w}`),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

export default { prefix: '/satusehat-rme', router };
