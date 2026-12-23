/**
 * KIA OBSTETRI (RSIA) — /api/v1/kia-obstetri
 *
 *   GET    /definisi                              opsi isian (onset, presentasi, metode induksi, cara persalinan,
 *                                                 kategori SC, grup Robson, target decision-to-incision)
 *   GET    /kunjungan/:kid/persalinan             { kunjungan, data|null, durasi, saran (dari kia_kelahiran) }
 *   PUT    /kunjungan/:kid/persalinan             simpan (upsert) ringkasan persalinan; grup Robson dihitung server
 *   DELETE /kunjungan/:kid/persalinan
 *   GET    /robson?dari&sampai[&format=csv]       tabel Robson (ukuran grup, angka SC per grup, kontribusi
 *                                                 absolut/relatif) + kepatuhan decision-to-incision SC
 *   GET    /gelang-bayi/:gkid                     identitas tambahan gelang bayi (ibu, No. RM ibu, waktu lahir, BB lahir)
 *                                                 untuk /cetak/gelang/<kunjungan bayi>
 *
 * Dasar: klasifikasi Robson = alat mutu WHO (Robson Classification Implementation Manual 2017; bukan
 * kewajiban regulasi Indonesia). Decision-to-incision SC kategori 1 ≤ 30 menit mengikuti pedoman PONEK
 * (KMK HK.01.07/MENKES/560/2025). Template persetujuan tindakan obstetri/neonatus ada di migrasi 809
 * (modul consent) — naskah wajib ditelaah Komite Medik RS sebelum dipakai.
 *
 * Izin: baca rme.lihat / pelaporan.lihat; tulis rme.tulis pada kunjungan aktif / masa tenggang
 * (kunjunganAkses 'TULIS'); laporan pelaporan.lihat / mutu.lihat; gelang mengikuti izin cetak gelang.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { csvLine } from '../../core/spreadsheet.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { paramKunjungan, guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import {
  CARA_PERSALINAN, GRUP_ROBSON, KATEGORI_SC, METODE_INDUKSI, ONSET, PRESENTASI, TARGET_DDI_MENIT,
  cekUrutanKala, durasiKala, klasifikasiRobson, menitDdi, rekapDdi, rekapRobson,
} from './robson.js';

const router = Router();
router.use(requireAuth);
router.param('kid', paramKunjungan());

const LIHAT = requirePermission('rme.lihat', 'pelaporan.lihat');
const TULIS = requirePermission('rme.tulis');
const LAPORAN = requirePermission('pelaporan.lihat', 'mutu.lihat');
const LIHAT_GELANG = requirePermission('rme.lihat', 'pendaftaran.lihat', 'rawat_inap.lihat', 'igd.lihat', 'rawat_jalan.lihat');

// -----------------------------------------------------------------------------
// Skema
// -----------------------------------------------------------------------------
const kosongNull = (v) => (v === '' ? null : v);
const optWaktu = () => z.preprocess(kosongNull, zx.datetimeLalu().nullable().optional());
const optEnum = (obj) => z.preprocess(kosongNull, z.enum(Object.keys(obj)).nullable().optional());
const optInt = (min, max, label) => zx.optNum(z.number().int(`${label} bilangan bulat`).min(min, `${label} ${min}–${max}`).max(max, `${label} ${min}–${max}`));

export const persalinanSchema = z
  .object({
    mulai_kala1_at: optWaktu(),
    pembukaan_lengkap_at: optWaktu(),
    lahir_bayi_at: optWaktu(),
    lahir_plasenta_at: optWaktu(),
    akhir_kala4_at: optWaktu(),
    paritas: optInt(0, 20, 'Paritas'),
    riwayat_sc: optInt(0, 10, 'Riwayat SC'),
    onset: optEnum(ONSET),
    induksi_metode: z.array(z.enum(Object.keys(METODE_INDUKSI))).max(5).default([]).transform((a) => [...new Set(a)]),
    jumlah_janin: optInt(1, 8, 'Jumlah janin'),
    presentasi: optEnum(PRESENTASI),
    usia_gestasi_minggu: optInt(20, 45, 'Usia gestasi'),
    cara_persalinan: optEnum(CARA_PERSALINAN),
    indikasi_sc: zx.optStr(500),
    sc_kategori: optInt(1, 4, 'Kategori SC'),
    sc_keputusan_at: optWaktu(),
    sc_insisi_at: optWaktu(),
    perdarahan_ml: optInt(0, 10_000, 'Perdarahan (ml)'),
    robekan_perineum: optInt(0, 4, 'Derajat robekan perineum'),
    catatan: zx.optStr(1000),
  })
  .superRefine((b, ctx) => {
    const add = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    for (const [k, msg] of Object.entries(cekUrutanKala(b))) add(k, msg);
    if (b.onset === 'INDUKSI' && !b.induksi_metode.length) add('induksi_metode', 'Pilih minimal satu metode induksi');
    if (b.onset !== 'INDUKSI' && b.induksi_metode.length) add('induksi_metode', 'Metode induksi hanya diisi bila awal persalinan = induksi');
    if (b.onset === 'SC_SEBELUM_PERSALINAN' && b.cara_persalinan && b.cara_persalinan !== 'SC') add('cara_persalinan', 'SC sebelum persalinan → cara persalinan harus SC');
    if (b.cara_persalinan === 'SC') {
      if (!b.indikasi_sc) add('indikasi_sc', 'Indikasi SC wajib diisi');
      if (!b.sc_kategori) add('sc_kategori', 'Kategori urgensi SC wajib dipilih');
    } else if (b.cara_persalinan) {
      for (const k of ['indikasi_sc', 'sc_kategori', 'sc_keputusan_at', 'sc_insisi_at']) if (b[k] !== null && b[k] !== undefined) add(k, 'Hanya diisi bila cara persalinan SC');
    }
    if (b.sc_keputusan_at && b.sc_insisi_at && menitDdi(b.sc_keputusan_at, b.sc_insisi_at) === null) add('sc_insisi_at', 'Waktu insisi tidak boleh sebelum waktu keputusan SC');
    if (b.sc_insisi_at && b.lahir_bayi_at && b.sc_insisi_at > b.lahir_bayi_at) add('lahir_bayi_at', 'Bayi lahir tidak boleh sebelum insisi SC');
    const r = klasifikasiRobson(b);
    if (r.galat) add(/riwayat|nulipara/i.test(r.galat) ? 'riwayat_sc' : 'paritas', r.galat);
  });

const KOLOM = [
  'mulai_kala1_at', 'pembukaan_lengkap_at', 'lahir_bayi_at', 'lahir_plasenta_at', 'akhir_kala4_at', 'paritas', 'riwayat_sc', 'onset', 'induksi_metode',
  'jumlah_janin', 'presentasi', 'usia_gestasi_minggu', 'cara_persalinan', 'indikasi_sc', 'sc_kategori', 'sc_keputusan_at', 'sc_insisi_at', 'perdarahan_ml',
  'robekan_perineum', 'catatan',
];
const nilai = (b) => KOLOM.map((c) => (c === 'induksi_metode' ? (b.induksi_metode.length ? JSON.stringify(b.induksi_metode) : null) : b[c] ?? null));

const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? []);
const bentuk = (r) => {
  if (!r) return null;
  const x = { ...r, induksi_metode: parseJson(r.induksi_metode) };
  const robson = klasifikasiRobson(x);
  return { ...x, durasi: durasiKala(x), ddi_menit: menitDdi(x.sc_keputusan_at, x.sc_insisi_at), robson_kurang: robson.kurang };
};
const ambil = (kid) => queryOne('SELECT * FROM kia_persalinan_ringkas WHERE kunjungan_id = ?', [kid]);

// -----------------------------------------------------------------------------
router.get('/definisi', requirePermission('rme.lihat', 'pelaporan.lihat', 'mutu.lihat'), (_req, res) => {
  const opsi = (o) => Object.entries(o).map(([value, label]) => ({ value, label }));
  ok(res, {
    onset: opsi(ONSET),
    presentasi: opsi(PRESENTASI),
    induksi_metode: opsi(METODE_INDUKSI),
    cara_persalinan: opsi(CARA_PERSALINAN),
    sc_kategori: Object.entries(KATEGORI_SC).map(([value, label]) => ({ value: Number(value), label })),
    robson: GRUP_ROBSON,
    target_ddi_menit: TARGET_DDI_MENIT,
  });
});

router.get('/kunjungan/:kid/persalinan', LIHAT, async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'BACA');
  const [row, lahir] = await Promise.all([
    ambil(kid),
    queryOne(
      `SELECT COUNT(*) AS n, MIN(waktu_lahir) AS lahir_bayi_at, MAX(jumlah_bayi) AS jumlah_janin, MAX(usia_gestasi_minggu) AS usia_gestasi_minggu,
              MAX(cara_lahir = 'SC') AS ada_sc, MIN(cara_lahir) AS cara_lahir
         FROM kia_kelahiran WHERE kunjungan_id = ?`,
      [kid],
    ),
  ]);
  const saran = lahir?.n
    ? {
        lahir_bayi_at: lahir.lahir_bayi_at,
        jumlah_janin: lahir.jumlah_janin !== null ? Number(lahir.jumlah_janin) : null,
        usia_gestasi_minggu: lahir.usia_gestasi_minggu !== null ? Number(lahir.usia_gestasi_minggu) : null,
        cara_persalinan: Number(lahir.ada_sc) ? 'SC' : lahir.cara_lahir,
      }
    : null;
  ok(res, { kunjungan: { id: k.id, jenis: k.jenis, jenis_kelamin: k.jenis_kelamin, pasien_id: k.pasien_id }, data: bentuk(row), saran });
});

router.put('/kunjungan/:kid/persalinan', TULIS, validate({ body: persalinanSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'TULIS');
  if (k.jenis_kelamin && k.jenis_kelamin !== 'P') throw ValidationError({ kunjungan_id: 'Ringkasan persalinan hanya untuk pasien perempuan' });
  const b = req.body;
  const robson = klasifikasiRobson(b).grup;
  await query(
    `INSERT INTO kia_persalinan_ringkas (kunjungan_id, pasien_id, ${KOLOM.join(', ')}, robson_group, created_by, updated_by)
     VALUES (?, ?, ${KOLOM.map(() => '?').join(', ')}, ?, ?, ?)
     ON DUPLICATE KEY UPDATE ${KOLOM.map((c) => `${c} = VALUES(${c})`).join(', ')}, robson_group = VALUES(robson_group), updated_by = VALUES(updated_by)`,
    [kid, k.pasien_id, ...nilai(b), robson, req.user.id, req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_persalinan_ringkas', entitasId: kid, data: { ...b, robson_group: robson } });
  ok(res, bentuk(await ambil(kid)));
});

router.delete('/kunjungan/:kid/persalinan', TULIS, async (req, res) => {
  const kid = paramId(req, 'kid');
  await kunjunganAkses(req, kid, 'TULIS');
  const lama = await ambil(kid);
  if (!lama) throw NotFound('Ringkasan persalinan');
  await query('DELETE FROM kia_persalinan_ringkas WHERE kunjungan_id = ?', [kid]);
  await audit(req, { aksi: 'DELETE', entitas: 'kia_persalinan_ringkas', entitasId: kid, data: { data_lama: lama } });
  ok(res, { ok: true });
});

// -----------------------------------------------------------------------------
// Laporan Robson & decision-to-incision
// -----------------------------------------------------------------------------
const TGL = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD');
const laporanQuery = z
  .object({ dari: TGL.optional(), sampai: TGL.optional(), format: z.enum(['json', 'csv']).default('json') })
  .refine((q) => !q.dari || !q.sampai || q.dari <= q.sampai, { path: ['sampai'], message: 'Tanggal akhir tidak boleh sebelum tanggal awal' });

/** Laporan periode (tanggal = waktu bayi lahir; bila kosong, tanggal pencatatan). */
export async function laporanRobson({ dari, sampai }) {
  const hariIni = formatDate();
  const d = dari ?? `${hariIni.slice(0, 7)}-01`;
  const s = sampai ?? hariIni;
  const rows = await query(
    `SELECT p.kunjungan_id, p.robson_group, p.cara_persalinan, p.sc_kategori, p.sc_keputusan_at, p.sc_insisi_at, p.lahir_bayi_at, k.no_registrasi
       FROM kia_persalinan_ringkas p JOIN kunjungan k ON k.id = p.kunjungan_id
      WHERE COALESCE(p.lahir_bayi_at, p.created_at) >= ? AND COALESCE(p.lahir_bayi_at, p.created_at) < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY COALESCE(p.lahir_bayi_at, p.created_at)`,
    [d, s],
  );
  // Baris tanpa cara persalinan belum bisa dihitung angka SC-nya → tidak terklasifikasi.
  const robson = rekapRobson(rows.map((r) => ({ robson_group: r.cara_persalinan ? r.robson_group : null, sc: r.cara_persalinan === 'SC' })));
  const sc = rows.filter((r) => r.cara_persalinan === 'SC');
  const ddi = rekapDdi(sc);
  const melebihi = sc
    .map((r) => ({ kunjungan_id: r.kunjungan_id, no_registrasi: r.no_registrasi, kategori: Number(r.sc_kategori), menit: menitDdi(r.sc_keputusan_at, r.sc_insisi_at), target: TARGET_DDI_MENIT[Number(r.sc_kategori)] ?? null }))
    .filter((r) => r.target !== null && (r.menit === null || r.menit > r.target));
  return { periode: { dari: d, sampai: s }, jumlah_catatan: rows.length, robson, ddi, ddi_tidak_sesuai: melebihi, target_ddi_menit: TARGET_DDI_MENIT };
}

router.get('/robson', LAPORAN, async (req, res) => {
  const p = laporanQuery.safeParse(req.query);
  if (!p.success) throw ValidationError(Object.fromEntries(p.error.issues.map((i) => [i.path.join('.') || 'query', i.message])));
  const r = await laporanRobson(p.data);
  if (p.data.format !== 'csv') return ok(res, r);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="robson-${r.periode.dari}_${r.periode.sampai}.csv"`);
  const baris = [];
  baris.push(csvLine([`Klasifikasi Robson (WHO, alat mutu) periode ${r.periode.dari} s.d. ${r.periode.sampai}`]));
  baris.push(csvLine(['Grup', 'Keterangan', 'Jumlah persalinan', 'Jumlah SC', 'Ukuran relatif (%)', 'Angka SC grup (%)', 'Kontribusi absolut (%)', 'Kontribusi relatif (%)']));
  const tulis = (g) => baris.push(csvLine([g.grup, g.label, g.n, g.sc, g.ukuran_relatif_pct, g.angka_sc_pct, g.kontribusi_absolut_pct, g.kontribusi_relatif_pct]));
  for (const g of r.robson.grup) {
    tulis(g);
    for (const s of g.sub ?? []) tulis(s);
  }
  baris.push(csvLine(['Total', '', r.robson.total, r.robson.total_sc, r.robson.total ? 100 : null, r.robson.angka_sc_pct, r.robson.angka_sc_pct, r.robson.total_sc ? 100 : null]));
  baris.push(csvLine(['Tidak terklasifikasi (data belum lengkap)', '', r.robson.tidak_terklasifikasi]));
  baris.push(csvLine([]));
  baris.push(csvLine(['Decision-to-incision SC (target kategori 1 ≤ 30 menit — PONEK KMK HK.01.07/MENKES/560/2025)']));
  baris.push(csvLine(['Kategori', 'Keterangan', 'Jumlah SC', 'Waktu lengkap', 'Median (menit)', 'Maks (menit)', 'Target (menit)', 'Sesuai target', 'Kepatuhan (%)']));
  for (const x of r.ddi) baris.push(csvLine([x.kategori, x.label, x.n, x.n_lengkap, x.median_menit, x.maks_menit, x.target_menit, x.patuh, x.kepatuhan_pct]));
  if (r.ddi_tidak_sesuai.length) {
    baris.push(csvLine([]));
    baris.push(csvLine(['SC melebihi target / waktu tidak lengkap', 'No. registrasi', 'Kategori', 'Menit']));
    for (const x of r.ddi_tidak_sesuai) baris.push(csvLine(['', x.no_registrasi, x.kategori, x.menit ?? 'waktu tidak lengkap']));
  }
  return res.send(`﻿${baris.join('')}`);
});

// -----------------------------------------------------------------------------
// Gelang bayi: identitas ibu & data lahir (dibaca dari pasien.ibu_pasien_id / kia_kelahiran)
// -----------------------------------------------------------------------------
router.get('/gelang-bayi/:gkid', LIHAT_GELANG, guardKunjungan('gkid', { aksi: 'CETAK' }), async (req, res) => {
  const kid = paramId(req, 'gkid');
  const b = await queryOne(
    `SELECT p.id, p.no_rm, p.nama, p.jenis_kelamin, DATE_FORMAT(p.tanggal_lahir, '%Y-%m-%d') AS tanggal_lahir, p.jam_lahir, p.kelahiran_ke, p.ibu_pasien_id, p.nama_ibu
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
    [kid],
  );
  if (!b) throw NotFound('Kunjungan');
  const lahir = await queryOne(
    `SELECT id, kunjungan_id, ibu_pasien_id, urutan, jumlah_bayi, waktu_lahir, jenis_kelamin, berat_lahir_gram
       FROM kia_kelahiran WHERE bayi_pasien_id = ? ORDER BY id DESC LIMIT 1`,
    [b.id],
  );
  const ibuId = b.ibu_pasien_id ?? lahir?.ibu_pasien_id ?? null;
  const ibu = ibuId ? await queryOne('SELECT id, no_rm, nama FROM pasien WHERE id = ?', [ibuId]) : null;
  const waktuLahir = lahir?.waktu_lahir ?? (b.tanggal_lahir ? `${b.tanggal_lahir}${b.jam_lahir ? ` ${String(b.jam_lahir).slice(0, 8)}` : ''}` : null);
  ok(res, {
    bayi: { pasien_id: b.id, no_rm: b.no_rm, nama: b.nama, jenis_kelamin: b.jenis_kelamin, waktu_lahir: waktuLahir, jam_lahir_tercatat: Boolean(lahir?.waktu_lahir || b.jam_lahir), kelahiran_ke: b.kelahiran_ke },
    ibu: ibu ? { pasien_id: ibu.id, no_rm: ibu.no_rm, nama: ibu.nama } : b.nama_ibu ? { pasien_id: null, no_rm: null, nama: b.nama_ibu } : null,
    kelahiran: lahir ? { id: lahir.id, urutan: lahir.urutan, jumlah_bayi: lahir.jumlah_bayi, berat_lahir_gram: lahir.berat_lahir_gram } : null,
  });
});

export default { prefix: '/kia-obstetri', router };
