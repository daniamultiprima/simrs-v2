/**
 * PEMULASARAAN JENAZAH — /api/v1/jenazah
 *
 *   Slot    : /jenazah/slot (CRUD, jenazah.kelola) · GET /jenazah/papan (okupansi slot)
 *   Register: GET  /jenazah?status=&q=&dari=&sampai=
 *             POST /jenazah                         register manual (DOA / kiriman luar / tanpa identitas)
 *             GET  /jenazah/:id                     detail + layanan
 *             PATCH /jenazah/:id                    lengkapi identitas, tautkan surat kematian, penagihan
 *             POST /jenazah/:id/simpan  { slot_id } masuk / pindah lemari pendingin
 *             POST /jenazah/:id/pulasara            mulai pemulasaraan
 *             POST /jenazah/:id/forensik            permintaan visum/otopsi penyidik
 *             POST /jenazah/:id/forensik/selesai
 *             POST /jenazah/:id/serah               serah terima ke keluarga / instansi
 *             POST /jenazah/:id/batal  { alasan }
 *             POST /jenazah/:id/layanan             tagihkan layanan pemulasaraan (kode JNZ-*)
 *             DELETE /jenazah/layanan/:id
 *   Lainnya : GET /jenazah/layanan-options · GET /jenazah/surat-kematian?pasien_id= · GET /jenazah/rekap?dari=&sampai=
 *
 * Otomatis: event 'kunjungan.selesai' dengan cara/keadaan pulang MENINGGAL → register DITERIMA.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx, partialUpdate } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { BadRequest } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { maskDigits, bolehLihatLengkap } from '../../core/mask.js';
import { queryOne } from '../../db/pool.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import * as svc from './jenazah.service.js';

// ---- Otomatis dari pemulangan pasien meninggal ----------------------------------
onEvent('kunjungan.selesai', async ({ kunjunganId }) => {
  await svc.registerDariKunjungan(kunjunganId);
});

const router = Router();

router.use(
  '/slot',
  createCrudRouter({
    table: 'jenazah_slot',
    label: 'Slot kamar jenazah',
    softDelete: false,
    permission: 'jenazah.kelola',
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(80),
      jenis: z.enum(['LEMARI_PENDINGIN', 'MEJA', 'RUANG_SEMAYAM']).default('LEMARI_PENDINGIN'),
      kondisi: z.enum(['BAIK', 'PERAWATAN', 'RUSAK']).default('BAIK'),
      keterangan: zx.optStr(255),
      aktif: zx.bool().default(true),
    }),
    optionLabel: "CONCAT(t.kode, ' — ', t.nama)",
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.kode ASC',
    filters: { jenis: 't.jenis', aktif: 't.aktif', kondisi: 't.kondisi' },
  }),
);

router.use(requireAuth);
const lihat = requirePermission('jenazah.lihat', 'jenazah.layani', 'jenazah.kelola');
const layani = requirePermission('jenazah.layani');

/** Samarkan NIK & HP penerima untuk pengguna tanpa izin lihat lengkap. */
function samarkan(row, user) {
  if (!row || bolehLihatLengkap(user)) return row;
  return { ...row, penerima_nik: maskDigits(row.penerima_nik), penerima_hp: maskDigits(row.penerima_hp, 4, 3) };
}

/** Register yang terkait pasien mengikuti aturan pasien rahasia & log akses RM. */
async function akses(req, id, aksi = 'BACA') {
  const j = await queryOne('SELECT pasien_id FROM jenazah WHERE id = ?', [id]);
  if (j?.pasien_id) await assertAksesPasien(req.user, j.pasien_id, { req, aksi, sumber: 'Register jenazah' });
}

const listSchema = z.object({ status: z.string().regex(/^[A-Z_,]*$/).optional(), q: z.string().trim().max(60).optional(), dari: zx.optDate(), sampai: zx.optDate() });
router.get('/', lihat, validate({ query: listSchema }), async (req, res) => {
  const rows = await svc.list(req.validQuery);
  return ok(res, rows.map((r) => samarkan(r, req.user)));
});

router.get('/papan', lihat, async (_req, res) => ok(res, await svc.papan()));
router.get('/layanan-options', lihat, async (_req, res) => ok(res, await svc.layananOptions()));
router.get('/surat-kematian', lihat, validate({ query: z.object({ pasien_id: zx.id() }) }), async (req, res) => {
  await assertAksesPasien(req.user, req.validQuery.pasien_id, { req, sumber: 'Register jenazah' });
  return ok(res, await svc.suratKematianPasien(req.validQuery.pasien_id));
});
router.get('/rekap', lihat, validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }) }), async (req, res) => {
  const { dari, sampai } = req.validQuery;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  return ok(res, await svc.rekap(dari, sampai));
});

const optDt = () => z.preprocess((v) => (v === '' ? undefined : v), zx.datetimeLalu().optional());
const buatSchema = z.object({
  asal: z.enum(['RAWAT_INAP', 'IGD', 'RAWAT_JALAN', 'DOA', 'KIRIMAN_LUAR']),
  pasien_id: zx.optId(),
  kunjungan_id: zx.optId(),
  identitas_diketahui: zx.bool().default(true),
  nama: zx.optStr(150),
  jenis_kelamin: z.enum(['L', 'P', 'TIDAK_DIKETAHUI']).optional(),
  perkiraan_umur: zx.optStr(30),
  ciri_ciri: zx.optStr(3000),
  agama: zx.optStr(40),
  waktu_meninggal: optDt(),
  waktu_diterima: optDt(),
  pengantar: zx.optStr(150),
  asal_instansi: zx.optStr(150),
  surat_kematian_id: zx.optId(),
  catatan: zx.optStr(500),
});
router.post('/', layani, validate({ body: buatSchema }), async (req, res) => {
  if (req.body.pasien_id) await assertAksesPasien(req.user, req.body.pasien_id, { req, aksi: 'TULIS', sumber: 'Register jenazah' });
  const id = await svc.buat(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'jenazah', entitasId: id, data: req.body });
  return created(res, samarkan(await svc.get(id), req.user));
});

router.get('/:id', lihat, async (req, res) => {
  const id = paramId(req);
  await akses(req, id);
  return ok(res, samarkan(await svc.get(id), req.user));
});

const ubahSchema = partialUpdate(
  z.object({
    nama: zx.str(150),
    identitas_diketahui: zx.bool(),
    jenis_kelamin: z.enum(['L', 'P', 'TIDAK_DIKETAHUI']),
    perkiraan_umur: zx.optStr(30),
    ciri_ciri: zx.optStr(3000),
    agama: zx.optStr(40),
    waktu_meninggal: zx.datetimeLalu().nullable(),
    pengantar: zx.optStr(150),
    asal_instansi: zx.optStr(150),
    surat_kematian_id: zx.optId(),
    penagihan: z.enum(['KUNJUNGAN', 'TERPISAH']),
    catatan: zx.optStr(500),
  }),
);
router.patch('/:id', layani, validate({ body: ubahSchema }), async (req, res) => {
  const id = paramId(req);
  await akses(req, id, 'TULIS');
  await svc.ubah(id, req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'jenazah', entitasId: id, data: req.body });
  return ok(res, samarkan(await svc.get(id), req.user));
});

/** Pembungkus aksi status: akses → aksi → audit → detail terbaru. */
const aksi = (path, schema, fn, auditData) =>
  router.post(`/:id/${path}`, layani, ...(schema ? [validate({ body: schema })] : []), async (req, res) => {
    const id = paramId(req);
    await akses(req, id, 'TULIS');
    await fn(id, req.body ?? {}, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'jenazah', entitasId: id, data: auditData(req.body ?? {}) });
    return ok(res, samarkan(await svc.get(id), req.user));
  });

aksi('simpan', z.object({ slot_id: zx.id('Slot wajib dipilih') }), (id, b) => svc.simpanKeSlot(id, b.slot_id), (b) => ({ status: 'DISIMPAN', slot_id: b.slot_id }));
aksi('pulasara', null, (id) => svc.pulasara(id), () => ({ status: 'DIPULASARA' }));
aksi(
  'forensik',
  z.object({
    jenis: z.enum(['VISUM_LUAR', 'OTOPSI']),
    penyidik_instansi: zx.str(150, 'Instansi penyidik wajib diisi'),
    penyidik_no_surat: zx.str(80, 'Nomor surat permintaan penyidik wajib diisi'),
    penyidik_tgl_surat: zx.dateLalu(),
  }),
  (id, b) => svc.mintaForensik(id, b),
  (b) => ({ forensik: 'DIMINTA', ...b }),
);
aksi('forensik/selesai', z.object({ catatan: zx.optStr(500) }), (id, b) => svc.selesaiForensik(id, b.catatan), () => ({ forensik: 'SELESAI' }));
aksi(
  'serah',
  z.object({
    serah_at: optDt(),
    penerima_nama: zx.str(150, 'Nama penerima wajib diisi'),
    penerima_nik: zs.nik(), // struktur Dukcapil; pemisah dibuang → CHAR(16)
    penerima_hubungan: zx.str(40, 'Hubungan wajib diisi'),
    penerima_hp: zs.telepon(), // E.164 (≤ 16 karakter, muat VARCHAR(20))
    penerima_alamat: zx.optStr(255),
    tujuan: zx.optStr(255),
    transportasi: z.enum(['AMBULANS_RS', 'MOBIL_JENAZAH_LUAR', 'KENDARAAN_KELUARGA', 'LAINNYA']).nullable().optional(),
    ambulans_keterangan: zx.optStr(120),
    barang_titipan: zx.optStr(500),
    surat_kematian_id: zx.optId(),
  }),
  (id, b, user) => svc.serahTerima(id, b, user),
  // NIK tidak dicatat utuh di audit (minimisasi data).
  (b) => ({ status: 'DISERAHKAN', penerima: b.penerima_nama, hubungan: b.penerima_hubungan, nik: maskDigits(b.penerima_nik) }),
);
aksi('batal', z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }), (id, b) => svc.batal(id, b.alasan), (b) => ({ status: 'BATAL', alasan: b.alasan }));

router.post(
  '/:id/layanan',
  layani,
  validate({ body: z.object({ layanan_id: zx.id('Layanan wajib dipilih'), qty: zx.num(z.number().positive().max(365)).default(1), pelaksana: zx.optStr(120), catatan: zx.optStr(255) }) }),
  async (req, res) => {
    const id = paramId(req);
    await akses(req, id, 'TULIS');
    const rowId = await svc.tambahLayanan(id, req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'jenazah_layanan', entitasId: rowId, data: { jenazah_id: id, ...req.body } });
    return created(res, samarkan(await svc.get(id), req.user));
  },
);

router.delete('/layanan/:id', layani, async (req, res) => {
  const rowId = paramId(req);
  const jid = (await queryOne('SELECT jenazah_id FROM jenazah_layanan WHERE id = ?', [rowId]))?.jenazah_id;
  if (jid) await akses(req, jid, 'TULIS');
  const jenazahId = await svc.hapusLayanan(rowId);
  await audit(req, { aksi: 'DELETE', entitas: 'jenazah_layanan', entitasId: rowId });
  return ok(res, samarkan(await svc.get(jenazahId), req.user));
});

export default { prefix: '/jenazah', router };
