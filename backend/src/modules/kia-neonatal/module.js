/**
 * BAYI BARU LAHIR — pelayanan esensial, skrining & kunjungan neonatal (KN1–KN3). Migrasi 806.
 *
 *   GET    /kia-neonatal/definisi                     pilihan form (jenis skrining, tanda bahaya MTBM, Ballard, Kramer, KN)
 *   GET    /kia-neonatal/bayi/:pid                    { bayi, lahir, kelahiran, esensial, hb0, skrining[], kn[], ballard[], ringkasan }
 *   GET    /kia-neonatal/bayi/:pid/ringkasan          ringkasan saja (selesai / jatuh tempo / terlambat, klaim BPJS, ROP)
 *   PUT    /kia-neonatal/bayi/:pid/esensial           upsert IMD, vitamin K1, salep mata, HB0 (+ BB/UK bila lahir di luar RS)
 *   POST   /kia-neonatal/bayi/:pid/skrining           catat skrining (jenis boleh array untuk satu sampel darah kering SHK+G6PD+CAH)
 *   PUT    /kia-neonatal/skrining/:sid · DELETE /kia-neonatal/skrining/:sid
 *   POST   /kia-neonatal/bayi/:pid/kn                 kunjungan neonatal (KN ke- otomatis dari umur)
 *   PUT    /kia-neonatal/kn/:knid · DELETE /kia-neonatal/kn/:knid
 *   POST   /kia-neonatal/bayi/:pid/ballard · DELETE /kia-neonatal/ballard/:bid
 *   GET    /kia-neonatal/worklist?unit_id=&cakupan=aktif|semua&status=   skrining BBL jatuh tempo / terlambat
 *   GET    /kia-neonatal/ekspor?dari=&sampai=&jenis=&format=csv|json    skrining periode (lab jejaring / dinkes)
 *
 * Dasar: PMK 25/2014 & 53/2014 (esensial 0–6 jam), Permenkes 21/2021 Ps. 21 (KN), KMK HK.01.07/MENKES/84/2026
 * (skrining BBL umur 2 hari di setiap fasilitas persalinan), Permenkes 78/2014 (SHK), KMK 1511/2023 (bukti SHK
 * klaim paket persalinan BPJS). Aturan murni di bbl.rules.js.
 *
 * Izin: baca rme.lihat (ekspor juga pelaporan.lihat); tulis rme.tulis. Akses baca lewat assertAksesPasien
 * (pasien rahasia, log akses RM). Tulis WAJIB menyertakan kunjungan_id — kunjungan bayi ATAU ibunya (bayi
 * rawat gabung tanpa kunjungan sendiri) yang masih aktif / masa tenggang (kunjunganAkses 'TULIS').
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, NotFound, ValidationError } from '../../core/errors.js';
import { csvLine } from '../../core/spreadsheet.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { assertUnitDiizinkan, kunjunganAkses } from '../klinis-common/akses.js';
import {
  HASIL_SKRINING, ITEM_BALLARD, JENDELA_KN, JENDELA_SKRINING, JENIS_DBS, JENIS_SKRINING, STATUS_ITEM, STATUS_PERLU_TINDAKAN, STATUS_SKRINING,
  STATUS_TERLAKSANA, TALI_PUSAT, TANDA_BAHAYA, TINDAKAN_KN, TOPIK_KIE, ZONA_KRAMER,
  evaluasiPjb, hitungBallard, knKe, perkiraanKramer, tandaBahayaOtomatis, umurJam, waktuMs,
} from './bbl.rules.js';
import {
  SELECT_BALLARD, SELECT_KN, SELECT_SKRINING, bentukBallard, bentukKn, detailBayi, eksporSkrining, infoLahir, muatBayi, worklist,
} from './bbl.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('rme.lihat');
const TULIS = requirePermission('rme.tulis');
const EKSPOR = requirePermission('rme.lihat', 'pelaporan.lihat');

// -----------------------------------------------------------------------------
// Skema
// -----------------------------------------------------------------------------
const kosongNull = (v) => (v === '' || v === undefined ? null : v);
const optWaktuLalu = () => z.preprocess(kosongNull, zx.datetimeLalu().nullable().optional());
const optWaktu = () => z.preprocess(kosongNull, zx.datetime().nullable().optional());
const optEnum = (vals) => z.preprocess(kosongNull, z.enum(vals).nullable().optional());
const yaTidak = () => optEnum(['YA', 'TIDAK']);
const intRentang = (min, max, label) => zx.optNum(z.number().int(`${label} bilangan bulat`).min(min, `${label} ${min}–${max}`).max(max, `${label} ${min}–${max}`));
const desRentang = (min, max, label) => zx.optNum(z.number().min(min, `${label} ${min}–${max}`).max(max, `${label} ${min}–${max}`));
const JENIS = Object.keys(JENIS_SKRINING);

const esensialSchema = z
  .object({
    kunjungan_id: zx.id('Kunjungan wajib dipilih'),
    berat_lahir_gram: intRentang(200, 7000, 'Berat lahir'),
    usia_gestasi_minggu: intRentang(20, 45, 'Usia gestasi'),
    imd_status: yaTidak(),
    imd_mulai: optWaktuLalu(),
    imd_durasi_menit: intRentang(0, 600, 'Durasi IMD'),
    imd_alasan_tidak: zx.optStr(255),
    vitk_status: yaTidak(),
    vitk_waktu: optWaktuLalu(),
    vitk_dosis_mg: desRentang(0.1, 2, 'Dosis vitamin K1 (mg)'),
    vitk_rute: optEnum(['IM', 'ORAL']),
    vitk_petugas_id: zx.optId(),
    vitk_alasan_tidak: zx.optStr(255),
    mata_status: yaTidak(),
    mata_waktu: optWaktuLalu(),
    mata_obat: zx.optStr(60),
    mata_petugas_id: zx.optId(),
    mata_alasan_tidak: zx.optStr(255),
    hb0_status: yaTidak(),
    hb0_imunisasi_id: zx.optId(),
    hb0_waktu: optWaktuLalu(),
    hb0_alasan_tidak: zx.optStr(255),
    catatan: zx.optStr(500),
  })
  .superRefine((b, ctx) => {
    const wajib = (cond, path, message) => cond && ctx.addIssue({ code: 'custom', path: [path], message });
    wajib(b.imd_status === 'YA' && !b.imd_mulai, 'imd_mulai', 'Waktu mulai IMD wajib diisi');
    wajib(b.imd_status === 'TIDAK' && !b.imd_alasan_tidak, 'imd_alasan_tidak', 'Alasan IMD tidak dilakukan wajib diisi');
    wajib(b.vitk_status === 'YA' && !b.vitk_waktu, 'vitk_waktu', 'Waktu pemberian vitamin K1 wajib diisi');
    wajib(b.vitk_status === 'YA' && !b.vitk_dosis_mg, 'vitk_dosis_mg', 'Dosis vitamin K1 wajib diisi');
    wajib(b.vitk_status === 'YA' && !b.vitk_rute, 'vitk_rute', 'Rute vitamin K1 wajib dipilih');
    wajib(b.vitk_status === 'TIDAK' && !b.vitk_alasan_tidak, 'vitk_alasan_tidak', 'Alasan vitamin K1 tidak diberikan wajib diisi');
    wajib(b.mata_status === 'YA' && !b.mata_waktu, 'mata_waktu', 'Waktu pemberian salep/tetes mata wajib diisi');
    wajib(b.mata_status === 'TIDAK' && !b.mata_alasan_tidak, 'mata_alasan_tidak', 'Alasan salep mata tidak diberikan wajib diisi');
    wajib(b.hb0_status === 'YA' && !b.hb0_imunisasi_id && !b.hb0_waktu, 'hb0_waktu', 'Pilih catatan imunisasi HB0 atau isi waktu pemberian');
    wajib(b.hb0_status === 'TIDAK' && !b.hb0_alasan_tidak, 'hb0_alasan_tidak', 'Alasan HB0 tidak diberikan wajib diisi');
  });

const skriningDasar = {
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  jenis_lain: zx.optStr(100),
  percobaan_ke: intRentang(1, 9, 'Percobaan ke-'),
  status: z.enum(Object.keys(STATUS_SKRINING), { error: 'Status skrining wajib dipilih' }),
  waktu_jadwal: optWaktu(),
  waktu_pengambilan: optWaktuLalu(),
  alasan_tunda: zx.optStr(255),
  lab_tujuan: zx.optStr(150),
  no_spesimen: z.preprocess(kosongNull, z.string().trim().max(40, 'Maksimal 40 karakter').regex(/^[A-Za-z0-9./ -]+$/, 'Nomor spesimen hanya huruf, angka, . / -').nullable().optional()),
  waktu_kirim: optWaktuLalu(),
  waktu_hasil: optWaktuLalu(),
  hasil: optEnum(Object.keys(HASIL_SKRINING)),
  nilai: desRentang(0, 100000, 'Nilai'),
  satuan: zx.optStr(20),
  spo2_tangan: desRentang(0, 100, 'SpO2 tangan kanan'),
  spo2_kaki: desRentang(0, 100, 'SpO2 kaki'),
  kramer_zona: intRentang(0, 5, 'Zona Kramer'),
  bilirubin_mg_dl: desRentang(0, 50, 'Bilirubin'),
  bilirubin_metode: optEnum(['TSB', 'TCB']),
  tindak_lanjut: zx.optStr(500),
  petugas_id: zx.optId(),
  catatan: zx.optStr(500),
};
const cekSkrining = (b, ctx) => {
  const wajib = (cond, path, message) => cond && ctx.addIssue({ code: 'custom', path: [path], message });
  const terlaksana = STATUS_TERLAKSANA.includes(b.status);
  wajib(terlaksana && !b.waktu_pengambilan, 'waktu_pengambilan', 'Waktu pengambilan/pemeriksaan wajib diisi');
  wajib(b.status === 'DIKIRIM' && !b.waktu_kirim, 'waktu_kirim', 'Waktu kirim ke laboratorium wajib diisi');
  wajib(['DITUNDA', 'TIDAK_DILAKUKAN'].includes(b.status) && !b.alasan_tunda, 'alasan_tunda', 'Alasan wajib diisi');
  wajib(b.status === 'DIJADWALKAN' && !b.waktu_jadwal, 'waktu_jadwal', 'Waktu jadwal wajib diisi');
  const urut = (a, bb) => a && bb && (waktuMs(a) ?? 0) > (waktuMs(bb) ?? 0);
  wajib(urut(b.waktu_pengambilan, b.waktu_kirim), 'waktu_kirim', 'Waktu kirim sebelum waktu pengambilan');
  wajib(urut(b.waktu_pengambilan, b.waktu_hasil), 'waktu_hasil', 'Waktu hasil sebelum waktu pengambilan');
};
const toArray = (v) => (Array.isArray(v) ? v : [v]);
const buatSkriningSchema = z
  .object({
    ...skriningDasar,
    jenis: z.preprocess(toArray, z.array(z.enum(JENIS, { error: 'Jenis skrining tidak dikenal' })).min(1, 'Jenis skrining wajib dipilih').max(3)).transform((a) => [...new Set(a)]),
  })
  .superRefine(cekSkrining)
  .refine((b) => b.jenis.length === 1 || b.jenis.every((j) => JENIS_DBS.includes(j)), { path: ['jenis'], message: 'Beberapa jenis sekaligus hanya untuk satu sampel darah kering (SHK, G6PD, CAH)' });
const ubahSkriningSchema = z.object(skriningDasar).superRefine(cekSkrining);

const knSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  waktu: zx.datetimeLalu('Waktu kunjungan wajib diisi'),
  bb_gram: intRentang(300, 8000, 'Berat badan (gram)'),
  pb_cm: desRentang(20, 80, 'Panjang badan'),
  lk_cm: desRentang(20, 60, 'Lingkar kepala'),
  suhu_c: desRentang(30, 45, 'Suhu'),
  nadi: intRentang(40, 250, 'Nadi'),
  napas: intRentang(5, 150, 'Napas'),
  tanda_bahaya: z.array(z.enum(Object.keys(TANDA_BAHAYA))).max(Object.keys(TANDA_BAHAYA).length).default([]),
  asi_eksklusif: yaTidak(),
  tali_pusat: optEnum(Object.keys(TALI_PUSAT)),
  ikterus_zona: intRentang(0, 5, 'Zona ikterus'),
  imunisasi_catatan: zx.optStr(255),
  kie: z.array(z.enum(Object.keys(TOPIK_KIE))).max(Object.keys(TOPIK_KIE).length).default([]),
  tindakan: optEnum(Object.keys(TINDAKAN_KN)),
  catatan: zx.optStr(500),
  petugas_id: zx.optId(),
});

const ballardSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  waktu: zx.datetimeLalu('Waktu pemeriksaan wajib diisi'),
  nilai: z.object(Object.fromEntries(ITEM_BALLARD.map((it) => [it.key, zx.num(z.number().int(`${it.label}: bilangan bulat`).min(it.min, `${it.label}: skor ${it.min}–${it.max}`).max(it.max, `${it.label}: skor ${it.min}–${it.max}`))]))),
  petugas_id: zx.optId(),
  catatan: zx.optStr(500),
});

// -----------------------------------------------------------------------------
// Akses
// -----------------------------------------------------------------------------
const bolehRahasia = (user) => hasPermission(user.izin, 'akses.rahasia');

async function aksesBaca(req, pid) {
  await assertAksesPasien(req.user, pid, { req, sumber: 'Bayi baru lahir (KIA neonatal)' });
}

/** Akses tulis: kunjungan aktif milik bayi atau ibunya + akses pasien bayi. Mengembalikan { k, bayi, lahir }. */
async function aksesTulis(req, pid, kunjunganId, conn) {
  const k = await kunjunganAkses(req, kunjunganId, 'TULIS', conn);
  const bayi = await muatBayi(pid, conn);
  if (Number(k.pasien_id) !== Number(bayi.id)) {
    if (Number(k.pasien_id) !== Number(bayi.ibu_pasien_id)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik bayi ini atau ibunya' });
    await assertAksesPasien(req.user, bayi.id, { req, aksi: 'TULIS', sumber: 'Bayi baru lahir (KIA neonatal)' });
  }
  const kelahiran = await queryOne('SELECT * FROM kia_kelahiran WHERE bayi_pasien_id = ? ORDER BY id LIMIT 1', [bayi.id], conn);
  const esensial = await queryOne('SELECT berat_lahir_gram, usia_gestasi_minggu FROM kia_bbl_esensial WHERE pasien_id = ?', [bayi.id], conn);
  const info = infoLahir(bayi, { kelahiran, esensial, neo: [], ballard: [] });
  if (!info.waktu_lahir) throw ValidationError({ pasien_id: 'Tanggal lahir bayi belum diisi di data pasien' });
  const umur = umurJam(info.waktu_lahir, formatDateTime());
  if (umur !== null && umur > 365 * 24) throw ValidationError({ pasien_id: 'Pasien bukan bayi (umur lebih dari 1 tahun)' });
  return { k, bayi, info, kelahiran };
}

/** Waktu kejadian tidak boleh sebelum waktu lahir (toleransi: jam lahir tak diketahui → mulai 00:00). */
function cekSetelahLahir(info, fields) {
  const galat = {};
  for (const [k, v] of Object.entries(fields)) if (v && (umurJam(info.waktu_lahir, v) ?? 0) < 0) galat[k] = 'Waktu sebelum waktu lahir bayi';
  if (Object.keys(galat).length) throw ValidationError(galat);
}

const nakesAktif = async (id, field, conn) => {
  if (id && !(await queryOne('SELECT id FROM nakes WHERE id = ? AND deleted_at IS NULL', [id], conn))) throw ValidationError({ [field]: 'Petugas tidak ditemukan' });
};

// -----------------------------------------------------------------------------
// Definisi & baca
// -----------------------------------------------------------------------------
const opsi = (o) => Object.entries(o).map(([value, label]) => ({ value, label: typeof label === 'string' ? label : label.label }));

router.get('/definisi', LIHAT, (_req, res) => {
  ok(res, {
    jenis_skrining: Object.entries(JENIS_SKRINING).map(([value, d]) => ({ value, label: d.label, dbs: d.dbs, satuan: d.satuan })),
    status_skrining: opsi(STATUS_SKRINING),
    hasil_skrining: opsi(HASIL_SKRINING),
    status_item: opsi(STATUS_ITEM),
    tanda_bahaya: opsi(TANDA_BAHAYA),
    tali_pusat: opsi(TALI_PUSAT),
    topik_kie: opsi(TOPIK_KIE),
    tindakan_kn: opsi(TINDAKAN_KN),
    jendela_kn: JENDELA_KN,
    jendela_skrining: JENDELA_SKRINING,
    ballard: ITEM_BALLARD,
    kramer: Object.entries(ZONA_KRAMER).map(([zona, d]) => ({ zona: Number(zona), ...d })),
  });
});

router.get('/bayi/:pid', LIHAT, async (req, res) => {
  const pid = paramId(req, 'pid');
  await aksesBaca(req, pid);
  ok(res, await detailBayi(pid));
});

router.get('/bayi/:pid/ringkasan', LIHAT, async (req, res) => {
  const pid = paramId(req, 'pid');
  await aksesBaca(req, pid);
  const d = await detailBayi(pid);
  ok(res, { lahir: d.lahir, ringkasan: d.ringkasan });
});

// -----------------------------------------------------------------------------
// Esensial (upsert per bayi)
// -----------------------------------------------------------------------------
const ES_COLS = [
  'berat_lahir_gram', 'usia_gestasi_minggu',
  'imd_status', 'imd_mulai', 'imd_durasi_menit', 'imd_alasan_tidak',
  'vitk_status', 'vitk_waktu', 'vitk_dosis_mg', 'vitk_rute', 'vitk_petugas_id', 'vitk_alasan_tidak',
  'mata_status', 'mata_waktu', 'mata_obat', 'mata_petugas_id', 'mata_alasan_tidak',
  'hb0_status', 'hb0_imunisasi_id', 'hb0_waktu', 'hb0_alasan_tidak', 'catatan',
];

router.put('/bayi/:pid/esensial', TULIS, validate({ body: esensialSchema }), async (req, res) => {
  const pid = paramId(req, 'pid');
  const b = { ...req.body };
  await transaction(async (conn) => {
    const { k, info, kelahiran } = await aksesTulis(req, pid, b.kunjungan_id, conn);
    // Item yang tidak dilakukan/dicatat: kosongkan isian detail agar data konsisten.
    const bersih = (st, detail, alasan) => {
      if (st !== 'YA') for (const f of detail) b[f] = null;
      if (st !== 'TIDAK') b[alasan] = null;
    };
    bersih(b.imd_status, ['imd_mulai', 'imd_durasi_menit'], 'imd_alasan_tidak');
    bersih(b.vitk_status, ['vitk_waktu', 'vitk_dosis_mg', 'vitk_rute', 'vitk_petugas_id'], 'vitk_alasan_tidak');
    bersih(b.mata_status, ['mata_waktu', 'mata_obat', 'mata_petugas_id'], 'mata_alasan_tidak');
    bersih(b.hb0_status, ['hb0_imunisasi_id', 'hb0_waktu'], 'hb0_alasan_tidak');
    // Petugas default = akun nakes yang mengisi
    if (b.vitk_status === 'YA' && !b.vitk_petugas_id) b.vitk_petugas_id = req.user.nakesId ?? null;
    if (b.mata_status === 'YA' && !b.mata_petugas_id) b.mata_petugas_id = req.user.nakesId ?? null;
    await nakesAktif(b.vitk_petugas_id, 'vitk_petugas_id', conn);
    await nakesAktif(b.mata_petugas_id, 'mata_petugas_id', conn);
    if (b.hb0_imunisasi_id) {
      const im = await queryOne(
        "SELECT i.id, i.waktu FROM imunisasi i JOIN imunisasi_vaksin v ON v.id = i.vaksin_id WHERE i.id = ? AND i.pasien_id = ? AND v.kode = 'HB0' AND i.batal_at IS NULL",
        [b.hb0_imunisasi_id, pid],
        conn,
      );
      if (!im) throw ValidationError({ hb0_imunisasi_id: 'Catatan imunisasi HB0 bayi ini tidak ditemukan' });
      b.hb0_waktu = null; // waktu diambil dari tabel imunisasi (tidak diduplikasi)
    }
    // Bayi lahir di RS: BB & UK mengikuti catatan kelahiran (koreksi di sana).
    if (kelahiran) {
      b.berat_lahir_gram = null;
      b.usia_gestasi_minggu = null;
    }
    cekSetelahLahir(info, { imd_mulai: b.imd_mulai, vitk_waktu: b.vitk_waktu, mata_waktu: b.mata_waktu, hb0_waktu: b.hb0_waktu });
    const nilai = ES_COLS.map((c) => b[c] ?? null);
    await query(
      `INSERT INTO kia_bbl_esensial (pasien_id, kelahiran_id, kunjungan_id, ${ES_COLS.join(', ')}, created_by, updated_by)
       VALUES (?, ?, ?, ${ES_COLS.map(() => '?').join(', ')}, ?, ?)
       ON DUPLICATE KEY UPDATE kelahiran_id = VALUES(kelahiran_id), kunjungan_id = VALUES(kunjungan_id),
         ${ES_COLS.map((c) => `${c} = VALUES(${c})`).join(', ')}, updated_by = VALUES(updated_by)`,
      [pid, kelahiran?.id ?? null, k.id, ...nilai, req.user.id, req.user.id],
      conn,
    );
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_bbl_esensial', entitasId: pid, data: b });
  ok(res, await detailBayi(pid));
});

// -----------------------------------------------------------------------------
// Skrining
// -----------------------------------------------------------------------------
/** Lengkapi & periksa isian skrining sesuai jenis; mengembalikan nilai kolom. */
function siapkanSkrining(jenis, b, info) {
  const galat = {};
  if (jenis === 'LAINNYA' && !b.jenis_lain) galat.jenis_lain = 'Nama pemeriksaan wajib diisi';
  cekSetelahLahir(info, { waktu_pengambilan: b.waktu_pengambilan, waktu_kirim: b.waktu_kirim, waktu_hasil: b.waktu_hasil });
  const umur = b.waktu_pengambilan ? umurJam(info.waktu_lahir, b.waktu_pengambilan) : null;
  const terlaksana = STATUS_TERLAKSANA.includes(b.status);
  // KMK 84/2026: skrining darah kering & PJB dilakukan pada umur > 24 jam.
  if (terlaksana && umur !== null && umur < JENDELA_SKRINING.dariJam && (JENIS_DBS.includes(jenis) || jenis === 'PJB')) {
    galat.waktu_pengambilan = `Umur bayi saat itu ${umur} jam — skrining ${JENIS_SKRINING[jenis].label} dilakukan setelah umur 24 jam (KMK 84/2026). Bila bayi pulang sebelum 24 jam, catat DITUNDA/DIJADWALKAN pada KN.`;
  }
  if (JENIS_DBS.includes(jenis) && b.status === 'DIKIRIM') {
    if (!b.lab_tujuan) galat.lab_tujuan = 'Laboratorium jejaring tujuan wajib diisi';
    if (!b.no_spesimen) galat.no_spesimen = 'Nomor kertas saring / spesimen wajib diisi';
  }
  const out = { ...b, umur_jam: umur, spo2_selisih: null };
  if (jenis === 'PJB') {
    const ev = evaluasiPjb({ tangan: b.spo2_tangan, kaki: b.spo2_kaki, percobaan: b.percobaan_ke ?? 1 });
    if (b.status === 'HASIL_ADA' && !ev) {
      if (b.spo2_tangan == null) galat.spo2_tangan = 'SpO2 tangan kanan wajib diisi';
      if (b.spo2_kaki == null) galat.spo2_kaki = 'SpO2 kaki wajib diisi';
    }
    if (ev) {
      out.spo2_selisih = ev.selisih;
      out.hasil = ev.hasilSkrining; // hasil PJB selalu mengikuti algoritma
      out.satuan = '%';
      out._pjb = ev;
    }
  } else {
    out.spo2_tangan = null;
    out.spo2_kaki = null;
  }
  if (jenis === 'IKTERUS') {
    const kr = out.kramer_zona != null ? perkiraanKramer(out.kramer_zona, umur) : null;
    if (b.status === 'HASIL_ADA' && !out.hasil && kr) out.hasil = ['TIDAK_KUNING', 'RINGAN'].includes(kr.klasifikasi) ? 'NORMAL' : 'TIDAK_NORMAL';
    if (out.bilirubin_mg_dl != null && !out.bilirubin_metode) galat.bilirubin_metode = 'Pilih metode (serum / transkutan)';
    out._kramer = kr;
  } else {
    out.kramer_zona = null;
    out.bilirubin_mg_dl = null;
    out.bilirubin_metode = null;
  }
  if (b.status === 'HASIL_ADA' && !out.hasil) galat.hasil = 'Hasil skrining wajib dipilih';
  if (b.status !== 'HASIL_ADA' && out.hasil && jenis !== 'PJB') galat.hasil = 'Hasil hanya diisi bila status "Hasil ada"';
  if (out.nilai != null && !out.satuan) out.satuan = JENIS_SKRINING[jenis].satuan ?? null;
  if (Object.keys(galat).length) throw ValidationError(galat);
  return out;
}

const SKR_COLS = [
  'jenis_lain', 'percobaan_ke', 'status', 'waktu_jadwal', 'waktu_pengambilan', 'umur_jam', 'alasan_tunda', 'lab_tujuan', 'no_spesimen', 'waktu_kirim', 'waktu_hasil',
  'hasil', 'nilai', 'satuan', 'spo2_tangan', 'spo2_kaki', 'spo2_selisih', 'kramer_zona', 'bilirubin_mg_dl', 'bilirubin_metode', 'tindak_lanjut', 'petugas_id', 'catatan',
];
const tambahanSkrining = (r, v) => ({ ...r, ...(v._pjb ? { pjb: v._pjb } : {}), ...(v._kramer ? { kramer: v._kramer } : {}) });

router.post('/bayi/:pid/skrining', TULIS, validate({ body: buatSkriningSchema }), async (req, res) => {
  const pid = paramId(req, 'pid');
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    const { k, info } = await aksesTulis(req, pid, b.kunjungan_id, conn);
    if (!b.petugas_id && STATUS_TERLAKSANA.includes(b.status)) b.petugas_id = req.user.nakesId ?? null;
    await nakesAktif(b.petugas_id, 'petugas_id', conn);
    const out = [];
    for (const jenis of b.jenis) {
      const ada = await query('SELECT percobaan_ke, status FROM kia_skrining_bbl WHERE pasien_id = ? AND jenis = ? FOR UPDATE', [pid, jenis], conn);
      const percobaan = b.percobaan_ke ?? ada.filter((r) => STATUS_TERLAKSANA.includes(r.status)).length + 1;
      const v = siapkanSkrining(jenis, { ...b, percobaan_ke: percobaan }, info);
      const r = await query(
        `INSERT INTO kia_skrining_bbl (pasien_id, kunjungan_id, jenis, ${SKR_COLS.join(', ')}, created_by, updated_by)
         VALUES (?, ?, ?, ${SKR_COLS.map(() => '?').join(', ')}, ?, ?)`,
        [pid, k.id, jenis, ...SKR_COLS.map((c) => v[c] ?? null), req.user.id, req.user.id],
        conn,
      );
      out.push({ id: r.insertId, v, jenis });
    }
    return out;
  });
  const rows = [];
  for (const { id, v, jenis } of hasil) {
    await audit(req, { aksi: 'CREATE', entitas: 'kia_skrining_bbl', entitasId: id, data: { ...b, jenis } });
    rows.push(tambahanSkrining(await queryOne(`${SELECT_SKRINING} WHERE s.id = ?`, [id]), v));
  }
  created(res, rows);
});

router.put('/skrining/:sid', TULIS, validate({ body: ubahSkriningSchema }), async (req, res) => {
  const id = paramId(req, 'sid');
  const b = req.body;
  const v = await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM kia_skrining_bbl WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Catatan skrining');
    const { info } = await aksesTulis(req, row.pasien_id, b.kunjungan_id, conn);
    if (!b.petugas_id && STATUS_TERLAKSANA.includes(b.status)) b.petugas_id = row.petugas_id ?? req.user.nakesId ?? null;
    await nakesAktif(b.petugas_id, 'petugas_id', conn);
    const val = siapkanSkrining(row.jenis, { ...b, percobaan_ke: b.percobaan_ke ?? row.percobaan_ke }, info);
    await query(`UPDATE kia_skrining_bbl SET ${SKR_COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...SKR_COLS.map((c) => val[c] ?? null), req.user.id, id], conn);
    return val;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_skrining_bbl', entitasId: id, data: b });
  ok(res, tambahanSkrining(await queryOne(`${SELECT_SKRINING} WHERE s.id = ?`, [id]), v));
});

/** Hapus memakai kunjungan_id (query) atau kunjungan tempat catatan dibuat. */
async function hapus(req, res, { tabel, label, param }) {
  const id = paramId(req, param);
  const lama = await transaction(async (conn) => {
    const row = await queryOne(`SELECT * FROM ${tabel} WHERE id = ? FOR UPDATE`, [id], conn);
    if (!row) throw NotFound(label);
    const kid = req.query.kunjungan_id ?? row.kunjungan_id;
    if (!kid) throw BadRequest('kunjungan_id wajib');
    await aksesTulis(req, row.pasien_id, kid, conn);
    await query(`DELETE FROM ${tabel} WHERE id = ?`, [id], conn);
    return row;
  });
  await audit(req, { aksi: 'DELETE', entitas: tabel, entitasId: id, data: { data_lama: lama } });
  ok(res, { ok: true });
}
router.delete('/skrining/:sid', TULIS, (req, res) => hapus(req, res, { tabel: 'kia_skrining_bbl', label: 'Catatan skrining', param: 'sid' }));

// -----------------------------------------------------------------------------
// Kunjungan neonatal
// -----------------------------------------------------------------------------
const KN_COLS = ['kn_ke', 'waktu', 'umur_jam', 'umur_hari', 'bb_gram', 'pb_cm', 'lk_cm', 'suhu_c', 'nadi', 'napas', 'tanda_bahaya', 'asi_eksklusif', 'tali_pusat', 'ikterus_zona', 'imunisasi_catatan', 'kie', 'tindakan', 'catatan', 'petugas_id'];

function siapkanKn(b, info) {
  const jam = umurJam(info.waktu_lahir, b.waktu);
  const ke = knKe(jam);
  if (!ke) throw ValidationError({ waktu: `Kunjungan neonatal hanya pada umur 6 jam – 28 hari (umur bayi saat itu ${jam} jam / ${Math.floor((jam ?? 0) / 24)} hari)` });
  const tanda = new Set([...b.tanda_bahaya, ...tandaBahayaOtomatis({ suhu: b.suhu_c, napas: b.napas })]);
  if (b.ikterus_zona === 5 || (b.ikterus_zona > 0 && jam < 24)) tanda.add('kuning_berat');
  const v = { ...b, kn_ke: ke, umur_jam: jam, umur_hari: Math.floor(jam / 24), tanda_bahaya: JSON.stringify([...tanda]), kie: JSON.stringify(b.kie ?? []) };
  if (tanda.size && (!b.tindakan || b.tindakan === 'TIDAK_ADA')) throw ValidationError({ tindakan: 'Ada tanda bahaya — pilih tatalaksana atau rujuk' });
  return v;
}

router.post('/bayi/:pid/kn', TULIS, validate({ body: knSchema }), async (req, res) => {
  const pid = paramId(req, 'pid');
  const b = req.body;
  const id = await transaction(async (conn) => {
    const { k, info } = await aksesTulis(req, pid, b.kunjungan_id, conn);
    if (!b.petugas_id) b.petugas_id = req.user.nakesId ?? null;
    await nakesAktif(b.petugas_id, 'petugas_id', conn);
    const v = siapkanKn(b, info);
    const r = await query(
      `INSERT INTO kia_kunjungan_neonatal (kunjungan_id, pasien_id, ${KN_COLS.join(', ')}, created_by, updated_by) VALUES (?, ?, ${KN_COLS.map(() => '?').join(', ')}, ?, ?)`,
      [k.id, pid, ...KN_COLS.map((c) => v[c] ?? null), req.user.id, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kia_kunjungan_neonatal', entitasId: id, data: b });
  created(res, bentukKn(await queryOne(`${SELECT_KN} WHERE kn.id = ?`, [id])));
});

router.put('/kn/:knid', TULIS, validate({ body: knSchema }), async (req, res) => {
  const id = paramId(req, 'knid');
  const b = req.body;
  await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM kia_kunjungan_neonatal WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Kunjungan neonatal');
    const { info } = await aksesTulis(req, row.pasien_id, b.kunjungan_id, conn);
    if (!b.petugas_id) b.petugas_id = row.petugas_id ?? req.user.nakesId ?? null;
    await nakesAktif(b.petugas_id, 'petugas_id', conn);
    const v = siapkanKn(b, info);
    // kunjungan_id catatan tetap (tempat kunjungan dilakukan); kunjungan_id body hanya untuk hak tulis.
    await query(`UPDATE kia_kunjungan_neonatal SET ${KN_COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...KN_COLS.map((c) => v[c] ?? null), req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_kunjungan_neonatal', entitasId: id, data: b });
  ok(res, bentukKn(await queryOne(`${SELECT_KN} WHERE kn.id = ?`, [id])));
});

router.delete('/kn/:knid', TULIS, (req, res) => hapus(req, res, { tabel: 'kia_kunjungan_neonatal', label: 'Kunjungan neonatal', param: 'knid' }));

// -----------------------------------------------------------------------------
// Ballard
// -----------------------------------------------------------------------------
router.post('/bayi/:pid/ballard', TULIS, validate({ body: ballardSchema }), async (req, res) => {
  const pid = paramId(req, 'pid');
  const b = req.body;
  const h = hitungBallard(b.nilai);
  if (!h.lengkap) throw ValidationError(Object.keys(h.galat).length ? Object.fromEntries(Object.entries(h.galat).map(([k, v]) => [`nilai.${k}`, v])) : { nilai: 'Lengkapi 12 butir Ballard' });
  const id = await transaction(async (conn) => {
    const { k, info } = await aksesTulis(req, pid, b.kunjungan_id, conn);
    cekSetelahLahir(info, { waktu: b.waktu });
    if (!b.petugas_id) b.petugas_id = req.user.nakesId ?? null;
    await nakesAktif(b.petugas_id, 'petugas_id', conn);
    const r = await query(
      `INSERT INTO kia_ballard (pasien_id, kunjungan_id, waktu, umur_jam, nilai, skor_neuromuskular, skor_fisik, skor_total, usia_gestasi_minggu, petugas_id, catatan, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [pid, k.id, b.waktu, umurJam(info.waktu_lahir, b.waktu), JSON.stringify(b.nilai), h.neuromuskular, h.fisik, h.total, h.gestasi, b.petugas_id, b.catatan ?? null, req.user.id, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kia_ballard', entitasId: id, data: { ...b, skor_total: h.total, usia_gestasi_minggu: h.gestasi } });
  created(res, bentukBallard(await queryOne(`${SELECT_BALLARD} WHERE b.id = ?`, [id])));
});

router.delete('/ballard/:bid', TULIS, (req, res) => hapus(req, res, { tabel: 'kia_ballard', label: 'Skor Ballard', param: 'bid' }));

// -----------------------------------------------------------------------------
// Worklist & ekspor
// -----------------------------------------------------------------------------
const worklistQuery = z.object({
  unit_id: zx.optId(),
  cakupan: z.enum(['aktif', 'semua']).default('aktif'),
  status: z.string().regex(/^[A-Z_,]*$/).optional(),
});

router.get('/worklist', LIHAT, validate({ query: worklistQuery }), async (req, res) => {
  const q = req.validQuery;
  let unitIds = null;
  if (q.unit_id) {
    assertUnitDiizinkan(req.user, q.unit_id);
    unitIds = [q.unit_id];
  } else if (isUnitRestricted(req.user)) {
    unitIds = req.user.unitIds.map(Number);
  }
  const status = q.status ? q.status.split(',').filter((s) => STATUS_PERLU_TINDAKAN.includes(s) || ['MENUNGGU_HASIL', 'BELUM_WAKTUNYA'].includes(s)) : null;
  const rows = await worklist({ unitIds, cakupan: q.cakupan, bolehRahasia: bolehRahasia(req.user), status });
  ok(res, { rows, dibuat: formatDateTime() });
});

const eksporQuery = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  jenis: z.string().regex(/^[A-Z0-9_,]*$/).optional(),
  format: z.enum(['csv', 'json']).default('csv'),
});

router.get('/ekspor', EKSPOR, validate({ query: eksporQuery }), async (req, res) => {
  const q = req.validQuery;
  const sampai = q.sampai ?? formatDate();
  const dari = q.dari ?? `${sampai.slice(0, 8)}01`;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if ((waktuMs(sampai) - waktuMs(dari)) / 86_400_000 > 366) throw BadRequest('Periode ekspor maksimal 1 tahun');
  const jenis = q.jenis ? q.jenis.split(',').filter((j) => JENIS.includes(j)) : null;
  // Pengguna dibatasi unit hanya mengekspor skrining yang dicatat pada kunjungan di unitnya.
  const unitIds = isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null;
  const rows = await eksporSkrining({ dari, sampai, jenis, unitIds, bolehRahasia: bolehRahasia(req.user) });
  await audit(req, { aksi: 'EXPORT', entitas: 'kia_skrining_bbl', data: { dari, sampai, jenis, baris: rows.length, format: q.format } });
  if (q.format === 'json') return ok(res, { dari, sampai, rows });
  const head = [
    'No', 'No. RM bayi', 'Nama bayi', 'JK', 'Tanggal lahir', 'Jam lahir', 'Berat lahir (g)', 'Usia gestasi (mg)', 'Nama ibu', 'No. RM ibu', 'Alamat', 'No. HP',
    'Jenis skrining', 'Percobaan ke-', 'Status', 'Waktu jadwal', 'Waktu pengambilan', 'Umur (jam)', 'Alasan tunda/tidak', 'Lab tujuan', 'No. spesimen / kertas saring',
    'Waktu kirim', 'Waktu hasil', 'Hasil', 'Nilai', 'Satuan', 'SpO2 tangan kanan', 'SpO2 kaki', 'Selisih SpO2', 'Zona Kramer', 'Bilirubin (mg/dL)', 'Metode bilirubin',
    'Tindak lanjut', 'Petugas', 'Catatan',
  ];
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  let csv = '﻿' + csvLine(head);
  rows.forEach((r, i) => {
    csv += csvLine([
      i + 1, r.no_rm, r.bayi_nama, r.jenis_kelamin, r.tanggal_lahir, r.jam_lahir, num(r.berat_lahir_gram), num(r.usia_gestasi_minggu), r.ibu_nama, r.ibu_no_rm, r.alamat, r.no_hp,
      r.jenis === 'LAINNYA' ? `Lainnya: ${r.jenis_lain ?? ''}` : JENIS_SKRINING[r.jenis]?.label ?? r.jenis, num(r.percobaan_ke), STATUS_SKRINING[r.status] ?? r.status,
      r.waktu_jadwal, r.waktu_pengambilan, num(r.umur_jam), r.alasan_tunda, r.lab_tujuan, r.no_spesimen, r.waktu_kirim, r.waktu_hasil,
      r.hasil ? HASIL_SKRINING[r.hasil] : null, num(r.nilai), r.satuan, num(r.spo2_tangan), num(r.spo2_kaki), num(r.spo2_selisih), num(r.kramer_zona), num(r.bilirubin_mg_dl), r.bilirubin_metode,
      r.tindak_lanjut, r.petugas_nama, r.catatan,
    ]);
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="skrining-bbl-${dari}-sd-${sampai}.csv"`);
  res.send(csv);
});

export default { prefix: '/kia-neonatal', router };
