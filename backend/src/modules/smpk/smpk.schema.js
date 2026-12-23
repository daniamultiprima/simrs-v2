/**
 * SKEMA & ATURAN SMPK (N2-10) — fungsi MURNI (diuji tanpa DB).
 *
 * Aturan pengisian mengikuti Playbook SATUSEHAT SMPK v1.5 & format WHO:
 *  - Bagian I: baris (a) WAJIB; satu penyebab per baris; tanpa baris kosong di tengah (a→b→c→d);
 *    setiap baris I berkode ICD-10 + interval (angka+satuan / teks "beberapa …" / tidak diketahui).
 *    Interval b, c, d = jarak ke baris DI ATASNYA (TK000259–TK000261), bukan ke kematian.
 *  - Bagian II: maksimal 3 kondisi lain yang berkontribusi (+ interval).
 *  - Cara mati selain sakit/tidak diketahui → penyebab eksternal wajib (tanggal, deskripsi, tempat).
 *  - DoA → petugas pemeriksa jenazah wajib (v1.4).
 *  - Janin/bayi (< 1 tahun) & perempuan 10–55 tahun → bagian khusus wajib (aturan kontekstual, lihat
 *    aturanKonteks); di luar kelompok itu bagian tersebut dibuang (tidak relevan → tidak dikirim).
 *  - Operasi 4 minggu sebelum kematian = Ya → tanggal (≤ 28 hari sebelum meninggal) & alasan wajib.
 *  - Dasar diagnosis minimal satu; autopsi → "hasil autopsi digunakan" wajib.
 */
import { z } from 'zod';
import { zx } from '../../core/crud.js';
import { CARA_EKSTERNAL, CARA_KEMATIAN, KONDISI_HAMIL, KONDISI_IBU, SATUAN_INTERVAL, TEMPAT_KEJADIAN } from '../satusehat/builders/smpk.js';

export const TEMPAT_MENINGGAL = { RS: 'Rumah sakit (ruang rawat)', IGD: 'IGD', DOA: 'Meninggal saat tiba / dalam perjalanan (DoA)', RUMAH: 'Rumah', LAINNYA: 'Lainnya' };
export const YA_TIDAK_TAHU = { YA: 'Ya', TIDAK: 'Tidak', TIDAK_TAHU: 'Tidak diketahui' };
const ytt = () => z.enum(Object.keys(YA_TIDAK_TAHU), { error: 'Pilih Ya / Tidak / Tidak diketahui' });
const optYtt = () => z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(YA_TIDAK_TAHU)).nullable().optional());
const optEnum = (vals) => z.preprocess((v) => (v === '' ? null : v), z.enum(vals).nullable().optional());

const penyebabSchema = z.object({
  baris: z.enum(['a', 'b', 'c', 'd', 'II']),
  teks: zx.str(500, 'Uraian penyebab wajib diisi'),
  icd10_kode: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'Kode ICD-10 tidak valid').nullable().optional()),
  interval_nilai: zx.optNum(z.number().positive('Interval harus > 0').max(150_000)),
  interval_satuan: optEnum(Object.keys(SATUAN_INTERVAL)),
  interval_teks: zx.optStr(100),
  interval_tidak_diketahui: zx.bool().default(false),
});

const waktuOpt = () => z.preprocess((v) => (v === '' ? null : v), zx.datetime().nullable().optional());

export const smpkSchema = z
  .object({
    kunjungan_id: zx.id('Kunjungan saat meninggal wajib dipilih'),
    dokter_id: zx.id('Dokter yang menerangkan wajib dipilih'),
    tanggal: zx.dateLalu('Tanggal pengisian wajib diisi'),
    surat_id: zx.optId(),
    waktu_meninggal: zx.datetimeLalu('Waktu meninggal wajib diisi'),
    tempat_meninggal: z.enum(Object.keys(TEMPAT_MENINGGAL), { error: 'Tempat meninggal wajib dipilih' }),
    tempat_alamat: zx.optStr(255),
    tempat_kelurahan_kode: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{10}$/, 'Kode kelurahan 10 digit').nullable().optional()),
    doa: zx.bool().default(false),
    pemeriksa_jenazah_id: zx.optId(),
    cara_kematian: z.enum(Object.keys(CARA_KEMATIAN), { error: 'Cara mati wajib dipilih' }),
    cara_kematian_lain: zx.optStr(255),
    eksternal: z
      .object({ tanggal: waktuOpt(), deskripsi: zx.optStr(1000), tempat: optEnum(Object.keys(TEMPAT_KEJADIAN)), tempat_lain: zx.optStr(255) })
      .nullable()
      .optional(),
    janin: z
      .object({
        kembar: optYtt(),
        lahir_mati: optYtt(),
        lama_hidup_jam: zx.optNum(z.number().min(0, 'Minimal 0').max(24, 'Maksimal 24 jam')),
        waktu_lahir: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format jam HH:mm (00:00–23:59)').nullable().optional()),
        berat_lahir: zx.optNum(z.number().int('Bilangan bulat').min(200, 'Minimal 200 gram').max(7000, 'Maksimal 7000 gram')),
        usia_kehamilan: zx.optNum(z.number().int('Bilangan bulat').min(20, 'Minimal 20 minggu').max(45, 'Maksimal 45 minggu')),
        usia_ibu: zx.optNum(z.number().int('Bilangan bulat').min(10, 'Minimal 10 tahun').max(60, 'Maksimal 60 tahun')),
        kondisi_ibu: optEnum(Object.keys(KONDISI_IBU)),
        kondisi_ibu_lain: zx.optStr(500),
      })
      .nullable()
      .optional(),
    perempuan: z.object({ hamil_1th: optYtt(), kondisi: optEnum(Object.keys(KONDISI_HAMIL)), berkontribusi: optYtt() }).nullable().optional(),
    lain: z.object({
      operasi: ytt(),
      tanggal_operasi: zx.optDate(),
      alasan_operasi: zx.optStr(500),
      dasar: z.object({ rekam_medis: zx.bool().default(false), pemeriksaan_luar: zx.bool().default(false), autopsi_forensik: zx.bool().default(false), autopsi_klinis: zx.bool().default(false), lainnya: zx.optStr(255) }),
      autopsi_digunakan: optYtt(),
    }),
    penyebab: z.array(penyebabSchema).min(1, 'Penyebab langsung (I.a) wajib diisi').max(7),
  })
  .superRefine((b, ctx) => {
    const isu = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    // ---- Bagian I & II ----
    const I = ['a', 'b', 'c', 'd'];
    const per = Object.fromEntries(I.map((x) => [x, b.penyebab.filter((p) => p.baris === x)]));
    for (const x of I) if (per[x].length > 1) isu(['penyebab'], `Baris I.${x} hanya boleh satu penyebab`);
    if (!per.a.length) isu(['penyebab'], 'Baris I.a (penyebab langsung) wajib diisi');
    for (let i = 1; i < I.length; i += 1) if (per[I[i]].length && !per[I[i - 1]].length) isu(['penyebab'], `Baris I.${I[i - 1]} kosong — isi berurutan dari a ke d`);
    if (b.penyebab.filter((p) => p.baris === 'II').length > 3) isu(['penyebab'], 'Bagian II maksimal 3 kondisi');
    b.penyebab.forEach((p, i) => {
      const mode = [p.interval_nilai != null, Boolean(p.interval_teks), p.interval_tidak_diketahui].filter(Boolean).length;
      if (p.baris !== 'II' && !p.icd10_kode) isu(['penyebab', i, 'icd10_kode'], 'Kode ICD-10 wajib diisi untuk setiap baris Bagian I');
      if (mode === 0) isu(['penyebab', i, 'interval_nilai'], 'Isi interval (angka + satuan), uraian "beberapa …", atau centang tidak diketahui');
      if (mode > 1) isu(['penyebab', i, 'interval_nilai'], 'Pilih satu bentuk interval saja');
      if (p.interval_nilai != null && !p.interval_satuan) isu(['penyebab', i, 'interval_satuan'], 'Satuan interval wajib dipilih');
    });
    // ---- Informasi kematian ----
    if (b.tempat_meninggal === 'DOA' && !b.doa) isu(['doa'], 'Tempat meninggal "DoA" berarti meninggal saat tiba — centang DoA');
    if (b.doa && !b.pemeriksa_jenazah_id) isu(['pemeriksa_jenazah_id'], 'Petugas pemeriksa jenazah wajib dipilih untuk kasus DoA');
    if (['RUMAH', 'LAINNYA'].includes(b.tempat_meninggal) && !b.tempat_alamat) isu(['tempat_alamat'], 'Alamat tempat meninggal wajib diisi');
    if (b.cara_kematian === 'LAINNYA' && !b.cara_kematian_lain) isu(['cara_kematian_lain'], 'Uraikan cara mati lainnya');
    // ---- Penyebab eksternal ----
    if (CARA_EKSTERNAL.includes(b.cara_kematian)) {
      const e = b.eksternal ?? {};
      if (!e.tanggal) isu(['eksternal', 'tanggal'], 'Tanggal kejadian penyebab eksternal wajib diisi');
      if (!e.deskripsi) isu(['eksternal', 'deskripsi'], 'Deskripsi penyebab eksternal / jenis racun wajib diisi');
      if (!e.tempat) isu(['eksternal', 'tempat'], 'Tempat kejadian wajib dipilih');
    }
    if (b.eksternal?.tempat === 'LAINNYA' && !b.eksternal.tempat_lain) isu(['eksternal', 'tempat_lain'], 'Uraikan tempat kejadian lainnya');
    if (b.eksternal?.tanggal && b.eksternal.tanggal > b.waktu_meninggal) isu(['eksternal', 'tanggal'], 'Kejadian eksternal setelah waktu meninggal');
    // ---- Data medis lainnya ----
    const l = b.lain;
    if (l.operasi === 'YA') {
      if (!l.tanggal_operasi) isu(['lain', 'tanggal_operasi'], 'Tanggal operasi wajib diisi');
      if (!l.alasan_operasi) isu(['lain', 'alasan_operasi'], 'Alasan operasi wajib diisi');
      if (l.tanggal_operasi) {
        const selisih = (new Date(`${b.waktu_meninggal.slice(0, 10)}T00:00:00Z`) - new Date(`${l.tanggal_operasi}T00:00:00Z`)) / 86_400_000;
        if (selisih < 0) isu(['lain', 'tanggal_operasi'], 'Tanggal operasi setelah tanggal meninggal');
        else if (selisih > 28) isu(['lain', 'tanggal_operasi'], 'Operasi lebih dari 4 minggu sebelum kematian — pilih "Tidak"');
      }
    }
    const d = l.dasar;
    if (!(d.rekam_medis || d.pemeriksaan_luar || d.autopsi_forensik || d.autopsi_klinis || d.lainnya)) isu(['lain', 'dasar'], 'Pilih minimal satu dasar diagnosis penyebab kematian');
    if ((d.autopsi_forensik || d.autopsi_klinis) && !l.autopsi_digunakan) isu(['lain', 'autopsi_digunakan'], 'Nyatakan apakah hasil autopsi digunakan untuk SMPK');
    // ---- Kematian perempuan (isian, bila ada) ----
    if (b.perempuan?.hamil_1th === 'YA') {
      if (!b.perempuan.kondisi) isu(['perempuan', 'kondisi'], 'Kondisi saat meninggal wajib dipilih');
      if (!b.perempuan.berkontribusi) isu(['perempuan', 'berkontribusi'], 'Nyatakan apakah kehamilan berkontribusi pada kematian');
    }
    if (b.janin?.kondisi_ibu === 'M6' && !b.janin.kondisi_ibu_lain) isu(['janin', 'kondisi_ibu_lain'], 'Sebutkan kondisi/penyakit ibu lainnya');
  });

/** Umur saat meninggal { hari, tahun, jam } dari tanggal & jam lahir. */
export function umurSaatMeninggal(tanggalLahir, jamLahir, waktuMeninggal) {
  const lahir = new Date(`${String(tanggalLahir).slice(0, 10)}T${jamLahir ? String(jamLahir).slice(0, 8) : '00:00:00'}`);
  const mati = new Date(String(waktuMeninggal).replace(' ', 'T'));
  const ms = mati - lahir;
  const hari = Math.floor(ms / 86_400_000);
  return { ms, hari, jam: ms / 3_600_000, tahun: hari / 365.25 };
}

/**
 * Aturan kontekstual (butuh data pasien). Mengembalikan { errors, data } — data dengan bagian yang tidak
 * relevan DIBUANG (janin untuk usia ≥ 1 tahun, perempuan untuk laki-laki / di luar 10–55 tahun).
 */
export function aturanKonteks(b, pasien) {
  const errors = {};
  const u = umurSaatMeninggal(pasien.tanggal_lahir, pasien.jam_lahir, b.waktu_meninggal);
  if (u.ms < 0) errors.waktu_meninggal = 'Waktu meninggal sebelum tanggal lahir pasien';
  const data = { ...b };
  const bayi = u.hari >= 0 && u.hari < 365;
  if (!bayi) data.janin = null;
  else {
    const j = data.janin ?? {};
    for (const [k, label] of [['kembar', 'Kehamilan kembar'], ['lahir_mati', 'Lahir mati'], ['berat_lahir', 'Berat lahir'], ['usia_kehamilan', 'Usia kehamilan'], ['usia_ibu', 'Usia ibu'], ['kondisi_ibu', 'Kondisi ibu']]) {
      if (j[k] == null || j[k] === '') errors[`janin.${k}`] = `${label} wajib diisi (kematian bayi < 1 tahun)`;
    }
    if (u.jam < 24 && j.lama_hidup_jam == null && j.lahir_mati !== 'YA') errors['janin.lama_hidup_jam'] = 'Lama bertahan hidup wajib diisi (bayi meninggal < 24 jam)';
    if (u.jam >= 24) j.lama_hidup_jam = null;
    if (!j.waktu_lahir && pasien.jam_lahir) j.waktu_lahir = String(pasien.jam_lahir).slice(0, 8);
    data.janin = j;
  }
  const perempuan = pasien.jenis_kelamin === 'P' && u.tahun >= 10 && u.tahun < 56;
  if (!perempuan) data.perempuan = null;
  else if (!data.perempuan?.hamil_1th) errors['perempuan.hamil_1th'] = 'Riwayat hamil 1 tahun terakhir wajib diisi (perempuan 10–55 tahun)';
  else if (data.perempuan.hamil_1th !== 'YA') data.perempuan = { hamil_1th: data.perempuan.hamil_1th, kondisi: null, berkontribusi: null };
  if (!CARA_EKSTERNAL.includes(b.cara_kematian) && b.eksternal && !b.eksternal.tanggal && !b.eksternal.deskripsi && !b.eksternal.tempat) data.eksternal = null;
  return { errors, data };
}

const JAM = (w) => String(w).slice(11, 16);
const CARA_LAMA = (c) => (c === 'SAKIT' ? 'Wajar (sakit)' : ['TIDAK_DAPAT_DITENTUKAN', 'INVESTIGASI', 'TIDAK_DIKETAHUI'].includes(c) ? 'Belum dapat ditentukan' : 'Tidak wajar (kecelakaan / kekerasan / keracunan)');
const TEMPAT_LAMA = { RS: 'Rumah sakit', IGD: 'IGD', DOA: 'Dalam perjalanan (DOA)', RUMAH: 'Rumah', LAINNYA: 'Lainnya' };
const baris = (p) => (p ? `${p.teks}${p.icd10_kode ? ` (${p.icd10_kode})` : ''}` : null);

/** Isi `surat.data` format lama (KET_KEMATIAN) dari SMPK — daftar/cetak surat lama tetap konsisten. */
export function dataSuratLama(b) {
  const I = ['a', 'b', 'c', 'd'].map((x) => b.penyebab.find((p) => p.baris === x)).filter(Boolean);
  const dasar = I.at(-1);
  return {
    format: 'SMPK',
    tanggal_meninggal: b.waktu_meninggal.slice(0, 10),
    jam_meninggal: JAM(b.waktu_meninggal),
    tempat_meninggal: TEMPAT_LAMA[b.tempat_meninggal],
    sebab_langsung: baris(I[0]),
    sebab_antara: I.length > 2 ? I.slice(1, -1).map(baris).join('; ') : null,
    sebab_dasar: dasar ? `${dasar.icd10_kode ?? ''} ${dasar.teks}`.trim() : null,
    kondisi_lain: b.penyebab.filter((p) => p.baris === 'II').map(baris).join('; ') || null,
    cara_kematian: CARA_LAMA(b.cara_kematian),
  };
}

/**
 * NIK sementara jenazah tanpa identitas (Playbook SMPK v1.3 §1):
 * 0-{ID SATUSEHAT fasyankes 10 digit}-{2 digit tahun meninggal}-{3 digit nomor urut}.
 * ID 9 digit dilengkapi digit cek: Σ digit × bobot (10…2), ambil digit terakhir.
 */
export function idFasyankes10(orgId) {
  const s = String(orgId ?? '').trim();
  if (/^\d{10}$/.test(s)) return s;
  if (!/^\d{9}$/.test(s)) return null;
  const sum = [...s].reduce((acc, d, i) => acc + Number(d) * (10 - i), 0);
  return `${s}${sum % 10}`;
}
export function formatNikSementara(orgId, tahun, urut) {
  const id = idFasyankes10(orgId);
  if (!id) return null;
  return `0-${id}-${String(tahun).slice(-2)}-${String(urut).padStart(3, '0')}`;
}
