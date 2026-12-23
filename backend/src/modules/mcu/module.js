/**
 * MEDICAL CHECK UP — /api/v1/mcu
 *
 *   Kontrak  : /mcu/kontrak              (CRUD harga paket per perusahaan, mcu.kelola)
 *   Peserta  : GET  /mcu/peserta?tanggal=|dari=&sampai=&penjamin_id=&status=&batch=&q=&page=
 *              POST /mcu/peserta                     daftar satu peserta
 *              POST /mcu/peserta/impor               impor rombongan (≤ 500 baris)
 *              GET  /mcu/peserta/:id                 detail + order penunjang
 *              PUT  /mcu/peserta/:id/pos/:pos        isian pos (anamnesis|fisik|visus|audiometri|spirometri)
 *              POST /mcu/peserta/:id/kesimpulan      kesimpulan dokter
 *              POST /mcu/peserta/:id/batal
 *   Laporan  : GET  /mcu/rekap?penjamin_id=&dari=&sampai=
 *   Referensi: GET  /mcu/referensi                   daftar pos & kesimpulan
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok, created, parsePaging, pageMeta, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { formatIssues, validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { getKunjungan, assertAksesKunjungan, assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { maskPribadi } from '../../core/mask.js';
import { pasienSchema } from '../pasien/pasien.schema.js';
import { batalPenerapan } from '../paket/paket.service.js';
import { queryOne } from '../../db/pool.js';
import * as mcu from './mcu.service.js';

const router = Router();

// ---- Kontrak harga paket per perusahaan ----------------------------------------
router.use(
  '/kontrak',
  createCrudRouter({
    table: 'mcu_kontrak',
    label: 'Kontrak MCU',
    softDelete: false,
    permission: 'mcu.kelola',
    // KEAMANAN: harga kontrak perusahaan bersifat rahasia dagang.
    lihat: ['mcu.lihat', 'mcu.daftar', 'mcu.periksa', 'mcu.simpulkan'],
    schema: z.object({
      penjamin_id: zx.id('Perusahaan wajib dipilih'),
      paket_id: zx.id('Paket wajib dipilih'),
      harga: zx.money(),
      berlaku_mulai: zx.date(),
      berlaku_sampai: zx.optDate(),
      catatan: zx.optStr(255),
      aktif: zx.bool().default(true),
    }),
    beforeSave: async (d, ctx) => {
      if (d.berlaku_sampai && d.berlaku_mulai && d.berlaku_sampai < d.berlaku_mulai) throw BadRequest('Tanggal akhir kontrak sebelum tanggal mulai');
      // UNIQUE (penjamin, paket, berlaku_mulai): tanpa cek ini petugas hanya melihat "Data sudah ada (duplikat)".
      if (d.penjamin_id && d.paket_id && d.berlaku_mulai) {
        const dup = await queryOne('SELECT id FROM mcu_kontrak WHERE penjamin_id = ? AND paket_id = ? AND berlaku_mulai = ? AND id <> ?', [d.penjamin_id, d.paket_id, d.berlaku_mulai, Number(ctx?.id ?? 0)]);
        if (dup) throw Conflict('Kontrak untuk perusahaan & paket ini dengan tanggal mulai yang sama sudah ada — ubah kontrak tersebut atau pilih tanggal mulai lain');
      }
      return d;
    },
    columns: 't.*, pj.nama AS penjamin_nama, pk.nama AS paket_nama, pk.kode AS paket_kode',
    from: 'mcu_kontrak t JOIN penjamin pj ON pj.id = t.penjamin_id JOIN paket_layanan pk ON pk.id = t.paket_id',
    optionLabel: "CONCAT(pj.nama, ' — ', pk.nama)",
    searchable: ['pj.nama', 'pk.nama'],
    defaultSort: 't.berlaku_mulai DESC',
    filters: { penjamin_id: 't.penjamin_id', paket_id: 't.paket_id', aktif: 't.aktif' },
  }),
);

router.use(requireAuth);
const lihat = requirePermission('mcu.lihat', 'mcu.daftar', 'mcu.periksa', 'mcu.simpulkan', 'mcu.kelola');

router.get('/referensi', lihat, (_req, res) => ok(res, { pos: mcu.POS, kesimpulan: mcu.KESIMPULAN }));

// ---- Peserta ----------------------------------------------------------------------
const peserta = z.object({
  nip_karyawan: zx.optStr(40),
  bagian: zx.optStr(100),
  jabatan: zx.optStr(100),
});
const daftarSchema = peserta.extend({
  pasien_id: zx.optId(),
  pasien: pasienSchema.optional(),
  paket_id: zx.id('Paket MCU wajib dipilih'),
  penjamin_id: zx.id('Perusahaan / penjamin wajib dipilih'),
  tanggal: zx.date(),
  batch: zx.optStr(60),
}).refine((b) => b.pasien_id || b.pasien, { path: ['pasien_id'], message: 'Pilih pasien lama atau isi data pasien baru' });

router.get('/peserta', lihat, async (req, res) => {
  const paging = parsePaging(req.query);
  const q = {
    tanggal: /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.tanggal ?? '')) ? String(req.query.tanggal) : undefined,
    dari: /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dari ?? '')) ? String(req.query.dari) : undefined,
    sampai: /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.sampai ?? '')) ? String(req.query.sampai) : undefined,
    penjamin_id: Number(req.query.penjamin_id) || undefined,
    status: /^[A-Z_,]+$/.test(String(req.query.status ?? '')) ? String(req.query.status) : undefined,
    batch: typeof req.query.batch === 'string' ? req.query.batch.slice(0, 60) : undefined,
    // KEAMANAN: pengguna terbatas unit hanya melihat peserta unitnya.
    unitIdsScope: isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null,
  };
  const { rows, total } = await mcu.list(q, paging);
  return ok(res, maskPribadi(rows, req.user), pageMeta(paging, total));
});

router.post('/peserta', requirePermission('mcu.daftar'), validate({ body: daftarSchema }), async (req, res) => {
  if (req.body.pasien_id) await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Pendaftaran MCU' });
  const r = await mcu.daftar(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'mcu_peserta', entitasId: r.id, data: { no_mcu: r.no_mcu, paket_id: req.body.paket_id, penjamin_id: req.body.penjamin_id } });
  return created(res, await mcu.get(r.id));
});

const imporBaris = pasienSchema
  .pick({ nik: true, nama: true, jenis_kelamin: true, tanggal_lahir: true, tempat_lahir: true, no_hp: true, email: true, alamat: true })
  .extend(peserta.shape);
const imporSchema = z.object({
  paket_id: zx.id('Paket MCU wajib dipilih'),
  penjamin_id: zx.id('Perusahaan wajib dipilih'),
  tanggal: zx.date(),
  batch: zx.optStr(60),
  rows: z.array(z.record(z.string(), z.any())).min(1, 'Tidak ada baris data').max(500, 'Maksimal 500 baris per impor'),
});

router.post('/peserta/impor', requirePermission('mcu.daftar'), validate({ body: imporSchema }), async (req, res) => {
  // Validasi tiap baris secara terpisah agar baris rusak dilaporkan, tidak menggagalkan seluruh impor.
  const valid = [];
  const invalid = [];
  req.body.rows.forEach((row, i) => {
    const p = imporBaris.safeParse(row);
    if (p.success) valid.push({ ...p.data, __baris: i + 1 });
    else invalid.push({ baris: i + 1, ok: false, nama: row?.nama ?? null, pesan: 'Data tidak valid', detail: formatIssues(p.error.issues) });
  });
  const hasil = valid.length ? await mcu.imporBatch({ ...req.body, rows: valid.map(({ __baris: _b, ...r }) => r) }, req.user) : { total: 0, berhasil: 0, gagal: 0, hasil: [] };
  // Kembalikan nomor baris asli untuk baris yang valid.
  hasil.hasil = hasil.hasil.map((h, idx) => ({ ...h, baris: valid[idx].__baris }));
  const semua = [...hasil.hasil, ...invalid].sort((a, b) => a.baris - b.baris);
  await audit(req, { aksi: 'CREATE', entitas: 'mcu_peserta', data: { impor: true, batch: req.body.batch, berhasil: hasil.berhasil, gagal: hasil.gagal + invalid.length } });
  return ok(res, { total: req.body.rows.length, berhasil: hasil.berhasil, gagal: hasil.gagal + invalid.length, hasil: semua });
});

async function akses(req, id, aksi) {
  const m = await queryOne('SELECT kunjungan_id FROM mcu_peserta WHERE id = ?', [id]);
  if (!m) throw NotFound('Peserta MCU');
  await assertAksesKunjungan(req.user, await getKunjungan(m.kunjungan_id), { aksi, req });
}

router.get('/peserta/:id', lihat, async (req, res) => {
  await akses(req, paramId(req), 'BACA');
  return ok(res, await mcu.get(paramId(req)));
});

// Isian per pos — hanya kunci yang dikenal, nilai teks/angka pendek.
const val = z.union([z.string().max(1000), z.number().finite(), z.boolean(), z.null(), z.array(z.string().max(100)).max(30)]);
const POS_KEYS = {
  anamnesis: ['keluhan', 'riwayat_penyakit', 'riwayat_penyakit_lain', 'riwayat_keluarga', 'riwayat_operasi', 'obat_rutin', 'alergi', 'merokok', 'alkohol', 'olahraga', 'pajanan_kerja', 'catatan'],
  fisik: ['tinggi_cm', 'berat_kg', 'lingkar_perut_cm', 'td', 'nadi', 'respirasi', 'suhu', 'kepala_leher', 'mata', 'tht', 'gigi_mulut', 'jantung', 'paru', 'abdomen', 'ekstremitas', 'kulit', 'neurologis', 'catatan'],
  visus: ['od', 'os', 'kacamata', 'od_koreksi', 'os_koreksi', 'buta_warna', 'catatan'],
  audiometri: ['ad_db', 'as_db', 'kesimpulan', 'catatan'],
  spirometri: ['fvc', 'fev1', 'fev1_fvc', 'kesimpulan', 'catatan'],
};
const posSchema = z.object({ data: z.record(z.string(), val), selesai: zx.bool().default(false) });

router.put('/peserta/:id/pos/:pos', requirePermission('mcu.periksa', 'mcu.simpulkan'), validate({ body: posSchema }), async (req, res) => {
  const id = paramId(req);
  const pos = req.params.pos;
  if (!POS_KEYS[pos]) throw NotFound('Pos pemeriksaan');
  await akses(req, id, 'TULIS');
  const asing = Object.keys(req.body.data).filter((k) => !POS_KEYS[pos].includes(k));
  if (asing.length) throw BadRequest(`Isian tidak dikenal: ${asing.join(', ')}`);
  if (pos === 'fisik' && req.body.data.td && !/^\d{2,3}\/\d{2,3}$/.test(String(req.body.data.td))) throw BadRequest('Format tekanan darah mis. 120/80');
  await mcu.simpanPos(id, pos, { ...req.body.data }, req.body.selesai, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_peserta', entitasId: id, data: { pos, selesai: req.body.selesai } });
  return ok(res, await mcu.get(id));
});

const kesimpulanSchema = z.object({
  kesimpulan: z.enum(['FIT', 'FIT_CATATAN', 'TEMPORARY_UNFIT', 'UNFIT'], { error: 'Pilih kesimpulan' }),
  catatan_kesimpulan: zx.optStr(5000),
  saran: zx.optStr(5000),
});
router.post('/peserta/:id/kesimpulan', requirePermission('mcu.simpulkan'), validate({ body: kesimpulanSchema }), async (req, res) => {
  const id = paramId(req);
  await akses(req, id, 'TULIS');
  await mcu.simpulkan(id, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_peserta', entitasId: id, data: { kesimpulan: req.body.kesimpulan } });
  return ok(res, await mcu.get(id));
});

router.post('/peserta/:id/batal', requirePermission('mcu.daftar', 'mcu.kelola'), validate({ body: z.object({ alasan: zx.str(255).refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  await akses(req, id, 'TULIS');
  await mcu.batal(id, req.body.alasan, batalPenerapan);
  await audit(req, { aksi: 'UPDATE', entitas: 'mcu_peserta', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await mcu.get(id));
});

router.get('/rekap', lihat, validate({ query: z.object({ penjamin_id: z.coerce.number().int().positive().optional(), dari: zx.date(), sampai: zx.date() }) }), async (req, res) => {
  const q = req.validQuery;
  if (q.sampai < q.dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if ((Date.parse(q.sampai) - Date.parse(q.dari)) / 86_400_000 > 366) throw BadRequest('Rentang maksimal 1 tahun');
  const r = await mcu.rekap({ ...q, unitIdsScope: isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null });
  return ok(res, { ...r, rows: maskPribadi(r.rows, req.user) });
});

export default { prefix: '/mcu', router };
