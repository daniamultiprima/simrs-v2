/**
 * AKSES KELUARGA / WALI KE PORTAL PASIEN (N3-07).
 *
 * Model: keluarga/wali adalah pemilik akun portal sendiri (punya No. RM di RS & login OTP sendiri).
 * Pasien MENGUNDANG keluarga (No. RM + tanggal lahir keluarga — keduanya harus cocok) dengan hak terbatas
 * per fitur & masa berlaku → keluarga MENERIMA → AKTIF. Pasien/keluarga dapat mencabut kapan saja.
 * Petugas (portal.kelola) dapat memberikan akses langsung HANYA dengan dasar tertulis (wali sah bagi
 * anak / pasien tidak cakap — UU 17/2023 Ps. 274; Permenkes 24/2022 Ps. 32).
 *
 * Saat memakai akses, sesi wali menyimpan konteks (portal_sesi.konteks_akses_id); SETIAP permintaan
 * memvalidasi ulang akses (status AKTIF, belum kedaluwarsa, milik wali tsb) dan SETIAP akses wali dicatat
 * di audit_log (aksi PORTAL_WALI). Fitur di luar hak → 403 HAK_KELUARGA.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { variasiNoRm } from '../pasien/no-rm.js';

export const HAK_KELUARGA = {
  ANTREAN: 'Lihat antrean hari ini',
  BOOKING: 'Booking & batal booking poli',
  HASIL: 'Lihat hasil pemeriksaan yang dirilis',
  TAGIHAN: 'Lihat & bayar tagihan',
  SURAT: 'Lihat surat keterangan',
  RIWAYAT: 'Lihat riwayat kunjungan',
  RESEP_ULANG: 'Ajukan resep ulang obat kronis',
  PENGINGAT: 'Atur pengingat minum obat',
  KOMPLAIN: 'Kirim & lihat pengaduan',
};
export const HUBUNGAN = ['ORANG_TUA', 'ANAK', 'SUAMI_ISTRI', 'SAUDARA', 'WALI_HUKUM', 'LAINNYA'];
export const MAKS_AKSES_AKTIF = 5;

const hakArray = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v) : []);
const samarRm = (rm) => (rm ? `${'•'.repeat(Math.max(0, String(rm).length - 3))}${String(rm).slice(-3)}` : null);

/** Akses AKTIF & berlaku untuk wali → { id, pasien_id, hak, hubungan } atau null. */
export async function aksesBerlaku(aksesId, waliId, conn) {
  const a = await queryOne(
    "SELECT id, pasien_id, wali_pasien_id, hak, hubungan, berlaku_sampai FROM portal_akses_keluarga WHERE id = ? AND wali_pasien_id = ? AND status = 'AKTIF' AND (berlaku_sampai IS NULL OR berlaku_sampai >= ?)",
    [aksesId, waliId, formatDate()],
    conn,
  );
  if (!a) return null;
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [a.pasien_id], conn);
  return p ? { id: a.id, pasien_id: a.pasien_id, hak: hakArray(a.hak), hubungan: a.hubungan } : null;
}

/** Middleware: fitur portal yang memerlukan hak tertentu bila sesi sedang memakai akses keluarga. */
export const perluHak = (hak) => (req, _res, next) => {
  const a = req.portal?.akses;
  if (a && !a.hak.includes(hak)) {
    return next(Object.assign(Forbidden(`Akses keluarga Anda tidak mencakup fitur ini (${HAK_KELUARGA[hak] ?? hak})`), { code: 'HAK_KELUARGA' }));
  }
  next();
};

/** Middleware: hanya untuk data/akun sendiri (bukan saat memakai akses keluarga). */
export const hanyaPemilik = (req, _res, next) => {
  if (req.portal?.akses) return next(Object.assign(Forbidden('Kembali ke akun Anda sendiri untuk mengubah pengaturan ini'), { code: 'HANYA_PEMILIK' }));
  next();
};

/** Daftar akses yang diberikan pasien & yang diterima pasien (sebagai keluarga/wali). */
export async function daftarAkses(pasienId) {
  const [diberikan, diterima] = await Promise.all([
    query(
      `SELECT a.id, a.hubungan, a.hak, a.status, a.berlaku_sampai, a.dibuat_oleh, a.diterima_at, a.dicabut_at, a.dicabut_oleh, a.created_at,
              w.nama AS keluarga_nama, w.no_rm AS keluarga_no_rm
         FROM portal_akses_keluarga a JOIN pasien w ON w.id = a.wali_pasien_id
        WHERE a.pasien_id = ? ORDER BY FIELD(a.status, 'AKTIF', 'MENUNGGU', 'DITOLAK', 'DICABUT'), a.id DESC LIMIT 50`,
      [pasienId],
    ),
    query(
      `SELECT a.id, a.hubungan, a.hak, a.status, a.berlaku_sampai, a.diterima_at, a.created_at, p.nama AS pasien_nama, p.no_rm AS pasien_no_rm
         FROM portal_akses_keluarga a JOIN pasien p ON p.id = a.pasien_id
        WHERE a.wali_pasien_id = ? AND a.status IN ('MENUNGGU','AKTIF') AND p.deleted_at IS NULL ORDER BY a.status = 'AKTIF' DESC, a.id DESC LIMIT 50`,
      [pasienId],
    ),
  ]);
  const hariIni = formatDate();
  return {
    diberikan: diberikan.map((r) => ({ ...r, hak: hakArray(r.hak), keluarga_no_rm: samarRm(r.keluarga_no_rm), kedaluwarsa: Boolean(r.berlaku_sampai && String(r.berlaku_sampai).slice(0, 10) < hariIni) })),
    diterima: diterima.map((r) => ({ ...r, hak: hakArray(r.hak), pasien_no_rm: samarRm(r.pasien_no_rm), kedaluwarsa: Boolean(r.berlaku_sampai && String(r.berlaku_sampai).slice(0, 10) < hariIni) })),
  };
}

async function cekBatas(conn, pasienId, waliId) {
  const dobel = await queryOne("SELECT id FROM portal_akses_keluarga WHERE pasien_id = ? AND wali_pasien_id = ? AND status IN ('MENUNGGU','AKTIF') FOR UPDATE", [pasienId, waliId], conn);
  if (dobel) throw Conflict('Keluarga ini sudah memiliki akses / undangan yang masih berlaku');
  const n = await queryOne("SELECT COUNT(*) AS n FROM portal_akses_keluarga WHERE pasien_id = ? AND status IN ('MENUNGGU','AKTIF')", [pasienId], conn);
  if (Number(n.n) >= MAKS_AKSES_AKTIF) throw Conflict(`Maksimal ${MAKS_AKSES_AKTIF} akses keluarga aktif. Cabut akses lain terlebih dahulu.`);
}

function cekBerlaku(berlakuSampai) {
  if (!berlakuSampai) return;
  const hariIni = formatDate();
  if (berlakuSampai < hariIni) throw BadRequest('Tanggal berlaku tidak boleh sebelum hari ini');
  if (berlakuSampai > formatDate(new Date(Date.now() + 5 * 366 * 86_400_000))) throw BadRequest('Masa berlaku maksimal 5 tahun');
}

/** Pasien mengundang keluarga. Identitas keluarga dicocokkan No. RM + tanggal lahir. */
export async function undang(pasienId, b) {
  cekBerlaku(b.berlaku_sampai);
  // No. RM boleh tanpa nol di depan (panjang RM mengikuti pengaturan RS), atau NIK 16 digit keluarga.
  const rm = String(b.no_rm_keluarga).replace(/[\s.\-]/g, '');
  const rmVar = variasiNoRm(rm);
  const w = await queryOne(
    `SELECT id FROM pasien WHERE (no_rm IN (?)${/^\d{16}$/.test(rm) ? ' OR nik = ?' : ''}) AND tanggal_lahir = ?
        AND deleted_at IS NULL AND is_meninggal = 0 AND digabung_ke_id IS NULL LIMIT 1`,
    [rmVar.length ? rmVar : [rm], ...(/^\d{16}$/.test(rm) ? [rm] : []), b.tanggal_lahir_keluarga],
  );
  if (!w) throw NotFound('Data keluarga (periksa No. RM & tanggal lahir)');
  if (Number(w.id) === Number(pasienId)) throw BadRequest('Tidak dapat memberi akses ke diri sendiri');
  return transaction(async (conn) => {
    await cekBatas(conn, pasienId, w.id);
    const r = await query(
      "INSERT INTO portal_akses_keluarga (pasien_id, wali_pasien_id, hubungan, hak, status, berlaku_sampai, dibuat_oleh) VALUES (?, ?, ?, ?, 'MENUNGGU', ?, 'PASIEN')",
      [pasienId, w.id, b.hubungan, JSON.stringify([...new Set(b.hak)]), b.berlaku_sampai ?? null],
      conn,
    );
    return { id: r.insertId, wali_pasien_id: w.id };
  });
}

/** Petugas memberikan akses langsung (wali sah) — wajib dasar tertulis. */
export async function beriOlehPetugas(b, user) {
  cekBerlaku(b.berlaku_sampai);
  if (Number(b.pasien_id) === Number(b.wali_pasien_id)) throw BadRequest('Pasien dan keluarga tidak boleh orang yang sama');
  const [p, w] = await Promise.all([
    queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id]),
    queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL AND is_meninggal = 0', [b.wali_pasien_id]),
  ]);
  if (!p) throw NotFound('Pasien');
  if (!w) throw NotFound('Keluarga/wali');
  return transaction(async (conn) => {
    await cekBatas(conn, b.pasien_id, b.wali_pasien_id);
    const r = await query(
      `INSERT INTO portal_akses_keluarga (pasien_id, wali_pasien_id, hubungan, hak, status, berlaku_sampai, dibuat_oleh, petugas_id, dasar, diterima_at)
       VALUES (?, ?, ?, ?, 'AKTIF', ?, 'PETUGAS', ?, ?, NOW())`,
      [b.pasien_id, b.wali_pasien_id, b.hubungan, JSON.stringify([...new Set(b.hak)]), b.berlaku_sampai ?? null, user.id, b.dasar],
      conn,
    );
    return { id: r.insertId };
  });
}

/** Keluarga menerima / menolak undangan. */
export async function jawabUndangan(waliId, id, terima) {
  const r = await query(
    `UPDATE portal_akses_keluarga SET status = ?, diterima_at = IF(? = 'AKTIF', NOW(), NULL)
      WHERE id = ? AND wali_pasien_id = ? AND status = 'MENUNGGU'`,
    [terima ? 'AKTIF' : 'DITOLAK', terima ? 'AKTIF' : 'DITOLAK', id, waliId],
  );
  if (!r.affectedRows) throw Conflict('Undangan tidak ditemukan atau sudah dijawab');
}

/** Ubah hak / masa berlaku (oleh pasien pemilik data). */
export async function ubahAkses(pasienId, id, { hak, berlaku_sampai }) {
  if (berlaku_sampai !== undefined) cekBerlaku(berlaku_sampai);
  const sets = [];
  const params = [];
  if (hak) {
    sets.push('hak = ?');
    params.push(JSON.stringify([...new Set(hak)]));
  }
  if (berlaku_sampai !== undefined) {
    sets.push('berlaku_sampai = ?');
    params.push(berlaku_sampai);
  }
  if (!sets.length) throw BadRequest('Tidak ada perubahan');
  const r = await query(`UPDATE portal_akses_keluarga SET ${sets.join(', ')} WHERE id = ? AND pasien_id = ? AND status IN ('MENUNGGU','AKTIF')`, [...params, id, pasienId]);
  if (!r.affectedRows) throw NotFound('Akses keluarga');
}

/**
 * Cabut akses. `oleh`: PASIEN (pemilik data), WALI (keluarga melepas), PETUGAS.
 * Sesi wali yang sedang memakai akses ini menerima 403 pada permintaan berikutnya lalu kembali ke akun sendiri.
 */
export async function cabut(id, { oleh, pemilikId = null, alasan = null }) {
  const kolom = oleh === 'PASIEN' ? 'pasien_id' : oleh === 'WALI' ? 'wali_pasien_id' : null;
  const r = await query(
    `UPDATE portal_akses_keluarga SET status = 'DICABUT', dicabut_at = NOW(), dicabut_oleh = ?, alasan_cabut = ?
      WHERE id = ? AND status IN ('MENUNGGU','AKTIF') ${kolom ? `AND ${kolom} = ?` : ''}`,
    [oleh, alasan, id, ...(kolom ? [pemilikId] : [])],
  );
  if (!r.affectedRows) throw NotFound('Akses keluarga');
  // Sesi wali yang masih memakai akses ini ditolak pada permintaan berikutnya (403 AKSES_KELUARGA_BERAKHIR,
  // lihat requirePortal) lalu otomatis kembali ke akun sendiri — tampilan portal tidak tertukar diam-diam.
}

/** Pasang/lepas konteks akses pada sesi wali. */
export async function setKonteks(sesiId, waliId, aksesId) {
  if (aksesId) {
    const a = await aksesBerlaku(aksesId, waliId);
    if (!a) throw new AppError(403, 'AKSES_KELUARGA_BERAKHIR', 'Akses keluarga tidak berlaku (dicabut, kedaluwarsa, atau belum diterima)');
  }
  await query('UPDATE portal_sesi SET konteks_akses_id = ? WHERE id = ? AND pasien_id = ?', [aksesId ?? null, sesiId, waliId]);
}

/** Daftar akses untuk petugas (portal.kelola). */
export async function daftarAksesPetugas({ q }) {
  const where = ['1=1'];
  const params = [];
  if (q) {
    where.push('(p.no_rm = ? OR w.no_rm = ? OR p.nama LIKE ? OR w.nama LIKE ?)');
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(q, q, like, like);
  }
  const rows = await query(
    `SELECT a.*, p.nama AS pasien_nama, p.no_rm AS pasien_no_rm, w.nama AS keluarga_nama, w.no_rm AS keluarga_no_rm, u.nama AS petugas_nama
       FROM portal_akses_keluarga a JOIN pasien p ON p.id = a.pasien_id JOIN pasien w ON w.id = a.wali_pasien_id
       LEFT JOIN pengguna u ON u.id = a.petugas_id
      WHERE ${where.join(' AND ')} AND p.is_rahasia = 0 ORDER BY a.id DESC LIMIT 200`,
    params,
  );
  return rows.map((r) => ({ ...r, hak: hakArray(r.hak) }));
}
