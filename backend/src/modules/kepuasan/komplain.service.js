/**
 * LAYANAN KOMPLAIN BERSAMA — dipakai petugas (modul kepuasan), portal pasien (N3-07) dan chatbot
 * WhatsApp (N3-06) agar semua pengaduan masuk ke SATU register bernomor tiket (no_komplain
 * KMP-YYYYMMDD-NNNN) dengan tenggat tanggap per grading (Merah ≤ 24 jam · Kuning ≤ 3 hari · Hijau ≤ 7 hari).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDateTime } from '../../utils/date.js';

export const KANAL_KOMPLAIN = ['LANGSUNG', 'TELEPON', 'WHATSAPP', 'EMAIL', 'MEDSOS', 'KOTAK_SARAN', 'SURVEI', 'PORTAL', 'LAINNYA'];
export const KATEGORI_KOMPLAIN = ['PELAYANAN_MEDIS', 'KEPERAWATAN', 'ADMINISTRASI', 'BIAYA', 'FASILITAS', 'PERILAKU_PETUGAS', 'LAINNYA'];
export const BATAS_JAM = { MERAH: 24, KUNING: 72, HIJAU: 168 };

/**
 * Simpan komplain baru (transaksi sendiri). @returns {Promise<{ id:number, no_komplain:string }>}
 * @param {{ diterima_at?:string, kanal:string, kategori:string, grading:string, pelapor_nama?:string|null, pelapor_kontak?:string|null,
 *           unit_id?:number|null, pasien_id?:number|null, pelapor_pasien_id?:number|null, wa_percakapan_id?:number|null,
 *           deskripsi:string, pic_id?:number|null }} b
 */
export async function buatKomplain(b, { userId = null } = {}) {
  return transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'KMP');
    const r = await query(
      `INSERT INTO komplain (no_komplain, diterima_at, kanal, kategori, grading, pelapor_nama, pelapor_kontak, unit_id, pasien_id, pelapor_pasien_id, wa_percakapan_id, deskripsi, pic_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.diterima_at ?? formatDateTime(), b.kanal, b.kategori, b.grading, b.pelapor_nama ?? null, b.pelapor_kontak ?? null, b.unit_id ?? null,
        b.pasien_id ?? null, b.pelapor_pasien_id ?? null, b.wa_percakapan_id ?? null, b.deskripsi, b.pic_id ?? null, userId],
      conn,
    );
    return { id: r.insertId, no_komplain: no };
  });
}

/** Komplain milik pasien (portal): yang menyangkut pasien tsb ATAU dikirim dari akun portalnya. Tanpa data internal (PIC). */
export async function komplainPasien(pasienId, pelaporId = null) {
  return query(
    `SELECT k.id, k.no_komplain, k.diterima_at, k.kanal, k.kategori, k.status, k.deskripsi, u.nama AS unit_nama,
            IF(k.status = 'BARU', NULL, k.tanggapan) AS tanggapan, k.ditanggapi_at, k.selesai_at
       FROM komplain k LEFT JOIN unit u ON u.id = k.unit_id
      WHERE (k.pasien_id = ? OR k.pelapor_pasien_id = ?) AND k.kanal IN ('PORTAL','WHATSAPP')
      ORDER BY k.diterima_at DESC LIMIT 100`,
    [pasienId, pelaporId ?? pasienId],
  );
}

/** Jumlah komplain dari sumber tertentu dalam 24 jam terakhir (batas laju). */
export async function jumlahKomplain24Jam({ pelaporPasienId = null, waPercakapanId = null }) {
  if (pelaporPasienId) return Number((await queryOne("SELECT COUNT(*) AS n FROM komplain WHERE pelapor_pasien_id = ? AND kanal = 'PORTAL' AND created_at >= NOW() - INTERVAL 1 DAY", [pelaporPasienId])).n);
  if (waPercakapanId) return Number((await queryOne('SELECT COUNT(*) AS n FROM komplain WHERE wa_percakapan_id = ? AND created_at >= NOW() - INTERVAL 1 DAY', [waPercakapanId])).n);
  return 0;
}
