/**
 * DOSIS RADIASI PASIEN — /api/v1/dosis-radiasi   (N1-12, migrasi 707)
 * Dasar: Peraturan BAPETEN 4/2020 (optimisasi proteksi: rekaman dosis pasien & Tingkat Panduan
 * Diagnostik/DRL; data DRL nasional dihimpun melalui Si-INTAN), ICRP 135 (median lokal vs DRL).
 *
 *   GET    /worklist?dari=&sampai=&status=BELUM|SUDAH|SEMUA&modalitas=&page=   pemeriksaan radiologi + status rekam dosis
 *   GET    /item/:itemId                     rekaman dosis + DRL yang berlaku
 *   PUT    /item/:itemId                     input manual (dosis_radiasi.catat) — melebihi DRL wajib justifikasi
 *   POST   /terima                           dari gateway DICOM RDSR / MPPS / HL7 (dosis_radiasi.impor)
 *          { acsn | order_item_id, sumber, study_uid?, waktu?, modalitas?, kejadian: [{ kode, skema?, nilai, satuan? }] }
 *   GET    /pasien/:pasienId                 riwayat & kumulatif dosis per pasien
 *   GET    /rekap?dari=&sampai=&kelompok_usia=   per jenis pemeriksaan: n, median, P75 vs DRL (bahan DRL lokal)
 *   GET    /melebihi?dari=&sampai=&belum_justifikasi=   daftar pemeriksaan melebihi DRL
 *   GET    /ekspor-si-intan?dari=&sampai=    CSV data dosis per pemeriksaan (tanpa identitas) — format umum, lihat ASUMSI
 *   GET/POST/PATCH/DELETE /drl              konfigurasi DRL (dosis_radiasi.kelola)
 *
 * ASUMSI Si-INTAN: BAPETEN belum mempublikasikan spesifikasi impor berkas/API Si-INTAN. Ekspor berupa CSV
 * kolom umum survei DRL (modalitas, jenis pemeriksaan, kelompok usia, jenis kelamin, berat badan, kVp,
 * mAs, CTDIvol, DLP, DAP, waktu fluoroskopi) untuk disalin/diunggah petugas; sesuaikan bila format resmi terbit.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { env } from '../../config/env.js';
import { maskPribadi } from '../../core/mask.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { toCsv } from '../laporan/laporan.routes.js';
import { formatDate } from '../../utils/date.js';
import { BESARAN, bandingkanDrl, statistik } from './dosis-radiasi.rules.js';
import { cariItem, drlAktif, itemRadiologi, kelompokUsia, simpanDosis, terimaKejadian } from './dosis-radiasi.service.js';

export const dosisRadiasiRouter = Router();
dosisRadiasiRouter.use(requireAuth);
const LIHAT = requirePermission('dosis_radiasi.lihat', 'dosis_radiasi.catat', 'dosis_radiasi.kelola');
const CATAT = requirePermission('dosis_radiasi.catat', 'dosis_radiasi.kelola');
const KELOLA = requirePermission('dosis_radiasi.kelola');

const periode = (extra = {}) =>
  z
    .object({ dari: zx.date().optional(), sampai: zx.date().optional(), ...extra })
    .transform((q) => {
      const sampai = q.sampai ?? formatDate();
      return { ...q, sampai, dari: q.dari ?? `${sampai.slice(0, 8)}01` };
    })
    .refine((q) => q.dari <= q.sampai, { path: ['sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
    .refine((q) => (new Date(q.sampai) - new Date(q.dari)) / 86_400_000 <= 366, { path: ['dari'], message: 'Rentang maksimal 366 hari' });

const modalitasRe = /^[A-Za-z]{2,4}$/;

dosisRadiasiRouter.get(
  '/worklist',
  LIHAT,
  validate({
    query: periode({
      status: z.enum(['BELUM', 'SUDAH', 'SEMUA']).default('SEMUA'),
      modalitas: z.string().trim().regex(modalitasRe, 'Modalitas tidak valid').optional(),
      q: z.string().trim().max(60).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ["o.jenis = 'RADIOLOGI'", "o.status <> 'BATAL'", "oi.status <> 'BATAL'", 'o.waktu_order >= ?', 'o.waktu_order < DATE_ADD(?, INTERVAL 1 DAY)'];
    const params = [q.dari, q.sampai];
    if (q.status === 'BELUM') where.push('d.id IS NULL');
    if (q.status === 'SUDAH') where.push('d.id IS NOT NULL');
    if (q.modalitas) {
      where.push('COALESCE(d.modalitas, l.dicom_modalitas) = ?');
      params.push(q.modalitas.toUpperCase());
    }
    if (q.q) {
      where.push('(o.no_order LIKE ? OR oi.acsn LIKE ? OR p.no_rm LIKE ? OR p.nama LIKE ?)');
      params.push(...Array(4).fill(`%${q.q.replace(/[\\%_]/g, '')}%`));
    }
    const from = `FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id JOIN layanan l ON l.id = oi.layanan_id
                  JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien p ON p.id = k.pasien_id LEFT JOIN radiasi_dosis d ON d.order_item_id = oi.id
                 WHERE ${where.join(' AND ')}`;
    const [rows, total] = await Promise.all([
      query(
        `SELECT oi.id AS order_item_id, oi.acsn, o.no_order, o.status AS order_status, o.waktu_order, l.nama AS layanan_nama, l.dicom_modalitas,
                p.no_rm, p.nama AS pasien_nama, p.is_rahasia, k.no_registrasi, d.id AS dosis_id, d.modalitas, d.ctdivol_mgy, d.dlp_mgycm, d.dap_gycm2,
                d.waktu_fluoro_detik, d.kvp, d.mas, d.sumber, d.melebihi_drl, d.catatan
           ${from} ORDER BY o.waktu_order DESC, oi.id DESC LIMIT ? OFFSET ?`,
        [...params, q.limit, (q.page - 1) * q.limit],
      ),
      queryOne(`SELECT COUNT(*) AS n ${from}`, params),
    ]);
    const out = rows.map((r) => ({ ...r, pasien_nama: r.is_rahasia ? 'Pasien rahasia' : r.pasien_nama }));
    return ok(res, maskPribadi(out, req.user), { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
  },
);

/** DRL yang berlaku untuk satu pemeriksaan (untuk ditampilkan di formulir). */
async function drlBerlaku(it, kelompok) {
  const semua = await drlAktif();
  return semua.filter((d) => String(d.modalitas) === String(it.dicom_modalitas ?? '').toUpperCase() && (d.layanan_id == null || Number(d.layanan_id) === Number(it.layanan_id)) && (d.kelompok_usia === 'SEMUA' || d.kelompok_usia === kelompok));
}

dosisRadiasiRouter.get('/item/:itemId', LIHAT, async (req, res) => {
  const it = await itemRadiologi(paramId(req, 'itemId'));
  await kunjunganAkses(req, it.kunjungan_id, 'BACA');
  const dosis = await queryOne('SELECT d.*, u.nama AS petugas_nama FROM radiasi_dosis d LEFT JOIN pengguna u ON u.id = d.petugas_id WHERE d.order_item_id = ?', [it.order_item_id]);
  const kelompok = kelompokUsia(it.tanggal_lahir, dosis?.waktu_pemeriksaan ?? it.waktu_order);
  return ok(res, { item: { ...it, tanggal_lahir: undefined, kelompok_usia: kelompok }, dosis, drl: await drlBerlaku(it, kelompok), besaran: BESARAN });
});

const angka = (maks) => zx.optNum(z.number().min(0, 'Tidak boleh negatif').max(maks, `Maksimal ${maks}`));
const manualSchema = z.object({
  modalitas: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(modalitasRe, 'Kode modalitas DICOM 2–4 huruf').nullable().optional()),
  waktu_pemeriksaan: zx.datetimeLalu('Waktu pemeriksaan wajib').optional(),
  berat_badan_kg: angka(400),
  ctdivol_mgy: angka(1000),
  dlp_mgycm: angka(100_000),
  dap_gycm2: angka(100_000),
  kerma_ref_mgy: angka(100_000),
  waktu_fluoro_detik: angka(36_000),
  kvp: zx.optNum(z.number().min(20, 'kVp 20–200').max(200, 'kVp 20–200')),
  mas: angka(10_000),
  jumlah_eksposur: zx.optNum(z.number().int().min(0).max(5000)),
  catatan: zx.optStr(500),
});

dosisRadiasiRouter.put('/item/:itemId', CATAT, validate({ body: manualSchema }), async (req, res) => {
  const itemId = paramId(req, 'itemId');
  const it = await itemRadiologi(itemId);
  await kunjunganAkses(req, it.kunjungan_id, 'BACA');
  const b = req.body;
  const { id, peringatan, baru } = await simpanDosis(
    { itemId, nilai: b, sumber: 'MANUAL', ganti: true, modalitas: b.modalitas ?? null, waktu: b.waktu_pemeriksaan ?? null, catatan: b.catatan ?? null, wajibCatatan: true },
    req.user.id,
  );
  await audit(req, { aksi: baru ? 'CREATE' : 'UPDATE', entitas: 'radiasi_dosis', entitasId: id, data: { order_item_id: itemId, ...b, melebihi_drl: peringatan.length > 0 } });
  return ok(res, { ...(await queryOne('SELECT * FROM radiasi_dosis WHERE id = ?', [id])), peringatan });
});

const terimaSchema = z
  .object({
    acsn: z.string().trim().min(1).max(16).optional(),
    order_item_id: zx.optId(),
    sumber: z.enum(['RDSR', 'MPPS', 'HL7']).default('RDSR'),
    study_uid: z.string().trim().regex(/^[0-9.]{1,64}$/, 'StudyInstanceUID tidak valid').optional(),
    waktu: zx.datetimeLalu().optional(),
    modalitas: z.string().trim().regex(modalitasRe).optional(),
    kejadian: z
      .array(z.object({ kode: z.string().trim().min(1).max(20), skema: z.enum(['DCM', 'SIMRS']).default('DCM'), nilai: z.union([z.number(), z.string().trim().max(30)]), satuan: z.string().trim().max(20).optional() }))
      .min(1, 'Minimal satu besaran dosis')
      .max(500),
  })
  .refine((b) => b.acsn || b.order_item_id, { path: ['acsn'], message: 'Isi ACSN atau order_item_id' });

dosisRadiasiRouter.post('/terima', requirePermission('dosis_radiasi.impor'), validate({ body: terimaSchema }), async (req, res) => {
  const b = req.body;
  const itemId = await cariItem(b);
  const hasil = await terimaKejadian({ itemId, kejadian: b.kejadian, sumber: b.sumber, study_uid: b.study_uid ?? null, waktu: b.waktu ?? null, modalitas: b.modalitas ?? null }, req.user.id);
  await audit(req, { aksi: hasil.baru ? 'CREATE' : 'UPDATE', entitas: 'radiasi_dosis', entitasId: hasil.id, data: { order_item_id: itemId, sumber: b.sumber, nilai: hasil.nilai, diabaikan: hasil.diabaikan } });
  return created(res, { id: hasil.id, order_item_id: itemId, nilai: hasil.nilai, diabaikan: hasil.diabaikan, peringatan: hasil.peringatan });
});

dosisRadiasiRouter.get('/pasien/:pasienId', LIHAT, async (req, res) => {
  const pasienId = paramId(req, 'pasienId');
  await assertAksesPasien(req.user, pasienId, { req, sumber: 'Dosis radiasi kumulatif' });
  const rows = await query(
    `SELECT d.*, l.nama AS layanan_nama, o.no_order FROM radiasi_dosis d JOIN layanan l ON l.id = d.layanan_id JOIN order_penunjang o ON o.id = d.order_id
      WHERE d.pasien_id = ? ORDER BY d.waktu_pemeriksaan DESC`,
    [pasienId],
  );
  const jumlah = (k) => Math.round(rows.reduce((s, r) => s + Number(r[k] ?? 0), 0) * 1000) / 1000;
  const setahun = rows.filter((r) => new Date(String(r.waktu_pemeriksaan).replace(' ', 'T')) >= new Date(Date.now() - 365 * 86_400_000));
  const jumlahSetahun = (k) => Math.round(setahun.reduce((s, r) => s + Number(r[k] ?? 0), 0) * 1000) / 1000;
  return ok(res, {
    pemeriksaan: rows,
    kumulatif: {
      jumlah_pemeriksaan: rows.length,
      jumlah_ct: rows.filter((r) => r.modalitas === 'CT').length,
      dlp_total_mgycm: jumlah('dlp_mgycm'),
      dap_total_gycm2: jumlah('dap_gycm2'),
      kerma_total_mgy: jumlah('kerma_ref_mgy'),
      waktu_fluoro_total_detik: jumlah('waktu_fluoro_detik'),
      melebihi_drl: rows.filter((r) => Number(r.melebihi_drl) === 1).length,
    },
    kumulatif_12_bulan: { jumlah_pemeriksaan: setahun.length, dlp_total_mgycm: jumlahSetahun('dlp_mgycm'), dap_total_gycm2: jumlahSetahun('dap_gycm2'), waktu_fluoro_total_detik: jumlahSetahun('waktu_fluoro_detik') },
    catatan: 'Kumulatif = penjumlahan besaran dosis yang tercatat (bukan dosis efektif). Pemeriksaan tanpa rekam dosis tidak terhitung.',
  });
});

dosisRadiasiRouter.get('/rekap', LIHAT, validate({ query: periode({ kelompok_usia: z.enum(['DEWASA', 'ANAK']).optional() }) }), async (req, res) => {
  const q = req.validQuery;
  const params = [q.dari, q.sampai];
  let w = 'd.waktu_pemeriksaan >= ? AND d.waktu_pemeriksaan < DATE_ADD(?, INTERVAL 1 DAY)';
  if (q.kelompok_usia) {
    w += ' AND d.kelompok_usia = ?';
    params.push(q.kelompok_usia);
  }
  const rows = await query(`SELECT d.*, l.nama AS layanan_nama FROM radiasi_dosis d JOIN layanan l ON l.id = d.layanan_id WHERE ${w}`, params);
  const drl = await drlAktif();
  const grup = new Map();
  for (const r of rows) {
    const key = `${r.layanan_id}|${r.modalitas}|${r.kelompok_usia}`;
    if (!grup.has(key)) grup.set(key, { layanan_id: r.layanan_id, layanan_nama: r.layanan_nama, modalitas: r.modalitas, kelompok_usia: r.kelompok_usia, rows: [] });
    grup.get(key).rows.push(r);
  }
  const hasil = [...grup.values()].map((g) => {
    const besaran = {};
    for (const [kode, def] of Object.entries(BESARAN)) {
      const s = statistik(g.rows.map((r) => r[def.kolom]));
      if (!s.n) continue;
      // ICRP 135: median lokal dibandingkan DRL.
      const banding = bandingkanDrl({ modalitas: g.modalitas, layanan_id: g.layanan_id, kelompok_usia: g.kelompok_usia, [def.kolom]: s.median }, drl).find((x) => x.besaran === kode);
      const ref = drl.filter((d) => d.besaran === kode && d.modalitas === g.modalitas && (d.layanan_id == null || Number(d.layanan_id) === Number(g.layanan_id)) && (d.kelompok_usia === 'SEMUA' || d.kelompok_usia === g.kelompok_usia))
        .sort((a, b) => (b.layanan_id != null) - (a.layanan_id != null) || (b.kelompok_usia !== 'SEMUA') - (a.kelompok_usia !== 'SEMUA'))[0];
      besaran[kode] = { ...s, satuan: def.satuan, drl: ref ? Number(ref.nilai) : null, median_melebihi_drl: Boolean(banding) };
    }
    return { layanan_id: g.layanan_id, layanan_nama: g.layanan_nama, modalitas: g.modalitas, kelompok_usia: g.kelompok_usia, jumlah: g.rows.length, melebihi_drl: g.rows.filter((r) => Number(r.melebihi_drl) === 1).length, besaran };
  }).sort((a, b) => b.jumlah - a.jumlah);
  return ok(res, { periode: { dari: q.dari, sampai: q.sampai }, jumlah_pemeriksaan: rows.length, pemeriksaan: hasil });
});

dosisRadiasiRouter.get('/melebihi', LIHAT, validate({ query: periode({ belum_justifikasi: z.enum(['0', '1']).optional() }) }), async (req, res) => {
  const q = req.validQuery;
  const rows = await query(
    `SELECT d.id, d.order_item_id, d.waktu_pemeriksaan, d.modalitas, d.kelompok_usia, d.sumber, d.peringatan, d.catatan, l.nama AS layanan_nama, o.no_order, p.no_rm, p.nama AS pasien_nama, p.is_rahasia
       FROM radiasi_dosis d JOIN layanan l ON l.id = d.layanan_id JOIN order_penunjang o ON o.id = d.order_id JOIN pasien p ON p.id = d.pasien_id
      WHERE d.melebihi_drl = 1 AND d.waktu_pemeriksaan >= ? AND d.waktu_pemeriksaan < DATE_ADD(?, INTERVAL 1 DAY)
        ${q.belum_justifikasi === '1' ? "AND (d.catatan IS NULL OR d.catatan = '')" : ''}
      ORDER BY d.waktu_pemeriksaan DESC LIMIT 500`,
    [q.dari, q.sampai],
  );
  return ok(res, maskPribadi(rows.map((r) => ({ ...r, pasien_nama: r.is_rahasia ? 'Pasien rahasia' : r.pasien_nama })), req.user));
});

dosisRadiasiRouter.get('/ekspor-si-intan', KELOLA, validate({ query: periode() }), async (req, res) => {
  const q = req.validQuery;
  const rows = await query(
    `SELECT d.*, l.nama AS layanan_nama, l.kode AS layanan_kode, p.jenis_kelamin, TIMESTAMPDIFF(YEAR, p.tanggal_lahir, d.waktu_pemeriksaan) AS umur
       FROM radiasi_dosis d JOIN layanan l ON l.id = d.layanan_id JOIN pasien p ON p.id = d.pasien_id
      WHERE d.waktu_pemeriksaan >= ? AND d.waktu_pemeriksaan < DATE_ADD(?, INTERVAL 1 DAY) ORDER BY d.modalitas, l.nama, d.waktu_pemeriksaan`,
    [q.dari, q.sampai],
  );
  const kode = (id) => crypto.createHmac('sha256', env.APP_KEY).update(`DOSIS|${id}`).digest('hex').slice(0, 12).toUpperCase();
  const columns = [
    ['kode_data', 'Kode data (pseudonim)'], ['tanggal', 'Tanggal pemeriksaan'], ['modalitas', 'Modalitas'], ['kode_pemeriksaan', 'Kode pemeriksaan'], ['jenis_pemeriksaan', 'Jenis pemeriksaan'],
    ['kelompok_usia', 'Kelompok usia'], ['umur', 'Umur (tahun)'], ['jenis_kelamin', 'Jenis kelamin'], ['berat_badan_kg', 'Berat badan (kg)'], ['kvp', 'kVp'], ['mas', 'mAs'],
    ['jumlah_eksposur', 'Jumlah eksposur'], ['ctdivol_mgy', 'CTDIvol (mGy)'], ['dlp_mgycm', 'DLP (mGy·cm)'], ['dap_gycm2', 'DAP (Gy·cm²)'], ['kerma_ref_mgy', 'Kerma ref. (mGy)'],
    ['waktu_fluoro_detik', 'Waktu fluoroskopi (detik)'], ['sumber', 'Sumber data'],
  ].map(([key, label]) => ({ key, label }));
  const data = rows.map((r) => ({
    kode_data: kode(r.id), tanggal: String(r.waktu_pemeriksaan).slice(0, 10), modalitas: r.modalitas, kode_pemeriksaan: r.layanan_kode, jenis_pemeriksaan: r.layanan_nama,
    kelompok_usia: r.kelompok_usia, umur: r.umur, jenis_kelamin: r.jenis_kelamin, berat_badan_kg: r.berat_badan_kg, kvp: r.kvp, mas: r.mas, jumlah_eksposur: r.jumlah_eksposur,
    ctdivol_mgy: r.ctdivol_mgy, dlp_mgycm: r.dlp_mgycm, dap_gycm2: r.dap_gycm2, kerma_ref_mgy: r.kerma_ref_mgy, waktu_fluoro_detik: r.waktu_fluoro_detik, sumber: r.sumber,
  }));
  await audit(req, { aksi: 'EXPORT', entitas: 'radiasi_dosis', entitasId: 'SI-INTAN', data: { dari: q.dari, sampai: q.sampai, baris: data.length } });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="dosis-radiasi-si-intan-${q.dari}_${q.sampai}.csv"`);
  return res.send(toCsv({ columns, rows: data }));
});

// ---- Konfigurasi DRL -------------------------------------------------------------------------
const drlSchema = z.object({
  nama: zx.str(150),
  modalitas: z.string().trim().toUpperCase().regex(/^[A-Z]{2,4}$/, 'Kode modalitas DICOM 2–4 huruf'),
  layanan_id: zx.optId(),
  kelompok_usia: z.enum(['DEWASA', 'ANAK', 'SEMUA']).default('DEWASA'),
  besaran: z.enum(Object.keys(BESARAN), { error: 'Pilih besaran' }),
  nilai: zx.num(z.number().positive('Nilai DRL harus > 0').max(1_000_000)),
  sumber: zx.str(150, 'Sumber DRL wajib diisi (mis. DRL nasional BAPETEN / DRL lokal RS)'),
  aktif: zx.bool().default(true),
});

async function cekDrl(b, id = null) {
  if (b.layanan_id) {
    const l = await queryOne("SELECT id, dicom_modalitas FROM layanan WHERE id = ? AND kategori = 'RADIOLOGI' AND deleted_at IS NULL", [b.layanan_id]);
    if (!l) throw BadRequest('Jenis pemeriksaan harus layanan RADIOLOGI yang aktif');
    if (l.dicom_modalitas && String(l.dicom_modalitas).toUpperCase() !== b.modalitas) throw BadRequest(`Modalitas pemeriksaan ini ${l.dicom_modalitas}, bukan ${b.modalitas}`);
  }
  // NULL tidak ditangkap UNIQUE MySQL → cek duplikat di aplikasi.
  const dup = await queryOne(
    'SELECT id FROM radiasi_drl WHERE modalitas = ? AND layanan_id <=> ? AND kelompok_usia = ? AND besaran = ? AND (? IS NULL OR id <> ?)',
    [b.modalitas, b.layanan_id ?? null, b.kelompok_usia, b.besaran, id, id],
  );
  if (dup) throw Conflict('DRL untuk kombinasi modalitas, pemeriksaan, kelompok usia & besaran ini sudah ada');
}

dosisRadiasiRouter.get('/drl', LIHAT, async (_req, res) =>
  ok(res, await query('SELECT d.*, l.nama AS layanan_nama FROM radiasi_drl d LEFT JOIN layanan l ON l.id = d.layanan_id ORDER BY d.modalitas, l.nama, d.kelompok_usia, d.besaran')),
);

dosisRadiasiRouter.post('/drl', KELOLA, validate({ body: drlSchema }), async (req, res) => {
  const b = req.body;
  await cekDrl(b);
  const r = await query('INSERT INTO radiasi_drl (nama, modalitas, layanan_id, kelompok_usia, besaran, nilai, sumber, aktif, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    b.nama, b.modalitas, b.layanan_id ?? null, b.kelompok_usia, b.besaran, b.nilai, b.sumber, b.aktif ? 1 : 0, req.user.id,
  ]);
  await audit(req, { aksi: 'CREATE', entitas: 'radiasi_drl', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM radiasi_drl WHERE id = ?', [r.insertId]));
});

dosisRadiasiRouter.patch('/drl/:id', KELOLA, validate({ body: drlSchema }), async (req, res) => {
  const id = paramId(req);
  if (!(await queryOne('SELECT id FROM radiasi_drl WHERE id = ?', [id]))) throw NotFound('DRL');
  const b = req.body;
  await cekDrl(b, id);
  await query('UPDATE radiasi_drl SET nama = ?, modalitas = ?, layanan_id = ?, kelompok_usia = ?, besaran = ?, nilai = ?, sumber = ?, aktif = ? WHERE id = ?', [
    b.nama, b.modalitas, b.layanan_id ?? null, b.kelompok_usia, b.besaran, b.nilai, b.sumber, b.aktif ? 1 : 0, id,
  ]);
  await audit(req, { aksi: 'UPDATE', entitas: 'radiasi_drl', entitasId: id, data: b });
  return ok(res, await queryOne('SELECT * FROM radiasi_drl WHERE id = ?', [id]));
});

dosisRadiasiRouter.delete('/drl/:id', KELOLA, async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM radiasi_drl WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('DRL');
  await audit(req, { aksi: 'DELETE', entitas: 'radiasi_drl', entitasId: id });
  return ok(res, { id });
});
