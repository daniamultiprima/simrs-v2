/**
 * INDIKATOR LUARAN KLINIS — /api/v1/mutu/luaran   (N2-18; definisi di luaran.service.js)
 *
 *   GET /luaran?dari=&sampai=&unit_id=&dokter_id=          ringkasan RS + per DPJP + per diagnosis + per unit
 *   GET /luaran/kasus?jenis=&dari=&sampai=&unit_id=&dokter_id=
 *        daftar kasus untuk telaah (MENINGGAL | READMISI | KOMPLIKASI | LOS_LEWAT | IDO) — No. RM + inisial
 *
 * Izin: mutu.lihat · oppe.lihat · oppe.kelola · audit_klinis.lihat (Komite Mutu / Komite Medik).
 * Membuka RME lengkap tetap lewat /kunjungan/:id (aturan akses unit/rahasia & log akses RM).
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { JENIS_KASUS, dashboardLuaran, daftarKasus, tambahHari } from './luaran.service.js';

export const luaranRouter = Router();
const LIHAT = requirePermission('mutu.lihat', 'oppe.lihat', 'oppe.kelola', 'audit_klinis.lihat');

const MAKS_HARI = 366;
/** Skema query periode (+ field tambahan). Bawaan: awal bulan berjalan s.d. hari ini. */
export const skemaPeriode = (extra = {}) =>
  z
    .object({
      dari: zx.date().optional(),
      sampai: zx.date().optional(),
      unit_id: z.coerce.number().int().positive().optional(),
      dokter_id: z.coerce.number().int().positive().optional(),
      ...extra,
    })
    .transform((q) => {
      const sampai = q.sampai ?? formatDate();
      const dari = q.dari ?? `${sampai.slice(0, 8)}01`;
      return { ...q, dari, sampai };
    })
    .refine((q) => q.dari <= q.sampai, { path: ['sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
    .refine((q) => (new Date(q.sampai) - new Date(q.dari)) / 86_400_000 <= MAKS_HARI, { path: ['dari'], message: `Rentang maksimal ${MAKS_HARI} hari` });

luaranRouter.get('/luaran', LIHAT, validate({ query: skemaPeriode() }), async (req, res) => {
  const q = req.validQuery;
  return ok(res, await dashboardLuaran({ dari: q.dari, sampaiEks: tambahHari(q.sampai, 1), unitId: q.unit_id ?? null, dokterId: q.dokter_id ?? null }));
});

luaranRouter.get(
  '/luaran/kasus',
  LIHAT,
  validate({ query: skemaPeriode({ jenis: z.enum(JENIS_KASUS, { error: 'Jenis kasus tidak dikenal' }) }) }),
  async (req, res) => {
    const q = req.validQuery;
    const rows = await daftarKasus(q.jenis, { dari: q.dari, sampaiEks: tambahHari(q.sampai, 1), unitId: q.unit_id ?? null, dokterId: q.dokter_id ?? null });
    // Daftar memuat No. RM (data rekam medis) → tercatat di jejak audit.
    await audit(req, { aksi: 'READ', entitas: 'mutu_luaran_kasus', entitasId: q.jenis, data: { dari: q.dari, sampai: q.sampai, dokter_id: q.dokter_id ?? null, jumlah: rows.length } });
    return ok(res, rows);
  },
);
