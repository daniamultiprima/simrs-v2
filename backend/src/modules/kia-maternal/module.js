/**
 * KIA MATERNAL — episode kehamilan, kunjungan ANC terstruktur (10T) & kunjungan nifas KF1–KF4,
 * ringkasan cakupan per kehamilan dan ekspor kohort ibu. Migrasi 805.
 *
 *   GET    /kia-maternal/definisi                         KSPR, pilihan isian, jendela KF
 *   GET    /kia-maternal/kunjungan/:kid                   { kunjungan, kehamilan_aktif (+anc, nifas, ringkasan), riwayat[], anc_kunjungan, nifas_kunjungan, saran_persalinan }
 *   POST   /kia-maternal/kunjungan/:kid/kehamilan         buat episode kehamilan pasien kunjungan (perempuan; satu AKTIF per pasien)
 *   PUT    /kia-maternal/kunjungan/:kid/kehamilan/:hid    ubah (termasuk tutup: SELESAI persalinan / GUGUR)
 *   DELETE /kia-maternal/kunjungan/:kid/kehamilan/:hid    hanya bila belum ada ANC/nifas
 *   GET    /kia-maternal/kehamilan/:hid                   detail + ANC + nifas + ringkasan (cetak Buku KIA)
 *   GET    /kia-maternal/pasien/:pid/kehamilan            riwayat kehamilan pasien (ringkas)
 *   POST   /kia-maternal/kunjungan/:kid/anc               catat ANC (kehamilan_id di body; UK/trimester/K-ke dihitung server)
 *   PUT    /kia-maternal/anc/:aid · DELETE /kia-maternal/anc/:aid
 *   POST   /kia-maternal/kunjungan/:kid/nifas             catat KF (ke 1–4 dihitung dari hari pascasalin)
 *   PUT    /kia-maternal/nifas/:nid · DELETE /kia-maternal/nifas/:nid
 *   GET    /kia-maternal/kohort?dari&sampai[&status][&format=csv]   kohort ibu (episode yang beririsan dengan periode)
 *
 * Akses: baca rme.lihat (kohort: rme.lihat / pelaporan.lihat); tulis rme.tulis pada kunjungan aktif /
 * masa tenggang (kunjunganAkses 'TULIS' — aturan unit, pasien rahasia & log akses RM). Episode kehamilan
 * hanya untuk pasien perempuan. Semua perubahan tercatat di audit_log.
 * Dasar: Permenkes 21/2021 Ps. 13 & 21; PP 28/2024 Ps. 11 (lihat maternal.rules.js).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { csvLine } from '../../core/spreadsheet.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate } from '../../utils/date.js';
import { paramKunjungan, paramDariTabel, assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { METODE_KB } from '../pelaporan/rl3-kegiatan.js';
import {
  KSPR_ITEM, KSPR_KEYS, KSPR_KELOMPOK, KATEGORI_RISIKO, JENDELA_KF, STATUS_TD, LAB_ANC, TARGET_TTD, BATAS_LILA_KEK, BATAS_HB_ANEMIA,
  hplNaegele, hphtDariHpl, usiaKehamilan, trimester, umurTahun, skorKspr, ksprOtomatis, kfKe, selisihHari, tambahHari,
  nomorKunjungan, ttdKumulatif, peringatanAnc, peringatanNifas,
} from './maternal.rules.js';
import { ringkasanKehamilan } from './ringkasan.js';
import { jadwalkanPengingatAnc, jadwalkanPengingatKf } from './pengingat.js';

// -----------------------------------------------------------------------------
// Kamus pilihan
// -----------------------------------------------------------------------------
export const PRESENTASI = { KEPALA: 'Kepala', BOKONG: 'Bokong (sungsang)', LINTANG: 'Lintang', BELUM_DINILAI: 'Belum dapat dinilai' };
export const PROTEIN_URIN = { NEGATIF: 'Negatif', TRACE: 'Trace (±)', POS1: '+1', POS2: '+2', POS3: '+3', POS4: '+4' };
export const REAKTIF = { NONREAKTIF: 'Non-reaktif', REAKTIF: 'Reaktif' };
export const GOLONGAN_DARAH = ['A', 'B', 'AB', 'O'];
export const SKRINING_JIWA = { EPDS: 'EPDS (Edinburgh, 0–30)', SRQ20: 'SRQ-20 (0–20)', LAINNYA: 'Lainnya' };
export const KONSELING = {
  GIZI: 'Gizi ibu hamil', TANDA_BAHAYA: 'Tanda bahaya kehamilan', P4K: 'Persiapan persalinan (P4K)', TTD: 'Kepatuhan minum TTD',
  IMD_ASI: 'IMD & ASI eksklusif', KB_PASCASALIN: 'KB pascasalin', KESEHATAN_JIWA: 'Kesehatan jiwa', PPIA: 'PPIA (HIV, sifilis, hepatitis B)',
  AKTIVITAS: 'Aktivitas, istirahat & hubungan seksual', KEBERSIHAN: 'Kebersihan diri', PERAN_SUAMI: 'Peran suami/keluarga', LAINNYA: 'Lainnya',
};
export const HASIL_RIWAYAT = { LAHIR_HIDUP: 'Lahir hidup', LAHIR_MATI: 'Lahir mati', ABORTUS: 'Abortus', EKTOPIK: 'Kehamilan ektopik', MOLA: 'Mola hidatidosa' };
export const LOKIA = { RUBRA: 'Rubra (merah, 1–3 hari)', SANGUINOLENTA: 'Sanguinolenta (3–7 hari)', SEROSA: 'Serosa (7–14 hari)', ALBA: 'Alba (> 14 hari)', PURULENTA: 'Purulenta (bernanah)' };
export const LAKTASI = { ASI_LANCAR: 'ASI lancar', ASI_TIDAK_LANCAR: 'ASI tidak lancar', TIDAK_MENYUSUI: 'Tidak menyusui' };
export const TANDA_BAHAYA_NIFAS = {
  PERDARAHAN: 'Perdarahan banyak dari jalan lahir', DEMAM: 'Demam > 2 hari', SAKIT_KEPALA: 'Sakit kepala hebat / pandangan kabur', KEJANG: 'Kejang',
  NYERI_PERUT: 'Nyeri perut hebat', CAIRAN_BERBAU: 'Keluar cairan berbau dari jalan lahir', PAYUDARA: 'Payudara bengkak, merah, nyeri',
  BENGKAK: 'Bengkak pada wajah, tangan, kaki', SESAK: 'Sesak napas', MURUNG: 'Murung / sedih berlebihan / tidak mau mengurus bayi', NYERI_BAK: 'Nyeri/sulit buang air kecil',
};
const METODE_KB_KEYS = [...METODE_KB.map((m) => m.key), 'BELUM'];

// -----------------------------------------------------------------------------
// Skema validasi
// -----------------------------------------------------------------------------
const pilih = (list) => z.preprocess((v) => (v === '' ? null : v), z.enum(list).nullable().optional());
const bulat = (min, maks, label) => zx.optNum(z.number().int(`${label} bilangan bulat`).min(min, `${label} ${min}–${maks}`).max(maks, `${label} ${min}–${maks}`));
const desimal = (min, maks, label) => zx.optNum(z.number().min(min, `${label} ${min}–${maks}`).max(maks, `${label} ${min}–${maks}`));
const daftar = (list) => z.array(z.enum(list)).max(list.length).default([]).transform((a) => [...new Set(a)]);

const riwayatItem = z.object({
  tahun: bulat(1950, 2100, 'Tahun'),
  hasil: pilih(Object.keys(HASIL_RIWAYAT)),
  cara: zs.teks(60),
  penolong: zs.teks(60),
  bb_gram: bulat(200, 7000, 'Berat lahir'),
  keterangan: zs.teks(200),
});

const kehamilanSchema = z
  .object({
    gravida: zx.num(z.number().int('Gravida bilangan bulat').min(1, 'Gravida minimal 1').max(20, 'Gravida maksimal 20')),
    partus: zx.numOr(0, z.number().int().min(0).max(20)),
    abortus: zx.numOr(0, z.number().int().min(0).max(20)),
    hidup: bulat(0, 20, 'Anak hidup'),
    hpht: zx.optDate(),
    hpl: zx.optDate(),
    hpl_dasar: z.enum(['HPHT', 'USG']).default('HPHT'),
    tb_cm: desimal(100, 220, 'Tinggi badan (cm)'),
    bb_sebelum_hamil: desimal(25, 250, 'Berat badan (kg)'),
    golongan_darah: pilih(GOLONGAN_DARAH),
    rhesus: pilih(['POSITIF', 'NEGATIF']),
    jarak_kehamilan_bulan: bulat(0, 600, 'Jarak kehamilan (bulan)'),
    riwayat_obstetri: z.array(riwayatItem).max(20).default([]),
    riwayat_penyakit: zs.teksPanjang(1000),
    kspr_item: daftar(KSPR_KEYS),
    status: z.enum(['AKTIF', 'SELESAI', 'GUGUR']).default('AKTIF'),
    tanggal_selesai: zx.optDate(),
    waktu_persalinan: z.preprocess((v) => (v === '' ? null : v), zx.datetimeLalu('Waktu persalinan tidak valid').nullable().optional()),
    kunjungan_persalinan_id: zx.optId(),
    catatan: zs.teksPanjang(1000),
  })
  .superRefine((b, ctx) => {
    const isu = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (b.partus + b.abortus > b.gravida - 1) isu('gravida', 'Partus + abortus harus ≤ gravida − 1 (kehamilan ini ikut dihitung dalam gravida)');
    if (b.hidup !== null && b.hidup !== undefined && b.hidup > b.partus + 5) isu('hidup', 'Jumlah anak hidup tidak sesuai riwayat partus');
    if (b.hpl_dasar === 'HPHT' && !b.hpht) isu('hpht', 'HPHT wajib diisi (atau pilih HPL berdasarkan USG)');
    if (b.hpl_dasar === 'USG' && !b.hpl) isu('hpl', 'HPL hasil USG wajib diisi');
    const hari = formatDate();
    if (b.hpht && b.hpht > hari) isu('hpht', 'HPHT tidak boleh melebihi hari ini');
    if (b.status !== 'AKTIF' && !b.tanggal_selesai && !b.waktu_persalinan) isu('tanggal_selesai', 'Tanggal persalinan/abortus wajib diisi untuk kehamilan yang sudah berakhir');
    if (b.tanggal_selesai && b.tanggal_selesai > hari) isu('tanggal_selesai', 'Tanggal tidak boleh melebihi hari ini');
    if (b.status === 'GUGUR' && b.waktu_persalinan) isu('waktu_persalinan', 'Waktu persalinan tidak diisi untuk abortus');
    if (b.status === 'AKTIF' && (b.tanggal_selesai || b.waktu_persalinan)) isu('status', 'Kehamilan yang sudah bersalin/abortus: ubah status menjadi Selesai/Gugur');
  });

const ancSchema = z
  .object({
    kehamilan_id: zx.id('Kehamilan wajib dipilih'),
    tanggal: zx.dateLalu('Tanggal pemeriksaan wajib diisi'),
    pemeriksa_id: zx.optId(),
    keluhan: zs.teks(500),
    bb_kg: desimal(25, 250, 'Berat badan (kg)'),
    td_sistolik: bulat(50, 300, 'Sistolik'),
    td_diastolik: bulat(20, 200, 'Diastolik'),
    lila_cm: desimal(10, 60, 'LiLA (cm)'),
    tfu_cm: desimal(0, 60, 'TFU (cm)'),
    presentasi: pilih(Object.keys(PRESENTASI)),
    djj: bulat(50, 250, 'DJJ'),
    edema: zx.bool().default(false),
    status_td: pilih(STATUS_TD),
    td_diberikan: pilih(STATUS_TD.slice(1)),
    ttd_diberikan_jumlah: zx.numOr(0, z.number().int('Jumlah tablet bilangan bulat').min(0, 'Minimal 0').max(200, 'Maksimal 200 tablet')),
    hb: desimal(2, 25, 'Hb (g/dL)'),
    protein_urin: pilih(Object.keys(PROTEIN_URIN)),
    gula_darah: bulat(20, 800, 'Gula darah (mg/dL)'),
    hiv: pilih(Object.keys(REAKTIF)),
    sifilis: pilih(Object.keys(REAKTIF)),
    hbsag: pilih(Object.keys(REAKTIF)),
    golongan_darah: pilih(GOLONGAN_DARAH),
    usg: zx.bool().default(false),
    usg_hasil: zs.teksPanjang(1000),
    skrining_jiwa_instrumen: pilih(Object.keys(SKRINING_JIWA)),
    skrining_jiwa_skor: bulat(0, 30, 'Skor skrining'),
    skrining_jiwa_hasil: pilih(['NEGATIF', 'POSITIF']),
    skrining_jiwa_catatan: zs.teks(500),
    tatalaksana: zs.teksPanjang(1000),
    konseling: daftar(Object.keys(KONSELING)),
    rujukan: zx.bool().default(false),
    rujukan_ke: zs.teks(200),
    catatan: zs.teksPanjang(1000),
  })
  .superRefine((b, ctx) => {
    const isu = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if ((b.td_sistolik == null) !== (b.td_diastolik == null)) isu(b.td_sistolik == null ? 'td_sistolik' : 'td_diastolik', 'Isi sistolik dan diastolik');
    if (b.td_sistolik != null && b.td_diastolik != null && b.td_diastolik >= b.td_sistolik) isu('td_diastolik', 'Diastolik harus lebih kecil dari sistolik');
    if (b.skrining_jiwa_instrumen === 'SRQ20' && b.skrining_jiwa_skor > 20) isu('skrining_jiwa_skor', 'Skor SRQ-20 maksimal 20');
    if (b.skrining_jiwa_skor != null && !b.skrining_jiwa_instrumen) isu('skrining_jiwa_instrumen', 'Pilih instrumen skrining');
    if (b.td_diberikan && b.status_td && STATUS_TD.indexOf(b.td_diberikan) !== STATUS_TD.indexOf(b.status_td) + 1) isu('td_diberikan', `Dosis berikutnya setelah ${b.status_td} adalah ${STATUS_TD[STATUS_TD.indexOf(b.status_td) + 1] ?? '— (sudah T5)'}`);
    if (b.usg_hasil && !b.usg) isu('usg', 'Centang USG bila hasil USG diisi');
    if (b.rujukan_ke && !b.rujukan) isu('rujukan', 'Centang rujukan bila tujuan rujukan diisi');
  });

const nifasSchema = z
  .object({
    kehamilan_id: zx.optId(),
    waktu: zx.datetimeLalu('Waktu kunjungan wajib diisi'),
    waktu_persalinan: z.preprocess((v) => (v === '' ? null : v), zx.datetimeLalu('Waktu persalinan tidak valid').nullable().optional()),
    pemeriksa_id: zx.optId(),
    td_sistolik: bulat(50, 300, 'Sistolik'),
    td_diastolik: bulat(20, 200, 'Diastolik'),
    nadi: bulat(20, 250, 'Nadi'),
    suhu: desimal(30, 45, 'Suhu (°C)'),
    tfu: zs.teks(60),
    involusi: pilih(['BAIK', 'SUBINVOLUSI']),
    kontraksi: pilih(['BAIK', 'LEMBEK']),
    lokia: pilih(Object.keys(LOKIA)),
    lokia_berbau: zx.bool().default(false),
    perdarahan: zx.bool().default(false),
    perdarahan_ml: bulat(0, 5000, 'Volume perdarahan (mL)'),
    laktasi: pilih(Object.keys(LAKTASI)),
    masalah_payudara: zs.teks(200),
    tanda_bahaya: daftar(Object.keys(TANDA_BAHAYA_NIFAS)),
    kb_konseling: zx.bool().default(false),
    kb_metode: pilih(METODE_KB_KEYS),
    vit_a: zx.bool().default(false),
    epds_skor: bulat(0, 30, 'Skor EPDS'),
    epds_menyakiti_diri: zx.bool().default(false),
    tatalaksana: zs.teksPanjang(1000),
    rujukan: zx.bool().default(false),
    catatan: zs.teksPanjang(1000),
  })
  .superRefine((b, ctx) => {
    if ((b.td_sistolik == null) !== (b.td_diastolik == null)) ctx.addIssue({ code: 'custom', path: [b.td_sistolik == null ? 'td_sistolik' : 'td_diastolik'], message: 'Isi sistolik dan diastolik' });
    if (b.td_sistolik != null && b.td_diastolik != null && b.td_diastolik >= b.td_sistolik) ctx.addIssue({ code: 'custom', path: ['td_diastolik'], message: 'Diastolik harus lebih kecil dari sistolik' });
    if (b.perdarahan_ml && !b.perdarahan) ctx.addIssue({ code: 'custom', path: ['perdarahan'], message: 'Centang perdarahan bila volume diisi' });
  });

const kohortSchema = z.object({
  dari: zx.date('Tanggal awal wajib (YYYY-MM-DD)'),
  sampai: zx.date('Tanggal akhir wajib (YYYY-MM-DD)'),
  status: z.enum(['AKTIF', 'SELESAI', 'GUGUR']).optional(),
  format: z.enum(['json', 'csv']).default('json'),
}).refine((q) => q.dari <= q.sampai, { path: ['sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
  .refine((q) => (selisihHari(q.dari, q.sampai) ?? 0) <= 731, { path: ['sampai'], message: 'Periode maksimal 2 tahun' });

// -----------------------------------------------------------------------------
// Bentuk baris
// -----------------------------------------------------------------------------
const json = (v, bawaan = []) => (v === null || v === undefined ? bawaan : typeof v === 'string' ? JSON.parse(v) : v);
export const bentukKeh = (r) => (r ? { ...r, kspr_item: json(r.kspr_item), riwayat_obstetri: json(r.riwayat_obstetri) } : null);
const bentukAnc = (r, kum) => ({ ...r, konseling: json(r.konseling), ttd_kumulatif: kum?.get(r.id) ?? null, peringatan: peringatanAnc(r) });
const bentukNifas = (r) => ({ ...r, tanda_bahaya: json(r.tanda_bahaya), peringatan: peringatanNifas(r) });

const SELECT_ANC = `SELECT a.*, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS pemeriksa_nama, k.no_registrasi
  FROM kia_anc a LEFT JOIN nakes n ON n.id = a.pemeriksa_id JOIN kunjungan k ON k.id = a.kunjungan_id`;
const SELECT_NIFAS = `SELECT f.*, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS pemeriksa_nama, k.no_registrasi
  FROM kia_nifas f LEFT JOIN nakes n ON n.id = f.pemeriksa_id JOIN kunjungan k ON k.id = f.kunjungan_id`;

/** Detail lengkap satu kehamilan: kehamilan + ANC + nifas + ringkasan. */
export async function detailKehamilan(id, conn) {
  const keh = bentukKeh(await queryOne('SELECT * FROM kia_kehamilan WHERE id = ?', [id], conn));
  if (!keh) throw NotFound('Data kehamilan');
  const [anc, nifas] = await Promise.all([
    query(`${SELECT_ANC} WHERE a.kehamilan_id = ? ORDER BY a.tanggal, a.id`, [id], conn),
    query(`${SELECT_NIFAS} WHERE f.kehamilan_id = ? ORDER BY f.waktu, f.id`, [id], conn),
  ]);
  const kum = ttdKumulatif(anc);
  const ancB = anc.map((a) => bentukAnc(a, kum));
  const nifasB = nifas.map(bentukNifas);
  return { kehamilan: keh, anc: ancB, nifas: nifasB, ringkasan: ringkasanKehamilan(keh, ancB, nifasB, formatDate()) };
}

/** Nakes pemeriksa + status dokter. */
async function pemeriksa(req, id, conn) {
  const nid = id ?? req.user.nakesId ?? null;
  if (!nid) return { id: null, isDokter: 0 };
  const n = await queryOne('SELECT id, profesi FROM nakes WHERE id = ? AND aktif = 1', [nid], conn);
  if (!n) throw ValidationError({ pemeriksa_id: 'Pemeriksa tidak ditemukan / nonaktif' });
  return { id: n.id, isDokter: ['DOKTER', 'DOKTER_SPESIALIS'].includes(n.profesi) ? 1 : 0 };
}

/** Pastikan pasien perempuan. */
async function pastikanPerempuan(pasienId, conn) {
  const p = await queryOne('SELECT id, jenis_kelamin, tanggal_lahir FROM pasien WHERE id = ?', [pasienId], conn);
  if (!p) throw NotFound('Pasien');
  if (p.jenis_kelamin !== 'P') throw ValidationError({ kunjungan_id: 'Catatan kehamilan, ANC & nifas hanya untuk pasien perempuan' });
  return p;
}

/** Hitung kolom turunan kehamilan (HPL Naegele, skor KSPR dengan item objektif). */
function nilaiKehamilan(b, pasien) {
  const hpl = b.hpl_dasar === 'HPHT' ? hplNaegele(b.hpht) : b.hpl;
  const hphtEf = hphtDariHpl(hpl);
  const ukKini = usiaKehamilan({ hpl }, formatDate());
  if (b.status === 'AKTIF') {
    if (!ukKini) throw ValidationError({ [b.hpl_dasar === 'HPHT' ? 'hpht' : 'hpl']: 'HPL terlalu jauh di masa depan — periksa HPHT/HPL' });
    if (ukKini.minggu > 45) throw ValidationError({ [b.hpl_dasar === 'HPHT' ? 'hpht' : 'hpl']: `Usia kehamilan hari ini ${ukKini.minggu} minggu (> 45) — kehamilan ini kemungkinan sudah berakhir; ubah status atau periksa HPHT` });
  }
  let tanggalSelesai = b.tanggal_selesai ?? (b.waktu_persalinan ? String(b.waktu_persalinan).slice(0, 10) : null);
  if (b.status === 'AKTIF') tanggalSelesai = null;
  if (tanggalSelesai && tanggalSelesai < hphtEf) throw ValidationError({ tanggal_selesai: 'Tanggal berakhirnya kehamilan sebelum HPHT' });
  if (b.waktu_persalinan && b.tanggal_selesai && String(b.waktu_persalinan).slice(0, 10) !== b.tanggal_selesai) throw ValidationError({ waktu_persalinan: 'Tanggal pada waktu persalinan berbeda dengan tanggal selesai' });
  const kspr = skorKspr([...b.kspr_item, ...ksprOtomatis({ umur: umurTahun(pasien.tanggal_lahir, hphtEf), tb_cm: b.tb_cm, gravida: b.gravida, partus: b.partus, hidup: b.hidup, abortus: b.abortus })]);
  return {
    gravida: b.gravida, partus: b.partus, abortus: b.abortus, hidup: b.hidup ?? null, hpht: b.hpht ?? null, hpl, hpl_dasar: b.hpl_dasar,
    tb_cm: b.tb_cm ?? null, bb_sebelum_hamil: b.bb_sebelum_hamil ?? null, golongan_darah: b.golongan_darah ?? null, rhesus: b.rhesus ?? null,
    jarak_kehamilan_bulan: b.jarak_kehamilan_bulan ?? null, riwayat_obstetri: JSON.stringify(b.riwayat_obstetri ?? []), riwayat_penyakit: b.riwayat_penyakit ?? null,
    kspr_item: JSON.stringify(kspr.item), kspr_skor: kspr.skor, kspr_kategori: kspr.kategori,
    status: b.status, tanggal_selesai: tanggalSelesai, waktu_persalinan: b.status === 'SELESAI' ? b.waktu_persalinan ?? null : null,
    kunjungan_persalinan_id: b.status === 'SELESAI' ? b.kunjungan_persalinan_id ?? null : null, catatan: b.catatan ?? null,
  };
}

/** Hitung ulang K-ke seluruh ANC satu kehamilan (urut tanggal). */
async function nomoriUlang(kehamilanId, conn) {
  const rows = await query('SELECT id, tanggal FROM kia_anc WHERE kehamilan_id = ? ORDER BY tanggal, id', [kehamilanId], conn);
  for (const [id, ke] of nomorKunjungan(rows)) await query('UPDATE kia_anc SET kunjungan_ke = ? WHERE id = ? AND kunjungan_ke <> ?', [ke, id, ke], conn);
}

const pengingatAman = (fn) => {
  // Pengingat bersifat tambahan: kegagalan tidak boleh menggagalkan simpan rekam medis.
  Promise.resolve().then(fn).catch((e) => console.error('[kia-maternal] pengingat gagal:', e.message));
};

// -----------------------------------------------------------------------------
const router = Router();
router.use(requireAuth);
router.param('kid', paramKunjungan());
router.param('aid', paramDariTabel('kia_anc', { pasienCol: 'pasien_id' }));
router.param('nid', paramDariTabel('kia_nifas', { pasienCol: 'pasien_id' }));

const LIHAT = requirePermission('rme.lihat');
const TULIS = requirePermission('rme.tulis');
const LAPOR = requirePermission('rme.lihat', 'pelaporan.lihat');

router.get('/definisi', LIHAT, (_req, res) => {
  const opsi = (o) => Object.entries(o).map(([value, label]) => ({ value, label }));
  ok(res, {
    kspr: { item: KSPR_ITEM, kelompok: KSPR_KELOMPOK, kategori: KATEGORI_RISIKO, skor_awal: 2 },
    presentasi: opsi(PRESENTASI),
    protein_urin: opsi(PROTEIN_URIN),
    reaktif: opsi(REAKTIF),
    golongan_darah: GOLONGAN_DARAH,
    skrining_jiwa: opsi(SKRINING_JIWA),
    konseling: opsi(KONSELING),
    hasil_riwayat: opsi(HASIL_RIWAYAT),
    status_td: STATUS_TD,
    lokia: opsi(LOKIA),
    laktasi: opsi(LAKTASI),
    tanda_bahaya_nifas: opsi(TANDA_BAHAYA_NIFAS),
    kb_metode: [...METODE_KB.map((m) => ({ value: m.key, label: m.label })), { value: 'BELUM', label: 'Belum memilih' }],
    jendela_kf: JENDELA_KF,
    lab_anc: LAB_ANC.map(([value, label]) => ({ value, label })),
    batas: { ttd: TARGET_TTD, lila_kek: BATAS_LILA_KEK, hb_anemia: BATAS_HB_ANEMIA },
  });
});

router.get('/kunjungan/:kid', LIHAT, async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'BACA');
  const info = await queryOne(
    `SELECT k.id, k.jenis, k.status, DATE(k.waktu_daftar) AS tanggal_daftar, ps.id AS pasien_id, ps.jenis_kelamin, ps.tanggal_lahir,
            TIMESTAMPDIFF(YEAR, ps.tanggal_lahir, k.waktu_daftar) AS umur_tahun
       FROM kunjungan k JOIN pasien ps ON ps.id = k.pasien_id WHERE k.id = ?`,
    [k.id],
  );
  const semua = (await query('SELECT * FROM kia_kehamilan WHERE pasien_id = ? ORDER BY COALESCE(hpht, DATE_SUB(hpl, INTERVAL 280 DAY)) DESC, id DESC', [k.pasien_id])).map(bentukKeh);
  const aktif = semua.find((h) => h.status === 'AKTIF')
    // Episode yang baru selesai (≤ 42 hari) tetap ditampilkan untuk pencatatan nifas.
    ?? semua.find((h) => h.status === 'SELESAI' && h.tanggal_selesai && (selisihHari(h.tanggal_selesai, formatDate()) ?? 99) <= 42)
    ?? null;
  const [detail, ancKunj, nifasKunj, lahir] = await Promise.all([
    aktif ? detailKehamilan(aktif.id) : null,
    query(`${SELECT_ANC} WHERE a.kunjungan_id = ? ORDER BY a.tanggal`, [kid]),
    query(`${SELECT_NIFAS} WHERE f.kunjungan_id = ? ORDER BY f.waktu`, [kid]),
    // Saran tutup episode: kelahiran tercatat di modul KIA (kunjungan persalinan) dalam 42 hari terakhir.
    queryOne(
      `SELECT kl.kunjungan_id, MIN(kl.waktu_lahir) AS waktu_lahir, MAX(kl.usia_gestasi_minggu) AS usia_gestasi_minggu
         FROM kia_kelahiran kl WHERE kl.ibu_pasien_id = ? AND kl.waktu_lahir >= NOW() - INTERVAL 42 DAY
        GROUP BY kl.kunjungan_id ORDER BY waktu_lahir DESC LIMIT 1`,
      [k.pasien_id],
    ).catch(() => null),
  ]);
  ok(res, {
    kunjungan: info,
    boleh: info.jenis_kelamin === 'P',
    kehamilan: detail,
    riwayat: semua.map((h) => ({ id: h.id, gravida: h.gravida, partus: h.partus, abortus: h.abortus, hpht: h.hpht, hpl: h.hpl, status: h.status, tanggal_selesai: h.tanggal_selesai, kspr_kategori: h.kspr_kategori })),
    anc_kunjungan: ancKunj.map((a) => bentukAnc(a)),
    nifas_kunjungan: nifasKunj.map(bentukNifas),
    saran_persalinan: lahir ? { kunjungan_id: lahir.kunjungan_id, waktu_persalinan: lahir.waktu_lahir, usia_gestasi_minggu: lahir.usia_gestasi_minggu } : null,
  });
});

// ---- Kehamilan ---------------------------------------------------------------
router.post('/kunjungan/:kid/kehamilan', TULIS, validate({ body: kehamilanSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const id = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, kid, 'TULIS', conn);
    const pasien = await pastikanPerempuan(k.pasien_id, conn);
    await query('SELECT id FROM pasien WHERE id = ? FOR UPDATE', [k.pasien_id], conn); // serialisasi "satu AKTIF per pasien"
    if (req.body.status === 'AKTIF' && (await queryOne("SELECT id FROM kia_kehamilan WHERE pasien_id = ? AND status = 'AKTIF'", [k.pasien_id], conn))) {
      throw Conflict('Pasien masih memiliki kehamilan aktif — tutup (selesai/gugur) kehamilan sebelumnya terlebih dahulu');
    }
    const v = nilaiKehamilan(req.body, pasien);
    const cols = Object.keys(v);
    const r = await query(
      `INSERT INTO kia_kehamilan (pasien_id, ${cols.join(', ')}, created_by, updated_by) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?)`,
      [k.pasien_id, ...Object.values(v), req.user.id, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kia_kehamilan', entitasId: id, data: req.body });
  created(res, await detailKehamilan(id));
});

/** Kehamilan milik pasien kunjungan :kid (akses TULIS). */
async function kehamilanTulis(req, conn) {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'TULIS', conn);
  const keh = await queryOne('SELECT * FROM kia_kehamilan WHERE id = ? FOR UPDATE', [paramId(req, 'hid')], conn);
  if (!keh || Number(keh.pasien_id) !== Number(k.pasien_id)) throw NotFound('Data kehamilan pasien ini');
  return { k, keh };
}

router.put('/kunjungan/:kid/kehamilan/:hid', TULIS, validate({ body: kehamilanSchema }), async (req, res) => {
  const out = await transaction(async (conn) => {
    const { k, keh } = await kehamilanTulis(req, conn);
    const pasien = await pastikanPerempuan(k.pasien_id, conn);
    if (req.body.status === 'AKTIF' && (await queryOne("SELECT id FROM kia_kehamilan WHERE pasien_id = ? AND status = 'AKTIF' AND id <> ?", [k.pasien_id, keh.id], conn))) {
      throw Conflict('Pasien sudah memiliki kehamilan aktif lain');
    }
    const v = nilaiKehamilan(req.body, pasien);
    // ANC tidak boleh jatuh setelah kehamilan berakhir.
    if (v.tanggal_selesai) {
      const telat = await queryOne('SELECT MAX(tanggal) AS t FROM kia_anc WHERE kehamilan_id = ?', [keh.id], conn);
      if (telat?.t && telat.t > v.tanggal_selesai) throw ValidationError({ tanggal_selesai: `Ada kunjungan ANC tanggal ${telat.t} setelah tanggal berakhirnya kehamilan` });
    }
    await query(`UPDATE kia_kehamilan SET ${Object.keys(v).map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...Object.values(v), req.user.id, keh.id], conn);
    // HPL berubah → UK/trimester ANC dihitung ulang.
    if (v.hpl !== keh.hpl) {
      for (const a of await query('SELECT id, tanggal FROM kia_anc WHERE kehamilan_id = ?', [keh.id], conn)) {
        const uk = usiaKehamilan({ hpl: v.hpl }, a.tanggal);
        if (!uk) throw ValidationError({ hpl: `ANC tanggal ${a.tanggal} jatuh sebelum HPHT dari HPL baru` });
        await query('UPDATE kia_anc SET usia_kehamilan_minggu = ?, usia_kehamilan_hari = ?, trimester = ? WHERE id = ?', [uk.minggu, uk.hari, trimester(uk.minggu), a.id], conn);
      }
    }
    return { id: keh.id, selesaiBaru: keh.status !== 'SELESAI' && v.status === 'SELESAI' && v.waktu_persalinan };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_kehamilan', entitasId: out.id, data: req.body });
  if (out.selesaiBaru) pengingatAman(() => jadwalkanPengingatKf(out.id));
  ok(res, await detailKehamilan(out.id));
});

router.delete('/kunjungan/:kid/kehamilan/:hid', TULIS, async (req, res) => {
  const lama = await transaction(async (conn) => {
    const { keh } = await kehamilanTulis(req, conn);
    const n = await queryOne('SELECT (SELECT COUNT(*) FROM kia_anc WHERE kehamilan_id = ?) AS anc, (SELECT COUNT(*) FROM kia_nifas WHERE kehamilan_id = ?) AS nifas', [keh.id, keh.id], conn);
    if (n.anc || n.nifas) throw Conflict('Kehamilan sudah memiliki catatan ANC/nifas — tidak dapat dihapus (koreksi datanya)');
    await query('DELETE FROM kia_kehamilan WHERE id = ?', [keh.id], conn);
    return keh;
  });
  await audit(req, { aksi: 'DELETE', entitas: 'kia_kehamilan', entitasId: lama.id, data: { data_lama: lama } });
  ok(res, { ok: true });
});

router.get('/kehamilan/:hid', LIHAT, async (req, res) => {
  const id = paramId(req, 'hid');
  const keh = await queryOne('SELECT pasien_id FROM kia_kehamilan WHERE id = ?', [id]);
  if (!keh) throw NotFound('Data kehamilan');
  await assertAksesPasien(req.user, keh.pasien_id, { req, sumber: 'kia_kehamilan' });
  const [d, pasien] = await Promise.all([
    detailKehamilan(id),
    queryOne(
      `SELECT p.id, p.no_rm, p.nama, p.nik, p.tanggal_lahir, p.alamat, p.no_hp, p.golongan_darah,
              (SELECT pk.nama FROM pasien_kontak pk WHERE pk.pasien_id = p.id AND pk.hubungan = 'SUAMI' ORDER BY pk.id LIMIT 1) AS nama_suami
         FROM pasien p WHERE p.id = ?`,
      [keh.pasien_id],
    ).catch(() => queryOne('SELECT id, no_rm, nama, nik, tanggal_lahir, alamat, no_hp FROM pasien WHERE id = ?', [keh.pasien_id])),
  ]);
  ok(res, { pasien, ...d });
});

router.get('/pasien/:pid/kehamilan', LIHAT, async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, sumber: 'kia_kehamilan' });
  const rows = (await query('SELECT * FROM kia_kehamilan WHERE pasien_id = ? ORDER BY hpl DESC, id DESC', [pid])).map(bentukKeh);
  ok(res, rows);
});

// ---- ANC ---------------------------------------------------------------------
/** Nilai kolom ANC (+ UK/trimester) setelah validasi konteks. */
async function nilaiAnc(req, k, b, conn) {
  const keh = await queryOne('SELECT * FROM kia_kehamilan WHERE id = ?', [b.kehamilan_id], conn);
  if (!keh || Number(keh.pasien_id) !== Number(k.pasien_id)) throw ValidationError({ kehamilan_id: 'Kehamilan bukan milik pasien kunjungan ini' });
  if (keh.status !== 'AKTIF' && (!keh.tanggal_selesai || b.tanggal > keh.tanggal_selesai)) throw ValidationError({ tanggal: 'Kehamilan sudah berakhir — ANC tidak dapat dicatat setelah persalinan/abortus' });
  if (b.tanggal < String(k.waktu_daftar).slice(0, 10)) throw ValidationError({ tanggal: 'Tanggal pemeriksaan sebelum tanggal kunjungan' });
  const uk = usiaKehamilan({ hpl: keh.hpl }, b.tanggal);
  if (!uk) throw ValidationError({ tanggal: 'Tanggal pemeriksaan sebelum HPHT' });
  if (uk.minggu > 45) throw ValidationError({ tanggal: `Usia kehamilan ${uk.minggu} minggu (> 45) — periksa HPHT/HPL kehamilan` });
  const p = await pemeriksa(req, b.pemeriksa_id, conn);
  const bool = (v) => (v ? 1 : 0);
  return {
    keh,
    v: {
      tanggal: b.tanggal, usia_kehamilan_minggu: uk.minggu, usia_kehamilan_hari: uk.hari, trimester: trimester(uk.minggu),
      pemeriksa_id: p.id, is_dokter: p.isDokter, keluhan: b.keluhan ?? null, bb_kg: b.bb_kg ?? null, td_sistolik: b.td_sistolik ?? null,
      td_diastolik: b.td_diastolik ?? null, lila_cm: b.lila_cm ?? null, tfu_cm: b.tfu_cm ?? null, presentasi: b.presentasi ?? null, djj: b.djj ?? null,
      edema: bool(b.edema), status_td: b.status_td ?? null, td_diberikan: b.td_diberikan ?? null, ttd_diberikan_jumlah: b.ttd_diberikan_jumlah ?? 0,
      hb: b.hb ?? null, protein_urin: b.protein_urin ?? null, gula_darah: b.gula_darah ?? null, hiv: b.hiv ?? null, sifilis: b.sifilis ?? null,
      hbsag: b.hbsag ?? null, golongan_darah: b.golongan_darah ?? null, usg: bool(b.usg), usg_hasil: b.usg_hasil ?? null,
      skrining_jiwa_instrumen: b.skrining_jiwa_instrumen ?? null, skrining_jiwa_skor: b.skrining_jiwa_skor ?? null,
      skrining_jiwa_hasil: b.skrining_jiwa_hasil ?? null, skrining_jiwa_catatan: b.skrining_jiwa_catatan ?? null, tatalaksana: b.tatalaksana ?? null,
      konseling: JSON.stringify(b.konseling ?? []), rujukan: bool(b.rujukan), rujukan_ke: b.rujukan_ke ?? null, catatan: b.catatan ?? null,
    },
  };
}

/** Golongan darah dari lab ANC melengkapi data kehamilan yang masih kosong. */
const lengkapiGoldar = (kehId, gd, conn) => (gd ? query('UPDATE kia_kehamilan SET golongan_darah = ? WHERE id = ? AND golongan_darah IS NULL', [gd, kehId], conn) : null);

router.post('/kunjungan/:kid/anc', TULIS, validate({ body: ancSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const out = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, kid, 'TULIS', conn);
    await pastikanPerempuan(k.pasien_id, conn);
    const { keh, v } = await nilaiAnc(req, k, req.body, conn);
    await query('SELECT id FROM kia_kehamilan WHERE id = ? FOR UPDATE', [keh.id], conn);
    if (await queryOne('SELECT id FROM kia_anc WHERE kunjungan_id = ? AND kehamilan_id = ?', [kid, keh.id], conn)) throw Conflict('ANC untuk kunjungan ini sudah dicatat — ubah catatan yang ada');
    const cols = Object.keys(v);
    const r = await query(
      `INSERT INTO kia_anc (kehamilan_id, kunjungan_id, pasien_id, ${cols.join(', ')}, created_by, updated_by) VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')}, ?, ?)`,
      [keh.id, kid, k.pasien_id, ...Object.values(v), req.user.id, req.user.id],
      conn,
    );
    await nomoriUlang(keh.id, conn);
    await lengkapiGoldar(keh.id, v.golongan_darah, conn);
    return { id: r.insertId, kehId: keh.id };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kia_anc', entitasId: out.id, data: req.body });
  pengingatAman(() => jadwalkanPengingatAnc(out.kehId));
  created(res, await detailKehamilan(out.kehId));
});

router.put('/anc/:aid', TULIS, validate({ body: ancSchema }), async (req, res) => {
  const id = paramId(req, 'aid');
  const out = await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM kia_anc WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Catatan ANC');
    if (Number(req.body.kehamilan_id) !== Number(row.kehamilan_id)) throw ValidationError({ kehamilan_id: 'Kehamilan catatan ANC tidak dapat dipindah' });
    const k = await kunjunganAkses(req, row.kunjungan_id, 'TULIS', conn);
    const { v } = await nilaiAnc(req, k, req.body, conn);
    await query(`UPDATE kia_anc SET ${Object.keys(v).map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...Object.values(v), req.user.id, id], conn);
    await nomoriUlang(row.kehamilan_id, conn);
    await lengkapiGoldar(row.kehamilan_id, v.golongan_darah, conn);
    return row.kehamilan_id;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_anc', entitasId: id, data: req.body });
  ok(res, await detailKehamilan(out));
});

router.delete('/anc/:aid', TULIS, async (req, res) => {
  const id = paramId(req, 'aid');
  const lama = await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM kia_anc WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Catatan ANC');
    await kunjunganAkses(req, row.kunjungan_id, 'TULIS', conn);
    await query('DELETE FROM kia_anc WHERE id = ?', [id], conn);
    await nomoriUlang(row.kehamilan_id, conn);
    return row;
  });
  await audit(req, { aksi: 'DELETE', entitas: 'kia_anc', entitasId: id, data: { data_lama: lama } });
  ok(res, await detailKehamilan(lama.kehamilan_id));
});

// ---- Nifas -------------------------------------------------------------------
async function nilaiNifas(req, k, b, conn) {
  let keh = null;
  if (b.kehamilan_id) {
    keh = await queryOne('SELECT * FROM kia_kehamilan WHERE id = ?', [b.kehamilan_id], conn);
    if (!keh || Number(keh.pasien_id) !== Number(k.pasien_id)) throw ValidationError({ kehamilan_id: 'Kehamilan bukan milik pasien kunjungan ini' });
    if (keh.status === 'GUGUR') throw ValidationError({ kehamilan_id: 'Kehamilan berakhir abortus — kunjungan nifas (KF) tidak berlaku' });
  } else {
    // Tautkan otomatis ke kehamilan yang selesai dalam 42 hari sebelum kunjungan.
    keh = await queryOne(
      "SELECT * FROM kia_kehamilan WHERE pasien_id = ? AND status = 'SELESAI' AND tanggal_selesai BETWEEN DATE_SUB(DATE(?), INTERVAL 42 DAY) AND DATE(?) ORDER BY tanggal_selesai DESC LIMIT 1",
      [k.pasien_id, b.waktu, b.waktu],
      conn,
    );
  }
  let wp = b.waktu_persalinan ?? keh?.waktu_persalinan ?? (keh?.status === 'SELESAI' && keh.tanggal_selesai ? `${keh.tanggal_selesai} 00:00:00` : null);
  if (!wp) {
    const lahir = await queryOne(
      'SELECT MIN(waktu_lahir) AS w FROM kia_kelahiran WHERE ibu_pasien_id = ? AND waktu_lahir BETWEEN DATE_SUB(?, INTERVAL 43 DAY) AND ?',
      [k.pasien_id, b.waktu, b.waktu],
      conn,
    ).catch(() => null);
    wp = lahir?.w ?? null;
  }
  if (!wp) throw ValidationError({ waktu_persalinan: 'Waktu persalinan wajib diisi (tidak ditemukan pada data kehamilan/kelahiran)' });
  const kf = kfKe(wp, b.waktu);
  if (kf.galat) throw ValidationError({ waktu: kf.galat });
  const p = await pemeriksa(req, b.pemeriksa_id, conn);
  const bool = (v) => (v ? 1 : 0);
  return {
    v: {
      kehamilan_id: keh?.id ?? null, ke: kf.ke, waktu: b.waktu, waktu_persalinan: wp, hari_pascasalin: kf.hari, pemeriksa_id: p.id,
      td_sistolik: b.td_sistolik ?? null, td_diastolik: b.td_diastolik ?? null, nadi: b.nadi ?? null, suhu: b.suhu ?? null, tfu: b.tfu ?? null,
      involusi: b.involusi ?? null, kontraksi: b.kontraksi ?? null, lokia: b.lokia ?? null, lokia_berbau: bool(b.lokia_berbau), perdarahan: bool(b.perdarahan),
      perdarahan_ml: b.perdarahan_ml ?? null, laktasi: b.laktasi ?? null, masalah_payudara: b.masalah_payudara ?? null, tanda_bahaya: JSON.stringify(b.tanda_bahaya ?? []),
      kb_konseling: bool(b.kb_konseling), kb_metode: b.kb_metode ?? null, vit_a: bool(b.vit_a), epds_skor: b.epds_skor ?? null,
      epds_menyakiti_diri: bool(b.epds_menyakiti_diri), tatalaksana: b.tatalaksana ?? null, rujukan: bool(b.rujukan), catatan: b.catatan ?? null,
    },
  };
}

async function hasilNifas(id) {
  const r = await queryOne(`${SELECT_NIFAS} WHERE f.id = ?`, [id]);
  return { nifas: bentukNifas(r), kehamilan: r.kehamilan_id ? await detailKehamilan(r.kehamilan_id) : null };
}

router.post('/kunjungan/:kid/nifas', TULIS, validate({ body: nifasSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const id = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, kid, 'TULIS', conn);
    await pastikanPerempuan(k.pasien_id, conn);
    const { v } = await nilaiNifas(req, k, req.body, conn);
    const cols = Object.keys(v);
    const r = await query(
      `INSERT INTO kia_nifas (kunjungan_id, pasien_id, ${cols.join(', ')}, created_by, updated_by) VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?)`,
      [kid, k.pasien_id, ...Object.values(v), req.user.id, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kia_nifas', entitasId: id, data: req.body });
  const out = await hasilNifas(id);
  if (out.nifas.kehamilan_id) pengingatAman(() => jadwalkanPengingatKf(out.nifas.kehamilan_id));
  created(res, out);
});

router.put('/nifas/:nid', TULIS, validate({ body: nifasSchema }), async (req, res) => {
  const id = paramId(req, 'nid');
  await transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM kia_nifas WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Catatan nifas');
    const k = await kunjunganAkses(req, row.kunjungan_id, 'TULIS', conn);
    const { v } = await nilaiNifas(req, k, { ...req.body, kehamilan_id: req.body.kehamilan_id ?? row.kehamilan_id, waktu_persalinan: req.body.waktu_persalinan ?? row.waktu_persalinan }, conn);
    await query(`UPDATE kia_nifas SET ${Object.keys(v).map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...Object.values(v), req.user.id, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kia_nifas', entitasId: id, data: req.body });
  ok(res, await hasilNifas(id));
});

router.delete('/nifas/:nid', TULIS, async (req, res) => {
  const id = paramId(req, 'nid');
  const row = await queryOne('SELECT * FROM kia_nifas WHERE id = ?', [id]);
  if (!row) throw NotFound('Catatan nifas');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  await query('DELETE FROM kia_nifas WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'kia_nifas', entitasId: id, data: { data_lama: row } });
  ok(res, { ok: true });
});

// ---- Kohort ibu --------------------------------------------------------------
const KOLOM_KOHORT = [
  ['no_rm', 'No. RM'], ['nama', 'Nama ibu'], ['umur', 'Umur'], ['alamat', 'Alamat'], ['gpa', 'G-P-A (hidup)'], ['hpht', 'HPHT'], ['hpl', 'HPL'],
  ['tb_cm', 'TB (cm)'], ['lila_k1', 'LiLA K1 (cm)'], ['kek', 'KEK'], ['golongan_darah', 'Gol. darah'], ['kspr_skor', 'Skor KSPR'], ['kspr_kategori', 'Risiko'],
  ['k1', 'K1'], ['k2', 'K2'], ['k3', 'K3'], ['k4', 'K4'], ['k5', 'K5'], ['k6', 'K6'], ['k_lain', 'Kunjungan > K6'], ['tm', 'TM1/TM2/TM3'],
  ['memenuhi_k6', 'K6 terpenuhi'], ['dokter', 'Kunjungan dokter (TM1/TM3)'], ['usg', 'USG TM1/TM3'], ['status_td', 'Status Td'], ['ttd', 'TTD kumulatif'],
  ['hb_awal', 'Hb awal'], ['hb_akhir', 'Hb akhir'], ['anemia', 'Anemia'], ['hiv', 'HIV'], ['sifilis', 'Sifilis'], ['hbsag', 'HBsAg'], ['t10_kurang', '10T belum lengkap'],
  ['rujukan', 'Dirujuk'], ['status', 'Status kehamilan'], ['tanggal_selesai', 'Tgl persalinan/abortus'], ['kf1', 'KF1'], ['kf2', 'KF2'], ['kf3', 'KF3'], ['kf4', 'KF4'], ['kb', 'KB pascasalin'],
];

export async function kohortIbu({ dari, sampai, status }, user) {
  const rows = await query(
    `SELECT h.*, p.no_rm, p.nama, p.tanggal_lahir, p.alamat, p.is_rahasia
       FROM kia_kehamilan h JOIN pasien p ON p.id = h.pasien_id
      WHERE COALESCE(h.hpht, DATE_SUB(h.hpl, INTERVAL 280 DAY)) <= ?
        AND (h.tanggal_selesai IS NULL OR DATE_ADD(h.tanggal_selesai, INTERVAL 42 DAY) >= ?)
        ${status ? 'AND h.status = ?' : ''}
      ORDER BY h.hpl, h.id LIMIT 5000`,
    [sampai, dari, ...(status ? [status] : [])],
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [anc, nifas] = await Promise.all([query('SELECT * FROM kia_anc WHERE kehamilan_id IN (?) ORDER BY tanggal, id', [ids]), query('SELECT * FROM kia_nifas WHERE kehamilan_id IN (?) ORDER BY waktu, id', [ids])]);
  const per = (list) => list.reduce((m, r) => m.set(r.kehamilan_id, [...(m.get(r.kehamilan_id) ?? []), r]), new Map());
  const ancMap = per(anc.map((a) => ({ ...a, konseling: json(a.konseling) })));
  const nifasMap = per(nifas);
  const hari = formatDate();
  const bolehRahasia = hasPermission(user?.izin, 'akses.rahasia');
  return rows.map((r) => {
    const keh = bentukKeh(r);
    const a = ancMap.get(r.id) ?? [];
    const n = nifasMap.get(r.id) ?? [];
    const s = ringkasanKehamilan(keh, a, n, hari);
    const kAt = (i) => (a[i] ? `${a[i].tanggal} (TM${a[i].trimester}${Number(a[i].is_dokter) ? ', dr' : ''})` : '');
    const hb = a.filter((x) => x.hb !== null);
    const lab = (f) => [...a].reverse().find((x) => x[f])?.[f] ?? '';
    const kf = (ke) => n.find((x) => Number(x.ke) === ke)?.waktu?.slice(0, 10) ?? '';
    const rahasia = r.is_rahasia && !bolehRahasia;
    return {
      kehamilan_id: r.id,
      no_rm: r.no_rm,
      nama: rahasia ? '(RAHASIA)' : r.nama,
      umur: umurTahun(r.tanggal_lahir, hphtDariHpl(r.hpl)),
      alamat: rahasia ? '' : r.alamat ?? '',
      gpa: `G${r.gravida}P${r.partus}A${r.abortus}${r.hidup !== null ? ` (${r.hidup})` : ''}`,
      hpht: r.hpht ?? '',
      hpl: r.hpl,
      tb_cm: r.tb_cm ?? '',
      lila_k1: a[0]?.lila_cm ?? '',
      kek: a.some((x) => x.lila_cm !== null && Number(x.lila_cm) < BATAS_LILA_KEK) ? 'Ya' : '',
      golongan_darah: [r.golongan_darah, r.rhesus === 'NEGATIF' ? 'Rh−' : r.rhesus === 'POSITIF' ? 'Rh+' : null].filter(Boolean).join(' '),
      kspr_skor: r.kspr_skor,
      kspr_kategori: r.kspr_kategori,
      k1: kAt(0), k2: kAt(1), k3: kAt(2), k4: kAt(3), k5: kAt(4), k6: kAt(5),
      k_lain: a.length > 6 ? a.length - 6 : '',
      tm: `${s.cakupan.per_trimester[1]}/${s.cakupan.per_trimester[2]}/${s.cakupan.per_trimester[3]}`,
      memenuhi_k6: s.cakupan.memenuhi_k6 ? 'Ya' : 'Tidak',
      dokter: `${s.cakupan.dokter.tm1}/${s.cakupan.dokter.tm3}`,
      usg: `${s.cakupan.usg.tm1}/${s.cakupan.usg.tm3}`,
      status_td: s.status_td ?? '',
      ttd: s.ttd_kumulatif,
      hb_awal: hb[0]?.hb ?? '',
      hb_akhir: hb.length > 1 ? hb[hb.length - 1].hb : '',
      anemia: hb.some((x) => Number(x.hb) < BATAS_HB_ANEMIA) ? 'Ya' : '',
      hiv: lab('hiv'), sifilis: lab('sifilis'), hbsag: lab('hbsag'),
      t10_kurang: s.t10_kurang.join(' '),
      rujukan: a.some((x) => Number(x.rujukan)) || n.some((x) => Number(x.rujukan)) ? 'Ya' : '',
      status: r.status,
      tanggal_selesai: r.tanggal_selesai ?? '',
      kf1: kf(1), kf2: kf(2), kf3: kf(3), kf4: kf(4),
      kb: [...n].reverse().find((x) => x.kb_metode)?.kb_metode ?? '',
    };
  });
}

router.get('/kohort', LAPOR, validate({ query: kohortSchema }), async (req, res) => {
  const q = req.query;
  const data = await kohortIbu(q, req.user);
  await audit(req, { aksi: 'EXPORT', entitas: 'kia_kohort_ibu', data: { dari: q.dari, sampai: q.sampai, status: q.status ?? null, format: q.format, jumlah: data.length } });
  if (q.format !== 'csv') return ok(res, { kolom: KOLOM_KOHORT.map(([key, label]) => ({ key, label })), rows: data });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="kohort-ibu-${q.dari}-${q.sampai}.csv"`);
  const isi = data.map((r, i) => csvLine([i + 1, ...KOLOM_KOHORT.map(([k]) => r[k])])).join('');
  const BOM = String.fromCharCode(0xfeff); // agar Excel membaca UTF-8
  return res.send(`${BOM}${csvLine(['No', ...KOLOM_KOHORT.map(([, l]) => l)])}${isi}${csvLine([`Kohort ibu ${q.dari} s.d. ${q.sampai} — dasar Permenkes 21/2021 Ps. 13 & 21; dicetak ${formatDate()}`])}`);
});

export const _uji = { kehamilanSchema, ancSchema, nifasSchema, tambahHari };
export default { prefix: '/kia-maternal', router };
