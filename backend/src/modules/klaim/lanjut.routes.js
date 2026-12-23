/**
 * KLAIM JKN LANJUTAN per kunjungan & pengaturan — dipasang di /api/v1/klaim (sebelum rute /:kunjunganId lama).
 * ANALISIS-GAP-2026-NOV N1-06, N1-07, N1-08.
 *
 *   GET  /pengaturan-lanjut · PUT /pengaturan-lanjut     kedaluwarsa, SITB wajib, payor E-Klaim, SLA, denda, ambang fraud
 *   GET  /:kunjunganId/lanjut                            SITB, special CMG, data klinis 5.10.6 (otomatis/koreksi/efektif), payor
 *   PUT  /:kunjunganId/sitb            { nomor_register }        simpan nomor register SITB
 *   POST /:kunjunganId/sitb/validasi   { nomor_register? }       sitb_validate (E-Klaim)
 *   POST /:kunjunganId/sitb/batal                                sitb_invalidate
 *   POST /:kunjunganId/grouping-stage2 { special_cmg: [kode] }   grouper stage 2 (special CMG)
 *   PUT  /:kunjunganId/data-eklaim     { koreksi }               koreksi data klinis set_claim_data 5.10.6
 *   PUT  /:kunjunganId/payor           { payor_kode }            payor E-Klaim (JKN / bayi baru lahir / …)
 *   POST /:kunjunganId/nomor-klaim     { manual? }               generate_claim_number (payor non-JKN)
 *   GET  /:kunjunganId/sengketa                                  kasus pending/dispute klaim ini
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { ValidationError } from '../../core/errors.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { paramKunjungan } from '../kunjungan/kunjungan.helpers.js';
import * as L from './eklaim-lanjut.js';
import { getPengaturanLanjut, setPengaturanLanjut } from './pengaturan-lanjut.js';
import { perKunjungan } from './sengketa.js';

const router = Router();
router.param('kunjunganId', paramKunjungan());

const parse = (schema, data) => {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw ValidationError(formatIssues(r.error.issues));
  return r.data;
};
const LIHAT = ['klaim.lihat', 'klaim.koding', 'klaim.kelola'];
const UBAH = ['klaim.koding', 'klaim.kelola'];
const DT = z.string().regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/, 'Format YYYY-MM-DD HH:mm');
const int = (min, max) => z.number({ error: 'Harus angka' }).int('Harus bilangan bulat').min(min, `Minimal ${min}`).max(max, `Maksimal ${max}`);

// ---- Pengaturan ------------------------------------------------------------------------------
const payorSchema = z.object({
  kode: z.string().trim().regex(/^[A-Z0-9_]{2,30}$/, 'Kode huruf besar/angka/garis bawah (2–30)'),
  label: z.string().trim().min(2).max(80),
  // Kosong = payor belum dikonfigurasi (mis. Jampersal bawaan) — klaim payor itu ditolak sampai diisi.
  payor_id: z.string().trim().regex(/^(\d{1,5})?$/, 'Payplan ID berupa angka (menu E-Klaim Setup → Jaminan)'),
  payor_cd: z.string().trim().max(30),
  nomor_klaim: z.boolean(),
  bayi: z.boolean(),
});
const pengaturanSchema = z.object({
  kedaluwarsa_bulan: int(1, 24),
  peringatan_kedaluwarsa_hari: int(0, 120),
  sitb_wajib: z.boolean(),
  payor: z
    .array(payorSchema)
    .min(1)
    .max(20)
    .refine((a) => new Set(a.map((p) => p.kode)).size === a.length, 'Kode payor tidak boleh ganda')
    .refine((a) => a.some((p) => p.kode === 'JKN' && !p.nomor_klaim && !p.bayi && p.payor_id && p.payor_cd), 'Payor JKN wajib ada (tanpa nomor klaim, payor_id & payor_cd terisi)'),
  sla: z.object({ pending_hari: int(1, 90), dispute_hari: int(1, 180), jenis_hari: z.enum(['KALENDER', 'KERJA']) }),
  denda: z.object({ jatuh_tempo_hari: int(1, 90), jenis_hari: z.enum(['KALENDER', 'KERJA']), persen_per_bulan: z.number().min(0).max(10), metode: z.enum(['PRORATA', 'BULAN_PENUH', 'BULAN_MULAI']) }),
  fraud: z.object({ min_klaim: int(1, 1000), ambang_z: z.number().min(0.5).max(10), readmisi_hari: int(1, 90), fragmentasi_hari: int(1, 60), cppt_min_karakter: int(10, 1000) }),
});
router.get('/pengaturan-lanjut', requirePermission(...LIHAT, 'klaim.fraud'), async (_req, res) => ok(res, await getPengaturanLanjut()));
router.put('/pengaturan-lanjut', requirePermission('klaim.kelola'), async (req, res) => {
  const d = parse(pengaturanSchema, req.body);
  const r = await setPengaturanLanjut(d, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengaturan', entitasId: 'klaim_lanjut', data: d });
  return ok(res, r);
});

// ---- Per kunjungan ---------------------------------------------------------------------------
router.get('/:kunjunganId/lanjut', requirePermission(...LIHAT), async (req, res) => ok(res, await L.info(paramId(req, 'kunjunganId'))));
router.get('/:kunjunganId/sengketa', requirePermission(...LIHAT), async (req, res) => ok(res, await perKunjungan(paramId(req, 'kunjunganId'))));

const nomorSitb = z.string().trim().min(1, 'Nomor register SITB wajib diisi').max(30).regex(/^[A-Za-z0-9./-]+$/, 'Nomor register hanya huruf, angka, titik, garis miring, strip');
const aksi = (method, path, perm, fn, label) =>
  router[method](`/:kunjunganId/${path}`, requirePermission(...perm), async (req, res) => {
    const id = paramId(req, 'kunjunganId');
    const r = await fn(id, req);
    await audit(req, { aksi: 'UPDATE', entitas: 'klaim', entitasId: id, data: { aksi: label, ...(req.body ?? {}) } });
    return ok(res, r ?? { ok: true });
  });

aksi('put', 'sitb', UBAH, (id, req) => L.simpanSitb(id, parse(z.object({ nomor_register: nomorSitb }), req.body).nomor_register, req.user), 'sitb');
aksi('post', 'sitb/validasi', UBAH, (id, req) => L.validasiSitb(id, parse(z.object({ nomor_register: nomorSitb.optional() }), req.body).nomor_register, req.user), 'sitb-validasi');
aksi('post', 'sitb/batal', UBAH, (id, req) => L.batalSitb(id, req.user), 'sitb-batal');
aksi(
  'post',
  'grouping-stage2',
  UBAH,
  (id, req) => L.groupingStage2(id, parse(z.object({ special_cmg: z.array(z.string().trim().min(1).max(30)).min(1, 'Pilih minimal satu special CMG').max(4) }), req.body).special_cmg, req.user),
  'grouping-stage2',
);

// Koreksi data klinis 5.10.6 — nama field mengikuti manual E-Klaim 5.10 (set_claim_data).
const komponenApgar = z.object({ appearance: int(0, 2), pulse: int(0, 2), grimace: int(0, 2), activity: int(0, 2), respiration: int(0, 2) });
const deliverySchema = z
  .object({
    delivery_sequence: int(1, 10),
    delivery_method: z.enum(['vaginal', 'sc'], { error: 'Cara lahir vaginal / sc' }),
    delivery_dttm: DT,
    letak_janin: z.enum(['kepala', 'sungsang', 'lintang'], { error: 'Pilih letak janin' }),
    kondisi: z.enum(['livebirth', 'stillbirth'], { error: 'Pilih kondisi bayi' }),
    use_manual: z.boolean(),
    use_forcep: z.boolean(),
    use_vacuum: z.boolean(),
    shk_spesimen_ambil: z.enum(['ya', 'tidak']).nullable(),
    shk_lokasi: z.enum(['tumit', 'vena']).nullable().optional(),
    shk_alasan: z.enum(['tidak-dapat', 'akses-sulit']).nullable().optional(),
    shk_spesimen_dttm: DT.nullable().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.shk_spesimen_ambil === 'ya' && (!d.shk_lokasi || !d.shk_spesimen_dttm)) ctx.addIssue({ code: 'custom', path: ['shk_lokasi'], message: 'SHK diambil: isi lokasi & waktu pengambilan spesimen' });
    if (d.shk_spesimen_ambil === 'tidak' && !d.shk_alasan) ctx.addIssue({ code: 'custom', path: ['shk_alasan'], message: 'SHK tidak diambil: pilih alasan' });
    if (d.use_forcep && d.use_vacuum && d.delivery_method === 'sc') ctx.addIssue({ code: 'custom', path: ['delivery_method'], message: 'Forsep/vakum tidak berlaku untuk SC' });
  });
const koreksiSchema = z
  .object({
    icu_los: int(0, 365).nullable().optional(),
    ventilator: z
      .object({ use_ind: z.boolean(), start_dttm: DT.nullable().optional(), stop_dttm: DT.nullable().optional(), jam: int(0, 10_000).nullable().optional() })
      .superRefine((v, ctx) => {
        if (!v.use_ind) return;
        if (!v.start_dttm || !v.stop_dttm) ctx.addIssue({ code: 'custom', path: ['start_dttm'], message: 'Isi waktu mulai & selesai ventilator' });
        else if (new Date(v.stop_dttm.replace(' ', 'T')) <= new Date(v.start_dttm.replace(' ', 'T'))) ctx.addIssue({ code: 'custom', path: ['stop_dttm'], message: 'Waktu selesai harus setelah waktu mulai' });
      })
      .nullable()
      .optional(),
    persalinan: z
      .object({
        usia_kehamilan: int(1, 45),
        gravida: int(1, 30),
        partus: int(0, 30),
        abortus: int(0, 30),
        onset_kontraksi: z.enum(['spontan', 'induksi', 'non_spontan_non_induksi'], { error: 'Pilih onset kontraksi' }),
        delivery: z.array(deliverySchema).min(1, 'Minimal satu kelahiran').max(10),
      })
      .refine((p) => new Set(p.delivery.map((d) => d.delivery_sequence)).size === p.delivery.length, { message: 'Urutan kelahiran tidak boleh ganda', path: ['delivery'] })
      .nullable()
      .optional(),
    apgar: z.object({ menit_1: komponenApgar, menit_5: komponenApgar }).nullable().optional(),
    kantong_darah: int(0, 200).nullable().optional(),
    alteplase_ind: z.boolean().nullable().optional(),
    dializer_single_use: z.boolean().nullable().optional(),
    bayi_lahir_status_cd: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
    nomor_klaim_ibu: z.string().trim().max(30).regex(/^[A-Za-z0-9]*$/, 'Nomor klaim ibu hanya huruf & angka').nullable().optional(),
  })
  .strict();
aksi('put', 'data-eklaim', UBAH, (id, req) => L.simpanDataKlinis(id, parse(z.object({ koreksi: koreksiSchema }), req.body).koreksi, req.user), 'data-eklaim');
aksi('put', 'payor', UBAH, (id, req) => L.setPayor(id, parse(z.object({ payor_kode: z.string().trim().min(2).max(30) }), req.body).payor_kode, req.user), 'payor');
aksi(
  'post',
  'nomor-klaim',
  UBAH,
  (id, req) => L.buatNomorKlaim(id, parse(z.object({ manual: z.string().trim().min(5, 'Nomor klaim minimal 5 karakter').max(30).regex(/^[A-Za-z0-9]+$/, 'Nomor klaim hanya huruf & angka').optional() }), req.body), req.user),
  'nomor-klaim',
);

export default router;
