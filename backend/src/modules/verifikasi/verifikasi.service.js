/**
 * VERIFIKASI KEASLIAN DOKUMEN — logika inti.
 *
 * Prinsip keamanan & privasi (UU 27/2022 PDP):
 *  - Token acak 18 byte (144 bit, base64url 24 karakter) → mustahil ditebak.
 *  - Halaman publik hanya menampilkan ringkasan NON-SENSITIF: nomor dokumen,
 *    tanggal, unit/dokter, dan nama pasien DISAMARKAN ("B*** S***").
 *    Tidak pernah menampilkan NIK, alamat, diagnosis, atau no. HP.
 *  - Untuk jenis dokumen inti, ringkasan dibangun LIVE dari database saat
 *    dipindai → tidak bisa dipalsukan oleh pembuat token, dan status terbaru
 *    (mis. kwitansi dibatalkan, surat dihapus) langsung terlihat.
 */
import crypto from 'node:crypto';
import { query, queryOne } from '../../db/pool.js';

export const JENIS_DOKUMEN = {
  RESUME_MEDIS: 'Resume Medis',
  KUNJUNGAN: 'Bukti Kunjungan',
  HASIL_LAB: 'Hasil Laboratorium',
  HASIL_RADIOLOGI: 'Hasil Radiologi',
  SURAT: 'Surat Keterangan',
  KWITANSI: 'Kuitansi Pembayaran',
  RINCIAN_TAGIHAN: 'Rincian Tagihan',
  RESEP: 'Resep',
  PERSETUJUAN: 'Formulir Persetujuan',
  MCU: 'Hasil / Sertifikat Medical Check Up',
  LAINNYA: 'Dokumen',
};

/** Token 24 karakter base64url (A-Z a-z 0-9 - _). */
export const newToken = () => crypto.randomBytes(18).toString('base64url');
export const TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;

/** "BUDI SANTOSO" → "B*** S***" */
export function maskNama(nama) {
  if (!nama) return '-';
  return String(nama)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0].toUpperCase()}***`)
    .join(' ');
}

/** Hilangkan pola data sensitif (NIK 16 digit, no. kartu 13 digit, no. HP) dari teks bebas. */
export function scrubText(v) {
  return String(v ?? '')
    .replace(/\b\d{16}\b/g, '****************')
    .replace(/\b\d{13}\b/g, '*************')
    .replace(/(\+62|\b0)8\d{7,12}\b/g, '08**********')
    .slice(0, 120);
}

/**
 * Bersihkan ringkasan kiriman klien (hanya untuk jenis generik):
 * maks 8 baris, kunci pendek, nilai di-scrub, kunci bernuansa sensitif dibuang.
 */
export function sanitizeRingkasan(obj) {
  const out = {};
  const BLOCK = /(nik|ktp|alamat|telepon|hp|phone|diagnos|icd|email|tanggal.?lahir|bpjs|kartu)/i;
  for (const [k, v] of Object.entries(obj ?? {}).slice(0, 8)) {
    const key = String(k).trim().slice(0, 40);
    if (!key || BLOCK.test(key)) continue;
    out[key] = /pasien|nama/i.test(key) ? maskNama(v) : scrubText(v);
  }
  return out;
}

/** Tanggal tampilan publik: DD/MM/YYYY [HH:mm WIB] (bukan ISO mentah "2026-11-18 12:40"). */
const tgl = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(v ?? ''));
  if (!m) return v ? String(v) : '-';
  return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}:${m[5]} WIB` : ''}`;
};
/** Kode enum → kata (DEPOSIT → "Deposit", TRANSFER_BANK → "Transfer Bank"). */
const kata = (v) => (v ? String(v).toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : '-');

/** Bangun ringkasan live untuk jenis inti. null = dokumen sumber tidak ada lagi. */
async function buildRingkasan(jenis, refId) {
  switch (jenis) {
    case 'RESUME_MEDIS':
    case 'KUNJUNGAN': {
      const r = await queryOne(
        `SELECT k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_selesai, p.nama AS pasien, u.nama AS unit,
                TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS dokter
           FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes n ON n.id = k.dokter_id
          WHERE k.id = ?`,
        [refId],
      );
      if (!r) return null;
      return {
        status: r.status === 'BATAL' ? 'DIBATALKAN' : 'BERLAKU',
        data: { 'No. Registrasi': r.no_registrasi, Pasien: maskNama(r.pasien), Layanan: `${r.jenis} — ${r.unit}`, Dokter: r.dokter || '-', 'Tanggal Masuk': tgl(r.waktu_daftar), 'Tanggal Pulang': tgl(r.waktu_selesai) },
      };
    }
    case 'HASIL_LAB':
    case 'HASIL_RADIOLOGI': {
      const r = await queryOne(
        `SELECT o.no_order, o.status, o.waktu_order, o.waktu_selesai, p.nama AS pasien, u.nama AS unit
           FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = o.unit_tujuan_id
          WHERE o.id = ?`,
        [refId],
      );
      if (!r) return null;
      return {
        status: r.status === 'BATAL' ? 'DIBATALKAN' : r.status === 'SELESAI' ? 'BERLAKU' : 'BELUM_FINAL',
        data: { 'No. Order': r.no_order, Pasien: maskNama(r.pasien), Unit: r.unit, 'Waktu Order': tgl(r.waktu_order), 'Divalidasi': tgl(r.waktu_selesai) },
      };
    }
    case 'SURAT': {
      const r = await queryOne(
        `SELECT s.no_surat, s.jenis, s.tanggal, s.deleted_at, p.nama AS pasien, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS dokter
           FROM surat s JOIN pasien p ON p.id = s.pasien_id JOIN nakes n ON n.id = s.dokter_id WHERE s.id = ?`,
        [refId],
      );
      if (!r) return null;
      return {
        status: r.deleted_at ? 'DIBATALKAN' : 'BERLAKU',
        data: { 'No. Surat': r.no_surat, Jenis: String(r.jenis).replaceAll('_', ' '), Pasien: maskNama(r.pasien), Dokter: r.dokter, Tanggal: tgl(String(r.tanggal).slice(0, 10)) },
      };
    }
    case 'KWITANSI': {
      const r = await queryOne('SELECT no_kwitansi, jumlah, metode, waktu, dibatalkan_at FROM pembayaran WHERE id = ?', [refId]);
      if (!r) return null;
      return {
        status: r.dibatalkan_at ? 'DIBATALKAN' : 'BERLAKU',
        data: { 'No. Kuitansi': r.no_kwitansi, Jumlah: `Rp ${Number(r.jumlah).toLocaleString('id-ID')}`, Metode: kata(r.metode), Waktu: tgl(r.waktu) },
      };
    }
    case 'RINCIAN_TAGIHAN': {
      const r = await queryOne('SELECT no_tagihan, total, status, created_at FROM tagihan WHERE id = ?', [refId]);
      if (!r) return null;
      return {
        status: r.status === 'BATAL' ? 'DIBATALKAN' : 'BERLAKU',
        data: { 'No. Tagihan': r.no_tagihan, Total: `Rp ${Number(r.total).toLocaleString('id-ID')}`, Status: kata(r.status), Tanggal: tgl(r.created_at) },
      };
    }
    case 'RESEP': {
      const r = await queryOne(
        `SELECT r.no_resep, r.status, r.waktu_resep, COALESCE(p.nama, r.nama_pembeli) AS pasien, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS dokter
           FROM resep r LEFT JOIN pasien p ON p.id = r.pasien_id LEFT JOIN nakes n ON n.id = r.dokter_id WHERE r.id = ?`,
        [refId],
      );
      if (!r) return null;
      return {
        status: r.status === 'BATAL' ? 'DIBATALKAN' : 'BERLAKU',
        data: { 'No. Resep': r.no_resep, Pasien: maskNama(r.pasien), Dokter: r.dokter || '-', Tanggal: tgl(r.waktu_resep) },
      };
    }
    case 'MCU': {
      const r = await queryOne(
        `SELECT m.no_mcu, m.status, m.tanggal, m.kesimpulan, p.nama AS pasien, pj.nama AS perusahaan
           FROM mcu_peserta m JOIN pasien p ON p.id = m.pasien_id JOIN penjamin pj ON pj.id = m.penjamin_id WHERE m.id = ?`,
        [refId],
      );
      if (!r) return null;
      const KES = { FIT: 'Fit', FIT_CATATAN: 'Fit dengan catatan', TEMPORARY_UNFIT: 'Unfit sementara', UNFIT: 'Unfit' };
      return {
        status: r.status === 'BATAL' ? 'DIBATALKAN' : r.status === 'SELESAI' && r.kesimpulan ? 'BERLAKU' : 'BELUM_FINAL',
        data: { 'No. MCU': r.no_mcu, Peserta: maskNama(r.pasien), Perusahaan: r.perusahaan, 'Tanggal MCU': tgl(String(r.tanggal).slice(0, 10)), Kesimpulan: KES[r.kesimpulan] ?? '-' },
      };
    }
    default:
      return undefined; // jenis generik → pakai ringkasan tersimpan
  }
}

/**
 * Buat (atau pakai ulang) token untuk sebuah dokumen.
 * Cetak ulang dokumen yang sama → token sama (QR tidak berubah-ubah).
 */
export async function createToken({ jenis, refId, ringkasan, userId, kadaluarsaHari }) {
  const existing = await queryOne(
    'SELECT token FROM dokumen_verifikasi WHERE jenis = ? AND ref_id = ? AND dicabut_at IS NULL AND (kadaluarsa_at IS NULL OR kadaluarsa_at > NOW()) ORDER BY id DESC LIMIT 1',
    [jenis, refId],
  );
  if (existing) return existing.token;
  const live = await buildRingkasan(jenis, refId);
  if (live === null) return null; // dokumen sumber tidak ditemukan
  const token = newToken();
  await query(
    `INSERT INTO dokumen_verifikasi (token, jenis, ref_id, ringkasan, dibuat_oleh, kadaluarsa_at)
     VALUES (?, ?, ?, ?, ?, IF(? IS NULL, NULL, DATE_ADD(NOW(), INTERVAL ? DAY)))`,
    [token, jenis, refId, live === undefined ? JSON.stringify(sanitizeRingkasan(ringkasan)) : null, userId ?? null, kadaluarsaHari ?? null, kadaluarsaHari ?? 0],
  );
  return token;
}

/** Data untuk halaman publik. */
export async function lookupToken(token) {
  if (!TOKEN_RE.test(token)) return { valid: false, alasan: 'TIDAK_DITEMUKAN' };
  const row = await queryOne('SELECT * FROM dokumen_verifikasi WHERE token = ?', [token]);
  if (!row) return { valid: false, alasan: 'TIDAK_DITEMUKAN' };
  await query('UPDATE dokumen_verifikasi SET jumlah_dilihat = jumlah_dilihat + 1, terakhir_dilihat_at = NOW() WHERE id = ?', [row.id]);

  const base = { jenis: row.jenis, jenis_label: JENIS_DOKUMEN[row.jenis] ?? 'Dokumen', diterbitkan_at: row.created_at };
  if (row.dicabut_at) return { ...base, valid: false, alasan: 'DICABUT', status: 'DICABUT' };
  if (row.kadaluarsa_at && new Date(String(row.kadaluarsa_at).replace(' ', 'T')) < new Date()) return { ...base, valid: false, alasan: 'KADALUARSA', status: 'KADALUARSA' };

  const live = await buildRingkasan(row.jenis, row.ref_id);
  if (live === null) return { ...base, valid: false, alasan: 'SUMBER_DIHAPUS', status: 'TIDAK_BERLAKU' };
  if (live === undefined) return { ...base, valid: true, status: 'BERLAKU', data: row.ringkasan ?? {} };
  return { ...base, valid: live.status === 'BERLAKU' || live.status === 'BELUM_FINAL', status: live.status, data: live.data };
}
