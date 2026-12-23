/**
 * PETUGAS — LAYANAN PORTAL LANJUTAN (N3-07)  →  /api/v1/portal/admin/...
 *
 *   GET  /resep-ulang?status=&saya=1               daftar permintaan resep ulang (resep_ulang.lihat|validasi)
 *   GET  /resep-ulang/:id                          detail + obat + alergi pasien (aturan pasien rahasia & log akses RM)
 *   POST /resep-ulang/:id/putuskan { setuju, catatan?, tanggal_ambil? }   dokter/apoteker (resep_ulang.validasi)
 *   POST /resep-ulang/:id/selesai  { resep_id }    tautkan resep baru yang ditulis dokter → SELESAI
 *   /edukasi (CRUD)                                materi edukasi portal (edukasi.kelola)
 *   GET  /akses-keluarga?q=                        daftar akses keluarga (portal.kelola)
 *   POST /akses-keluarga { pasien_id, wali_pasien_id, hubungan, hak[], berlaku_sampai?, dasar }  wali sah
 *   POST /akses-keluarga/:id/cabut { alasan }
 *
 * Validasi resep ulang hanya oleh nakes DOKTER/DOKTER_SPESIALIS/DOKTER_GIGI atau APOTEKER (Permenkes
 * 72/2016: portal hanya menyampaikan PERMINTAAN; resep baru tetap ditulis dokter di RME).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { emitEvent } from '../../core/events.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import * as kel from './portal.keluarga.js';

export const adminLanjutanRouter = Router();

const PROFESI_VALIDASI = { DOKTER: 'DOKTER', DOKTER_SPESIALIS: 'DOKTER', DOKTER_GIGI: 'DOKTER', APOTEKER: 'APOTEKER' };
const LIHAT_RU = ['resep_ulang.lihat', 'resep_ulang.validasi'];

// ---- Resep ulang ------------------------------------------------------------------------------
adminLanjutanRouter.get(
  '/resep-ulang',
  requirePermission(...LIHAT_RU),
  validate({ query: z.object({ status: z.enum(['DIAJUKAN', 'DISETUJUI', 'DITOLAK', 'SELESAI', 'DIBATALKAN']).optional(), saya: zx.bool().optional() }) }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['p.is_rahasia = 0'];
    const params = [];
    if (q.status) {
      where.push('pr.status = ?');
      params.push(q.status);
    }
    if (q.saya) {
      if (!req.user.nakesId) throw BadRequest('Akun Anda tidak terhubung ke data nakes');
      where.push('pr.dokter_id = ?');
      params.push(req.user.nakesId);
    }
    const rows = await query(
      `SELECT pr.id, pr.no_permintaan, pr.status, pr.created_at, pr.diputuskan_at, pr.tanggal_ambil, p.no_rm, p.nama AS pasien_nama,
              ra.no_resep AS resep_asal_no, ${NAMA_NAKES_SQL('n')} AS dokter_nama, d.nama AS depo_nama,
              (SELECT COUNT(*) FROM portal_resep_ulang_item i WHERE i.permintaan_id = pr.id) AS jumlah_obat,
              IF(pr.diajukan_oleh_id <> pr.pasien_id, 1, 0) AS oleh_keluarga
         FROM portal_resep_ulang pr JOIN pasien p ON p.id = pr.pasien_id JOIN resep ra ON ra.id = pr.resep_asal_id
         LEFT JOIN nakes n ON n.id = pr.dokter_id LEFT JOIN unit d ON d.id = pr.depo_id
        WHERE ${where.join(' AND ')} ORDER BY pr.status = 'DIAJUKAN' DESC, pr.id DESC LIMIT 300`,
      params,
    );
    return ok(res, rows);
  },
);

async function detailRu(id, req) {
  const pr = await queryOne(
    `SELECT pr.*, p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, p.jenis_kelamin, p.alergi, ra.no_resep AS resep_asal_no, ra.waktu_serah AS resep_asal_serah,
            ${NAMA_NAKES_SQL('n')} AS dokter_nama, d.nama AS depo_nama, o.nama AS diajukan_oleh_nama, u.nama AS diputuskan_oleh_nama, rb.no_resep AS resep_baru_no
       FROM portal_resep_ulang pr JOIN pasien p ON p.id = pr.pasien_id JOIN pasien o ON o.id = pr.diajukan_oleh_id JOIN resep ra ON ra.id = pr.resep_asal_id
       LEFT JOIN nakes n ON n.id = pr.dokter_id LEFT JOIN unit d ON d.id = pr.depo_id LEFT JOIN pengguna u ON u.id = pr.diputuskan_oleh
       LEFT JOIN resep rb ON rb.id = pr.resep_id
      WHERE pr.id = ?`,
    [id],
  );
  if (!pr) throw NotFound('Permintaan resep ulang');
  // KEAMANAN: pasien rahasia (break-the-glass) & log akses rekam medis.
  await assertAksesPasien(req.user, pr.pasien_id, { req, aksi: 'BACA', sumber: 'Resep ulang portal' });
  const items = await query(
    `SELECT i.id, i.resep_item_id, i.barang_id, i.qty, i.signa, b.nama AS barang_nama, b.kekuatan, b.satuan
       FROM portal_resep_ulang_item i JOIN barang b ON b.id = i.barang_id WHERE i.permintaan_id = ? ORDER BY i.id`,
    [id],
  );
  return { ...pr, items };
}

adminLanjutanRouter.get('/resep-ulang/:id', requirePermission(...LIHAT_RU), async (req, res) => ok(res, await detailRu(paramId(req), req)));

const putuskanSchema = z
  .object({ setuju: zx.bool(), catatan: zx.optStr(500), tanggal_ambil: zx.optDate() })
  .refine((b) => b.setuju || b.catatan, { path: ['catatan'], message: 'Alasan penolakan wajib diisi' });
adminLanjutanRouter.post('/resep-ulang/:id/putuskan', requirePermission('resep_ulang.validasi'), validate({ body: putuskanSchema }), async (req, res) => {
  const id = paramId(req);
  const peran = PROFESI_VALIDASI[req.user.nakesProfesi];
  if (!peran) throw Forbidden('Permintaan resep ulang hanya dapat diputuskan dokter atau apoteker');
  await detailRu(id, req);
  if (req.body.setuju && req.body.tanggal_ambil && req.body.tanggal_ambil < formatDate()) throw BadRequest('Tanggal ambil tidak boleh sebelum hari ini');
  const r = await query(
    `UPDATE portal_resep_ulang SET status = ?, diputuskan_oleh = ?, diputuskan_peran = ?, diputuskan_at = NOW(), catatan_keputusan = ?, tanggal_ambil = ?
      WHERE id = ? AND status = 'DIAJUKAN'`,
    [req.body.setuju ? 'DISETUJUI' : 'DITOLAK', req.user.id, peran, req.body.catatan ?? null, req.body.setuju ? (req.body.tanggal_ambil ?? null) : null, id],
  );
  if (!r.affectedRows) throw Conflict('Permintaan sudah diputuskan / dibatalkan');
  await audit(req, { aksi: 'UPDATE', entitas: 'portal_resep_ulang', entitasId: id, data: { ...req.body, peran } });
  emitEvent('resep_ulang.diputuskan', { id });
  return ok(res, await detailRu(id, req));
});

adminLanjutanRouter.post('/resep-ulang/:id/selesai', requirePermission('resep_ulang.validasi'), validate({ body: z.object({ resep_id: zx.id('Pilih resep baru') }) }), async (req, res) => {
  const id = paramId(req);
  const pr = await detailRu(id, req);
  if (pr.status !== 'DISETUJUI') throw Conflict('Hanya permintaan yang disetujui yang dapat diselesaikan');
  const rb = await queryOne('SELECT id, pasien_id, status, waktu_resep FROM resep WHERE id = ?', [req.body.resep_id]);
  if (!rb || Number(rb.pasien_id) !== Number(pr.pasien_id)) throw BadRequest('Resep baru harus milik pasien yang sama');
  if (rb.status === 'BATAL') throw BadRequest('Resep tersebut sudah dibatalkan');
  if (Number(rb.id) === Number(pr.resep_asal_id) || String(rb.waktu_resep) < String(pr.created_at)) throw BadRequest('Pilih resep yang ditulis setelah permintaan diajukan');
  const r = await query("UPDATE portal_resep_ulang SET status = 'SELESAI', resep_id = ?, selesai_at = NOW() WHERE id = ? AND status = 'DISETUJUI'", [rb.id, id]);
  if (!r.affectedRows) throw Conflict('Status permintaan berubah, muat ulang');
  await audit(req, { aksi: 'UPDATE', entitas: 'portal_resep_ulang', entitasId: id, data: { status: 'SELESAI', resep_id: rb.id } });
  return ok(res, await detailRu(id, req));
});

// ---- Edukasi (CRUD generik) --------------------------------------------------------------------
const edukasiSchema = z.object({
  judul: zx.str(200, 'Judul wajib diisi'),
  kategori: zx.str(60, 'Kategori wajib diisi'),
  ringkasan: zx.optStr(500),
  isi: z.string({ error: 'Isi wajib diisi' }).trim().min(20, 'Isi materi minimal 20 karakter').max(20_000),
  url_video: z.preprocess(
    (v) => (v === '' ? null : v),
    z.string().trim().max(500).regex(/^https:\/\/[^\s<>"']+$/, 'Tautan video wajib https://').nullable().optional(),
  ),
  sumber: zx.optStr(255),
  terbit: zx.bool().default(false),
  urutan: zx.numOr(0, z.number().int().min(0).max(9999)),
});
adminLanjutanRouter.use(
  '/edukasi',
  createCrudRouter({
    table: 'portal_edukasi',
    label: 'Materi edukasi',
    schema: edukasiSchema,
    searchable: ['t.judul', 't.kategori'],
    sortable: { judul: 't.judul', urutan: 't.urutan', updated_at: 't.updated_at' },
    defaultSort: 't.urutan ASC',
    filters: { kategori: 't.kategori', terbit: 't.terbit' },
    permission: 'edukasi.kelola',
    lihat: ['edukasi.kelola', 'portal.kelola'],
    optionLabel: 't.judul',
    beforeSave: (data, { req, id }) => ({ ...data, ...(id ? {} : { created_by: req.user.id }), updated_by: req.user.id }),
  }),
);

// ---- Akses keluarga (petugas) ---------------------------------------------------------------------
adminLanjutanRouter.get('/akses-keluarga', requirePermission('portal.kelola'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  return ok(res, await kel.daftarAksesPetugas({ q }));
});
const aksesSchema = z.object({
  pasien_id: zx.id('Pilih pasien'),
  wali_pasien_id: zx.id('Pilih keluarga/wali'),
  hubungan: z.enum(kel.HUBUNGAN, { error: 'Pilih hubungan' }),
  hak: z.array(z.enum(Object.keys(kel.HAK_KELUARGA))).min(1, 'Pilih minimal satu hak'),
  berlaku_sampai: zx.optDate(),
  dasar: z.string({ error: 'Dasar pemberian akses wajib diisi' }).trim().min(10, 'Tuliskan dasar (mis. nomor formulir persetujuan / penetapan wali), min. 10 karakter').max(255),
});
adminLanjutanRouter.post('/akses-keluarga', requirePermission('portal.kelola'), validate({ body: aksesSchema }), async (req, res) => {
  await assertAksesPasien(req.user, req.body.pasien_id, { req, aksi: 'TULIS', sumber: 'Akses keluarga portal' });
  const r = await kel.beriOlehPetugas(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'portal_akses_keluarga', entitasId: r.id, data: req.body });
  return created(res, r);
});
adminLanjutanRouter.post('/akses-keluarga/:id/cabut', requirePermission('portal.kelola'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  await kel.cabut(paramId(req), { oleh: 'PETUGAS', alasan: req.body.alasan });
  await audit(req, { aksi: 'UPDATE', entitas: 'portal_akses_keluarga', entitasId: paramId(req), data: { status: 'DICABUT', alasan: req.body.alasan } });
  return ok(res, { id: paramId(req) });
});
