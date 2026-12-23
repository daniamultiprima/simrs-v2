/**
 * PORTAL ORANG TUA — grafik pertumbuhan & hasil skrining perkembangan anak (BACA SAJA).
 *
 * Router ini TIDAK dimuat otomatis: cookie sesi portal hanya dikirim ke path /api/v1/portal, jadi harus
 * dipasang oleh modul portal (koordinator), di dalam router `me` (sesudah requirePortal), mis. di
 * backend/src/modules/portal/module.js:
 *
 *   import { portalTumbuhKembangRouter } from '../tumbuh-kembang/portal.js';
 *   me.use('/tumbuh-kembang', perluHak('RIWAYAT'), portalTumbuhKembangRouter);
 *
 *   (router `me` dipasang di akar router portal → endpoint menjadi /api/v1/portal/tumbuh-kembang)
 *   GET /api/v1/portal/tumbuh-kembang
 *       → { pasien, umur, pengukuran[], skrining[] } milik req.portal.pasienId (akun sendiri ATAU anak lewat akses keluarga)
 *   GET /api/v1/portal/tumbuh-kembang/kurva?indikator=&jk=&ukur=&sampai_bulan=
 *
 * Data yang dikirim dibatasi: tanpa nama petugas/pencatat, catatan internal, jawaban butir skrining, atau rincian.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http.js';
import { validate } from '../../middlewares/validate.js';
import { formatDate } from '../../utils/date.js';
import { kurva } from './zscore.js';
import { JENIS_LABEL } from './skrining.rules.js';
import * as svc from './tumbuh-kembang.service.js';

export const portalTumbuhKembangRouter = Router();

const UKUR = ['id', 'tanggal', 'umur_hari', 'umur_bulan', 'jenis_kelamin', 'standar', 'kelompok', 'bb_kg', 'pb_tb_cm', 'cara_ukur', 'pb_tb_koreksi_cm', 'lk_cm', 'lila_cm', 'imt', 'indikator'];

portalTumbuhKembangRouter.get('/', async (req, res) => {
  const pid = req.portal?.pasienId;
  const p = await svc.pasienAnak(pid, { wajibLengkap: false });
  const [pengukuran, skrining] = await Promise.all([svc.seriPengukuran(pid), svc.daftarSkrining(pid)]);
  const u = svc.ringkasUmur(p, formatDate());
  return ok(res, {
    pasien: { nama: p.nama, jenis_kelamin: p.jenis_kelamin, tanggal_lahir: p.tanggal_lahir },
    umur_hari: u.umur_hari,
    umur_bulan: u.umur_bulan,
    pengukuran: pengukuran.map((r) => Object.fromEntries(UKUR.map((k) => [k, r[k]]))),
    skrining: skrining.map((s) => ({ id: s.id, tanggal: s.tanggal, jenis: s.jenis, jenis_label: JENIS_LABEL[s.jenis], umur_bulan: s.umur_bulan, hasil: s.hasil, hasil_label: s.hasil_label, hasil_tone: s.hasil_tone, rujuk: Boolean(Number(s.rujuk)), tindak_lanjut: s.tindak_lanjut })),
  });
});

portalTumbuhKembangRouter.get(
  '/kurva',
  validate({
    query: z.object({
      indikator: z.enum(['bb_u', 'tb_u', 'bb_tb', 'imt_u', 'lk_u', 'lila_u']),
      jk: z.enum(['L', 'P']),
      ukur: z.enum(['PB', 'TB']).default('PB'),
      sampai_bulan: z.coerce.number().int().min(6).max(228).default(60),
    }),
  }),
  (req, res) => {
    const q = req.validQuery;
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return ok(res, { indikator: q.indikator, jk: q.jk, ukur: q.indikator === 'bb_tb' ? q.ukur : null, x: q.indikator === 'bb_tb' ? 'cm' : 'bulan', titik: kurva(q.indikator, q.jk, { ukur: q.ukur, sampaiBulan: q.sampai_bulan }) });
  },
);
