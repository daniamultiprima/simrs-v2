/**
 * PENDING & DISPUTE KLAIM JKN TERSTRUKTUR (ANALISIS-GAP-2026-NOV N2-01, migrasi 671).
 *
 * Setiap hasil verifikasi BPJS berstatus PENDING/DISPUTE membuka satu KASUS SENGKETA:
 *
 *   TERBUKA ──jawab──▶ DIJAWAB ──(verifikasi ulang)──▶ SELESAI (hasil LAYAK / TIDAK_LAYAK)
 *      │                  │
 *      └──eskalasi (DISPUTE)──▶ ESKALASI ──hasil TKMKB──▶ SELESAI
 *   Hasil verifikasi PENDING/DISPUTE baru menutup kasus lama (DITUTUP, hasil PENDING_ULANG bila pending lagi).
 *
 *  - kategori alasan (koding, bukti layanan, indikasi medis, episode berulang, administrasi, tarif, obat/alkes)
 *    → rekap penyebab pending untuk perbaikan hulu;
 *  - tenggat tanggapan = tanggal terima + SLA (pengaturan klaim_lanjut.sla — BUKAN angka regulasi;
 *    sesuaikan dengan PKS/juknis verifikasi yang berlaku);
 *  - jawaban + lampiran bukti (tabel `lampiran`, entitas 'klaim_sengketa', lewat core/files.js);
 *  - DISPUTE dapat dieskalasi ke TKMKB (Tim Kendali Mutu & Kendali Biaya); hasilnya dicatat sebagai
 *    verifikasi akhir klaim (lihat sengketa.routes.js).
 * Modul ini TIDAK mengimpor klaim.service (dipanggil olehnya di dalam transaksi yang sama).
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { getPengaturanLanjut, hariLibur, tambahHari, tambahHariKerja } from './pengaturan-lanjut.js';

export const KATEGORI_SENGKETA = {
  KODING: 'Koding diagnosis / prosedur',
  BUKTI_LAYANAN: 'Bukti pelayanan / berkas pendukung',
  INDIKASI_MEDIS: 'Indikasi medis / kesesuaian tindakan',
  EPISODE_BERULANG: 'Episode berulang (readmisi / fragmentasi)',
  ADMINISTRASI: 'Administrasi (SEP, identitas, tanggal)',
  TARIF: 'Tarif / kelas rawat / naik kelas',
  OBAT_ALKES: 'Obat & alkes (FORNAS, top-up)',
  LAINNYA: 'Lainnya',
};
export const STATUS_SENGKETA = ['TERBUKA', 'DIJAWAB', 'ESKALASI', 'SELESAI', 'DITUTUP'];
export const STATUS_TERBUKA = ['TERBUKA', 'DIJAWAB', 'ESKALASI'];

/** Kenali kategori dari kode atau label (impor). */
export function kenaliKategori(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const up = s.toUpperCase().replace(/[\s/-]+/g, '_');
  if (Object.hasOwn(KATEGORI_SENGKETA, up)) return up;
  const low = s.toLowerCase();
  const cocok = Object.entries(KATEGORI_SENGKETA).find(([, label]) => label.toLowerCase() === low || label.toLowerCase().startsWith(low));
  return cocok ? cocok[0] : null;
}

/** Tenggat tanggapan dari tanggal terima (SLA pengaturan). */
export async function hitungTenggat(jenis, tglTerima, conn) {
  const { sla } = await getPengaturanLanjut(conn);
  const n = Math.max(0, Number(jenis === 'DISPUTE' ? sla.dispute_hari : sla.pending_hari) || 0);
  if (sla.jenis_hari === 'KERJA') return tambahHariKerja(tglTerima, n, await hariLibur(tglTerima, tambahHari(tglTerima, n * 2 + 30)));
  return tambahHari(tglTerima, n);
}

async function catatRiwayat(conn, sengketaId, aksi, catatan, userId) {
  await query('INSERT INTO klaim_sengketa_riwayat (sengketa_id, aksi, catatan, pengguna_id) VALUES (?, ?, ?, ?)', [sengketaId, aksi, catatan ? String(catatan).slice(0, 1000) : null, userId ?? null], conn);
}

/**
 * Dipanggil klaim.service setiap hasil verifikasi diterapkan (di dalam transaksi klaim yang sama).
 * @param {object} kk baris klaim terkunci
 */
export async function catatSengketaVerifikasi(conn, kk, { status, kategori, alasan, tanggal, sumber }, userId) {
  const terbuka = await query(`SELECT id, jenis, status FROM klaim_sengketa WHERE klaim_id = ? AND status IN (?) FOR UPDATE`, [kk.id, STATUS_TERBUKA], conn);
  if (['PENDING', 'DISPUTE'].includes(status)) {
    for (const s of terbuka) {
      await query("UPDATE klaim_sengketa SET status = 'DITUTUP', hasil = ?, selesai_at = NOW() WHERE id = ?", [status === 'PENDING' ? 'PENDING_ULANG' : null, s.id], conn);
      await catatRiwayat(conn, s.id, 'TUTUP', `Ditutup: hasil verifikasi berikutnya ${status}`, userId);
    }
    const tgl = tanggal ?? formatDate();
    const tenggat = await hitungTenggat(status, tgl, conn);
    const r = await query(
      'INSERT INTO klaim_sengketa (klaim_id, kunjungan_id, jenis, kategori, alasan, sumber, tgl_terima, tenggat, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [kk.id, kk.kunjungan_id, status, kategori ?? 'LAINNYA', alasan ?? null, sumber ?? 'MANUAL', tgl, tenggat, userId ?? null],
      conn,
    );
    await catatRiwayat(conn, r.insertId, 'BUAT', `${status} — ${KATEGORI_SENGKETA[kategori ?? 'LAINNYA']}${alasan ? `: ${alasan}` : ''} (tenggat ${tenggat})`, userId);
    return r.insertId;
  }
  if (['LAYAK', 'TIDAK_LAYAK'].includes(status)) {
    for (const s of terbuka) {
      await query(
        `UPDATE klaim_sengketa SET status = 'SELESAI', hasil = ?, selesai_at = NOW(),
                tkmkb_hasil = IF(status = 'ESKALASI' AND tkmkb_hasil IS NULL, ?, tkmkb_hasil), tkmkb_hasil_tgl = IF(status = 'ESKALASI' AND tkmkb_hasil_tgl IS NULL, ?, tkmkb_hasil_tgl)
          WHERE id = ?`,
        [status, status, tanggal ?? formatDate(), s.id],
        conn,
      );
      await catatRiwayat(conn, s.id, 'TUTUP', `Selesai: klaim ${status === 'LAYAK' ? 'layak' : 'tidak layak'}`, userId);
    }
  }
  return null;
}

/** Klaim PENDING dikirim ulang → kasus pending yang masih TERBUKA dianggap dijawab. */
export async function tandaiSengketaDijawab(conn, klaimId, userId) {
  const rows = await query("SELECT id FROM klaim_sengketa WHERE klaim_id = ? AND jenis = 'PENDING' AND status = 'TERBUKA' FOR UPDATE", [klaimId], conn);
  for (const s of rows) {
    await query("UPDATE klaim_sengketa SET status = 'DIJAWAB', tgl_jawab = CURDATE(), dijawab_by = ?, jawaban = COALESCE(jawaban, 'Klaim diperbaiki dan dikirim ulang') WHERE id = ?", [userId, s.id], conn);
    await catatRiwayat(conn, s.id, 'JAWAB', 'Klaim dikirim ulang ke BPJS', userId);
  }
}

// =============================================================================
// Worklist & detail
// =============================================================================
const SELECT = `
  SELECT s.*, kl.status AS status_klaim, kl.no_sep, kl.tarif_klaim, kl.tarif_rs, k.no_registrasi, k.jenis AS jenis_rawat, k.waktu_selesai,
         p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama, pic.nama AS pic_nama,
         IF(s.status IN ('TERBUKA','DIJAWAB','ESKALASI'), DATEDIFF(s.tenggat, CURDATE()), NULL) AS sisa_hari,
         (s.status = 'TERBUKA' AND s.tenggat < CURDATE()) AS terlambat
    FROM klaim_sengketa s JOIN klaim kl ON kl.id = s.klaim_id JOIN kunjungan k ON k.id = s.kunjungan_id
    JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id LEFT JOIN pengguna pic ON pic.id = s.pic_id`;

export async function daftar({ status, jenis, kategori, terlambat, q, dari, sampai, page = 1, limit = 50 }) {
  const where = [];
  const params = [];
  if (status === 'AKTIF') where.push("s.status IN ('TERBUKA','DIJAWAB','ESKALASI')");
  else if (status) {
    where.push('s.status = ?');
    params.push(status);
  }
  if (jenis) {
    where.push('s.jenis = ?');
    params.push(jenis);
  }
  if (kategori) {
    where.push('s.kategori = ?');
    params.push(kategori);
  }
  if (terlambat) where.push("s.status = 'TERBUKA' AND s.tenggat < CURDATE()");
  if (dari) {
    where.push('s.tgl_terima >= ?');
    params.push(dari);
  }
  if (sampai) {
    where.push('s.tgl_terima <= ?');
    params.push(sampai);
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR kl.no_sep LIKE ? OR k.no_registrasi LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  const off = (Math.max(1, Number(page) || 1) - 1) * lim;
  const dasar = 'FROM klaim_sengketa s JOIN klaim kl ON kl.id = s.klaim_id JOIN kunjungan k ON k.id = s.kunjungan_id JOIN pasien p ON p.id = k.pasien_id';
  const [rows, count, perKategori, perStatus] = await Promise.all([
    query(`${SELECT} ${w} ORDER BY (s.status IN ('TERBUKA','DIJAWAB','ESKALASI')) DESC, s.tenggat, s.id DESC LIMIT ? OFFSET ?`, [...params, lim, off]),
    queryOne(`SELECT COUNT(*) AS total ${dasar} ${w}`, params),
    query(`SELECT s.kategori, s.jenis, COUNT(*) AS n, SUM(COALESCE(kl.tarif_klaim, 0)) AS nilai ${dasar} ${w} GROUP BY s.kategori, s.jenis`, params),
    query(`SELECT s.status, COUNT(*) AS n, SUM(s.status = 'TERBUKA' AND s.tenggat < CURDATE()) AS terlambat ${dasar} ${w} GROUP BY s.status`, params),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, terlambat: Boolean(Number(r.terlambat)), sisa_hari: r.sisa_hari == null ? null : Number(r.sisa_hari) })),
    meta: { page: Number(page) || 1, limit: lim, total: count.total, totalPages: Math.max(1, Math.ceil(count.total / lim)) },
    rekap: { kategori: perKategori.map((r) => ({ ...r, n: Number(r.n), nilai: Number(r.nilai ?? 0) })), status: perStatus.map((r) => ({ status: r.status, n: Number(r.n), terlambat: Number(r.terlambat ?? 0) })) },
  };
}

export async function ambil(id, conn) {
  const s = await queryOne(`${SELECT} WHERE s.id = ?`, [id], conn);
  if (!s) throw NotFound('Kasus pending/dispute');
  return { ...s, terlambat: Boolean(Number(s.terlambat)), sisa_hari: s.sisa_hari == null ? null : Number(s.sisa_hari) };
}

export async function detail(id) {
  const s = await ambil(id);
  const [riwayat, lampiran] = await Promise.all([
    query('SELECT r.*, u.nama AS pengguna_nama FROM klaim_sengketa_riwayat r LEFT JOIN pengguna u ON u.id = r.pengguna_id WHERE r.sengketa_id = ? ORDER BY r.id', [id]),
    query("SELECT l.id, l.nama_asli, l.mime, l.ukuran, l.keterangan, l.created_at, u.nama AS pengunggah FROM lampiran l LEFT JOIN pengguna u ON u.id = l.created_by WHERE l.entitas = 'klaim_sengketa' AND l.entitas_id = ? AND l.deleted_at IS NULL ORDER BY l.id", [id]),
  ]);
  return { ...s, riwayat, lampiran };
}

/** Kasus per klaim (panel di detail klaim). */
export async function perKunjungan(kunjunganId) {
  return query(`${SELECT} WHERE s.kunjungan_id = ? ORDER BY s.id DESC`, [kunjunganId]);
}

async function kunci(conn, id) {
  const s = await queryOne('SELECT * FROM klaim_sengketa WHERE id = ? FOR UPDATE', [id], conn);
  if (!s) throw NotFound('Kasus pending/dispute');
  return s;
}
const assertTerbuka = (s) => {
  if (!STATUS_TERBUKA.includes(s.status)) throw Conflict(`Kasus sudah ${s.status === 'SELESAI' ? 'selesai' : 'ditutup'} — tidak bisa diubah`);
};

export async function ubah(conn, id, d, userId) {
  const s = await kunci(conn, id);
  assertTerbuka(s);
  const tglTerima = String(s.tgl_terima).slice(0, 10);
  if (d.tenggat && d.tenggat < tglTerima) throw BadRequest(`Tenggat tidak boleh sebelum tanggal terima (${tglTerima})`);
  if (d.pic_id) {
    const u = await queryOne('SELECT id FROM pengguna WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [d.pic_id], conn);
    if (!u) throw BadRequest('Penanggung jawab tidak ditemukan / nonaktif');
  }
  const kolom = Object.entries(d).filter(([k, v]) => v !== undefined && ['kategori', 'pic_id', 'tenggat', 'alasan'].includes(k));
  if (!kolom.length) throw BadRequest('Tidak ada perubahan');
  await query(`UPDATE klaim_sengketa SET ${kolom.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kolom.map(([, v]) => v), id], conn);
  await catatRiwayat(conn, id, 'UBAH', kolom.map(([k, v]) => `${k}: ${k === 'kategori' ? KATEGORI_SENGKETA[v] : v ?? '-'}`).join('; '), userId);
}

export async function jawab(conn, id, { jawaban, tgl_jawab }, userId) {
  const s = await kunci(conn, id);
  if (!['TERBUKA', 'DIJAWAB'].includes(s.status)) throw Conflict(s.status === 'ESKALASI' ? 'Kasus sudah dieskalasi ke TKMKB — catat hasil TKMKB' : 'Kasus sudah selesai/ditutup');
  const tgl = tgl_jawab ?? formatDate();
  if (tgl > formatDate()) throw BadRequest('Tanggal jawaban tidak boleh melebihi hari ini');
  if (tgl < String(s.tgl_terima).slice(0, 10)) throw BadRequest('Tanggal jawaban tidak boleh sebelum tanggal terima');
  await query("UPDATE klaim_sengketa SET status = 'DIJAWAB', jawaban = ?, tgl_jawab = ?, dijawab_by = ? WHERE id = ?", [jawaban, tgl, userId, id], conn);
  await catatRiwayat(conn, id, 'JAWAB', `${tgl > String(s.tenggat).slice(0, 10) ? '[MELEWATI TENGGAT] ' : ''}${jawaban}`, userId);
}

export async function eskalasi(conn, id, { tanggal, catatan }, userId) {
  const s = await kunci(conn, id);
  if (s.jenis !== 'DISPUTE') throw Conflict('Eskalasi TKMKB hanya untuk kasus DISPUTE');
  if (!['TERBUKA', 'DIJAWAB'].includes(s.status)) throw Conflict(`Kasus berstatus ${s.status} — tidak bisa dieskalasi`);
  const tgl = tanggal ?? formatDate();
  if (tgl > formatDate()) throw BadRequest('Tanggal eskalasi tidak boleh melebihi hari ini');
  if (tgl < String(s.tgl_terima).slice(0, 10)) throw BadRequest('Tanggal eskalasi tidak boleh sebelum tanggal terima');
  await query("UPDATE klaim_sengketa SET status = 'ESKALASI', tkmkb_tgl = ?, tkmkb_catatan = ? WHERE id = ?", [tgl, catatan, id], conn);
  await catatRiwayat(conn, id, 'ESKALASI', `Dieskalasi ke TKMKB (${tgl}): ${catatan}`, userId);
}

/** Simpan catatan hasil TKMKB sebelum verifikasi akhir klaim diterapkan (lihat routes). */
export async function catatHasilTkmkb(conn, id, { hasil, tanggal, catatan }, userId) {
  const s = await kunci(conn, id);
  if (s.status !== 'ESKALASI') throw Conflict('Hasil TKMKB hanya untuk kasus yang sudah dieskalasi');
  if (tanggal > formatDate()) throw BadRequest('Tanggal hasil TKMKB tidak boleh melebihi hari ini');
  if (s.tkmkb_tgl && tanggal < String(s.tkmkb_tgl).slice(0, 10)) throw BadRequest('Tanggal hasil TKMKB tidak boleh sebelum tanggal eskalasi');
  await query('UPDATE klaim_sengketa SET tkmkb_hasil = ?, tkmkb_hasil_tgl = ?, tkmkb_catatan = CONCAT_WS(?, tkmkb_catatan, ?) WHERE id = ?', [hasil, tanggal, '\nHasil: ', catatan ?? null, id], conn);
  await catatRiwayat(conn, id, 'HASIL_TKMKB', `TKMKB: ${hasil === 'LAYAK' ? 'layak' : 'tidak layak'}${catatan ? ` — ${catatan}` : ''}`, userId);
  return s;
}

export async function catatLampiran(conn, id, lampiran, userId) {
  await catatRiwayat(conn, id, 'LAMPIRAN', `Lampiran ditambahkan: ${lampiran.nama_asli}`, userId);
}

export async function hapusLampiran(conn, id, lampiranId, userId) {
  const s = await kunci(conn, id);
  assertTerbuka(s);
  const l = await queryOne("SELECT id, nama_asli FROM lampiran WHERE id = ? AND entitas = 'klaim_sengketa' AND entitas_id = ? AND deleted_at IS NULL", [lampiranId, id], conn);
  if (!l) throw NotFound('Lampiran');
  await query('UPDATE lampiran SET deleted_at = NOW() WHERE id = ?', [lampiranId], conn);
  await catatRiwayat(conn, id, 'HAPUS_LAMPIRAN', `Lampiran dihapus: ${l.nama_asli}`, userId);
}

export { kunci as kunciSengketa, assertTerbuka };
