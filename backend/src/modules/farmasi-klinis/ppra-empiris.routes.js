/**
 * KEPATUHAN ANTIBIOTIK EMPIRIS (RL 3.19.8 PPRA, Juknis SIRS Rev.7) — /api/v1/farmasi-klinis/ppra-empiris   (N1-11)
 * Penilaian per pasien rawat inap dengan pneumonia, sepsis, atau ISK yang mendapat antibiotik EMPIRIS:
 * tepat jenis · tepat dosis · tepat interval · tepat rute (acuan PPK/PPAB RS). Durasi TIDAK dinilai.
 * Satu diagnosis tidak patuh → pasien tidak patuh. Agregat (num/den) dilaporkan via /pelaporan/ppra-sirs.
 *
 *   GET    /ppra-empiris/kandidat?dari=&sampai=     pasien RI masuk pada periode, mendapat antibiotik,
 *                                                   diagnosis pneumonia/sepsis/ISK, belum dinilai
 *   GET    /ppra-empiris?dari=&sampai=&page=        daftar penilaian
 *   GET    /ppra-empiris/kunjungan/:kid             penilaian + konteks (diagnosis, antibiotik, ICU, usia)
 *   PUT    /ppra-empiris/kunjungan/:kid             simpan/ubah penilaian (ppra.evaluasi / ppra.kelola)
 *   DELETE /ppra-empiris/:id                        hapus (ppra.kelola)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, NotFound, ValidationError } from '../../core/errors.js';
import { maskPribadi } from '../../core/mask.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { formatDate } from '../../utils/date.js';
import { ICD_EMPIRIS, JENIS_UNIT_ICU, diagnosisEmpiris, entriPatuh } from './ppra-sirs.rules.js';

export const ppraEmpirisRouter = Router();
const LIHAT = requirePermission('ppra.lihat', 'ppra.evaluasi', 'ppra.kelola', 'ppra_sirs.lihat');
const TULIS = requirePermission('ppra.evaluasi', 'ppra.kelola');
const DX = ['PNEUMONIA', 'SEPSIS', 'ISK'];

const rentang = z
  .object({ dari: zx.date().optional(), sampai: zx.date().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(30) })
  .transform((q) => {
    const sampai = q.sampai ?? formatDate();
    return { ...q, sampai, dari: q.dari ?? `${sampai.slice(0, 8)}01` };
  })
  .refine((q) => q.dari <= q.sampai, { path: ['sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
  .refine((q) => (new Date(q.sampai) - new Date(q.dari)) / 86_400_000 <= 366, { path: ['dari'], message: 'Rentang maksimal 366 hari' });

const AB_SQL = "r.status = 'DISERAHKAN' AND (b.aware IS NOT NULL OR b.atc_kode LIKE 'J01%')";
const AWALAN = Object.values(ICD_EMPIRIS).flat();

ppraEmpirisRouter.get('/kandidat', LIHAT, validate({ query: rentang }), async (req, res) => {
  const q = req.validQuery;
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.status, COALESCE(k.waktu_mulai, k.waktu_daftar) AS waktu_masuk, k.waktu_selesai,
            p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama,
            (SELECT GROUP_CONCAT(DISTINCT d.icd10_kode) FROM diagnosa d WHERE d.kunjungan_id = k.id) AS kode_dx
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
      WHERE k.jenis = 'RI' AND k.status <> 'BATAL'
        AND COALESCE(k.waktu_mulai, k.waktu_daftar) >= ? AND COALESCE(k.waktu_mulai, k.waktu_daftar) < DATE_ADD(?, INTERVAL 1 DAY)
        AND NOT EXISTS (SELECT 1 FROM ppra_kepatuhan_empiris e WHERE e.kunjungan_id = k.id)
        AND EXISTS (SELECT 1 FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id WHERE r.kunjungan_id = k.id AND ${AB_SQL})
        AND EXISTS (SELECT 1 FROM diagnosa d WHERE d.kunjungan_id = k.id AND (${AWALAN.map(() => 'd.icd10_kode LIKE ?').join(' OR ')}))
      ORDER BY COALESCE(k.waktu_mulai, k.waktu_daftar) LIMIT 500`,
    [q.dari, q.sampai, ...AWALAN.map((a) => `${a}%`)],
  );
  const out = rows
    .map((r) => ({ ...r, diagnosis: diagnosisEmpiris(String(r.kode_dx ?? '').split(',')) }))
    .filter((r) => r.diagnosis.length);
  return ok(res, maskPribadi(out, req.user));
});

ppraEmpirisRouter.get('/', LIHAT, validate({ query: rentang }), async (req, res) => {
  const q = req.validQuery;
  const w = 'WHERE e.tanggal_mulai_terapi BETWEEN ? AND ?';
  const [rows, total] = await Promise.all([
    query(
      `SELECT e.*, p.no_rm, p.nama AS pasien_nama, k.no_registrasi, u.nama AS unit_nama, pg.nama AS evaluator_nama
         FROM ppra_kepatuhan_empiris e JOIN kunjungan k ON k.id = e.kunjungan_id JOIN pasien p ON p.id = e.pasien_id JOIN unit u ON u.id = k.unit_id
         LEFT JOIN pengguna pg ON pg.id = e.evaluator_id ${w} ORDER BY e.tanggal_mulai_terapi DESC, e.id DESC LIMIT ? OFFSET ?`,
      [q.dari, q.sampai, q.limit, (q.page - 1) * q.limit],
    ),
    queryOne(`SELECT COUNT(*) AS n, COALESCE(SUM(patuh), 0) AS patuh FROM ppra_kepatuhan_empiris e ${w}`, [q.dari, q.sampai]),
  ]);
  return ok(res, maskPribadi(rows, req.user), { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)), patuh: Number(total.patuh) });
});

/** Konteks klinis kunjungan untuk penilaian (prefill & validasi server). */
async function konteks(k) {
  const [info, dx, ab] = await Promise.all([
    queryOne(
      `SELECT k.id, k.no_registrasi, k.jenis, k.status, COALESCE(k.waktu_mulai, k.waktu_daftar) AS waktu_masuk, k.waktu_selesai, k.pasien_id,
              TIMESTAMPDIFF(YEAR, p.tanggal_lahir, COALESCE(k.waktu_mulai, k.waktu_daftar)) AS umur, p.no_rm, p.nama AS pasien_nama,
              EXISTS (SELECT 1 FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id JOIN unit uu ON uu.id = km.unit_id
                       WHERE kb.kunjungan_id = k.id AND uu.jenis IN (?)) AS pernah_icu
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
      [JENIS_UNIT_ICU, k.id],
    ),
    query('SELECT d.icd10_kode, i.nama, d.tipe FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = ? ORDER BY d.id', [k.id]),
    query(
      `SELECT b.nama, b.aware, ri.signa, ri.rute, ri.qty, r.waktu_resep, r.waktu_serah FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND ${AB_SQL} ORDER BY COALESCE(r.waktu_serah, r.waktu_resep), ri.id`,
      [k.id],
    ),
  ]);
  return { info, diagnosa: dx, antibiotik: ab, diagnosis_kandidat: diagnosisEmpiris(dx.map((d) => d.icd10_kode)) };
}

ppraEmpirisRouter.get('/kunjungan/:kid', LIHAT, async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const [ctx, nilai] = await Promise.all([
    konteks(k),
    queryOne('SELECT e.*, pg.nama AS evaluator_nama FROM ppra_kepatuhan_empiris e LEFT JOIN pengguna pg ON pg.id = e.evaluator_id WHERE e.kunjungan_id = ?', [k.id]),
  ]);
  return ok(res, { ...ctx, penilaian: nilai });
});

const entriSchema = z.object({
  diagnosis: z.enum(DX, { error: 'Diagnosis harus pneumonia/sepsis/ISK' }),
  antibiotik: zx.str(255, 'Antibiotik empiris wajib diisi'),
  tepat_jenis: zx.bool(),
  tepat_dosis: zx.bool(),
  tepat_interval: zx.bool(),
  tepat_rute: zx.bool(),
  catatan: zx.optStr(500),
});
const penilaianSchema = z.object({
  tanggal_mulai_terapi: zx.dateLalu('Tanggal mulai terapi wajib (YYYY-MM-DD)'),
  ruang: z.enum(['ICU', 'NON_ICU'], { error: 'Pilih ruang ICU/non-ICU' }),
  acuan: z.enum(['PPK', 'PPAB']).default('PPAB'),
  penilaian: z
    .array(entriSchema)
    .min(1, 'Minimal 1 diagnosis dinilai')
    .max(3)
    .refine((a) => new Set(a.map((e) => e.diagnosis)).size === a.length, 'Setiap diagnosis hanya dinilai satu kali'),
  catatan: zx.optStr(1000),
});

ppraEmpirisRouter.put('/kunjungan/:kid', TULIS, validate({ body: penilaianSchema }), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const b = req.body;
  const ctx = await konteks(k);
  if (ctx.info.jenis !== 'RI') throw BadRequest('RL 3.19.8 hanya untuk pasien rawat inap');
  if (!ctx.antibiotik.length) throw BadRequest('Pasien ini tidak tercatat menerima antibiotik (resep diserahkan)');
  const masuk = String(ctx.info.waktu_masuk).slice(0, 10);
  const keluar = ctx.info.waktu_selesai ? String(ctx.info.waktu_selesai).slice(0, 10) : null;
  if (b.tanggal_mulai_terapi < masuk || (keluar && b.tanggal_mulai_terapi > keluar)) {
    throw ValidationError({ tanggal_mulai_terapi: `Harus dalam masa rawat (${masuk} s.d. ${keluar ?? 'sekarang'})` });
  }
  // Kelompok usia dihitung server (bukan dari klien): < 18 tahun saat masuk = ANAK.
  const usia = ctx.info.umur != null && Number(ctx.info.umur) < 18 ? 'ANAK' : 'DEWASA';
  const dxSet = new Set(b.penilaian.map((e) => e.diagnosis));
  const patuh = b.penilaian.every(entriPatuh);
  const id = await transaction(async (conn) => {
    const ada = await queryOne('SELECT id FROM ppra_kepatuhan_empiris WHERE kunjungan_id = ? FOR UPDATE', [k.id], conn);
    const nilai = [b.tanggal_mulai_terapi, b.ruang, usia, b.acuan, JSON.stringify(b.penilaian), dxSet.has('PNEUMONIA') ? 1 : 0, dxSet.has('SEPSIS') ? 1 : 0, dxSet.has('ISK') ? 1 : 0, patuh ? 1 : 0, b.catatan ?? null, req.user.id];
    if (ada) {
      await query(
        `UPDATE ppra_kepatuhan_empiris SET tanggal_mulai_terapi = ?, ruang = ?, kelompok_usia = ?, acuan = ?, penilaian = ?, dx_pneumonia = ?, dx_sepsis = ?, dx_isk = ?,
                patuh = ?, catatan = ?, evaluator_id = ? WHERE id = ?`,
        [...nilai, ada.id],
        conn,
      );
      await audit(req, { aksi: 'UPDATE', entitas: 'ppra_kepatuhan_empiris', entitasId: ada.id, data: { kunjungan_id: k.id, patuh, penilaian: b.penilaian } }, conn);
      return ada.id;
    }
    const r = await query(
      `INSERT INTO ppra_kepatuhan_empiris (tanggal_mulai_terapi, ruang, kelompok_usia, acuan, penilaian, dx_pneumonia, dx_sepsis, dx_isk, patuh, catatan, evaluator_id, kunjungan_id, pasien_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [...nilai, k.id, k.pasien_id],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'ppra_kepatuhan_empiris', entitasId: r.insertId, data: { kunjungan_id: k.id, patuh, penilaian: b.penilaian } }, conn);
    return r.insertId;
  });
  return ok(res, await queryOne('SELECT * FROM ppra_kepatuhan_empiris WHERE id = ?', [id]));
});

ppraEmpirisRouter.delete('/:id', requirePermission('ppra.kelola'), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT id, kunjungan_id FROM ppra_kepatuhan_empiris WHERE id = ?', [id]);
  if (!row) throw NotFound('Penilaian kepatuhan empiris');
  await kunjunganAkses(req, row.kunjungan_id, 'BACA');
  await query('DELETE FROM ppra_kepatuhan_empiris WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'ppra_kepatuhan_empiris', entitasId: id, data: { kunjungan_id: row.kunjungan_id } });
  return ok(res, { id });
});
