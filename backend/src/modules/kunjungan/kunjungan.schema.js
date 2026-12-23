/**
 * Skema validasi kunjungan (pendaftaran, pulang, batal, ubah).
 */
import { z } from 'zod';
import { zx, partialUpdate } from '../../core/crud.js';
import { pasienSchema } from '../pasien/pasien.schema.js';

/** No. SEP diketik bebas → huruf besar tanpa spasi/tanda hubung (format VClaim: 19 karakter, mis. 0301R0011117V000008). */
export const normalNoSep = (v) => (typeof v === 'string' ? v.toUpperCase().replace(/[^0-9A-Z]/g, '') : v);
const noSep = () => z.preprocess(normalNoSep, zx.optStr(30));

export const daftarSchema = z
  .object({
    pasien_id: zx.optId(),
    // Khusus IGD: pasien baru boleh dibuat sekaligus (mis. pasien tanpa identitas "Mr. X").
    pasien_baru: pasienSchema.optional(),
    jenis: z.enum(['RJ', 'IGD', 'RI'], { error: 'Jenis kunjungan wajib dipilih' }),
    unit_id: zx.id('Poli / unit tujuan wajib dipilih'),
    dokter_id: zx.optId(),
    penjamin_id: zx.id('Penjamin / cara bayar wajib dipilih'),
    cara_masuk: z.string().trim().max(40).default('DATANG_SENDIRI'),
    perujuk: zx.optStr(150),
    no_rujukan: zx.optStr(40),
    no_kartu: zx.optStr(30),
    no_sep: noSep(),
    keluhan_utama: zx.optStr(500),
    catatan: zx.optStr(500),
    antrean_id: zx.optId(), // tiket admisi / poli yang diambil pasien di anjungan
    is_prioritas: zx.bool().default(false),
    abaikan_kuota: zx.bool().default(false),
    // IGD: waktu pasien TIBA (dicatat triase/satpam; boleh sebelum registrasi, maks. 24 jam) — migrasi 641.
    waktu_tiba: zx.datetimeLalu().optional(),
  })
  .refine((b) => b.pasien_id || b.pasien_baru, { path: ['pasien_id'], message: 'Pilih pasien terlebih dahulu' })
  .refine((b) => !(b.pasien_id && b.pasien_baru), { path: ['pasien_baru'], message: 'Pilih salah satu: pasien lama atau pasien baru' })
  .refine((b) => !b.pasien_baru || b.jenis === 'IGD', { path: ['pasien_baru'], message: 'Pasien baru langsung hanya untuk IGD. Untuk rawat jalan daftarkan pasien di menu Data Pasien.' })
  .refine((b) => b.jenis !== 'RJ' || b.dokter_id, { path: ['dokter_id'], message: 'Dokter wajib dipilih untuk rawat jalan' })
  .refine((b) => !b.waktu_tiba || b.jenis === 'IGD', { path: ['waktu_tiba'], message: 'Waktu tiba hanya untuk kunjungan Gawat Darurat' })
  .refine((b) => !b.waktu_tiba || Date.now() - new Date(b.waktu_tiba.replace(' ', 'T')).getTime() <= 24 * 3_600_000, { path: ['waktu_tiba'], message: 'Waktu tiba maksimal 24 jam sebelum pendaftaran' });

export const pulangSchema = z.object({
  cara_pulang: zx.str(40, 'Cara pulang wajib dipilih'),
  keadaan_pulang: zx.optStr(40),
  waktu_selesai: zx.datetimeLalu().optional(),
  catatan: zx.optStr(400),
  kontrol_tanggal: zx.optDate(),
});

export const batalSchema = z.object({
  alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255),
});

export const ubahSchema = partialUpdate(
  z.object({
    unit_id: zx.id(),
    dokter_id: zx.optId(),
    penjamin_id: zx.id(),
    cara_masuk: z.string().trim().max(40),
    perujuk: zx.optStr(150),
    no_rujukan: zx.optStr(40),
    no_kartu: zx.optStr(30),
    no_sep: noSep(),
    keluhan_utama: zx.optStr(500),
    catatan: zx.optStr(500),
    // Hak kelas penjamin (BPJS kelas 1/2/3, asuransi) — kelas RAWAT inap tetap lewat Pindah Kamar.
    kelas_hak_id: zx.optId(),
    // Wajib bila penjamin / hak kelas / No. kartu / rujukan / SEP berubah (lihat kunjungan.penjamin.js).
    alasan: zx.optStr(255),
  }),
);

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  sort: z.enum(['waktu', 'nama', 'no_registrasi']).optional(),
  dir: z.enum(['asc', 'desc', 'ASC', 'DESC']).optional(),
  tanggal: zx.optDate(),
  tanggal_akhir: zx.optDate(),
  /** aktif=true → semua kunjungan yang belum selesai/batal, tanpa batas tanggal (mis. pasien rawat inap). */
  aktif: zx.bool().optional(),
  jenis: z.enum(['RJ', 'IGD', 'RI']).optional(),
  unit_id: zx.optId(),
  dokter_id: zx.optId(),
  penjamin_id: zx.optId(),
  pasien_id: zx.optId(),
  status: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').filter((x) => ['TERDAFTAR', 'MENUNGGU', 'TRIASE', 'DILAYANI', 'SELESAI', 'BATAL'].includes(x)) : [])),
});
