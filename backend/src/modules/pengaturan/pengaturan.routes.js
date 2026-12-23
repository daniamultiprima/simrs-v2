/**
 * PENGATURAN & BRANDING — kunci tampilan dinamis per rumah sakit.
 *
 * Setiap RS penyewa cukup mengubah pengaturan dari menu Pengaturan:
 *   - rumah_sakit : nama, kode, alamat, telepon, email, website, kelas RS, direktur
 *   - branding    : logo, warna utama/aksen, font, mode tema, gaya sidebar
 *   - dokumen     : kop surat, warna dokumen, footer, ukuran kertas, tanda tangan
 *   - sistem      : panjang No. RM, biaya administrasi, dsb.
 *
 * Endpoint:
 *   GET   /pengaturan/publik         (tanpa login) branding & nama RS untuk halaman login/kiosk/display
 *   GET   /pengaturan                semua pengaturan
 *   PUT   /pengaturan/:kunci         simpan satu grup pengaturan
 *   POST  /pengaturan/logo           unggah logo (PNG/JPG/SVG/WEBP, maks 2 MB)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { ipCidrValid, ditolakIpAdmin, ipLoopback, mencakupLoopback } from '../../core/ip-izin.js';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, BadRequest, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { formatIssues } from '../../middlewares/validate.js';
import { zx } from '../../core/crud.js';
import { invalidateKebijakanCache, requireAuth, requirePermission } from '../../middlewares/auth.js';
import { validKodeRs, validKodePpk, normalKodePos, normalEmail, normalNpwp } from '../../core/standar/index.js';
import { klasifikasiSchema } from './klasifikasi.rules.js';
import { klasifikasiRouter } from './klasifikasi.routes.js';

/**
 * Teks pengaturan opsional ('' = belum diisi) yang DINORMALISASI ke standar data bila bisa
 * (core/standar). Nilai lama yang tidak standar tetap terbaca apa adanya (tidak hilang);
 * validasi ketat hanya saat nilainya DIUBAH — lihat CEK_STANDAR_PENGATURAN.
 */
const teksStandar = (max, normal) =>
  z
    .string()
    .trim()
    .max(max)
    .default('')
    .transform((s) => (s ? (normal(s) ?? s) : ''));

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Warna harus format hex, mis. #0E7C86');

/** Skema setiap grup pengaturan → mencegah data sembarangan tersimpan. */
export const SETTING_SCHEMAS = {
  rumah_sakit: z.object({
    nama: z.string().trim().min(1).max(150),
    nama_singkat: z.string().trim().max(40).default(''),
    /* kode RS Kemenkes: 7 digit (SIRS lama) / 10 digit (KMK HK.01.07/MENKES/2/2025) */
    kode_rs: teksStandar(20, (s) => s),
    kode_ppk_bpjs: teksStandar(20, (s) => s.toUpperCase()),
    // DATA LAMA (dibaca saja): sejak N2-19 kelas JKN A–D, jenis RS & pelayanan unggulan disimpan di grup
    // `klasifikasi_rs` (migrasi 708 menyalin nilai lama). Field ini dipertahankan agar data lama tidak hilang.
    kelas: z.string().trim().max(10).default(''),
    jenis_rs: z.enum(['UMUM', 'KHUSUS']).default('UMUM'),
    alamat: z.string().trim().max(255).default(''),
    kota: z.string().trim().max(80).default(''),
    provinsi: z.string().trim().max(80).default(''),
    kode_pos: teksStandar(10, normalKodePos),
    // Telepon RS = teks tampilan kop surat (bisa beberapa nomor, mis. "(061) 123 / 456") → TIDAK diubah ke E.164.
    telepon: z.string().trim().max(40).default(''),
    email: teksStandar(120, normalEmail),
    website: z.string().trim().max(120).default(''),
    direktur: z.string().trim().max(150).default(''),
    no_induk_direktur: z.string().trim().max(40).default('') /* NIK / No. Induk Pegawai / SIP */,
    pemilik: z.string().trim().max(150).default('') /* badan hukum / yayasan / PT penyelenggara */,
    npwp: teksStandar(30, normalNpwp),
    no_izin_operasional: z.string().trim().max(80).default(''),
  }),
  branding: z.object({
    logo_url: z.string().max(255).default(''),
    logo_dark_url: z.string().max(255).default(''),
    warna_utama: hex.default('#0E7C86'),
    warna_aksen: hex.default('#F59E0B'),
    warna_sidebar: z.enum(['terang', 'gelap', 'warna']).default('terang'),
    font: z.enum(['Plus Jakarta Sans', 'Inter', 'Poppins', 'Nunito', 'Manrope']).default('Plus Jakarta Sans'),
    radius: z.enum(['kecil', 'sedang', 'besar']).default('sedang'),
    tema_default: z.enum(['terang', 'gelap', 'sistem']).default('sistem'),
    slogan: z.string().max(150).default(''),
    gambar_login_url: z.string().max(255).default(''),
  }),
  dokumen: z.object({
    warna_kop: hex.default('#0E7C86'),
    tampilkan_logo: z.boolean().default(true),
    logo_kanan_url: z.string().max(255).default('') /* mis. logo grup/yayasan/akreditasi */,
    baris_kop_1: z.string().max(150).default('') /* mis. nama yayasan / grup RS penyelenggara */,
    baris_kop_2: z.string().max(150).default(''),
    teks_footer: z.string().max(255).default(''),
    ukuran_kertas: z.enum(['A4', 'F4', 'Letter']).default('A4'),
    font_dokumen: z.enum(['Times New Roman', 'Arial', 'Plus Jakarta Sans', 'Inter']).default('Arial'),
    kota_ttd: z.string().max(80).default(''),
    tampilkan_qr: z.boolean().default(true),
  }),
  sistem: z.object({
    panjang_no_rm: zx.num(z.number().int().min(6).max(10)).default(8),
    // Biaya administrasi otomatis saat pendaftaran: kode layanan di master tarif.
    // Kosongkan untuk menonaktifkan.
    layanan_admin_rj: z.string().max(30).default('ADM-RJ'),
    layanan_admin_igd: z.string().max(30).default('ADM-IGD'),
    layanan_admin_ri: z.string().max(30).default('ADM-RI'),
    // Depo farmasi default per jenis kunjungan (tempat stok dipotong).
    depo_rj_id: zx.optId().default(null),
    depo_ri_id: zx.optId().default(null),
    depo_igd_id: zx.optId().default(null),
    batas_jam_rj: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:mm (00:00–23:59)').default('14:00'),
    wajib_nik: z.boolean().default(true),
    // Batas usia dewasa penanda tangan persetujuan (consent). 18 = UU Perlindungan Anak
    // ("bukan anak", Permenkes 290/2008 Ps. 1); 21 = KUHPerdata Ps. 330 / Manual KKI 2006.
    // Pasien yang sudah/pernah menikah dianggap dewasa. Lihat modules/consent/kecakapan.js.
    usia_dewasa_consent: zx.num(z.number().int().min(18).max(21)).default(18),
  }),
  // Klasifikasi RS model baru (Permenkes 6/2026, SE 7066/2026) — modules/pengaturan/klasifikasi.rules.js (N2-19).
  klasifikasi_rs: klasifikasiSchema,
  // ---- KHUSUS SUPER ADMIN ---------------------------------------------------
  // Identitas aplikasi (judul, ikon, favicon) & mode pemeliharaan.
  aplikasi: z.object({
    nama_aplikasi: z.string().trim().max(60).default('SIMRS'),
    judul_tab: z.string().trim().max(80).default('') /* kosong = nama RS */,
    favicon_url: z.string().max(255).default(''),
    ikon_aplikasi_url: z.string().max(255).default('') /* ikon PWA / layar beranda HP, PNG 512×512 */,
    teks_footer: z.string().max(150).default(''),
    mode_pemeliharaan: z.boolean().default(false),
    pesan_pemeliharaan: z.string().max(255).default('Sistem sedang dalam pemeliharaan. Silakan coba beberapa saat lagi.'),
    pengumuman: z.string().max(300).default('') /* banner info untuk semua pengguna */,
  }),
  // Kebijakan keamanan akun.
  keamanan: z.object({
    // KEAMANAN: kosong/null DITOLAK (bukan 0) — mis. logout idle / wajib 2FA tidak boleh
    // ter-nonaktifkan diam-diam oleh isian form yang tidak valid.
    password_min: zx.num(z.number().int().min(8).max(64)).default(8),
    logout_idle_menit: zx.num(z.number().int().min(0).max(720)).default(30) /* 0 = nonaktif */,
    maks_gagal_login: zx.num(z.number().int().min(3).max(20)).default(5),
    kunci_menit: zx.num(z.number().int().min(1).max(1440)).default(15),
    // KEAMANAN: pengguna dengan level peran ≥ nilai ini WAJIB memakai verifikasi
    // 2 langkah (TOTP). 0 = tidak diwajibkan (bawaan). DISARANKAN 80 (Admin RS & Super Admin)
    // setelah para admin mendaftarkan 2FA-nya.
    wajib_2fa_level: zx.num(z.number().int().min(0).max(100)).default(0),
    // KEAMANAN: petugas farmasi (izin telaah/serah/stok) yang BELUM ditugaskan ke depo mana pun
    // (unit kerja akun tanpa unit FARMASI) & tanpa izin farmasi.semua_depo:
    //   TOLAK  → tidak dapat membuka/mengolah depo mana pun (bawaan, least privilege)
    //   SEMUA  → masa transisi: boleh semua depo sampai Admin mengisi penugasan depo.
    depo_tanpa_penugasan: z.enum(['TOLAK', 'SEMUA']).default('TOLAK'),
    // KEAMANAN (SATUSEHAT Security Assessment — pembatasan akses berbasis IP): akun dengan level
    // peran ≥ admin_ip_level hanya boleh login & memakai API dari alamat/CIDR di admin_ip_izin.
    // Daftar KOSONG = tidak dibatasi (bawaan). Pemulihan bila terkunci: env ADMIN_IP_IZIN_ABAIKAN=true.
    admin_ip_izin: z
      .array(
        z
          .string()
          .trim()
          .refine(ipCidrValid, 'Alamat IP/CIDR tidak valid (contoh 10.10.1.5 atau 10.10.0.0/16)')
          .refine((s) => !mencakupLoopback(s), 'Alamat loopback (127.x.x.x / ::1) tidak boleh dimasukkan — tanpa reverse proxy, semua pengguna tampak sebagai loopback'),
      )
      .max(50, 'Maksimal 50 entri')
      .default([]),
    admin_ip_level: zx.num(z.number().int().min(1).max(100)).default(80),
    // KEAMANAN (SATUSEHAT Security Assessment — monitoring akses data sensitif): deteksi otomatis
    // pola akses rekam medis tidak wajar (modules/keamanan/anomali.js), ditinjau di Keamanan → Anomali.
    anomali_aktif: z.boolean().default(true),
    anomali_pasien_per_jam: zx.num(z.number().int().min(5).max(100000)).default(60) /* pasien berbeda dibuka 1 akun dalam 60 menit */,
    anomali_cetak_per_jam: zx.num(z.number().int().min(2).max(100000)).default(20) /* pasien berbeda dicetak 1 akun dalam 60 menit */,
    anomali_btg_per_hari: zx.num(z.number().int().min(1).max(1000)).default(3) /* akses darurat (BTG) 1 akun dalam 24 jam */,
  }),
};

/** Kunci yang boleh dibaca publik (tanpa login). */
const PUBLIC_KEYS = ['rumah_sakit', 'branding', 'aplikasi'];
/**
 * Field identitas RS yang dibuka tanpa login (halaman login, kiosk, layar TV, manifest, verifikasi dokumen).
 * Minimisasi data (UU PDP): nomor induk direktur (dapat berupa NIK), NPWP, izin operasional, pemilik &
 * kode PPK BPJS TIDAK dibuka — cetakan yang memerlukannya membaca GET /pengaturan (wajib login).
 */
export const RS_FIELD_PUBLIK = ['nama', 'nama_singkat', 'kode_rs', 'kelas', 'jenis_rs', 'alamat', 'kota', 'provinsi', 'kode_pos', 'telepon', 'email', 'website', 'direktur'];

/** Validasi ketat standar data per field — hanya untuk nilai yang DIUBAH (data lama tetap diterima). */
const CEK_STANDAR_PENGATURAN = {
  rumah_sakit: {
    kode_rs: [validKodeRs, 'Kode RS Kemenkes 7 digit (lama) atau 10 digit (kode sarana nasional KMK 2/2025)'],
    kode_ppk_bpjs: [validKodePpk, 'Kode PPK BPJS 8 karakter (contoh 0301R001)'],
    kode_pos: [(v) => normalKodePos(v) !== null, 'Kode pos harus 5 digit'],
    // Teks bebas untuk kop (boleh beberapa nomor), tetapi harus berupa nomor telepon — bukan sembarang teks.
    telepon: [(v) => /^[0-9+()\-/.,\s]+$/.test(v) && (v.match(/\d/g) ?? []).length >= 5, 'Telepon hanya angka, spasi, ( ) + - / , — mis. (061) 123456 / 0812-3456-7890'],
    email: [(v) => normalEmail(v) !== null, 'Email tidak valid'],
    npwp: [(v) => normalNpwp(v) !== null, 'NPWP harus 16 digit (atau 15 digit format lama)'],
  },
};

/**
 * Izin yang dibutuhkan untuk MENGUBAH tiap grup.
 * Tampilan (branding), identitas aplikasi & keamanan hanya untuk Super Admin.
 */
export const SETTING_PERMISSION = {
  rumah_sakit: 'pengaturan.ubah',
  dokumen: 'pengaturan.ubah',
  sistem: 'pengaturan.ubah',
  klasifikasi_rs: 'pengaturan.ubah',
  branding: 'sistem.kelola',
  aplikasi: 'sistem.kelola',
  keamanan: 'sistem.kelola',
};

function parseFieldByField(schema, raw) {
  const out = {};
  for (const [field, fieldSchema] of Object.entries(schema.shape)) {
    const v = fieldSchema.safeParse(raw?.[field]);
    if (v.success) out[field] = v.data;
    else {
      const d = fieldSchema.safeParse(undefined);
      out[field] = d.success ? d.data : '';
    }
  }
  return out;
}

// Cache sederhana: pengaturan jarang berubah tapi sering dibaca.
let cache = null;
let cacheAt = 0;

/** Ambil seluruh pengaturan (dengan nilai default untuk field yang belum diisi). */
let memuat = null;
let generasi = 0; // naik setiap pengaturan disimpan → hasil muat yang dimulai sebelumnya dibuang
/** Kosongkan cache pengaturan (dipanggil setelah pengaturan disimpan). */
export function invalidateSettingsCache() {
  generasi += 1;
  cache = null;
  memuat = null;
  invalidateKebijakanCache();
}
export async function getAllSettings() {
  if (cache && Date.now() - cacheAt < 60_000) return cache;
  // PERFORMA: cache kedaluwarsa → kembalikan nilai lama SEKETIKA & segarkan di latar (satu kali,
  // single-flight). getSetting dipanggil dari dalam banyak transaksi; tanpa ini setiap 60 dtk
  // puluhan transaksi serentak meminta koneksi pool tambahan sekaligus (risiko pool habis).
  if (cache) {
    if (!memuat) memuat = muatSettings().catch(() => cache).finally(() => (memuat = null));
    return cache;
  }
  if (!memuat) memuat = muatSettings().finally(() => (memuat = null));
  return memuat;
}

async function muatSettings() {
  const gen = generasi;
  const rows = await query('SELECT kunci, nilai FROM pengaturan');
  const stored = Object.fromEntries(rows.map((r) => [r.kunci, r.nilai]));
  const result = {};
  for (const [key, schema] of Object.entries(SETTING_SCHEMAS)) {
    const parsed = schema.safeParse(stored[key] ?? {});
    // Jika data tersimpan tidak valid (mis. versi lama), validasi PER FIELD:
    // field yang valid tetap dipakai, yang rusak diganti nilai default.
    result[key] = parsed.success ? parsed.data : parseFieldByField(schema, stored[key] ?? {});
  }
  if (gen === generasi) {
    cache = result;
    cacheAt = Date.now();
  }
  return result;
}

export async function getSetting(key) {
  return (await getAllSettings())[key];
}

export const pengaturanRouter = Router();

pengaturanRouter.get('/publik', async (_req, res) => {
  const all = await getAllSettings();
  res.set('Cache-Control', 'public, max-age=60');
  const publik = Object.fromEntries(PUBLIC_KEYS.map((k) => [k, all[k]]));
  publik.rumah_sakit = Object.fromEntries(RS_FIELD_PUBLIK.filter((f) => f in (all.rumah_sakit ?? {})).map((f) => [f, all.rumah_sakit[f]]));
  return ok(res, publik);
});

pengaturanRouter.get('/', requireAuth, async (_req, res) => ok(res, await getAllSettings()));

// Klasifikasi RS model baru (N2-19): GET /pengaturan/klasifikasi — ringkasan & peringatan konsistensi.
pengaturanRouter.use(klasifikasiRouter);

/** Nilai grup tersimpan (langsung dari DB, bukan cache) — dinormalisasi seperti getAllSettings. */
function normalGrup(schema, nilai) {
  const parsed = schema.safeParse(nilai ?? {});
  return parsed.success ? parsed.data : parseFieldByField(schema, nilai ?? {});
}
const samaNilai = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * PUT satu grup. Body = isi grup utuh + `_dasar` (opsional): isi grup yang DIMUAT klien saat
 * mulai mengedit. Dengan `_dasar`, penyimpanan memakai PENGGABUNGAN 3 ARAH agar dua admin
 * yang mengedit bersamaan tidak saling menimpa diam-diam (lost update):
 *   - field yang tidak diubah klien (nilai = dasar) → nilai TERBARU di server dipertahankan;
 *   - field yang diubah klien tetapi JUGA sudah diubah orang lain sejak dimuat → 409 KONFLIK
 *     (per field), klien memuat ulang lalu admin memutuskan.
 */
pengaturanRouter.put('/:kunci', requireAuth, async (req, res) => {
  const key = req.params.kunci;
  const schema = SETTING_SCHEMAS[key];
  if (!schema) throw NotFound('Grup pengaturan');
  if (!hasPermission(req.user.izin, SETTING_PERMISSION[key])) throw Forbidden('Pengaturan ini hanya dapat diubah oleh Super Admin');
  const { _dasar: dasarMentah, ...isi } = req.body ?? {};
  const parsed = schema.safeParse(isi);
  if (!parsed.success) throw ValidationError(formatIssues(parsed.error.issues));
  const dasar = dasarMentah && typeof dasarMentah === 'object' && !Array.isArray(dasarMentah) ? normalGrup(schema, dasarMentah) : null;

  const data = await transaction(async (conn) => {
    const row = await queryOne('SELECT nilai FROM pengaturan WHERE kunci = ? FOR UPDATE', [key], conn);
    const kini = normalGrup(schema, row?.nilai);
    const baru = { ...parsed.data };
    if (dasar) {
      const konflik = {};
      for (const f of Object.keys(schema.shape)) {
        if (samaNilai(baru[f], dasar[f])) baru[f] = kini[f]; // tidak disentuh klien → pakai nilai terbaru
        else if (!samaNilai(kini[f], dasar[f]) && !samaNilai(kini[f], baru[f])) konflik[f] = 'Baru saja diubah pengguna lain — periksa nilai terbaru lalu simpan lagi';
      }
      if (Object.keys(konflik).length) {
        throw new AppError(409, 'KONFLIK_PENGATURAN', 'Pengaturan ini baru saja diubah pengguna lain. Nilai terbaru sudah dimuat — periksa field bertanda lalu simpan lagi.', konflik);
      }
    }
    const galatStandar = {};
    for (const [f, [valid, pesan]] of Object.entries(CEK_STANDAR_PENGATURAN[key] ?? {})) {
      const v = baru[f];
      if (v && v !== kini[f] && !valid(v)) galatStandar[f] = pesan;
    }
    if (Object.keys(galatStandar).length) throw ValidationError(galatStandar);
    // Cegah admin MENGUNCI DIRINYA SENDIRI: daftar IP admin yang baru harus memuat alamat penyimpan.
    // Backend melihat penyimpan sebagai loopback → reverse proxy tidak meneruskan IP klien (X-Forwarded-For);
    // pembatasan IP tidak dapat diterapkan dengan aman (docs/keamanan-satusehat/ARSITEKTUR-JARINGAN.md).
    if (key === 'keamanan' && (baru.admin_ip_izin ?? []).length && ipLoopback(req.ip)) {
      throw ValidationError({
        admin_ip_izin: `Server menerima alamat Anda sebagai loopback (${req.ip}): reverse proxy belum meneruskan alamat klien. Pasang/atur reverse proxy (nginx/Caddy/Cloudflare) dulu sebelum mengaktifkan pembatasan IP.`,
      });
    }
    if (key === 'keamanan' && ditolakIpAdmin(baru, req.user.peran.level, req.ip)) {
      throw ValidationError({ admin_ip_izin: `Alamat IP Anda saat ini (${req.ip}) tidak termasuk daftar — tambahkan dulu agar Anda tidak terkunci` });
    }
    await query(
      `INSERT INTO pengaturan (kunci, nilai, is_publik, updated_by) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)`,
      [key, JSON.stringify(baru), PUBLIC_KEYS.includes(key) ? 1 : 0, req.user.id],
      conn,
    );
    return baru;
  });
  invalidateSettingsCache();
  await audit(req, { aksi: 'UPDATE', entitas: 'pengaturan', entitasId: key, data });
  return ok(res, data);
});

// ---- Unggah logo / gambar branding -----------------------------------------
const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/svg+xml': '.svg' };
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    IMAGE_TYPES[file.mimetype] ? cb(null, true) : cb(BadRequest('Format gambar harus PNG, JPG, WEBP, atau SVG')),
});

/**
 * Tentukan tipe gambar dari ISI file ("magic bytes"), bukan dari nama/ekstensi — file .png
 * palsu (isi script) ditolak, sedangkan gambar asli dengan ekstensi keliru (PNG bernama .jpg)
 * tetap diterima & disimpan dengan ekstensi yang benar. SVG hanya bila memang dikirim sebagai SVG.
 * @returns {keyof typeof IMAGE_TYPES | null}
 */
function jenisGambar(buf, mime) {
  if (!buf?.length) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (mime === 'image/svg+xml') {
    const text = buf.toString('utf8');
    // SVG bisa berisi <script> → tolak jika ada script / event handler / tautan javascript.
    // (Lapisan kedua: /files/public dikirim dengan CSP sandbox — script tetap tidak berjalan.)
    if (/<svg[\s>]/i.test(text) && !/<script|on\w+\s*=|javascript:|<foreignObject/i.test(text)) return 'image/svg+xml';
  }
  return null;
}

pengaturanRouter.post('/logo', requireAuth, requirePermission('pengaturan.ubah', 'sistem.kelola'), upload.single('file'), async (req, res) => {
  if (!req.file) throw BadRequest('File gambar wajib diunggah');
  if (!req.file.size) throw BadRequest('File kosong (0 byte)');
  const jenis = jenisGambar(req.file.buffer, req.file.mimetype);
  if (!jenis) throw BadRequest('Isi file bukan gambar yang valid');

  const dir = path.resolve(env.UPLOAD_DIR, 'public', 'branding');
  await fs.mkdir(dir, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}${IMAGE_TYPES[jenis]}`;
  await fs.writeFile(path.join(dir, name), req.file.buffer);

  const url = `/files/public/branding/${name}`;
  await audit(req, { aksi: 'CREATE', entitas: 'branding_file', entitasId: name });
  return ok(res, { url });
});
