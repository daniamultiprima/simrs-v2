/**
 * Skema validasi data pasien.
 * Dipisah dari routes agar bisa dipakai ulang (mis. oleh modul pendaftaran
 * yang membuat pasien baru sekaligus kunjungan).
 */
import { z } from 'zod';
import { zx, partialUpdate } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';

// Standar data (docs/STANDAR-DATA.md): telepon E.164, RT/RW 3 digit, kode pos 5 digit,
// NIK berstruktur Dukcapil, nama sesuai identitas (kapital, spasi tunggal), tanggal ISO 8601.
const kontakSchema = z.object({
  nama: zs.namaOrang({ wajib: true, pesanWajib: 'Nama penanggung jawab wajib diisi', kapital: true }),
  hubungan: zx.str(40, 'Hubungan wajib dipilih'),
  nik: zs.nik(),
  no_hp: zs.telepon(),
  alamat: zs.teks(255),
  is_penanggung: zx.bool().default(true),
});

export const pasienSchema = z
  .object({
    // NIK boleh kosong untuk bayi baru lahir / pasien tanpa identitas (IGD),
    // tetapi jika diisi harus 16 digit.
    // Struktur NIK divalidasi; kecocokan dengan tgl lahir/JK hanya PERINGATAN (lihat pasien.routes).
    nik: zs.nik(),
    // Khusus WNA tanpa NIK: paspor / KITAS (KMK 1423/2022 I.1.d).
    jenis_identitas_lain: z.preprocess((v) => (v === '' ? null : v), z.enum(['PASPOR', 'KITAS', 'KITAP', 'LAINNYA']).nullable().optional()),
    no_identitas_lain: zs.noIdentitasLain(),
    no_bpjs: zs.noBpjs(),
    nama: zs.namaOrang({ wajib: true, pesanWajib: 'Nama pasien wajib diisi', kapital: true }),
    jenis_kelamin: z.enum(['L', 'P'], { error: 'Jenis kelamin wajib dipilih' }),
    tempat_lahir: zs.teks(80),
    tanggal_lahir: zs.tanggalLahir({ wajib: true }),
    // Jam lahir (HH:mm) — wajib untuk bayi lahir di RS (RL 4.1 kelompok umur jam; migrasi 633).
    jam_lahir: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format jam HH:mm').nullable().optional()),
    golongan_darah: z.enum(['A', 'B', 'AB', 'O', '-']).default('-'),
    rhesus: z.enum(['+', '-', '?']).default('?'),
    agama: zx.optStr(40),
    pendidikan: zx.optStr(40),
    pekerjaan: zx.optStr(40),
    status_kawin: zx.optStr(40),
    suku: zx.optStr(60),
    // Bahasa: nama (teks bebas KMK) — kode BCP 47 diturunkan otomatis ke `bahasa_kode` (pasien.service).
    bahasa: zx.optStr(60),
    bahasa_kode: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*(,[a-z]{2,3}(-[A-Za-z0-9]{2,8})*)*$/, 'Kode bahasa BCP 47 (contoh id,jv)').max(60).nullable().optional()),
    // Nama negara (kompatibel data lama) — kode ISO 3166-1 alpha-2 diturunkan ke `kewarganegaraan_kode`.
    kewarganegaraan: z.string().trim().max(60).default('Indonesia'),
    kewarganegaraan_kode: zs.negara(),
    nama_ibu: zs.namaOrang({ kapital: true }),
    no_hp: zs.telepon(),
    telepon_rumah: zs.telepon(),
    email: zs.email(),
    alamat: zs.teks(255),
    rt: zs.rtRw(),
    rw: zs.rtRw(),
    kelurahan_kode: zs.kodeWilayah(4),
    kode_pos: zs.kodePos(),
    // Alamat domisili bila berbeda dengan alamat identitas (KMK 1423/2022 I.1.u–ac).
    domisili_sama: zx.bool().default(true),
    alamat_domisili: zs.teks(255),
    rt_domisili: zs.rtRw(),
    rw_domisili: zs.rtRw(),
    kelurahan_domisili_kode: zs.kodeWilayah(4),
    kode_pos_domisili: zs.kodePos(),
    alergi: zx.optStr(255),
    penjamin_id: zx.optId(),
    catatan: zx.optStr(2000),
    kontak: z.array(kontakSchema).max(5).optional(),
  });

// partialUpdate: field yang tidak dikirim tidak di-reset ke nilai default.
// NIK pada PATCH: cukup 16 digit di sini — struktur dicek di service HANYA bila NIK berubah,
// agar data lama yang NIK-nya tidak standar tetap bisa diubah field lainnya.
export const pasienUpdateSchema = partialUpdate(pasienSchema.extend({ nik: zs.nikLonggar() }));

export const pasienQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  sort: z.enum(['nama', 'no_rm', 'terbaru']).optional(),
  dir: z.enum(['asc', 'desc', 'ASC', 'DESC']).optional(),
  jenis_kelamin: z.enum(['L', 'P']).optional(),
});
