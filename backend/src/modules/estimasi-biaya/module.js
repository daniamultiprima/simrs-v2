/**
 * ESTIMASI BIAYA SEBELUM LAYANAN — /api/v1/estimasi-biaya  (N2-27)
 *
 *   GET  /opsi                               kelas (+ rentang tarif kamar), jenis layanan, hubungan penanda tangan
 *   POST /hitung                             pratinjau hitung (tanpa simpan)          estimasi_biaya.buat
 *   GET  /?q&status&jenis_layanan&pasien_id&kunjungan_id&dari&sampai&page&limit       estimasi_biaya.lihat
 *   GET  /:id                                detail + item + hasil                     estimasi_biaya.lihat
 *   POST /                                   buat DRAF                                 estimasi_biaya.buat
 *   PUT  /:id                                ubah isian DRAF (dihitung ulang)          estimasi_biaya.buat
 *   POST /:id/terbitkan   { berlaku_hari? }  hitung ulang & bekukan, nomor dokumen siap cetak
 *   POST /:id/persetujuan { nama, hubungan } catat tanda tangan persetujuan pasien/wali (lembar cetak)
 *   POST /:id/tautkan     { kunjungan_id|null }  tautkan ke kunjungan pasien yang sama
 *   POST /:id/revisi                         salin isian ke DRAF baru
 *   POST /:id/batal       { alasan }                                                   estimasi_biaya.batal
 *   GET  /kunjungan/:kid/pembanding          estimasi vs biaya berjalan (layar kasir)  estimasi_biaya.lihat | kasir.lihat
 *
 * Data per pasien: aturan pasien rahasia & log akses RM (assertAksesPasien); bila tertaut kunjungan,
 * aturan akses kunjungan (pembatasan unit) berlaku.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { zx } from '../../core/crud.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import * as S from './estimasi.service.js';

const router = Router();
router.use(requireAuth);

const LIHAT = requirePermission('estimasi_biaya.lihat', 'estimasi_biaya.buat');
const BUAT = requirePermission('estimasi_biaya.buat');

const SUMBER = ['ADMINISTRASI', 'TINDAKAN', 'LAB', 'RADIOLOGI', 'OBAT', 'KAMAR', 'LAINNYA'];
const qty = (pesan = 'Jumlah wajib diisi') => zx.num(z.number().positive('Jumlah harus > 0').max(1000, 'Jumlah maksimal 1000'), pesan);

const itemSchema = z.discriminatedUnion('jenis', [
  z
    .object({
      jenis: z.literal('LAYANAN'),
      layanan_id: zx.id('Pilih layanan'),
      qty_min: qty(),
      qty_maks: qty().optional(),
      per_hari: zx.bool().default(false),
      tidak_dijamin: zx.bool().default(false),
    })
    .refine((i) => i.qty_maks == null || i.qty_maks >= i.qty_min, { path: ['qty_maks'], message: 'Jumlah maksimum tidak boleh lebih kecil dari minimum' }),
  z.object({ jenis: z.literal('PAKET'), paket_id: zx.id('Pilih paket'), tidak_dijamin: zx.bool().default(false) }),
  z
    .object({
      jenis: z.literal('MANUAL'),
      deskripsi: zx.str(200, 'Uraian wajib diisi'),
      sumber: z.enum(SUMBER, { error: 'Kategori tidak valid' }),
      harga_min: zx.money(),
      harga_maks: zx.money(),
      qty_min: qty().default(1),
      qty_maks: qty().optional(),
      per_hari: zx.bool().default(false),
      tidak_dijamin: zx.bool().default(false),
    })
    .refine((i) => i.harga_maks >= i.harga_min, { path: ['harga_maks'], message: 'Perkiraan maksimum tidak boleh lebih kecil dari minimum' })
    .refine((i) => i.qty_maks == null || i.qty_maks >= i.qty_min, { path: ['qty_maks'], message: 'Jumlah maksimum tidak boleh lebih kecil dari minimum' }),
]);

const optRupiah = () => zx.optNum(z.number().min(0, 'Tidak boleh negatif').max(9_999_999_999));

const isianSchema = z
  .object({
    pasien_id: zx.optId(),
    kunjungan_id: zx.optId(),
    penjamin_id: zx.id('Pilih penjamin'),
    jenis_layanan: z.enum(Object.keys(S.JENIS_LAYANAN), { error: 'Jenis layanan tidak valid' }),
    kelas_id: zx.optId(),
    los_min: zx.optNum(z.number().int('Lama rawat harus bilangan bulat').min(1, 'Lama rawat minimal 1 hari').max(365)),
    los_maks: zx.optNum(z.number().int('Lama rawat harus bilangan bulat').min(1, 'Lama rawat minimal 1 hari').max(365)),
    tanggal_rencana: zx.optDate(),
    dokter_id: zx.optId(),
    diagnosa_kerja: zx.optStr(255),
    rencana_tindakan: zx.optStr(500),
    catatan: zx.optStr(500),
    jkn: z
      .object({
        hak_kelas: z.preprocess((v) => (v === '' ? null : v), z.enum(['1', '2', '3']).nullable().optional()),
        naik_kelas: z.preprocess((v) => (v === '' ? null : v), z.enum(['kelas_1', 'kelas_2', 'vip', 'vvip']).nullable().optional()),
        tarif_kelas_1: optRupiah(),
        tarif_kelas_2: optRupiah(),
      })
      .nullable()
      .optional(),
    items: z.array(itemSchema).max(100, 'Maksimal 100 item').default([]),
  })
  .superRefine((d, ctx) => {
    if (!d.pasien_id && !d.kunjungan_id) ctx.addIssue({ code: 'custom', path: ['pasien_id'], message: 'Pasien wajib dipilih' });
    if ((d.los_min == null) !== (d.los_maks == null)) ctx.addIssue({ code: 'custom', path: [d.los_min == null ? 'los_min' : 'los_maks'], message: 'Isi lama rawat minimum dan maksimum' });
    if (d.los_min != null && d.los_maks != null && d.los_maks < d.los_min) ctx.addIssue({ code: 'custom', path: ['los_maks'], message: 'Lama rawat maksimum tidak boleh lebih kecil dari minimum' });
    if (d.jenis_layanan === 'RAWAT_INAP' && d.los_min == null) ctx.addIssue({ code: 'custom', path: ['los_min'], message: 'Rawat inap wajib mengisi perkiraan lama rawat' });
    if (d.los_min != null && !d.kelas_id) ctx.addIssue({ code: 'custom', path: ['kelas_id'], message: 'Pilih kelas kamar untuk menghitung biaya kamar' });
    if (d.tanggal_rencana && d.tanggal_rencana < formatDate()) ctx.addIssue({ code: 'custom', path: ['tanggal_rencana'], message: 'Tanggal rencana tidak boleh sebelum hari ini' });
    if (d.jenis_layanan !== 'RAWAT_INAP' && d.los_min == null && d.items.length === 0) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Tambahkan minimal satu item layanan' });
  });

router.get('/opsi', LIHAT, async (_req, res) => ok(res, await S.opsi()));

// Pilihan combobox khusus modul ini (izin estimasi_biaya.buat — kasir/admisi tidak selalu punya izin
// master/paket/pasien). Pasien rahasia tidak muncul bagi pengguna tanpa akses.rahasia.
const cariQuery = validate({ query: z.object({ q: z.string().trim().max(60).default(''), pasien_id: zx.optId() }) });
router.get('/opsi/:jenis', BUAT, cariQuery, async (req, res) => {
  const jenis = String(req.params.jenis);
  if (!['pasien', 'layanan', 'paket', 'penjamin', 'dokter', 'kunjungan'].includes(jenis)) return ok(res, []);
  return ok(res, await S.opsiCari(req.user, jenis, req.validQuery));
});

router.post('/hitung', BUAT, validate({ body: isianSchema }), async (req, res) => ok(res, await S.pratinjau(req, req.body)));

const daftarQuery = z.object({
  q: z.string().trim().max(60).optional(),
  status: z.enum(['DRAF', 'DITERBITKAN', 'DISETUJUI', 'BATAL', 'KEDALUWARSA']).optional(),
  jenis_layanan: z.enum(Object.keys(S.JENIS_LAYANAN)).optional(),
  pasien_id: zx.optId(),
  kunjungan_id: zx.optId(),
  dari: zx.optDate(),
  sampai: zx.optDate(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
router.get('/', LIHAT, validate({ query: daftarQuery }), async (req, res) => {
  const q = req.validQuery;
  const r = await S.daftar(req.user, q);
  return ok(res, r.rows, { page: q.page, limit: q.limit, total: r.total, totalPages: Math.max(1, Math.ceil(r.total / q.limit)) });
});

router.get(
  '/kunjungan/:kid/pembanding',
  requirePermission('estimasi_biaya.lihat', 'kasir.lihat'),
  async (req, res) => ok(res, await S.pembanding(req, paramId(req, 'kid'))),
);

router.get('/:id', LIHAT, validate({ query: z.object({ cetak: zx.bool().optional() }) }), async (req, res) =>
  ok(res, await S.detail(req, paramId(req), { aksi: req.validQuery.cetak ? 'CETAK' : 'BACA' })),
);

router.post('/', BUAT, validate({ body: isianSchema }), async (req, res) => created(res, await S.buat(req, req.body)));
router.put('/:id', BUAT, validate({ body: isianSchema }), async (req, res) => ok(res, await S.ubah(req, paramId(req), req.body)));

router.post(
  '/:id/terbitkan',
  BUAT,
  validate({ body: z.object({ berlaku_hari: zx.numOr(S.BERLAKU_BAWAAN_HARI, z.number().int().min(1, 'Minimal 1 hari').max(90, 'Maksimal 90 hari')) }) }),
  async (req, res) => ok(res, await S.terbitkan(req, paramId(req), req.body)),
);

router.post(
  '/:id/persetujuan',
  BUAT,
  validate({ body: z.object({ nama: zx.str(150, 'Nama penanda tangan wajib diisi'), hubungan: z.enum(Object.keys(S.HUBUNGAN), { error: 'Pilih hubungan dengan pasien' }) }) }),
  async (req, res) => ok(res, await S.setujui(req, paramId(req), req.body)),
);

router.post('/:id/tautkan', BUAT, validate({ body: z.object({ kunjungan_id: zx.optId() }) }), async (req, res) =>
  ok(res, await S.tautkan(req, paramId(req), req.body.kunjungan_id ?? null)),
);

router.post('/:id/revisi', BUAT, async (req, res) => created(res, await S.revisi(req, paramId(req))));

router.post(
  '/:id/batal',
  requirePermission('estimasi_biaya.batal'),
  validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(5, 'Alasan minimal 5 karakter').max(255) }) }),
  async (req, res) => ok(res, await S.batal(req, paramId(req), req.body.alasan)),
);

export default { prefix: '/estimasi-biaya', router };
