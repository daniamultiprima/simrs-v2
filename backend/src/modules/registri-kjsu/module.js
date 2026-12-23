/**
 * REGISTRI KJSU — kanker, jantung, stroke, uronefrologi (N1-13) — /api/v1/registri-kjsu
 *
 *   GET  /opsi                      definisi (jenis, status, pilihan formulir)
 *   GET  /?jenis=&status=&q=&page=  worklist (kandidat otomatis + kasus) dengan tenggat 14 hari kerja (SE butir 7)
 *   POST /pindai {dari,sampai}      buat kandidat dari diagnosis ICD-10 pada rentang tanggal (data lama)
 *   POST /                          kasus manual {kunjungan_id, jenis, icd10_kode}
 *   GET  /ekspor?jenis=&dari=&sampai=&format=xlsx|csv   laporan bulanan untuk RS pengampu nasional (butir 8)
 *   GET  /:id                       detail + indikator waktu + status SATUSEHAT
 *   PUT  /:id {data, tanggal_diagnosis}   simpan draf (registrar)
 *   POST /:id/ajukan                ajukan verifikasi (cek kelengkapan per registri)
 *   POST /:id/verifikasi {setuju, catatan}  verifikator (dokter, BUKAN pengaju) — setuju → TERVERIFIKASI + kirim
 *   POST /:id/bukan-kasus {alasan} · POST /:id/buka-kembali
 *
 * Kandidat otomatis: event diagnosa.dibuat → ICD-10 dicocokkan registri.def.js#jenisDariIcd.
 * Peran (SE HK.02.02/D/46830/2024 butir 3): Registrar = registri.tulis, Verifikator = registri.verifikasi.
 * Kasus TERVERIFIKASI → fase SATUSEHAT REGISTRI (bila use case registri aktif), selain itu disimpan & diekspor.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { csvLine, xlsxBuffer } from '../../core/spreadsheet.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { parseRange } from '../billing/billing.service.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { antrekan, statusFase } from '../satusehat-usecase/usecase.service.js';
import {
  BATAS_HARI_KERJA, DASAR_DIAGNOSIS_KANKER, JENIS_REGISTRI, JENIS_STROKE, KATEGORI_JANTUNG, KATEGORI_URO, LOKASI_BATU, M_KANKER, N_KANKER,
  SKEMA_DATA, STADIUM_KANKER, STATUS_REGISTRI, T_KANKER, TERAPI_KANKER, cekKelengkapan, hariKerja, indikatorWaktu, jenisDariIcd, kunciKasus,
} from './registri.def.js';

const LIHAT = requirePermission('registri.lihat', 'registri.tulis', 'registri.verifikasi');
const TULIS = requirePermission('registri.tulis');
const VERIF = requirePermission('registri.verifikasi');
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? null);

/** Buat kandidat registri untuk satu diagnosis (idempoten: UNIQUE jenis+pasien+kunci). */
export async function buatKandidat({ diagnosaId, kunjunganId, icd10Kode, userId = null }) {
  const jenis = jenisDariIcd(icd10Kode);
  if (!jenis.length) return 0;
  const k = await queryOne("SELECT id, pasien_id, DATE(waktu_daftar) AS tanggal FROM kunjungan WHERE id = ? AND status <> 'BATAL'", [kunjunganId]);
  if (!k) return 0;
  let n = 0;
  for (const j of jenis) {
    const r = await query(
      `INSERT IGNORE INTO registri_kjsu_kasus (jenis, pasien_id, kunci, kunjungan_id, diagnosa_id, icd10_kode, tanggal_diagnosis, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'KANDIDAT', ?)`,
      [j, k.pasien_id, kunciKasus(j, icd10Kode), k.id, diagnosaId ?? null, String(icd10Kode).toUpperCase(), k.tanggal, userId],
    );
    n += r.affectedRows;
  }
  return n;
}

onEvent('diagnosa.dibuat', async ({ diagnosaId, kunjunganId, icd10Kode }) => {
  if (icd10Kode && kunjunganId) await buatKandidat({ diagnosaId, kunjunganId, icd10Kode });
});

const router = Router();
router.use(requireAuth);

router.get('/opsi', LIHAT, (_req, res) =>
  ok(res, {
    jenis: JENIS_REGISTRI,
    status: STATUS_REGISTRI,
    batas_hari_kerja: BATAS_HARI_KERJA,
    kanker: { t: T_KANKER, n: N_KANKER, m: M_KANKER, stadium: Object.fromEntries(Object.entries(STADIUM_KANKER).map(([k, v]) => [k, v[1]])), dasar: DASAR_DIAGNOSIS_KANKER, terapi: TERAPI_KANKER },
    stroke: { jenis: JENIS_STROKE },
    jantung: { kategori: KATEGORI_JANTUNG },
    uronefro: { kategori: KATEGORI_URO, lokasi_batu: Object.fromEntries(Object.entries(LOKASI_BATU).map(([k, v]) => [k, v[2]])) },
  }),
);

const SELECT = `
  SELECT r.id, r.jenis, r.pasien_id, r.kunjungan_id, r.icd10_kode, i.nama AS icd10_nama, r.tanggal_diagnosis, r.status, r.diajukan_at, r.verifikasi_at,
         r.catatan_verifikasi, r.alasan_bukan_kasus, r.updated_at, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir,
         k.no_registrasi, k.jenis AS kunjungan_jenis, DATE(k.waktu_daftar) AS tanggal_kunjungan, u.nama AS unit_nama,
         pr.nama AS registrar_nama, pv.nama AS verifikator_nama, sa.status AS satusehat_status
    FROM registri_kjsu_kasus r
    JOIN pasien p ON p.id = r.pasien_id
    JOIN kunjungan k ON k.id = r.kunjungan_id
    JOIN unit u ON u.id = k.unit_id
    LEFT JOIN icd10 i ON i.kode = r.icd10_kode
    LEFT JOIN pengguna pr ON pr.id = r.registrar_id
    LEFT JOIN pengguna pv ON pv.id = r.verifikator_id
    LEFT JOIN satusehat_antrian sa ON sa.kunjungan_id = r.kunjungan_id AND sa.resource = 'REGISTRI'`;
const tenggat = (r) => {
  if (['TERVERIFIKASI', 'BUKAN_KASUS'].includes(r.status)) return { ...r, sisa_hari_kerja: null };
  return { ...r, sisa_hari_kerja: BATAS_HARI_KERJA - hariKerja(r.tanggal_kunjungan, formatDate()) };
};

router.get('/', LIHAT, async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'r.tanggal_diagnosis', status: 'r.status' }, defaultSort: 'r.tanggal_diagnosis', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (JENIS_REGISTRI[req.query.jenis]) {
    where.push('r.jenis = ?');
    params.push(req.query.jenis);
  }
  if (STATUS_REGISTRI[req.query.status]) {
    where.push('r.status = ?');
    params.push(req.query.status);
  } else if (req.query.status === 'AKTIF') where.push("r.status IN ('KANDIDAT','DRAF','DIAJUKAN')");
  if (req.query.dari || req.query.sampai) {
    const { dari, sampai } = parseRange(req.query.dari, req.query.sampai, { defaultDays: 90 });
    where.push('r.tanggal_diagnosis BETWEEN ? AND ?');
    params.push(dari, sampai);
  }
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR r.icd10_kode LIKE ?)');
    params.push(likeParam(paging.search.toUpperCase()), likeParam(paging.search), likeParam(paging.search.toUpperCase()));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, rekap] = await Promise.all([
    query(`${SELECT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM registri_kjsu_kasus r JOIN pasien p ON p.id = r.pasien_id ${w}`, params),
    query('SELECT jenis, status, COUNT(*) AS jumlah FROM registri_kjsu_kasus GROUP BY jenis, status'),
  ]);
  ok(res, { rows: rows.map(tenggat), rekap }, pageMeta(paging, count.total));
});

const pindaiSchema = z
  .object({ dari: zx.date('Tanggal awal wajib diisi'), sampai: zx.date('Tanggal akhir wajib diisi') })
  .refine((b) => b.sampai >= b.dari, { path: ['sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
  .refine((b) => (new Date(b.sampai) - new Date(b.dari)) / 86_400_000 <= 92, { path: ['sampai'], message: 'Rentang maksimal 3 bulan' });

router.post('/pindai', TULIS, validate({ body: pindaiSchema }), async (req, res) => {
  const dx = await query(
    `SELECT d.id, d.kunjungan_id, d.icd10_kode FROM diagnosa d JOIN kunjungan k ON k.id = d.kunjungan_id
      WHERE k.status <> 'BATAL' AND k.waktu_daftar >= ? AND k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY) AND d.icd10_kode IS NOT NULL
        AND (d.icd10_kode REGEXP '^(C|D0|I0[5-9]|I1[0-5]|I2[0-5]|I6[0-4]|N|Q6[0-4]|M32)') ORDER BY d.id LIMIT 20000`,
    [req.body.dari, req.body.sampai],
  );
  let baru = 0;
  for (const d of dx) baru += await buatKandidat({ diagnosaId: d.id, kunjunganId: d.kunjungan_id, icd10Kode: d.icd10_kode, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'registri_kjsu_kasus', data: { pindai: req.body, diagnosis: dx.length, kandidat_baru: baru } });
  ok(res, { diagnosis: dx.length, kandidat_baru: baru });
});

const manualSchema = z.object({ kunjungan_id: zx.id('Kunjungan wajib dipilih'), jenis: z.enum(Object.keys(JENIS_REGISTRI)), icd10_kode: zx.str(10, 'Kode ICD-10 wajib diisi').transform((s) => s.toUpperCase()) });
router.post('/', TULIS, validate({ body: manualSchema }), async (req, res) => {
  const b = req.body;
  const k = await queryOne("SELECT id, pasien_id, DATE(waktu_daftar) AS tanggal FROM kunjungan WHERE id = ? AND status <> 'BATAL'", [b.kunjungan_id]);
  if (!k) throw ValidationError({ kunjungan_id: 'Kunjungan tidak ditemukan / batal' });
  await assertAksesPasien(req.user, k.pasien_id, { req, aksi: 'TULIS', sumber: 'Registri KJSU' });
  if (!(await queryOne('SELECT kode FROM icd10 WHERE kode = ?', [b.icd10_kode]))) throw ValidationError({ icd10_kode: 'Kode ICD-10 tidak ada di master' });
  if (!jenisDariIcd(b.icd10_kode).includes(b.jenis)) throw ValidationError({ icd10_kode: `Kode ${b.icd10_kode} di luar kriteria registri ${JENIS_REGISTRI[b.jenis].label}` });
  const dx = await queryOne('SELECT id FROM diagnosa WHERE kunjungan_id = ? AND icd10_kode = ? ORDER BY id LIMIT 1', [k.id, b.icd10_kode]);
  const r = await query(
    `INSERT IGNORE INTO registri_kjsu_kasus (jenis, pasien_id, kunci, kunjungan_id, diagnosa_id, icd10_kode, tanggal_diagnosis, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'DRAF', ?)`,
    [b.jenis, k.pasien_id, kunciKasus(b.jenis, b.icd10_kode), k.id, dx?.id ?? null, b.icd10_kode, k.tanggal, req.user.id],
  );
  if (!r.affectedRows) throw Conflict('Pasien ini sudah memiliki kasus registri yang sama');
  await audit(req, { aksi: 'CREATE', entitas: 'registri_kjsu_kasus', entitasId: r.insertId, data: b });
  created(res, { id: r.insertId });
});

// ---- Ekspor bulanan (sebelum /:id) -----------------------------------------------------------
const KOLOM_EKSPOR = {
  KANKER: [['topografi', 'Topografi ICD-O-3'], ['morfologi', 'Morfologi ICD-O-3'], ['grade', 'Grade'], ['lateralitas', 'Lateralitas'], ['dasar_diagnosis', 'Dasar diagnosis'], ['t', 'T'], ['n', 'N'], ['m', 'M'], ['stadium', 'Stadium'], ['edisi_staging', 'Edisi staging'], ['metastasis_lokasi', 'Lokasi metastasis'], ['terapi', 'Terapi']],
  STROKE: [['jenis_stroke', 'Jenis stroke'], ['waktu_onset', 'Onset'], ['wake_up', 'Wake-up stroke'], ['waktu_tiba', 'Tiba IGD'], ['nihss_masuk', 'NIHSS masuk'], ['nihss_pulang', 'NIHSS pulang'], ['mrs_pra', 'mRS pra-stroke'], ['mrs_pulang', 'mRS pulang'], ['disfagia', 'Disfagia'], ['waktu_ct', 'Waktu CT'], ['trombolisis', 'Trombolisis'], ['agen_trombolitik', 'Agen'], ['waktu_trombolisis', 'Waktu trombolisis'], ['trombektomi', 'Trombektomi'], ['pintu_ke_jarum', 'Door-to-needle (menit)'], ['onset_ke_pintu', 'Onset-to-door (menit)']],
  JANTUNG: [['kategori', 'Kategori'], ['waktu_onset', 'Onset'], ['waktu_tiba', 'Tiba'], ['ekg_st_elevasi', 'ST elevasi'], ['killip', 'Killip'], ['grace', 'GRACE'], ['reperfusi', 'Reperfusi'], ['pintu_ke_balon', 'Door-to-balloon (menit)'], ['pintu_ke_jarum', 'Door-to-needle (menit)'], ['derajat_hipertensi', 'Derajat hipertensi'], ['pjr_pencegahan', 'Pencegahan sekunder PJR']],
  URONEFRO: [['kategori', 'Kategori'], ['stadium_ckd', 'Stadium CKD'], ['egfr', 'eGFR'], ['hipertensi', 'Hipertensi'], ['dm', 'DM'], ['batu', 'Batu saluran kemih'], ['batu_lokasi', 'Lokasi batu'], ['hidronefrosis', 'Hidronefrosis'], ['dialisis', 'Terapi pengganti ginjal'], ['tanggal_mulai_dialisis', 'Mulai TPG'], ['akses_vaskular', 'Akses vaskular']],
};
const nilaiEkspor = (v) => (Array.isArray(v) ? v.map((t) => `${t.jenis}${t.tanggal_mulai ? ` ${t.tanggal_mulai}` : ''}`).join('; ') : typeof v === 'boolean' ? (v ? 'Ya' : 'Tidak') : v ?? '');

router.get('/ekspor', requirePermission('registri.ekspor'), async (req, res) => {
  const jenis = String(req.query.jenis ?? '');
  if (!JENIS_REGISTRI[jenis]) throw ValidationError({ jenis: 'Pilih jenis registri' });
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
  const { dari, sampai } = parseRange(req.query.dari, req.query.sampai, { defaultDays: 30 });
  const rows = await query(
    `SELECT r.*, p.no_rm, p.nik, p.nama, p.jenis_kelamin, p.tanggal_lahir, k.no_registrasi, pv.nama AS verifikator FROM registri_kjsu_kasus r
       JOIN pasien p ON p.id = r.pasien_id JOIN kunjungan k ON k.id = r.kunjungan_id LEFT JOIN pengguna pv ON pv.id = r.verifikator_id
      WHERE r.jenis = ? AND r.status = 'TERVERIFIKASI' AND r.tanggal_diagnosis BETWEEN ? AND ? ORDER BY r.tanggal_diagnosis, r.id`,
    [jenis, dari, sampai],
  );
  const kolom = KOLOM_EKSPOR[jenis];
  const columns = [
    { header: 'No', width: 6, format: 'number' }, { header: 'No. RM', width: 12 }, { header: 'NIK', width: 18 }, { header: 'Nama', width: 26 }, { header: 'JK', width: 5 },
    { header: 'Tanggal lahir', format: 'date' }, { header: 'No. registrasi', width: 16 }, { header: 'Tanggal diagnosis', format: 'date' }, { header: 'ICD-10', width: 9 },
    ...kolom.map(([, h]) => ({ header: h, width: Math.max(12, h.length + 2) })), { header: 'Status vital', width: 12 }, { header: 'Verifikator', width: 20 },
  ];
  const data = rows.map((r, i) => {
    const d = json(r.data) ?? {};
    const ind = indikatorWaktu(jenis, d);
    return [i + 1, r.no_rm, r.nik ?? '', r.nama, r.jenis_kelamin, String(r.tanggal_lahir ?? '').slice(0, 10), r.no_registrasi, String(r.tanggal_diagnosis).slice(0, 10), r.icd10_kode,
      ...kolom.map(([k]) => nilaiEkspor(k in ind ? ind[k] : d[k])), d.status_vital ?? '', r.verifikator ?? ''];
  });
  const rs = await getSetting('rumah_sakit').catch(() => null);
  const judul = `Registri ${JENIS_REGISTRI[jenis].label} — laporan ke ${JENIS_REGISTRI[jenis].pengampu}`;
  const subtitle = [[rs?.nama, rs?.kode_rs && `Kode RS ${rs.kode_rs}`].filter(Boolean).join(' · ') || null, `Periode ${dari} s.d. ${sampai} · dibuat ${formatDateTime()}`].filter(Boolean);
  await audit(req, { aksi: 'EKSPOR', entitas: 'registri_kjsu_kasus', data: { jenis, dari, sampai, format, baris: data.length } });
  const nama = `registri-${jenis.toLowerCase()}-${dari}_${sampai}.${format}`;
  res.setHeader('Content-Disposition', `attachment; filename="${nama}"; filename*=UTF-8''${encodeURIComponent(nama)}`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const baris = [judul, ...subtitle].map((t) => csvLine([t], ';'));
    baris.push(csvLine(columns.map((c) => c.header), ';'));
    for (const r of data) baris.push(csvLine(r, ';'));
    return res.send(`﻿${baris.join('')}`);
  }
  const buf = await xlsxBuffer({ sheetName: `registri-${jenis.toLowerCase()}`, title: judul.toUpperCase(), subtitle, columns }, data);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});

async function ambil(id, req, aksi = 'BACA') {
  const r = await queryOne(`${SELECT} WHERE r.id = ?`, [id]);
  if (!r) throw NotFound('Kasus registri');
  await assertAksesPasien(req.user, r.pasien_id, { req, aksi, sumber: 'Registri KJSU' });
  const full = await queryOne('SELECT data, registrar_id, verifikator_id FROM registri_kjsu_kasus WHERE id = ?', [id]);
  return { ...tenggat(r), data: json(full.data) ?? {}, registrar_id: full.registrar_id, verifikator_id: full.verifikator_id };
}

router.get('/:id', LIHAT, async (req, res) => {
  const r = await ambil(paramId(req), req);
  const [diagnosa, kirim] = await Promise.all([
    query('SELECT d.id, d.icd10_kode, i.nama, d.tipe FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = ? ORDER BY d.tipe = \'PRIMER\' DESC, d.id', [r.kunjungan_id]),
    r.status === 'TERVERIFIKASI' ? statusFase(r.kunjungan_id, 'REGISTRI') : null,
  ]);
  ok(res, { ...r, indikator: indikatorWaktu(r.jenis, r.data), kelengkapan: cekKelengkapan(r.jenis, r.data, r), diagnosa_kunjungan: diagnosa, satusehat: kirim });
});

const simpanSchema = z.object({ data: z.record(z.string(), z.any()), tanggal_diagnosis: zx.optDate() });
router.put('/:id', TULIS, validate({ body: simpanSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await ambil(id, req, 'TULIS');
  if (!['KANDIDAT', 'DRAF'].includes(r.status)) throw Conflict(`Kasus berstatus ${STATUS_REGISTRI[r.status]} — tidak dapat diubah`);
  const hasil = SKEMA_DATA[r.jenis].safeParse(req.body.data);
  if (!hasil.success) throw ValidationError(Object.fromEntries(hasil.error.issues.map((i) => [`data.${i.path.join('.')}`, i.message])));
  if (req.body.tanggal_diagnosis && req.body.tanggal_diagnosis > formatDate()) throw ValidationError({ tanggal_diagnosis: 'Tanggal diagnosis tidak boleh melebihi hari ini' });
  await query("UPDATE registri_kjsu_kasus SET data = ?, tanggal_diagnosis = COALESCE(?, tanggal_diagnosis), status = 'DRAF', updated_by = ? WHERE id = ? AND status IN ('KANDIDAT','DRAF')", [
    JSON.stringify(hasil.data), req.body.tanggal_diagnosis ?? null, req.user.id, id,
  ]);
  await audit(req, { aksi: 'UPDATE', entitas: 'registri_kjsu_kasus', entitasId: id, data: { jenis: r.jenis } });
  ok(res, { id, status: 'DRAF', kelengkapan: cekKelengkapan(r.jenis, hasil.data, { tanggal_diagnosis: req.body.tanggal_diagnosis ?? r.tanggal_diagnosis }) });
});

router.post('/:id/ajukan', TULIS, async (req, res) => {
  const id = paramId(req);
  const r = await ambil(id, req, 'TULIS');
  if (r.status !== 'DRAF') throw Conflict('Simpan formulir (draf) sebelum mengajukan verifikasi');
  const e = cekKelengkapan(r.jenis, r.data, r);
  if (Object.keys(e).length) throw ValidationError(Object.fromEntries(Object.entries(e).map(([k, v]) => [`data.${k}`, v])));
  const u = await query("UPDATE registri_kjsu_kasus SET status = 'DIAJUKAN', registrar_id = ?, diajukan_at = NOW(), catatan_verifikasi = NULL WHERE id = ? AND status = 'DRAF'", [req.user.id, id]);
  if (!u.affectedRows) throw Conflict('Status kasus berubah — muat ulang');
  await audit(req, { aksi: 'UPDATE', entitas: 'registri_kjsu_kasus', entitasId: id, data: { status: 'DIAJUKAN' } });
  ok(res, { id, status: 'DIAJUKAN' });
});

const verifSchema = z.object({ setuju: zx.bool(), catatan: zx.optStr(500) }).refine((b) => b.setuju || b.catatan, { path: ['catatan'], message: 'Tuliskan alasan pengembalian' });
router.post('/:id/verifikasi', VERIF, validate({ body: verifSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await ambil(id, req, 'TULIS');
  if (r.status !== 'DIAJUKAN') throw Conflict('Hanya kasus berstatus "Menunggu verifikasi" yang dapat diverifikasi');
  if (Number(r.registrar_id) === Number(req.user.id)) throw Forbidden('Verifikator harus berbeda dari registrar yang mengajukan');
  if (req.body.setuju) {
    const n = req.user.nakesId ? await queryOne("SELECT id FROM nakes WHERE id = ? AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') AND aktif = 1", [req.user.nakesId]) : null;
    if (!n) throw Forbidden('Verifikator registri harus dokter (akun tertaut data tenaga kesehatan berprofesi dokter)');
  }
  const status = req.body.setuju ? 'TERVERIFIKASI' : 'DRAF';
  await transaction(async (conn) => {
    const u = await query(
      "UPDATE registri_kjsu_kasus SET status = ?, verifikator_id = ?, verifikasi_at = IF(? = 'TERVERIFIKASI', NOW(), NULL), catatan_verifikasi = ? WHERE id = ? AND status = 'DIAJUKAN'",
      [status, req.user.id, status, req.body.catatan ?? null, id],
      conn,
    );
    if (!u.affectedRows) throw Conflict('Status kasus berubah — muat ulang');
  });
  await audit(req, { aksi: 'VERIFY', entitas: 'registri_kjsu_kasus', entitasId: id, data: { setuju: req.body.setuju, catatan: req.body.catatan ?? null } });
  if (status === 'TERVERIFIKASI') await antrekan(r.kunjungan_id, ['REGISTRI']);
  ok(res, { id, status });
});

router.post('/:id/bukan-kasus', TULIS, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const r = await ambil(id, req, 'TULIS');
  if (!['KANDIDAT', 'DRAF'].includes(r.status)) throw Conflict('Hanya kandidat/draf yang dapat ditandai bukan kasus');
  await query("UPDATE registri_kjsu_kasus SET status = 'BUKAN_KASUS', alasan_bukan_kasus = ?, updated_by = ? WHERE id = ?", [req.body.alasan, req.user.id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'registri_kjsu_kasus', entitasId: id, data: { status: 'BUKAN_KASUS', alasan: req.body.alasan } });
  ok(res, { id, status: 'BUKAN_KASUS' });
});

router.post('/:id/buka-kembali', TULIS, async (req, res) => {
  const id = paramId(req);
  const r = await ambil(id, req, 'TULIS');
  if (r.status !== 'BUKAN_KASUS') throw BadRequest('Hanya kasus "bukan kasus" yang dapat dibuka kembali');
  await query("UPDATE registri_kjsu_kasus SET status = 'KANDIDAT', alasan_bukan_kasus = NULL, updated_by = ? WHERE id = ?", [req.user.id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'registri_kjsu_kasus', entitasId: id, data: { status: 'KANDIDAT' } });
  ok(res, { id, status: 'KANDIDAT' });
});

export default { prefix: '/registri-kjsu', router };
