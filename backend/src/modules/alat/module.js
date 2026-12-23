/**
 * ASET & PEMELIHARAAN ALAT  →  /api/v1/alat   (dipasang otomatis)
 *
 *   GET    /alat?q=&unit_id=&kategori=&status=&kalibrasi=&pemeliharaan=   inventaris + status kalibrasi/pemeliharaan
 *   GET    /alat/ringkasan                         angka dashboard
 *   GET    /alat/label?ids=1,2,3                   data label QR
 *   GET    /alat/options?q=                        opsi combobox
 *   GET    /alat/:id                               detail + riwayat
 *   POST   /alat   PATCH /alat/:id   DELETE /alat/:id {alasan}  (hapus = status DIHAPUS)
 *   POST   /alat/:id/pemeliharaan                  catat preventif / uji fungsi
 *   POST   /alat/:id/kalibrasi                     catat kalibrasi (sertifikat → POST /lampiran entitas 'alat_kalibrasi')
 *   GET    /alat/perbaikan?status=                 work order
 *   POST   /alat/perbaikan                         lapor kerusakan (semua unit — izin alat.lihat)
 *   POST   /alat/perbaikan/:id/status              ubah status WO (alat.kelola)
 *   /alat/vigilans/…                               laporan KTD alat kesehatan (vigilans.routes.js)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { BATAS_SEGERA_HARI, statusKalibrasi, statusPemeliharaan, WO_TRANSISI } from './alat.service.js';
import { vigilansRouter } from './vigilans.routes.js';

// Foto alat & sertifikat kalibrasi disimpan lewat layanan lampiran generik.
registerLampiranEntitas('alat', { lihat: ['alat.lihat', 'alat.kelola'], tulis: ['alat.kelola'], tipe: ['image', 'pdf'] });
registerLampiranEntitas('alat_kalibrasi', { lihat: ['alat.lihat', 'alat.kelola'], tulis: ['alat.kelola'], tipe: ['image', 'pdf'] });

const router = Router();
router.use(requireAuth);
// Vigilans alkes / KTD alat (N2-21) — dipasang sebelum rute /:id agar /vigilans tidak terbaca sebagai id alat.
router.use('/vigilans', vigilansRouter);

const LIHAT = requirePermission('alat.lihat', 'alat.kelola');
const KELOLA = requirePermission('alat.kelola');

const alatSchema = z.object({
  kode: zx.str(30),
  nama: zx.str(150),
  kategori: z.enum(['ALKES', 'NON_MEDIS', 'IT', 'KENDARAAN', 'LAINNYA']).default('ALKES'),
  merk: zx.optStr(80),
  tipe: zx.optStr(80),
  no_seri: zx.optStr(80),
  no_izin_edar: zx.optStr(60),
  kelas_risiko: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
  unit_id: zx.optId(),
  tanggal_perolehan: zx.optDate(),
  nilai_perolehan: zx.money().default(0),
  sumber_perolehan: z.enum(['PEMBELIAN', 'HIBAH', 'KSO', 'SEWA', 'LAINNYA']).default('PEMBELIAN'),
  pemasok_id: zx.optId(),
  aset_id: zx.optId(),
  garansi_sampai: zx.optDate(),
  status: z.enum(['BAIK', 'RUSAK_RINGAN', 'RUSAK_BERAT', 'DIPERBAIKI']).default('BAIK'),
  interval_pemeliharaan_hari: zx.optNum(z.number().int().min(1).max(3650)),
  wajib_kalibrasi: zx.bool().default(false),
  interval_kalibrasi_bulan: zx.num(z.number().int().min(1).max(120)).default(12),
  catatan: zx.optStr(500),
});

/** Kolom status turunan dihitung di SQL agar bisa difilter, lalu dirapikan di JS. */
const SELECT_ALAT = `
  SELECT a.*, u.nama AS unit_nama, p.nama AS pemasok_nama,
         (SELECT k.berlaku_sampai FROM alat_kalibrasi k WHERE k.alat_id = a.id ORDER BY k.tanggal DESC, k.id DESC LIMIT 1) AS kal_berlaku,
         (SELECT k.hasil FROM alat_kalibrasi k WHERE k.alat_id = a.id ORDER BY k.tanggal DESC, k.id DESC LIMIT 1) AS kal_hasil,
         (SELECT MAX(m.tanggal) FROM alat_pemeliharaan m WHERE m.alat_id = a.id AND m.jenis = 'PREVENTIF') AS pm_terakhir,
         (SELECT COUNT(*) FROM alat_perbaikan w WHERE w.alat_id = a.id AND w.status NOT IN ('SELESAI','TIDAK_BISA_DIPERBAIKI')) AS wo_terbuka
    FROM alat a LEFT JOIN unit u ON u.id = a.unit_id LEFT JOIN pemasok p ON p.id = a.pemasok_id`;

function decorate(a, today = formatDate()) {
  const kal = statusKalibrasi(a, a.kal_berlaku ? { berlaku_sampai: a.kal_berlaku, hasil: a.kal_hasil } : null, today);
  const pm = statusPemeliharaan(a, a.pm_terakhir, today);
  return { ...a, kalibrasi: kal, pemeliharaan: pm };
}

router.get('/', LIHAT, async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { kode: 'a.kode', nama: 'a.nama' }, defaultSort: 'a.nama', defaultDir: 'ASC' });
  const where = ["a.deleted_at IS NULL", "a.status <> 'DIHAPUS'"];
  const params = [];
  if (paging.search) {
    where.push('(a.kode LIKE ? OR a.nama LIKE ? OR a.no_seri LIKE ? OR a.merk LIKE ?)');
    for (let i = 0; i < 4; i++) params.push(likeParam(paging.search));
  }
  for (const [qk, col] of [['unit_id', 'a.unit_id'], ['kategori', 'a.kategori'], ['status', 'a.status']]) {
    if (req.query[qk]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[qk]));
    }
  }
  // Filter jatuh tempo kalibrasi (≤ 30 hari / kedaluwarsa / belum pernah / TIDAK LAIK) — hanya alat wajib kalibrasi.
  // Mengikuti kalibrasi TERAKHIR (sama dengan statusKalibrasi): hasil terbaru TIDAK_LAIK tetap jatuh tempo
  // walau ada sertifikat LAIK lama yang masih berlaku.
  if (req.query.kalibrasi === 'jatuh_tempo') {
    where.push(`a.wajib_kalibrasi = 1 AND COALESCE((SELECT IF(k.hasil = 'LAIK', k.berlaku_sampai, '1970-01-01') FROM alat_kalibrasi k
                  WHERE k.alat_id = a.id ORDER BY k.tanggal DESC, k.id DESC LIMIT 1), '1970-01-01') <= DATE_ADD(CURDATE(), INTERVAL ${BATAS_SEGERA_HARI} DAY)`);
  }
  // Filter jatuh tempo pemeliharaan preventif (terlambat / ≤ 14 hari) dihitung di SQL agar paginasi & total benar
  // (logika sama dengan statusPemeliharaan: dasar = preventif terakhir, atau tanggal perolehan).
  if (req.query.pemeliharaan === 'jatuh_tempo') {
    where.push(`a.interval_pemeliharaan_hari > 0 AND (
      COALESCE((SELECT MAX(m.tanggal) FROM alat_pemeliharaan m WHERE m.alat_id = a.id AND m.jenis = 'PREVENTIF'), a.tanggal_perolehan) IS NULL
      OR DATE_ADD(COALESCE((SELECT MAX(m.tanggal) FROM alat_pemeliharaan m WHERE m.alat_id = a.id AND m.jenis = 'PREVENTIF'), a.tanggal_perolehan),
                  INTERVAL a.interval_pemeliharaan_hari DAY) <= DATE_ADD(CURDATE(), INTERVAL 14 DAY))`);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT_ALAT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM alat a ${w}`, params),
  ]);
  const today = formatDate();
  const data = rows.map((r) => decorate(r, today));
  return ok(res, data, pageMeta(paging, count.total));
});

router.get('/ringkasan', LIHAT, async (_req, res) => {
  const rows = await query(`${SELECT_ALAT} WHERE a.deleted_at IS NULL AND a.status <> 'DIHAPUS'`);
  const today = formatDate();
  const all = rows.map((r) => decorate(r, today));
  const hit = (fn) => all.filter(fn).length;
  return ok(res, {
    total: all.length,
    baik: hit((a) => a.status === 'BAIK'),
    rusak: hit((a) => ['RUSAK_RINGAN', 'RUSAK_BERAT'].includes(a.status)),
    diperbaiki: hit((a) => a.status === 'DIPERBAIKI'),
    kalibrasi_segera: hit((a) => a.kalibrasi.status === 'SEGERA'),
    kalibrasi_kedaluwarsa: hit((a) => ['KEDALUWARSA', 'BELUM', 'TIDAK_LAIK'].includes(a.kalibrasi.status)),
    pemeliharaan_jatuh_tempo: hit((a) => ['TERLAMBAT', 'SEGERA'].includes(a.pemeliharaan.status)),
    wo_terbuka: all.reduce((s, a) => s + Number(a.wo_terbuka), 0),
    nilai_perolehan: Math.round(all.reduce((s, a) => s + Number(a.nilai_perolehan), 0)),
  });
});

router.get('/label', LIHAT, async (req, res) => {
  const ids = String(req.query.ids ?? '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 200);
  if (!ids.length) throw BadRequest('Pilih minimal satu alat');
  return ok(res, await query('SELECT a.id, a.kode, a.nama, a.merk, a.no_seri, u.nama AS unit_nama FROM alat a LEFT JOIN unit u ON u.id = a.unit_id WHERE a.id IN (?) ORDER BY a.kode', [ids]));
});

/** Opsi alat untuk combobox (lapor kerusakan dari unit). */
router.get('/options', LIHAT, async (req, res) => {
  const q = likeParam(String(req.query.q ?? '').slice(0, 60));
  return ok(res, await query(
    `SELECT a.id AS value, CONCAT(a.kode, ' — ', a.nama) AS label, a.unit_id FROM alat a
      WHERE a.deleted_at IS NULL AND a.status <> 'DIHAPUS' AND (a.kode LIKE ? OR a.nama LIKE ? OR a.no_seri LIKE ?) ORDER BY a.nama LIMIT 30`,
    [q, q, q],
  ));
});

// ---- Work order (didaftarkan sebelum '/:id') ---------------------------------
router.get('/perbaikan', LIHAT, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'w.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.status) {
    where.push('w.status IN (?)');
    params.push(String(req.query.status).split(','));
  }
  if (req.query.alat_id) {
    where.push('w.alat_id = ?');
    params.push(Number(req.query.alat_id));
  }
  if (paging.search) {
    where.push('(w.no_wo LIKE ? OR a.nama LIKE ? OR a.kode LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const base = 'FROM alat_perbaikan w JOIN alat a ON a.id = w.alat_id LEFT JOIN unit u ON u.id = w.unit_pelapor_id JOIN pengguna p ON p.id = w.dilaporkan_by';
  const [rows, count] = await Promise.all([
    query(`SELECT w.*, a.kode AS alat_kode, a.nama AS alat_nama, u.nama AS unit_nama, p.nama AS pelapor_nama ${base} ${w} ORDER BY FIELD(w.prioritas,'DARURAT','TINGGI','SEDANG','RENDAH'), w.id DESC LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total ${base} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

router.post(
  '/perbaikan',
  LIHAT,
  validate({ body: z.object({ alat_id: zx.id('Alat wajib dipilih'), keluhan: zx.str(500, 'Uraian kerusakan wajib diisi'), prioritas: z.enum(['RENDAH', 'SEDANG', 'TINGGI', 'DARURAT']).default('SEDANG'), unit_pelapor_id: zx.optId() }) }),
  async (req, res) => {
    const b = req.body;
    const r = await transaction(async (conn) => {
      const a = await queryOne("SELECT id, status FROM alat WHERE id = ? AND deleted_at IS NULL AND status <> 'DIHAPUS' FOR UPDATE", [b.alat_id], conn);
      if (!a) throw NotFound('Alat');
      const no = await nextDailyNo(conn, 'WO');
      const ins = await query(
        'INSERT INTO alat_perbaikan (no_wo, alat_id, unit_pelapor_id, keluhan, prioritas, dilaporkan_by, dilaporkan_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [no, b.alat_id, b.unit_pelapor_id ?? null, b.keluhan, b.prioritas, req.user.id, formatDateTime()],
        conn,
      );
      // Alat yang dilaporkan rusak ditandai (status yang lebih buruk tidak diturunkan).
      if (a.status === 'BAIK') await query("UPDATE alat SET status = 'RUSAK_RINGAN' WHERE id = ?", [a.id], conn);
      return { id: ins.insertId, no_wo: no };
    });
    await audit(req, { aksi: 'CREATE', entitas: 'alat_perbaikan', entitasId: r.id, data: b });
    return created(res, await queryOne('SELECT * FROM alat_perbaikan WHERE id = ?', [r.id]));
  },
);

router.post(
  '/perbaikan/:id/status',
  KELOLA,
  validate({ body: z.object({ status: z.enum(['DIKERJAKAN', 'MENUNGGU_SUKU_CADANG', 'SELESAI', 'TIDAK_BISA_DIPERBAIKI']), teknisi: zx.optStr(120), tindakan: zx.optStr(500), biaya: zx.money().optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    await transaction(async (conn) => {
      const w = await queryOne('SELECT * FROM alat_perbaikan WHERE id = ? FOR UPDATE', [id], conn);
      if (!w) throw NotFound('Work order');
      if (!WO_TRANSISI[w.status].includes(b.status)) throw Conflict(`Status tidak bisa berubah dari ${w.status} ke ${b.status}`);
      if (['SELESAI', 'TIDAK_BISA_DIPERBAIKI'].includes(b.status) && !(b.tindakan ?? w.tindakan)) throw BadRequest('Uraian tindakan/hasil wajib diisi');
      const now = formatDateTime();
      const selesai = ['SELESAI', 'TIDAK_BISA_DIPERBAIKI'].includes(b.status);
      await query(
        `UPDATE alat_perbaikan SET status = ?, teknisi = COALESCE(?, teknisi), tindakan = COALESCE(?, tindakan), biaya = COALESCE(?, biaya),
                mulai_at = COALESCE(mulai_at, IF(? = 'DIKERJAKAN', ?, NULL)),
                selesai_at = IF(?, ?, selesai_at),
                downtime_menit = IF(?, TIMESTAMPDIFF(MINUTE, dilaporkan_at, ?), downtime_menit)
          WHERE id = ?`,
        [b.status, b.teknisi ?? null, b.tindakan ?? null, b.biaya ?? null, b.status, now, selesai, now, selesai, now, id],
        conn,
      );
      // Status alat mengikuti work order.
      const lain = await queryOne("SELECT COUNT(*) AS n FROM alat_perbaikan WHERE alat_id = ? AND id <> ? AND status NOT IN ('SELESAI','TIDAK_BISA_DIPERBAIKI')", [w.alat_id, id], conn);
      const statusAlat = b.status === 'TIDAK_BISA_DIPERBAIKI' ? 'RUSAK_BERAT' : b.status === 'SELESAI' ? (lain.n ? 'DIPERBAIKI' : 'BAIK') : 'DIPERBAIKI';
      await query('UPDATE alat SET status = ? WHERE id = ?', [statusAlat, w.alat_id], conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'alat_perbaikan', entitasId: id, data: b });
    return ok(res, await queryOne('SELECT * FROM alat_perbaikan WHERE id = ?', [id]));
  },
);

// ---- Inventaris alat ---------------------------------------------------------
router.get('/:id', LIHAT, async (req, res) => {
  const id = paramId(req);
  const a = await queryOne(`${SELECT_ALAT} WHERE a.id = ? AND a.deleted_at IS NULL`, [id]);
  if (!a) throw NotFound('Alat');
  const [pemeliharaan, kalibrasi, perbaikan] = await Promise.all([
    query('SELECT m.*, u.nama AS dicatat_oleh FROM alat_pemeliharaan m LEFT JOIN pengguna u ON u.id = m.created_by WHERE m.alat_id = ? ORDER BY m.tanggal DESC, m.id DESC', [id]),
    query(
      `SELECT k.*, u.nama AS dicatat_oleh,
              (SELECT l.id FROM lampiran l WHERE l.entitas = 'alat_kalibrasi' AND l.entitas_id = k.id AND l.deleted_at IS NULL ORDER BY l.id DESC LIMIT 1) AS sertifikat_id,
              (SELECT l.mime FROM lampiran l WHERE l.entitas = 'alat_kalibrasi' AND l.entitas_id = k.id AND l.deleted_at IS NULL ORDER BY l.id DESC LIMIT 1) AS sertifikat_mime
         FROM alat_kalibrasi k LEFT JOIN pengguna u ON u.id = k.created_by WHERE k.alat_id = ? ORDER BY k.tanggal DESC, k.id DESC`,
      [id],
    ),
    query('SELECT w.*, p.nama AS pelapor_nama FROM alat_perbaikan w JOIN pengguna p ON p.id = w.dilaporkan_by WHERE w.alat_id = ? ORDER BY w.id DESC', [id]),
  ]);
  return ok(res, { ...decorate(a), riwayat: { pemeliharaan, kalibrasi, perbaikan } });
});

router.post('/', KELOLA, validate({ body: alatSchema }), async (req, res) => {
  const b = req.body;
  const cols = Object.keys(b).filter((k) => b[k] !== undefined);
  const r = await query(`INSERT INTO alat (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => (typeof b[c] === 'boolean' ? (b[c] ? 1 : 0) : b[c])));
  await audit(req, { aksi: 'CREATE', entitas: 'alat', entitasId: r.insertId, data: b });
  return created(res, decorate(await queryOne(`${SELECT_ALAT} WHERE a.id = ?`, [r.insertId])));
});

router.patch('/:id', KELOLA, validate({ body: partialUpdate(alatSchema) }), async (req, res) => {
  const id = paramId(req);
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (entries.length) {
    const r = await query(
      `UPDATE alat SET ${entries.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ? AND deleted_at IS NULL`,
      [...entries.map(([, v]) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)), id],
    );
    if (!r.affectedRows) throw NotFound('Alat');
    await audit(req, { aksi: 'UPDATE', entitas: 'alat', entitasId: id, data: req.body });
  }
  return ok(res, decorate(await queryOne(`${SELECT_ALAT} WHERE a.id = ?`, [id])));
});

/** Penghapusan aset = status DIHAPUS + alasan (riwayat tetap tersimpan). */
router.delete('/:id', KELOLA, async (req, res) => {
  const id = paramId(req);
  const alasan = String(req.body?.alasan ?? '').trim();
  if (alasan.length < 3) throw BadRequest('Alasan penghapusan aset wajib diisi');
  const r = await query("UPDATE alat SET status = 'DIHAPUS', catatan = CONCAT(COALESCE(catatan,''), ' [Dihapus: ', ?, ']') WHERE id = ? AND deleted_at IS NULL AND status <> 'DIHAPUS'", [alasan.slice(0, 200), id]);
  if (!r.affectedRows) throw NotFound('Alat');
  await audit(req, { aksi: 'DELETE', entitas: 'alat', entitasId: id, data: { alasan } });
  return ok(res, { id });
});

router.post(
  '/:id/pemeliharaan',
  KELOLA,
  validate({ body: z.object({ jenis: z.enum(['PREVENTIF', 'UJI_FUNGSI']), tanggal: zx.date(), pelaksana: zx.str(120), hasil: z.enum(['BAIK', 'PERLU_PERBAIKAN']), catatan: zx.optStr(500) }) }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    if (b.tanggal > formatDate()) throw BadRequest('Tanggal pemeliharaan tidak boleh di masa depan');
    const a = await queryOne("SELECT id FROM alat WHERE id = ? AND deleted_at IS NULL AND status <> 'DIHAPUS'", [id]);
    if (!a) throw NotFound('Alat');
    const r = await query('INSERT INTO alat_pemeliharaan (alat_id, jenis, tanggal, pelaksana, hasil, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, b.jenis, b.tanggal, b.pelaksana, b.hasil, b.catatan ?? null, req.user.id]);
    await audit(req, { aksi: 'CREATE', entitas: 'alat_pemeliharaan', entitasId: r.insertId, data: { alat_id: id, ...b } });
    return created(res, { id: r.insertId });
  },
);

router.post(
  '/:id/kalibrasi',
  KELOLA,
  validate({
    body: z
      .object({ tanggal: zx.date(), lembaga: zx.str(150), no_sertifikat: zx.optStr(80), berlaku_sampai: zx.date(), hasil: z.enum(['LAIK', 'TIDAK_LAIK']), biaya: zx.money().default(0), catatan: zx.optStr(500) })
      .refine((d) => d.berlaku_sampai >= d.tanggal, { path: ['berlaku_sampai'], message: 'Masa berlaku harus setelah tanggal kalibrasi' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    if (b.tanggal > formatDate()) throw BadRequest('Tanggal kalibrasi tidak boleh di masa depan');
    const a = await queryOne("SELECT id FROM alat WHERE id = ? AND deleted_at IS NULL AND status <> 'DIHAPUS'", [id]);
    if (!a) throw NotFound('Alat');
    const r = await query(
      'INSERT INTO alat_kalibrasi (alat_id, tanggal, lembaga, no_sertifikat, berlaku_sampai, hasil, biaya, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, b.tanggal, b.lembaga, b.no_sertifikat ?? null, b.berlaku_sampai, b.hasil, b.biaya, b.catatan ?? null, req.user.id],
    );
    await audit(req, { aksi: 'CREATE', entitas: 'alat_kalibrasi', entitasId: r.insertId, data: { alat_id: id, ...b } });
    return created(res, { id: r.insertId });
  },
);

export default { prefix: '/alat', router };
