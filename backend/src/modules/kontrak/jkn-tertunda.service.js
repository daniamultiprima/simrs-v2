/**
 * PESERTA JKN NONAKTIF SEMENTARA — "JKN tertunda (reaktivasi)" (N1-09).
 *
 * Dasar: SE Dirjen Pelayanan Kesehatan HK.02.02/D/539/2026 — RS TIDAK BOLEH menolak pasien yang
 * kepesertaan JKN-nya dinonaktifkan sementara; layanan sesuai indikasi medis tetap diberikan, paling
 * lama 3 bulan sejak BPJS menyatakan nonaktif sementara; administrasi & klaim tetap dijalankan sesuai
 * mekanisme (koordinasi BPJS & Dinkes).
 *
 * Alur:
 *   1. Catat (MENUNGGU) — dari kunjungan; batas_layanan = tanggal nonaktif + 3 bulan.
 *      Tagihan kunjungan TIDAK difinalkan (kasir ditolak 409 JKN_TERTUNDA kecuali dengan alasan) agar
 *      pasien tidak ditagih selama menunggu reaktivasi.
 *   2. Terbitkan surat keterangan membutuhkan pelayanan kesehatan untuk Dinas Sosial (nomor SKJ-…,
 *      cetak /cetak/surat-jkn-tertunda/[id]) — dasar usulan reaktivasi peserta PBI.
 *   3. Aktif kembali → AKTIF_KEMBALI (tanggal aktif) → KONVERSI: penjamin kunjungan diganti ke BPJS
 *      lewat jalur "Ubah Penjamin" yang sudah ada (kunjungan.service.ubah → riwayat penjamin beraudit,
 *      harga obat dihitung ulang) lalu SEP diajukan dengan PENGAJUAN PENJAMINAN BACKDATE (VClaim
 *      /Sep/pengajuanSEP, jnsPengajuan = 1) — data siap kirim dikembalikan ke layar.
 *   4. Tidak aktif s.d. batas / batal → TIDAK_AKTIF / BATAL (alasan wajib); kunjungan mengikuti
 *      penjamin yang tercatat (umum / jaminan pemda) — keputusan petugas.
 *
 * Asumsi (dicatat di laporan): teks lengkap SE 539/2026 tidak tersedia publik — mekanisme surat
 * Dinsos & SEP backdate mengikuti praktik reaktivasi PBI JK & VClaim yang berlaku; tidak ada
 * endpoint BPJS khusus "nonaktif sementara" sehingga status diambil dari cek peserta VClaim (opsional).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { likeParam, pageMeta, parsePaging } from '../../core/http.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { tambahBulan } from './kasus.service.js';
import { ubah as ubahKunjungan } from '../kunjungan/kunjungan.service.js';
import { resolveNoKartu } from '../bpjs/peserta.js';

/** Masa larangan penolakan (bulan) — SE 539/2026. */
export const MASA_BULAN = 3;

const SELECT = `
  SELECT j.*, p.no_rm, p.nama AS pasien_nama, p.nik, p.tanggal_lahir, p.jenis_kelamin, p.alamat,
         k.no_registrasi, k.jenis AS kunjungan_jenis, k.waktu_daftar, k.status AS kunjungan_status, k.no_sep,
         u.nama AS unit_nama, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
         DATEDIFF(j.batas_layanan, CURDATE()) AS sisa_hari,
         (SELECT t.status FROM tagihan t WHERE t.kunjungan_id = j.kunjungan_id) AS tagihan_status,
         (SELECT t.total FROM tagihan t WHERE t.kunjungan_id = j.kunjungan_id) AS tagihan_total
    FROM jkn_tertunda j
    JOIN pasien p ON p.id = j.pasien_id
    JOIN kunjungan k ON k.id = j.kunjungan_id
    LEFT JOIN unit u ON u.id = k.unit_id
    JOIN penjamin pj ON pj.id = k.penjamin_id`;

export async function list(q) {
  const paging = parsePaging(q, { sortable: { batas: 'j.batas_layanan', dibuat: 'j.created_at' }, defaultSort: 'j.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (q.status) {
    const st = String(q.status).split(',').filter((s) => ['MENUNGGU', 'AKTIF_KEMBALI', 'DIKONVERSI', 'TIDAK_AKTIF', 'BATAL'].includes(s));
    if (st.length) {
      where.push('j.status IN (?)');
      params.push(st);
    }
  }
  if (q.dari && /^\d{4}-\d{2}-\d{2}$/.test(String(q.dari))) {
    where.push('k.waktu_daftar >= ?');
    params.push(String(q.dari));
  }
  if (q.sampai && /^\d{4}-\d{2}-\d{2}$/.test(String(q.sampai))) {
    where.push('k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(String(q.sampai));
  }
  // Pengingat: batas 3 bulan ≤ N hari lagi (termasuk lewat) untuk kasus yang belum selesai.
  if (q.jatuh_tempo !== undefined && q.jatuh_tempo !== '') {
    where.push("j.status IN ('MENUNGGU','AKTIF_KEMBALI') AND j.batas_layanan <= DATE_ADD(CURDATE(), INTERVAL ? DAY)");
    params.push(Math.min(366, Math.max(0, Number(q.jatuh_tempo) || 0)));
  }
  if (paging.search) {
    const s = likeParam(paging.search);
    where.push('(p.no_rm LIKE ? OR p.nama LIKE ? OR j.no_kartu LIKE ? OR k.no_registrasi LIKE ? OR j.surat_no LIKE ?)');
    params.push(s, likeParam(paging.search.toUpperCase()), s, s, s);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM jkn_tertunda j JOIN pasien p ON p.id = j.pasien_id JOIN kunjungan k ON k.id = j.kunjungan_id ${w}`, params),
  ]);
  return { rows, meta: pageMeta(paging, count.total) };
}

/** Ringkasan pengingat batas 3 bulan. */
export async function ringkasan() {
  const r = await queryOne(
    `SELECT SUM(status = 'MENUNGGU') AS menunggu, SUM(status = 'AKTIF_KEMBALI') AS aktif_kembali,
            SUM(status IN ('MENUNGGU','AKTIF_KEMBALI') AND batas_layanan < CURDATE()) AS lewat,
            SUM(status IN ('MENUNGGU','AKTIF_KEMBALI') AND batas_layanan BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 14 DAY)) AS segera
       FROM jkn_tertunda`,
  );
  return { menunggu: Number(r.menunggu ?? 0), aktif_kembali: Number(r.aktif_kembali ?? 0), lewat_batas: Number(r.lewat ?? 0), batas_14_hari: Number(r.segera ?? 0) };
}

export async function get(id, conn) {
  const r = await queryOne(`${SELECT} WHERE j.id = ?`, [id], conn);
  if (!r) throw NotFound('Data JKN tertunda');
  return r;
}

export async function byKunjungan(kunjunganId) {
  return (await queryOne(`${SELECT} WHERE j.kunjungan_id = ?`, [kunjunganId])) ?? null;
}

export async function create(b, userId) {
  // Peserta nonaktif sering hanya membawa KTP: No. kartu boleh diisi NIK (16 digit) → No. kartu via data pasien/VClaim
  // (di luar transaksi karena ada panggilan jaringan).
  if (b.no_kartu) {
    const k0 = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [b.kunjungan_id]);
    b.no_kartu = await resolveNoKartu(b.no_kartu, { pasienId: k0?.pasien_id ?? null, penggunaId: userId });
  }
  return transaction(async (conn) => {
    const k = await queryOne('SELECT id, pasien_id, status, waktu_daftar, no_kartu FROM kunjungan WHERE id = ? FOR UPDATE', [b.kunjungan_id], conn);
    if (!k) throw NotFound('Kunjungan');
    if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
    const ada = await queryOne('SELECT id, status FROM jkn_tertunda WHERE kunjungan_id = ?', [k.id], conn);
    if (ada) throw Conflict(`Kunjungan ini sudah tercatat sebagai JKN tertunda (status ${ada.status})`);
    const hariIni = formatDate();
    if (b.tanggal_nonaktif > hariIni) throw ValidationError({ tanggal_nonaktif: 'Tanggal nonaktif tidak boleh melebihi hari ini' });
    const batas = tambahBulan(b.tanggal_nonaktif, MASA_BULAN);
    const tglKunjungan = String(k.waktu_daftar).slice(0, 10);
    if (tglKunjungan > batas) {
      throw ValidationError({ tanggal_nonaktif: `Kunjungan (${tglKunjungan}) sudah melewati batas 3 bulan sejak nonaktif (${batas}) — ketentuan SE 539/2026 tidak berlaku` });
    }
    const p = await queryOne('SELECT no_bpjs FROM pasien WHERE id = ?', [k.pasien_id], conn);
    const noKartu = b.no_kartu ?? k.no_kartu ?? p?.no_bpjs ?? null;
    if (!noKartu || !/^\d{13}$/.test(String(noKartu))) throw ValidationError({ no_kartu: 'No. kartu JKN 13 digit wajib diisi' });
    const r = await query(
      `INSERT INTO jkn_tertunda (kunjungan_id, pasien_id, no_kartu, jenis_peserta, keterangan_status, tanggal_nonaktif, batas_layanan, dinsos_tujuan, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [k.id, k.pasien_id, String(noKartu), b.jenis_peserta ?? null, b.keterangan_status ?? null, b.tanggal_nonaktif, batas, b.dinsos_tujuan ?? null, b.catatan ?? null, userId],
      conn,
    );
    return get(r.insertId, conn);
  });
}

async function lock(conn, id) {
  const r = await queryOne('SELECT * FROM jkn_tertunda WHERE id = ? FOR UPDATE', [id], conn);
  if (!r) throw NotFound('Data JKN tertunda');
  return r;
}

/** Ubah data administrasi (dinas sosial tujuan, segmen, catatan) selama belum selesai. */
export async function update(id, b) {
  return transaction(async (conn) => {
    const r = await lock(conn, id);
    if (!['MENUNGGU', 'AKTIF_KEMBALI'].includes(r.status)) throw Conflict(`Data berstatus ${r.status} tidak dapat diubah`);
    const sets = [];
    const vals = [];
    for (const c of ['jenis_peserta', 'keterangan_status', 'dinsos_tujuan', 'catatan']) {
      if (b[c] !== undefined) {
        sets.push(`${c} = ?`);
        vals.push(b[c] ?? null);
      }
    }
    if (b.tanggal_nonaktif !== undefined && b.tanggal_nonaktif !== String(r.tanggal_nonaktif).slice(0, 10)) {
      if (b.tanggal_nonaktif > formatDate()) throw ValidationError({ tanggal_nonaktif: 'Tanggal nonaktif tidak boleh melebihi hari ini' });
      const batas = tambahBulan(b.tanggal_nonaktif, MASA_BULAN);
      const k = await queryOne('SELECT waktu_daftar FROM kunjungan WHERE id = ?', [r.kunjungan_id], conn);
      if (String(k.waktu_daftar).slice(0, 10) > batas) throw ValidationError({ tanggal_nonaktif: 'Kunjungan melewati batas 3 bulan dari tanggal nonaktif ini' });
      sets.push('tanggal_nonaktif = ?', 'batas_layanan = ?');
      vals.push(b.tanggal_nonaktif, batas);
    }
    if (sets.length) await query(`UPDATE jkn_tertunda SET ${sets.join(', ')} WHERE id = ?`, [...vals, id], conn);
    return get(id, conn);
  });
}

/** Terbitkan nomor surat keterangan untuk Dinas Sosial (idempoten: nomor lama dipakai ulang). */
export async function terbitkanSurat(id, { dinsos_tujuan: dinsos }, userId) {
  return transaction(async (conn) => {
    const r = await lock(conn, id);
    if (['BATAL', 'TIDAK_AKTIF'].includes(r.status)) throw Conflict(`Data berstatus ${r.status} — surat tidak dapat diterbitkan`);
    const tujuan = dinsos ?? r.dinsos_tujuan;
    if (!tujuan) throw ValidationError({ dinsos_tujuan: 'Dinas Sosial tujuan wajib diisi' });
    if (r.surat_no) {
      if (dinsos && dinsos !== r.dinsos_tujuan) await query('UPDATE jkn_tertunda SET dinsos_tujuan = ? WHERE id = ?', [dinsos, id], conn);
      return { ...(await get(id, conn)), baru: false };
    }
    const no = await nextDailyNo(conn, 'SKJ');
    await query('UPDATE jkn_tertunda SET surat_no = ?, surat_tanggal = CURDATE(), surat_oleh = ?, dinsos_tujuan = ? WHERE id = ?', [no, userId, tujuan, id], conn);
    return { ...(await get(id, conn)), baru: true };
  });
}

/** Data cetak surat (identitas pasien & RS diambil halaman cetak). */
export async function dataSurat(id) {
  const r = await get(id);
  if (!r.surat_no) throw Conflict('Surat belum diterbitkan — klik "Terbitkan surat" terlebih dahulu');
  const oleh = r.surat_oleh ? await queryOne('SELECT nama FROM pengguna WHERE id = ?', [r.surat_oleh]) : null;
  // Diagnosis kerja (indikasi medis kebutuhan layanan) — utama lebih dulu.
  const diagnosis = await query(
    `SELECT d.icd10_kode AS kode, COALESCE(i.nama, d.keterangan) AS nama, d.tipe
       FROM diagnosa d LEFT JOIN icd10 i ON i.kode = d.icd10_kode
      WHERE d.kunjungan_id = ? AND d.tipe <> 'PENYEBAB_LUAR' ORDER BY d.tipe = 'PRIMER' DESC, d.id LIMIT 5`,
    [r.kunjungan_id],
  );
  return { ...r, surat_oleh_nama: oleh?.nama ?? null, diagnosis };
}

/** Kepesertaan aktif kembali (tanggal aktif dari BPJS / VClaim). */
export async function tandaiAktif(id, { tanggal_aktif: tgl }) {
  return transaction(async (conn) => {
    const r = await lock(conn, id);
    if (r.status !== 'MENUNGGU') throw Conflict(`Hanya data berstatus MENUNGGU yang dapat ditandai aktif kembali (status ${r.status})`);
    if (tgl > formatDate()) throw ValidationError({ tanggal_aktif: 'Tanggal aktif tidak boleh melebihi hari ini' });
    if (tgl < String(r.tanggal_nonaktif).slice(0, 10)) throw ValidationError({ tanggal_aktif: 'Tanggal aktif tidak boleh sebelum tanggal nonaktif' });
    await query("UPDATE jkn_tertunda SET status = 'AKTIF_KEMBALI', tanggal_aktif = ? WHERE id = ?", [tgl, id], conn);
    return get(id, conn);
  });
}

/** Data siap kirim untuk pengajuan penjaminan SEP backdate (VClaim /Sep/pengajuanSEP). */
export function dataSepBackdate(r) {
  return {
    noKartu: r.no_kartu,
    tglSep: String(r.waktu_daftar).slice(0, 10),
    jnsPelayanan: r.kunjungan_jenis === 'RI' ? '1' : '2',
    jnsPengajuan: '1',
    keterangan: `Peserta JKN nonaktif sementara (SE 539/2026), aktif kembali ${String(r.tanggal_aktif ?? '').slice(0, 10)} — kunjungan ${r.no_registrasi}`.slice(0, 200),
  };
}

/**
 * KONVERSI KE JKN: penjamin kunjungan → BPJS lewat jalur ubah penjamin beraudit (riwayat + harga ulang),
 * lalu status DIKONVERSI. Tagihan FINAL/LUNAS → ditolak oleh aturan ubah penjamin (buka kembali dulu).
 */
export async function konversi(id, { penjamin_id: penjaminId, kelas_hak_id: kelasHakId, alasan }, userId) {
  const r = await get(id);
  if (r.status !== 'AKTIF_KEMBALI') throw Conflict('Tandai kepesertaan aktif kembali (tanggal aktif) sebelum konversi ke JKN');
  const pj = penjaminId
    ? await queryOne("SELECT id FROM penjamin WHERE id = ? AND jenis = 'BPJS' AND aktif = 1 AND deleted_at IS NULL", [penjaminId])
    : await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  if (!pj) throw BadRequest('Penjamin BPJS Kesehatan aktif tidak ditemukan');
  const body = {
    penjamin_id: pj.id,
    no_kartu: r.no_kartu,
    ...(kelasHakId ? { kelas_hak_id: kelasHakId } : {}),
    alasan: (alasan?.trim() || `Konversi JKN tertunda — kepesertaan aktif kembali ${String(r.tanggal_aktif).slice(0, 10)} (SE 539/2026)`).slice(0, 255),
  };
  // Penjamin sudah BPJS (mis. dikonversi manual lewat Ubah Penjamin) → tidak ada perubahan, cukup tandai.
  const k = await ubahKunjungan(r.kunjungan_id, body, userId);
  const riwayatId = k.perubahan_jaminan?.riwayat_id ?? null;
  await query(
    "UPDATE jkn_tertunda SET status = 'DIKONVERSI', konversi_at = NOW(), konversi_oleh = ?, riwayat_penjamin_id = COALESCE(?, riwayat_penjamin_id) WHERE id = ? AND status = 'AKTIF_KEMBALI'",
    [userId, riwayatId, id],
  );
  const baru = await get(id);
  return { data: baru, perubahan_jaminan: k.perubahan_jaminan ?? null, sep_backdate: dataSepBackdate(baru) };
}

/** Tutup tanpa konversi: TIDAK_AKTIF (tidak direaktivasi s.d. batas) / BATAL (salah catat). */
export async function tutup(id, { status, alasan }) {
  return transaction(async (conn) => {
    const r = await lock(conn, id);
    if (!['MENUNGGU', 'AKTIF_KEMBALI'].includes(r.status)) throw Conflict(`Data berstatus ${r.status} sudah ditutup`);
    await query('UPDATE jkn_tertunda SET status = ?, alasan_tutup = ? WHERE id = ?', [status, alasan.slice(0, 255), id], conn);
    return get(id, conn);
  });
}
