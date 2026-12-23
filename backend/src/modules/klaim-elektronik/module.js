/**
 * KLAIM ELEKTRONIK JKN — /api/v1/klaim-elektronik
 * (P1-01 berkas E-Klaim, P1-02 TTE resume terintegrasi alur pulang, P2-06 selisih naik kelas)
 *
 *   GET    /pengaturan · PUT /pengaturan                gerbang TTE/berkas, berkas wajib, unggah otomatis, % VIP
 *   GET    /worklist?status=BELUM|GAGAL|SIAP_UNGGAH|TTE&q  kelengkapan berkas lintas klaim
 *   GET    /ringkas?ids=1,2,3                           ringkasan berkas & TTE per kunjungan (kolom daftar klaim)
 *   GET    /:kunjunganId/berkas                         daftar berkas + kelengkapan wajib
 *   POST   /:kunjunganId/berkas/bangkitkan { jenis? }   render PDF dari RME/billing (resume, SEP, tagihan, lab, rad, resep, identitas, ruang rawat)
 *   POST   /:kunjunganId/berkas/unggah (multipart: file, file_class, judul?)  unggahan manual
 *   POST   /:kunjunganId/berkas/kirim { ids? }          file_upload ke E-Klaim (klaim GROUPED)
 *   POST   /:kunjunganId/berkas/sinkron                 file_get → rekonsiliasi
 *   POST   /:kunjunganId/status-bpjs                    get_claim_status
 *   GET    /:kunjunganId/cetak-klaim                    claim_print (PDF)
 *   GET    /berkas/:berkasId/unduh                      unduh/lihat PDF berkas
 *   POST   /berkas/:berkasId/kirim                      unggah satu berkas
 *   DELETE /berkas/:berkasId                            hapus (file_delete bila sudah di E-Klaim)
 *   GET    /:kunjunganId/tte-resume                     status TTE resume (DPJP, dokumen)
 *   GET    /:kunjunganId/tte-resume/pratinjau           PDF resume dirender server (belum ditandatangani)
 *   POST   /:kunjunganId/tte-resume/ajukan { ulang? }   buat dokumen TTE untuk DPJP
 *   POST   /:kunjunganId/tte-resume/tandatangani { passphrase, ulang? }  satu klik oleh DPJP
 *   GET    /:kunjunganId/naik-kelas · PUT /:kunjunganId/naik-kelas · POST /:kunjunganId/naik-kelas/terapkan
 *
 * KEAMANAN: akses kunjungan diperiksa (unit, pasien rahasia, log akses RM) lewat router.param;
 * passphrase TTE hanya diteruskan ke PSrE (tidak disimpan/dicatat), dibatasi 5×/15 menit.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { onEvent } from '../../core/events.js';
import { makeUploader, streamFile } from '../../core/files.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { queryOne } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { paramKunjungan, paramDariTabel } from '../kunjungan/kunjungan.helpers.js';
import * as B from './berkas.service.js';
import * as TTE from './tte-resume.js';
import * as NK from './naik-kelas.js';
import { FILE_CLASS, JENIS_BERKAS, renderResume } from './berkas.generator.js';
import { getPengaturanKlaimElektronik, setPengaturanKlaimElektronik } from './kelengkapan.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

// ---- Pekerja latar & event ----------------------------------------------------------------
// Ber-kunci lintas instans (core/pekerja.js, N2-32).
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('klaim-elektronik-antrean', 5 * 60 * 1000, () => B.prosesAntreanUlang());
// Setelah grouping (new_claim sudah ada di E-Klaim): bangkitkan & unggah otomatis bila diaktifkan.
onEvent('klaim.status', async ({ kunjunganId, status }) => {
  if (status !== 'GROUPED') return;
  const pg = await getPengaturanKlaimElektronik();
  if (!pg.unggah_otomatis) return;
  await B.bangkitkan(kunjunganId, null);
  await B.kirimSemua(kunjunganId, null);
});
// Resume ber-TTE → ganti berkas resume_medis dengan PDF bertanda tangan (bila klaim belum final).
onEvent('tte.ditandatangani', async ({ kunjunganId, jenis }) => {
  if (!kunjunganId || !['RESUME_MEDIS', 'RINGKASAN_PULANG'].includes(jenis)) return;
  const k = await queryOne("SELECT k.status, pj.jenis AS pj, COALESCE(kl.status,'DRAFT') AS ks FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN klaim kl ON kl.kunjungan_id = k.id WHERE k.id = ?", [kunjunganId]);
  if (k?.pj !== 'BPJS' || k.status !== 'SELESAI' || !B.STATUS_BOLEH_UBAH.includes(k.ks)) return;
  await B.bangkitkan(kunjunganId, null, { jenis: ['RESUME_MEDIS'] });
  const pg = await getPengaturanKlaimElektronik();
  if (pg.unggah_otomatis && k.ks === 'GROUPED') await B.kirimSemua(kunjunganId, null);
});

const router = Router();
router.use(requireAuth);
router.param('kunjunganId', paramKunjungan());
router.param('berkasId', paramDariTabel('klaim_berkas'));

const LIHAT = ['klaim.lihat', 'klaim.koding', 'klaim.kelola'];
const UBAH = ['klaim.koding', 'klaim.kelola'];
const upload = makeUploader(['pdf', 'image'], 10);
const batasTtd = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => `tte-resume:${req.user?.id ?? 'anon'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak percobaan tanda tangan. Coba lagi 15 menit lagi.' } },
});

// ---- Pengaturan -----------------------------------------------------------------------------
const GERBANG = z.enum(['NONAKTIF', 'PERINGATAN', 'WAJIB_RI', 'WAJIB']);
const pengaturanSchema = z.object({
  gerbang_tte_resume: GERBANG,
  gerbang_berkas: z.enum(['NONAKTIF', 'PERINGATAN', 'WAJIB']),
  berkas_wajib: z.array(z.enum(FILE_CLASS)).max(FILE_CLASS.length).transform((a) => [...new Set(a)]),
  unggah_otomatis: zx.bool(),
  sertakan_sep: zx.bool(),
  naik_kelas_pct_vip: zx.num(z.number().min(0).max(NK.BATAS_PCT_VIP, `Maksimal ${NK.BATAS_PCT_VIP}% (Permenkes 3/2023)`)),
});
router.get('/pengaturan', requirePermission(...LIHAT, 'kasir.lihat'), async (_req, res) =>
  ok(res, { ...(await getPengaturanKlaimElektronik()), _opsi: { file_class: FILE_CLASS, jenis: Object.entries(JENIS_BERKAS).map(([k, v]) => ({ jenis: k, ...v })) } }),
);
router.put('/pengaturan', requirePermission('klaim.kelola'), validate({ body: pengaturanSchema }), async (req, res) => {
  await setPengaturanKlaimElektronik(req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengaturan', entitasId: 'klaim_elektronik', data: req.body });
  return ok(res, req.body);
});

// ---- Worklist ---------------------------------------------------------------------------------
router.get(
  '/worklist',
  requirePermission(...LIHAT),
  validate({ query: z.object({ status: z.enum(['BELUM', 'GAGAL', 'SIAP_UNGGAH', 'TTE']).optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) }) }),
  async (req, res) => {
    const r = await B.worklist(req.validQuery);
    return ok(res, r.rows, { page: r.page, limit: r.limit, total: r.total, totalPages: Math.max(1, Math.ceil(r.total / r.limit)) });
  },
);
router.get('/ringkas', requirePermission(...LIHAT), validate({ query: z.object({ ids: z.string().regex(/^\d+(,\d+){0,199}$/, 'Daftar id tidak valid') }) }), async (req, res) =>
  ok(res, await B.ringkasPerKunjungan(req.validQuery.ids.split(',').map(Number))),
);

// ---- Berkas per kunjungan -------------------------------------------------------------------
router.get('/:kunjunganId/berkas', requirePermission(...LIHAT), async (req, res) => ok(res, await B.daftar(paramId(req, 'kunjunganId'))));

router.post(
  '/:kunjunganId/berkas/bangkitkan',
  requirePermission(...UBAH),
  validate({ body: z.object({ jenis: z.array(z.enum(Object.keys(JENIS_BERKAS))).max(10).optional() }) }),
  async (req, res) => {
    const id = paramId(req, 'kunjunganId');
    const r = await B.bangkitkan(id, req.user, { jenis: req.body.jenis });
    await audit(req, { aksi: 'CREATE', entitas: 'klaim_berkas', entitasId: id, data: { bangkitkan: r.map((x) => `${x.jenis}:${x.hasil}`) } });
    return ok(res, r);
  },
);

router.post(
  '/:kunjunganId/berkas/unggah',
  requirePermission(...UBAH),
  upload,
  validate({ body: z.object({ file_class: z.enum(FILE_CLASS, { error: 'Pilih kelas berkas' }), judul: zx.optStr(200) }) }),
  async (req, res) => {
    const id = paramId(req, 'kunjunganId');
    const b = await B.unggahManual(id, { file: req.file, file_class: req.body.file_class, judul: req.body.judul }, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'klaim_berkas', entitasId: b.id, data: { kunjungan_id: id, file_class: b.file_class, hash: b.hash } });
    return ok(res, b);
  },
);

router.post('/:kunjunganId/berkas/kirim', requirePermission(...UBAH), validate({ body: z.object({ ids: z.array(z.coerce.number().int().positive()).max(50).optional() }) }), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const r = await B.kirimSemua(id, req.user, { ids: req.body.ids });
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_berkas', entitasId: id, data: { kirim: r.jumlah, berhasil: r.berhasil } });
  return ok(res, r);
});

router.post('/:kunjunganId/berkas/sinkron', requirePermission(...UBAH), async (req, res) => ok(res, await B.sinkron(paramId(req, 'kunjunganId'), req.user)));

router.post('/:kunjunganId/status-bpjs', requirePermission(...LIHAT), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const r = await B.statusBpjs(id, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim', entitasId: id, data: { status_bpjs: r.kode } });
  return ok(res, r);
});

router.get('/:kunjunganId/cetak-klaim', requirePermission(...LIHAT), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const r = await B.cetakKlaim(id, req.user);
  await audit(req, { aksi: 'PRINT', entitas: 'klaim', entitasId: id, data: { claim_print: true } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${r.nama}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  return res.end(r.pdf);
});

// ---- Per berkas -------------------------------------------------------------------------------
router.get('/berkas/:berkasId/unduh', requirePermission(...LIHAT), validate({ query: z.object({ unduh: zx.bool().optional() }) }), async (req, res) => {
  const b = await B.getBerkas(paramId(req, 'berkasId'));
  const row = await queryOne('SELECT * FROM lampiran WHERE id = ? AND deleted_at IS NULL', [b.lampiran_id]);
  if (!row) throw NotFound('Berkas');
  // Berkas fisik hilang (dipindah/dihapus dari folder unggahan) → 404 yang jelas; streamFile hanya
  // memutus koneksi bila berkas tidak terbaca sehingga penampil PDF menampilkan galat jaringan.
  const fisik = path.resolve(env.UPLOAD_DIR, 'private', String(row.path ?? ''));
  if (!(await fs.access(fisik).then(() => true, () => false))) throw NotFound('Berkas fisik');
  await audit(req, { aksi: 'PRINT', entitas: 'klaim_berkas', entitasId: b.id, data: { file_class: b.file_class } });
  return streamFile(res, { ...row, nama_asli: b.nama_berkas }, { download: Boolean(req.validQuery.unduh) });
});
router.post('/berkas/:berkasId/kirim', requirePermission(...UBAH), async (req, res) => {
  const id = paramId(req, 'berkasId');
  const r = await B.unggahSatu(id, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_berkas', entitasId: id, data: { file_upload: r.file_id } });
  return ok(res, r);
});
router.delete('/berkas/:berkasId', requirePermission(...UBAH), async (req, res) => {
  const id = paramId(req, 'berkasId');
  const r = await B.hapus(id, req.user);
  await audit(req, { aksi: 'DELETE', entitas: 'klaim_berkas', entitasId: id });
  return ok(res, r);
});

// ---- TTE resume (alur pulang) -------------------------------------------------------------
const LIHAT_RESUME = ['rme.lihat', ...LIHAT, 'tte.tandatangan'];
router.get('/:kunjunganId/tte-resume', requirePermission(...LIHAT_RESUME), async (req, res) => ok(res, await TTE.status(paramId(req, 'kunjunganId'), req.user)));
router.get('/:kunjunganId/tte-resume/pratinjau', requirePermission(...LIHAT_RESUME), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const r = await renderResume(id);
  await audit(req, { aksi: 'PRINT', entitas: 'resume_medis', entitasId: id, data: { pratinjau_pdf: true } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="resume_${id}.pdf"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  return res.end(r.pdf);
});
router.post('/:kunjunganId/tte-resume/ajukan', requirePermission('rme.tulis', 'tte.unggah', 'klaim.koding', 'klaim.kelola'), validate({ body: z.object({ ulang: zx.bool().default(false) }) }), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const d = await TTE.ajukan(id, req.user, { ulang: req.body.ulang });
  await audit(req, { aksi: 'CREATE', entitas: 'tte_dokumen', entitasId: d.id, data: { kunjungan_id: id, jenis: d.jenis, hash: d.hash_asli, penandatangan_id: d.penandatangan_id } });
  return ok(res, d);
});
router.post(
  '/:kunjunganId/tte-resume/tandatangani',
  requirePermission('tte.tandatangan'),
  batasTtd,
  validate({ body: z.object({ passphrase: z.string().min(1, 'Passphrase wajib diisi').max(200), ulang: zx.bool().default(false) }) }),
  async (req, res) => {
    const id = paramId(req, 'kunjunganId');
    let d;
    try {
      d = await TTE.tandatangani(id, req.body.passphrase, req.user, { ulang: req.body.ulang });
    } finally {
      req.body.passphrase = undefined; // jangan sampai ikut tercatat di mana pun
    }
    await audit(req, { aksi: 'SIGN', entitas: 'tte_dokumen', entitasId: d.id, data: { kunjungan_id: id, provider: d.provider, hash_ttd: d.hash_ttd } });
    return ok(res, d);
  },
);

// ---- Selisih naik kelas JKN ------------------------------------------------------------------
router.get('/:kunjunganId/naik-kelas', requirePermission(...LIHAT, 'kasir.lihat'), async (req, res) => ok(res, await NK.infoNaikKelas(paramId(req, 'kunjunganId'))));
const naikSchema = z
  .object({
    naik_kelas: z.enum(NK.KELAS_NAIK).nullable(),
    los: zx.optNum(z.number().int().min(1).max(365)),
    payor: z.enum(NK.PAYOR).default('peserta'),
    pct: zx.optNum(z.number().min(0).max(NK.BATAS_PCT_VIP, `Maksimal ${NK.BATAS_PCT_VIP}% dari tarif kelas 1 (Permenkes 3/2023)`)),
    // Permenkes 3/2023 Ps. 48 ayat 9–10: persetujuan tertulis peserta setelah penjelasan estimasi biaya.
    persetujuan_nama: zx.optStr(150),
  })
  .refine((v) => !v.naik_kelas || v.los != null, { path: ['los'], message: 'Lama hari naik kelas wajib diisi' })
  .refine((v) => !v.naik_kelas || String(v.persetujuan_nama ?? '').trim().length >= 3, { path: ['persetujuan_nama'], message: 'Nama penanda tangan persetujuan naik kelas wajib diisi' });
router.put('/:kunjunganId/naik-kelas', requirePermission('klaim.koding', 'klaim.kelola', 'kasir.final'), validate({ body: naikSchema }), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const r = await NK.simpanNaikKelas(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'klaim_naik_kelas', entitasId: id, data: { ...req.body, selisih: r.selisih } });
  return ok(res, r);
});
router.post('/:kunjunganId/naik-kelas/terapkan', requirePermission('kasir.final'), async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const r = await NK.terapkanKeTagihan(id);
  if (!r) throw BadRequest('Tidak ada yang diterapkan');
  await audit(req, { aksi: 'UPDATE', entitas: 'tagihan', entitasId: r.tagihan_id, data: { ditanggung: r.ditanggung, selisih_naik_kelas: r.selisih } });
  return ok(res, r);
});

export default { prefix: '/klaim-elektronik', router };
