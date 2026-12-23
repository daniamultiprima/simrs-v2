/**
 * AUDIT KLINIS — /api/v1/mutu/audit-klinis   (N2-18, migrasi 705)
 * Dasar: STARKES PMKP & KPS (audit klinis/audit medis berkelanjutan), Permenkes 755/2011 (subkomite
 * mutu profesi). Siklus: topik & standar → kriteria terukur + target → pengambilan sampel kasus dari
 * RME → pengukuran kepatuhan per kriteria → analisis & rencana perbaikan → RE-AUDIT (siklus berikut).
 *
 *   POST /audit-klinis/pratinjau                   ukuran populasi + saran besar sampel (Slovin e=10%)
 *   GET  /audit-klinis?status=&page=   GET /audit-klinis/:id (+ rekap per kriteria & per DPJP, siklus sebelumnya)
 *   POST /audit-klinis                             rencana audit (audit_klinis.kelola)
 *   PATCH /audit-klinis/:id                        ubah rencana (hanya PERENCANAAN)
 *   POST /audit-klinis/:id/sampel { besar_sampel?, metode? }   ambil sampel → PENGUMPULAN
 *   GET  /audit-klinis/:id/sampel                  daftar sampel (No. RM + inisial)
 *   GET  /audit-klinis/:id/sampel/:sid             ringkasan RME kasus (tercatat di log akses RM)
 *   PUT  /audit-klinis/:id/sampel/:sid { hasil, catatan }   isi kepatuhan (audit_klinis.isi)
 *   POST /audit-klinis/:id/analisis                semua sampel selesai → ANALISIS
 *   POST /audit-klinis/:id/selesai { analisis, rencana_perbaikan, tanggal_reaudit }
 *   POST /audit-klinis/:id/reaudit { periode_dari, periode_sampai }   siklus berikut (kriteria sama)
 *   POST /audit-klinis/:id/batal { alasan }
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { catatAksesRm } from '../kunjungan/kunjungan.helpers.js';
import { ambilSampel, saranSlovin } from '../pengkajian-rm/instrumen.js';
import { inisial, persen } from './luaran.service.js';

export const auditKlinisRouter = Router();
const LIHAT = requirePermission('audit_klinis.lihat', 'audit_klinis.isi', 'audit_klinis.kelola');
const ISI = requirePermission('audit_klinis.isi', 'audit_klinis.kelola');
const KELOLA = requirePermission('audit_klinis.kelola');

const JENIS = ['RJ', 'IGD', 'RI'];
const NILAI = ['YA', 'TIDAK', 'NA'];
const MAKS_SAMPEL = 500;
const MAKS_HARI = 366;
const json = (v) => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);

const kriteriaSchema = z
  .array(
    z.object({
      kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,20}$/, 'Kode kriteria: huruf/angka, maks. 20'),
      uraian: zx.str(500, 'Uraian kriteria wajib diisi'),
      target_persen: zx.num(z.number().min(0, 'Target 0–100').max(100, 'Target 0–100')),
      pengecualian: zx.optStr(500),
    }),
    { error: 'Kriteria wajib diisi' },
  )
  .min(1, 'Minimal 1 kriteria')
  .max(30, 'Maksimal 30 kriteria')
  .refine((arr) => new Set(arr.map((k) => k.kode)).size === arr.length, 'Kode kriteria tidak boleh ganda');

const populasiShape = {
  jenis_kunjungan: z.array(z.enum(JENIS)).min(1, 'Pilih minimal 1 jenis kunjungan').max(3),
  icd10_awalan: z.array(z.string().trim().toUpperCase().regex(/^[A-Z][0-9A-Z.]{0,6}$/, 'Awalan ICD-10 tidak valid')).max(30).default([]),
  unit_ids: z.array(zx.id()).max(50).default([]),
  dokter_id: zx.optId(),
  periode_dari: zx.date(),
  periode_sampai: zx.date(),
};
const cekPeriode = (b, ctx) => {
  if (b.periode_sampai < b.periode_dari) ctx.addIssue({ code: 'custom', path: ['periode_sampai'], message: 'Tanggal akhir sebelum tanggal awal' });
  else if ((new Date(b.periode_sampai) - new Date(b.periode_dari)) / 86_400_000 > MAKS_HARI) ctx.addIssue({ code: 'custom', path: ['periode_dari'], message: `Rentang maksimal ${MAKS_HARI} hari` });
};

const auditSchema = z
  .object({
    judul: zx.str(200),
    topik: zx.str(500, 'Topik/alasan audit wajib diisi'),
    standar_acuan: zx.str(500, 'Standar acuan (PPK/clinical pathway/PNPK) wajib diisi'),
    tujuan: zx.optStr(1000),
    ...populasiShape,
    kriteria: kriteriaSchema,
    besar_sampel: zx.numOr(0, z.number().int().min(0).max(MAKS_SAMPEL)),
  })
  .superRefine(cekPeriode);

/** WHERE populasi (kunjungan selesai sesuai filter; pasien rahasia dikecualikan). */
function wherePopulasi(a) {
  const where = ["k.status = 'SELESAI'", 'k.waktu_selesai >= ?', 'k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)', 'k.jenis IN (?)', 'COALESCE(p.is_rahasia, 0) = 0'];
  const params = [a.periode_dari, a.periode_sampai, a.jenis_kunjungan];
  if (a.unit_ids?.length) {
    where.push('k.unit_id IN (?)');
    params.push(a.unit_ids);
  }
  if (a.dokter_id) {
    where.push('k.dokter_id = ?');
    params.push(a.dokter_id);
  }
  if (a.icd10_awalan?.length) {
    where.push(`EXISTS (SELECT 1 FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' AND (${a.icd10_awalan.map(() => 'd.icd10_kode LIKE ?').join(' OR ')}))`);
    params.push(...a.icd10_awalan.map((x) => `${x.replace(/[\\%_]/g, '')}%`));
  }
  return { where: where.join(' AND '), params };
}

async function populasi(a, conn) {
  const { where, params } = wherePopulasi(a);
  return query(
    `SELECT k.id, k.dokter_id, COALESCE(${NAMA_NAKES_SQL('d')}, '(tanpa DPJP)') AS strata
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id LEFT JOIN nakes d ON d.id = k.dokter_id
      WHERE ${where} ORDER BY k.id`,
    params,
    conn,
  );
}

auditKlinisRouter.post('/audit-klinis/pratinjau', LIHAT, validate({ body: z.object(populasiShape).superRefine(cekPeriode) }), async (req, res) => {
  const pop = await populasi(req.body);
  const perDpjp = {};
  for (const p of pop) perDpjp[p.strata] = (perDpjp[p.strata] ?? 0) + 1;
  return ok(res, { populasi: pop.length, saran_sampel: saranSlovin(pop.length), per_dpjp: Object.entries(perDpjp).map(([nama, n]) => ({ nama, n })).sort((a, b) => b.n - a.n) });
});

const SELECT = `SELECT a.*, ${NAMA_NAKES_SQL('d')} AS dokter_nama, u.nama AS dibuat_nama, us.nama AS selesai_nama, i.no_audit AS induk_no,
       (SELECT COUNT(*) FROM audit_klinis_sampel s WHERE s.audit_id = a.id) AS jumlah_sampel,
       (SELECT COUNT(*) FROM audit_klinis_sampel s WHERE s.audit_id = a.id AND s.status = 'SELESAI') AS sampel_selesai
  FROM audit_klinis a LEFT JOIN nakes d ON d.id = a.dokter_id LEFT JOIN pengguna u ON u.id = a.dibuat_oleh
  LEFT JOIN pengguna us ON us.id = a.selesai_oleh LEFT JOIN audit_klinis i ON i.id = a.induk_id`;

const bentuk = (a) => ({
  ...a,
  jenis_kunjungan: json(a.jenis_kunjungan) ?? [],
  icd10_awalan: json(a.icd10_awalan) ?? [],
  unit_ids: json(a.unit_ids) ?? [],
  kriteria: json(a.kriteria) ?? [],
  jumlah_sampel: Number(a.jumlah_sampel ?? 0),
  sampel_selesai: Number(a.sampel_selesai ?? 0),
});

async function ambil(id, conn) {
  const a = await queryOne(`${SELECT} WHERE a.id = ?`, [id], conn);
  if (!a) throw NotFound('Audit klinis');
  return bentuk(a);
}

/** Rekap kepatuhan per kriteria & per DPJP dari sampel yang SELESAI. */
export async function rekapAudit(a) {
  const sampel = await query(
    `SELECT s.hasil, s.patuh_semua, s.dokter_id, ${NAMA_NAKES_SQL('d')} AS dokter_nama
       FROM audit_klinis_sampel s LEFT JOIN nakes d ON d.id = s.dokter_id WHERE s.audit_id = ? AND s.status = 'SELESAI'`,
    [a.id],
  );
  const kriteria = a.kriteria.map((k) => {
    let ya = 0;
    let tidak = 0;
    let na = 0;
    for (const s of sampel) {
      const v = json(s.hasil)?.[k.kode];
      if (v === 'YA') ya++;
      else if (v === 'TIDAK') tidak++;
      else na++;
    }
    const nilai = persen(ya, ya + tidak);
    return { ...k, ya, tidak, na, kepatuhan: nilai, tercapai: nilai == null ? null : nilai >= Number(k.target_persen) };
  });
  const perDokter = new Map();
  for (const s of sampel) {
    const key = s.dokter_id ?? 0;
    if (!perDokter.has(key)) perDokter.set(key, { dokter_id: s.dokter_id, dokter_nama: s.dokter_nama ?? '(tanpa DPJP)', sampel: 0, patuh_semua: 0 });
    const d = perDokter.get(key);
    d.sampel++;
    if (Number(s.patuh_semua) === 1) d.patuh_semua++;
  }
  const patuhSemua = sampel.filter((s) => Number(s.patuh_semua) === 1).length;
  return {
    sampel_dinilai: sampel.length,
    patuh_semua: patuhSemua,
    kepatuhan_menyeluruh: persen(patuhSemua, sampel.length),
    kriteria,
    per_dpjp: [...perDokter.values()].map((d) => ({ ...d, persen: persen(d.patuh_semua, d.sampel) })).sort((x, y) => y.sampel - x.sampel),
  };
}

auditKlinisRouter.get(
  '/audit-klinis',
  LIHAT,
  validate({ query: z.object({ status: z.enum(['PERENCANAAN', 'PENGUMPULAN', 'ANALISIS', 'SELESAI', 'BATAL']).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }) }),
  async (req, res) => {
    const q = req.validQuery;
    const w = q.status ? 'WHERE a.status = ?' : '';
    const params = q.status ? [q.status] : [];
    const [rows, total] = await Promise.all([
      query(`${SELECT} ${w} ORDER BY FIELD(a.status,'PENGUMPULAN','ANALISIS','PERENCANAAN','SELESAI','BATAL'), a.created_at DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
      queryOne(`SELECT COUNT(*) AS n FROM audit_klinis a ${w}`, params),
    ]);
    return ok(res, rows.map(bentuk), { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
  },
);

auditKlinisRouter.get('/audit-klinis/:id', LIHAT, async (req, res) => {
  const a = await ambil(paramId(req));
  const rekap = await rekapAudit(a);
  let induk = null;
  if (a.induk_id) {
    const i = await ambil(a.induk_id);
    induk = { id: i.id, no_audit: i.no_audit, siklus: i.siklus, periode_dari: i.periode_dari, periode_sampai: i.periode_sampai, rekap: await rekapAudit(i) };
  }
  const lanjutan = await query('SELECT id, no_audit, siklus, status FROM audit_klinis WHERE induk_id = ? ORDER BY id', [a.id]);
  return ok(res, { ...a, rekap, induk, lanjutan });
});

async function cekReferensi(b, conn) {
  if (b.dokter_id && !(await queryOne("SELECT id FROM nakes WHERE id = ? AND deleted_at IS NULL AND profesi LIKE 'DOKTER%'", [b.dokter_id], conn))) throw BadRequest('DPJP tidak ditemukan');
  if (b.unit_ids?.length) {
    const r = await queryOne('SELECT COUNT(*) AS n FROM unit WHERE id IN (?) AND deleted_at IS NULL', [b.unit_ids], conn);
    if (Number(r.n) !== new Set(b.unit_ids).size) throw BadRequest('Sebagian unit tidak ditemukan');
  }
}

async function simpanBaru(req, b, { induk = null } = {}, conn) {
  const no = await nextDailyNo(conn, 'AKL');
  const r = await query(
    `INSERT INTO audit_klinis (no_audit, judul, topik, standar_acuan, tujuan, jenis_kunjungan, icd10_awalan, unit_ids, dokter_id, periode_dari, periode_sampai,
                               kriteria, besar_sampel, siklus, induk_id, dibuat_oleh)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [no, b.judul, b.topik, b.standar_acuan, b.tujuan ?? null, JSON.stringify([...new Set(b.jenis_kunjungan)]), JSON.stringify([...new Set(b.icd10_awalan ?? [])]),
      JSON.stringify([...new Set(b.unit_ids ?? [])]), b.dokter_id ?? null, b.periode_dari, b.periode_sampai, JSON.stringify(b.kriteria), b.besar_sampel ?? 0,
      induk ? Number(induk.siklus) + 1 : 1, induk?.id ?? null, req.user.id],
    conn,
  );
  await audit(req, { aksi: 'CREATE', entitas: 'audit_klinis', entitasId: r.insertId, data: { no_audit: no, judul: b.judul, induk_id: induk?.id ?? null } }, conn);
  return r.insertId;
}

auditKlinisRouter.post('/audit-klinis', KELOLA, validate({ body: auditSchema }), async (req, res) => {
  await cekReferensi(req.body);
  const id = await transaction((conn) => simpanBaru(req, req.body, {}, conn));
  return created(res, await ambil(id));
});

auditKlinisRouter.patch('/audit-klinis/:id', KELOLA, validate({ body: auditSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await cekReferensi(b);
  await transaction(async (conn) => {
    const a = await queryOne('SELECT status FROM audit_klinis WHERE id = ? FOR UPDATE', [id], conn);
    if (!a) throw NotFound('Audit klinis');
    if (a.status !== 'PERENCANAAN') throw Conflict('Rencana audit hanya dapat diubah sebelum sampel diambil');
    await query(
      `UPDATE audit_klinis SET judul = ?, topik = ?, standar_acuan = ?, tujuan = ?, jenis_kunjungan = ?, icd10_awalan = ?, unit_ids = ?, dokter_id = ?,
              periode_dari = ?, periode_sampai = ?, kriteria = ?, besar_sampel = ? WHERE id = ?`,
      [b.judul, b.topik, b.standar_acuan, b.tujuan ?? null, JSON.stringify([...new Set(b.jenis_kunjungan)]), JSON.stringify([...new Set(b.icd10_awalan)]),
        JSON.stringify([...new Set(b.unit_ids)]), b.dokter_id ?? null, b.periode_dari, b.periode_sampai, JSON.stringify(b.kriteria), b.besar_sampel, id],
      conn,
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'audit_klinis', entitasId: id, data: { judul: b.judul, kriteria: b.kriteria.length } }, conn);
  });
  return ok(res, await ambil(id));
});

auditKlinisRouter.post(
  '/audit-klinis/:id/sampel',
  KELOLA,
  validate({ body: z.object({ besar_sampel: zx.optNum(z.number().int().min(1, 'Minimal 1 sampel').max(MAKS_SAMPEL)), metode: z.enum(['ACAK', 'STRATA_DPJP']).default('ACAK') }) }),
  async (req, res) => {
    const id = paramId(req);
    const hasil = await transaction(async (conn) => {
      const a0 = await queryOne('SELECT * FROM audit_klinis WHERE id = ? FOR UPDATE', [id], conn);
      if (!a0) throw NotFound('Audit klinis');
      if (a0.status !== 'PERENCANAAN') throw Conflict('Sampel sudah diambil');
      const a = bentuk(a0);
      const pop = await populasi(a, conn);
      if (!pop.length) throw BadRequest('Populasi kosong — tidak ada kunjungan yang memenuhi kriteria populasi pada periode ini');
      const n = Math.min(pop.length, req.body.besar_sampel ?? (Number(a.besar_sampel) || saranSlovin(pop.length)));
      const seed = crypto.randomInt(1, 2 ** 31 - 1);
      const sampel = ambilSampel(pop, n, req.body.metode, seed);
      const dokter = new Map(pop.map((p) => [p.id, p.dokter_id]));
      await query(
        'INSERT INTO audit_klinis_sampel (audit_id, urutan, kunjungan_id, dokter_id) VALUES ?',
        [sampel.map((s, i) => [id, i + 1, s.id, dokter.get(s.id) ?? null])],
        conn,
      );
      await query("UPDATE audit_klinis SET status = 'PENGUMPULAN', besar_sampel = ?, seed = ?, populasi = ? WHERE id = ?", [sampel.length, seed, pop.length, id], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'audit_klinis', entitasId: id, data: { sampel: sampel.length, populasi: pop.length, metode: req.body.metode, seed } }, conn);
      return { populasi: pop.length, sampel: sampel.length };
    });
    return ok(res, { ...(await ambil(id)), ...hasil });
  },
);

auditKlinisRouter.get('/audit-klinis/:id/sampel', LIHAT, async (req, res) => {
  const a = await ambil(paramId(req));
  const rows = await query(
    `SELECT s.id, s.urutan, s.kunjungan_id, s.status, s.hasil, s.patuh_semua, s.catatan, s.diaudit_at, pg.nama AS pengaudit_nama,
            k.no_registrasi, k.jenis, k.waktu_selesai, p.no_rm, p.nama, u.nama AS unit_nama, ${NAMA_NAKES_SQL('d')} AS dokter_nama,
            (SELECT d2.icd10_kode FROM diagnosa d2 WHERE d2.kunjungan_id = k.id AND d2.tipe = 'PRIMER' ORDER BY d2.id LIMIT 1) AS icd_utama
       FROM audit_klinis_sampel s JOIN kunjungan k ON k.id = s.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes d ON d.id = s.dokter_id LEFT JOIN pengguna pg ON pg.id = s.pengaudit_id
      WHERE s.audit_id = ? ORDER BY s.urutan`,
    [a.id],
  );
  return ok(res, rows.map(({ nama, ...r }) => ({ ...r, pasien: inisial(nama), hasil: json(r.hasil) })));
});

async function ambilSampelSatu(auditId, sid, conn) {
  const s = await queryOne('SELECT * FROM audit_klinis_sampel WHERE id = ? AND audit_id = ?', [sid, auditId], conn);
  if (!s) throw NotFound('Sampel audit');
  return s;
}

auditKlinisRouter.get('/audit-klinis/:id/sampel/:sid', ISI, async (req, res) => {
  const a = await ambil(paramId(req));
  const s = await ambilSampelSatu(a.id, paramId(req, 'sid'));
  const k = await queryOne(
    `SELECT k.id, k.no_registrasi, k.jenis, k.pasien_id, k.waktu_daftar, k.waktu_mulai, k.waktu_selesai, k.cara_pulang, k.keadaan_pulang, k.keluhan_utama,
            p.no_rm, p.nama, p.jenis_kelamin, p.tanggal_lahir, u.nama AS unit_nama, ${NAMA_NAKES_SQL('d')} AS dokter_nama
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id LEFT JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes d ON d.id = k.dokter_id
      WHERE k.id = ?`,
    [s.kunjungan_id],
  );
  const [diagnosa, prosedur, obat, cppt, pathway] = await Promise.all([
    query("SELECT d.icd10_kode, i.nama, d.tipe FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = ? ORDER BY FIELD(d.tipe,'PRIMER','SEKUNDER','KOMPLIKASI','PENYEBAB_LUAR'), d.id", [k.id]),
    query('SELECT p.icd9_kode, i.nama, p.waktu FROM prosedur p JOIN icd9cm i ON i.kode = p.icd9_kode WHERE p.kunjungan_id = ? ORDER BY p.waktu', [k.id]),
    query(
      `SELECT b.nama, b.aware, ri.signa, ri.rute, r.waktu_resep FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND r.status <> 'BATAL' ORDER BY r.waktu_resep, ri.id LIMIT 200`,
      [k.id],
    ),
    queryOne('SELECT COUNT(*) AS total, SUM(is_verified = 1) AS terverifikasi FROM cppt WHERE kunjungan_id = ? AND deleted_at IS NULL', [k.id]),
    query('SELECT pw.nama, pw.los_target_hari, pp.status, pp.alasan_keluar FROM pathway_pasien pp JOIN pathway pw ON pw.id = pp.pathway_id WHERE pp.kunjungan_id = ?', [k.id]),
  ]);
  await catatAksesRm(req.user, { pasienId: k.pasien_id, kunjunganId: k.id, aksi: 'BACA', req, sumber: `Audit klinis ${a.no_audit}` });
  const { nama, pasien_id: _p, ...kunj } = k;
  return ok(res, {
    sampel: { ...s, hasil: json(s.hasil) },
    kunjungan: { ...kunj, pasien: inisial(nama) },
    diagnosa,
    prosedur,
    obat,
    cppt: { total: Number(cppt?.total ?? 0), terverifikasi: Number(cppt?.terverifikasi ?? 0) },
    pathway,
  });
});

auditKlinisRouter.put(
  '/audit-klinis/:id/sampel/:sid',
  ISI,
  validate({ body: z.object({ hasil: z.record(z.string(), z.enum(NILAI, { error: 'Nilai harus YA/TIDAK/NA' })), catatan: zx.optStr(2000) }) }),
  async (req, res) => {
    const id = paramId(req);
    const sid = paramId(req, 'sid');
    await transaction(async (conn) => {
      const a0 = await queryOne('SELECT status, kriteria FROM audit_klinis WHERE id = ? FOR UPDATE', [id], conn);
      if (!a0) throw NotFound('Audit klinis');
      if (a0.status !== 'PENGUMPULAN') throw Conflict('Penilaian sampel hanya pada tahap pengumpulan data');
      await ambilSampelSatu(id, sid, conn);
      const kriteria = json(a0.kriteria) ?? [];
      const kode = kriteria.map((k) => k.kode);
      const asing = Object.keys(req.body.hasil).filter((k) => !kode.includes(k));
      if (asing.length) throw BadRequest(`Kriteria tidak dikenal: ${asing.join(', ')}`);
      const kurang = kode.filter((k) => !req.body.hasil[k]);
      if (kurang.length) throw Object.assign(BadRequest(`Semua kriteria wajib dinilai (belum: ${kurang.join(', ')})`), { details: Object.fromEntries(kurang.map((k) => [`hasil.${k}`, 'Wajib dinilai'])) });
      const berlaku = kode.filter((k) => req.body.hasil[k] !== 'NA');
      const patuh = berlaku.length ? berlaku.every((k) => req.body.hasil[k] === 'YA') : null;
      await query(
        "UPDATE audit_klinis_sampel SET hasil = ?, patuh_semua = ?, catatan = ?, status = 'SELESAI', pengaudit_id = ?, diaudit_at = NOW() WHERE id = ?",
        [JSON.stringify(req.body.hasil), patuh == null ? null : patuh ? 1 : 0, req.body.catatan ?? null, req.user.id, sid],
        conn,
      );
      await audit(req, { aksi: 'UPDATE', entitas: 'audit_klinis_sampel', entitasId: sid, data: { audit_id: id, hasil: req.body.hasil } }, conn);
    });
    return ok(res, { ...(await ambilSampelSatu(id, sid)) });
  },
);

auditKlinisRouter.post('/audit-klinis/:id/analisis', KELOLA, async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const a = await queryOne('SELECT status FROM audit_klinis WHERE id = ? FOR UPDATE', [id], conn);
    if (!a) throw NotFound('Audit klinis');
    if (a.status !== 'PENGUMPULAN') throw Conflict('Audit tidak sedang dalam tahap pengumpulan data');
    const s = await queryOne("SELECT COUNT(*) AS n, SUM(status = 'BELUM') AS belum FROM audit_klinis_sampel WHERE audit_id = ?", [id], conn);
    if (Number(s.belum ?? 0) > 0) throw Conflict(`${s.belum} sampel belum dinilai`);
    await query("UPDATE audit_klinis SET status = 'ANALISIS' WHERE id = ?", [id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'audit_klinis', entitasId: id, data: { status: 'ANALISIS' } }, conn);
  });
  return ok(res, await ambil(id));
});

auditKlinisRouter.post(
  '/audit-klinis/:id/selesai',
  KELOLA,
  validate({
    body: z.object({
      analisis: z.string({ error: 'Analisis wajib diisi' }).trim().min(10, 'Analisis minimal 10 karakter').max(10_000),
      rencana_perbaikan: z.string({ error: 'Rencana perbaikan wajib diisi' }).trim().min(10, 'Rencana perbaikan minimal 10 karakter').max(10_000),
      tanggal_reaudit: zx.optDate(),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    await transaction(async (conn) => {
      const a = await queryOne('SELECT status, periode_sampai FROM audit_klinis WHERE id = ? FOR UPDATE', [id], conn);
      if (!a) throw NotFound('Audit klinis');
      if (a.status !== 'ANALISIS') throw Conflict('Audit hanya dapat diselesaikan dari tahap analisis');
      if (b.tanggal_reaudit && b.tanggal_reaudit <= String(a.periode_sampai).slice(0, 10)) throw BadRequest('Tanggal re-audit harus setelah periode audit');
      await query(
        "UPDATE audit_klinis SET status = 'SELESAI', analisis = ?, rencana_perbaikan = ?, tanggal_reaudit = ?, selesai_oleh = ?, selesai_at = NOW() WHERE id = ?",
        [b.analisis, b.rencana_perbaikan, b.tanggal_reaudit ?? null, req.user.id, id],
        conn,
      );
      await audit(req, { aksi: 'UPDATE', entitas: 'audit_klinis', entitasId: id, data: { status: 'SELESAI', tanggal_reaudit: b.tanggal_reaudit ?? null } }, conn);
    });
    return ok(res, await ambil(id));
  },
);

auditKlinisRouter.post(
  '/audit-klinis/:id/reaudit',
  KELOLA,
  validate({ body: z.object({ periode_dari: zx.date(), periode_sampai: zx.date() }).superRefine(cekPeriode) }),
  async (req, res) => {
    const id = paramId(req);
    const baru = await transaction(async (conn) => {
      const a0 = await queryOne('SELECT * FROM audit_klinis WHERE id = ? FOR UPDATE', [id], conn);
      if (!a0) throw NotFound('Audit klinis');
      if (a0.status !== 'SELESAI') throw Conflict('Re-audit hanya dari audit yang sudah selesai');
      if (await queryOne("SELECT id FROM audit_klinis WHERE induk_id = ? AND status <> 'BATAL'", [id], conn)) throw Conflict('Re-audit untuk siklus ini sudah dibuat');
      const a = bentuk(a0);
      if (req.body.periode_dari <= String(a.periode_sampai).slice(0, 10)) throw BadRequest('Periode re-audit harus setelah periode audit sebelumnya');
      return simpanBaru(req, { ...a, periode_dari: req.body.periode_dari, periode_sampai: req.body.periode_sampai, judul: a.judul, besar_sampel: Number(a.besar_sampel) || 0 }, { induk: a }, conn);
    });
    return created(res, await ambil(baru));
  },
);

auditKlinisRouter.post('/audit-klinis/:id/batal', KELOLA, validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(5, 'Alasan minimal 5 karakter').max(255) }) }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const a = await queryOne('SELECT status FROM audit_klinis WHERE id = ? FOR UPDATE', [id], conn);
    if (!a) throw NotFound('Audit klinis');
    if (['SELESAI', 'BATAL'].includes(a.status)) throw Conflict(`Audit berstatus ${a.status} tidak dapat dibatalkan`);
    await query("UPDATE audit_klinis SET status = 'BATAL', analisis = CONCAT_WS('\\n', analisis, ?) WHERE id = ?", [`Dibatalkan: ${req.body.alasan}`, id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'audit_klinis', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } }, conn);
  });
  return ok(res, await ambil(id));
});
