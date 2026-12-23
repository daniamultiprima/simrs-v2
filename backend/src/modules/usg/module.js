/**
 * USG TERSTRUKTUR — laporan ultrasonografi obstetri (TM1/TM2/TM3, tunggal/kembar), ginekologi, abdomen &
 * lainnya, dengan hitungan otomatis (UK CRL/biometri, HPL USG, TBJ Hadlock, persentil INTERGROWTH-21st/Hadlock,
 * cairan ketuban, previa, diskordansi kembar, O-RADS), gambar (lampiran 'usg_pemeriksaan'), tanda tangan dokter
 * (FINAL) & cetak "Laporan Hasil USG" (/cetak/usg/:id). Migrasi 819. Rumus: usg.rumus.js.
 *
 *   GET    /usg/definisi                      pilihan isian, daftar anatomi/organ, referensi rumus
 *   POST   /usg/pratinjau                     hitungan langsung tanpa simpan (form)
 *   GET    /usg/daftar?dari&sampai&jenis&status&q   daftar pemeriksaan (halaman /usg)
 *   GET    /usg/kunjungan/:kid                { kunjungan, kehamilan, pemeriksaan[], order_usg[] }
 *   POST   /usg/kunjungan/:kid                buat laporan (DRAF)
 *   GET    /usg/pasien/:pid                   riwayat USG pasien (ringkas)
 *   GET    /usg/kehamilan/:hid/grafik         titik biometri & TBJ per janin lintas kunjungan (grafik pertumbuhan)
 *   GET    /usg/:id                           detail + hitungan + ringkasan + lampiran (tampilan & cetak)
 *   PUT    /usg/:id                           ubah DRAF
 *   POST   /usg/:id/final                     tanda tangan dokter → FINAL (terkunci)
 *   POST   /usg/:id/buka  { alasan }          buka kembali FINAL → DRAF (dokter; tercatat audit)
 *   POST   /usg/:id/koreksi-hpl               terapkan HPL USG ke episode kehamilan (hpl_dasar = USG)
 *   DELETE /usg/:id  { alasan }               hapus DRAF
 *
 * Akses:
 *   baca  : rme.lihat / radiologi.lihat|proses|validasi + aturan akses kunjungan (unit, rahasia, log akses RM).
 *   tulis : laporan biasa → rme.tulis pada kunjungan aktif/masa tenggang (kunjunganAkses 'TULIS');
 *           laporan untuk item order radiologi → radiologi.proses|validasi & order masih bisa diisi hasil.
 *   final : HANYA akun yang tertaut nakes DOKTER / DOKTER_SPESIALIS (expertise — sama dengan validasi radiologi).
 * Sinkronisasi: item order → order_penunjang_item.hasil_teks/kesan; ANC kunjungan yang sama → kia_anc.usg = 1 &
 * usg_hasil (diawali penanda "[USG #id]", teks isian manual tidak ditimpa).
 */
import { emitEvent } from '../../core/events.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { getKunjungan, assertAksesKunjungan, assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { simpanHasilTeks } from '../penunjang/penunjang.service.js';
import { usiaKehamilan, trimester as trimesterAnc, hphtDariHpl } from '../kia-maternal/maternal.rules.js';
import { hitungUsg, LABEL_ANATOMI, ORGAN_ABDOMEN, biometriPadaPersentil, tbjPadaPersentil } from './usg.rumus.js';
import { ringkasanUsg, ringkasanPendek, LABEL_JENIS } from './usg.teks.js';

// -----------------------------------------------------------------------------
// Kamus
// -----------------------------------------------------------------------------
export const JENIS = ['OBSTETRI', 'GINEKOLOGI', 'ABDOMEN', 'LAINNYA'];
export const CARA = { TRANSABDOMINAL: 'Transabdominal', TRANSVAGINAL: 'Transvaginal', TRANSPERINEAL: 'Transperineal', TRANSREKTAL: 'Transrektal' };
const PRESENTASI = { KEPALA: 'Kepala', BOKONG: 'Bokong (sungsang)', LINTANG: 'Lintang', OBLIK: 'Oblik', BELUM_DINILAI: 'Belum dapat dinilai' };
const LOKASI = { INTRAUTERIN: 'Intrauterin', EKTOPIK: 'Ektopik (ekstrauterin)', BELUM_TERLIHAT: 'Belum terlihat (PUL)' };
const KORION = { DCDA: 'Dikorionik-diamniotik (DCDA)', MCDA: 'Monokorionik-diamniotik (MCDA)', MCMA: 'Monokorionik-monoamniotik (MCMA)' };
const PLASENTA = { ANTERIOR: 'Anterior', POSTERIOR: 'Posterior', FUNDUS: 'Fundus', LATERAL_KANAN: 'Lateral kanan', LATERAL_KIRI: 'Lateral kiri' };
const STATUS_ANATOMI = { NORMAL: 'Normal', KELAINAN: 'Kelainan', TIDAK_TERVISUALISASI: 'Tidak tervisualisasi' };
const CAIRAN_KUAL = { CUKUP: 'Cukup', KURANG: 'Kurang', BERLEBIH: 'Berlebih' };
const UA_EDF = { NORMAL: 'Positif (normal)', ABSEN: 'Absen (AEDF)', TERBALIK: 'Terbalik (REDF)' };
const POSISI_UTERUS = { ANTEFLEKSI: 'Antefleksi', RETROFLEKSI: 'Retrofleksi', MEDIOPOSISI: 'Medioposisi' };
const MIOMETRIUM = { HOMOGEN: 'Homogen', MIOMA: 'Mioma', ADENOMIOSIS: 'Adenomiosis', LAINNYA: 'Lainnya' };
const POLA_ENDOMETRIUM = { TRILAMINAR: 'Trilaminar', HOMOGEN_HIPEREKOIK: 'Homogen hiperekoik', HETEROGEN: 'Heterogen', CAIRAN: 'Cairan intrakavum' };
const IUD = { TIDAK_ADA: 'Tidak ada', INTRAKAVUM: 'Intrakavum (posisi baik)', MALPOSISI: 'Malposisi' };
const LESI_OVARIUM = {
  TIDAK_ADA: 'Tidak ada', KISTA_SEDERHANA: 'Kista sederhana', KISTA_HEMORAGIK: 'Kista hemoragik', ENDOMETRIOMA: 'Endometrioma', DERMOID: 'Kista dermoid',
  MULTILOKULER: 'Kista multilokuler', SOLID: 'Massa solid', LAINNYA: 'Lainnya',
};
const ORADS = {
  0: 'O-RADS 0 — evaluasi tidak lengkap', 1: 'O-RADS 1 — normal (ovarium premenopause fisiologis)', 2: 'O-RADS 2 — hampir pasti jinak (< 1%)',
  3: 'O-RADS 3 — risiko rendah (1–<10%)', 4: 'O-RADS 4 — risiko menengah (10–<50%)', 5: 'O-RADS 5 — risiko tinggi (≥ 50%)',
};
const CAIRAN_BEBAS = { TIDAK_ADA: 'Tidak ada', MINIMAL: 'Minimal (fisiologis)', SEDANG: 'Sedang', BANYAK: 'Banyak' };
const STATUS_ORGAN = { NORMAL: 'Normal', ABNORMAL: 'Abnormal', TIDAK_TERVISUALISASI: 'Tidak tervisualisasi' };
const HIDRONEFROSIS = { TIDAK: 'Tidak ada', RINGAN: 'Ringan', SEDANG: 'Sedang', BERAT: 'Berat' };

export const REFERENSI = [
  'UK dari CRL: Robinson & Fleming, Br J Obstet Gynaecol 1975 (ISUOG 11–14 minggu 2023: CRL ≤ 84 mm)',
  'UK dari BPD/HC/AC/FL & komposit: Hadlock dkk., Radiology 1984;152:497–501',
  'Taksiran berat janin: Hadlock dkk., Am J Obstet Gynecol 1985;151:333–7 (model 4/3/2 parameter)',
  'Persentil TBJ: Hadlock, Harrist & Martinez-Poyer, Radiology 1991;181:129–33 (SD 12,7%)',
  'Persentil BPD/HC/AC/FL: INTERGROWTH-21st, Papageorghiou dkk., Lancet 2014;384:869–79 (14–40 minggu; BPD luar-dalam)',
  'Koreksi HPL: ACOG Committee Opinion 700 (Methods for estimating the due date)',
  'Cairan ketuban: SMFM Consult Series #46 (2018) — AFI ≥ 24 cm / SDP ≥ 8 cm polihidramnion; SDP < 2 cm / AFI ≤ 5 cm oligohidramnion',
  'Kehamilan gagal: SRU consensus 2013 (CRL ≥ 7 mm tanpa aktivitas jantung; MSD ≥ 25 mm tanpa embrio)',
  'Plasenta letak rendah/previa: RCOG Green-top Guideline 27a (2018) — < 20 mm dari OUI, USG ulang 32 minggu',
  'Massa adneksa: ACR O-RADS US v2022',
];

// -----------------------------------------------------------------------------
// Skema
// -----------------------------------------------------------------------------
const pilih = (obj) => z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(obj)).nullable().optional());
const des = (min, maks, label) => zx.optNum(z.number().min(min, `${label} ${min}–${maks}`).max(maks, `${label} ${min}–${maks}`));
const bul = (min, maks, label) => zx.optNum(z.number().int(`${label} bilangan bulat`).min(min, `${label} ${min}–${maks}`).max(maks, `${label} ${min}–${maks}`));
const boolOpt = () => z.preprocess((v) => (v === '' || v === undefined ? null : v), zx.bool().nullable().optional());

const janinSchema = z.object({
  label: z.enum(['A', 'B', 'C', 'D']).optional(),
  msd_mm: des(1, 80, 'MSD (mm)'),
  yolk_sac: boolOpt(),
  aktivitas_jantung: pilih({ ADA: 1, TIDAK_ADA: 1 }),
  djj: bul(40, 240, 'DJJ'),
  gerak: pilih({ ADA: 1, BERKURANG: 1, TIDAK_ADA: 1 }),
  presentasi: pilih(PRESENTASI),
  crl_mm: des(1, 90, 'CRL (mm)'),
  nt_mm: des(0.3, 15, 'NT (mm)'),
  bpd_mm: des(10, 115, 'BPD (mm)'),
  hc_mm: des(40, 400, 'HC (mm)'),
  ac_mm: des(30, 450, 'AC (mm)'),
  fl_mm: des(5, 90, 'FL (mm)'),
  sdp_cm: des(0, 25, 'SDP (cm)'),
  jenis_kelamin: pilih({ L: 1, P: 1, TIDAK_DINILAI: 1 }),
  anatomi: z.partialRecord(z.enum(Object.keys(LABEL_ANATOMI)), z.enum(Object.keys(STATUS_ANATOMI))).default({}),
  anomali_catatan: zs.teks(500),
  ua_pi: des(0.1, 5, 'PI a. umbilikalis'),
  ua_edf: pilih(UA_EDF),
  mca_pi: des(0.1, 5, 'PI MCA'),
});

const obstetriSchema = z.object({
  lokasi: pilih(LOKASI),
  korionisitas: pilih(KORION),
  janin: z.array(janinSchema).min(1, 'Isi minimal satu janin').max(4, 'Maksimal 4 janin'),
  cairan: z.object({ afi_q1: des(0, 20, 'AFI Q1'), afi_q2: des(0, 20, 'AFI Q2'), afi_q3: des(0, 20, 'AFI Q3'), afi_q4: des(0, 20, 'AFI Q4'), sdp_cm: des(0, 25, 'SDP (cm)'), kualitatif: pilih(CAIRAN_KUAL) }).default({}),
  plasenta: z.object({ lokasi: pilih(PLASENTA), grade: bul(0, 3, 'Grade plasenta'), menutupi_ostium: boolOpt(), jarak_ostium_mm: bul(0, 200, 'Jarak ke OUI (mm)'), kelainan: zs.teks(200) }).default({}),
  serviks: z.object({ panjang_mm: des(0, 80, 'Panjang serviks (mm)') }).default({}),
});

const ovariumSchema = z.object({
  tervisualisasi: boolOpt(),
  panjang_mm: des(1, 250, 'Panjang (mm)'), lebar_mm: des(1, 250, 'Lebar (mm)'), ap_mm: des(1, 250, 'AP (mm)'),
  folikel: bul(0, 100, 'Jumlah folikel'),
  lesi: pilih(LESI_OVARIUM),
  lesi_ukuran_mm: des(1, 400, 'Ukuran lesi (mm)'),
  orads: bul(0, 5, 'O-RADS'),
  catatan: zs.teks(300),
}).default({});

const ginekologiSchema = z.object({
  menopause: boolOpt(),
  perdarahan_pascamenopause: boolOpt(),
  uterus: z.object({
    posisi: pilih(POSISI_UTERUS),
    panjang_mm: des(10, 300, 'Panjang uterus (mm)'), lebar_mm: des(10, 300, 'Lebar uterus (mm)'), ap_mm: des(5, 300, 'AP uterus (mm)'),
    miometrium: pilih(MIOMETRIUM),
    mioma: z.array(z.object({ lokasi: zs.teks(60), ukuran_mm: des(1, 300, 'Ukuran mioma (mm)') })).max(10).default([]),
    endometrium_mm: des(0, 60, 'Tebal endometrium (mm)'),
    endometrium_pola: pilih(POLA_ENDOMETRIUM),
    iud: pilih(IUD),
    catatan: zs.teks(300),
  }).default({}),
  ovarium_kanan: ovariumSchema,
  ovarium_kiri: ovariumSchema,
  cairan_bebas: pilih(CAIRAN_BEBAS),
});

const organSchema = z.object({
  status: pilih(STATUS_ORGAN),
  ukuran_mm: des(0, 400, 'Ukuran (mm)'),
  dinding_mm: des(0, 50, 'Tebal dinding (mm)'),
  panjang_mm: des(1, 200, 'Panjang (mm)'), lebar_mm: des(1, 200, 'Lebar (mm)'), ap_mm: des(1, 200, 'AP (mm)'),
  residu_ml: bul(0, 3000, 'Residu urin (mL)'),
  hidronefrosis: pilih(HIDRONEFROSIS),
  batu: boolOpt(),
  catatan: zs.teks(300),
});
const abdomenSchema = z.object({ organ: z.partialRecord(z.enum(Object.keys(ORGAN_ABDOMEN)), organSchema).default({}) });

const usgSchema = z
  .object({
    jenis: z.enum(JENIS, { error: 'Pilih jenis pemeriksaan USG' }),
    waktu: zx.datetimeLalu('Waktu pemeriksaan wajib diisi'),
    pemeriksa_id: zx.optId(),
    kehamilan_id: zx.optId(),
    order_item_id: zx.optId(),
    cara: pilih(CARA),
    alat: zs.teks(120),
    indikasi: zs.teks(500),
    hpht: zx.optDate(),
    detail: z.unknown().optional(),
    temuan: zs.teksPanjang(5000),
    kesimpulan: zs.teksPanjang(2000),
    saran: zs.teksPanjang(1000),
    gambar_cetak: z.array(zx.id()).max(12, 'Maksimal 12 gambar dicetak').default([]),
  })
  .transform((b, ctx) => {
    const sk = { OBSTETRI: obstetriSchema, GINEKOLOGI: ginekologiSchema, ABDOMEN: abdomenSchema }[b.jenis];
    if (!sk) return { ...b, detail: {} };
    const r = sk.safeParse(b.detail ?? {});
    if (!r.success) {
      for (const i of r.error.issues) ctx.addIssue({ code: 'custom', path: ['detail', ...i.path], message: i.message });
      return z.NEVER;
    }
    // Label janin A, B, C, D berurutan.
    if (b.jenis === 'OBSTETRI') r.data.janin = r.data.janin.map((j, i) => ({ ...j, label: String.fromCharCode(65 + i) }));
    return { ...b, detail: r.data };
  })
  .superRefine((b, ctx) => {
    if (b.hpht && b.hpht > formatDate()) ctx.addIssue({ code: 'custom', path: ['hpht'], message: 'HPHT tidak boleh melebihi hari ini' });
    if (b.jenis !== 'OBSTETRI' && b.kehamilan_id) ctx.addIssue({ code: 'custom', path: ['kehamilan_id'], message: 'Episode kehamilan hanya untuk USG obstetri' });
  });

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') });
const koreksiSchema = z.object({ kunjungan_id: zx.optId() });
const daftarSchema = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  jenis: z.enum(JENIS).optional(),
  status: z.enum(['DRAF', 'FINAL']).optional(),
  q: z.string().trim().max(100).optional(),
});

// -----------------------------------------------------------------------------
// Bentuk baris & hitungan
// -----------------------------------------------------------------------------
const json = (v, bawaan) => (v === null || v === undefined ? bawaan : typeof v === 'string' ? JSON.parse(v) : v);
const tglDari = (v) => (v ? String(v).slice(0, 10) : null);
const namaNakes = (alias) => `TRIM(CONCAT_WS(' ', ${alias}.gelar_depan, ${alias}.nama, ${alias}.gelar_belakang))`;

const SELECT_USG = `SELECT u.*, ${namaNakes('np')} AS pemeriksa_nama, ${namaNakes('nd')} AS dokter_nama, nd.no_sip AS dokter_sip, nd.spesialisasi AS dokter_spesialisasi,
       k.no_registrasi, k.unit_id, oi.order_id, op.no_order, op.status AS order_status, ly.nama AS layanan_nama
  FROM usg_pemeriksaan u
  JOIN kunjungan k ON k.id = u.kunjungan_id
  LEFT JOIN nakes np ON np.id = u.pemeriksa_id
  LEFT JOIN nakes nd ON nd.id = u.dokter_id
  LEFT JOIN order_penunjang_item oi ON oi.id = u.order_item_id
  LEFT JOIN order_penunjang op ON op.id = oi.order_id
  LEFT JOIN layanan ly ON ly.id = oi.layanan_id`;

/** Konteks hitungan obstetri dari episode kehamilan (HPL terkini) atau HPHT isian. */
const ctxHitung = (row, keh) => ({
  tanggal: tglDari(row.waktu),
  hpht: keh?.hpht ? tglDari(keh.hpht) : tglDari(row.hpht),
  hplAcuan: keh?.hpl ? tglDari(keh.hpl) : null,
  hplDasar: keh?.hpl_dasar ?? null,
});

export function bentukUsg(row, keh = null) {
  if (!row) return null;
  const detail = json(row.detail, {});
  const r = { ...row, detail, gambar_cetak: json(row.gambar_cetak, []), hasil_hitung: undefined, waktu: row.waktu ? String(row.waktu).slice(0, 19) : row.waktu, hpht: tglDari(row.hpht), hpl_usg: tglDari(row.hpl_usg) };
  const hitung = hitungUsg(row.jenis, detail, ctxHitung(row, keh));
  return { ...r, hitung, ringkasan: ringkasanUsg({ ...r }, hitung) };
}

async function kehamilanMap(rows, conn) {
  const ids = [...new Set(rows.map((r) => r.kehamilan_id).filter(Boolean))];
  if (!ids.length) return new Map();
  const keh = await query('SELECT id, hpht, hpl, hpl_dasar, status, gravida, partus, abortus FROM kia_kehamilan WHERE id IN (?)', [ids], conn);
  return new Map(keh.map((k) => [Number(k.id), k]));
}

async function bentukBanyak(rows, conn) {
  const m = await kehamilanMap(rows, conn);
  return rows.map((r) => bentukUsg(r, m.get(Number(r.kehamilan_id)) ?? null));
}

/** Ringkasan episode kehamilan untuk konteks hitungan (HPL terkini). */
const kehRingkas = (id, conn) => (id ? queryOne('SELECT id, hpht, hpl, hpl_dasar FROM kia_kehamilan WHERE id = ?', [id], conn) : Promise.resolve(null));

async function ambil(id, conn) {
  const row = await queryOne(`${SELECT_USG} WHERE u.id = ?`, [id], conn);
  if (!row) throw NotFound('Laporan USG');
  return row;
}

// -----------------------------------------------------------------------------
// Akses
// -----------------------------------------------------------------------------
const IZIN_LIHAT = ['rme.lihat', 'radiologi.lihat', 'radiologi.proses', 'radiologi.validasi'];
const IZIN_TULIS = ['rme.tulis', 'radiologi.proses', 'radiologi.validasi'];
const IZIN_RADIOLOGI_TULIS = ['radiologi.proses', 'radiologi.validasi'];
const BISA_INPUT_HASIL = ['DITERIMA', 'SAMPEL_DIAMBIL', 'DIPROSES'];
const punya = (user, codes) => codes.some((c) => hasPermission(user.izin, c));
export const isDokter = (user) => Boolean(user?.nakesId) && String(user?.nakesProfesi ?? '').startsWith('DOKTER');
/** Layanan USG: modalitas DICOM US atau kode/nama layanan USG. */
const SQL_LAYANAN_USG = "(l.dicom_modalitas = 'US' OR l.kode LIKE 'RAD-USG%' OR l.nama LIKE '%USG%' OR l.nama LIKE '%ultraso%')";

async function aksesBaca(req, row) {
  const k = await getKunjungan(row.kunjungan_id);
  await assertAksesKunjungan(req.user, k, { aksi: 'BACA', req, sumber: 'Laporan USG' });
  return k;
}

/** Item order USG milik kunjungan ini (untuk laporan dari radiologi). */
async function itemOrderUsg(itemId, kunjunganId, conn) {
  const it = await queryOne(
    `SELECT oi.id, oi.order_id, oi.status, o.status AS order_status, o.jenis, o.kunjungan_id, l.nama AS layanan_nama
       FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id JOIN layanan l ON l.id = oi.layanan_id
      WHERE oi.id = ? AND ${SQL_LAYANAN_USG}`,
    [itemId],
    conn,
  );
  if (!it || Number(it.kunjungan_id) !== Number(kunjunganId) || it.jenis !== 'RADIOLOGI') throw ValidationError({ order_item_id: 'Item order USG tidak ditemukan pada kunjungan ini' });
  if (it.status === 'BATAL') throw ValidationError({ order_item_id: 'Item order sudah dibatalkan' });
  return it;
}

/**
 * Akses TULIS. Laporan bertaut item order radiologi → izin radiologi & order masih bisa diisi; selain itu
 * rme.tulis + kunjungan aktif/masa tenggang.
 */
async function aksesTulis(req, { kunjungan_id, order_item_id }, conn, { izinkanOrderTertutup = false } = {}) {
  if (order_item_id) {
    if (!punya(req.user, IZIN_RADIOLOGI_TULIS)) throw Forbidden('Laporan USG untuk order radiologi diisi petugas/dokter radiologi (radiologi.proses/validasi)');
    const k = await getKunjungan(kunjungan_id, conn);
    await assertAksesKunjungan(req.user, k, { aksi: 'TULIS', req, sumber: 'Laporan USG' });
    const it = await itemOrderUsg(order_item_id, kunjungan_id, conn);
    if (!izinkanOrderTertutup && !BISA_INPUT_HASIL.includes(it.order_status)) {
      throw Conflict(it.order_status === 'DIMINTA' ? 'Terima order radiologi terlebih dahulu' : `Order radiologi sudah ${it.order_status} — laporan terkunci`);
    }
    return { k, it };
  }
  if (!hasPermission(req.user.izin, 'rme.tulis')) throw Forbidden();
  const k = await kunjunganAkses(req, kunjungan_id, 'TULIS', conn);
  return { k, it: null };
}

/** Nakes pemeriksa (aktif). */
async function cekPemeriksa(req, id, conn) {
  const nid = id ?? req.user.nakesId ?? null;
  if (!nid) return null;
  const n = await queryOne('SELECT id FROM nakes WHERE id = ? AND aktif = 1', [nid], conn);
  if (!n) throw ValidationError({ pemeriksa_id: 'Pemeriksa tidak ditemukan / nonaktif' });
  return n.id;
}

async function cekKehamilan(id, pasienId, conn) {
  if (!id) return null;
  const keh = await queryOne('SELECT * FROM kia_kehamilan WHERE id = ?', [id], conn);
  if (!keh || Number(keh.pasien_id) !== Number(pasienId)) throw ValidationError({ kehamilan_id: 'Kehamilan bukan milik pasien ini' });
  return keh;
}

/** Gambar cetak hanya lampiran gambar milik laporan ini (yang tidak valid dibuang). */
async function saringGambar(usgId, ids, conn) {
  if (!usgId || !ids?.length) return [];
  const rows = await query("SELECT id FROM lampiran WHERE entitas = 'usg_pemeriksaan' AND entitas_id = ? AND deleted_at IS NULL AND mime LIKE 'image/%' AND id IN (?)", [usgId, ids], conn);
  const sah = new Set(rows.map((r) => Number(r.id)));
  return [...new Set(ids.map(Number))].filter((i) => sah.has(i));
}

// Lampiran gambar USG (JPEG/PNG dari mesin, PDF, DICOM) — akses mengikuti kunjungan; FINAL terkunci.
registerLampiranEntitas('usg_pemeriksaan', {
  lihat: IZIN_LIHAT,
  tulis: IZIN_TULIS,
  tipe: ['image', 'pdf', 'dicom'],
  akses: async (user, entitasId, req, aksi) => {
    const u = await queryOne('SELECT u.id, u.status, u.order_item_id, k.id AS kid, k.pasien_id, k.unit_id FROM usg_pemeriksaan u JOIN kunjungan k ON k.id = u.kunjungan_id WHERE u.id = ?', [entitasId]);
    if (!u) throw NotFound('Laporan USG');
    await assertAksesKunjungan(user, { id: u.kid, pasien_id: u.pasien_id, unit_id: u.unit_id }, { req, aksi, sumber: 'Lampiran USG' });
    if (aksi === 'TULIS' && u.status === 'FINAL') throw Conflict('Laporan USG sudah final — buka kembali untuk mengubah gambar');
    if (aksi === 'TULIS' && !u.order_item_id && !hasPermission(user.izin, 'rme.tulis')) throw Forbidden();
    if (aksi === 'TULIS' && u.order_item_id && !punya(user, IZIN_RADIOLOGI_TULIS)) throw Forbidden();
  },
});

// -----------------------------------------------------------------------------
// Sinkronisasi ke order radiologi & ANC
// -----------------------------------------------------------------------------
const PENANDA = (id) => `[USG #${id}]`;

/** Tautkan ANC kunjungan yang sama + isi usg/usg_hasil (tanpa menimpa teks manual). */
async function sinkronAnc(row, b, conn) {
  if (row.jenis !== 'OBSTETRI' || !row.kehamilan_id) return null;
  const anc = await queryOne('SELECT id, usg_hasil FROM kia_anc WHERE kunjungan_id = ? AND kehamilan_id = ?', [row.kunjungan_id, row.kehamilan_id], conn);
  if (!anc) return null;
  const teks = `${PENANDA(row.id)} ${ringkasanPendek(b, b.hitung, 980)}`.slice(0, 1000);
  if (!anc.usg_hasil || String(anc.usg_hasil).startsWith(PENANDA(row.id))) await query('UPDATE kia_anc SET usg = 1, usg_hasil = ? WHERE id = ?', [teks, anc.id], conn);
  else await query('UPDATE kia_anc SET usg = 1 WHERE id = ?', [anc.id], conn);
  if (Number(row.kia_anc_id) !== Number(anc.id)) await query('UPDATE usg_pemeriksaan SET kia_anc_id = ? WHERE id = ?', [anc.id, row.id], conn);
  return anc.id;
}

/** Simpan + sinkron; dipanggil setelah INSERT/UPDATE. */
async function setelahSimpan(id, conn) {
  const awal = await ambil(id, conn);
  const keh = await kehRingkas(awal.kehamilan_id, conn);
  const b0 = bentukUsg(awal, keh);
  const h = b0.hitung ?? {};
  await query(
    'UPDATE usg_pemeriksaan SET hasil_hitung = ?, trimester = ?, uk_usg_hari = ?, hpl_usg = ?, jumlah_janin = ?, tbj_gram = ? WHERE id = ?',
    [
      JSON.stringify(h),
      awal.jenis === 'OBSTETRI' ? h.trimester ?? null : null,
      h.uk_usg_hari ?? null,
      h.hpl_usg ?? null,
      awal.jenis === 'OBSTETRI' ? (b0.detail.janin?.length ?? null) : null,
      awal.jenis === 'OBSTETRI' ? (h.janin ?? []).reduce((m, j) => Math.max(m, j.tbj?.gram ?? 0), 0) || null : null,
      id,
    ],
    conn,
  );
  const row = await ambil(id, conn);
  const b = bentukUsg(row, keh);
  await sinkronAnc(row, b, conn);
  return { row, b };
}

/** Tulis ringkasan ke item order radiologi (di luar transaksi: simpanHasilTeks punya transaksinya sendiri). */
async function sinkronOrder(row, b) {
  if (!row.order_item_id || !row.order_id || !BISA_INPUT_HASIL.includes(row.order_status)) return false;
  const { uraian, kesan } = b.ringkasan;
  try {
    await simpanHasilTeks(row.order_id, [{ order_item_id: row.order_item_id, hasil_teks: `${uraian}\n(Laporan USG terstruktur #${row.id})`, kesan: kesan || null }]);
    return true;
  } catch (e) {
    // Laporan USG sudah tersimpan; kegagalan salin ringkasan tidak boleh membatalkannya (petugas dapat mengisi manual).
    console.error('[usg] salin ringkasan ke order radiologi gagal:', e.message);
    return false;
  }
}

// -----------------------------------------------------------------------------
const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission(...IZIN_LIHAT);
const TULIS = requirePermission(...IZIN_TULIS);

router.get('/definisi', LIHAT, (_req, res) => {
  const opsi = (o) => Object.entries(o).map(([value, label]) => ({ value, label }));
  ok(res, {
    jenis: JENIS.map((j) => ({ value: j, label: LABEL_JENIS[j] })),
    cara: opsi(CARA), presentasi: opsi(PRESENTASI), lokasi: opsi(LOKASI), korionisitas: opsi(KORION), plasenta: opsi(PLASENTA),
    anatomi: opsi(LABEL_ANATOMI), status_anatomi: opsi(STATUS_ANATOMI), cairan_kualitatif: opsi(CAIRAN_KUAL), ua_edf: opsi(UA_EDF),
    posisi_uterus: opsi(POSISI_UTERUS), miometrium: opsi(MIOMETRIUM), pola_endometrium: opsi(POLA_ENDOMETRIUM), iud: opsi(IUD),
    lesi_ovarium: opsi(LESI_OVARIUM), orads: opsi(ORADS), cairan_bebas: opsi(CAIRAN_BEBAS),
    organ: opsi(ORGAN_ABDOMEN), status_organ: opsi(STATUS_ORGAN), hidronefrosis: opsi(HIDRONEFROSIS),
    referensi: REFERENSI,
  });
});

/** Pratinjau hitungan (tanpa simpan) — form menampilkan UK/HPL/TBJ/persentil/temuan secara langsung. */
const pratinjauSchema = z.object({ jenis: z.enum(JENIS), waktu: zx.datetime('Waktu wajib diisi'), hpht: zx.optDate(), kehamilan_id: zx.optId(), detail: z.unknown().optional() });
router.post('/pratinjau', LIHAT, validate({ body: pratinjauSchema }), async (req, res) => {
  const b = req.body;
  let keh = null;
  if (b.kehamilan_id) {
    keh = await queryOne('SELECT id, pasien_id, hpht, hpl, hpl_dasar FROM kia_kehamilan WHERE id = ?', [b.kehamilan_id]);
    if (!keh) throw NotFound('Data kehamilan');
    await assertAksesPasien(req.user, keh.pasien_id, { req, sumber: 'Pratinjau USG' });
  }
  const sk = { OBSTETRI: obstetriSchema, GINEKOLOGI: ginekologiSchema, ABDOMEN: abdomenSchema }[b.jenis];
  const r = sk ? sk.safeParse(b.detail ?? {}) : { success: true, data: {} };
  // Isian yang belum valid tidak menggagalkan pratinjau: hitung dari bagian yang valid saja.
  const detail = r.success ? r.data : {};
  if (b.jenis === 'OBSTETRI' && detail.janin) detail.janin = detail.janin.map((j, i) => ({ ...j, label: String.fromCharCode(65 + i) }));
  const row = { jenis: b.jenis, waktu: b.waktu, hpht: b.hpht ?? null, detail };
  const hitung = hitungUsg(b.jenis, detail, ctxHitung(row, keh));
  ok(res, { hitung, valid: r.success, galat: r.success ? null : Object.fromEntries(r.error.issues.map((i) => [['detail', ...i.path].join('.'), i.message])) });
});

router.get('/daftar', LIHAT, validate({ query: daftarSchema }), async (req, res) => {
  const q = req.query;
  const hari = formatDate();
  const dari = q.dari ?? hari;
  const sampai = q.sampai ?? hari;
  if (dari > sampai) throw ValidationError({ sampai: 'Tanggal akhir sebelum tanggal awal' });
  const where = ['u.waktu >= ?', 'u.waktu < DATE_ADD(?, INTERVAL 1 DAY)'];
  const args = [dari, sampai];
  if (q.jenis) {
    where.push('u.jenis = ?');
    args.push(q.jenis);
  }
  if (q.status) {
    where.push('u.status = ?');
    args.push(q.status);
  }
  if (q.q) {
    where.push('(p.nama LIKE ? OR p.no_rm = ?)');
    args.push(likeParam(q.q), q.q);
  }
  if (isUnitRestricted(req.user)) {
    where.push('k.unit_id IN (?)');
    args.push(req.user.unitIds.length ? req.user.unitIds : [0]);
  }
  const rows = await query(
    `SELECT u.id, u.kunjungan_id, u.pasien_id, u.jenis, u.trimester, u.waktu, u.status, u.uk_usg_hari, u.hpl_usg, u.jumlah_janin, u.tbj_gram, u.kesimpulan,
            u.order_item_id, u.kehamilan_id, p.no_rm, p.nama AS pasien_nama, p.is_rahasia, k.no_registrasi, un.nama AS unit_nama,
            ${namaNakes('np')} AS pemeriksa_nama, ${namaNakes('nd')} AS dokter_nama
       FROM usg_pemeriksaan u JOIN kunjungan k ON k.id = u.kunjungan_id JOIN pasien p ON p.id = u.pasien_id
       LEFT JOIN unit un ON un.id = k.unit_id LEFT JOIN nakes np ON np.id = u.pemeriksa_id LEFT JOIN nakes nd ON nd.id = u.dokter_id
      WHERE ${where.join(' AND ')} ORDER BY u.waktu DESC, u.id DESC LIMIT 500`,
    args,
  );
  const bolehRahasia = hasPermission(req.user.izin, 'akses.rahasia');
  ok(res, rows.map((r) => ({ ...r, waktu: String(r.waktu).slice(0, 19), hpl_usg: tglDari(r.hpl_usg), pasien_nama: r.is_rahasia && !bolehRahasia ? '(RAHASIA)' : r.pasien_nama })));
});

router.get('/kunjungan/:kid', LIHAT, async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await getKunjungan(kid);
  await assertAksesKunjungan(req.user, k, { aksi: 'BACA', req, sumber: 'Laporan USG' });
  const [rows, keh, orderUsg] = await Promise.all([
    query(`${SELECT_USG} WHERE u.kunjungan_id = ? ORDER BY u.waktu DESC, u.id DESC`, [kid]),
    k.jenis_kelamin === 'P'
      ? queryOne(
        `SELECT id, gravida, partus, abortus, hpht, hpl, hpl_dasar, status, tanggal_selesai FROM kia_kehamilan
          WHERE pasien_id = ? AND (status = 'AKTIF' OR (tanggal_selesai IS NOT NULL AND tanggal_selesai >= DATE_SUB(?, INTERVAL 42 DAY)))
          ORDER BY status = 'AKTIF' DESC, hpl DESC LIMIT 1`,
        [k.pasien_id, String(k.waktu_daftar).slice(0, 10)],
      )
      : null,
    query(
      `SELECT oi.id AS order_item_id, oi.order_id, oi.status, o.no_order, o.status AS order_status, l.nama AS layanan_nama, l.kode AS layanan_kode,
              (SELECT u.id FROM usg_pemeriksaan u WHERE u.order_item_id = oi.id ORDER BY u.id DESC LIMIT 1) AS usg_id
         FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id JOIN layanan l ON l.id = oi.layanan_id
        WHERE o.kunjungan_id = ? AND o.jenis = 'RADIOLOGI' AND oi.status <> 'BATAL' AND ${SQL_LAYANAN_USG} ORDER BY oi.id`,
      [kid],
    ),
  ]);
  ok(res, {
    kunjungan: { id: k.id, pasien_id: k.pasien_id, jenis: k.jenis, status: k.status, jenis_kelamin: k.jenis_kelamin, tanggal_lahir: tglDari(k.tanggal_lahir), tanggal_daftar: tglDari(k.waktu_daftar), pasien_nama: k.pasien_nama, no_rm: k.no_rm },
    kehamilan: keh ? { ...keh, hpht: tglDari(keh.hpht), hpl: tglDari(keh.hpl), tanggal_selesai: tglDari(keh.tanggal_selesai) } : null,
    pemeriksaan: await bentukBanyak(rows),
    order_usg: orderUsg,
  });
});

router.post('/kunjungan/:kid', TULIS, validate({ body: usgSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  const out = await transaction(async (conn) => {
    const { k } = await aksesTulis(req, { kunjungan_id: kid, order_item_id: b.order_item_id }, conn);
    if (b.order_item_id && (await queryOne('SELECT id FROM usg_pemeriksaan WHERE order_item_id = ? FOR UPDATE', [b.order_item_id], conn))) {
      throw Conflict('Item order ini sudah memiliki laporan USG — ubah laporan yang ada');
    }
    if (b.jenis === 'OBSTETRI' && k.jenis_kelamin !== 'P') throw ValidationError({ jenis: 'USG obstetri hanya untuk pasien perempuan' });
    if (b.waktu.slice(0, 10) < String(k.waktu_daftar).slice(0, 10)) throw ValidationError({ waktu: 'Waktu pemeriksaan sebelum tanggal kunjungan' });
    const keh = await cekKehamilan(b.kehamilan_id, k.pasien_id, conn);
    if (keh && keh.status !== 'AKTIF' && keh.tanggal_selesai && b.waktu.slice(0, 10) > tglDari(keh.tanggal_selesai)) throw ValidationError({ kehamilan_id: 'Kehamilan sudah berakhir sebelum tanggal pemeriksaan' });
    const pemeriksa = await cekPemeriksa(req, b.pemeriksa_id, conn);
    const r = await query(
      `INSERT INTO usg_pemeriksaan (kunjungan_id, pasien_id, jenis, kehamilan_id, order_item_id, waktu, pemeriksa_id, cara, alat, indikasi, hpht, detail, temuan, kesimpulan, saran, gambar_cetak, created_by, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
      [kid, k.pasien_id, b.jenis, keh?.id ?? null, b.order_item_id ?? null, b.waktu, pemeriksa, b.cara ?? null, b.alat ?? null, b.indikasi ?? null,
        keh ? tglDari(keh.hpht) : b.hpht ?? null, JSON.stringify(b.detail), b.temuan ?? null, b.kesimpulan ?? null, b.saran ?? null, req.user.id, req.user.id],
      conn,
    );
    return setelahSimpan(r.insertId, conn);
  });
  await sinkronOrder(out.row, out.b);
  await audit(req, { aksi: 'CREATE', entitas: 'usg_pemeriksaan', entitasId: out.row.id, data: req.body });
  created(res, out.b);
});

router.get('/pasien/:pid', LIHAT, async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Laporan USG' });
  const rows = await query(`${SELECT_USG} WHERE u.pasien_id = ? ORDER BY u.waktu DESC, u.id DESC LIMIT 200`, [pid]);
  ok(res, (await bentukBanyak(rows)).map((r) => ({ ...r, detail: undefined })));
});

router.get('/kehamilan/:hid/grafik', LIHAT, async (req, res) => {
  const hid = paramId(req, 'hid');
  const keh = await queryOne('SELECT id, pasien_id, hpht, hpl, hpl_dasar FROM kia_kehamilan WHERE id = ?', [hid]);
  if (!keh) throw NotFound('Data kehamilan');
  await assertAksesPasien(req.user, keh.pasien_id, { req, sumber: 'Grafik USG' });
  const rows = (await query(`${SELECT_USG} WHERE u.kehamilan_id = ? AND u.jenis = 'OBSTETRI' ORDER BY u.waktu, u.id`, [hid])).map((r) => bentukUsg(r, keh));
  const titik = rows.flatMap((r) =>
    (r.detail.janin ?? []).map((j, i) => {
      const h = r.hitung.janin?.[i] ?? {};
      return {
        usg_id: r.id, tanggal: tglDari(r.waktu), status: r.status, janin: h.label ?? j.label,
        uk_hari: r.hitung.uk_acuan_hari ?? h.uk_usg_hari ?? null, uk_sumber: r.hitung.uk_acuan_hari !== null ? 'acuan' : 'usg',
        bpd_mm: j.bpd_mm ?? null, hc_mm: j.hc_mm ?? null, ac_mm: j.ac_mm ?? null, fl_mm: j.fl_mm ?? null, crl_mm: j.crl_mm ?? null,
        tbj_gram: h.tbj?.gram ?? null, centil: h.centil ?? {},
      };
    }),
  );
  // Kurva rujukan p3/p10/p50/p90/p97 per minggu (TBJ Hadlock 1991 14–40; biometri INTERGROWTH-21st 14–40).
  const kurva = [];
  for (let mg = 14; mg <= 40; mg++) {
    const baris = { minggu: mg };
    for (const p of [3, 10, 50, 90, 97]) {
      baris[`tbj_p${p}`] = tbjPadaPersentil(mg, p);
      for (const prm of ['bpd', 'hc', 'ac', 'fl']) baris[`${prm}_p${p}`] = biometriPadaPersentil(prm, mg, p);
    }
    kurva.push(baris);
  }
  ok(res, { kehamilan: { ...keh, hpht: tglDari(keh.hpht), hpl: tglDari(keh.hpl) }, titik, kurva });
});

router.get('/:id', LIHAT, async (req, res) => {
  const row = await ambil(paramId(req));
  await aksesBaca(req, row);
  const [keh, pasien, lampiran] = await Promise.all([
    row.kehamilan_id ? queryOne('SELECT id, gravida, partus, abortus, hidup, hpht, hpl, hpl_dasar, status FROM kia_kehamilan WHERE id = ?', [row.kehamilan_id]) : null,
    queryOne('SELECT id, no_rm, nama, nik, jenis_kelamin, tanggal_lahir, alamat FROM pasien WHERE id = ?', [row.pasien_id]),
    query("SELECT id, nama_asli, mime, ukuran, keterangan, created_at FROM lampiran WHERE entitas = 'usg_pemeriksaan' AND entitas_id = ? AND deleted_at IS NULL ORDER BY id", [row.id]),
  ]);
  ok(res, {
    ...bentukUsg(row, keh),
    kehamilan: keh ? { ...keh, hpht: tglDari(keh.hpht), hpl: tglDari(keh.hpl) } : null,
    pasien: pasien ? { ...pasien, tanggal_lahir: tglDari(pasien.tanggal_lahir) } : null,
    lampiran: lampiran.map((l) => ({ ...l, url: `/api/v1/lampiran/${l.id}` })),
  });
});

router.put('/:id', TULIS, validate({ body: usgSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const out = await transaction(async (conn) => {
    const lama = await queryOne('SELECT * FROM usg_pemeriksaan WHERE id = ? FOR UPDATE', [id], conn);
    if (!lama) throw NotFound('Laporan USG');
    if (lama.status === 'FINAL') throw Conflict('Laporan USG sudah final (ditandatangani) — buka kembali untuk mengubah');
    if ((b.order_item_id ?? null) !== (lama.order_item_id ? Number(lama.order_item_id) : null)) throw ValidationError({ order_item_id: 'Tautan item order tidak dapat diubah' });
    if (b.jenis !== lama.jenis) throw ValidationError({ jenis: 'Jenis pemeriksaan tidak dapat diubah — buat laporan baru' });
    const { k } = await aksesTulis(req, { kunjungan_id: lama.kunjungan_id, order_item_id: lama.order_item_id }, conn);
    if (b.waktu.slice(0, 10) < String(k.waktu_daftar).slice(0, 10)) throw ValidationError({ waktu: 'Waktu pemeriksaan sebelum tanggal kunjungan' });
    const keh = await cekKehamilan(b.kehamilan_id, k.pasien_id, conn);
    const pemeriksa = await cekPemeriksa(req, b.pemeriksa_id ?? lama.pemeriksa_id, conn);
    const gambar = await saringGambar(id, b.gambar_cetak, conn);
    await query(
      `UPDATE usg_pemeriksaan SET kehamilan_id = ?, waktu = ?, pemeriksa_id = ?, cara = ?, alat = ?, indikasi = ?, hpht = ?, detail = ?, temuan = ?, kesimpulan = ?, saran = ?,
              gambar_cetak = ?, updated_by = ? WHERE id = ?`,
      [keh?.id ?? null, b.waktu, pemeriksa, b.cara ?? null, b.alat ?? null, b.indikasi ?? null, keh ? tglDari(keh.hpht) : b.hpht ?? null, JSON.stringify(b.detail),
        b.temuan ?? null, b.kesimpulan ?? null, b.saran ?? null, JSON.stringify(gambar), req.user.id, id],
      conn,
    );
    // Kehamilan dilepas → bersihkan teks ringkasan USG di ANC lama.
    if (lama.kia_anc_id && Number(lama.kehamilan_id) !== Number(keh?.id ?? 0)) {
      await query('UPDATE kia_anc SET usg_hasil = NULL WHERE id = ? AND usg_hasil LIKE ?', [lama.kia_anc_id, `${PENANDA(id)}%`], conn);
      await query('UPDATE usg_pemeriksaan SET kia_anc_id = NULL WHERE id = ?', [id], conn);
    }
    return setelahSimpan(id, conn);
  });
  await sinkronOrder(out.row, out.b);
  await audit(req, { aksi: 'UPDATE', entitas: 'usg_pemeriksaan', entitasId: id, data: req.body });
  ok(res, out.b);
});

router.post('/:id/final', TULIS, async (req, res) => {
  const id = paramId(req);
  if (!isDokter(req.user)) throw Forbidden('Laporan USG ditandatangani (final) oleh dokter — akun Anda belum tertaut data nakes dokter');
  const out = await transaction(async (conn) => {
    const lama = await queryOne('SELECT * FROM usg_pemeriksaan WHERE id = ? FOR UPDATE', [id], conn);
    if (!lama) throw NotFound('Laporan USG');
    if (lama.status === 'FINAL') throw Conflict('Laporan USG sudah final');
    await aksesTulis(req, lama, conn, { izinkanOrderTertutup: true });
    if (!String(lama.kesimpulan ?? '').trim()) throw ValidationError({ kesimpulan: 'Kesimpulan wajib diisi sebelum laporan ditandatangani' });
    await query("UPDATE usg_pemeriksaan SET status = 'FINAL', dokter_id = ?, final_at = ?, final_oleh = ?, updated_by = ? WHERE id = ?", [req.user.nakesId, formatDateTime(), req.user.id, req.user.id, id], conn);
    return setelahSimpan(id, conn);
  });
  await sinkronOrder(out.row, out.b);
  await audit(req, { aksi: 'UPDATE', entitas: 'usg_pemeriksaan', entitasId: id, data: { status: 'FINAL' } });
  emitEvent('usg.final', { usgId: id, kunjunganId: out.row.kunjungan_id, jenis: out.row.jenis });
  ok(res, out.b);
});

router.post('/:id/buka', TULIS, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  if (!isDokter(req.user)) throw Forbidden('Laporan final hanya dapat dibuka kembali oleh dokter');
  const lama = await transaction(async (conn) => {
    const row = await queryOne('SELECT u.*, op.status AS order_status FROM usg_pemeriksaan u LEFT JOIN order_penunjang_item oi ON oi.id = u.order_item_id LEFT JOIN order_penunjang op ON op.id = oi.order_id WHERE u.id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Laporan USG');
    if (row.status !== 'FINAL') throw Conflict('Laporan masih draf');
    await aksesTulis(req, row, conn);
    await query("UPDATE usg_pemeriksaan SET status = 'DRAF', updated_by = ? WHERE id = ?", [req.user.id, id], conn);
    return row;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'usg_pemeriksaan', entitasId: id, data: { status: 'DRAF', alasan: req.body.alasan, ditandatangani_oleh: lama.dokter_id, final_at: lama.final_at } });
  const row = await ambil(id);
  ok(res, bentukUsg(row, await kehRingkas(row.kehamilan_id)));
});

router.post('/:id/koreksi-hpl', TULIS, validate({ body: koreksiSchema }), async (req, res) => {
  const id = paramId(req);
  if (!hasPermission(req.user.izin, 'rme.tulis')) throw Forbidden('Koreksi HPL kehamilan membutuhkan izin rme.tulis');
  const out = await transaction(async (conn) => {
    const row = await ambil(id, conn);
    if (row.jenis !== 'OBSTETRI' || !row.kehamilan_id) throw BadRequest('Laporan USG ini tidak terhubung ke episode kehamilan');
    if (row.status !== 'FINAL') throw Conflict('HPL hanya dapat dikoreksi dari laporan USG yang sudah final (ditandatangani dokter)');
    const kidTulis = req.body.kunjungan_id ?? row.kunjungan_id;
    const k = await kunjunganAkses(req, kidTulis, 'TULIS', conn);
    if (Number(k.pasien_id) !== Number(row.pasien_id)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien ini' });
    const keh = await queryOne('SELECT * FROM kia_kehamilan WHERE id = ? FOR UPDATE', [row.kehamilan_id], conn);
    if (keh.status !== 'AKTIF') throw Conflict('Kehamilan sudah berakhir — HPL tidak diubah');
    const b = bentukUsg(row, keh);
    const hpl = b.hitung.hpl_usg;
    if (!hpl) throw ValidationError({ hpl: 'HPL USG belum dapat dihitung (isi CRL atau biometri)' });
    if (keh.hpl_dasar === 'USG') throw Conflict('HPL kehamilan ini sudah ditetapkan dari USG — penanggalan tidak diubah lagi (ISUOG)');
    const ukKini = usiaKehamilan({ hpl }, formatDate());
    if (!ukKini || ukKini.minggu > 45) throw ValidationError({ hpl: 'HPL hasil USG membuat usia kehamilan hari ini tidak masuk akal' });
    await query("UPDATE kia_kehamilan SET hpl = ?, hpl_dasar = 'USG', updated_by = ? WHERE id = ?", [hpl, req.user.id, keh.id], conn);
    // UK/trimester ANC dihitung ulang (aturan sama dengan PUT kehamilan di modul kia-maternal).
    for (const a of await query('SELECT id, tanggal FROM kia_anc WHERE kehamilan_id = ?', [keh.id], conn)) {
      const uk = usiaKehamilan({ hpl }, tglDari(a.tanggal));
      if (!uk) throw ValidationError({ hpl: `ANC tanggal ${tglDari(a.tanggal)} jatuh sebelum HPHT efektif ${hphtDariHpl(hpl)}` });
      await query('UPDATE kia_anc SET usia_kehamilan_minggu = ?, usia_kehamilan_hari = ?, trimester = ? WHERE id = ?', [uk.minggu, uk.hari, trimesterAnc(uk.minggu), a.id], conn);
    }
    await query('UPDATE usg_pemeriksaan SET koreksi_hpl_at = ? WHERE id = ?', [formatDateTime(), id], conn);
    return { kehId: keh.id, hplLama: tglDari(keh.hpl), hpl };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_kehamilan', entitasId: out.kehId, data: { koreksi_hpl_dari_usg: id, hpl_lama: out.hplLama, hpl_baru: out.hpl, hpl_dasar: 'USG' } });
  ok(res, out);
});

router.delete('/:id', TULIS, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const lama = await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM usg_pemeriksaan WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Laporan USG');
    if (row.status === 'FINAL') throw Conflict('Laporan final tidak dapat dihapus — buka kembali terlebih dahulu');
    await aksesTulis(req, row, conn);
    if (row.kia_anc_id) await query('UPDATE kia_anc SET usg_hasil = NULL WHERE id = ? AND usg_hasil LIKE ?', [row.kia_anc_id, `${PENANDA(id)}%`], conn);
    await query("UPDATE lampiran SET deleted_at = NOW() WHERE entitas = 'usg_pemeriksaan' AND entitas_id = ? AND deleted_at IS NULL", [id], conn);
    await query('DELETE FROM usg_pemeriksaan WHERE id = ?', [id], conn);
    return row;
  });
  await audit(req, { aksi: 'DELETE', entitas: 'usg_pemeriksaan', entitasId: id, data: { alasan: req.body.alasan, data_lama: lama } });
  ok(res, { ok: true });
});

export const _uji = { usgSchema, janinSchema };
export default { prefix: '/usg', router };
