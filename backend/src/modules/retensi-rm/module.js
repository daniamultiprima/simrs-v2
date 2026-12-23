/**
 * RETENSI & PEMUSNAHAN REKAM MEDIS + PEMINJAMAN BERKAS — /api/v1/retensi-rm
 *
 *   Ringkasan  : GET  /retensi-rm/ringkasan
 *   Aturan     : GET  /retensi-rm/aturan · PUT /retensi-rm/aturan/:media           (retensi_rm.kelola)
 *   Pelestarian: GET/POST /retensi-rm/pelestarian · DELETE /retensi-rm/pelestarian/:id
 *   Jatuh tempo: GET  /retensi-rm/jatuh-tempo?media=&tahap=INAKTIF|JATUH_TEMPO&q=&page=&limit=
 *   Usulan     : GET  /retensi-rm/pemusnahan?status= · POST /retensi-rm/pemusnahan { media, ids[] | semua }
 *                GET  /retensi-rm/pemusnahan/:id · POST .../:id/ajukan · .../:id/setujui · .../:id/tolak
 *                POST .../:id/batal · .../:id/laksanakan · GET .../:id/verifikasi
 *                POST /retensi-rm/pemusnahan-item/:id/keluarkan { alasan }
 *   Berkas     : GET/POST /retensi-rm/berkas · PATCH /retensi-rm/berkas/:id · POST /retensi-rm/berkas/inaktifkan
 *   Peminjaman : GET/POST /retensi-rm/peminjaman · GET /retensi-rm/peminjaman/:id · POST .../:id/kembali
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { assertCanApprove } from '../../core/hierarki.js';
import { NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { query, queryOne } from '../../db/pool.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import * as svc from './retensi.service.js';

const router = Router();
router.use(requireAuth);

const lihat = requirePermission('retensi_rm.lihat', 'retensi_rm.kelola', 'retensi_rm.setujui', 'retensi_rm.musnahkan');
const kelola = requirePermission('retensi_rm.kelola');
const MEDIA = z.enum(['ELEKTRONIK', 'KERTAS']);
/** Tanggal opsional yang tidak boleh melebihi hari ini (zona RS), mis. kunjungan terakhir berkas lama. */
const optDateLalu = (pesan) => zx.optDate().refine((s) => !s || s <= formatDate(), pesan);

router.get('/ringkasan', requirePermission('retensi_rm.lihat', 'retensi_rm.kelola', 'berkas_rm.lihat', 'berkas_rm.kelola'), async (_req, res) => ok(res, await svc.ringkasan()));

// ---- Aturan --------------------------------------------------------------------
router.get('/aturan', lihat, async (_req, res) => ok(res, await svc.listAturan()));
router.put(
  '/aturan/:media',
  kelola,
  validate({
    body: z.object({
      masa_aktif_tahun: zx.num(z.number().int().min(1).max(99)),
      masa_inaktif_tahun: zx.num(z.number().int().min(0).max(99)),
      pelestarian_tahun: zx.num(z.number().int().min(0).max(99)).default(0),
      kecualikan_meninggal: zx.bool().default(false),
      kecualikan_rahasia: zx.bool().default(true),
      dasar_hukum: zx.optStr(255),
      keterangan: zx.optStr(500),
    }),
  }),
  async (req, res) => {
    const media = MEDIA.safeParse(req.params.media);
    if (!media.success) throw NotFound('Aturan retensi');
    const out = await svc.simpanAturan(media.data, req.body, req.user.id);
    await audit(req, { aksi: 'UPDATE', entitas: 'rm_retensi_aturan', entitasId: req.params.media, data: req.body });
    return ok(res, out);
  },
);

// ---- Pelestarian ------------------------------------------------------------------
router.get('/pelestarian', lihat, async (_req, res) => ok(res, await svc.listPelestarian()));
router.post(
  '/pelestarian',
  kelola,
  validate({
    body: z
      .object({
        pasien_id: zx.id('Pasien wajib dipilih'),
        alasan: z.enum(['KASUS_HUKUM', 'PENELITIAN_PENDIDIKAN', 'NILAI_GUNA_KHUSUS', 'PERMINTAAN_PASIEN', 'LAINNYA'], { error: 'Pilih alasan pelestarian' }),
        keterangan: zx.optStr(500),
        sampai: zx.optDate().refine((s) => !s || s >= formatDate(), 'Berlaku sampai tidak boleh sebelum hari ini (kosongkan bila permanen)'),
      })
      .refine((b) => b.alasan !== 'LAINNYA' || b.keterangan, { path: ['keterangan'], message: 'Jelaskan alasan pelestarian (alasan "Lainnya")' }),
  }),
  async (req, res) => {
    const out = await svc.tambahPelestarian(req.body, req.user.id);
    await audit(req, { aksi: 'CREATE', entitas: 'rm_pelestarian', entitasId: out.id, data: req.body });
    return created(res, out);
  },
);
router.delete('/pelestarian/:id', kelola, async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM rm_pelestarian WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Data pelestarian');
  await audit(req, { aksi: 'DELETE', entitas: 'rm_pelestarian', entitasId: id });
  return ok(res, { id });
});

// ---- Jatuh tempo ------------------------------------------------------------------
router.get(
  '/jatuh-tempo',
  lihat,
  validate({
    query: z.object({
      media: MEDIA.default('ELEKTRONIK'),
      tahap: z.enum(['INAKTIF', 'JATUH_TEMPO']).default('JATUH_TEMPO'),
      q: z.string().trim().max(60).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  async (req, res) => {
    const { media, tahap, q, page, limit } = req.validQuery;
    const out = await svc.kandidat({ media, tahap, q, limit, offset: (page - 1) * limit });
    return ok(res, { aturan: out.aturan, rows: out.rows }, { page, limit, total: out.total, totalPages: Math.max(1, Math.ceil(out.total / limit)) });
  },
);

// ---- Usulan pemusnahan ------------------------------------------------------------
router.get('/pemusnahan', lihat, validate({ query: z.object({ status: z.string().regex(/^[A-Z_,]*$/).optional() }) }), async (req, res) => ok(res, await svc.listUsulan(req.validQuery)));
router.post(
  '/pemusnahan',
  kelola,
  validate({ body: z.object({ media: MEDIA, ids: z.array(z.coerce.number().int().positive()).max(500).optional(), semua: zx.bool().default(false), catatan: zx.optStr(500) }) }),
  async (req, res) => {
    const id = await svc.buatUsulan(req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'rm_pemusnahan', entitasId: id, data: { media: req.body.media, jumlah: req.body.ids?.length ?? 'semua' } });
    return created(res, await svc.getUsulan(id));
  },
);
router.get('/pemusnahan/:id', lihat, async (req, res) => ok(res, await svc.getUsulan(paramId(req))));
router.get('/pemusnahan/:id/verifikasi', lihat, async (req, res) => ok(res, await svc.verifikasiBeritaAcara(paramId(req))));

router.post('/pemusnahan/:id/ajukan', kelola, async (req, res) => {
  const id = paramId(req);
  const layak = await svc.ajukan(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_pemusnahan', entitasId: id, data: { status: 'DIAJUKAN', layak } });
  return ok(res, await svc.getUsulan(id));
});

/** Persetujuan berjenjang: bukan pembuat usulan; atasan/peran lebih tinggi dengan izin setujui. */
async function putus(req, res, setuju) {
  const id = paramId(req);
  const u = await queryOne('SELECT dibuat_by FROM rm_pemusnahan WHERE id = ?', [id]);
  if (!u) throw NotFound('Usulan pemusnahan');
  await assertCanApprove(req.user, Number(u.dibuat_by), 'retensi_rm.setujui');
  await svc.putuskan(id, { setuju, alasan: req.body?.alasan }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_pemusnahan', entitasId: id, data: { status: setuju ? 'DISETUJUI' : 'DITOLAK', alasan: req.body?.alasan } });
  return ok(res, await svc.getUsulan(id));
}
const setujui = requirePermission('retensi_rm.setujui');
router.post('/pemusnahan/:id/setujui', setujui, (req, res) => putus(req, res, true));
router.post('/pemusnahan/:id/tolak', setujui, validate({ body: z.object({ alasan: zx.str(255, 'Alasan penolakan wajib diisi') }) }), (req, res) => putus(req, res, false));

router.post('/pemusnahan/:id/batal', kelola, async (req, res) => {
  const id = paramId(req);
  await svc.batalkan(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_pemusnahan', entitasId: id, data: { status: 'BATAL' } });
  return ok(res, await svc.getUsulan(id));
});

router.post(
  '/pemusnahan/:id/laksanakan',
  requirePermission('retensi_rm.musnahkan'),
  validate({
    body: z.object({
      metode: z.enum(['PENANDAAN_ELEKTRONIK', 'PENCACAHAN', 'PEMBAKARAN', 'PENGHANCURAN_KIMIA']),
      lokasi: zx.str(150, 'Lokasi pelaksanaan wajib diisi'),
      saksi: zx.optStr(255),
      tim: z.array(z.object({ nama: zx.str(120, 'Nama anggota tim wajib diisi'), jabatan: zx.str(120, 'Jabatan anggota tim wajib diisi') })).min(2, 'Tim pemusnah minimal 2 orang').max(15, 'Tim pemusnah maksimal 15 orang'),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const out = await svc.laksanakan(id, req.body, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'rm_pemusnahan', entitasId: id, data: { status: 'DILAKSANAKAN', metode: req.body.metode, ...out } });
    return ok(res, await svc.getUsulan(id));
  },
);

router.post('/pemusnahan-item/:id/keluarkan', kelola, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  await svc.keluarkanItem(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_pemusnahan_item', entitasId: id, data: { status: 'DIKELUARKAN', alasan: req.body.alasan } });
  return ok(res, { id });
});

// ---- Berkas fisik -------------------------------------------------------------------
const berkasLihat = requirePermission('berkas_rm.lihat', 'berkas_rm.kelola', 'retensi_rm.lihat', 'retensi_rm.kelola');
const berkasKelola = requirePermission('berkas_rm.kelola');

router.get('/berkas', berkasLihat, validate({ query: z.object({ q: z.string().trim().max(60).optional(), status: z.enum(['AKTIF', 'INAKTIF', 'DIMUSNAHKAN']).optional() }) }), async (req, res) =>
  ok(res, await svc.listBerkas(req.validQuery)),
);
router.post(
  '/berkas',
  berkasKelola,
  validate({
    body: z.object({
      pasien_id: zx.id('Pasien wajib dipilih'),
      volume: zx.num(z.number().int('Volume harus bilangan bulat').min(1, 'Volume minimal 1').max(999, 'Volume maksimal 999')).optional(),
      lokasi: zx.optStr(60),
      tanggal_terakhir: optDateLalu('Kunjungan terakhir tidak boleh melebihi hari ini'),
      catatan: zx.optStr(255),
    }),
  }),
  async (req, res) => {
    const id = await svc.simpanBerkas(req.body);
    await audit(req, { aksi: 'CREATE', entitas: 'rm_berkas', entitasId: id, data: req.body });
    return created(res, { id });
  },
);
router.patch('/berkas/:id', berkasKelola, validate({ body: z.object({ lokasi: zx.optStr(60), tanggal_terakhir: optDateLalu('Kunjungan terakhir tidak boleh melebihi hari ini'), catatan: zx.optStr(255) }) }), async (req, res) => {
  const id = paramId(req);
  await svc.ubahBerkas(id, req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_berkas', entitasId: id, data: req.body });
  return ok(res, { id });
});
router.post('/berkas/inaktifkan', kelola, validate({ body: z.object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(500), lokasi: zx.optStr(60) }) }), async (req, res) => {
  const out = await svc.inaktifkan(req.body.ids, req.body.lokasi);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_berkas', data: { status: 'INAKTIF', ...out } });
  return ok(res, out);
});

// ---- Peminjaman (tracer) ----------------------------------------------------------
router.get(
  '/peminjaman',
  berkasLihat,
  validate({ query: z.object({ status: z.enum(['DIPINJAM', 'KEMBALI']).optional(), terlambat: zx.bool().optional(), q: z.string().trim().max(60).optional() }) }),
  async (req, res) => ok(res, await svc.listPeminjaman(req.validQuery)),
);
router.get('/peminjaman/:id', berkasLihat, async (req, res) => ok(res, await svc.getPeminjaman(paramId(req))));
router.post(
  '/peminjaman',
  berkasKelola,
  validate({
    body: z
      .object({
        berkas_id: zx.optId(),
        pasien_id: zx.optId(),
        peminjam_nama: zx.str(120, 'Nama peminjam wajib diisi'),
        peminjam_pengguna_id: zx.optId(),
        unit_id: zx.optId(),
        keperluan: z.enum(['PELAYANAN', 'PENELITIAN', 'HUKUM', 'AUDIT_KLAIM', 'LAINNYA'], { error: 'Pilih keperluan' }),
        keterangan: zx.optStr(255),
        jatuh_tempo: zx.date('Jatuh tempo kembali wajib diisi'),
      })
      // Form memilih PASIEN (berkas volume terakhir) → galat ditaruh di kolom pasien_id.
      .refine((b) => b.berkas_id || b.pasien_id, { message: 'Pasien wajib dipilih', path: ['pasien_id'] }),
  }),
  async (req, res) => {
    const id = await svc.pinjam(req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'rm_peminjaman', entitasId: id, data: req.body });
    return created(res, await svc.getPeminjaman(id));
  },
);
router.post('/peminjaman/:id/kembali', berkasKelola, validate({ body: z.object({ kondisi: zx.optStr(120) }) }), async (req, res) => {
  const id = paramId(req);
  await svc.kembalikan(id, req.body.kondisi, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'rm_peminjaman', entitasId: id, data: { status: 'KEMBALI', kondisi: req.body.kondisi } });
  return ok(res, await svc.getPeminjaman(id));
});

export default { prefix: '/retensi-rm', router };
