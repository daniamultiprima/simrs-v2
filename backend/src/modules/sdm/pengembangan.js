/**
 * DIKLAT & PENILAIAN KINERJA — /api/v1/sdm/diklat, /api/v1/sdm/penilaian
 *
 * Diklat: standar akreditasi RS mensyaratkan setiap staf mengikuti pendidikan
 * berkelanjutan (umumnya ≥ 20 jam pelajaran per tahun — target dapat diubah).
 * Penilaian kinerja: indikator berbobot; skor = capaian/target × 100 (maks 120),
 * nilai akhir = Σ skor × bobot / Σ bobot.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { rantaiAtasan } from '../../core/hierarki.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { NAMA_PEGAWAI_SQL, getPegawai, rantaiAtasanPegawai } from './common.js';

export const diklatRouter = Router();
export const penilaianRouter = Router();

const diklatSchema = z.object({
  pegawai_id: zx.id(),
  nama: zx.str(200),
  penyelenggara: zx.optStr(150),
  jenis: z.enum(['INTERNAL', 'EKSTERNAL', 'DARING']).default('INTERNAL'),
  tanggal_mulai: zx.date(),
  tanggal_selesai: zx.date(),
  jam_pelajaran: zx.num(z.number().min(0).max(1000)),
  no_sertifikat: zx.optStr(80),
  lampiran_id: zx.optId(),
});

diklatRouter.get('/', requirePermission('sdm.lihat', 'sdm.kelola'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.pegawai_id) {
    where.push('d.pegawai_id = ?');
    params.push(Number(req.query.pegawai_id));
  }
  if (req.query.tahun) {
    where.push('YEAR(d.tanggal_mulai) = ?');
    params.push(Number(req.query.tahun));
  }
  return ok(
    res,
    await query(
      `SELECT d.*, DATE_FORMAT(d.tanggal_mulai, '%Y-%m-%d') AS tanggal_mulai, DATE_FORMAT(d.tanggal_selesai, '%Y-%m-%d') AS tanggal_selesai,
              ${NAMA_PEGAWAI_SQL('p')} AS pegawai_nama, p.nip
         FROM sdm_diklat d JOIN sdm_pegawai p ON p.id = d.pegawai_id WHERE ${where.join(' AND ')} ORDER BY d.tanggal_mulai DESC LIMIT 500`,
      params,
    ),
  );
});

/** Rekap jam pelajaran per pegawai per tahun vs target. */
diklatRouter.get('/rekap', requirePermission('sdm.lihat', 'sdm.kelola'), async (req, res) => {
  const tahun = Number(req.query.tahun) || new Date().getFullYear();
  const target = Math.max(0, Number(req.query.target) || 20);
  const params = [tahun];
  let w = 'p.aktif = 1 AND p.deleted_at IS NULL';
  if (req.query.unit_id) {
    w += ' AND p.unit_id = ?';
    params.push(Number(req.query.unit_id));
  }
  const rows = await query(
    `SELECT p.id AS pegawai_id, ${NAMA_PEGAWAI_SQL('p')} AS nama, p.nip, u.nama AS unit_nama,
            COALESCE(SUM(d.jam_pelajaran), 0) AS jam, COUNT(d.id) AS jumlah
       FROM sdm_pegawai p LEFT JOIN unit u ON u.id = p.unit_id
       LEFT JOIN sdm_diklat d ON d.pegawai_id = p.id AND YEAR(d.tanggal_mulai) = ?
      WHERE ${w} GROUP BY p.id ORDER BY jam ASC, p.nama LIMIT 2000`,
    params,
  );
  return ok(res, { tahun, target, rows: rows.map((r) => ({ ...r, jam: Number(r.jam), memenuhi: Number(r.jam) >= target })) });
});

diklatRouter.post('/', requirePermission('sdm.kelola'), validate({ body: diklatSchema }), async (req, res) => {
  const d = req.body;
  await getPegawai(d.pegawai_id);
  if (d.tanggal_selesai < d.tanggal_mulai) throw BadRequest('Tanggal selesai sebelum tanggal mulai');
  const cols = Object.keys(d).filter((c) => d[c] !== undefined);
  const r = await query(`INSERT INTO sdm_diklat (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => d[c]));
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_diklat', entitasId: r.insertId, data: d });
  return created(res, { id: r.insertId });
});

diklatRouter.delete('/:id', requirePermission('sdm.kelola'), async (req, res) => {
  const r = await query('DELETE FROM sdm_diklat WHERE id = ?', [paramId(req)]);
  if (!r.affectedRows) throw NotFound('Diklat');
  await audit(req, { aksi: 'DELETE', entitas: 'sdm_diklat', entitasId: req.params.id });
  return ok(res, { id: Number(req.params.id) });
});

// ---- Penilaian kinerja --------------------------------------------------------
// z.coerce.number() mengubah null/"" menjadi 0 → capaian kosong/tidak valid tersimpan sebagai 0
// ("Sangat Kurang") tanpa peringatan. Kosong/null kini ditolak sebagai bukan angka.
const angka = (pesan) => zx.num(z.number(), pesan);
const indikatorSchema = z.object({
  nama: zx.str(150),
  bobot: angka('Bobot harus angka').pipe(z.number().min(0).max(100)),
  target: angka('Target harus angka').pipe(z.number().positive('Target harus lebih dari 0')),
  capaian: angka('Capaian harus angka').pipe(z.number().min(0, 'Capaian tidak boleh negatif')),
});
const penilaianSchema = z.object({
  pegawai_id: zx.id(),
  periode: z.string().regex(/^\d{4}(-S[12]|-Q[1-4])?$/, 'Format 2026, 2026-S1, atau 2026-Q1'),
  indikator: z.array(indikatorSchema).min(1).max(30),
  catatan: zx.optStr(500),
  final: zx.bool().default(false),
});

/** Hitung skor & predikat (fungsi murni). */
export function hitungPenilaian(indikator) {
  const totalBobot = indikator.reduce((s, i) => s + i.bobot, 0);
  if (totalBobot <= 0) throw BadRequest('Total bobot harus lebih dari 0');
  const rows = indikator.map((i) => ({ ...i, skor: Math.min(120, Math.round((i.capaian / i.target) * 10000) / 100) }));
  const nilai = Math.round((rows.reduce((s, i) => s + i.skor * i.bobot, 0) / totalBobot) * 100) / 100;
  const predikat = nilai >= 91 ? 'Sangat Baik' : nilai >= 76 ? 'Baik' : nilai >= 61 ? 'Cukup' : nilai >= 51 ? 'Kurang' : 'Sangat Kurang';
  return { rows, nilai, predikat };
}

/** Penilai harus atasan (rantai) pegawai, atau petugas SDM (sdm.kelola). Tidak boleh menilai diri sendiri. */
async function assertPenilai(user, pegawai) {
  if (pegawai.pengguna_id === user.id) throw Forbidden('Tidak dapat menilai diri sendiri');
  if (hasPermission(user.izin, 'sdm.kelola')) return;
  if (pegawai.pengguna_id && (await rantaiAtasan(pegawai.pengguna_id)).includes(user.id)) return;
  // Rantai atasan kepegawaian (sdm_pegawai.atasan_pegawai_id) — sama dengan persetujuan cuti/lembur.
  if ((await rantaiAtasanPegawai(pegawai.id)).includes(Number(user.id))) return;
  throw Forbidden('Hanya atasan pegawai atau petugas SDM yang dapat menilai');
}

penilaianRouter.get('/', async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (!hasPermission(req.user.izin, 'sdm.lihat')) {
    // Penilai melihat penilaiannya; pegawai melihat penilaian dirinya hanya setelah FINAL.
    where.push("(n.penilai_user_id = ? OR (p.pengguna_id = ? AND n.status = 'FINAL'))");
    params.push(req.user.id, req.user.id);
  }
  if (req.query.periode) {
    where.push('n.periode = ?');
    params.push(String(req.query.periode));
  }
  if (req.query.pegawai_id) {
    where.push('n.pegawai_id = ?');
    params.push(Number(req.query.pegawai_id));
  }
  return ok(
    res,
    await query(
      `SELECT n.*, ${NAMA_PEGAWAI_SQL('p')} AS pegawai_nama, p.nip, u.nama AS penilai_nama
         FROM sdm_penilaian n JOIN sdm_pegawai p ON p.id = n.pegawai_id LEFT JOIN pengguna u ON u.id = n.penilai_user_id
        WHERE ${where.join(' AND ')} ORDER BY n.periode DESC, p.nama LIMIT 500`,
      params,
    ),
  );
});

penilaianRouter.post('/', validate({ body: penilaianSchema }), async (req, res) => {
  const d = req.body;
  const p = await getPegawai(d.pegawai_id);
  await assertPenilai(req.user, p);
  const lama = await queryOne('SELECT id, status FROM sdm_penilaian WHERE pegawai_id = ? AND periode = ?', [d.pegawai_id, d.periode]);
  if (lama?.status === 'FINAL') throw Conflict('Penilaian periode ini sudah final');
  const h = hitungPenilaian(d.indikator);
  await query(
    `INSERT INTO sdm_penilaian (pegawai_id, periode, penilai_user_id, indikator, nilai_akhir, predikat, catatan, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE penilai_user_id = VALUES(penilai_user_id), indikator = VALUES(indikator), nilai_akhir = VALUES(nilai_akhir),
       predikat = VALUES(predikat), catatan = VALUES(catatan), status = VALUES(status)`,
    [d.pegawai_id, d.periode, req.user.id, JSON.stringify(h.rows), h.nilai, h.predikat, d.catatan ?? null, d.final ? 'FINAL' : 'DRAFT'],
  );
  await audit(req, { aksi: lama ? 'UPDATE' : 'CREATE', entitas: 'sdm_penilaian', entitasId: `${d.pegawai_id}/${d.periode}`, data: { nilai: h.nilai, final: d.final } });
  return ok(res, { nilai_akhir: h.nilai, predikat: h.predikat, indikator: h.rows });
});
