/**
 * KIA & KB — pencatatan terstruktur kebidanan, neonatal/bayi/balita, dan keluarga
 * berencana per kunjungan. Menjadi sumber laporan RL 3.6, RL 3.7 & RL 3.16 (SIRS 6.3).
 *
 *   GET    /kia/definisi                    daftar kegiatan/kelompok untuk form (dari definisi baris RL)
 *   GET    /kia/kunjungan/:kid              { kunjungan, asal_default, kebidanan, neonatal[], kb[] }
 *   PUT    /kia/kunjungan/:kid/kebidanan    simpan (upsert) catatan kebidanan kunjungan
 *   DELETE /kia/kunjungan/:kid/kebidanan
 *   POST   /kia/kunjungan/:kid/neonatal     tambah catatan bayi/balita (kembar = beberapa catatan)
 *   PUT    /kia/neonatal/:nid · DELETE /kia/neonatal/:nid
 *   POST   /kia/kunjungan/:kid/kb           tambah pelayanan KB
 *   PUT    /kia/kb/:kbid · DELETE /kia/kb/:kbid
 *   Akta kelahiran digital (N2-11): /kia/kelahiran-akta · /kia/kelahiran/:lid/akta… (kelahiran-akta.js)
 *   ASI perah (N3-14): /kia/asi/... — label, penyimpanan, pemberian dengan pindai gelang bayi (asi-perah.js)
 *   Kelahiran (P2-17): GET|POST /kia/kunjungan/:kid/kelahiran · PUT|DELETE /kia/kelahiran/:lid · POST /kia/kelahiran/:lid/daftarkan-bayi (kelahiran.js)
 *
 * Izin: baca rme.lihat / pelaporan.lihat; tulis rme.tulis. Tulis hanya pada kunjungan aktif /
 * masa tenggang (kunjunganAkses 'TULIS'). Semua perubahan tercatat di audit_log.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { paramKunjungan, paramDariTabel } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import {
  ASAL_RUJUKAN, asalDariCaraMasuk, cekKegiatan,
  BARIS_RL36, GRUP_RL36, KEGIATAN_RL36, SEBAB_RL36,
  BARIS_RL37, GRUP_RL37, KEGIATAN_RL37, KEGIATAN_EKSTRA_RL37, SEBAB_RL37, STATUS_LAHIR,
  METODE_KB, PELAYANAN_KB,
} from '../pelaporan/rl3-kegiatan.js';
import { pasangRuteKelahiran } from './kelahiran.js';
import { pasangRuteAkta } from './kelahiran-akta.js';
import { pasangRuteAsi } from './asi-perah.js';

// -----------------------------------------------------------------------------
// Skema validasi
// -----------------------------------------------------------------------------
const asal = z.enum(Object.keys(ASAL_RUJUKAN)).default('NON_RUJUKAN');
const sebab = (list) => z.preprocess((v) => (v === '' ? null : v), z.enum(list).nullable().optional());
/** Tambahkan galat kegiatan (grup pilih-satu, penyebab kematian) ke issue zod. */
const refineKegiatan = (def, grup) => (b, ctx) => {
  for (const msg of cekKegiatan(def, grup, b.kegiatan, b.sebab_kematian)) {
    ctx.addIssue({ code: 'custom', path: [msg.startsWith('Penyebab') ? 'sebab_kematian' : 'kegiatan'], message: msg });
  }
};

const kebidananSchema = z
  .object({
    tanggal: zx.dateLalu('Tanggal kegiatan wajib diisi'),
    asal_rujukan: asal,
    kegiatan: z.array(z.enum(KEGIATAN_RL36)).max(KEGIATAN_RL36.length).transform((a) => [...new Set(a)]),
    sebab_kematian: sebab(SEBAB_RL36),
    catatan: zx.optStr(500),
  })
  .superRefine(refineKegiatan(BARIS_RL36, GRUP_RL36))
  .refine((b) => b.kegiatan.length > 0, { path: ['kegiatan'], message: 'Pilih minimal satu kegiatan kebidanan' });

const neonatalSchema = z
  .object({
    tanggal: zx.dateLalu('Tanggal kegiatan wajib diisi'),
    asal_rujukan: asal,
    status_lahir: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(STATUS_LAHIR)).nullable().optional()),
    usia_gestasi_minggu: zx.optNum(z.number().int('Usia gestasi bilangan bulat').min(20, 'Usia gestasi minimal 20 minggu').max(45, 'Usia gestasi maksimal 45 minggu')),
    berat_lahir_gram: zx.optNum(z.number().int('Berat lahir bilangan bulat').min(200, 'Berat lahir minimal 200 gram').max(7000, 'Berat lahir maksimal 7000 gram')),
    kegiatan: z.array(z.enum(KEGIATAN_RL37)).max(KEGIATAN_RL37.length).default([]).transform((a) => [...new Set(a)]),
    sebab_kematian: sebab(SEBAB_RL37),
    catatan: zx.optStr(500),
  })
  .superRefine(refineKegiatan(BARIS_RL37, GRUP_RL37))
  .superRefine((b, ctx) => {
    if (b.status_lahir === 'HIDUP') {
      if (!b.usia_gestasi_minggu) ctx.addIssue({ code: 'custom', path: ['usia_gestasi_minggu'], message: 'Usia gestasi wajib diisi untuk bayi lahir hidup' });
      if (!b.berat_lahir_gram) ctx.addIssue({ code: 'custom', path: ['berat_lahir_gram'], message: 'Berat lahir wajib diisi untuk bayi lahir hidup' });
    }
    if (!b.status_lahir && !b.kegiatan.length) ctx.addIssue({ code: 'custom', path: ['kegiatan'], message: 'Isi status kelahiran atau minimal satu kegiatan' });
  });

const kbSchema = z.object({
  tanggal: zx.dateLalu('Tanggal pelayanan wajib diisi'),
  metode: z.enum(METODE_KB.map((m) => m.key), { error: 'Metode kontrasepsi wajib dipilih' }),
  pelayanan: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(PELAYANAN_KB)).nullable().optional()),
  komplikasi: zx.bool().default(false),
  kegagalan: zx.bool().default(false),
  efek_samping: zx.bool().default(false),
  drop_out: zx.bool().default(false),
  catatan: zx.optStr(500),
}).refine((b) => b.pelayanan || b.komplikasi || b.kegagalan || b.efek_samping || b.drop_out, {
  path: ['pelayanan'],
  message: 'Isi jenis pelayanan KB atau minimal satu kejadian (komplikasi / kegagalan / efek samping / drop out)',
});

// -----------------------------------------------------------------------------
const router = Router();
router.use(requireAuth);
router.param('kid', paramKunjungan());
router.param('nid', paramDariTabel('kia_neonatal', { pasienCol: 'pasien_id' }));
router.param('kbid', paramDariTabel('kia_kb', { pasienCol: 'pasien_id' }));

const LIHAT = requirePermission('rme.lihat', 'pelaporan.lihat');
const TULIS = requirePermission('rme.tulis');
const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? []);
const bentuk = (r) => (r ? { ...r, kegiatan: parseJson(r.kegiatan) } : null);

router.get('/definisi', LIHAT, (_req, res) => {
  const item = (b) => ({ key: b.key, no: b.no, label: b.label, grup: b.grup, sebab: Boolean(b.sebab) });
  ok(res, {
    asal_rujukan: Object.entries(ASAL_RUJUKAN).map(([value, label]) => ({ value, label })),
    kebidanan: { grup: GRUP_RL36, kegiatan: BARIS_RL36.filter((b) => b.key).map(item) },
    neonatal: {
      grup: GRUP_RL37,
      kegiatan: [...BARIS_RL37.filter((b) => b.key).map(item), ...KEGIATAN_EKSTRA_RL37.map((k) => ({ ...k, no: null, sebab: false }))],
      status_lahir: Object.entries(STATUS_LAHIR).map(([value, label]) => ({ value, label })),
    },
    kb: {
      metode: METODE_KB.map((m) => ({ value: m.key, label: m.label })),
      pelayanan: Object.entries(PELAYANAN_KB).map(([value, label]) => ({ value, label })),
    },
  });
});

router.get('/kunjungan/:kid', LIHAT, async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'BACA');
  const [kebidanan, neonatal, kb, info] = await Promise.all([
    queryOne('SELECT * FROM kia_kebidanan WHERE kunjungan_id = ?', [kid]),
    query('SELECT * FROM kia_neonatal WHERE kunjungan_id = ? ORDER BY id', [kid]),
    query('SELECT * FROM kia_kb WHERE kunjungan_id = ? ORDER BY tanggal, id', [kid]),
    queryOne(
      `SELECT k.jenis, k.cara_masuk, k.cara_pulang, k.keadaan_pulang, DATE(k.waktu_daftar) AS tanggal_daftar, ps.jenis_kelamin,
              TIMESTAMPDIFF(MONTH, ps.tanggal_lahir, k.waktu_daftar) AS umur_bulan
         FROM kunjungan k JOIN pasien ps ON ps.id = k.pasien_id WHERE k.id = ?`,
      [k.id],
    ),
  ]);
  ok(res, {
    kunjungan: info,
    asal_default: asalDariCaraMasuk(info?.cara_masuk),
    kebidanan: bentuk(kebidanan),
    neonatal: neonatal.map(bentuk),
    kb,
  });
});

// ---- Kebidanan (satu per kunjungan) ------------------------------------------
router.put('/kunjungan/:kid/kebidanan', TULIS, validate({ body: kebidananSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'TULIS');
  const b = req.body;
  await query(
    `INSERT INTO kia_kebidanan (kunjungan_id, pasien_id, tanggal, asal_rujukan, kegiatan, sebab_kematian, catatan, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE tanggal = VALUES(tanggal), asal_rujukan = VALUES(asal_rujukan), kegiatan = VALUES(kegiatan),
       sebab_kematian = VALUES(sebab_kematian), catatan = VALUES(catatan), updated_by = VALUES(updated_by)`,
    [kid, k.pasien_id, b.tanggal, b.asal_rujukan, JSON.stringify(b.kegiatan), b.sebab_kematian ?? null, b.catatan ?? null, req.user.id, req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_kebidanan', entitasId: kid, data: b });
  ok(res, bentuk(await queryOne('SELECT * FROM kia_kebidanan WHERE kunjungan_id = ?', [kid])));
});

router.delete('/kunjungan/:kid/kebidanan', TULIS, async (req, res) => {
  const kid = paramId(req, 'kid');
  await kunjunganAkses(req, kid, 'TULIS');
  const lama = await queryOne('SELECT * FROM kia_kebidanan WHERE kunjungan_id = ?', [kid]);
  if (!lama) throw NotFound('Catatan kebidanan');
  await query('DELETE FROM kia_kebidanan WHERE kunjungan_id = ?', [kid]);
  // Hapus permanen → simpan isi lama di audit agar jejak data sumber RL tetap bisa ditelusuri.
  await audit(req, { aksi: 'DELETE', entitas: 'kia_kebidanan', entitasId: kid, data: { data_lama: lama } });
  ok(res, { ok: true });
});

// ---- Neonatal / bayi / balita ------------------------------------------------
const NEO_COLS = ['tanggal', 'asal_rujukan', 'status_lahir', 'usia_gestasi_minggu', 'berat_lahir_gram', 'kegiatan', 'sebab_kematian', 'catatan'];
const nilaiNeo = (b) => NEO_COLS.map((c) => (c === 'kegiatan' ? JSON.stringify(b.kegiatan) : b[c] ?? null));

router.post('/kunjungan/:kid/neonatal', TULIS, validate({ body: neonatalSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'TULIS');
  const r = await query(
    `INSERT INTO kia_neonatal (kunjungan_id, pasien_id, ${NEO_COLS.join(', ')}, created_by, updated_by) VALUES (?, ?, ${NEO_COLS.map(() => '?').join(', ')}, ?, ?)`,
    [kid, k.pasien_id, ...nilaiNeo(req.body), req.user.id, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'kia_neonatal', entitasId: r.insertId, data: req.body });
  created(res, bentuk(await queryOne('SELECT * FROM kia_neonatal WHERE id = ?', [r.insertId])));
});

router.put('/neonatal/:nid', TULIS, validate({ body: neonatalSchema }), async (req, res) => {
  const id = paramId(req, 'nid');
  const row = await queryOne('SELECT kunjungan_id FROM kia_neonatal WHERE id = ?', [id]);
  if (!row) throw NotFound('Catatan neonatal');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  await query(`UPDATE kia_neonatal SET ${NEO_COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...nilaiNeo(req.body), req.user.id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_neonatal', entitasId: id, data: req.body });
  ok(res, bentuk(await queryOne('SELECT * FROM kia_neonatal WHERE id = ?', [id])));
});

router.delete('/neonatal/:nid', TULIS, async (req, res) => {
  const id = paramId(req, 'nid');
  const row = await queryOne('SELECT * FROM kia_neonatal WHERE id = ?', [id]);
  if (!row) throw NotFound('Catatan neonatal');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  await query('DELETE FROM kia_neonatal WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'kia_neonatal', entitasId: id, data: { data_lama: row } });
  ok(res, { ok: true });
});

// ---- Keluarga berencana ------------------------------------------------------
const KB_COLS = ['tanggal', 'metode', 'pelayanan', 'komplikasi', 'kegagalan', 'efek_samping', 'drop_out', 'catatan'];
const nilaiKb = (b) => KB_COLS.map((c) => (typeof b[c] === 'boolean' ? (b[c] ? 1 : 0) : b[c] ?? null));

router.post('/kunjungan/:kid/kb', TULIS, validate({ body: kbSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'TULIS');
  const r = await query(
    `INSERT INTO kia_kb (kunjungan_id, pasien_id, ${KB_COLS.join(', ')}, created_by, updated_by) VALUES (?, ?, ${KB_COLS.map(() => '?').join(', ')}, ?, ?)`,
    [kid, k.pasien_id, ...nilaiKb(req.body), req.user.id, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'kia_kb', entitasId: r.insertId, data: req.body });
  created(res, await queryOne('SELECT * FROM kia_kb WHERE id = ?', [r.insertId]));
});

router.put('/kb/:kbid', TULIS, validate({ body: kbSchema }), async (req, res) => {
  const id = paramId(req, 'kbid');
  const row = await queryOne('SELECT kunjungan_id FROM kia_kb WHERE id = ?', [id]);
  if (!row) throw NotFound('Pelayanan KB');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  await query(`UPDATE kia_kb SET ${KB_COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...nilaiKb(req.body), req.user.id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_kb', entitasId: id, data: req.body });
  ok(res, await queryOne('SELECT * FROM kia_kb WHERE id = ?', [id]));
});

router.delete('/kb/:kbid', TULIS, async (req, res) => {
  const id = paramId(req, 'kbid');
  const row = await queryOne('SELECT * FROM kia_kb WHERE id = ?', [id]);
  if (!row) throw NotFound('Pelayanan KB');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  await query('DELETE FROM kia_kb WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'kia_kb', entitasId: id, data: { data_lama: row } });
  ok(res, { ok: true });
});

// ---- Kelahiran & registrasi otomatis bayi baru lahir (P2-17) -----------------
pasangRuteKelahiran(router, { LIHAT, TULIS });
// ---- Data kelahiran → akta digital SATUSEHAT/SIAK (N2-11, paket B2) ------------
pasangRuteAkta(router, { LIHAT, TULIS });
// ---- ASI perah: label, simpan, pemberian bayi–ibu (N3-14, paket G2) --------------
pasangRuteAsi(router);

export default { prefix: '/kia', router };
