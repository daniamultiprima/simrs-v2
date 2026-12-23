/**
 * PELAPORAN PROGRAM & SURVEILANS — /api/v1/surveilans
 *
 *   Notifikasi kasus (SITB · SIHA · W1 · MPDN)
 *     GET    /surveilans/formulir                  definisi isian per program
 *     GET    /surveilans/kasus?program=&status=&q=&dari=&sampai=&tenggat=LEWAT|SEGERA&page=
 *                                                  (+ sisa_menit menuju tenggat, ringkasan lewat/segera)
 *     POST   /surveilans/kasus                     notifikasi manual (terdeteksi_at = awal hitung tenggat)
 *     GET    /surveilans/kasus/:id
 *     PATCH  /surveilans/kasus/:id                 simpan isian formulir
 *     POST   /surveilans/kasus/:id/verifikasi      DRAFT → SIAP
 *     POST   /surveilans/kasus/:id/kirim           kirim lewat adapter (integrasi aktif)
 *     POST   /surveilans/kasus/:id/manual          sudah diinput di aplikasi resmi (+ no. registrasi)
 *     POST   /surveilans/kasus/:id/abaikan         bukan kasus wajib lapor (alasan wajib)
 *     POST   /surveilans/kasus/:id/draft           kembalikan ke draf
 *     POST   /surveilans/pindai { dari, sampai }   pindai ulang diagnosis periode (pemasangan awal)
 *     GET    /surveilans/kepatuhan?dari=&sampai=&program=   ketepatan waktu lapor W1 (per penyakit) & MPDN
 *
 *   Tenggat lapor W1 PER PENYAKIT (skdr_penyakit.tenggat_jam) — Permenkes 1/2026 tentang KLB, Wabah &
 *   Krisis Kesehatan (mencabut Permenkes 1501/2010 & 45/2014); dengue ≤ 3 jam (SE Dirjen P2P
 *   HK.02.02/C/861/2026), suspek campak ≤ 24 jam (SE HK.02.02/C/1602/2026), lainnya 24 jam.
 *   SKDR (W2 mingguan)
 *     GET    /surveilans/skdr/penyakit · PUT /surveilans/skdr/penyakit/:id
 *     GET    /surveilans/skdr?tahun=               daftar laporan
 *     GET    /surveilans/skdr/minggu?tanggal=      minggu epidemiologi sebuah tanggal
 *     GET    /surveilans/skdr/:tahun/:minggu       · GET /surveilans/skdr/id/:id (cetak)
 *     POST   /surveilans/skdr/:tahun/:minggu/susun | koreksi | final | kirim | manual
 *   Ekspor tanpa API
 *     GET    /surveilans/ekspor/aspak              daftar alat kesehatan (ASPAK)
 *     GET    /surveilans/ekspor/sipnap?bulan=YYYY-MM   narkotika & psikotropika (SIPNAP)
 *
 * KEAMANAN: data SIHA (HIV/IMS) hanya untuk pemegang izin `surveilans.siha`.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Forbidden } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { maskPribadi } from '../../core/mask.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { formatDate } from '../../utils/date.js';
import { FORMULIR, mingguEpid } from './surveilans.rules.js';
import * as svc from './surveilans.service.js';
import { eksporAspak, eksporSipnap } from './ekspor.service.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';

// ---- Pemicu otomatis ------------------------------------------------------------
onEvent('diagnosa.dibuat', ({ kunjunganId, icd10Kode }) => svc.prosesDiagnosa({ kunjunganId, icd10Kode }));
onEvent('kunjungan.selesai', ({ kunjunganId }) => svc.prosesKunjunganSelesai(kunjunganId));

// Ber-kunci lintas instans (core/pekerja.js, N2-32).
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('surveilans', 10 * 60 * 1000, () => svc.runWorkerOnce());

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('surveilans.lihat', 'surveilans.kelola');
const kelola = requirePermission('surveilans.kelola');
const bolehSiha = (user) => hasPermission(user.izin, 'surveilans.siha');

/** Cek akses satu kasus: SIHA khusus petugas PDP, pasien rahasia → aturan BTG. */
async function aksesKasus(req, id) {
  const k = await svc.getKasus(id);
  if (k.program === 'SIHA' && !bolehSiha(req.user)) throw Forbidden('Notifikasi HIV/IMS hanya untuk petugas yang berwenang (izin surveilans.siha)');
  // Log akses RM tidak menyebut SIHA (status HIV/IMS) — cukup 'Notifikasi surveilans'.
  await assertAksesPasien(req.user, k.pasien_id, { req, sumber: k.program === 'SIHA' ? 'Notifikasi surveilans' : `Notifikasi ${k.program}` });
  return k;
}

const PROGRAM = z.enum(['SITB', 'SIHA', 'W1', 'MPDN']);

router.get('/formulir', lihat, async (req, res) => {
  const status = {};
  for (const [p, kode] of Object.entries(svc.KODE_INTEGRASI)) status[p] = (await getIntegrasi(kode)).aktif;
  const programs = bolehSiha(req.user) ? FORMULIR : Object.fromEntries(Object.entries(FORMULIR).filter(([k]) => k !== 'SIHA'));
  return ok(res, { formulir: programs, integrasi_aktif: status });
});

router.get(
  '/kasus',
  lihat,
  validate({
    query: z.object({
      program: PROGRAM.optional(),
      status: z.string().regex(/^[A-Z_,]*$/).optional(),
      q: z.string().trim().max(60).optional(),
      dari: zx.optDate(),
      sampai: zx.optDate(),
      tenggat: z.enum(['LEWAT', 'SEGERA']).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    if (q.program === 'SIHA' && !bolehSiha(req.user)) throw Forbidden('Tidak berwenang melihat notifikasi HIV/IMS');
    const r = await svc.listKasus({ ...q, bolehSiha: bolehSiha(req.user) });
    return ok(res, { rows: maskPribadi(r.rows, req.user), ringkas: r.ringkas, tenggat: r.tenggat }, { page: q.page, limit: q.limit, total: r.total, totalPages: Math.ceil(r.total / q.limit) });
  },
);

router.post(
  '/kasus',
  kelola,
  validate({
    body: z.object({
      program: PROGRAM,
      pasien_id: zx.id('Pasien wajib dipilih'),
      kunjungan_id: zx.optId(),
      icd10_kode: zx.optStr(10),
      // Waktu diagnosis/kematian (awal hitung tenggat W1/MPDN); kosong = sekarang.
      terdeteksi_at: zx.datetimeLalu().optional(),
      data: z.record(z.string(), z.any()).default({}),
    }),
  }),
  async (req, res) => {
    if (req.body.program === 'SIHA' && !bolehSiha(req.user)) throw Forbidden('Tidak berwenang membuat notifikasi HIV/IMS');
    await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Notifikasi manual', aksi: 'TULIS' });
    const k = await svc.buatManual(req.body, req.user.id);
    // SIHA: jangan kaitkan pasien dengan notifikasi HIV/IMS di audit_log (dibaca peran lain).
    await audit(req, { aksi: 'CREATE', entitas: 'surveilans_kasus', entitasId: k.id, data: k.program === 'SIHA' ? { program: k.program } : { program: k.program, pasien_id: k.pasien_id } });
    return created(res, maskPribadi(k, req.user));
  },
);

router.get('/kasus/:id', lihat, async (req, res) => ok(res, maskPribadi(await aksesKasus(req, paramId(req)), req.user)));

router.patch('/kasus/:id', kelola, validate({ body: z.object({ data: z.record(z.string(), z.any()) }) }), async (req, res) => {
  const id = paramId(req);
  await aksesKasus(req, id);
  const k = await svc.simpanData(id, req.body.data);
  // Isi formulir SIHA bersifat sangat rahasia → audit hanya mencatat nama field.
  await audit(req, { aksi: 'UPDATE', entitas: 'surveilans_kasus', entitasId: id, data: { field: Object.keys(req.body.data) } });
  return ok(res, maskPribadi(k, req.user));
});

const aksiStatus = (path, fn, schema) =>
  router.post(`/kasus/:id/${path}`, kelola, ...(schema ? [validate({ body: schema })] : []), async (req, res) => {
    const id = paramId(req);
    await aksesKasus(req, id);
    const k = await fn(id, req);
    await audit(req, { aksi: 'UPDATE', entitas: 'surveilans_kasus', entitasId: id, data: { aksi: path, status: k.status, ...(req.body?.id_eksternal ? { id_eksternal: req.body.id_eksternal } : {}) } });
    return ok(res, maskPribadi(k, req.user));
  });

aksiStatus('verifikasi', (id, req) => svc.verifikasi(id, req.user.id));
aksiStatus('kirim', (id, req) => svc.kirimKasus(id, { penggunaId: req.user.id }));
aksiStatus('manual', (id, req) => svc.tandaiManual(id, req.body, req.user.id), z.object({ id_eksternal: zx.str(80, 'No. registrasi / ID kasus di aplikasi resmi wajib diisi'), catatan: zx.optStr(255) }));
aksiStatus('abaikan', (id, req) => svc.abaikan(id, req.body.alasan), z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 5, 'Alasan minimal 5 karakter') }));
aksiStatus('draft', (id) => svc.kembalikanDraft(id));

router.post('/pindai', kelola, validate({ body: z.object({ dari: zx.date(), sampai: zx.date() }) }), async (req, res) => {
  const { dari, sampai } = req.body;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if ((new Date(sampai) - new Date(dari)) / 86_400_000 > 92) throw BadRequest('Rentang maksimal 3 bulan');
  const ks = await query("SELECT id FROM kunjungan WHERE waktu_daftar BETWEEN ? AND ? AND status <> 'BATAL'", [`${dari} 00:00:00`, `${sampai} 23:59:59`]);
  let dibuat = 0;
  for (const k of ks) dibuat += (await svc.prosesKunjunganSelesai(k.id)).length;
  await audit(req, { aksi: 'SYNC', entitas: 'surveilans_kasus', data: { dari, sampai, kunjungan: ks.length, dibuat } });
  return ok(res, { kunjungan: ks.length, dibuat });
});

router.get(
  '/kepatuhan',
  lihat,
  validate({ query: z.object({ dari: zx.date(), sampai: zx.date(), program: z.enum(['W1', 'MPDN']).optional() }) }),
  async (req, res) => {
    const { dari, sampai, program } = req.validQuery;
    if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
    if ((new Date(sampai) - new Date(dari)) / 86_400_000 > 366) throw BadRequest('Rentang maksimal 1 tahun');
    const r = await svc.kepatuhan({ dari, sampai, program });
    return ok(res, { ...r, tidak_tepat: maskPribadi(r.tidak_tepat, req.user) });
  },
);

// ---- SKDR ---------------------------------------------------------------------------
router.get('/skdr/penyakit', lihat, async (_req, res) => ok(res, await svc.daftarSkdr(false)));
router.put(
  '/skdr/penyakit/:id',
  kelola,
  validate({
    body: z
      .object({
        nama: zx.str(120),
        icd_pola: zx.str(500),
        segera: zx.bool(),
        // Tenggat lapor W1 (jam) sejak diagnosis — wajib bila penyakit memicu W1 (maks. 7 hari).
        tenggat_jam: zx.optNum(z.number().int('Tenggat harus bilangan bulat (jam)').min(1, 'Tenggat minimal 1 jam').max(168, 'Tenggat maksimal 168 jam (7 hari)')),
        dasar_tenggat: zx.optStr(255),
        aktif: zx.bool(),
        urutan: zx.numOr(0, z.number().int().min(0).max(999)),
      })
      .refine((b) => !b.segera || b.tenggat_jam != null, { path: ['tenggat_jam'], message: 'Isi tenggat lapor (jam) untuk penyakit yang memicu W1' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    if (!/^[A-Za-z0-9.,\s-]+$/.test(b.icd_pola)) throw BadRequest('Pola ICD hanya huruf, angka, titik, koma');
    // Penyakit tanpa W1 tidak menyimpan tenggat (cegah tenggat "yatim" yang membingungkan laporan).
    const tenggat = b.segera ? b.tenggat_jam : null;
    const r = await query('UPDATE skdr_penyakit SET nama = ?, icd_pola = ?, segera = ?, tenggat_jam = ?, dasar_tenggat = ?, aktif = ?, urutan = ? WHERE id = ?', [
      b.nama, b.icd_pola, b.segera ? 1 : 0, tenggat, b.segera ? (b.dasar_tenggat ?? null) : null, b.aktif ? 1 : 0, b.urutan, id,
    ]);
    if (!r.affectedRows) throw BadRequest('Penyakit SKDR tidak ditemukan');
    await audit(req, { aksi: 'UPDATE', entitas: 'skdr_penyakit', entitasId: id, data: b });
    return ok(res, await queryOne('SELECT * FROM skdr_penyakit WHERE id = ?', [id]));
  },
);

router.get('/skdr', lihat, validate({ query: z.object({ tahun: z.coerce.number().int().min(2000).max(2100).optional() }) }), async (req, res) =>
  ok(res, await svc.listSkdr(req.validQuery.tahun ?? new Date().getFullYear())),
);
router.get('/skdr/minggu', lihat, validate({ query: z.object({ tanggal: zx.optDate() }) }), async (req, res) =>
  ok(res, mingguEpid(req.validQuery.tanggal ?? formatDate(), await svc.awalMinggu())),
);
router.get('/skdr/id/:id', lihat, async (req, res) => ok(res, await svc.getSkdrById(paramId(req))));

const tm = (req) => {
  const tahun = Number(req.params.tahun);
  const minggu = Number(req.params.minggu);
  if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100 || !Number.isInteger(minggu) || minggu < 1 || minggu > 53) throw BadRequest('Tahun/minggu tidak valid');
  return [tahun, minggu];
};
router.get('/skdr/:tahun/:minggu', lihat, async (req, res) => ok(res, await svc.getSkdr(...tm(req))));
const aksiSkdr = (path, fn, schema) =>
  router.post(`/skdr/:tahun/:minggu/${path}`, kelola, ...(schema ? [validate({ body: schema })] : []), async (req, res) => {
    const [tahun, minggu] = tm(req);
    const lap = await fn(tahun, minggu, req);
    await audit(req, { aksi: 'UPDATE', entitas: 'skdr_laporan', entitasId: lap.id, data: { aksi: path, tahun, minggu, status: lap.status } });
    return ok(res, lap);
  });
aksiSkdr('susun', (t, m) => svc.susunSkdr(t, m));
aksiSkdr('koreksi', (t, m, req) => svc.koreksiSkdr(t, m, req.body.kasus), z.object({ kasus: z.record(z.string().max(4), zx.num(z.number().int().min(0).max(100000))) }));
aksiSkdr('final', (t, m, req) => svc.finalSkdr(t, m, req.user.id));
aksiSkdr('kirim', (t, m, req) => svc.kirimSkdr(t, m, { penggunaId: req.user.id }));
aksiSkdr('manual', (t, m, req) => svc.manualSkdr(t, m, req.body.catatan), z.object({ catatan: zx.optStr(255) }));

// ---- Ekspor ---------------------------------------------------------------------------
router.get('/ekspor/aspak', requirePermission('surveilans.ekspor', 'alat.lihat'), async (req, res) => {
  const rows = await eksporAspak();
  await audit(req, { aksi: 'EXPORT', entitas: 'aspak', data: { baris: rows.length } });
  return ok(res, rows);
});
router.get('/ekspor/sipnap', requirePermission('surveilans.ekspor', 'farmasi.stok'), validate({ query: z.object({ bulan: z.string().regex(/^\d{4}-\d{2}$/, 'Format bulan YYYY-MM') }) }), async (req, res) => {
  const rows = await eksporSipnap(req.validQuery.bulan);
  await audit(req, { aksi: 'EXPORT', entitas: 'sipnap', data: { bulan: req.validQuery.bulan, baris: rows.length } });
  return ok(res, rows);
});

export default { prefix: '/surveilans', router };
