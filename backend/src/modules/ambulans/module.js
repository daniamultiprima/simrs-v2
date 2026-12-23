/**
 * AMBULANS / TRANSPORTASI PASIEN — /api/v1/ambulans
 *
 *   Master : /ambulans/armada · /ambulans/kru · /ambulans/tarif   (CRUD, ambulans.kelola)
 *   Order  : GET  /ambulans/order?dari=&sampai=&status=&q=&armada_id=
 *            POST /ambulans/order                       permintaan (ambulans.pesan)
 *            GET  /ambulans/order/:id                   detail + kru
 *            POST /ambulans/order/:id/tugaskan { armada_id, kru_ids, tarif_id? }
 *            POST /ambulans/order/:id/berangkat { km_awal, waktu? }
 *            POST /ambulans/order/:id/tiba { waktu? }
 *            POST /ambulans/order/:id/selesai { km_akhir, bbm_liter?, bbm_biaya?, tarif_id?, waktu? }  → tagihan
 *            POST /ambulans/order/:id/batal { alasan }
 *   Lain   : GET /ambulans/kunjungan-pasien/:pasienId   kunjungan yang bisa ditautkan
 *            GET /ambulans/papan                         status armada + order aktif
 *            GET /ambulans/laporan?dari=&sampai=
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { maskPribadi } from '../../core/mask.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { getKunjungan, assertAksesKunjungan, assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { formatDate } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import * as svc from './ambulans.service.js';

const router = Router();

// ---- Master -----------------------------------------------------------------------
router.use(
  '/armada',
  createCrudRouter({
    table: 'ambulans_armada',
    label: 'Armada ambulans',
    softDelete: false,
    permission: 'ambulans.kelola',
    schema: z.object({
      kode: zx.str(20),
      no_polisi: zx.str(15).transform((s) => s.toUpperCase().replace(/\s+/g, ' ')),
      nama: zx.str(80),
      jenis: z.enum(['TRANSPORT', 'GAWAT_DARURAT', 'JENAZAH']),
      merk: zx.optStr(80),
      // Tahun pembuatan tidak boleh melewati tahun depan (dulu s.d. 2100 diterima) — QA3.
      tahun: zx.optNum(z.number().int('Tahun harus bilangan bulat').min(1980, 'Tahun minimal 1980').refine((v) => v <= new Date().getFullYear() + 1, 'Tahun pembuatan tidak valid (melebihi tahun depan)')),
      alat_id: zx.optId(),
      status: z.enum(['SIAP', 'BERTUGAS', 'PERAWATAN']).default('SIAP'),
      km_terakhir: zx.num(z.number().int().min(0).max(9_999_999)).default(0),
      catatan: zx.optStr(255),
      aktif: zx.bool().default(true),
    }),
    columns: 't.*, a.kode AS alat_kode',
    from: 'ambulans_armada t LEFT JOIN alat a ON a.id = t.alat_id',
    optionLabel: "CONCAT(t.no_polisi, ' — ', t.nama, ' (', t.jenis, ', ', t.status, ')')",
    searchable: ['t.kode', 't.no_polisi', 't.nama'],
    defaultSort: 't.kode ASC',
    filters: { aktif: 't.aktif', status: 't.status', jenis: 't.jenis' },
  }),
);
router.use(
  '/kru',
  createCrudRouter({
    table: 'ambulans_kru',
    label: 'Kru ambulans',
    softDelete: false,
    permission: 'ambulans.kelola',
    // KEAMANAN: data pribadi kru (HP, SIM) — hanya pengguna modul ambulans.
    lihat: ['ambulans.lihat', 'ambulans.pesan', 'ambulans.tugaskan'],
    schema: z.object({
      nama: zx.str(120),
      peran: z.enum(['SOPIR', 'PERAWAT', 'BIDAN', 'DOKTER', 'LAINNYA']),
      nakes_id: zx.optId(),
      pegawai_id: zx.optId(),
      no_hp: zs.telepon() /* E.164, VARCHAR(20) */,
      no_sim: zx.optStr(30),
      sim_berlaku: zx.optDate(),
      aktif: zx.bool().default(true),
    }),
    columns: `t.*, ${NAMA_NAKES_SQL('n')} AS nakes_nama, pg.nip AS pegawai_nip`,
    from: 'ambulans_kru t LEFT JOIN nakes n ON n.id = t.nakes_id LEFT JOIN sdm_pegawai pg ON pg.id = t.pegawai_id',
    optionLabel: "CONCAT(t.nama, ' — ', t.peran)",
    searchable: ['t.nama', 't.no_hp'],
    defaultSort: 't.nama ASC',
    filters: { aktif: 't.aktif', peran: 't.peran' },
  }),
);
router.use(
  '/tarif',
  createCrudRouter({
    table: 'ambulans_tarif',
    label: 'Tarif ambulans',
    softDelete: false,
    permission: 'ambulans.kelola',
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(120),
      metode: z.enum(['FLAT', 'PER_KM']),
      layanan_id: zx.optId(),
      tarif_dasar: zx.money().default(0),
      tarif_per_km: zx.money().default(0),
      km_termasuk: zx.num(z.number().min(0).max(9999)).default(0),
      aktif: zx.bool().default(true),
    }),
    columns: 't.*, l.nama AS layanan_nama',
    from: 'ambulans_tarif t LEFT JOIN layanan l ON l.id = t.layanan_id',
    optionLabel: "CONCAT(t.kode, ' — ', t.nama)",
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.kode ASC',
    filters: { aktif: 't.aktif', metode: 't.metode' },
  }),
);

router.use(requireAuth);
const lihat = requirePermission('ambulans.lihat', 'ambulans.pesan', 'ambulans.tugaskan', 'ambulans.kelola');
const pesan = requirePermission('ambulans.pesan', 'ambulans.tugaskan');
const tugas = requirePermission('ambulans.tugaskan');
const num = (min, max) => zx.optNum(z.number().min(min, `Minimal ${min}`).max(max, `Maksimal ${max}`));
const waktuOpt = z.preprocess((v) => (v === '' ? undefined : v), zx.datetimeLalu().optional());
const periode = z.object({ dari: zx.date(), sampai: zx.date() }).refine((v) => v.sampai >= v.dari, 'Tanggal akhir sebelum tanggal awal');

/** Cek akses rekam medis bila order terkait pasien (pasien rahasia / pembatasan unit). */
async function aksesOrder(req, o, aksi = 'BACA') {
  if (o.kunjungan_id) await assertAksesKunjungan(req.user, await getKunjungan(o.kunjungan_id), { aksi, req, sumber: 'Order ambulans' });
  else if (o.pasien_id) await assertAksesPasien(req.user, o.pasien_id, { aksi, req, sumber: 'Order ambulans' });
}
/** Petugas dispatch perlu nomor kontak lengkap untuk menghubungi keluarga. */
const tampil = (row, user) => (hasPermission(user.izin, 'ambulans.tugaskan') ? row : maskPribadi(row, user));

router.get(
  '/order',
  lihat,
  validate({ query: z.object({ dari: zx.optDate(), sampai: zx.optDate(), status: z.string().regex(/^[A-Z_,]*$/).optional(), q: z.string().trim().max(60).optional(), armada_id: zx.optId() }) }),
  async (req, res) => {
    const q = req.validQuery;
    const hariIni = formatDate();
    const rows = await svc.listOrder({ ...q, dari: q.dari ?? hariIni, sampai: q.sampai ?? q.dari ?? hariIni });
    return ok(res, maskPribadi(rows, req.user));
  },
);

const orderSchema = z.object({
  jenis: z.enum(['RUJUKAN', 'JEMPUT', 'ANTAR_PULANG', 'JENAZAH', 'LAINNYA']),
  prioritas: z.enum(['BIASA', 'GAWAT_DARURAT']).default('BIASA'),
  pasien_id: zx.optId(),
  kunjungan_id: zx.optId(),
  nama_penumpang: zx.optStr(120),
  no_hp: zs.telepon() /* E.164, VARCHAR(20) */,
  alamat_jemput: zx.str(255, 'Alamat jemput wajib diisi'),
  alamat_tujuan: zx.str(255, 'Alamat tujuan wajib diisi'),
  tujuan_faskes: zx.optStr(150),
  jarak_km: num(0, 5000),
  // Permintaan boleh dicatat belakangan (mis. lewat telepon) tetapi tidak lebih dari 24 jam lalu (dulu 2020 pun diterima) — QA3.
  waktu_diminta: z.preprocess(
    (v) => (v === '' ? undefined : v),
    zx.datetime().refine((s) => new Date(s.replace(' ', 'T')).getTime() >= Date.now() - 24 * 3_600_000, 'Waktu diminta maksimal 24 jam yang lalu').optional(),
  ),
  pemohon_unit_id: zx.optId(),
  pemohon_nama: zx.optStr(100),
  catatan: zx.optStr(500),
  tarif_id: zx.optId(),
});
router.post('/order', pesan, validate({ body: orderSchema }), async (req, res) => {
  const b = req.body;
  if (b.kunjungan_id) await assertAksesKunjungan(req.user, await getKunjungan(b.kunjungan_id), { aksi: 'TULIS', req, sumber: 'Order ambulans' });
  else if (b.pasien_id) await assertAksesPasien(req.user, b.pasien_id, { aksi: 'TULIS', req, sumber: 'Order ambulans' });
  const r = await svc.buatOrder({ ...b }, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'ambulans_order', entitasId: r.id, data: b });
  return created(res, tampil(await svc.getOrder(r.id), req.user));
});

router.get('/order/:id', lihat, async (req, res) => {
  const o = await svc.getOrder(paramId(req));
  await aksesOrder(req, o);
  return ok(res, tampil(o, req.user));
});

/** Jalankan transisi status lalu kembalikan detail terbaru. */
const transisi = (nama, schema, fn) =>
  router.post(`/order/:id/${nama}`, tugas, validate({ body: schema }), async (req, res) => {
    const id = paramId(req);
    const o = await svc.getOrder(id);
    await aksesOrder(req, o, 'TULIS');
    const hasil = await fn(id, req.body, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'ambulans_order', entitasId: id, data: { aksi: nama.toUpperCase(), ...req.body, ...(hasil ?? {}) } });
    return ok(res, tampil(await svc.getOrder(id), req.user));
  });

transisi('tugaskan', z.object({ armada_id: zx.id('Armada wajib dipilih'), kru_ids: z.array(z.coerce.number().int().positive()).min(1, 'Pilih kru').max(6), tarif_id: zx.optId() }), (id, b) => svc.tugaskan(id, b));
transisi('berangkat', z.object({ km_awal: zx.num(z.number().int().min(0).max(9_999_999)), waktu: waktuOpt }), (id, b) => svc.berangkat(id, b));
transisi('tiba', z.object({ waktu: waktuOpt }), (id, b) => svc.tiba(id, b));
transisi(
  'selesai',
  z.object({ km_akhir: zx.num(z.number().int().min(0).max(9_999_999)), bbm_liter: num(0, 1000), bbm_biaya: num(0, 100_000_000), tarif_id: zx.optId(), catatan: zx.optStr(500), waktu: waktuOpt }),
  (id, b, user) => svc.selesai(id, b, user),
);
transisi('batal', z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }), (id, b) => svc.batal(id, b.alasan));

router.get('/kunjungan-pasien/:pasienId', pesan, async (req, res) => {
  const pid = paramId(req, 'pasienId');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Order ambulans' });
  return ok(res, await svc.kunjunganPasien(pid));
});

router.get('/papan', lihat, async (_req, res) => {
  const armada = await query(
    `SELECT a.id, a.kode, a.no_polisi, a.nama, a.jenis, a.status, a.km_terakhir,
            (SELECT o.no_order FROM ambulans_order o WHERE o.armada_id = a.id AND o.status IN ('DITUGASKAN','BERANGKAT','TIBA') ORDER BY o.id DESC LIMIT 1) AS order_aktif
       FROM ambulans_armada a WHERE a.aktif = 1 ORDER BY a.jenis, a.kode`,
  );
  return ok(res, { armada });
});

router.get('/laporan', lihat, validate({ query: periode }), async (req, res) => ok(res, await svc.laporan(req.validQuery.dari, req.validQuery.sampai)));

export default { prefix: '/ambulans', router };
