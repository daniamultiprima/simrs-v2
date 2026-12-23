/**
 * ALERGI TERSTRUKTUR (P1-09) — /api/v1/alergi
 *
 *   GET    /referensi?q=&kategori=          alergen berkode (KFA/ATC/SNOMED) + daftar manifestasi SNOMED
 *   GET    /pasien/:pid                     { pasien, kajian, items[], ringkasan }
 *   POST   /pasien/:pid                     tambah alergi (alergi.catat; TERKONFIRMASI perlu alergi.verifikasi)
 *   POST   /pasien/:pid/tidak-ada           catat "tidak ada alergi diketahui" (NKA)
 *   PATCH  /:id                             ubah isian (zat, kode, reaksi, keparahan, kritikalitas, onset, catatan)
 *   POST   /:id/status                      { status_verifikasi?, status_klinis?, alasan? } (alergi.verifikasi)
 *   /alergen      (CRUD)                    referensi alergen (formularium.kelola / cdss.kelola)
 *   /reaksi-silang (CRUD)                   pasangan kelas reaksi silang (formularium.kelola / cdss.kelola)
 *
 * KEAMANAN: data alergi = data rekam medis → assertAksesPasien (pasien rahasia + log akses RM),
 * semua perubahan tercatat di audit_log. Baris tidak dihapus (SALAH_INPUT/DISANGKAL + alasan).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { Conflict, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { KATEGORI, SISTEM_KODE, STATUS_KLINIS, STATUS_VERIFIKASI, SUMBER, cekKodeAlergi } from './alergi.rules.js';
import * as svc from './alergi.service.js';

const router = Router();
router.use(requireAuth);

const LIHAT = ['alergi.lihat', 'alergi.catat', 'alergi.verifikasi', 'rme.lihat', 'farmasi.telaah', 'farmasi.resep'];
const KELOLA_REF = ['formularium.kelola', 'cdss.kelola'];
const enumOpt = (list) => z.preprocess((v) => (v === '' ? null : v), z.enum(list).nullable().optional());

const alergiSchema = z.object({
  kategori: z.enum(KATEGORI, { error: 'Kategori wajib dipilih' }).optional(),
  jenis: z.enum(['ALERGI', 'INTOLERANSI']).optional(),
  nama_zat: zx.optStr(150),
  alergen_id: zx.optId(),
  barang_id: zx.optId(),
  kode_sistem: enumOpt(SISTEM_KODE),
  kode: zx.optStr(30),
  kode_display: zx.optStr(255),
  kelas_silang: zx.optStr(40),
  reaksi: zx.optStr(255),
  manifestasi_kode: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{6,18}$/, 'SCTID manifestasi tidak valid').nullable().optional()),
  manifestasi_display: zx.optStr(255),
  keparahan: enumOpt(['RINGAN', 'SEDANG', 'BERAT']),
  kritikalitas: enumOpt(['RENDAH', 'TINGGI', 'TIDAK_DAPAT_DINILAI']),
  status_verifikasi: z.enum(['BELUM_TERKONFIRMASI', 'TERKONFIRMASI']).optional(),
  onset_tanggal: zx.optDate(),
  onset_teks: zx.optStr(60),
  sumber: z.enum(SUMBER.filter((s) => !['MIGRASI', 'IMPOR'].includes(s))).optional(),
  catatan: zx.optStr(500),
  kunjungan_id: zx.optId(),
});
const ubahSchema = alergiSchema.omit({ status_verifikasi: true, sumber: true, kunjungan_id: true });
const statusSchema = z
  .object({
    status_klinis: z.enum(STATUS_KLINIS).optional(),
    status_verifikasi: z.enum(STATUS_VERIFIKASI.filter((s) => s !== 'BELUM_TERKONFIRMASI')).optional(),
    alasan: zx.optStr(255),
  })
  .refine((b) => b.status_klinis || b.status_verifikasi, { message: 'Pilih status yang diubah', path: ['status_verifikasi'] });

/** Lengkapi manifestasi display dari daftar bawaan bila hanya kode yang dikirim. */
function manifestasi(data) {
  if (data.manifestasi_kode && !data.manifestasi_display) {
    const m = svc.MANIFESTASI.find((x) => x.kode === data.manifestasi_kode);
    if (!m) throw ValidationError({ manifestasi_display: 'Display manifestasi wajib diisi untuk kode di luar daftar' });
    data.manifestasi_display = m.display;
  }
  if (data.manifestasi_kode === null) data.manifestasi_display = null;
  return data;
}

async function respon(pasienId) {
  const [pasien, items, kajian] = await Promise.all([
    queryOne('SELECT id, no_rm, nama, alergi FROM pasien WHERE id = ?', [pasienId]),
    svc.alergiPasien(pasienId),
    svc.kajianPasien(pasienId),
  ]);
  const berlaku = items.filter((a) => a.status_klinis === 'AKTIF' && ['BELUM_TERKONFIRMASI', 'TERKONFIRMASI'].includes(a.status_verifikasi));
  return {
    pasien,
    kajian: kajian ?? null,
    items,
    ringkasan: {
      berlaku: berlaku.length,
      belum_terverifikasi: berlaku.filter((a) => a.status_verifikasi === 'BELUM_TERKONFIRMASI').length,
      belum_berkode: berlaku.filter((a) => !a.kode).length,
      kritis: berlaku.filter((a) => a.kritikalitas === 'TINGGI' || a.keparahan === 'BERAT').length,
    },
  };
}

// ---- Referensi ----------------------------------------------------------------
router.get('/referensi', requirePermission(...LIHAT, 'pasien.lihat', 'pendaftaran.lihat', 'meso.lapor'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const kategori = KATEGORI.includes(String(req.query.kategori)) ? String(req.query.kategori) : null;
  const where = ['aktif = 1'];
  const params = [];
  if (kategori) {
    where.push('kategori = ?');
    params.push(kategori);
  }
  if (q) {
    where.push('(nama LIKE ? OR sinonim LIKE ? OR kode LIKE ? OR display LIKE ?)');
    params.push(likeParam(q), likeParam(q), likeParam(q), likeParam(q));
  }
  const alergen = await query(`SELECT id, kategori, sistem, kode, display, nama, kelas_silang FROM alergen_ref WHERE ${where.join(' AND ')} ORDER BY kategori, nama LIMIT 50`, params);
  return ok(res, { alergen, manifestasi: svc.MANIFESTASI });
});

// ---- Alergi pasien ---------------------------------------------------------------
router.get('/pasien/:pid', requirePermission(...LIHAT, 'pasien.lihat', 'pendaftaran.lihat'), async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Alergi pasien' });
  const data = await respon(pid);
  return ok(res, data);
});

router.post('/pasien/:pid', requirePermission('alergi.catat'), validate({ body: alergiSchema }), async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, aksi: 'TULIS', sumber: 'Tambah alergi' });
  if (!req.body.nama_zat && !req.body.alergen_id && !req.body.barang_id) throw ValidationError({ nama_zat: 'Isi nama zat/alergen atau pilih dari referensi/obat' });
  if (!req.body.kategori && !req.body.alergen_id && !req.body.barang_id) throw ValidationError({ kategori: 'Kategori wajib dipilih' });
  const data = manifestasi({ ...req.body, sumber: req.body.sumber ?? 'PASIEN' });
  const id = await transaction((conn) => svc.tambahAlergi(conn, pid, data, { userId: req.user.id, bolehVerifikasi: hasPermission(req.user.izin, 'alergi.verifikasi') }));
  await audit(req, { aksi: 'CREATE', entitas: 'pasien_alergi', entitasId: id, data: { pasien_id: pid, ...data } });
  return created(res, await respon(pid));
});

router.post('/pasien/:pid/tidak-ada', requirePermission('alergi.catat'), validate({ body: z.object({ sumber: z.enum(['PASIEN', 'KELUARGA', 'RUJUKAN', 'REKAM_MEDIS', 'PETUGAS']).default('PASIEN') }) }), async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, aksi: 'TULIS', sumber: 'Kajian alergi' });
  await transaction((conn) => svc.tandaiTidakAda(conn, pid, { userId: req.user.id, sumber: req.body.sumber }));
  await audit(req, { aksi: 'UPDATE', entitas: 'pasien_alergi_kajian', entitasId: pid, data: { status: 'TIDAK_ADA', sumber: req.body.sumber } });
  return ok(res, await respon(pid));
});

const pasienDariAlergi = async (id) => (await queryOne('SELECT pasien_id FROM pasien_alergi WHERE id = ?', [id]))?.pasien_id;

router.patch('/:id', requirePermission('alergi.catat'), validate({ body: ubahSchema }), async (req, res) => {
  const id = paramId(req);
  const pid = await pasienDariAlergi(id);
  if (pid) await assertAksesPasien(req.user, pid, { req, aksi: 'TULIS', sumber: 'Ubah alergi' });
  const data = manifestasi({ ...req.body });
  const r = await transaction((conn) => svc.ubahAlergi(conn, id, data));
  await audit(req, { aksi: 'UPDATE', entitas: 'pasien_alergi', entitasId: id, data });
  return ok(res, await respon(r.pasienId));
});

router.post('/:id/status', requirePermission('alergi.verifikasi'), validate({ body: statusSchema }), async (req, res) => {
  const id = paramId(req);
  const pid = await pasienDariAlergi(id);
  if (pid) await assertAksesPasien(req.user, pid, { req, aksi: 'TULIS', sumber: 'Verifikasi alergi' });
  const r = await transaction((conn) => svc.ubahStatus(conn, id, req.body, { userId: req.user.id }));
  await audit(req, { aksi: 'UPDATE', entitas: 'pasien_alergi', entitasId: id, data: { ...req.body, sebelum: r.sebelum } });
  return ok(res, await respon(r.pasienId));
});

// ---- Referensi alergen & reaksi silang (KFT) --------------------------------------
router.use(
  '/alergen',
  createCrudRouter({
    table: 'alergen_ref',
    label: 'Alergen',
    softDelete: false,
    permission: 'formularium.kelola',
    lihat: [...LIHAT, ...KELOLA_REF, 'formularium.lihat'],
    schema: z
      .object({
        kategori: z.enum(KATEGORI),
        sistem: z.enum(SISTEM_KODE),
        kode: zx.str(30).transform((s) => s.toUpperCase()),
        display: zx.str(255, 'Display resmi wajib diisi'),
        nama: zx.str(150),
        sinonim: zx.optStr(500),
        kelas_silang: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[A-Z0-9_]{2,40}$/, 'Huruf kapital/angka/garis bawah').nullable().optional()),
        aktif: zx.bool().default(true),
      })
      .superRefine((b, ctx) => {
        if (b.sistem && b.kode) {
          const pesan = cekKodeAlergi(b.sistem, b.kode, b.kategori);
          if (pesan) ctx.addIssue({ code: 'custom', path: ['kode'], message: pesan });
        }
      }),
    searchable: ['t.nama', 't.kode', 't.display', 't.sinonim'],
    sortable: { nama: 't.nama', kategori: 't.kategori', kode: 't.kode' },
    defaultSort: 't.kategori ASC',
    filters: { kategori: 't.kategori', sistem: 't.sistem', aktif: 't.aktif' },
    optionLabel: "CONCAT(t.nama, ' — ', t.sistem, ' ', t.kode)",
    beforeDelete: async (id) => {
      const n = await queryOne('SELECT COUNT(*) AS n FROM pasien_alergi WHERE alergen_id = ?', [id]);
      if (Number(n.n) > 0) throw Conflict('Alergen sudah dipakai pada data pasien — nonaktifkan saja');
    },
  }),
);

router.use(
  '/reaksi-silang',
  createCrudRouter({
    table: 'alergi_reaksi_silang',
    label: 'Reaksi silang',
    softDelete: false,
    permission: 'formularium.kelola',
    lihat: [...KELOLA_REF, 'formularium.lihat', 'farmasi.telaah'],
    schema: z.object({
      kelas_a: z.string().trim().regex(/^[A-Z0-9_]{2,40}$/, 'Kelas: huruf kapital/angka/garis bawah'),
      kelas_b: z.string().trim().regex(/^[A-Z0-9_]{2,40}$/, 'Kelas: huruf kapital/angka/garis bawah'),
      level: z.enum(['INFO', 'PERINGATAN', 'MAYOR']),
      keterangan: zx.str(255),
      aktif: zx.bool().default(true),
    }),
    beforeSave: (d) => {
      if (d.kelas_a && d.kelas_b) {
        if (d.kelas_a === d.kelas_b) throw ValidationError({ kelas_b: 'Kelas A dan B tidak boleh sama' });
        if (d.kelas_a > d.kelas_b) [d.kelas_a, d.kelas_b] = [d.kelas_b, d.kelas_a];
      }
      return d;
    },
    afterSave: () => svc.invalidateReaksiSilang(),
    searchable: ['t.kelas_a', 't.kelas_b', 't.keterangan'],
    defaultSort: 't.kelas_a ASC',
    optionLabel: "CONCAT(t.kelas_a, ' ↔ ', t.kelas_b)",
  }),
);

export default { prefix: '/alergi', router };
