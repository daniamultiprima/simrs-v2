/**
 * KASUS KECELAKAAN (KLL / KECELAKAAN KERJA) — N2-03 (data LP polisi & GL Jasa Raharja) & N2-04
 * (kecelakaan kerja BPJS Ketenagakerjaan PLKK, Taspen, Asabri).
 *
 * Satu kasus = satu kejadian; dapat dipakai beberapa kunjungan (IGD → rawat inap → kontrol) lewat
 * urutan penjamin kunjungan (kunjungan_penjamin_cob.kasus_id).
 *
 *  - KLL     : No. laporan polisi (LP), instansi, No. GL Jasa Raharja (JR Care).
 *  - KK      : program (BPJS TK / Taspen / Asabri), perusahaan/instansi, KPJ/NIP/NRP, laporan
 *              kecelakaan kerja tahap I, surat jaminan; TENGGAT KLAIM bawaan 12 bulan sejak kejadian
 *              (dapat diubah) + pengingat (daftar "jatuh tempo ≤ N hari" & "lewat tenggat").
 *  - KLL_KK  : keduanya (kecelakaan lalu lintas dalam hubungan kerja).
 *
 * Asumsi (dicatat di laporan): format nomor KPJ/LP/GL tidak divalidasi ketat karena tidak ada
 * spesifikasi resmi yang terbuka; integrasi e-PLKK / JR Care host-to-host belum tersedia → data dicatat
 * manual dan surat jaminan diunggah sebagai lampiran (entitas lampiran 'penjaminan_kasus').
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { likeParam, pageMeta, parsePaging } from '../../core/http.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';

/** Tenggat klaim bawaan kecelakaan kerja (bulan sejak kejadian). */
export const TENGGAT_KK_BULAN = 12;

export const KOLOM_KASUS = [
  'jenis', 'tanggal_kejadian', 'lokasi', 'kronologi', 'no_lp', 'tanggal_lp', 'instansi_polisi', 'no_gl_jr', 'tanggal_gl_jr',
  'program_kk', 'nama_perusahaan', 'alamat_perusahaan', 'no_kepesertaan', 'no_laporan_tahap1', 'tanggal_laporan_tahap1',
  'no_surat_jaminan', 'tanggal_surat_jaminan', 'tenggat_klaim', 'status', 'catatan',
];

/** Tambah N bulan pada tanggal YYYY-MM-DD (akhir bulan dipotong: 31 Jan + 1 bln → 28/29 Feb). */
export function tambahBulan(tanggal, n) {
  const [y, m, d] = String(tanggal).slice(0, 10).split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const akhir = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, akhir));
  return target.toISOString().slice(0, 10);
}

const adaKK = (jenis) => jenis === 'KK' || jenis === 'KLL_KK';
const adaKLL = (jenis) => jenis === 'KLL' || jenis === 'KLL_KK';

const SELECT = `
  SELECT ks.*, p.no_rm, p.nama AS pasien_nama, k.no_registrasi,
         DATEDIFF(ks.tenggat_klaim, CURDATE()) AS sisa_hari,
         (SELECT COUNT(*) FROM kunjungan_penjamin_cob c WHERE c.kasus_id = ks.id) AS jumlah_kunjungan
    FROM penjaminan_kasus ks
    JOIN pasien p ON p.id = ks.pasien_id
    LEFT JOIN kunjungan k ON k.id = ks.kunjungan_id`;

export async function list(q) {
  const paging = parsePaging(q, { sortable: { kejadian: 'ks.tanggal_kejadian', tenggat: 'ks.tenggat_klaim' }, defaultSort: 'ks.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (q.jenis && ['KLL', 'KK', 'KLL_KK'].includes(String(q.jenis))) {
    where.push('ks.jenis = ?');
    params.push(String(q.jenis));
  }
  if (q.status && ['AKTIF', 'KLAIM_DIAJUKAN', 'SELESAI', 'DITOLAK', 'BATAL'].includes(String(q.status))) {
    where.push('ks.status = ?');
    params.push(String(q.status));
  }
  if (q.pasien_id) {
    where.push('ks.pasien_id = ?');
    params.push(Number(q.pasien_id));
  }
  // Pengingat: tenggat klaim ≤ N hari lagi (termasuk yang sudah lewat) untuk kasus yang masih berjalan.
  if (q.jatuh_tempo !== undefined && q.jatuh_tempo !== '') {
    const n = Math.min(366, Math.max(0, Number(q.jatuh_tempo) || 0));
    where.push("ks.status IN ('AKTIF','KLAIM_DIAJUKAN') AND ks.tenggat_klaim IS NOT NULL AND ks.tenggat_klaim <= DATE_ADD(CURDATE(), INTERVAL ? DAY)");
    params.push(n);
  }
  if (paging.search) {
    const s = likeParam(paging.search);
    where.push('(ks.no_kasus LIKE ? OR p.no_rm LIKE ? OR p.nama LIKE ? OR ks.no_lp LIKE ? OR ks.no_kepesertaan LIKE ? OR ks.nama_perusahaan LIKE ?)');
    params.push(s, s, likeParam(paging.search.toUpperCase()), s, s, s);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM penjaminan_kasus ks JOIN pasien p ON p.id = ks.pasien_id ${w}`, params),
  ]);
  return { rows, meta: pageMeta(paging, count.total) };
}

/** Ringkasan pengingat tenggat (kasus berjalan). */
export async function ringkasan() {
  const r = await queryOne(
    `SELECT SUM(status IN ('AKTIF','KLAIM_DIAJUKAN')) AS berjalan,
            SUM(status IN ('AKTIF','KLAIM_DIAJUKAN') AND tenggat_klaim < CURDATE()) AS lewat,
            SUM(status IN ('AKTIF','KLAIM_DIAJUKAN') AND tenggat_klaim BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 30 DAY)) AS segera
       FROM penjaminan_kasus`,
  );
  return { berjalan: Number(r.berjalan ?? 0), lewat_tenggat: Number(r.lewat ?? 0), tenggat_30_hari: Number(r.segera ?? 0) };
}

export async function get(id, conn) {
  const r = await queryOne(`${SELECT} WHERE ks.id = ?`, [id], conn);
  if (!r) throw NotFound('Kasus');
  return r;
}

/** Validasi bisnis gabungan (nilai lama + baru). */
async function validasi(conn, d, { lama } = {}) {
  const err = {};
  const hariIni = formatDate();
  if (d.tanggal_kejadian > hariIni) err.tanggal_kejadian = 'Tanggal kejadian tidak boleh melebihi hari ini';
  if (adaKK(d.jenis)) {
    if (!d.program_kk) err.program_kk = 'Program jaminan kecelakaan kerja wajib dipilih';
    if (!d.nama_perusahaan) err.nama_perusahaan = 'Nama perusahaan / instansi wajib diisi';
  }
  for (const f of ['tanggal_lp', 'tanggal_gl_jr', 'tanggal_laporan_tahap1', 'tanggal_surat_jaminan']) {
    if (d[f] && d[f] < d.tanggal_kejadian) err[f] = 'Tanggal tidak boleh sebelum tanggal kejadian';
    if (d[f] && d[f] > hariIni) err[f] = 'Tanggal tidak boleh melebihi hari ini';
  }
  if (d.tenggat_klaim && d.tenggat_klaim < d.tanggal_kejadian) err.tenggat_klaim = 'Tenggat klaim tidak boleh sebelum tanggal kejadian';
  if (Object.keys(err).length) throw ValidationError(err);

  if (!lama || d.pasien_id !== lama.pasien_id) {
    const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [d.pasien_id], conn);
    if (!p) throw ValidationError({ pasien_id: 'Pasien tidak ditemukan' });
  }
  if (d.kunjungan_id) {
    const k = await queryOne('SELECT id, pasien_id, waktu_daftar, status FROM kunjungan WHERE id = ?', [d.kunjungan_id], conn);
    if (!k) throw ValidationError({ kunjungan_id: 'Kunjungan tidak ditemukan' });
    if (Number(k.pasien_id) !== Number(d.pasien_id)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien ini' });
    if (String(k.waktu_daftar).slice(0, 10) < d.tanggal_kejadian) throw ValidationError({ tanggal_kejadian: 'Tanggal kejadian tidak boleh setelah tanggal kunjungan' });
  }
}

/** Normalisasi isian: kolom yang tidak relevan untuk jenis kasus dikosongkan, tenggat bawaan diisi. */
function normal(d, { tenggatDikirim }) {
  const out = { ...d };
  if (!adaKLL(out.jenis)) for (const f of ['no_lp', 'tanggal_lp', 'instansi_polisi', 'no_gl_jr', 'tanggal_gl_jr']) out[f] = null;
  if (!adaKK(out.jenis)) {
    for (const f of ['program_kk', 'nama_perusahaan', 'alamat_perusahaan', 'no_kepesertaan', 'no_laporan_tahap1', 'tanggal_laporan_tahap1', 'no_surat_jaminan', 'tanggal_surat_jaminan']) out[f] = null;
  }
  if (!tenggatDikirim) out.tenggat_klaim = adaKK(out.jenis) ? tambahBulan(out.tanggal_kejadian, TENGGAT_KK_BULAN) : out.tenggat_klaim ?? null;
  return out;
}

export async function create(b, userId) {
  return transaction(async (conn) => {
    const d = normal({ status: 'AKTIF', ...b }, { tenggatDikirim: b.tenggat_klaim !== undefined && b.tenggat_klaim !== null });
    await validasi(conn, d);
    const no = await nextDailyNo(conn, 'KSJ');
    const cols = ['no_kasus', 'pasien_id', 'kunjungan_id', ...KOLOM_KASUS, 'created_by', 'updated_by'];
    const vals = [no, d.pasien_id, d.kunjungan_id ?? null, ...KOLOM_KASUS.map((c) => d[c] ?? null), userId, userId];
    const r = await query(`INSERT INTO penjaminan_kasus (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, vals, conn);
    return get(r.insertId, conn);
  });
}

export async function update(id, b, userId) {
  return transaction(async (conn) => {
    const lama = await queryOne('SELECT * FROM penjaminan_kasus WHERE id = ? FOR UPDATE', [id], conn);
    if (!lama) throw NotFound('Kasus');
    // Kasus BATAL hanya boleh diubah bila sekaligus diaktifkan kembali (salah batal).
    if (lama.status === 'BATAL' && (b.status === undefined || b.status === 'BATAL')) {
      throw Conflict('Kasus yang dibatalkan tidak dapat diubah — aktifkan kembali dengan mengubah statusnya');
    }
    if (b.pasien_id !== undefined && Number(b.pasien_id) !== Number(lama.pasien_id)) {
      const dipakai = await queryOne('SELECT COUNT(*) AS n FROM kunjungan_penjamin_cob WHERE kasus_id = ?', [id], conn);
      if (Number(dipakai.n)) throw Conflict('Pasien kasus tidak bisa diganti — kasus sudah dipakai pada urutan penjamin kunjungan');
    }
    const asli = Object.fromEntries(['pasien_id', 'kunjungan_id', ...KOLOM_KASUS].map((c) => [c, c.startsWith('tanggal') || c === 'tenggat_klaim' ? (lama[c] ? String(lama[c]).slice(0, 10) : null) : lama[c]]));
    const gabung = { ...asli, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
    // Tenggat bawaan dihitung ulang bila tanggal kejadian / jenis berubah dan tenggat tidak dikirim.
    const pemicu = (b.tanggal_kejadian !== undefined && b.tanggal_kejadian !== asli.tanggal_kejadian) || (b.jenis !== undefined && b.jenis !== asli.jenis);
    const d = normal(gabung, { tenggatDikirim: b.tenggat_klaim !== undefined || !pemicu });
    await validasi(conn, d, { lama: asli });
    const cols = ['pasien_id', 'kunjungan_id', ...KOLOM_KASUS];
    await query(`UPDATE penjaminan_kasus SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...cols.map((c) => d[c] ?? null), userId, id], conn);
    return { sebelum: asli, sesudah: await get(id, conn) };
  });
}

/** Opsi kasus berjalan milik pasien (untuk urutan penjamin kunjungan). */
export async function opsiPasien(pasienId) {
  if (!pasienId) throw BadRequest('pasien_id wajib');
  return query(
    `SELECT id AS value, CONCAT(no_kasus, ' · ', jenis, ' · ', DATE_FORMAT(tanggal_kejadian, '%d-%m-%Y')) AS label, jenis, tanggal_kejadian, status
       FROM penjaminan_kasus WHERE pasien_id = ? AND status IN ('AKTIF','KLAIM_DIAJUKAN') ORDER BY tanggal_kejadian DESC LIMIT 50`,
    [pasienId],
  );
}
