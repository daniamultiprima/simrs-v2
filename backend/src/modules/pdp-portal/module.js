/**
 * PORTAL PASIEN — PELINDUNGAN DATA — /api/v1/portal/pdp
 * (dipasang sebelum modul `portal` sehingga memakai cookie sesi portal yang sama, path /api/v1/portal)
 *
 *   GET  /portal/pdp/publik        TANPA sesi — kontak DPO, kebijakan privasi, layanan hak subjek data
 *   GET  /portal/pdp/permintaan    (sesi portal) permintaan hak subjek data milik pasien
 *   POST /portal/pdp/permintaan    (sesi portal) ajukan permintaan (akses, salinan RM, koreksi, ...)
 *
 * KEAMANAN: pemohon = pasien pemilik sesi (DIRI_SENDIRI). Sesi portal sudah melewati OTP + tanggal
 * lahir, tetapi pelepasan SALINAN RM tetap diverifikasi petugas (identitas asli saat pengambilan).
 * Respons tidak memuat nama petugas / catatan internal.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { requirePortal } from '../portal/portal.auth.js';
import { pengaturanPdp, statusSla, LABEL_JENIS } from '../pelindungan-data/pdp.service.js';
import { buatPermintaan } from '../pelindungan-data/permintaan.js';

const router = Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

const MAKS_TERBUKA = 5;

router.get('/publik', async (_req, res) => {
  const [cfg, rs] = await Promise.all([pengaturanPdp(), getSetting('rumah_sakit')]);
  return ok(res, {
    nama_rs: rs?.nama ?? '',
    dpo: { nama: cfg.dpo_nama, jabatan: cfg.dpo_jabatan, email: cfg.dpo_email, telepon: cfg.dpo_telepon, alamat: cfg.dpo_alamat },
    kebijakan_privasi: cfg.kebijakan_privasi,
    kebijakan_versi: cfg.kebijakan_versi,
    sla_jam: cfg.sla_jam,
    jenis: LABEL_JENIS,
  });
});

const me = Router();
me.use(requirePortal);

me.get('/permintaan', async (req, res) => {
  const cfg = await pengaturanPdp();
  const rows = await query(
    `SELECT id, no_tiket, jenis, sumber, status, uraian, diterima_at, tenggat_verifikasi_at, terverifikasi_at, tenggat_at, keputusan, hasil, dasar_penolakan, selesai_at
       FROM pdp_permintaan WHERE pasien_id = ? ORDER BY id DESC LIMIT 50`,
    [req.portal.pasienId],
  );
  const now = new Date();
  return ok(res, rows.map((r) => ({ ...r, sla: statusSla(r, now, cfg.ambang_eskalasi_persen) })));
});

const ajuSchema = z.object({
  jenis: z.enum(['AKSES', 'SALINAN_RM', 'KOREKSI', 'PENGHAPUSAN', 'KEBERATAN', 'PENARIKAN_PERSETUJUAN', 'PEMBATASAN'], { error: 'Pilih jenis permintaan' }),
  uraian: zx.str(2000, 'Jelaskan permintaan Anda'),
});
me.post('/permintaan', validate({ body: ajuSchema }), async (req, res) => {
  const pid = req.portal.pasienId;
  const terbuka = await queryOne("SELECT COUNT(*) AS n FROM pdp_permintaan WHERE pasien_id = ? AND status NOT IN ('SELESAI','DITOLAK','DIBATALKAN')", [pid]);
  if (Number(terbuka.n) >= MAKS_TERBUKA) throw new AppError(429, 'TERLALU_BANYAK', `Masih ada ${terbuka.n} permintaan yang diproses. Tunggu hingga selesai sebelum mengajukan lagi.`);
  const p = await queryOne('SELECT nama, no_hp, email FROM pasien WHERE id = ? AND deleted_at IS NULL', [pid]);
  const id = await buatPermintaan(
    { jenis: req.body.jenis, sumber: 'PORTAL', pasien_id: pid, pemohon_nama: p.nama, pemohon_hubungan: 'DIRI_SENDIRI', pemohon_hp: p.no_hp, pemohon_email: p.email, uraian: req.body.uraian },
    null,
  );
  await audit({ ip: req.ip, id: req.id, user: null }, { aksi: 'PORTAL_PDP', entitas: 'pdp_permintaan', entitasId: id, data: { jenis: req.body.jenis, pasien_id: pid } });
  const r = await queryOne('SELECT id, no_tiket, jenis, status, diterima_at, tenggat_verifikasi_at FROM pdp_permintaan WHERE id = ?', [id]);
  return created(res, r);
});

router.use(me);

export default { prefix: '/portal/pdp', router };
