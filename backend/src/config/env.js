/**
 * Konfigurasi aplikasi dari environment variable (.env).
 *
 * Semua nilai divalidasi saat aplikasi start. Jika ada yang salah/kurang,
 * aplikasi langsung berhenti dengan pesan jelas — lebih baik gagal di awal
 * daripada error misterius saat pasien sedang dilayani.
 */
import './load-env.js';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Alamat bind API. Kosong = semua antarmuka (bawaan). Di produksi di belakang reverse proxy
  // pada mesin yang sama, isi 127.0.0.1 agar port API tidak terjangkau dari jaringan.
  HOST: z.string().trim().optional().transform((v) => v || undefined),
  TZ: z.string().default('Asia/Jakarta'),

  // Database
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_USER: z.string().default('root'),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().default('simrs_v2'),
  // Kanal aman ke MySQL (lihat src/db/opsi-koneksi.js). DB_SOCKET (MySQL di mesin yang sama) atau
  // DB_SSL=true [+ DB_SSL_CA]. Wajib di produksi bila akun MySQL memakai caching_sha2_password.
  DB_SOCKET: z.string().trim().optional().transform((v) => v || undefined),
  DB_SSL: z.string().optional(),
  DB_SSL_CA: z.string().trim().optional().transform((v) => v || undefined),
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(20),
  // Offset zona waktu untuk sesi MySQL (WIB +07:00, WITA +08:00, WIT +09:00).
  DB_TIMEZONE: z.string().regex(/^[+-]\d{2}:\d{2}$/, 'Format +07:00').default('+07:00'),

  // Keamanan — rahasia JWT WAJIB panjang & acak di produksi.
  // Kunci enkripsi brankas kredensial integrasi (BPJS, SATUSEHAT, dst). JANGAN diganti
  // setelah kredensial tersimpan — kredensial lama tidak bisa didekripsi lagi.
  APP_KEY: z.string().min(32, 'APP_KEY minimal 32 karakter acak'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET minimal 32 karakter'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET minimal 32 karakter'),
  ACCESS_TOKEN_MINUTES: z.coerce.number().int().positive().default(15),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().positive().default(7),
  // Daftar origin frontend yang diizinkan, dipisah koma.
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  // Jumlah hop reverse proxy tepercaya di depan backend (Express "trust proxy") → menentukan req.ip
  // (log, rate limit, pembatasan IP admin). Bawaan 1 = proxy Next.js meneruskan X-Forwarded-For dari
  // reverse proxy terdepan (nginx/Caddy/Cloudflare Tunnel) yang MENAMBAHKAN IP klien di ujung kanan.
  // Bisa juga daftar IP/CIDR proxy tepercaya ("loopback, 10.0.0.0/8"). "true" (percaya semua) DILARANG:
  // IP klien dapat dipalsukan. Lihat docs/keamanan-satusehat/ARSITEKTUR-JARINGAN.md.
  TRUST_PROXY: z
    .string()
    .trim()
    .default('1')
    .refine((v) => v.toLowerCase() !== 'true', 'TRUST_PROXY=true tidak diizinkan (IP klien dapat dipalsukan) — pakai jumlah hop atau daftar IP proxy')
    .transform((v) => (/^\d+$/.test(v) ? Number(v) : v.toLowerCase() === 'false' ? false : v)),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  // Unggahan file
  UPLOAD_DIR: z.string().default('uploads'),
  UPLOAD_MAX_MB: z.coerce.number().positive().default(10),

});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('\n❌ Konfigurasi .env tidak valid:');
  for (const issue of parsed.error.issues) {
    console.error(`   - ${issue.path.join('.')}: ${issue.message}`);
  }
  console.error('\nSalin .env.example menjadi .env lalu isi nilainya.\n');
  process.exit(1);
}

// Pengalihan integrasi ke server tiruan lokal (core/url-guard.js#alihkanUjiLokal) HANYA untuk
// pengembangan/QA. Di produksi flag ini tidak boleh ada — tolak start agar tidak terlupa.
if (parsed.data.NODE_ENV === 'production' && String(process.env.INTEGRASI_IZINKAN_LOKAL ?? '').toLowerCase() === 'true') {
  console.error('\n❌ INTEGRASI_IZINKAN_LOKAL=true tidak diizinkan saat NODE_ENV=production (hanya untuk pengujian dengan server tiruan).\n');
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
};

// Pastikan seluruh proses memakai zona waktu RS (penting untuk tanggal kunjungan).
process.env.TZ = env.TZ;
