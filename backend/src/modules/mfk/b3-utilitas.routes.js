/**
 * BAHAN B3 & MSDS  +  UTILITAS RS   (/api/v1/mfk/b3 …, /api/v1/mfk/utilitas …)
 * Dasar: Permenkes 66/2016 lampiran — pengelolaan B3 aspek K3 (inventarisasi, label, Lembar Data
 * Keselamatan/MSDS selalu tersedia & terbaru, sarana keselamatan), pengelolaan prasarana/utilitas
 * (listrik, air, genset, gas medis, dll. diperiksa, diuji & dipelihara berkala serta terdokumentasi).
 *
 * B3
 *   CRUD /b3/bahan                         master bahan B3 + piktogram GHS (MSDS: lampiran entitas b3_bahan)
 *   GET  /b3/inventaris?unit_id=&bahan_id= · POST /b3/inventaris · PATCH /b3/inventaris/:id · DELETE /b3/inventaris/:id
 *   GET  /b3/ringkasan                     bahan tanpa MSDS / MSDS > 5 tahun, inventaris lewat batas / belum dicek
 * UTILITAS
 *   GET  /utilitas/parameter               parameter & rentang normal per sistem
 *   CRUD /utilitas/jadwal                  jadwal inspeksi/uji berkala   ·  GET /utilitas/jadwal-status
 *   GET  /utilitas/log?sistem=&hasil=&dari=&sampai=&page=  ·  POST /utilitas/log
 *   GET  /utilitas/ringkasan               jadwal terlambat, abnormal 7 hari, gangguan 30 hari, uji beban genset terakhir
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { PARAMETER_UTILITAS, SISTEM_UTILITAS, evaluasiParameter, hariAntara, statusJadwal } from './mfk.rules.js';

export const b3UtilitasRouter = Router();

// =============================================================================== B3
registerLampiranEntitas('b3_bahan', { lihat: ['b3.lihat', 'b3.inventaris', 'b3.kelola'], tulis: ['b3.kelola'], tipe: ['pdf', 'image'] });
const B3_LIHAT = ['b3.lihat', 'b3.inventaris', 'b3.kelola'];
/** MSDS dianggap perlu ditinjau ulang bila revisi > 5 tahun. */
const MSDS_MAKS_TAHUN = 5;
const GHS = ['MUDAH_MELEDAK', 'MUDAH_MENYALA', 'OKSIDATOR', 'GAS_BERTEKANAN', 'KOROSIF', 'TOKSIK_AKUT', 'IRITAN', 'BAHAYA_KESEHATAN', 'BAHAYA_LINGKUNGAN'];

const statusMsds = (row) => {
  const berkas = Number(row.msds_berkas ?? 0);
  if (!berkas) return 'TIDAK_ADA';
  if (!row.msds_tanggal) return 'TANPA_TANGGAL';
  return hariAntara(row.msds_tanggal, formatDate()) > MSDS_MAKS_TAHUN * 365 ? 'PERLU_TINJAU' : 'ADA';
};

b3UtilitasRouter.use(
  '/b3/bahan',
  createCrudRouter({
    table: 'b3_bahan',
    label: 'Bahan B3',
    schema: z.object({
      nama: zx.str(150),
      nama_dagang: zx.optStr(150),
      no_cas: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^\d{2,7}-\d{2}-\d$/, 'Format CAS, mis. 7647-01-0').nullable().optional()),
      produsen: zx.optStr(150),
      ghs: z.array(z.enum(GHS)).min(1, 'Pilih minimal satu piktogram bahaya GHS').max(GHS.length),
      kata_sinyal: z.enum(['BAHAYA', 'PERINGATAN', 'TIDAK_ADA']).default('PERINGATAN'),
      msds_tanggal: zx.optDate(),
      apd: zx.optStr(255),
      penyimpanan: zx.optStr(255),
      penanganan_tumpahan: zx.optStr(5000),
      pertolongan_pertama: zx.optStr(5000),
      aktif: zx.bool().default(true),
    }),
    columns: "t.*, (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'b3_bahan' AND l.entitas_id = t.id AND l.deleted_at IS NULL) AS msds_berkas",
    searchable: ['t.nama', 't.nama_dagang', 't.no_cas'],
    sortable: { nama: 't.nama' },
    defaultSort: 't.nama ASC',
    filters: { aktif: 't.aktif' },
    permission: 'b3.kelola',
    lihat: B3_LIHAT,
    beforeSave: (d) => {
      if (Array.isArray(d.ghs)) d.ghs = [...new Set(d.ghs)].join(',');
      if (d.msds_tanggal && d.msds_tanggal > formatDate()) throw BadRequest('Tanggal revisi MSDS tidak boleh melebihi hari ini');
      return d;
    },
    redact: (row) => ({ ...row, msds_status: statusMsds(row) }),
    beforeDelete: async (id) => {
      const r = await queryOne('SELECT COUNT(*) AS n FROM b3_inventaris WHERE bahan_id = ? AND deleted_at IS NULL', [id]);
      if (Number(r.n)) throw Conflict('Bahan masih tercatat di inventaris unit — hapus inventarisnya dulu atau nonaktifkan');
    },
  }),
);

const bolehUnit = (req, unitId) => {
  if (hasPermission(req.user.izin, 'b3.kelola')) return;
  const unitIds = Array.isArray(req.user.unitIds) ? req.user.unitIds.map(Number) : [];
  if (unitIds.length && !unitIds.includes(Number(unitId))) throw Forbidden('Anda hanya dapat mengubah inventaris B3 unit Anda');
};

const SELECT_INV = `SELECT i.*, b.nama AS bahan_nama, b.ghs, b.kata_sinyal, b.msds_tanggal, u.nama AS unit_nama,
       (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'b3_bahan' AND l.entitas_id = b.id AND l.deleted_at IS NULL) AS msds_berkas
  FROM b3_inventaris i JOIN b3_bahan b ON b.id = i.bahan_id JOIN unit u ON u.id = i.unit_id`;
const rapikanInv = (r) => ({ ...r, msds_status: statusMsds(r), melebihi_batas: r.jumlah_maks != null && Number(r.jumlah) > Number(r.jumlah_maks), umur_cek_hari: hariAntara(r.tanggal_cek, formatDate()) });

b3UtilitasRouter.get('/b3/inventaris', requirePermission(...B3_LIHAT), validate({ query: z.object({ unit_id: zx.optId(), bahan_id: zx.optId() }) }), async (req, res) => {
  const { unit_id, bahan_id } = req.validQuery;
  const where = ['i.deleted_at IS NULL'];
  const params = [];
  if (unit_id) {
    where.push('i.unit_id = ?');
    params.push(unit_id);
  }
  if (bahan_id) {
    where.push('i.bahan_id = ?');
    params.push(bahan_id);
  }
  const rows = await query(`${SELECT_INV} WHERE ${where.join(' AND ')} ORDER BY u.nama, b.nama LIMIT 1000`, params);
  return ok(res, rows.map(rapikanInv));
});

const invSchema = z
  .object({
    bahan_id: zx.id('Bahan B3 wajib dipilih'),
    unit_id: zx.id('Unit wajib dipilih'),
    lokasi_simpan: z.preprocess((v) => (v == null ? '' : v), z.string().trim().max(150)),
    jumlah: zx.num(z.number().min(0, 'Tidak boleh negatif').max(10_000_000)),
    satuan: zx.str(20, 'Satuan wajib diisi'),
    jumlah_maks: zx.optNum(z.number().positive('Harus > 0').max(10_000_000)),
    tanggal_cek: zx.dateLalu(),
    catatan: zx.optStr(255),
  });

b3UtilitasRouter.post('/b3/inventaris', requirePermission('b3.inventaris', 'b3.kelola'), validate({ body: invSchema }), async (req, res) => {
  const b = req.body;
  bolehUnit(req, b.unit_id);
  const bahan = await queryOne('SELECT id, aktif FROM b3_bahan WHERE id = ? AND deleted_at IS NULL', [b.bahan_id]);
  if (!bahan || !bahan.aktif) throw NotFound('Bahan B3');
  if (!(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id]))) throw NotFound('Unit');
  const id = await transaction(async (conn) => {
    const ada = await queryOne('SELECT id FROM b3_inventaris WHERE bahan_id = ? AND unit_id = ? AND lokasi_simpan = ? AND deleted_at IS NULL FOR UPDATE', [b.bahan_id, b.unit_id, b.lokasi_simpan], conn);
    if (ada) throw Conflict('Bahan ini sudah tercatat di unit & lokasi yang sama — perbarui jumlahnya');
    const r = await query(
      'INSERT INTO b3_inventaris (bahan_id, unit_id, lokasi_simpan, jumlah, satuan, jumlah_maks, tanggal_cek, catatan, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [b.bahan_id, b.unit_id, b.lokasi_simpan, b.jumlah, b.satuan, b.jumlah_maks ?? null, b.tanggal_cek, b.catatan ?? null, req.user.id],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'b3_inventaris', entitasId: r.insertId, data: b }, conn);
    return r.insertId;
  });
  return created(res, rapikanInv(await queryOne(`${SELECT_INV} WHERE i.id = ?`, [id])));
});

b3UtilitasRouter.patch('/b3/inventaris/:id', requirePermission('b3.inventaris', 'b3.kelola'), validate({ body: partialUpdate(invSchema.omit({ bahan_id: true, unit_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM b3_inventaris WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Inventaris B3');
  bolehUnit(req, row.unit_id);
  const b = req.body;
  if (b.lokasi_simpan !== undefined && b.lokasi_simpan !== row.lokasi_simpan) {
    const dup = await queryOne('SELECT id FROM b3_inventaris WHERE bahan_id = ? AND unit_id = ? AND lokasi_simpan = ? AND deleted_at IS NULL AND id <> ?', [row.bahan_id, row.unit_id, b.lokasi_simpan, id]);
    if (dup) throw Conflict('Bahan ini sudah tercatat di lokasi tersebut');
  }
  const entries = Object.entries(b).filter(([, v]) => v !== undefined);
  if (entries.length) await query(`UPDATE b3_inventaris SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...entries.map(([, v]) => v), req.user.id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'b3_inventaris', entitasId: id, data: b });
  return ok(res, rapikanInv(await queryOne(`${SELECT_INV} WHERE i.id = ?`, [id])));
});

b3UtilitasRouter.delete('/b3/inventaris/:id', requirePermission('b3.inventaris', 'b3.kelola'), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT unit_id FROM b3_inventaris WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Inventaris B3');
  bolehUnit(req, row.unit_id);
  await query('UPDATE b3_inventaris SET deleted_at = NOW(), updated_by = ? WHERE id = ?', [req.user.id, id]);
  await audit(req, { aksi: 'DELETE', entitas: 'b3_inventaris', entitasId: id });
  return ok(res, { id });
});

export async function ringkasanB3() {
  const bahan = await query(
    `SELECT t.id, t.nama, t.msds_tanggal, (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'b3_bahan' AND l.entitas_id = t.id AND l.deleted_at IS NULL) AS msds_berkas
       FROM b3_bahan t WHERE t.deleted_at IS NULL AND t.aktif = 1`,
  );
  const inv = (await query(`${SELECT_INV} WHERE i.deleted_at IS NULL`)).map(rapikanInv);
  const msds = bahan.map((b) => ({ ...b, msds_status: statusMsds(b) })).filter((b) => b.msds_status !== 'ADA');
  return {
    bahan_aktif: bahan.length,
    inventaris: inv.length,
    unit: new Set(inv.map((i) => i.unit_id)).size,
    msds_bermasalah: msds,
    melebihi_batas: inv.filter((i) => i.melebihi_batas),
    belum_dicek: inv.filter((i) => i.umur_cek_hari > 180),
  };
}
b3UtilitasRouter.get('/b3/ringkasan', requirePermission(...B3_LIHAT), async (_req, res) => ok(res, await ringkasanB3()));

// ========================================================================= UTILITAS
const UTL_LIHAT = ['utilitas.lihat', 'utilitas.catat', 'utilitas.kelola'];
const KEGIATAN = ['INSPEKSI', 'PEMBACAAN', 'UJI_FUNGSI', 'UJI_BEBAN', 'UJI_KUALITAS', 'PEMELIHARAAN'];

b3UtilitasRouter.get('/utilitas/parameter', requirePermission(...UTL_LIHAT), (_req, res) => ok(res, PARAMETER_UTILITAS));

b3UtilitasRouter.use(
  '/utilitas/jadwal',
  createCrudRouter({
    table: 'utilitas_jadwal',
    label: 'Jadwal inspeksi utilitas',
    schema: z.object({
      sistem: z.enum(SISTEM_UTILITAS),
      kegiatan: z.enum(KEGIATAN),
      nama: zx.str(150),
      lokasi: zx.optStr(150),
      interval_hari: zx.num(z.number().int().min(1, 'Minimal 1 hari').max(1825, 'Maksimal 5 tahun')),
      mulai: zx.date('Tanggal jatuh tempo pertama wajib diisi'),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.nama', 't.lokasi'],
    sortable: { nama: 't.nama', sistem: 't.sistem' },
    defaultSort: 't.sistem ASC',
    filters: { sistem: 't.sistem', aktif: 't.aktif' },
    permission: 'utilitas.kelola',
    lihat: UTL_LIHAT,
    beforeDelete: async (id) => {
      const r = await queryOne('SELECT COUNT(*) AS n FROM utilitas_log WHERE jadwal_id = ?', [id]);
      if (Number(r.n)) throw Conflict('Jadwal sudah memiliki catatan pelaksanaan — nonaktifkan saja');
    },
  }),
);

export async function statusSemuaJadwal() {
  const rows = await query(
    `SELECT j.*, (SELECT MAX(DATE(l.waktu)) FROM utilitas_log l WHERE l.jadwal_id = j.id) AS terakhir,
            (SELECT l.hasil FROM utilitas_log l WHERE l.jadwal_id = j.id ORDER BY l.waktu DESC, l.id DESC LIMIT 1) AS hasil_terakhir
       FROM utilitas_jadwal j WHERE j.deleted_at IS NULL AND j.aktif = 1 ORDER BY j.sistem, j.nama`,
  );
  const hariIni = formatDate();
  const urut = { TERLAMBAT: 0, HARI_INI: 1, SEGERA: 2, TERJADWAL: 3 };
  return rows.map((j) => ({ ...j, ...statusJadwal(j, j.terakhir, hariIni) })).sort((a, b) => urut[a.status] - urut[b.status] || a.sisa_hari - b.sisa_hari);
}
b3UtilitasRouter.get('/utilitas/jadwal-status', requirePermission(...UTL_LIHAT), async (_req, res) => ok(res, await statusSemuaJadwal()));

b3UtilitasRouter.get(
  '/utilitas/log',
  requirePermission(...UTL_LIHAT),
  validate({
    query: z.object({
      sistem: z.enum(SISTEM_UTILITAS).optional(),
      hasil: z.enum(['NORMAL', 'ABNORMAL']).optional(),
      jadwal_id: zx.optId(),
      dari: zx.optDate(),
      sampai: zx.optDate(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['1=1'];
    const params = [];
    for (const [k, col] of [['sistem', 'l.sistem'], ['hasil', 'l.hasil'], ['jadwal_id', 'l.jadwal_id']]) {
      if (q[k]) {
        where.push(`${col} = ?`);
        params.push(q[k]);
      }
    }
    if (q.dari) {
      where.push('l.waktu >= ?');
      params.push(`${q.dari} 00:00:00`);
    }
    if (q.sampai) {
      where.push('l.waktu <= ?');
      params.push(`${q.sampai} 23:59:59`);
    }
    const w = where.join(' AND ');
    const [rows, total] = await Promise.all([
      query(
        `SELECT l.*, j.nama AS jadwal_nama, u.nama AS dicatat_oleh FROM utilitas_log l LEFT JOIN utilitas_jadwal j ON j.id = l.jadwal_id LEFT JOIN pengguna u ON u.id = l.created_by
          WHERE ${w} ORDER BY l.waktu DESC, l.id DESC LIMIT ? OFFSET ?`,
        [...params, q.limit, (q.page - 1) * q.limit],
      ),
      queryOne(`SELECT COUNT(*) AS n FROM utilitas_log l WHERE ${w}`, params),
    ]);
    return ok(res, rows, { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
  },
);

b3UtilitasRouter.post(
  '/utilitas/log',
  requirePermission('utilitas.catat', 'utilitas.kelola'),
  validate({
    body: z
      .object({
        jadwal_id: zx.optId(),
        sistem: z.enum(SISTEM_UTILITAS, { error: 'Pilih sistem utilitas' }),
        kegiatan: z.enum([...KEGIATAN, 'GANGGUAN'], { error: 'Pilih jenis kegiatan' }),
        waktu: zx.datetimeLalu('Waktu wajib diisi'),
        lokasi: zx.optStr(150),
        parameter: z.record(z.string().max(40), zx.num(z.number())).default({}),
        hasil: z.enum(['NORMAL', 'ABNORMAL']).optional(),
        durasi_menit: zx.optNum(z.number().int().min(0).max(60 * 24 * 30)),
        uraian: zx.optStr(500),
        tindak_lanjut: zx.optStr(500),
        petugas: zx.optStr(100),
      })
      .refine((b) => b.kegiatan !== 'GANGGUAN' || b.uraian, { path: ['uraian'], message: 'Uraikan gangguan yang terjadi' }),
  }),
  async (req, res) => {
    const b = req.body;
    if (b.jadwal_id) {
      const j = await queryOne('SELECT sistem, kegiatan, aktif FROM utilitas_jadwal WHERE id = ? AND deleted_at IS NULL', [b.jadwal_id]);
      if (!j) throw NotFound('Jadwal inspeksi');
      if (j.sistem !== b.sistem || j.kegiatan !== b.kegiatan) throw BadRequest('Sistem/kegiatan tidak sesuai jadwal yang dipilih');
    }
    const ev = evaluasiParameter(b.sistem, b.parameter);
    if (ev.galat) throw BadRequest(ev.galat);
    const hasil = ev.luar.length || b.hasil === 'ABNORMAL' || b.kegiatan === 'GANGGUAN' ? 'ABNORMAL' : 'NORMAL';
    if (hasil === 'ABNORMAL' && !b.tindak_lanjut) {
      throw BadRequest(ev.luar.length ? `Di luar rentang normal: ${ev.luar.map((x) => x.label).join(', ')} — isi tindak lanjut` : 'Isi tindak lanjut untuk hasil abnormal/gangguan');
    }
    const r = await query(
      `INSERT INTO utilitas_log (jadwal_id, sistem, kegiatan, waktu, lokasi, parameter, hasil, di_luar_rentang, durasi_menit, uraian, tindak_lanjut, petugas, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.jadwal_id ?? null, b.sistem, b.kegiatan, b.waktu, b.lokasi ?? null, JSON.stringify(b.parameter), hasil, ev.luar.length ? JSON.stringify(ev.luar) : null,
        b.durasi_menit ?? null, b.uraian ?? null, b.tindak_lanjut ?? null, b.petugas ?? req.user.nama, req.user.id],
    );
    await audit(req, { aksi: 'CREATE', entitas: 'utilitas_log', entitasId: r.insertId, data: { sistem: b.sistem, kegiatan: b.kegiatan, hasil } });
    return created(res, await queryOne('SELECT * FROM utilitas_log WHERE id = ?', [r.insertId]));
  },
);

export async function ringkasanUtilitas() {
  const [jadwal, abnormal, gangguan, genset] = await Promise.all([
    statusSemuaJadwal(),
    query("SELECT sistem, COUNT(*) AS n FROM utilitas_log WHERE hasil = 'ABNORMAL' AND waktu >= NOW() - INTERVAL 7 DAY GROUP BY sistem"),
    query("SELECT sistem, COUNT(*) AS n, COALESCE(SUM(durasi_menit), 0) AS menit FROM utilitas_log WHERE kegiatan = 'GANGGUAN' AND waktu >= NOW() - INTERVAL 30 DAY GROUP BY sistem"),
    queryOne("SELECT waktu, hasil, parameter FROM utilitas_log WHERE sistem = 'GENSET' AND kegiatan = 'UJI_BEBAN' ORDER BY waktu DESC LIMIT 1"),
  ]);
  return {
    jadwal_terlambat: jadwal.filter((j) => j.status === 'TERLAMBAT'),
    jadwal_hari_ini: jadwal.filter((j) => j.status === 'HARI_INI'),
    abnormal_7_hari: abnormal.map((r) => ({ sistem: r.sistem, n: Number(r.n) })),
    gangguan_30_hari: gangguan.map((r) => ({ sistem: r.sistem, n: Number(r.n), menit: Number(r.menit) })),
    uji_beban_genset_terakhir: genset ?? null,
  };
}
b3UtilitasRouter.get('/utilitas/ringkasan', requirePermission(...UTL_LIHAT), async (_req, res) => ok(res, await ringkasanUtilitas()));
