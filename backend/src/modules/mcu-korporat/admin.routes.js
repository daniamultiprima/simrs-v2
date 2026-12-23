/**
 * PORTAL MCU KORPORAT — sisi PETUGAS RS  →  /api/v1/mcu-korporat/admin   (N3-16, login petugas)
 *
 *   GET   /akun                         daftar akun korporat (+ jumlah pengguna, pengajuan menunggu)   mcu_korporat.lihat
 *   GET   /akun/kandidat                penjamin PERUSAHAAN/ASURANSI yang punya kontrak MCU & belum berakun
 *   POST  /akun · PATCH /akun/:id       buat / ubah (nonaktif → semua sesi HR dicabut)                  mcu_korporat.kelola
 *   GET   /akun/:id/pengguna            pengguna HR                                                      mcu_korporat.lihat
 *   POST  /akun/:id/pengguna            buat pengguna HR → kata sandi sementara (tampil SEKALI)          mcu_korporat.kelola
 *   PATCH /pengguna/:id                 ubah nama/HP/jabatan/hak/kanal OTP/aktif                          mcu_korporat.kelola
 *   POST  /pengguna/:id/reset-password  kata sandi sementara baru + cabut sesi                            mcu_korporat.kelola
 *   POST  /pengguna/:id/buka-kunci      hapus penguncian karena salah kata sandi                          mcu_korporat.kelola
 *   GET   /akun/:id/log                 jejak akses HR (audit_log)                                        mcu_korporat.lihat
 *   GET   /pengajuan?status=&akun_id=   GET /pengajuan/:id                                                mcu_korporat.lihat
 *   POST  /pengajuan/:id/proses         daftarkan peserta (mcu.imporBatch)                                mcu_korporat.proses + mcu.daftar
 *   POST  /pengajuan/:id/tolak          { alasan }                                                        mcu_korporat.proses
 *   GET   /peserta/:id/persetujuan      riwayat persetujuan hasil rinci karyawan                          mcu_korporat.persetujuan | mcu.lihat
 *   POST  /peserta/:id/persetujuan      { rinci, keterangan } — persetujuan TERTULIS karyawan             mcu_korporat.persetujuan
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { partialUpdate, zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { validSeluler } from '../../core/standar/index.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { getKunjungan, assertAksesKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { HAK, buatPasswordSementara, cabutSesi, hashPassword } from './korporat.auth.js';
import * as svc from './korporat.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('mcu_korporat.lihat', 'mcu_korporat.proses', 'mcu_korporat.kelola');
const KELOLA = requirePermission('mcu_korporat.kelola');

// =============================================================================
// AKUN KORPORAT
// =============================================================================
const COLS_AKUN = `a.*, pj.kode AS penjamin_kode, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
  (SELECT COUNT(*) FROM mcu_korporat_pengguna u WHERE u.akun_id = a.id) AS jumlah_pengguna,
  (SELECT COUNT(*) FROM mcu_korporat_pengguna u WHERE u.akun_id = a.id AND u.aktif = 1) AS jumlah_pengguna_aktif,
  (SELECT COUNT(*) FROM mcu_korporat_pengajuan j WHERE j.akun_id = a.id AND j.status = 'DIAJUKAN') AS pengajuan_menunggu`;
const akunById = async (id) => {
  const a = await queryOne(`SELECT ${COLS_AKUN} FROM mcu_korporat_akun a JOIN penjamin pj ON pj.id = a.penjamin_id WHERE a.id = ?`, [id]);
  if (!a) throw NotFound('Akun korporat');
  return a;
};

router.get('/akun', LIHAT, async (req, res) => {
  const paging = parsePaging(req.query);
  const where = ['1=1'];
  const params = [];
  if (paging.search) {
    where.push('(pj.nama LIKE ? OR pj.kode LIKE ? OR a.nama_tampilan LIKE ?)');
    const like = `%${paging.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(like, like, like);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`SELECT ${COLS_AKUN} FROM mcu_korporat_akun a JOIN penjamin pj ON pj.id = a.penjamin_id ${w} ORDER BY pj.nama LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM mcu_korporat_akun a JOIN penjamin pj ON pj.id = a.penjamin_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

router.get('/akun/kandidat', KELOLA, async (_req, res) => {
  const rows = await query(
    `SELECT pj.id, pj.kode, pj.nama, pj.jenis,
            (SELECT COUNT(*) FROM mcu_kontrak kt WHERE kt.penjamin_id = pj.id AND kt.aktif = 1) AS jumlah_kontrak_mcu
       FROM penjamin pj
      WHERE pj.deleted_at IS NULL AND pj.aktif = 1 AND pj.jenis IN ('PERUSAHAAN','ASURANSI','PEMERINTAH')
        AND NOT EXISTS (SELECT 1 FROM mcu_korporat_akun a WHERE a.penjamin_id = pj.id)
      ORDER BY pj.nama LIMIT 500`,
  );
  return ok(res, rows);
});

const akunSchema = z.object({
  penjamin_id: zx.id('Perusahaan wajib dipilih'),
  nama_tampilan: zx.optStr(150),
  kontak_nama: zx.optStr(120),
  kontak_email: zs.email(),
  catatan: zx.optStr(500),
  aktif: zx.bool().default(true),
});

router.post('/akun', KELOLA, validate({ body: akunSchema }), async (req, res) => {
  const b = req.body;
  const pj = await queryOne("SELECT id, jenis, aktif FROM penjamin WHERE id = ? AND deleted_at IS NULL", [b.penjamin_id]);
  if (!pj || !pj.aktif) throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { penjamin_id: 'Penjamin tidak ditemukan / tidak aktif' });
  if (!['PERUSAHAAN', 'ASURANSI', 'PEMERINTAH'].includes(pj.jenis)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { penjamin_id: 'Hanya penjamin jenis Perusahaan/Asuransi/Pemerintah yang dapat memiliki portal korporat' });
  }
  if (await queryOne('SELECT id FROM mcu_korporat_akun WHERE penjamin_id = ?', [b.penjamin_id])) throw Conflict('Perusahaan ini sudah memiliki akun portal korporat');
  const r = await query(
    'INSERT INTO mcu_korporat_akun (penjamin_id, nama_tampilan, kontak_nama, kontak_email, catatan, aktif, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [b.penjamin_id, b.nama_tampilan ?? null, b.kontak_nama ?? null, b.kontak_email ?? null, b.catatan ?? null, b.aktif ? 1 : 0, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'mcu_korporat_akun', entitasId: r.insertId, data: { penjamin_id: b.penjamin_id, aktif: b.aktif } });
  return created(res, await akunById(r.insertId));
});

router.patch('/akun/:id', KELOLA, validate({ body: partialUpdate(akunSchema.omit({ penjamin_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const cur = await akunById(id);
  const b = req.body;
  const ubah = Object.fromEntries(
    Object.entries({ nama_tampilan: b.nama_tampilan, kontak_nama: b.kontak_nama, kontak_email: b.kontak_email, catatan: b.catatan, aktif: b.aktif === undefined ? undefined : b.aktif ? 1 : 0 })
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, v ?? null]),
  );
  if (Object.keys(ubah).length) {
    await transaction(async (conn) => {
      await query(`UPDATE mcu_korporat_akun SET ${Object.keys(ubah).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(ubah), id], conn);
      if (ubah.aktif === 0 && cur.aktif) await cabutSesi({ akunId: id }, conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'mcu_korporat_akun', entitasId: id, data: ubah });
  }
  return ok(res, await akunById(id));
});

// =============================================================================
// PENGGUNA HR
// =============================================================================
const COLS_PENGGUNA = `u.id, u.akun_id, u.nama, u.email, u.no_hp, u.jabatan, u.hak, u.kanal_otp, u.harus_ganti_password, u.password_diubah_at,
  u.gagal_login, u.terkunci_sampai, u.terkunci_sampai IS NOT NULL AND u.terkunci_sampai > NOW() AS terkunci, u.login_terakhir_at, u.aktif, u.created_at, u.updated_at`;
const penggunaById = async (id) => {
  const u = await queryOne(`SELECT ${COLS_PENGGUNA} FROM mcu_korporat_pengguna u WHERE u.id = ?`, [id]);
  if (!u) throw NotFound('Pengguna HR');
  return u;
};

const hakSchema = z.array(z.enum(HAK, { error: 'Hak tidak dikenal' })).min(1, 'Pilih minimal satu hak').max(HAK.length).transform((a) => [...new Set(a)]);
const penggunaSchema = z
  .object({
    nama: zs.namaOrang({ wajib: true, pesanWajib: 'Nama wajib diisi' }),
    email: z.string().trim().toLowerCase().email('Email tidak valid').max(120),
    no_hp: zs.telepon(),
    jabatan: zx.optStr(100),
    hak: hakSchema,
    kanal_otp: z.enum(['EMAIL', 'WA']).default('EMAIL'),
    aktif: zx.bool().default(true),
  });
const cekKanal = (kanal, noHp) => {
  if (kanal !== 'WA') return;
  if (!noHp) throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { no_hp: 'No. HP wajib diisi bila kode masuk dikirim lewat WhatsApp' });
  // Telepon tetap (021-…) lolos zs.telepon() tetapi tidak bisa menerima WhatsApp → kode masuk tidak pernah sampai.
  if (!validSeluler(noHp)) throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { no_hp: 'Kode masuk via WhatsApp butuh nomor HP seluler (contoh 0812-3456-7890), bukan telepon kantor' });
};

router.get('/akun/:id/pengguna', LIHAT, async (req, res) => {
  await akunById(paramId(req));
  return ok(res, await query(`SELECT ${COLS_PENGGUNA} FROM mcu_korporat_pengguna u WHERE u.akun_id = ? ORDER BY u.nama`, [paramId(req)]));
});

router.post('/akun/:id/pengguna', KELOLA, validate({ body: penggunaSchema }), async (req, res) => {
  const akunId = paramId(req);
  await akunById(akunId);
  const b = req.body;
  cekKanal(b.kanal_otp, b.no_hp);
  if (await queryOne('SELECT id FROM mcu_korporat_pengguna WHERE email = ?', [b.email])) {
    throw new AppError(409, 'CONFLICT', 'Email sudah dipakai pengguna portal korporat lain', { email: 'Email sudah terdaftar' });
  }
  const sementara = buatPasswordSementara();
  const r = await query(
    `INSERT INTO mcu_korporat_pengguna (akun_id, nama, email, no_hp, jabatan, hak, kanal_otp, password_hash, harus_ganti_password, aktif, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [akunId, b.nama, b.email, b.no_hp ?? null, b.jabatan ?? null, JSON.stringify(b.hak), b.kanal_otp, await hashPassword(sementara), b.aktif ? 1 : 0, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'mcu_korporat_pengguna', entitasId: r.insertId, data: { akun_id: akunId, email: b.email, hak: b.hak, kanal_otp: b.kanal_otp } });
  // Kata sandi sementara dikirim SEKALI di respons ini — serahkan ke pengguna lewat jalur aman.
  return created(res, { ...(await penggunaById(r.insertId)), password_sementara: sementara });
});

router.patch('/pengguna/:id', KELOLA, validate({ body: partialUpdate(penggunaSchema.omit({ email: true })) }), async (req, res) => {
  const id = paramId(req);
  const cur = await penggunaById(id);
  const b = req.body;
  cekKanal(b.kanal_otp ?? cur.kanal_otp, b.no_hp === undefined ? cur.no_hp : b.no_hp);
  const ubah = Object.fromEntries(
    Object.entries({
      nama: b.nama,
      no_hp: b.no_hp,
      jabatan: b.jabatan,
      hak: b.hak === undefined ? undefined : JSON.stringify(b.hak),
      kanal_otp: b.kanal_otp,
      aktif: b.aktif === undefined ? undefined : b.aktif ? 1 : 0,
    })
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, v ?? null]),
  );
  if (Object.keys(ubah).length) {
    await transaction(async (conn) => {
      await query(`UPDATE mcu_korporat_pengguna SET ${Object.keys(ubah).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(ubah), id], conn);
      if (ubah.aktif === 0 && cur.aktif) await cabutSesi({ penggunaId: id }, conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'mcu_korporat_pengguna', entitasId: id, data: b });
  }
  return ok(res, await penggunaById(id));
});

router.post('/pengguna/:id/reset-password', KELOLA, async (req, res) => {
  const id = paramId(req);
  await penggunaById(id);
  const sementara = buatPasswordSementara();
  await transaction(async (conn) => {
    await query(
      'UPDATE mcu_korporat_pengguna SET password_hash = ?, harus_ganti_password = 1, gagal_login = 0, terkunci_sampai = NULL WHERE id = ?',
      [await hashPassword(sementara), id],
      conn,
    );
    await cabutSesi({ penggunaId: id }, conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_korporat_pengguna', entitasId: id, data: { reset_password: true } });
  return ok(res, { ...(await penggunaById(id)), password_sementara: sementara });
});

router.post('/pengguna/:id/buka-kunci', KELOLA, async (req, res) => {
  const id = paramId(req);
  await penggunaById(id);
  await query('UPDATE mcu_korporat_pengguna SET gagal_login = 0, terkunci_sampai = NULL WHERE id = ?', [id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_korporat_pengguna', entitasId: id, data: { buka_kunci: true } });
  return ok(res, await penggunaById(id));
});

router.get('/akun/:id/log', LIHAT, async (req, res) => {
  const id = paramId(req);
  await akunById(id);
  const paging = parsePaging(req.query);
  const [rows, c] = await Promise.all([
    query(
      `SELECT l.id, l.aksi, l.data, l.ip, l.created_at FROM audit_log l
        WHERE l.entitas = 'mcu_korporat' AND l.entitas_id = ? ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [String(id), paging.limit, paging.offset],
    ),
    queryOne("SELECT COUNT(*) AS total FROM audit_log l WHERE l.entitas = 'mcu_korporat' AND l.entitas_id = ?", [String(id)]),
  ]);
  return ok(res, rows, pageMeta(paging, c.total));
});

// =============================================================================
// PENGAJUAN PESERTA DARI HR
// =============================================================================
router.get('/pengajuan', LIHAT, async (req, res) => {
  const paging = parsePaging(req.query);
  const status = /^(DIAJUKAN|SELESAI|DITOLAK|DIBATALKAN)$/.test(String(req.query.status ?? '')) ? String(req.query.status) : undefined;
  const akunId = Number(req.query.akun_id) > 0 ? Number(req.query.akun_id) : undefined;
  const { rows, total } = await svc.daftarPengajuan({ akunId, status }, paging);
  return ok(res, rows, pageMeta(paging, total));
});

router.get('/pengajuan/:id', LIHAT, async (req, res) => ok(res, await svc.detailPengajuan(paramId(req))));

router.post('/pengajuan/:id/proses', requirePermission('mcu_korporat.proses'), requirePermission('mcu.daftar'), async (req, res) => {
  const id = paramId(req);
  const r = await svc.prosesPengajuan(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_korporat_pengajuan', entitasId: id, data: { status: 'SELESAI', berhasil: r.berhasil, gagal: r.gagal } });
  return ok(res, { ...(await svc.detailPengajuan(id)), ringkasan: { berhasil: r.berhasil, gagal: r.gagal } });
});

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') });
router.post('/pengajuan/:id/tolak', requirePermission('mcu_korporat.proses'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await svc.tolakPengajuan(id, req.body.alasan, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_korporat_pengajuan', entitasId: id, data: { status: 'DITOLAK', alasan: req.body.alasan } });
  return ok(res, await svc.detailPengajuan(id));
});

// =============================================================================
// PERSETUJUAN KARYAWAN (hasil rinci ke HR) — dicatat petugas dari formulir bertanda tangan
// =============================================================================
async function aksesPeserta(req, id, aksi) {
  const m = await queryOne('SELECT kunjungan_id FROM mcu_peserta WHERE id = ?', [id]);
  if (!m) throw NotFound('Peserta MCU');
  await assertAksesKunjungan(req.user, await getKunjungan(m.kunjungan_id), { aksi, req });
}

router.get('/peserta/:id/persetujuan', requirePermission('mcu_korporat.persetujuan', 'mcu.lihat', 'mcu_korporat.lihat'), async (req, res) => {
  const id = paramId(req);
  await aksesPeserta(req, id, 'BACA');
  const r = await svc.riwayatPersetujuan(id);
  return ok(res, { rinci: Boolean(r[0]?.rinci), riwayat: r });
});

const persetujuanSchema = z.object({
  rinci: zx.bool(),
  keterangan: zx.str(255, 'Keterangan wajib diisi (mis. nomor/tanggal formulir persetujuan bertanda tangan)').refine((s) => s.length >= 3, 'Minimal 3 karakter'),
});
router.post('/peserta/:id/persetujuan', requirePermission('mcu_korporat.persetujuan'), validate({ body: persetujuanSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesPeserta(req, id, 'BACA');
  const pj = await queryOne('SELECT m.penjamin_id, a.id AS akun_id FROM mcu_peserta m LEFT JOIN mcu_korporat_akun a ON a.penjamin_id = m.penjamin_id WHERE m.id = ?', [id]);
  if (!pj?.akun_id) throw BadRequest('Perusahaan peserta ini belum memiliki akun portal korporat');
  const r = await svc.catatPersetujuan(id, { rinci: req.body.rinci, cara: 'TERTULIS', keterangan: req.body.keterangan, userId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_persetujuan_hasil', entitasId: id, data: { rinci: req.body.rinci, cara: 'TERTULIS', keterangan: req.body.keterangan, persetujuan_id: r.id } });
  const riwayat = await svc.riwayatPersetujuan(id);
  return created(res, { rinci: Boolean(riwayat[0]?.rinci), riwayat });
});

export const adminKorporatRouter = router;
