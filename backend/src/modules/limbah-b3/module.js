/**
 * PENGELOLAAN LIMBAH B3 RUMAH SAKIT — /api/v1/limbah-b3   (N1-03, migrasi 701)
 *
 * Dasar: PP 22/2021 (Lampiran IX kode limbah B3; pelaporan elektronik, sanksi Ps. 506), Permen LHK
 * 6/2021 (batas simpan & manifes elektronik/Festronik), Permenkes 18/2020, SE Dirjen Keslan
 * HK.02.02/D/2266/2026 (lapor via SPEED KLH/BPLH ≥ 1× per 6 bulan, target 31-12-2026).
 *
 *   GET    /ringkasan                         stok per TPS (lama simpan FIFO), peringatan, timbulan bulan ini
 *   GET    /stok?tps_id=                      stok & lama simpan per TPS × jenis
 *   GET    /peringatan                        izin/kontrak pihak ketiga & batas simpan
 *   CRUD   /jenis  /pihak  /tps               master (izin limbah_b3.kelola; baca limbah_b3.lihat/catat)
 *   GET    /pihak-opsi?peran=PENGANGKUT        opsi pihak berizin (berlaku) untuk manifes
 *   GET    /timbulan?dari=&sampai=&unit_id=&jenis_id=&tps_id=&page=
 *   POST   /timbulan  { tanggal, unit_id, tps_id, petugas, baris:[{ jenis_id, berat_kg, jumlah_kemasan }] }
 *   POST   /timbulan/:id/batal { alasan }     (limbah_b3.kelola; saldo TPS tidak boleh negatif)
 *   GET    /keluar?dari=&sampai=&cara=&page=
 *   POST   /keluar   pengelolaan sendiri (diolah/dimanfaatkan/ditimbun)  ·  POST /keluar/:id/batal
 *   GET    /manifest?dari=&sampai=&status=&q=&page=   ·  GET /manifest/:id
 *   POST   /manifest { no_manifest, tanggal_angkut, pengangkut_id, penerima_id, item:[{ tps_id, jenis_id, berat_kg }] }
 *   POST   /manifest/:id/terima { tanggal_diterima, berat_diterima_kg }   ·  POST /manifest/:id/batal { alasan }
 *   GET    /neraca?periode=2026-S2 | dari=&sampai=   neraca per jenis + rincian penyerahan & manifes (SPEED)
 *
 * Integrasi SPEED KLH/BPLH: belum ada API publik — laporan diekspor (Excel/cetak) lalu diinput
 * penanggung jawab limbah di aplikasi SPEED (login AMDALNET/OSS) sesuai SE 2266/2026 huruf B.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { CARA_KELUAR, KARAKTERISTIK, PERAN_PIHAK, izinMencakup, kg, periodeLaporan, statusIzin } from './limbah.rules.js';
import { lockTps, neraca, pastikanPihak, pastikanSaldo, peringatan, stokTps } from './limbah.service.js';

const LIHAT_IZIN = ['limbah_b3.lihat', 'limbah_b3.catat', 'limbah_b3.kelola'];
const lihat = requirePermission(...LIHAT_IZIN);
const catat = requirePermission('limbah_b3.catat', 'limbah_b3.kelola');
const kelola = requirePermission('limbah_b3.kelola');

const router = Router();
router.use(requireAuth);

// ---- Master ------------------------------------------------------------------------
const setArray = (daftar, pesan) => z.array(z.enum(daftar)).min(1, pesan).max(daftar.length);
const gabungSet = (data) => {
  for (const k of ['karakteristik', 'peran']) if (Array.isArray(data[k])) data[k] = [...new Set(data[k])].join(',');
  return data;
};

router.use(
  '/jenis',
  createCrudRouter({
    table: 'limbah_jenis',
    label: 'Jenis limbah B3',
    schema: z.object({
      kode_limbah: z
        .string({ error: 'Kode limbah wajib diisi' })
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]\d{3}[A-Z]?(-\d{1,2})?$/, 'Format kode PP 22/2021, mis. A337-1, B105D'),
      nama: zx.str(150),
      kategori_bahaya: zx.num(z.number().int().min(1, 'Kategori 1 atau 2').max(2, 'Kategori 1 atau 2')),
      karakteristik: setArray(KARAKTERISTIK, 'Pilih minimal satu karakteristik'),
      fase: z.enum(['PADAT', 'CAIR', 'LUMPUR', 'GAS']).default('PADAT'),
      sumber_contoh: zx.optStr(255),
      batas_simpan_hari: zx.num(z.number().int().min(1, 'Minimal 1 hari').max(365, 'Maksimal 365 hari')),
      batas_simpan_dingin_hari: zx.optNum(z.number().int().min(1).max(365)),
      urutan: zx.numOr(0, z.number().int().min(0).max(9999)),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.kode_limbah', 't.nama'],
    sortable: { kode: 't.kode_limbah', nama: 't.nama', urutan: 't.urutan' },
    defaultSort: 't.urutan ASC',
    filters: { aktif: 't.aktif', kategori_bahaya: 't.kategori_bahaya' },
    optionLabel: "CONCAT(t.kode_limbah, ' — ', t.nama)",
    permission: 'limbah_b3.kelola',
    lihat: LIHAT_IZIN,
    beforeSave: gabungSet,
    beforeDelete: async (id) => {
      const r = await queryOne('SELECT (SELECT COUNT(*) FROM limbah_timbulan WHERE jenis_id = ?) + (SELECT COUNT(*) FROM limbah_keluar WHERE jenis_id = ?) AS n', [id, id]);
      if (Number(r.n)) throw Conflict('Jenis limbah sudah dipakai di logbook — nonaktifkan saja (aktif = tidak)');
    },
  }),
);

router.get('/pihak-opsi', lihat, validate({ query: z.object({ peran: z.enum(PERAN_PIHAK).optional(), tanggal: zx.optDate() }) }), async (req, res) => {
  const { peran, tanggal } = req.validQuery;
  const tgl = tanggal ?? formatDate();
  const rows = await query(
    `SELECT id AS value, CONCAT(nama, ' — izin s.d. ', DATE_FORMAT(izin_berlaku_sampai, '%d-%m-%Y')) AS label, nama, peran, no_izin, izin_berlaku_sampai, kode_limbah_izin
       FROM limbah_pihak WHERE deleted_at IS NULL AND aktif = 1 AND izin_berlaku_sampai >= ? ${peran ? 'AND FIND_IN_SET(?, peran)' : ''} ORDER BY nama LIMIT 100`,
    peran ? [tgl, peran] : [tgl],
  );
  return ok(res, rows);
});

router.use(
  '/pihak',
  createCrudRouter({
    table: 'limbah_pihak',
    label: 'Pihak ketiga limbah B3',
    schema: z
      .object({
        nama: zx.str(150),
        peran: setArray(PERAN_PIHAK, 'Pilih minimal satu peran'),
        alamat: zx.optStr(255),
        telepon: zx.telepon(),
        email: zx.email(),
        no_izin: zx.str(120, 'Nomor izin wajib diisi'),
        izin_terbit: zx.optDate(),
        izin_berlaku_sampai: zx.date('Masa berlaku izin wajib diisi (YYYY-MM-DD)'),
        kode_limbah_izin: z.preprocess(
          (v) => (v === '' ? null : v),
          z.string().trim().toUpperCase().regex(/^[A-Z0-9\-,;\s]*$/, 'Pisahkan kode limbah dengan koma, mis. A337-1, A337-2').max(500).nullable().optional(),
        ),
        no_kontrak: zx.optStr(120),
        kontrak_berlaku_sampai: zx.optDate(),
        catatan: zx.optStr(500),
        aktif: zx.bool().default(true),
      })
      .refine((b) => !b.izin_terbit || !b.izin_berlaku_sampai || b.izin_terbit <= b.izin_berlaku_sampai, { path: ['izin_berlaku_sampai'], message: 'Masa berlaku sebelum tanggal terbit' }),
    searchable: ['t.nama', 't.no_izin'],
    sortable: { nama: 't.nama', izin: 't.izin_berlaku_sampai' },
    defaultSort: 't.nama ASC',
    filters: { aktif: 't.aktif' },
    permission: 'limbah_b3.kelola',
    lihat: LIHAT_IZIN,
    beforeSave: gabungSet,
    redact: (row) => ({ ...row, status_izin: statusIzin(row.izin_berlaku_sampai, formatDate()), status_kontrak: row.kontrak_berlaku_sampai ? statusIzin(row.kontrak_berlaku_sampai, formatDate()) : null }),
    beforeDelete: async (id) => {
      const r = await queryOne('SELECT COUNT(*) AS n FROM limbah_manifest WHERE pengangkut_id = ? OR penerima_id = ?', [id, id]);
      if (Number(r.n)) throw Conflict('Pihak ketiga sudah tercatat di manifes — nonaktifkan saja');
    },
  }),
);

router.use(
  '/tps',
  createCrudRouter({
    table: 'limbah_tps',
    label: 'TPS limbah B3',
    schema: z.object({
      kode: z.string({ error: 'Kode wajib diisi' }).trim().toUpperCase().min(1, 'Kode wajib diisi').max(20).regex(/^[A-Z0-9._-]+$/, 'Huruf, angka, titik, strip'),
      nama: zx.str(120),
      lokasi: zx.optStr(255),
      no_persetujuan: zx.optStr(150),
      kapasitas_kg: zx.optNum(z.number().positive('Harus > 0').max(10_000_000)),
      berpendingin: zx.bool().default(false),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.kode', 't.nama'],
    sortable: { kode: 't.kode', nama: 't.nama' },
    defaultSort: 't.kode ASC',
    filters: { aktif: 't.aktif' },
    optionLabel: "CONCAT(t.kode, ' — ', t.nama)",
    permission: 'limbah_b3.kelola',
    lihat: LIHAT_IZIN,
    beforeDelete: async (id) => {
      const r = await queryOne('SELECT (SELECT COUNT(*) FROM limbah_timbulan WHERE tps_id = ?) + (SELECT COUNT(*) FROM limbah_keluar WHERE tps_id = ?) AS n', [id, id]);
      if (Number(r.n)) throw Conflict('TPS sudah dipakai di logbook — nonaktifkan saja');
    },
  }),
);

// ---- Ringkasan & stok ------------------------------------------------------------
router.get('/stok', lihat, validate({ query: z.object({ tps_id: zx.optId() }) }), async (req, res) => ok(res, await stokTps({ tpsId: req.validQuery.tps_id ?? undefined })));
router.get('/peringatan', lihat, async (_req, res) => ok(res, await peringatan()));

router.get('/ringkasan', lihat, async (_req, res) => {
  const hariIni = formatDate();
  const awalBulan = `${hariIni.slice(0, 8)}01`;
  const [stok, warn, bulan, master, manifest] = await Promise.all([
    stokTps(),
    peringatan(),
    query(
      `SELECT j.kode_limbah, j.nama, ROUND(SUM(t.berat_kg), 3) AS berat_kg FROM limbah_timbulan t JOIN limbah_jenis j ON j.id = t.jenis_id
        WHERE t.dibatalkan_at IS NULL AND t.tanggal BETWEEN ? AND ? GROUP BY j.id ORDER BY berat_kg DESC`,
      [awalBulan, hariIni],
    ),
    queryOne(
      `SELECT (SELECT COUNT(*) FROM limbah_jenis WHERE deleted_at IS NULL AND aktif = 1) AS jenis,
              (SELECT COUNT(*) FROM limbah_tps WHERE deleted_at IS NULL AND aktif = 1) AS tps,
              (SELECT COUNT(*) FROM limbah_pihak WHERE deleted_at IS NULL AND aktif = 1) AS pihak,
              (SELECT MAX(tanggal) FROM limbah_timbulan WHERE dibatalkan_at IS NULL) AS timbulan_terakhir`,
    ),
    queryOne("SELECT COUNT(*) AS n FROM limbah_manifest WHERE status = 'DIANGKUT'"),
  ]);
  return ok(res, {
    hari_ini: hariIni,
    stok,
    peringatan: warn,
    timbulan_bulan_ini: bulan.map((r) => ({ ...r, berat_kg: kg(r.berat_kg) })),
    total_bulan_ini_kg: kg(bulan.reduce((a, r) => a + Number(r.berat_kg), 0)),
    master: { ...master, jenis: Number(master.jenis), tps: Number(master.tps), pihak: Number(master.pihak) },
    manifest_belum_diterima: Number(manifest.n),
  });
});

// ---- Logbook timbulan -----------------------------------------------------------
const listQuery = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  unit_id: zx.optId(),
  jenis_id: zx.optId(),
  tps_id: zx.optId(),
  batal: zx.bool().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

router.get('/timbulan', lihat, validate({ query: listQuery }), async (req, res) => {
  const q = req.validQuery;
  const where = [q.batal ? 't.dibatalkan_at IS NOT NULL' : 't.dibatalkan_at IS NULL'];
  const params = [];
  for (const [k, col] of [['unit_id', 't.unit_id'], ['jenis_id', 't.jenis_id'], ['tps_id', 't.tps_id']]) {
    if (q[k]) {
      where.push(`${col} = ?`);
      params.push(q[k]);
    }
  }
  if (q.dari) {
    where.push('t.tanggal >= ?');
    params.push(q.dari);
  }
  if (q.sampai) {
    where.push('t.tanggal <= ?');
    params.push(q.sampai);
  }
  const w = where.join(' AND ');
  const from = `limbah_timbulan t JOIN limbah_jenis j ON j.id = t.jenis_id JOIN limbah_tps s ON s.id = t.tps_id
    LEFT JOIN unit u ON u.id = t.unit_id LEFT JOIN pengguna p ON p.id = t.created_by`;
  const [rows, total] = await Promise.all([
    query(
      `SELECT t.*, j.kode_limbah, j.nama AS jenis_nama, s.nama AS tps_nama, u.nama AS unit_nama, p.nama AS dicatat_oleh
         FROM ${from} WHERE ${w} ORDER BY t.tanggal DESC, t.id DESC LIMIT ? OFFSET ?`,
      [...params, q.limit, (q.page - 1) * q.limit],
    ),
    queryOne(`SELECT COUNT(*) AS n, COALESCE(SUM(t.berat_kg), 0) AS kg FROM ${from} WHERE ${w}`, params),
  ]);
  return ok(res, { rows, total_kg: kg(total.kg) }, { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
});

const beratSchema = zx.num(z.number().positive('Berat harus > 0 kg').max(100_000, 'Berat tidak wajar (> 100 ton)'));

router.post(
  '/timbulan',
  catat,
  validate({
    body: z.object({
      tanggal: zx.dateLalu(),
      unit_id: zx.optId(),
      tps_id: zx.id('TPS tujuan wajib dipilih'),
      petugas: zx.optStr(100),
      baris: z
        .array(z.object({ jenis_id: zx.id('Jenis limbah wajib dipilih'), berat_kg: beratSchema, jumlah_kemasan: zx.optNum(z.number().int().min(0).max(10_000)), catatan: zx.optStr(255) }))
        .min(1, 'Isi minimal satu jenis limbah')
        .max(50),
    }),
  }),
  async (req, res) => {
    const b = req.body;
    if (new Set(b.baris.map((x) => x.jenis_id)).size !== b.baris.length) throw BadRequest('Jenis limbah yang sama diisi lebih dari sekali — gabungkan beratnya');
    const ids = await transaction(async (conn) => {
      const tps = (await lockTps(conn, [b.tps_id])).get(b.tps_id);
      if (!tps.aktif) throw Conflict('TPS tidak aktif');
      if (b.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id], conn))) throw NotFound('Unit');
      const jenis = await query('SELECT id, aktif FROM limbah_jenis WHERE id IN (?) AND deleted_at IS NULL', [b.baris.map((x) => x.jenis_id)], conn);
      if (jenis.length !== b.baris.length || jenis.some((j) => !j.aktif)) throw BadRequest('Jenis limbah tidak ditemukan / tidak aktif');
      const out = [];
      for (const x of b.baris) {
        const r = await query(
          'INSERT INTO limbah_timbulan (tanggal, unit_id, jenis_id, tps_id, berat_kg, jumlah_kemasan, petugas, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [b.tanggal, b.unit_id ?? null, x.jenis_id, b.tps_id, kg(x.berat_kg), x.jumlah_kemasan ?? null, b.petugas ?? null, x.catatan ?? null, req.user.id],
          conn,
        );
        out.push(r.insertId);
      }
      await audit(req, { aksi: 'CREATE', entitas: 'limbah_timbulan', entitasId: out[0], data: { tanggal: b.tanggal, tps_id: b.tps_id, unit_id: b.unit_id ?? null, baris: b.baris.map((x) => ({ jenis_id: x.jenis_id, berat_kg: x.berat_kg })), ids: out } }, conn);
      return out;
    });
    return created(res, { ids, jumlah: ids.length });
  },
);

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 5, 'Alasan minimal 5 karakter') });

router.post('/timbulan/:id/batal', kelola, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const t0 = await queryOne('SELECT * FROM limbah_timbulan WHERE id = ?', [id], conn);
    if (!t0) throw NotFound('Catatan timbulan');
    await lockTps(conn, [t0.tps_id]);
    const t = await queryOne('SELECT * FROM limbah_timbulan WHERE id = ? FOR UPDATE', [id], conn);
    if (t.dibatalkan_at) throw Conflict('Catatan timbulan sudah dibatalkan');
    await pastikanSaldo(conn, { tpsId: t.tps_id, jenisId: t.jenis_id, tanggal: String(t.tanggal).slice(0, 10), delta: -Number(t.berat_kg), label: 'Pembatalan ditolak — limbah ini sudah dikeluarkan' });
    await query('UPDATE limbah_timbulan SET dibatalkan_at = NOW(), dibatalkan_by = ?, alasan_batal = ? WHERE id = ?', [req.user.id, req.body.alasan, id], conn);
    await audit(req, { aksi: 'DELETE', entitas: 'limbah_timbulan', entitasId: id, data: { alasan: req.body.alasan, berat_kg: t.berat_kg } }, conn);
  });
  return ok(res, { id });
});

// ---- Pengeluaran internal (dikelola sendiri) ----------------------------------------
router.get('/keluar', lihat, validate({ query: listQuery.extend({ cara: z.enum(CARA_KELUAR).optional() }) }), async (req, res) => {
  const q = req.validQuery;
  const where = [q.batal ? 'k.dibatalkan_at IS NOT NULL' : 'k.dibatalkan_at IS NULL'];
  const params = [];
  for (const [key, col] of [['jenis_id', 'k.jenis_id'], ['tps_id', 'k.tps_id'], ['cara', 'k.cara']]) {
    if (q[key]) {
      where.push(`${col} = ?`);
      params.push(q[key]);
    }
  }
  if (q.dari) {
    where.push('k.tanggal >= ?');
    params.push(q.dari);
  }
  if (q.sampai) {
    where.push('k.tanggal <= ?');
    params.push(q.sampai);
  }
  const w = where.join(' AND ');
  const from = 'limbah_keluar k JOIN limbah_jenis j ON j.id = k.jenis_id JOIN limbah_tps s ON s.id = k.tps_id LEFT JOIN limbah_manifest m ON m.id = k.manifest_id';
  const [rows, total] = await Promise.all([
    query(`SELECT k.*, j.kode_limbah, j.nama AS jenis_nama, s.nama AS tps_nama, m.no_manifest FROM ${from} WHERE ${w} ORDER BY k.tanggal DESC, k.id DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
    queryOne(`SELECT COUNT(*) AS n FROM ${from} WHERE ${w}`, params),
  ]);
  return ok(res, rows, { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
});

router.post(
  '/keluar',
  kelola,
  validate({
    body: z.object({
      tanggal: zx.dateLalu(),
      tps_id: zx.id('TPS wajib dipilih'),
      jenis_id: zx.id('Jenis limbah wajib dipilih'),
      berat_kg: beratSchema,
      cara: z.enum(['DIOLAH_SENDIRI', 'DIMANFAATKAN_SENDIRI', 'DITIMBUN_SENDIRI'], { error: 'Pilih cara pengelolaan (penyerahan ke pihak ketiga lewat manifes)' }),
      jumlah_kemasan: zx.optNum(z.number().int().min(0).max(10_000)),
      catatan: zx.str(255, 'Isi keterangan pengelolaan (alat/izin pengolahan internal)'),
    }),
  }),
  async (req, res) => {
    const b = req.body;
    const id = await transaction(async (conn) => {
      await lockTps(conn, [b.tps_id]);
      if (!(await queryOne('SELECT id FROM limbah_jenis WHERE id = ? AND deleted_at IS NULL', [b.jenis_id], conn))) throw NotFound('Jenis limbah');
      await pastikanSaldo(conn, { tpsId: b.tps_id, jenisId: b.jenis_id, tanggal: b.tanggal, delta: -b.berat_kg, label: 'Pengeluaran ditolak' });
      const r = await query(
        'INSERT INTO limbah_keluar (tanggal, tps_id, jenis_id, berat_kg, cara, jumlah_kemasan, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [b.tanggal, b.tps_id, b.jenis_id, kg(b.berat_kg), b.cara, b.jumlah_kemasan ?? null, b.catatan, req.user.id],
        conn,
      );
      await audit(req, { aksi: 'CREATE', entitas: 'limbah_keluar', entitasId: r.insertId, data: b }, conn);
      return r.insertId;
    });
    return created(res, await queryOne('SELECT * FROM limbah_keluar WHERE id = ?', [id]));
  },
);

router.post('/keluar/:id/batal', kelola, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const k0 = await queryOne('SELECT tps_id FROM limbah_keluar WHERE id = ?', [id], conn);
    if (!k0) throw NotFound('Catatan pengeluaran');
    await lockTps(conn, [k0.tps_id]);
    const k = await queryOne('SELECT * FROM limbah_keluar WHERE id = ? FOR UPDATE', [id], conn);
    if (k.dibatalkan_at) throw Conflict('Sudah dibatalkan');
    if (k.manifest_id) throw Conflict('Pengeluaran lewat manifes dibatalkan dari manifesnya');
    await query('UPDATE limbah_keluar SET dibatalkan_at = NOW(), dibatalkan_by = ?, alasan_batal = ? WHERE id = ?', [req.user.id, req.body.alasan, id], conn);
    await audit(req, { aksi: 'DELETE', entitas: 'limbah_keluar', entitasId: id, data: { alasan: req.body.alasan } }, conn);
  });
  return ok(res, { id });
});

// ---- Manifes / Festronik ------------------------------------------------------------
const SELECT_MANIFEST = `SELECT m.*, pa.nama AS pengangkut_nama, pa.no_izin AS pengangkut_izin, pa.izin_berlaku_sampai AS pengangkut_izin_sampai,
       pe.nama AS penerima_nama, pe.no_izin AS penerima_izin, pe.izin_berlaku_sampai AS penerima_izin_sampai, pu.nama AS dibuat_oleh,
       (SELECT ROUND(SUM(k.berat_kg), 3) FROM limbah_keluar k WHERE k.manifest_id = m.id AND k.dibatalkan_at IS NULL) AS berat_kg
  FROM limbah_manifest m JOIN limbah_pihak pa ON pa.id = m.pengangkut_id JOIN limbah_pihak pe ON pe.id = m.penerima_id
  LEFT JOIN pengguna pu ON pu.id = m.created_by`;

async function getManifest(id, conn) {
  const m = await queryOne(`${SELECT_MANIFEST} WHERE m.id = ?`, [id], conn);
  if (!m) throw NotFound('Manifes');
  m.item = await query(
    `SELECT k.id, k.tps_id, s.nama AS tps_nama, k.jenis_id, j.kode_limbah, j.nama AS jenis_nama, k.berat_kg, k.jumlah_kemasan, k.dibatalkan_at
       FROM limbah_keluar k JOIN limbah_jenis j ON j.id = k.jenis_id JOIN limbah_tps s ON s.id = k.tps_id WHERE k.manifest_id = ? ORDER BY k.id`,
    [id],
    conn,
  );
  m.berat_kg = kg(m.berat_kg);
  return m;
}

router.get(
  '/manifest',
  lihat,
  validate({ query: z.object({ dari: zx.optDate(), sampai: zx.optDate(), status: z.enum(['DIANGKUT', 'DITERIMA', 'BATAL']).optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) }) }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['1=1'];
    const params = [];
    if (q.status) {
      where.push('m.status = ?');
      params.push(q.status);
    }
    if (q.dari) {
      where.push('m.tanggal_angkut >= ?');
      params.push(q.dari);
    }
    if (q.sampai) {
      where.push('m.tanggal_angkut <= ?');
      params.push(q.sampai);
    }
    if (q.q) {
      where.push('(m.no_manifest LIKE ? OR pa.nama LIKE ? OR pe.nama LIKE ?)');
      params.push(likeParam(q.q), likeParam(q.q), likeParam(q.q));
    }
    const w = where.join(' AND ');
    const [rows, total] = await Promise.all([
      query(`${SELECT_MANIFEST} WHERE ${w} ORDER BY m.tanggal_angkut DESC, m.id DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
      queryOne(`SELECT COUNT(*) AS n FROM limbah_manifest m JOIN limbah_pihak pa ON pa.id = m.pengangkut_id JOIN limbah_pihak pe ON pe.id = m.penerima_id WHERE ${w}`, params),
    ]);
    return ok(res, rows.map((r) => ({ ...r, berat_kg: kg(r.berat_kg) })), { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
  },
);

router.get('/manifest/:id', lihat, async (req, res) => ok(res, await getManifest(paramId(req))));

router.post(
  '/manifest',
  kelola,
  validate({
    body: z.object({
      no_manifest: z
        .string({ error: 'Nomor manifes (Festronik) wajib diisi' })
        .trim()
        .toUpperCase()
        .min(3, 'Nomor manifes (Festronik) wajib diisi')
        .max(60)
        .regex(/^[A-Z0-9./\-_ ]+$/, 'Nomor manifes hanya huruf, angka, titik, garis miring, strip'),
      tanggal_angkut: zx.dateLalu(),
      pengangkut_id: zx.id('Pengangkut wajib dipilih'),
      penerima_id: zx.id('Pengolah / penerima wajib dipilih'),
      // Pelat kendaraan dirapikan seperti armada ambulans: huruf besar, spasi tunggal ("b 1234  xy" → "B 1234 XY").
      no_polisi: zx.optStr(20).transform((v) => (v ? v.toUpperCase().replace(/\s+/g, ' ') : v)),
      pengemudi: zx.optStr(100),
      catatan: zx.optStr(500),
      item: z
        .array(z.object({ tps_id: zx.id('TPS wajib dipilih'), jenis_id: zx.id('Jenis limbah wajib dipilih'), berat_kg: beratSchema, jumlah_kemasan: zx.optNum(z.number().int().min(0).max(10_000)) }))
        .min(1, 'Isi minimal satu jenis limbah yang diangkut')
        .max(30),
    }),
  }),
  async (req, res) => {
    const b = req.body;
    const kunci = new Set(b.item.map((x) => `${x.tps_id}:${x.jenis_id}`));
    if (kunci.size !== b.item.length) throw BadRequest('TPS × jenis limbah yang sama diisi lebih dari sekali — gabungkan beratnya');
    const id = await transaction(async (conn) => {
      if (await queryOne('SELECT id FROM limbah_manifest WHERE no_manifest = ?', [b.no_manifest], conn)) throw Conflict(`Nomor manifes ${b.no_manifest} sudah tercatat`);
      await lockTps(conn, b.item.map((x) => x.tps_id));
      const pengangkut = await pastikanPihak(conn, b.pengangkut_id, ['PENGANGKUT'], b.tanggal_angkut, 'Pengangkut');
      const penerima = await pastikanPihak(conn, b.penerima_id, ['PENGOLAH', 'PENGUMPUL', 'PEMANFAAT', 'PENIMBUN'], b.tanggal_angkut, 'Penerima');
      const jenis = new Map((await query('SELECT id, kode_limbah, nama FROM limbah_jenis WHERE id IN (?)', [b.item.map((x) => x.jenis_id)], conn)).map((j) => [Number(j.id), j]));
      for (const x of b.item) {
        const j = jenis.get(x.jenis_id);
        if (!j) throw NotFound('Jenis limbah');
        for (const p of [pengangkut, penerima]) {
          if (!izinMencakup(p.kode_limbah_izin, j.kode_limbah)) throw Conflict(`Izin ${p.nama} tidak mencakup kode limbah ${j.kode_limbah}`);
        }
        await pastikanSaldo(conn, { tpsId: x.tps_id, jenisId: x.jenis_id, tanggal: b.tanggal_angkut, delta: -x.berat_kg, label: `${j.kode_limbah} ${j.nama}` });
      }
      const r = await query(
        'INSERT INTO limbah_manifest (no_manifest, tanggal_angkut, pengangkut_id, penerima_id, no_polisi, pengemudi, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [b.no_manifest, b.tanggal_angkut, b.pengangkut_id, b.penerima_id, b.no_polisi ?? null, b.pengemudi ?? null, b.catatan ?? null, req.user.id],
        conn,
      );
      for (const x of b.item) {
        await query(
          "INSERT INTO limbah_keluar (tanggal, tps_id, jenis_id, berat_kg, cara, manifest_id, jumlah_kemasan, created_by) VALUES (?, ?, ?, ?, 'DISERAHKAN', ?, ?, ?)",
          [b.tanggal_angkut, x.tps_id, x.jenis_id, kg(x.berat_kg), r.insertId, x.jumlah_kemasan ?? null, req.user.id],
          conn,
        );
      }
      await audit(req, { aksi: 'CREATE', entitas: 'limbah_manifest', entitasId: r.insertId, data: { no_manifest: b.no_manifest, item: b.item } }, conn);
      return r.insertId;
    });
    return created(res, await getManifest(id));
  },
);

router.post(
  '/manifest/:id/terima',
  kelola,
  validate({ body: z.object({ tanggal_diterima: zx.dateLalu(), berat_diterima_kg: zx.optNum(z.number().min(0).max(1_000_000)), catatan: zx.optStr(500) }) }),
  async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      const m = await queryOne('SELECT * FROM limbah_manifest WHERE id = ? FOR UPDATE', [id], conn);
      if (!m) throw NotFound('Manifes');
      if (m.status !== 'DIANGKUT') throw Conflict(`Manifes berstatus ${m.status} — tidak dapat dikonfirmasi diterima`);
      if (req.body.tanggal_diterima < String(m.tanggal_angkut).slice(0, 10)) throw BadRequest('Tanggal diterima sebelum tanggal angkut');
      await query("UPDATE limbah_manifest SET status = 'DITERIMA', tanggal_diterima = ?, berat_diterima_kg = ?, catatan = COALESCE(?, catatan) WHERE id = ?", [
        req.body.tanggal_diterima, req.body.berat_diterima_kg ?? null, req.body.catatan ?? null, id,
      ], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'limbah_manifest', entitasId: id, data: { status: 'DITERIMA', ...req.body } }, conn);
    });
    return ok(res, await getManifest(id));
  },
);

router.post('/manifest/:id/batal', kelola, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const m0 = await queryOne('SELECT id FROM limbah_manifest WHERE id = ?', [id], conn);
    if (!m0) throw NotFound('Manifes');
    const tps = await query('SELECT DISTINCT tps_id FROM limbah_keluar WHERE manifest_id = ?', [id], conn);
    if (tps.length) await lockTps(conn, tps.map((t) => t.tps_id));
    const m = await queryOne('SELECT * FROM limbah_manifest WHERE id = ? FOR UPDATE', [id], conn);
    if (m.status !== 'DIANGKUT') throw Conflict(m.status === 'DITERIMA' ? 'Manifes sudah diterima pengolah — tidak dapat dibatalkan' : 'Manifes sudah dibatalkan');
    await query("UPDATE limbah_manifest SET status = 'BATAL', alasan_batal = ? WHERE id = ?", [req.body.alasan, id], conn);
    // Limbah kembali tercatat di TPS (pengeluaran dibatalkan).
    await query('UPDATE limbah_keluar SET dibatalkan_at = NOW(), dibatalkan_by = ?, alasan_batal = ? WHERE manifest_id = ? AND dibatalkan_at IS NULL', [req.user.id, `Manifes batal: ${req.body.alasan}`.slice(0, 255), id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'limbah_manifest', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } }, conn);
  });
  return ok(res, await getManifest(id));
});

// ---- Neraca & laporan SPEED --------------------------------------------------------
router.get(
  '/neraca',
  lihat,
  validate({ query: z.object({ periode: z.string().trim().max(30).optional(), dari: zx.optDate(), sampai: zx.optDate() }) }),
  async (req, res) => {
    const q = req.validQuery;
    const p = q.periode ? periodeLaporan(q.periode) : q.dari && q.sampai ? periodeLaporan(`${q.dari}_${q.sampai}`) : null;
    if (!p) throw BadRequest('Isi periode (mis. 2026-S2) atau rentang dari–sampai yang valid');
    if ((new Date(p.sampai) - new Date(p.dari)) / 86_400_000 > 366) throw BadRequest('Rentang maksimal 1 tahun');
    return ok(res, { ...(await neraca(p.dari, p.sampai)), label: p.label });
  },
);

export default { prefix: '/limbah-b3', router };
