/**
 * Helper bersama modul SDM.
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { getParam } from '../penggajian/param.js';
import { assertCanApprove } from '../../core/hierarki.js';

/** Nama lengkap dengan gelar (SQL). */
export const NAMA_PEGAWAI_SQL = (a = 'p') =>
  `TRIM(CONCAT_WS(' ', NULLIF(${a}.gelar_depan,''), CONCAT(${a}.nama, IF(${a}.gelar_belakang IS NULL OR ${a}.gelar_belakang = '', '', CONCAT(', ', ${a}.gelar_belakang)))))`;

export async function getPegawai(id, conn) {
  const p = await queryOne('SELECT * FROM sdm_pegawai WHERE id = ? AND deleted_at IS NULL', [id], conn);
  if (!p) throw NotFound('Pegawai');
  return p;
}

/** Data pegawai milik akun yang sedang login (layanan mandiri). */
export async function pegawaiSaya(user, conn) {
  const p = await queryOne('SELECT * FROM sdm_pegawai WHERE pengguna_id = ? AND deleted_at IS NULL', [user.id], conn);
  if (!p) throw Object.assign(Forbidden('Akun Anda belum terhubung dengan data pegawai. Hubungi bagian SDM.'), { code: 'BELUM_TERHUBUNG' });
  return p;
}

/**
 * Pengajuan (cuti/lembur/tukar dinas) hanya boleh dibuat untuk diri sendiri,
 * kecuali pengguna punya izin sdm.kelola (petugas SDM menginput atas nama pegawai).
 */
export async function assertBolehMengajukan(user, pegawaiId) {
  if (hasPermission(user.izin, 'sdm.kelola')) return;
  const p = await queryOne('SELECT pengguna_id FROM sdm_pegawai WHERE id = ?', [pegawaiId]);
  if (!p || p.pengguna_id !== user.id) throw Forbidden('Anda hanya dapat mengajukan untuk diri sendiri');
}

/**
 * Siapa "pemohon" dalam rantai persetujuan: akun pegawai itu sendiri bila ada,
 * jika tidak (pegawai tanpa akun) → akun petugas yang menginput.
 */
export function pemohonPersetujuan(pegawai, pemohonUserId) {
  return pegawai.pengguna_id ?? pemohonUserId;
}

/** Id pengguna para atasan (rantai sdm_pegawai.atasan_pegawai_id, maks 6 tingkat) dari seorang pegawai. */
export async function rantaiAtasanPegawai(pegawaiId, conn, maks = 6) {
  const out = [];
  const dilihat = new Set([Number(pegawaiId)]);
  let cur = Number(pegawaiId);
  for (let i = 0; i < maks; i++) {
    const row = await queryOne('SELECT a.id, a.pengguna_id FROM sdm_pegawai p JOIN sdm_pegawai a ON a.id = p.atasan_pegawai_id WHERE p.id = ? AND a.deleted_at IS NULL', [cur], conn);
    if (!row || dilihat.has(Number(row.id))) break;
    dilihat.add(Number(row.id));
    if (row.pengguna_id) out.push(Number(row.pengguna_id));
    cur = Number(row.id);
  }
  return out;
}

/**
 * Hak memutuskan pengajuan SDM (cuti / lembur / tukar dinas):
 *  - TIDAK boleh: pegawai yang bersangkutan, atau akun yang menginput pengajuan tsb.
 *  - Boleh: atasan pada rantai atasan kepegawaian (sdm_pegawai.atasan_pegawai_id) — inilah
 *    yang dipakai daftar "pengajuan bawahan" — ATAU aturan umum core/hierarki.js
 *    (rantai pengguna.atasan_id / level lebih tinggi + izin sdm.setujui / Super Admin).
 */
export async function assertBolehMenyetujui(user, pegawai, pemohonUserId, conn) {
  if (pegawai.pengguna_id && Number(pegawai.pengguna_id) === Number(user.id)) throw Forbidden('Pengajuan untuk diri sendiri tidak dapat Anda setujui/tolak');
  if (pemohonUserId && Number(pemohonUserId) === Number(user.id)) throw Forbidden('Pengajuan yang Anda input sendiri harus diputuskan oleh pejabat lain');
  if ((await rantaiAtasanPegawai(pegawai.id, conn)).includes(Number(user.id))) return;
  await assertCanApprove(user, pemohonPersetujuan(pegawai, pemohonUserId), 'sdm.setujui');
}

const toDate = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Daftar tanggal (string) dari mulai s.d. selesai inklusif. */
export function rentangTanggal(mulai, selesai, maks = 400) {
  const out = [];
  const d = toDate(mulai);
  const end = toDate(selesai);
  while (d <= end && out.length < maks) {
    out.push(ymd(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/**
 * Hitung jumlah hari cuti.
 *  - jenis "hari kalender" (mis. melahirkan): semua hari dihitung
 *  - selain itu: hanya HARI KERJA pegawai — bila pegawai punya jadwal dinas pada
 *    tanggal tsb, hari dengan shift non-libur; bila tidak, Senin–Jumat/Sabtu
 *    (sesuai pola kerja) dikurangi hari libur nasional & cuti bersama.
 */
export async function hitungHariCuti(pegawaiId, mulai, selesai, hitungKalender, conn) {
  const tanggal = rentangTanggal(mulai, selesai);
  if (tanggal.length >= 400) throw BadRequest('Rentang cuti terlalu panjang');
  if (hitungKalender) return tanggal.length;
  const [libur, jadwal, param] = await Promise.all([
    query('SELECT DATE_FORMAT(tanggal, "%Y-%m-%d") AS t FROM sdm_hari_libur WHERE tanggal BETWEEN ? AND ?', [mulai, selesai], conn),
    query(
      `SELECT DATE_FORMAT(j.tanggal, "%Y-%m-%d") AS t, MAX(s.is_libur = 0) AS kerja FROM sdm_jadwal j JOIN sdm_shift s ON s.id = j.shift_id
        WHERE j.pegawai_id = ? AND j.tanggal BETWEEN ? AND ? GROUP BY j.tanggal`,
      [pegawaiId, mulai, selesai],
      conn,
    ),
    getParam(conn),
  ]);
  const setLibur = new Set(libur.map((l) => l.t));
  const peta = new Map(jadwal.map((j) => [j.t, Number(j.kerja) === 1]));
  const enam = Number(param.HARI_KERJA_SEMINGGU) === 6;
  let n = 0;
  for (const t of tanggal) {
    if (peta.has(t)) {
      if (peta.get(t)) n++;
      continue;
    }
    const dow = toDate(t).getDay(); // 0 = Minggu
    const hariKerja = dow !== 0 && (enam || dow !== 6);
    if (hariKerja && !setLibur.has(t)) n++;
  }
  return n;
}

/** Masa kerja dalam bulan pada tanggal tertentu. */
export function masaKerjaBulan(tanggalMasuk, pada) {
  const a = toDate(tanggalMasuk);
  const b = toDate(pada);
  let m = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) m -= 1;
  return m;
}
