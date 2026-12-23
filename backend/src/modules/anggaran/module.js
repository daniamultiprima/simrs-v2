/**
 * ANGGARAN / RKAP / RBA PER PUSAT BIAYA (N3-20) — /api/v1/anggaran
 *
 *   GET    /?tahun=                         daftar versi anggaran
 *   GET    /pengaturan · PUT /pengaturan    mode PERINGATAN|BLOKIR, ambang peringatan %, blokir tanpa anggaran (anggaran.setujui)
 *   POST   /cek { tanggal, baris:[{ akun_id, unit_id?, nilai }] }   pratinjau peringatan pengeluaran (form kas/utang/jurnal)
 *   POST   /                                 buat anggaran DRAFT { tahun, jenis, nama, ambang_batas_persen?, catatan? }
 *   GET    /:id · PATCH /:id · DELETE /:id   (ubah/hapus hanya DRAFT/DITOLAK)
 *   POST   /:id/baris · PATCH /:id/baris/:bid · DELETE /:id/baris/:bid
 *   POST   /:id/isi-realisasi { tahun_sumber, kenaikan_persen, timpa }   susun dari realisasi tahun lalu (pola bulanan)
 *   POST   /:id/ajukan · /verifikasi · /setujui · /tolak { catatan }    persetujuan berjenjang
 *   POST   /:id/revisi { alasan }            versi baru dari anggaran DISETUJUI
 *   GET    /:id/realisasi?sampai=           realisasi otomatis dari jurnal, % serapan, status per baris
 *   GET    /:id/rba                          format RBA (ringkasan & rincian per pos LRA, perkiraan harga, ambang batas, perkiraan maju)
 *   POST   /:id/pergeseran { dari_baris_id, ke_baris_id, bulan, nilai, alasan }
 *   POST   /pergeseran/:pid/setujui · /pergeseran/:pid/tolak { catatan }
 * Pemisahan tugas: pembuat ≠ verifikator ≠ penyetuju; pengaju pergeseran ≠ penyetuju.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { toSen, fromSen } from '../akuntansi/money.js';
import { petaEfektif, getBentuk } from '../blu/sap.peta.js';
import { KELOMPOK, LABEL_KELOMPOK } from '../blu/sap.pos.js';
import * as svc from './anggaran.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('anggaran.lihat', 'anggaran.susun', 'anggaran.verifikasi', 'anggaran.setujui');
const SUSUN = requirePermission('anggaran.susun');
const DAPAT_UBAH = ['DRAFT', 'DITOLAK'];

const galat = (field, pesan) => new AppError(422, 'VALIDATION_ERROR', pesan, { [field]: pesan });

async function catatRiwayat(conn, anggaranId, aksi, dari, ke, catatan, userId) {
  await query('INSERT INTO anggaran_riwayat (anggaran_id, aksi, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?, ?)', [anggaranId, aksi, dari, ke, catatan ? String(catatan).slice(0, 500) : null, userId], conn);
}

/** Kunci anggaran FOR UPDATE & pastikan status termasuk `boleh`. */
async function kunci(conn, id, boleh) {
  const g = await queryOne('SELECT * FROM anggaran WHERE id = ? FOR UPDATE', [id], conn);
  if (!g) throw NotFound('Anggaran');
  if (boleh && !boleh.includes(g.status)) throw Conflict(`Anggaran berstatus ${g.status}`);
  return g;
}

/** Pengguna terbatas unit (mis. kepala ruangan) hanya melihat baris pusat biayanya, kecuali pemegang izin verifikasi/setujui. */
const unitTerbatas = (user) => (isUnitRestricted(user) && !hasPermission(user.izin, 'anggaran.verifikasi') && !hasPermission(user.izin, 'anggaran.setujui') ? user.unitIds.map(Number) : null);

// ---------------------------------------------------------------------------
router.get('/', LIHAT, async (req, res) => {
  const tahun = Number(req.query.tahun);
  const pakaiTahun = Number.isInteger(tahun) && tahun >= 2000 && tahun <= 2100;
  const rows = await query(
    `SELECT g.id, g.tahun, g.versi, g.jenis, g.nama, g.status, g.ambang_batas_persen, g.dasar_id, g.created_at, g.disetujui_at, u.nama AS dibuat_nama,
            (SELECT COUNT(*) FROM anggaran_baris b WHERE b.anggaran_id = g.id) AS jumlah_baris,
            (SELECT COALESCE(SUM(b.total),0) FROM anggaran_baris b JOIN akun a ON a.id = b.akun_id WHERE b.anggaran_id = g.id AND a.tipe = 'PENDAPATAN') AS total_pendapatan,
            (SELECT COALESCE(SUM(b.total),0) FROM anggaran_baris b JOIN akun a ON a.id = b.akun_id WHERE b.anggaran_id = g.id AND a.tipe <> 'PENDAPATAN') AS total_belanja
       FROM anggaran g LEFT JOIN pengguna u ON u.id = g.dibuat_oleh ${pakaiTahun ? 'WHERE g.tahun = ?' : ''}
      ORDER BY g.tahun DESC, g.versi DESC LIMIT 200`,
    pakaiTahun ? [tahun] : [],
  );
  return ok(res, rows);
});

// ---- Pengaturan ------------------------------------------------------------
const pengaturanSchema = z.object({
  mode: z.enum(['PERINGATAN', 'BLOKIR']),
  ambang_peringatan_persen: zx.num(z.number().min(1, 'Minimal 1').max(100, 'Maksimal 100')),
  blokir_tanpa_anggaran: zx.bool().default(false),
}).strict();

router.get('/pengaturan', LIHAT, async (_req, res) => ok(res, { ...(await svc.getPengaturan()), bentuk: (await getBentuk()).bentuk }));

router.put('/pengaturan', requirePermission('anggaran.setujui', 'akuntansi.master'), validate({ body: pengaturanSchema }), async (req, res) => {
  await query("INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES ('anggaran', ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)", [JSON.stringify(req.body), req.user.id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'akuntansi_pengaturan', entitasId: 'anggaran', data: req.body });
  return ok(res, req.body);
});

// ---- Pratinjau peringatan ----------------------------------------------------
const cekSchema = z.object({
  tanggal: zx.date(),
  baris: z.array(z.object({ akun_id: zx.id('Akun wajib dipilih'), unit_id: zx.optId(), nilai: zx.num(z.number().min(0).max(999_999_999_999)) }).strict()).min(1).max(200),
}).strict();

router.post('/cek', requirePermission('anggaran.lihat', 'anggaran.susun', 'kasbank.kelola', 'hutang.kelola', 'akuntansi.jurnal', 'akuntansi.setujui'), validate({ body: cekSchema }), async (req, res) => {
  const lines = req.body.baris.map((b) => ({ akunId: b.akun_id, unitId: b.unit_id ?? null, debit: toSen(b.nilai), kredit: 0 }));
  const r = await svc.cekAnggaran(null, { tanggal: req.body.tanggal, lines });
  return ok(res, r);
});

// ---- Header ----------------------------------------------------------------
const headerSchema = z.object({
  tahun: zx.num(z.number().int().min(2000, 'Tahun 2000–2100').max(2100, 'Tahun 2000–2100')),
  jenis: z.enum(['RKAP', 'RBA']).default('RKAP'),
  nama: zx.str(150, 'Nama anggaran wajib diisi'),
  ambang_batas_persen: zx.optNum(z.number().min(0, 'Minimal 0').max(100, 'Maksimal 100')),
  catatan: zx.optStr(500),
}).strict();

router.post('/', SUSUN, validate({ body: headerSchema }), async (req, res) => {
  const b = req.body;
  if (b.jenis === 'RKAP' && b.ambang_batas_persen != null) throw galat('ambang_batas_persen', 'Ambang batas hanya untuk RBA BLU/BLUD');
  const id = await transaction(async (conn) => {
    const rows = await query('SELECT id, versi, status FROM anggaran WHERE tahun = ? FOR UPDATE', [b.tahun], conn);
    if (rows.some((r) => r.status === 'DISETUJUI')) throw Conflict(`Anggaran ${b.tahun} sudah disahkan — gunakan Revisi untuk menyusun versi baru`);
    if (rows.some((r) => ['DRAFT', 'DIAJUKAN', 'DIVERIFIKASI', 'DITOLAK'].includes(r.status))) throw Conflict(`Masih ada anggaran ${b.tahun} yang sedang disusun/diproses`);
    const versi = rows.reduce((m, r) => Math.max(m, r.versi), 0) + 1;
    const r = await query('INSERT INTO anggaran (tahun, versi, jenis, nama, ambang_batas_persen, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)', [b.tahun, versi, b.jenis, b.nama, b.ambang_batas_persen ?? null, b.catatan ?? null, req.user.id], conn);
    await catatRiwayat(conn, r.insertId, 'BUAT', null, 'DRAFT', null, req.user.id);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'anggaran', entitasId: id, data: b });
  return created(res, await svc.detail(id));
});

router.get('/:id', LIHAT, async (req, res) => {
  const d = await svc.detail(paramId(req));
  const unit = unitTerbatas(req.user);
  if (unit) d.baris = d.baris.filter((b) => b.unit_id != null && unit.includes(Number(b.unit_id)));
  return ok(res, d);
});

router.patch('/:id', SUSUN, validate({ body: partialUpdate(headerSchema.omit({ tahun: true })) }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const g = await kunci(conn, id, DAPAT_UBAH);
    const jenis = req.body.jenis ?? g.jenis;
    const ambang = req.body.ambang_batas_persen !== undefined ? req.body.ambang_batas_persen : g.ambang_batas_persen;
    if (jenis === 'RKAP' && ambang != null) throw galat('ambang_batas_persen', 'Ambang batas hanya untuk RBA BLU/BLUD');
    const kolom = ['jenis', 'nama', 'ambang_batas_persen', 'catatan'].filter((k) => req.body[k] !== undefined);
    if (kolom.length) await query(`UPDATE anggaran SET ${kolom.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kolom.map((k) => req.body[k]), id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran', entitasId: id, data: req.body });
  return ok(res, await svc.detail(id));
});

router.delete('/:id', SUSUN, async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const g = await kunci(conn, id, DAPAT_UBAH);
    if (g.dibuat_oleh !== req.user.id && !hasPermission(req.user.izin, 'anggaran.setujui')) throw Forbidden('Hanya penyusun yang dapat menghapus draf anggaran');
    await query('DELETE FROM anggaran WHERE id = ?', [id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'anggaran', entitasId: id });
  return ok(res, { id });
});

// ---- Baris -----------------------------------------------------------------
const nilaiBulan = z.array(zx.num(z.number().min(0, 'Tidak boleh negatif').max(999_999_999_999))).length(12, 'Harus 12 bulan');
const barisSchema = z.object({
  akun_id: zx.id('Akun wajib dipilih'),
  unit_id: zx.optId(),
  uraian: zx.optStr(255),
  volume: zx.optNum(z.number().min(0).max(999_999_999)),
  satuan: zx.optStr(30),
  harga_satuan: zx.optNum(z.number().min(0).max(999_999_999_999)),
  total: zx.optNum(z.number().min(0, 'Tidak boleh negatif').max(999_999_999_999)),
  bulan: nilaiBulan.optional(),
  prakiraan_maju: zx.optNum(z.number().min(0).max(999_999_999_999)),
}).strict();

/** Nilai 12 bulan dari isian: `bulan` eksplisit, atau `total` dibagi rata, atau volume × harga satuan dibagi rata. */
function nilaiDariIsian(b) {
  if (b.bulan) return b.bulan.map((v) => fromSen(toSen(v)));
  let total = b.total;
  if (total == null && b.volume != null && b.harga_satuan != null) total = fromSen(Math.round(b.volume * toSen(b.harga_satuan)));
  if (total == null) throw galat('total', 'Isi total, rincian 12 bulan, atau volume × harga satuan');
  return svc.bagiRata(total);
}

async function validasiAkunUnit(conn, akunId, unitId) {
  const a = await queryOne('SELECT id, kode, tipe, kategori, saldo_normal, is_header, aktif FROM akun WHERE id = ?', [akunId], conn);
  if (!svc.akunBolehAnggaran(a)) throw galat('akun_id', 'Pilih akun rinci pendapatan, beban, atau aset tetap (belanja modal)');
  if (!a.aktif) throw galat('akun_id', `Akun ${a.kode} tidak aktif`);
  if (unitId && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [unitId], conn))) throw galat('unit_id', 'Unit tidak ditemukan');
}

router.post('/:id/baris', SUSUN, validate({ body: barisSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const nilai = nilaiDariIsian(b);
  const bid = await transaction(async (conn) => {
    await kunci(conn, id, DAPAT_UBAH);
    await validasiAkunUnit(conn, b.akun_id, b.unit_id);
    if (await queryOne('SELECT id FROM anggaran_baris WHERE anggaran_id = ? AND akun_id = ? AND unit_kunci = ?', [id, b.akun_id, b.unit_id ?? 0], conn)) {
      throw new AppError(409, 'DUPLICATE', 'Akun & pusat biaya ini sudah ada di anggaran — ubah barisnya', { akun_id: 'Sudah ada' });
    }
    const r = await query(
      `INSERT INTO anggaran_baris (anggaran_id, akun_id, unit_id, uraian, volume, satuan, harga_satuan, prakiraan_maju, ${svc.BULAN.join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${svc.BULAN.map(() => '?').join(', ')})`,
      [id, b.akun_id, b.unit_id ?? null, b.uraian ?? null, b.volume ?? null, b.satuan ?? null, b.harga_satuan ?? null, b.prakiraan_maju ?? null, ...nilai],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'anggaran_baris', entitasId: bid, data: { anggaran_id: id, ...b } });
  return created(res, await svc.detail(id));
});

router.patch('/:id/baris/:bid', SUSUN, validate({ body: partialUpdate(barisSchema) }), async (req, res) => {
  const id = paramId(req);
  const bid = paramId(req, 'bid');
  const b = req.body;
  await transaction(async (conn) => {
    await kunci(conn, id, DAPAT_UBAH);
    const cur = await queryOne('SELECT * FROM anggaran_baris WHERE id = ? AND anggaran_id = ?', [bid, id], conn);
    if (!cur) throw NotFound('Baris anggaran');
    const akunId = b.akun_id ?? cur.akun_id;
    const unitId = b.unit_id !== undefined ? b.unit_id : cur.unit_id;
    if (b.akun_id !== undefined || b.unit_id !== undefined) {
      await validasiAkunUnit(conn, akunId, unitId);
      if (await queryOne('SELECT id FROM anggaran_baris WHERE anggaran_id = ? AND akun_id = ? AND unit_kunci = ? AND id <> ?', [id, akunId, unitId ?? 0, bid], conn)) throw new AppError(409, 'DUPLICATE', 'Akun & pusat biaya ini sudah ada di anggaran', { akun_id: 'Sudah ada' });
    }
    const set = { akun_id: akunId, unit_id: unitId };
    for (const k of ['uraian', 'volume', 'satuan', 'harga_satuan', 'prakiraan_maju']) if (b[k] !== undefined) set[k] = b[k];
    if (b.bulan !== undefined || b.total !== undefined || (b.volume !== undefined && b.harga_satuan !== undefined)) {
      const nilai = nilaiDariIsian({ bulan: b.bulan, total: b.total, volume: b.volume, harga_satuan: b.harga_satuan });
      svc.BULAN.forEach((k, i) => (set[k] = nilai[i]));
    }
    const kolom = Object.keys(set);
    await query(`UPDATE anggaran_baris SET ${kolom.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kolom.map((k) => set[k] ?? null), bid], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran_baris', entitasId: bid, data: b });
  return ok(res, await svc.detail(id));
});

router.delete('/:id/baris/:bid', SUSUN, async (req, res) => {
  const id = paramId(req);
  const bid = paramId(req, 'bid');
  await transaction(async (conn) => {
    await kunci(conn, id, DAPAT_UBAH);
    const r = await query('DELETE FROM anggaran_baris WHERE id = ? AND anggaran_id = ?', [bid, id], conn);
    if (!r.affectedRows) throw NotFound('Baris anggaran');
  });
  await audit(req, { aksi: 'DELETE', entitas: 'anggaran_baris', entitasId: bid, data: { anggaran_id: id } });
  return ok(res, await svc.detail(id));
});

const isiSchema = z.object({
  tahun_sumber: zx.num(z.number().int().min(2000).max(2100)),
  kenaikan_persen: zx.numOr(0, z.number().min(-100, 'Minimal -100').max(500, 'Maksimal 500')),
  timpa: zx.bool().default(false),
}).strict();

router.post('/:id/isi-realisasi', SUSUN, validate({ body: isiSchema }), async (req, res) => {
  const id = paramId(req);
  const { tahun_sumber: ts, kenaikan_persen: kp, timpa } = req.body;
  const hasil = await transaction(async (conn) => {
    const g = await kunci(conn, id, DAPAT_UBAH);
    if (ts >= g.tahun) throw galat('tahun_sumber', 'Tahun sumber harus sebelum tahun anggaran');
    const real = await svc.realisasiJurnal(ts, `${ts}-12-31`, conn);
    const per = new Map();
    for (const r of real) {
      const k = `${r.akun_id}|${r.unit_id ?? 0}`;
      const x = per.get(k) ?? { akun_id: r.akun_id, unit_id: r.unit_id, bulan: Array(12).fill(0) };
      x.bulan[r.bulan - 1] += r.nilai;
      per.set(k, x);
    }
    let tambah = 0;
    let ubah = 0;
    for (const x of per.values()) {
      const bulan = x.bulan.map((s) => Math.max(0, Math.round(s * (1 + kp / 100))));
      if (bulan.every((v) => v === 0)) continue;
      const ada = await queryOne('SELECT id FROM anggaran_baris WHERE anggaran_id = ? AND akun_id = ? AND unit_kunci = ?', [id, x.akun_id, x.unit_id ?? 0], conn);
      const nilai = bulan.map(fromSen);
      if (ada) {
        if (!timpa) continue;
        await query(`UPDATE anggaran_baris SET ${svc.BULAN.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...nilai, ada.id], conn);
        ubah++;
      } else {
        await query(`INSERT INTO anggaran_baris (anggaran_id, akun_id, unit_id, uraian, ${svc.BULAN.join(', ')}) VALUES (?, ?, ?, ?, ${svc.BULAN.map(() => '?').join(', ')})`, [id, x.akun_id, x.unit_id, `Realisasi ${ts}${kp ? ` ${kp > 0 ? '+' : ''}${kp}%` : ''}`, ...nilai], conn);
        tambah++;
      }
    }
    await catatRiwayat(conn, id, 'ISI_REALISASI', g.status, g.status, `Dari realisasi ${ts} (${kp}%): ${tambah} baris baru, ${ubah} ditimpa`, req.user.id);
    return { tambah, ubah };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran', entitasId: id, data: { isi_realisasi: req.body, ...hasil } });
  return ok(res, { ...hasil, anggaran: await svc.detail(id) });
});

// ---- Persetujuan berjenjang --------------------------------------------------
const catatanOpsional = z.object({ catatan: zx.optStr(500) }).strict();

router.post('/:id/ajukan', SUSUN, validate({ body: catatanOpsional }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const g = await kunci(conn, id, DAPAT_UBAH);
    const n = await queryOne('SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS t FROM anggaran_baris WHERE anggaran_id = ?', [id], conn);
    if (!n.n || !Number(n.t)) throw Conflict('Anggaran belum memiliki baris bernilai');
    await query("UPDATE anggaran SET status = 'DIAJUKAN', diajukan_oleh = ?, diajukan_at = NOW(), diverifikasi_oleh = NULL, diverifikasi_at = NULL, catatan_review = NULL WHERE id = ?", [req.user.id, id], conn);
    await catatRiwayat(conn, id, 'AJUKAN', g.status, 'DIAJUKAN', req.body.catatan, req.user.id);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran', entitasId: id, data: { status: 'DIAJUKAN' } });
  return ok(res, await svc.detail(id));
});

router.post('/:id/verifikasi', requirePermission('anggaran.verifikasi'), validate({ body: catatanOpsional }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const g = await kunci(conn, id, ['DIAJUKAN']);
    if (g.dibuat_oleh === req.user.id || g.diajukan_oleh === req.user.id) throw Forbidden('Verifikator harus berbeda dari penyusun/pengaju anggaran');
    await query("UPDATE anggaran SET status = 'DIVERIFIKASI', diverifikasi_oleh = ?, diverifikasi_at = NOW() WHERE id = ?", [req.user.id, id], conn);
    await catatRiwayat(conn, id, 'VERIFIKASI', 'DIAJUKAN', 'DIVERIFIKASI', req.body.catatan, req.user.id);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran', entitasId: id, data: { status: 'DIVERIFIKASI' } });
  return ok(res, await svc.detail(id));
});

router.post('/:id/setujui', requirePermission('anggaran.setujui'), validate({ body: catatanOpsional }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const g = await kunci(conn, id, ['DIVERIFIKASI']);
    if ([g.dibuat_oleh, g.diajukan_oleh, g.diverifikasi_oleh].includes(req.user.id)) throw Forbidden('Penyetuju harus berbeda dari penyusun, pengaju, dan verifikator');
    const lama = await queryOne("SELECT id FROM anggaran WHERE tahun = ? AND status = 'DISETUJUI' AND id <> ? FOR UPDATE", [g.tahun, id], conn);
    if (lama) {
      await query("UPDATE anggaran SET status = 'DIGANTI' WHERE id = ?", [lama.id], conn);
      await catatRiwayat(conn, lama.id, 'DIGANTI', 'DISETUJUI', 'DIGANTI', `Digantikan versi ${g.versi}`, req.user.id);
    }
    await query("UPDATE anggaran SET status = 'DISETUJUI', disetujui_oleh = ?, disetujui_at = NOW(), catatan_review = ? WHERE id = ?", [req.user.id, req.body.catatan ?? null, id], conn);
    await catatRiwayat(conn, id, 'SETUJUI', 'DIVERIFIKASI', 'DISETUJUI', req.body.catatan, req.user.id);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran', entitasId: id, data: { status: 'DISETUJUI' } });
  return ok(res, await svc.detail(id));
});

router.post('/:id/tolak', requirePermission('anggaran.verifikasi', 'anggaran.setujui'), validate({ body: z.object({ catatan: zx.str(500, 'Alasan penolakan wajib diisi') }).strict() }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const g = await kunci(conn, id, ['DIAJUKAN', 'DIVERIFIKASI']);
    const perlu = g.status === 'DIAJUKAN' ? 'anggaran.verifikasi' : 'anggaran.setujui';
    if (!hasPermission(req.user.izin, perlu)) throw Forbidden(`Penolakan pada tahap ${g.status} memerlukan izin ${perlu}`);
    if (g.dibuat_oleh === req.user.id || g.diajukan_oleh === req.user.id) throw Forbidden('Penyusun tidak dapat menolak anggarannya sendiri — tarik dengan mengubah draf');
    await query("UPDATE anggaran SET status = 'DITOLAK', catatan_review = ? WHERE id = ?", [req.body.catatan, id], conn);
    await catatRiwayat(conn, id, 'TOLAK', g.status, 'DITOLAK', req.body.catatan, req.user.id);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran', entitasId: id, data: { status: 'DITOLAK', catatan: req.body.catatan } });
  return ok(res, await svc.detail(id));
});

router.post('/:id/revisi', SUSUN, validate({ body: z.object({ alasan: zx.str(500, 'Alasan revisi wajib diisi').refine((v) => v.length >= 5, 'Minimal 5 karakter') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const baru = await transaction(async (conn) => {
    const g = await kunci(conn, id, ['DISETUJUI']);
    const terbuka = await queryOne("SELECT versi FROM anggaran WHERE tahun = ? AND status IN ('DRAFT','DIAJUKAN','DIVERIFIKASI','DITOLAK') FOR UPDATE", [g.tahun], conn);
    if (terbuka) throw Conflict(`Revisi versi ${terbuka.versi} untuk ${g.tahun} masih diproses`);
    const maks = await queryOne('SELECT MAX(versi) AS v FROM anggaran WHERE tahun = ?', [g.tahun], conn);
    const r = await query(
      'INSERT INTO anggaran (tahun, versi, jenis, nama, ambang_batas_persen, catatan, dasar_id, alasan_revisi, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [g.tahun, Number(maks.v) + 1, g.jenis, g.nama, g.ambang_batas_persen, g.catatan, g.id, req.body.alasan, req.user.id],
      conn,
    );
    await query(
      `INSERT INTO anggaran_baris (anggaran_id, akun_id, unit_id, uraian, volume, satuan, harga_satuan, prakiraan_maju, ${svc.BULAN.join(', ')})
       SELECT ?, akun_id, unit_id, uraian, volume, satuan, harga_satuan, prakiraan_maju, ${svc.BULAN.join(', ')} FROM anggaran_baris WHERE anggaran_id = ?`,
      [r.insertId, g.id],
      conn,
    );
    await catatRiwayat(conn, r.insertId, 'REVISI', null, 'DRAFT', `Revisi dari versi ${g.versi}: ${req.body.alasan}`, req.user.id);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'anggaran', entitasId: baru, data: { revisi_dari: id, alasan: req.body.alasan } });
  return created(res, await svc.detail(baru));
});

// ---- Realisasi & RBA ------------------------------------------------------------
router.get('/:id/realisasi', LIHAT, async (req, res) => {
  const g = await svc.detail(paramId(req));
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.sampai ?? '')) ? String(req.query.sampai) : svc.sampaiDefault(g.tahun);
  if (Number(sampai.slice(0, 4)) !== Number(g.tahun)) throw galat('sampai', `Tanggal harus di tahun anggaran ${g.tahun}`);
  const cfg = await svc.getPengaturan();
  return ok(res, { anggaran: { id: g.id, tahun: g.tahun, versi: g.versi, jenis: g.jenis, nama: g.nama, status: g.status }, ...(await svc.hitungRealisasi(g, { sampai, unitIds: unitTerbatas(req.user), ambangPeringatan: Number(cfg.ambang_peringatan_persen) })) });
});

router.get('/:id/rba', LIHAT, async (req, res) => {
  const g = await svc.detail(paramId(req));
  const P = await petaEfektif();
  const bentuk = await getBentuk();
  const perPos = new Map();
  const luar = [];
  for (const b of g.baris) {
    const pos = P.peta.get(b.akun_id)?.lra;
    const item = { akun_kode: b.akun_kode, akun_nama: b.akun_nama, unit_nama: b.unit_nama, uraian: b.uraian, volume: b.volume == null ? null : Number(b.volume), satuan: b.satuan, harga_satuan: b.harga_satuan == null ? null : Number(b.harga_satuan), jumlah: b.total, prakiraan_maju: b.prakiraan_maju == null ? null : Number(b.prakiraan_maju) };
    if (!pos || pos.kelompok === 'NON_ANGGARAN') {
      luar.push(item);
      continue;
    }
    const x = perPos.get(pos.id) ?? { pos, items: [] };
    x.items.push(item);
    perPos.set(pos.id, x);
  }
  const sumSen = (arr, k) => arr.reduce((s, x) => s + toSen(x[k] ?? 0), 0);
  const kelompok = KELOMPOK.LRA.filter((k) => k !== 'NON_ANGGARAN').map((k) => {
    const pos = [...perPos.values()].filter((x) => x.pos.kelompok === k).sort((a, b) => a.pos.urutan - b.pos.urutan).map((x) => ({ kode: x.pos.kode, kode_resmi: x.pos.kode_resmi, nama: x.pos.nama, jumlah: fromSen(sumSen(x.items, 'jumlah')), prakiraan_maju: fromSen(sumSen(x.items, 'prakiraan_maju')), rincian: x.items }));
    return { kelompok: k, judul: LABEL_KELOMPOK[k], pos, total: fromSen(pos.reduce((s, p) => s + toSen(p.jumlah), 0)), total_maju: fromSen(pos.reduce((s, p) => s + toSen(p.prakiraan_maju), 0)) };
  });
  const t = (k) => toSen(kelompok.find((x) => x.kelompok === k).total);
  return ok(res, {
    anggaran: { id: g.id, tahun: g.tahun, versi: g.versi, jenis: g.jenis, nama: g.nama, status: g.status, ambang_batas_persen: g.ambang_batas_persen, disetujui_at: g.disetujui_at, disetujui_nama: g.disetujui_nama },
    bentuk,
    ringkasan: { pendapatan: fromSen(t('PENDAPATAN')), belanja_operasi: fromSen(t('BELANJA_OPERASI')), belanja_modal: fromSen(t('BELANJA_MODAL')), surplus_defisit: fromSen(t('PENDAPATAN') - t('BELANJA_OPERASI') - t('BELANJA_MODAL')), pembiayaan: fromSen(t('PEMBIAYAAN')) },
    kelompok,
    di_luar_rba: luar,
  });
});

// ---- Pergeseran ---------------------------------------------------------------
const geserSchema = z.object({
  dari_baris_id: zx.id('Baris asal wajib dipilih'),
  ke_baris_id: zx.id('Baris tujuan wajib dipilih'),
  bulan: zx.num(z.number().int().min(1, 'Bulan 1–12').max(12, 'Bulan 1–12')),
  nilai: zx.num(z.number().positive('Harus > 0').max(999_999_999_999)),
  alasan: zx.str(500, 'Alasan wajib diisi'),
}).strict();

router.post('/:id/pergeseran', SUSUN, validate({ body: geserSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  if (b.dari_baris_id === b.ke_baris_id) throw galat('ke_baris_id', 'Baris tujuan harus berbeda');
  const pid = await transaction(async (conn) => {
    await kunci(conn, id, ['DISETUJUI']);
    const [asal, tujuan] = await Promise.all([b.dari_baris_id, b.ke_baris_id].map((x) => queryOne('SELECT ab.*, a.tipe FROM anggaran_baris ab JOIN akun a ON a.id = ab.akun_id WHERE ab.id = ? AND ab.anggaran_id = ?', [x, id], conn)));
    if (!asal) throw galat('dari_baris_id', 'Baris asal bukan bagian anggaran ini');
    if (!tujuan) throw galat('ke_baris_id', 'Baris tujuan bukan bagian anggaran ini');
    if ((asal.tipe === 'PENDAPATAN') !== (tujuan.tipe === 'PENDAPATAN')) throw galat('ke_baris_id', 'Pergeseran tidak boleh antara pendapatan dan belanja');
    const kol = svc.BULAN[b.bulan - 1];
    if (toSen(asal[kol]) < toSen(b.nilai)) throw galat('nilai', `Melebihi anggaran baris asal bulan ${b.bulan} (${Number(asal[kol]).toLocaleString('id-ID')})`);
    const r = await query('INSERT INTO anggaran_pergeseran (anggaran_id, dari_baris_id, ke_baris_id, bulan, nilai, alasan, diajukan_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, b.dari_baris_id, b.ke_baris_id, b.bulan, b.nilai, b.alasan, req.user.id], conn);
    await catatRiwayat(conn, id, 'AJUKAN_GESER', null, null, `Pergeseran #${r.insertId} Rp ${b.nilai.toLocaleString('id-ID')} (bulan ${b.bulan}): ${b.alasan}`, req.user.id);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'anggaran_pergeseran', entitasId: pid, data: { anggaran_id: id, ...b } });
  return created(res, await svc.detail(id));
});

async function putuskanGeser(req, setuju) {
  const pid = paramId(req, 'pid');
  const anggaranId = await transaction(async (conn) => {
    const s = await queryOne('SELECT * FROM anggaran_pergeseran WHERE id = ? FOR UPDATE', [pid], conn);
    if (!s) throw NotFound('Pergeseran');
    if (s.status !== 'DIAJUKAN') throw Conflict(`Pergeseran berstatus ${s.status}`);
    if (s.diajukan_oleh === req.user.id) throw Forbidden('Pergeseran tidak boleh diputus oleh pengajunya');
    await kunci(conn, s.anggaran_id, ['DISETUJUI']);
    if (setuju) {
      const kol = svc.BULAN[s.bulan - 1];
      const asal = await queryOne(`SELECT ${kol} AS v FROM anggaran_baris WHERE id = ? FOR UPDATE`, [s.dari_baris_id], conn);
      if (toSen(asal.v) < toSen(s.nilai)) throw Conflict('Anggaran baris asal tidak lagi mencukupi');
      await query(`UPDATE anggaran_baris SET ${kol} = ${kol} - ? WHERE id = ?`, [s.nilai, s.dari_baris_id], conn);
      await query(`UPDATE anggaran_baris SET ${kol} = ${kol} + ? WHERE id = ?`, [s.nilai, s.ke_baris_id], conn);
    }
    await query('UPDATE anggaran_pergeseran SET status = ?, diputus_oleh = ?, diputus_at = NOW(), catatan = ? WHERE id = ?', [setuju ? 'DISETUJUI' : 'DITOLAK', req.user.id, req.body?.catatan ?? null, pid], conn);
    await catatRiwayat(conn, s.anggaran_id, setuju ? 'SETUJUI_GESER' : 'TOLAK_GESER', null, null, `Pergeseran #${pid}${req.body?.catatan ? `: ${req.body.catatan}` : ''}`, req.user.id);
    return s.anggaran_id;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'anggaran_pergeseran', entitasId: pid, data: { status: setuju ? 'DISETUJUI' : 'DITOLAK', catatan: req.body?.catatan } });
  return svc.detail(anggaranId);
}

router.post('/pergeseran/:pid/setujui', requirePermission('anggaran.setujui'), validate({ body: catatanOpsional }), async (req, res) => ok(res, await putuskanGeser(req, true)));
router.post('/pergeseran/:pid/tolak', requirePermission('anggaran.setujui'), validate({ body: z.object({ catatan: zx.str(500, 'Alasan penolakan wajib diisi') }).strict() }), async (req, res) => ok(res, await putuskanGeser(req, false)));

export default { prefix: '/anggaran', router };
