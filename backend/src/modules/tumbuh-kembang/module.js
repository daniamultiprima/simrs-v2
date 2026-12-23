/**
 * TUMBUH KEMBANG ANAK — /api/v1/tumbuh-kembang (migrasi 808)
 * Pertumbuhan: antropometri dengan z-skor WHO OTOMATIS (Permenkes 2/2020; WHO 2006 0–< 60 bln, WHO 2007 5–19 th).
 * Perkembangan: skrining SDIDTK (Permenkes 66/2014: KPSP, TDD, TDL, KMME, CHAT, GPPH) dengan skor & interpretasi.
 *
 *   GET    /referensi                          kategori (tabel ambang + sumber), jadwal KPSP, kelompok TDD, label hasil
 *   GET    /instrumen?jenis=&kelompok=         butir instrumen aktif (tk_instrumen_item)
 *   POST   /instrumen                          tambah/ubah butir (upsert jenis+kelompok+nomor) — izin master.kelola
 *   POST   /hitung                             pratinjau z-skor & kategori (form, tanpa menyimpan)
 *   GET    /kurva?indikator=&jk=&ukur=&sampai_bulan=   garis SD WHO (−3..+3) untuk grafik
 *   GET    /pasien/:pid                        ringkasan: pasien, umur, saran (cara ukur, instrumen berlaku), seri pengukuran, skrining
 *   GET    /pasien/:pid/pengukuran             seri pertumbuhan (urut tanggal) + z-skor & kategori
 *   GET    /pasien/:pid/skrining               riwayat skrining
 *   GET    /pengukuran/:uid · POST /pengukuran · PATCH /pengukuran/:uid · DELETE /pengukuran/:uid { alasan }
 *   GET    /skrining/:sid   · POST /skrining   · PATCH /skrining/:sid   · DELETE /skrining/:sid { alasan }
 *   GET    /register?dari=&sampai=&kategori=&kelompok=&q=&page=&limit=&format=csv
 *          register risiko stunting/wasting/underweight/gizi buruk/gizi lebih per periode (+ rekap anak unik; CSV)
 *
 * Izin: baca rme.lihat (atau rme.tulis); tulis rme.tulis. Akses pasien/kunjungan diperiksa terpusat (rahasia,
 * pembatasan unit, log akses RM); data dengan kunjungan hanya dapat ditulis selama kunjungan aktif/masa tenggang.
 * Semua perubahan tercatat di audit_log. Portal orang tua: ./portal.js (dipasang oleh modul portal).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, NotFound, ValidationError } from '../../core/errors.js';
import { csvLine } from '../../core/spreadsheet.js';
import { maskPribadi } from '../../core/mask.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien, paramDariTabel } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { formatDate } from '../../utils/date.js';
import { KATEGORI, BATAS_FLAG } from './kategori.js';
import { GARIS_SD, INDIKATOR, hitungAntropometri, kurva, umurHari } from './zscore.js';
import { DOMAIN, HASIL, JADWAL_KPSP, JENIS, JENIS_LABEL, KELOMPOK_TDD, UMUR_INSTRUMEN } from './skrining.rules.js';
import * as svc from './tumbuh-kembang.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('rme.lihat', 'rme.tulis');
const TULIS = requirePermission('rme.tulis');

router.param('pid', async (req, _res, next, value) => {
  try {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) throw NotFound('Pasien');
    await assertAksesPasien(req.user, id, { req, sumber: 'Tumbuh kembang anak' });
    next();
  } catch (e) {
    next(e);
  }
});
router.param('uid', paramDariTabel('tk_pengukuran', { pasienCol: 'pasien_id' }));
router.param('sid', paramDariTabel('tk_skrining', { pasienCol: 'pasien_id' }));

const idParam = (req, nama) => {
  const id = Number(req.params[nama]);
  if (!Number.isSafeInteger(id) || id <= 0) throw NotFound('Data');
  return id;
};

/** Akses tulis: dengan kunjungan → kunjungan aktif/masa tenggang; tanpa → akses data pasien. */
async function aksesTulis(req, pasienId, kunjunganId, sumber) {
  if (kunjunganId) {
    const k = await kunjunganAkses(req, kunjunganId, 'TULIS');
    if (Number(k.pasien_id) !== Number(pasienId)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien ini' });
  } else {
    await assertAksesPasien(req.user, pasienId, { req, aksi: 'TULIS', sumber });
  }
}

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') });

// =============================================================================
// REFERENSI & INSTRUMEN
// =============================================================================
router.get('/referensi', LIHAT, (_req, res) =>
  ok(res, {
    kategori: KATEGORI,
    batas_flag: BATAS_FLAG,
    indikator: INDIKATOR,
    garis_sd: GARIS_SD,
    skrining: {
      jenis: JENIS.map((j) => ({ jenis: j, label: JENIS_LABEL[j], umur_bulan: UMUR_INSTRUMEN[j] })),
      jadwal_kpsp: JADWAL_KPSP,
      kelompok_tdd: KELOMPOK_TDD,
      domain: DOMAIN,
      hasil: HASIL,
    },
    register: Object.fromEntries(Object.entries(svc.KATEGORI_REGISTER).map(([k, v]) => [k, v.label])),
    sumber: {
      antropometri: 'Permenkes 2/2020 Standar Antropometri Anak (WHO Child Growth Standards 2006; WHO Growth Reference 2007)',
      lms: 'Tabel LMS resmi WHO dari paket R anthro & anthroplus (WorldHealthOrganization di GitHub) — lihat data/konversi-lms.mjs',
      sdidtk: 'Permenkes 66/2014 Pemantauan Pertumbuhan, Perkembangan, dan Gangguan Tumbuh Kembang Anak (lampiran)',
    },
  }),
);

router.get('/instrumen', LIHAT, validate({ query: z.object({ jenis: z.enum(JENIS).optional(), kelompok: z.string().trim().max(10).optional() }) }), async (req, res) =>
  ok(res, await svc.itemInstrumen(req.validQuery.jenis, req.validQuery.kelompok)),
);

const instrumenSchema = z
  .object({
    jenis: z.enum(JENIS),
    kelompok: z.string().trim().min(1).max(10).default('-'),
    nomor: zx.num(z.number().int().min(1).max(30)),
    kode: zx.optStr(10),
    teks: zx.str(2000, 'Teks butir wajib diisi'),
    domain: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(DOMAIN)).nullable().optional()),
    sumber: zx.optStr(255),
    sampel: zx.bool().default(false),
    aktif: zx.bool().default(true),
  })
  .superRefine((b, ctx) => {
    if (b.jenis === 'KPSP' && !JADWAL_KPSP.includes(Number(b.kelompok))) ctx.addIssue({ code: 'custom', path: ['kelompok'], message: `Kelompok KPSP: ${JADWAL_KPSP.join(', ')}` });
    if (b.jenis === 'KPSP' && !b.domain) ctx.addIssue({ code: 'custom', path: ['domain'], message: 'Domain KPSP wajib dipilih' });
    if (b.jenis === 'TDD' && !KELOMPOK_TDD.some((k) => k.kode === b.kelompok)) ctx.addIssue({ code: 'custom', path: ['kelompok'], message: `Kelompok TDD: ${KELOMPOK_TDD.map((k) => k.kode).join(', ')}` });
    if (!['KPSP', 'TDD'].includes(b.jenis) && b.kelompok !== '-') ctx.addIssue({ code: 'custom', path: ['kelompok'], message: 'Instrumen ini tanpa kelompok umur (isi "-")' });
    if (b.jenis === 'TDL') ctx.addIssue({ code: 'custom', path: ['jenis'], message: 'TDL tidak memakai butir pertanyaan' });
  });
router.post('/instrumen', requirePermission('master.kelola'), validate({ body: instrumenSchema }), async (req, res) => {
  const b = req.body;
  await query(
    `INSERT INTO tk_instrumen_item (jenis, kelompok, nomor, kode, teks, domain, sumber, sampel, aktif) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE kode = VALUES(kode), teks = VALUES(teks), domain = VALUES(domain), sumber = VALUES(sumber), sampel = VALUES(sampel), aktif = VALUES(aktif)`,
    [b.jenis, b.kelompok, b.nomor, b.kode ?? null, b.teks, b.domain ?? null, b.sumber ?? null, b.sampel ? 1 : 0, b.aktif ? 1 : 0],
  );
  const row = await queryOne('SELECT * FROM tk_instrumen_item WHERE jenis = ? AND kelompok = ? AND nomor = ?', [b.jenis, b.kelompok, b.nomor]);
  await audit(req, { aksi: 'UPDATE', entitas: 'tk_instrumen_item', entitasId: row.id, data: b });
  return ok(res, row);
});

// =============================================================================
// Z-SKOR & KURVA
// =============================================================================
const ukurDasar = {
  bb_kg: zx.optNum(z.number().min(0.3, 'BB minimal 0,3 kg').max(250, 'BB maksimal 250 kg')),
  pb_tb_cm: zx.optNum(z.number().min(25, 'PB/TB minimal 25 cm').max(230, 'PB/TB maksimal 230 cm')),
  cara_ukur: z.preprocess((v) => (v === '' ? null : v), z.enum(['TERLENTANG', 'BERDIRI']).nullable().optional()),
  lk_cm: zx.optNum(z.number().min(20, 'LK minimal 20 cm').max(70, 'LK maksimal 70 cm')),
  lila_cm: zx.optNum(z.number().min(5, 'LiLA minimal 5 cm').max(50, 'LiLA maksimal 50 cm')),
  edema: zx.bool().default(false),
};
const cekIsiUkur = (b, ctx) => {
  if ([b.bb_kg, b.pb_tb_cm, b.lk_cm, b.lila_cm].every((v) => v === null || v === undefined)) ctx.addIssue({ code: 'custom', path: ['bb_kg'], message: 'Isi minimal satu hasil ukur (BB, PB/TB, LK, atau LiLA)' });
  if (b.pb_tb_cm !== null && b.pb_tb_cm !== undefined && !b.cara_ukur) ctx.addIssue({ code: 'custom', path: ['cara_ukur'], message: 'Cara ukur (terlentang/berdiri) wajib dipilih bila PB/TB diisi' });
};

const hitungSchema = z
  .object({
    pasien_id: zx.optId(),
    jenis_kelamin: z.enum(['L', 'P']).optional(),
    tanggal_lahir: zx.optDate(),
    tanggal: zx.optDate(),
    ...ukurDasar,
  })
  .superRefine((b, ctx) => {
    if (!b.pasien_id && (!b.jenis_kelamin || !b.tanggal_lahir)) ctx.addIssue({ code: 'custom', path: ['pasien_id'], message: 'Pilih pasien, atau isi jenis kelamin & tanggal lahir' });
  });
router.post('/hitung', LIHAT, validate({ body: hitungSchema }), async (req, res) => {
  const b = req.body;
  let jk = b.jenis_kelamin;
  let lahir = b.tanggal_lahir;
  if (b.pasien_id) {
    await assertAksesPasien(req.user, b.pasien_id, { req, sumber: 'Tumbuh kembang anak' });
    const p = await svc.pasienAnak(b.pasien_id);
    jk = p.jenis_kelamin;
    lahir = p.tanggal_lahir;
  }
  const tanggal = b.tanggal ?? formatDate();
  const hari = umurHari(lahir, tanggal);
  if (hari === null) throw ValidationError({ tanggal: 'Tanggal ukur sebelum tanggal lahir' });
  return ok(res, hitungAntropometri({ ...b, jenis_kelamin: jk, umur_hari: hari }));
});

router.get(
  '/kurva',
  LIHAT,
  validate({
    query: z.object({
      indikator: z.enum(['bb_u', 'tb_u', 'bb_tb', 'imt_u', 'lk_u', 'lila_u']),
      jk: z.enum(['L', 'P']),
      ukur: z.enum(['PB', 'TB']).default('PB'),
      sampai_bulan: z.coerce.number().int().min(6).max(228).default(60),
    }),
  }),
  (req, res) => {
    const q = req.validQuery;
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return ok(res, { indikator: q.indikator, jk: q.jk, ukur: q.indikator === 'bb_tb' ? q.ukur : null, x: q.indikator === 'bb_tb' ? 'cm' : 'bulan', titik: kurva(q.indikator, q.jk, { ukur: q.ukur, sampaiBulan: q.sampai_bulan }) });
  },
);

// =============================================================================
// PASIEN
// =============================================================================
router.get('/pasien/:pid', LIHAT, async (req, res) => {
  const pid = idParam(req, 'pid');
  const p = await svc.pasienAnak(pid, { wajibLengkap: false });
  const [pengukuran, skrining] = await Promise.all([svc.seriPengukuran(pid), svc.daftarSkrining(pid)]);
  return ok(res, { pasien: maskPribadi(p, req.user), ...svc.ringkasUmur(p), pengukuran, skrining });
});
router.get('/pasien/:pid/pengukuran', LIHAT, async (req, res) => ok(res, await svc.seriPengukuran(idParam(req, 'pid'))));
router.get('/pasien/:pid/skrining', LIHAT, async (req, res) => ok(res, await svc.daftarSkrining(idParam(req, 'pid'))));

// =============================================================================
// PENGUKURAN
// =============================================================================
const pengukuranSchema = z
  .object({
    pasien_id: zx.id('Pasien wajib dipilih'),
    kunjungan_id: zx.optId(),
    tanggal: zx.dateLalu('Tanggal ukur wajib diisi'),
    ...ukurDasar,
    petugas_id: zx.optId(),
    catatan: zx.optStr(500),
  })
  .superRefine(cekIsiUkur);
const pengukuranUbahSchema = partialUpdate(
  z.object({ kunjungan_id: zx.optId(), tanggal: zx.dateLalu('Tanggal ukur wajib diisi'), ...ukurDasar, edema: zx.bool().optional(), petugas_id: zx.optId(), catatan: zx.optStr(500) }),
);

router.get('/pengukuran/:uid', LIHAT, async (req, res) => ok(res, await svc.getPengukuran(idParam(req, 'uid'))));

router.post('/pengukuran', TULIS, validate({ body: pengukuranSchema }), async (req, res) => {
  const d = { ...req.body };
  await aksesTulis(req, d.pasien_id, d.kunjungan_id, 'Pengukuran tumbuh kembang');
  const p = await svc.pasienAnak(d.pasien_id);
  await svc.cekKunjunganPasien(d.kunjungan_id, d.pasien_id);
  d.petugas_id = d.petugas_id ?? req.user.nakesId ?? null;
  svc.lengkapiPengukuran(d, p);
  const id = await svc.simpanPengukuranBaru(d, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'tk_pengukuran', entitasId: id, data: d });
  return created(res, await svc.getPengukuran(id));
});

router.patch('/pengukuran/:uid', TULIS, validate({ body: pengukuranUbahSchema }), async (req, res) => {
  const id = idParam(req, 'uid');
  const lama = await queryOne('SELECT * FROM tk_pengukuran WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!lama) throw NotFound('Data pengukuran');
  const d = { ...lama, tanggal: String(lama.tanggal).slice(0, 10), edema: Boolean(Number(lama.edema)), ...Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) };
  await aksesTulis(req, d.pasien_id, lama.kunjungan_id, 'Pengukuran tumbuh kembang');
  if (d.kunjungan_id && Number(d.kunjungan_id) !== Number(lama.kunjungan_id ?? 0)) await aksesTulis(req, d.pasien_id, d.kunjungan_id, 'Pengukuran tumbuh kembang');
  const issues = [];
  cekIsiUkur(d, { addIssue: (i) => issues.push(i) });
  if (issues.length) throw ValidationError(Object.fromEntries(issues.map((i) => [i.path[0], i.message])));
  const p = await svc.pasienAnak(d.pasien_id);
  await svc.cekKunjunganPasien(d.kunjungan_id, d.pasien_id);
  svc.lengkapiPengukuran(d, p);
  await svc.ubahPengukuran(id, d);
  await audit(req, { aksi: 'UPDATE', entitas: 'tk_pengukuran', entitasId: id, data: req.body });
  return ok(res, await svc.getPengukuran(id));
});

router.delete('/pengukuran/:uid', TULIS, validate({ body: alasanSchema }), async (req, res) => {
  const id = idParam(req, 'uid');
  const lama = await queryOne('SELECT pasien_id, kunjungan_id FROM tk_pengukuran WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!lama) throw NotFound('Data pengukuran');
  await aksesTulis(req, lama.pasien_id, lama.kunjungan_id, 'Pengukuran tumbuh kembang');
  await query('UPDATE tk_pengukuran SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'tk_pengukuran', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});

// =============================================================================
// SKRINING
// =============================================================================
const jawabanSchema = z
  .record(z.string().max(30), z.union([z.boolean(), z.number(), z.string().max(20), z.null(), z.record(z.string().max(40), z.number())]))
  .refine((o) => JSON.stringify(o).length <= 4000, 'Jawaban terlalu panjang');
const skriningSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  kunjungan_id: zx.optId(),
  tanggal: zx.dateLalu('Tanggal skrining wajib diisi'),
  jenis: z.enum(JENIS, { error: 'Jenis skrining wajib dipilih' }),
  kelompok: z.preprocess((v) => (v === '' || v === null ? undefined : String(v)), z.string().max(10).optional()),
  jawaban: jawabanSchema,
  tindak_lanjut: zx.optStr(500),
  catatan: zx.optStr(500),
  petugas_id: zx.optId(),
});
const skriningUbahSchema = partialUpdate(skriningSchema.omit({ pasien_id: true, jenis: true }));

router.get('/skrining/:sid', LIHAT, async (req, res) => ok(res, await svc.getSkrining(idParam(req, 'sid'))));

router.post('/skrining', TULIS, validate({ body: skriningSchema }), async (req, res) => {
  const d = { ...req.body };
  await aksesTulis(req, d.pasien_id, d.kunjungan_id, 'Skrining perkembangan');
  const p = await svc.pasienAnak(d.pasien_id);
  await svc.cekKunjunganPasien(d.kunjungan_id, d.pasien_id);
  d.petugas_id = d.petugas_id ?? req.user.nakesId ?? null;
  await svc.lengkapiSkrining(d, p);
  const id = await svc.simpanSkriningBaru(d, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'tk_skrining', entitasId: id, data: { jenis: d.jenis, kelompok: d.kelompok, skor: d.skor, hasil: d.hasil } });
  return created(res, await svc.getSkrining(id));
});

router.patch('/skrining/:sid', TULIS, validate({ body: skriningUbahSchema }), async (req, res) => {
  const id = idParam(req, 'sid');
  const lama = await queryOne('SELECT * FROM tk_skrining WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!lama) throw NotFound('Data skrining');
  const ubah = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  const d = {
    ...lama,
    tanggal: String(lama.tanggal).slice(0, 10),
    jawaban: typeof lama.jawaban === 'string' ? JSON.parse(lama.jawaban) : lama.jawaban,
    // Tindak lanjut otomatis dihitung ulang bila jawaban berubah & tidak diisi manual.
    tindak_lanjut: 'jawaban' in ubah && !('tindak_lanjut' in ubah) ? null : lama.tindak_lanjut,
    ...ubah,
  };
  await aksesTulis(req, d.pasien_id, lama.kunjungan_id, 'Skrining perkembangan');
  if (d.kunjungan_id && Number(d.kunjungan_id) !== Number(lama.kunjungan_id ?? 0)) await aksesTulis(req, d.pasien_id, d.kunjungan_id, 'Skrining perkembangan');
  const p = await svc.pasienAnak(d.pasien_id);
  await svc.cekKunjunganPasien(d.kunjungan_id, d.pasien_id);
  if (!('kelompok' in ubah) && !('tanggal' in ubah)) d.kelompok = lama.kelompok;
  else if (!('kelompok' in ubah)) d.kelompok = undefined;
  await svc.lengkapiSkrining(d, p, { id });
  await svc.ubahSkrining(id, d);
  await audit(req, { aksi: 'UPDATE', entitas: 'tk_skrining', entitasId: id, data: { ...ubah, hasil: d.hasil } });
  return ok(res, await svc.getSkrining(id));
});

router.delete('/skrining/:sid', TULIS, validate({ body: alasanSchema }), async (req, res) => {
  const id = idParam(req, 'sid');
  const lama = await queryOne('SELECT pasien_id, kunjungan_id FROM tk_skrining WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!lama) throw NotFound('Data skrining');
  await aksesTulis(req, lama.pasien_id, lama.kunjungan_id, 'Skrining perkembangan');
  await query('UPDATE tk_skrining SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'tk_skrining', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});

// =============================================================================
// REGISTER (stunting / wasting / underweight / gizi buruk / gizi lebih) + CSV
// =============================================================================
const registerQuery = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  kategori: z.enum(Object.keys(svc.KATEGORI_REGISTER)).default('BERISIKO'),
  kelompok: z.enum(['BALITA', 'ANAK']).optional(),
  q: z.string().trim().max(60).optional(),
  format: z.enum(['json', 'csv']).default('json'),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
router.get('/register', LIHAT, validate({ query: registerQuery }), async (req, res) => {
  const q = req.validQuery;
  const sampai = q.sampai ?? formatDate();
  const dari = q.dari ?? `${sampai.slice(0, 8)}01`;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if (Date.parse(sampai) - Date.parse(dari) > 366 * 86_400_000) throw ValidationError({ sampai: 'Periode maksimal 1 tahun' });
  const f = svc.filterRegister({ ...q, dari, sampai });
  if (q.format === 'csv') {
    const rows = await query(`${svc.SELECT_REGISTER} WHERE ${f.where} ORDER BY t.tanggal, p.nama, t.id LIMIT 20000`, f.params);
    const data = maskPribadi(rows, req.user);
    await audit(req, { aksi: 'EXPORT', entitas: 'tk_pengukuran', data: { dari, sampai, kategori: q.kategori, kelompok: q.kelompok ?? null, baris: rows.length } });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="register-tumbuh-kembang-${q.kategori.toLowerCase()}-${dari}-${sampai}.csv"`);
    const kepala = csvLine([`Register tumbuh kembang anak — ${svc.KATEGORI_REGISTER[q.kategori].label} — ${dari} s.d. ${sampai}. Z-skor WHO (Permenkes 2/2020).`]);
    return res.send(`﻿${kepala}${csvLine(svc.KEPALA_CSV_REGISTER)}${data.map((r) => csvLine(svc.barisCsvRegister(r))).join('')}`);
  }
  const paging = parsePaging(req.query, { sortable: { tanggal: 't.tanggal', nama: 'p.nama', umur: 't.umur_hari' }, defaultSort: 't.tanggal', defaultDir: 'DESC' });
  const [rows, total, rekap] = await Promise.all([
    query(`${svc.SELECT_REGISTER} WHERE ${f.where} ${paging.orderSql}, t.id DESC LIMIT ? OFFSET ?`, [...f.params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS n FROM tk_pengukuran t JOIN pasien p ON p.id = t.pasien_id WHERE ${f.where}`, f.params),
    svc.rekapRegister({ ...q, dari, sampai }),
  ]);
  return ok(res, { dari, sampai, kategori: q.kategori, rekap, rows: maskPribadi(rows.map((r) => ({ ...r, tanggal: String(r.tanggal).slice(0, 10), tanggal_lahir: r.tanggal_lahir ? String(r.tanggal_lahir).slice(0, 10) : null })), req.user) }, pageMeta(paging, Number(total.n)));
});

export default { prefix: '/tumbuh-kembang', router };
