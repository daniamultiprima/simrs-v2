/**
 * ICU / HCU FLOWSHEET — /api/v1/icu   (P2-01, migrasi 640)
 *
 *   GET    /icu/referensi                              pilihan isian (jenis cairan, irama, mode ventilator, kategori APACHE II)
 *   GET    /icu/pasien?unit_id=                        pasien intensif aktif + ringkasan (NEWS2, SOFA, balans hari ini)
 *   GET    /icu/kunjungan/:kid/flowsheet?tanggal=&jam_mulai=7&iwl=15   grid 24 jam
 *   GET    /icu/kunjungan/:kid/tren?hari=3              tren TTV/MAP/CVP, balans harian, skor
 *   POST   /icu/kunjungan/:kid/observasi                TTV (→ tanda_vital + NEWS2) + parameter intensif
 *   PATCH  /icu/observasi/:obsId                        ubah (penulis, ≤ 24 jam)
 *   DELETE /icu/observasi/:obsId   { alasan }           hapus lunak (penulis, ≤ 24 jam)
 *   POST   /icu/kunjungan/:kid/cairan                   asupan / keluaran
 *   DELETE /icu/cairan/:cairanId   { alasan }
 *   POST   /icu/kunjungan/:kid/infus                    mulai infus kontinu (dosis/laju awal)
 *   POST   /icu/infus/:infusId/titrasi                  ubah dosis / laju (dicek konsistensi dosis↔laju)
 *   POST   /icu/infus/:infusId/stop
 *   GET    /icu/kunjungan/:kid/skor?jenis=              riwayat skor
 *   GET    /icu/kunjungan/:kid/skor/prefill?jenis=&waktu=   nilai terburuk 24 jam dari data terekam
 *   POST   /icu/skor/hitung        { jenis, input }      kalkulator (tanpa simpan)
 *   POST   /icu/kunjungan/:kid/skor { jenis, input, waktu?, catatan? }
 *   DELETE /icu/skor/:skorId       { alasan }
 *
 * Keamanan: semua rute ber-:kid / :xxxId memeriksa akses kunjungan (unit, pasien rahasia, log
 * akses RM) lewat router.param. Rekam medis = dokumen hukum: ubah/hapus hanya oleh penulis ≤ 24 jam.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { emitEvent } from '../../core/events.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { TTV } from '../../core/standar/index.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { paramKunjungan, paramDariTabel, assertKunjunganAktif, getKunjungan, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { hitungNews2 } from '../rme/ews.js';
import { alasanSchema, assertAuthorWindow, notifyRme } from '../rme/rme.common.js';
import { HITUNG, KATEGORI_DIAGNOSIS } from './skor.js';
import * as svc from './icu.service.js';

const router = Router();
router.use(requireAuth);
router.param('kid', paramKunjungan());
router.param('obsId', paramDariTabel('icu_observasi'));
router.param('cairanId', paramDariTabel('icu_cairan'));
router.param('infusId', paramDariTabel('icu_infus'));
router.param('skorId', paramDariTabel('icu_skor'));

const lihat = requirePermission('icu.lihat');
const tulis = requirePermission('icu.tulis');

// -----------------------------------------------------------------------------
// Skema
// -----------------------------------------------------------------------------
const num = (min, max, label, int = true) =>
  zx.optNum((int ? z.number().int(`${label} harus bilangan bulat`) : z.number()).min(min, `${label} minimal ${min}`).max(max, `${label} maksimal ${max}`));
const ttvNum = (k) => num(TTV[k].min, TTV[k].maks, TTV[k].label, TTV[k].desimal === 0);
const enumOpt = (vals) => z.preprocess((v) => (v === '' ? null : v), z.enum(vals).nullable().optional());

const IRAMA = ['SINUS', 'SINUS_TAKIKARDIA', 'SINUS_BRADIKARDIA', 'AF', 'AFL', 'SVT', 'VT', 'VF', 'BLOK_AV', 'PACU', 'ASISTOL', 'PEA', 'LAIN'];
const VENT_MODE = ['VC', 'PC', 'PRVC', 'SIMV', 'PSV', 'CPAP', 'BIPAP', 'APRV', 'HFOV'];
const DUKUNGAN = ['SPONTAN', 'NASAL', 'MASKER', 'NRM', 'HFNC', 'NIV', 'VENTILATOR'];

const observasiSchema = z.object({
  waktu: zx.datetimeLalu().optional(),
  // TTV → tanda_vital (batas dari kamus standar TTV, sama dengan RME)
  sistolik: ttvNum('sistolik'),
  diastolik: ttvNum('diastolik'),
  nadi: ttvNum('nadi'),
  respirasi: ttvNum('respirasi'),
  suhu: ttvNum('suhu'),
  spo2: ttvNum('spo2'),
  kesadaran: enumOpt(['ALERT', 'VERBAL', 'PAIN', 'UNRESPONSIVE', 'CONFUSION']),
  gcs_e: num(1, 4, 'GCS E'),
  gcs_v: num(1, 5, 'GCS V'),
  gcs_m: num(1, 6, 'GCS M'),
  skala_nyeri: ttvNum('skala_nyeri'),
  gula_darah: zx.optStr(20),
  // Parameter intensif → icu_observasi
  map_invasif: num(20, 250, 'MAP invasif'),
  cvp: num(-10, 40, 'CVP', false),
  irama: enumOpt(IRAMA),
  rass: num(-5, 4, 'RASS'),
  cpot: num(0, 8, 'CPOT'),
  pupil_kiri: num(1, 9, 'Pupil kiri', false),
  pupil_kanan: num(1, 9, 'Pupil kanan', false),
  refleks_kiri: enumOpt(['POSITIF', 'LAMBAT', 'NEGATIF']),
  refleks_kanan: enumOpt(['POSITIF', 'LAMBAT', 'NEGATIF']),
  dukungan_napas: enumOpt(DUKUNGAN),
  o2_lpm: num(0, 80, 'Aliran O2', false),
  fio2: num(21, 100, 'FiO2'),
  vent_mode: enumOpt(VENT_MODE),
  peep: num(0, 30, 'PEEP', false),
  tidal_volume: num(20, 2000, 'Volume tidal'),
  rr_set: num(0, 80, 'RR setelan'),
  pressure_support: num(0, 60, 'Pressure support', false),
  pip: num(0, 80, 'Tekanan puncak', false),
  plateau: num(0, 60, 'Tekanan plateau', false),
  etco2: num(0, 150, 'EtCO2'),
  catatan: zx.optStr(255),
});

const KOL_TTV = ['sistolik', 'diastolik', 'nadi', 'respirasi', 'suhu', 'spo2', 'kesadaran', 'gcs_e', 'gcs_v', 'gcs_m', 'skala_nyeri', 'gula_darah'];
const KOL_ICU = ['map_invasif', 'cvp', 'irama', 'rass', 'cpot', 'pupil_kiri', 'pupil_kanan', 'refleks_kiri', 'refleks_kanan', 'dukungan_napas', 'o2_lpm', 'fio2',
  'vent_mode', 'peep', 'tidal_volume', 'rr_set', 'pressure_support', 'pip', 'plateau', 'etco2', 'catatan'];
const VENT_ONLY = ['vent_mode', 'peep', 'tidal_volume', 'rr_set', 'pressure_support', 'pip', 'plateau'];

/** Aturan klinis lintas-kolom (pesan per kolom). */
function cekObservasi(d) {
  const e = {};
  const isi = [...KOL_TTV, ...KOL_ICU].filter((c) => c !== 'catatan').some((c) => d[c] !== null && d[c] !== undefined && d[c] !== '');
  if (!isi) e._ = 'Isi minimal satu parameter observasi';
  if (d.sistolik != null && d.diastolik != null && d.diastolik >= d.sistolik) e.diastolik = 'Diastolik harus lebih kecil dari sistolik';
  if (d.plateau != null && d.pip != null && d.plateau > d.pip) e.plateau = 'Tekanan plateau tidak boleh melebihi tekanan puncak';
  if (d.dukungan_napas && d.dukungan_napas !== 'VENTILATOR' && d.dukungan_napas !== 'NIV') {
    const salah = VENT_ONLY.find((c) => d[c] !== null && d[c] !== undefined && d[c] !== '' && !(c === 'peep' && d.dukungan_napas === 'HFNC'));
    if (salah) e[salah] = 'Setelan ventilator hanya diisi bila dukungan napas Ventilator / NIV';
  }
  if (d.dukungan_napas === 'SPONTAN' && d.fio2 != null && d.fio2 > 21) e.fio2 = 'Napas spontan udara ruang: FiO2 21%';
  if (Object.keys(e).length) throw ValidationError(e);
}

const nilai = (d, c) => (d[c] === undefined || d[c] === '' ? null : d[c]);

/** Waktu observasi tidak boleh sebelum pasien terdaftar (kunjungan atau kunjungan asal). */
async function cekWaktuKunjungan(k, waktu, conn) {
  const awal = k.kunjungan_asal_id ? (await queryOne('SELECT waktu_daftar FROM kunjungan WHERE id = ?', [k.kunjungan_asal_id], conn))?.waktu_daftar ?? k.waktu_daftar : k.waktu_daftar;
  if (waktu < String(awal).slice(0, 19)) throw ValidationError({ waktu: 'Waktu sebelum pasien terdaftar pada kunjungan ini' });
}

// -----------------------------------------------------------------------------
// Referensi & daftar pasien
// -----------------------------------------------------------------------------
router.get('/referensi', lihat, (_req, res) =>
  ok(res, {
    jenis_cairan: svc.JENIS_CAIRAN,
    irama: IRAMA,
    vent_mode: VENT_MODE,
    dukungan_napas: DUKUNGAN,
    kategori_diagnosis: Object.entries(KATEGORI_DIAGNOSIS).map(([kode, v]) => ({ kode, label: v.label, bobot: v.bobot })),
  }),
);

router.get('/pasien', lihat, validate({ query: z.object({ unit_id: zx.optId() }) }), async (req, res) =>
  ok(res, await svc.daftarPasien(req.user, { unitId: req.validQuery.unit_id }, { isUnitRestricted })),
);

// -----------------------------------------------------------------------------
// Flowsheet & tren
// -----------------------------------------------------------------------------
router.get(
  '/kunjungan/:kid/flowsheet',
  lihat,
  validate({ query: z.object({ tanggal: zx.optDate(), jam_mulai: zx.numOr(7, z.number().int().min(0).max(23)), iwl: zx.numOr(15, z.number().min(0).max(50)) }) }),
  async (req, res) => {
    const kid = paramId(req, 'kid');
    await getKunjungan(kid);
    const q = req.validQuery;
    const kini = new Date();
    // Hari flowsheet bawaan: bila sekarang sebelum jam mulai, masih hari flowsheet kemarin.
    const bawaan = kini.getHours() < q.jam_mulai ? formatDate(new Date(kini.getTime() - 86_400_000)) : formatDate(kini);
    ok(res, await svc.flowsheet(kid, q.tanggal ?? bawaan, q.jam_mulai, { iwlMlKgHari: q.iwl }));
  },
);

router.get('/kunjungan/:kid/tren', lihat, validate({ query: z.object({ hari: zx.numOr(3, z.number().int().min(1).max(14)) }) }), async (req, res) => {
  const kid = paramId(req, 'kid');
  await getKunjungan(kid);
  ok(res, await svc.tren(kid, req.validQuery.hari));
});

// -----------------------------------------------------------------------------
// Observasi per jam
// -----------------------------------------------------------------------------
/**
 * Simpan satu observasi intensif (tanda_vital + icu_observasi) — WAJIB di dalam transaksi.
 * Dipakai rute di bawah dan modul perangkat (data perangkat yang SUDAH divalidasi perawat, N3-13).
 * `d` sudah lolos observasiSchema. Pemanggil bertanggung jawab atas notifyRme/emitEvent/audit.
 * @returns {Promise<{ id:number, ttvId:number, k:object, skor:number, waktu:string }>}
 */
export async function simpanObservasiIcu(conn, { kid, d, userId, nakesId = null, catatanTtv = 'Flowsheet ICU' }) {
  cekObservasi(d);
  const waktu = d.waktu ?? formatDateTime();
  const oksigen = Boolean(d.dukungan_napas && d.dukungan_napas !== 'SPONTAN');
  const skor = hitungNews2({ ...d, oksigen_tambahan: oksigen }).skor;
  const k = await assertKunjunganAktif(kid, conn);
  await cekWaktuKunjungan(k, waktu, conn);
  const t = await query(
    `INSERT INTO tanda_vital (kunjungan_id, waktu, ${KOL_TTV.join(', ')}, oksigen_tambahan, skor_ews, petugas_id, catatan, created_by)
     VALUES (?, ?, ${KOL_TTV.map(() => '?').join(', ')}, ?, ?, ?, ?, ?)`,
    [kid, waktu, ...KOL_TTV.map((c) => nilai(d, c)), oksigen ? 1 : 0, skor, nakesId, catatanTtv, userId],
    conn,
  );
  const o = await query(
    `INSERT INTO icu_observasi (kunjungan_id, tanda_vital_id, waktu, ${KOL_ICU.join(', ')}, created_by) VALUES (?, ?, ?, ${KOL_ICU.map(() => '?').join(', ')}, ?)`,
    [kid, t.insertId, waktu, ...KOL_ICU.map((c) => nilai(d, c)), userId],
    conn,
  );
  return { id: o.insertId, ttvId: t.insertId, k, skor, waktu };
}
export { observasiSchema };

router.post('/kunjungan/:kid/observasi', tulis, validate({ body: observasiSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const d = req.body;
  cekObservasi(d);
  const { id, ttvId, k, skor } = await transaction((conn) => simpanObservasiIcu(conn, { kid, d, userId: req.user.id, nakesId: req.user.nakesId ?? null }));
  notifyRme(k, 'ttv');
  notifyRme(k, 'icu');
  emitEvent('ttv.tersimpan', { ttvId, kunjunganId: kid, skor, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'icu_observasi', entitasId: id, data: { kunjungan_id: kid, tanda_vital_id: ttvId, skor_ews: skor } });
  created(res, await svc.getObservasi(id));
});

router.patch('/observasi/:obsId', tulis, validate({ body: partialUpdate(observasiSchema) }), async (req, res) => {
  const id = paramId(req, 'obsId');
  const row = await queryOne('SELECT * FROM icu_observasi WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Observasi');
  assertAuthorWindow(row, req, 'Observasi');
  const k = await assertKunjunganAktif(row.kunjungan_id);
  const lama = await svc.getObservasi(id);
  const b = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  const gabung = { ...lama, ...b };
  cekObservasi(gabung);
  if (b.waktu) await cekWaktuKunjungan(k, b.waktu);
  const oksigen = Boolean(gabung.dukungan_napas && gabung.dukungan_napas !== 'SPONTAN');
  const skor = hitungNews2({ ...gabung, oksigen_tambahan: oksigen }).skor;
  await transaction(async (conn) => {
    const kt = KOL_TTV.filter((c) => b[c] !== undefined);
    await query(
      `UPDATE tanda_vital SET ${[...kt.map((c) => `${c} = ?`), 'oksigen_tambahan = ?', 'skor_ews = ?', ...(b.waktu ? ['waktu = ?'] : [])].join(', ')} WHERE id = ?`,
      [...kt.map((c) => nilai(b, c)), oksigen ? 1 : 0, skor, ...(b.waktu ? [b.waktu] : []), row.tanda_vital_id],
      conn,
    );
    const ki = KOL_ICU.filter((c) => b[c] !== undefined);
    if (ki.length || b.waktu) {
      await query(
        `UPDATE icu_observasi SET ${[...ki.map((c) => `${c} = ?`), ...(b.waktu ? ['waktu = ?'] : [])].join(', ')} WHERE id = ?`,
        [...ki.map((c) => nilai(b, c)), ...(b.waktu ? [b.waktu] : []), id],
        conn,
      );
    }
  });
  notifyRme(k, 'ttv');
  notifyRme(k, 'icu');
  emitEvent('ttv.tersimpan', { ttvId: row.tanda_vital_id, kunjunganId: k.id, skor, userId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'icu_observasi', entitasId: id, data: { sebelum: Object.fromEntries(Object.keys(b).map((c) => [c, lama[c] ?? null])), sesudah: b } });
  ok(res, await svc.getObservasi(id));
});

router.delete('/observasi/:obsId', tulis, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req, 'obsId');
  const row = await queryOne('SELECT * FROM icu_observasi WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Observasi');
  assertAuthorWindow(row, req, 'Observasi');
  const k = await assertKunjunganAktif(row.kunjungan_id);
  await transaction(async (conn) => {
    await query('UPDATE icu_observasi SET deleted_at = NOW() WHERE id = ?', [id], conn);
    await query("UPDATE tanda_vital SET deleted_at = NOW(), catatan = LEFT(CONCAT(COALESCE(catatan, ''), ' [DIHAPUS: ', ?, ']'), 255) WHERE id = ?", [req.body.alasan, row.tanda_vital_id], conn);
  });
  notifyRme(k, 'ttv');
  notifyRme(k, 'icu');
  await audit(req, { aksi: 'DELETE', entitas: 'icu_observasi', entitasId: id, data: { alasan: req.body.alasan } });
  ok(res, { id });
});

// -----------------------------------------------------------------------------
// Cairan masuk / keluar
// -----------------------------------------------------------------------------
const cairanSchema = z
  .object({
    waktu: zx.datetimeLalu().optional(),
    arah: z.enum(['MASUK', 'KELUAR'], { error: 'Pilih cairan masuk / keluar' }),
    jenis: zx.str(20, 'Jenis cairan wajib dipilih'),
    volume_ml: zx.num(z.number().positive('Volume harus > 0').max(10_000, 'Volume maksimal 10.000 mL'), 'Volume wajib diisi'),
    keterangan: zx.optStr(150),
  })
  .refine((b) => svc.JENIS_CAIRAN[b.arah]?.includes(b.jenis), { path: ['jenis'], message: 'Jenis tidak sesuai arah cairan' });

router.post('/kunjungan/:kid/cairan', tulis, validate({ body: cairanSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  const waktu = b.waktu ?? formatDateTime();
  const k = await assertKunjunganAktif(kid);
  await cekWaktuKunjungan(k, waktu);
  const r = await query('INSERT INTO icu_cairan (kunjungan_id, waktu, arah, jenis, volume_ml, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    kid, waktu, b.arah, b.jenis, b.volume_ml, b.keterangan ?? null, req.user.id,
  ]);
  notifyRme(k, 'icu');
  await audit(req, { aksi: 'CREATE', entitas: 'icu_cairan', entitasId: r.insertId, data: { kunjungan_id: kid, ...b } });
  created(res, await queryOne('SELECT * FROM icu_cairan WHERE id = ?', [r.insertId]));
});

router.delete('/cairan/:cairanId', tulis, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req, 'cairanId');
  const row = await queryOne('SELECT * FROM icu_cairan WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Catatan cairan');
  assertAuthorWindow(row, req, 'Catatan cairan');
  const k = await assertKunjunganAktif(row.kunjungan_id);
  await query('UPDATE icu_cairan SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [req.body.alasan, id]);
  notifyRme(k, 'icu');
  await audit(req, { aksi: 'DELETE', entitas: 'icu_cairan', entitasId: id, data: { alasan: req.body.alasan, volume_ml: row.volume_ml, jenis: row.jenis } });
  ok(res, { id });
});

// -----------------------------------------------------------------------------
// Infus kontinu & titrasi
// -----------------------------------------------------------------------------
const KATEGORI_INFUS = ['VASOPRESOR', 'INOTROPIK', 'SEDASI', 'ANALGESIK', 'INSULIN', 'ANTIARITMIA', 'ELEKTROLIT', 'CAIRAN', 'NUTRISI', 'LAINNYA'];
const SATUAN_DOSIS = ['MCG_KG_MENIT', 'MCG_MENIT', 'MG_JAM', 'MG_KG_JAM', 'UNIT_JAM', 'ML_JAM'];
const infusSchema = z
  .object({
    obat: zx.str(100, 'Nama obat / cairan wajib diisi'),
    barang_id: zx.optId(),
    kategori: z.enum(KATEGORI_INFUS).default('LAINNYA'),
    vasoaktif: enumOpt(['NOREPINEFRIN', 'EPINEFRIN', 'DOPAMIN', 'DOBUTAMIN', 'VASOPRESIN', 'MILRINON', 'FENILEFRIN']),
    sediaan: zx.optStr(150),
    konsentrasi: zx.optNum(z.number().positive('Konsentrasi harus > 0').max(100_000)),
    konsentrasi_satuan: enumOpt(['MG_ML', 'MCG_ML', 'UNIT_ML']),
    satuan_dosis: z.enum(SATUAN_DOSIS).default('ML_JAM'),
    berat_badan: zx.optNum(z.number().min(0.3).max(400)),
    mulai_at: zx.datetimeLalu().optional(),
    dosis: zx.optNum(z.number().min(0).max(100_000)),
    laju_ml_jam: zx.optNum(z.number().min(0).max(2000, 'Laju maksimal 2.000 mL/jam')),
    catatan: zx.optStr(255),
  })
  .refine((b) => !b.konsentrasi === !b.konsentrasi_satuan, { path: ['konsentrasi_satuan'], message: 'Isi konsentrasi beserta satuannya' })
  .refine((b) => !b.vasoaktif || ['VASOPRESOR', 'INOTROPIK'].includes(b.kategori), { path: ['kategori'], message: 'Obat vasoaktif berkategori Vasopresor / Inotropik' })
  .refine((b) => !(b.satuan_dosis === 'UNIT_JAM' && b.konsentrasi_satuan && b.konsentrasi_satuan !== 'UNIT_ML'), { path: ['konsentrasi_satuan'], message: 'Dosis unit/jam memerlukan konsentrasi unit/mL' })
  .refine((b) => !(b.satuan_dosis !== 'UNIT_JAM' && b.satuan_dosis !== 'ML_JAM' && b.konsentrasi_satuan === 'UNIT_ML'), { path: ['konsentrasi_satuan'], message: 'Konsentrasi unit/mL hanya untuk dosis unit/jam' });

const INFUS_SELECT = 'SELECT i.* FROM icu_infus i';
async function getInfus(id) {
  const i = await queryOne(`${INFUS_SELECT} WHERE i.id = ?`, [id]);
  if (!i) throw NotFound('Infus');
  i.titrasi = await query('SELECT t.*, g.nama AS petugas_nama FROM icu_infus_titrasi t LEFT JOIN pengguna g ON g.id = t.created_by WHERE t.infus_id = ? ORDER BY t.waktu, t.id', [id]);
  return i;
}

router.post('/kunjungan/:kid/infus', tulis, validate({ body: infusSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  const mulai = b.mulai_at ?? formatDateTime();
  const bb = b.berat_badan ?? (await svc.beratBadanTerakhir(kid));
  if (/_KG_/.test(b.satuan_dosis) && !bb) throw ValidationError({ berat_badan: 'Berat badan dosis wajib untuk dosis per kg' });
  const infusData = { ...b, berat_badan: bb };
  const awal = svc.selaraskanTitrasi(infusData, { dosis: b.dosis, laju_ml_jam: b.laju_ml_jam });
  const id = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(kid, conn);
    await cekWaktuKunjungan(k, mulai, conn);
    if (b.barang_id && !(await queryOne("SELECT id FROM barang WHERE id = ? AND jenis = 'OBAT'", [b.barang_id], conn))) throw ValidationError({ barang_id: 'Obat tidak ditemukan' });
    const r = await query(
      `INSERT INTO icu_infus (kunjungan_id, obat, barang_id, kategori, vasoaktif, sediaan, konsentrasi, konsentrasi_satuan, satuan_dosis, berat_badan, mulai_at, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [kid, b.obat, b.barang_id ?? null, b.kategori, b.vasoaktif ?? null, b.sediaan ?? null, b.konsentrasi ?? null, b.konsentrasi_satuan ?? null, b.satuan_dosis, bb, mulai, b.catatan ?? null, req.user.id],
      conn,
    );
    await query('INSERT INTO icu_infus_titrasi (infus_id, waktu, dosis, laju_ml_jam, alasan, created_by) VALUES (?, ?, ?, ?, ?, ?)', [r.insertId, mulai, awal.dosis, awal.laju_ml_jam, 'Mulai', req.user.id], conn);
    return r.insertId;
  });
  notifyRme(await getKunjungan(kid), 'icu');
  await audit(req, { aksi: 'CREATE', entitas: 'icu_infus', entitasId: id, data: { kunjungan_id: kid, ...b, ...awal } });
  created(res, await getInfus(id));
});

const titrasiSchema = z.object({
  waktu: zx.datetimeLalu().optional(),
  dosis: zx.optNum(z.number().min(0).max(100_000)),
  laju_ml_jam: zx.optNum(z.number().min(0).max(2000, 'Laju maksimal 2.000 mL/jam')),
  alasan: zx.optStr(255),
});

/**
 * Catat satu titrasi infus kontinu — WAJIB di dalam transaksi. Dipakai rute di bawah dan modul
 * perangkat (laju pompa infus yang divalidasi perawat, N3-13). `b` sudah lolos titrasiSchema.
 */
export async function titrasiInfusIcu(conn, { infusId, b, userId }) {
  const waktu = b.waktu ?? formatDateTime();
  const i = await queryOne('SELECT * FROM icu_infus WHERE id = ? FOR UPDATE', [infusId], conn);
  if (!i) throw NotFound('Infus');
  if (i.status !== 'BERJALAN') throw Conflict('Infus sudah dihentikan');
  await assertKunjunganAktif(i.kunjungan_id, conn);
  const akhir = await queryOne('SELECT MAX(waktu) AS w FROM icu_infus_titrasi WHERE infus_id = ?', [infusId], conn);
  if (akhir?.w && waktu < String(akhir.w)) throw ValidationError({ waktu: 'Waktu titrasi tidak boleh sebelum titrasi terakhir' });
  const t = svc.selaraskanTitrasi(i, b);
  await query('INSERT INTO icu_infus_titrasi (infus_id, waktu, dosis, laju_ml_jam, alasan, created_by) VALUES (?, ?, ?, ?, ?, ?)', [infusId, waktu, t.dosis, t.laju_ml_jam, b.alasan ?? null, userId], conn);
  return { i, t, waktu };
}

router.post('/infus/:infusId/titrasi', tulis, validate({ body: titrasiSchema }), async (req, res) => {
  const id = paramId(req, 'infusId');
  const b = req.body;
  const hasil = await transaction((conn) => titrasiInfusIcu(conn, { infusId: id, b, userId: req.user.id }));
  const waktu = hasil.waktu;
  notifyRme(await getKunjungan(hasil.i.kunjungan_id), 'icu');
  await audit(req, { aksi: 'UPDATE', entitas: 'icu_infus', entitasId: id, data: { titrasi: hasil.t, waktu, alasan: b.alasan } });
  ok(res, await getInfus(id));
});

router.post('/infus/:infusId/stop', tulis, validate({ body: z.object({ waktu: zx.datetimeLalu().optional(), alasan: zx.optStr(255) }) }), async (req, res) => {
  const id = paramId(req, 'infusId');
  const waktu = req.body.waktu ?? formatDateTime();
  const i = await transaction(async (conn) => {
    const i = await queryOne('SELECT * FROM icu_infus WHERE id = ? FOR UPDATE', [id], conn);
    if (!i) throw NotFound('Infus');
    if (i.status !== 'BERJALAN') throw Conflict('Infus sudah dihentikan');
    await assertKunjunganAktif(i.kunjungan_id, conn);
    const akhir = await queryOne('SELECT MAX(waktu) AS w FROM icu_infus_titrasi WHERE infus_id = ?', [id], conn);
    if (akhir?.w && waktu < String(akhir.w)) throw ValidationError({ waktu: 'Waktu henti tidak boleh sebelum titrasi terakhir' });
    await query("UPDATE icu_infus SET status = 'BERHENTI', selesai_at = ?, alasan_stop = ? WHERE id = ?", [waktu, req.body.alasan ?? null, id], conn);
    return i;
  });
  notifyRme(await getKunjungan(i.kunjungan_id), 'icu');
  await audit(req, { aksi: 'UPDATE', entitas: 'icu_infus', entitasId: id, data: { stop: waktu, alasan: req.body.alasan } });
  ok(res, await getInfus(id));
});

// -----------------------------------------------------------------------------
// Skor SOFA / APACHE II / qSOFA
// -----------------------------------------------------------------------------
const opt = (min, max) => zx.optNum(z.number().min(min).max(max));
const inputSkorSchema = z
  .object({
    pao2: opt(10, 800), paco2: opt(5, 200), fio2: opt(0.21, 100), aado2: opt(0, 800), dukungan_napas: zx.bool().optional(),
    trombosit: opt(0, 3000), bilirubin: opt(0, 100), map: opt(10, 250), dopamin: opt(0, 100), dobutamin: opt(0, 100), epinefrin: opt(0, 10), norepinefrin: opt(0, 10),
    gcs: opt(3, 15), kreatinin: opt(0, 40), urin_ml_24j: opt(0, 30000),
    suhu: opt(20, 45), nadi: opt(0, 300), respirasi: opt(0, 100), ph: opt(6.5, 8), hco3: opt(1, 80), natrium: opt(80, 220), kalium: opt(1, 12),
    hematokrit: opt(5, 80), leukosit: opt(0, 500), umur: opt(0, 130), sistolik: opt(20, 300),
    penyakit_kronis: zx.bool().optional(), gagal_ginjal_akut: zx.bool().optional(),
    jenis_admisi: enumOpt(['NON_OPERATIF', 'PASCA_BEDAH_DARURAT', 'PASCA_BEDAH_ELEKTIF']),
    kategori_diagnosis: enumOpt(Object.keys(KATEGORI_DIAGNOSIS)),
  })
  .strict();
const JENIS_SKOR = z.enum(['SOFA', 'APACHE_II', 'QSOFA']);

function hitung(jenis, input) {
  const bersih = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null && v !== undefined));
  return { bersih, hasil: HITUNG[jenis](bersih) };
}

router.post('/skor/hitung', lihat, validate({ body: z.object({ jenis: JENIS_SKOR, input: inputSkorSchema }) }), (req, res) => ok(res, hitung(req.body.jenis, req.body.input).hasil));

router.get('/kunjungan/:kid/skor', lihat, validate({ query: z.object({ jenis: JENIS_SKOR.optional() }) }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const p = [kid];
  let f = '';
  if (req.validQuery.jenis) {
    f = ' AND s.jenis = ?';
    p.push(req.validQuery.jenis);
  }
  ok(res, await query(`SELECT s.*, g.nama AS petugas_nama FROM icu_skor s LEFT JOIN pengguna g ON g.id = s.created_by WHERE s.kunjungan_id = ? AND s.deleted_at IS NULL${f} ORDER BY s.waktu DESC LIMIT 200`, p));
});

router.get('/kunjungan/:kid/skor/prefill', lihat, validate({ query: z.object({ jenis: JENIS_SKOR, waktu: zx.datetime().optional() }) }), async (req, res) => {
  const kid = paramId(req, 'kid');
  await getKunjungan(kid);
  const pre = await svc.prefillSkor(kid, req.validQuery.jenis, req.validQuery.waktu ?? formatDateTime());
  ok(res, { ...pre, hasil: hitung(req.validQuery.jenis, pre.input).hasil });
});

router.post(
  '/kunjungan/:kid/skor',
  tulis,
  validate({ body: z.object({ jenis: JENIS_SKOR, waktu: zx.datetimeLalu().optional(), input: inputSkorSchema, catatan: zx.optStr(255) }) }),
  async (req, res) => {
    const kid = paramId(req, 'kid');
    const b = req.body;
    const { bersih, hasil } = hitung(b.jenis, b.input);
    if (!Object.keys(hasil.rincian).length) throw BadRequest('Belum ada komponen skor yang terisi');
    const k = await assertKunjunganAktif(kid);
    const waktu = b.waktu ?? formatDateTime();
    const r = await query(
      'INSERT INTO icu_skor (kunjungan_id, jenis, waktu, skor, prediksi_mortalitas, input, rincian, lengkap, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [kid, b.jenis, waktu, hasil.skor, hasil.prediksi_mortalitas ?? null, JSON.stringify(bersih), JSON.stringify({ ...hasil.rincian, _hilang: hasil.hilang, ...(hasil.aps !== undefined ? { _aps: hasil.aps, _umur: hasil.poin_umur, _kronis: hasil.poin_kronis } : {}) }), hasil.lengkap ? 1 : 0, b.catatan ?? null, req.user.id],
    );
    notifyRme(k, 'icu');
    await audit(req, { aksi: 'CREATE', entitas: 'icu_skor', entitasId: r.insertId, data: { kunjungan_id: kid, jenis: b.jenis, skor: hasil.skor } });
    created(res, await queryOne('SELECT * FROM icu_skor WHERE id = ?', [r.insertId]));
  },
);

router.delete('/skor/:skorId', tulis, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req, 'skorId');
  const row = await queryOne('SELECT * FROM icu_skor WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Skor');
  assertAuthorWindow(row, req, 'Skor');
  const k = await assertKunjunganAktif(row.kunjungan_id);
  await query("UPDATE icu_skor SET deleted_at = NOW(), catatan = LEFT(CONCAT(COALESCE(catatan, ''), ' [DIHAPUS: ', ?, ']'), 255) WHERE id = ?", [req.body.alasan, id]);
  notifyRme(k, 'icu');
  await audit(req, { aksi: 'DELETE', entitas: 'icu_skor', entitasId: id, data: { alasan: req.body.alasan } });
  ok(res, { id });
});

export default { prefix: '/icu', router };
