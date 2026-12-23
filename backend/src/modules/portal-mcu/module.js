/**
 * PORTAL PASIEN — HASIL MCU & PERSETUJUAN BERBAGI KE PERUSAHAAN (N3-16)  →  /api/v1/portal/mcu
 *
 *   GET  /portal/mcu                       MCU saya yang dibiayai perusahaan + status persetujuan hasil rinci
 *   POST /portal/mcu/:id/persetujuan       { rinci: true|false } — beri / cabut izin HR perusahaan melihat hasil rinci
 *
 * Karyawan (subjek data) memutuskan sendiri apakah HR melihat hasil rinci (UU 27/2022 PDP Ps. 20 & 9:
 * persetujuan dapat ditarik kembali kapan saja). Bawaan HR hanya melihat kesimpulan kelaikan kerja.
 * Hanya pemilik akun (bukan wali/keluarga) yang boleh mengubah persetujuan. Prefix /portal agar cookie
 * `portal_session` (path /api/v1/portal) ikut terkirim; sesi diperiksa ulang dengan requirePortal.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePortal } from '../portal/portal.auth.js';
import { hanyaPemilik, perluHak } from '../portal/portal.keluarga.js';
import { catatPersetujuan, SQL_PERSETUJUAN } from '../mcu-korporat/korporat.service.js';

const router = Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
router.use(requirePortal);

const reqLite = (req) => ({ ip: req.ip, id: req.id, user: null });

const SQL = `SELECT m.id, m.no_mcu, m.tanggal, m.status, IF(m.status = 'SELESAI', m.kesimpulan, NULL) AS kesimpulan, pk.nama AS paket_nama,
    COALESCE(a.nama_tampilan, pj.nama) AS perusahaan, a.id IS NOT NULL AND a.aktif = 1 AS portal_aktif,
    COALESCE(${SQL_PERSETUJUAN}, 0) AS persetujuan_rinci
  FROM mcu_peserta m
  JOIN kunjungan k ON k.id = m.kunjungan_id AND k.penjamin_id = m.penjamin_id
  JOIN paket_layanan pk ON pk.id = m.paket_id
  JOIN penjamin pj ON pj.id = m.penjamin_id
  LEFT JOIN mcu_korporat_akun a ON a.penjamin_id = m.penjamin_id
 WHERE m.pasien_id = ? AND m.status <> 'BATAL' AND pj.jenis IN ('PERUSAHAAN','ASURANSI','PEMERINTAH')`;

const bentuk = (r) => ({ ...r, portal_aktif: Boolean(Number(r.portal_aktif)), persetujuan_rinci: Boolean(Number(r.persetujuan_rinci)) });

router.get('/', perluHak('HASIL'), async (req, res) => {
  const rows = await query(`${SQL} ORDER BY m.tanggal DESC, m.id DESC LIMIT 100`, [req.portal.pasienId]);
  return ok(res, rows.map(bentuk));
});

router.post('/:id/persetujuan', hanyaPemilik, validate({ body: z.object({ rinci: zx.bool() }) }), async (req, res) => {
  const id = paramId(req);
  const [m] = await query(`${SQL} AND m.id = ?`, [req.portal.pasienId, id]);
  if (!m) throw NotFound('Data MCU');
  if (!Number(m.portal_aktif)) throw new AppError(409, 'CONFLICT', 'Perusahaan Anda belum memakai portal korporat rumah sakit — tidak ada hasil yang dibagikan secara elektronik.');
  await catatPersetujuan(id, { rinci: req.body.rinci, cara: 'PORTAL_PASIEN', keterangan: 'Diberikan/dicabut pasien melalui portal pasien' });
  await audit(reqLite(req), { aksi: 'PORTAL_MCU_SETUJU', entitas: 'portal', entitasId: req.portal.pasienId, data: { peserta_id: id, rinci: req.body.rinci } });
  const [baru] = await query(`${SQL} AND m.id = ?`, [req.portal.pasienId, id]);
  return ok(res, bentuk(baru));
});

export default { prefix: '/portal/mcu', router };
