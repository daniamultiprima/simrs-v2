/**
 * PORTAL MCU KORPORAT (N3-16) — logika bisnis bersama untuk sisi HR (portal) & sisi petugas (admin).
 *
 * ATURAN DATA (minimalisasi, UU 27/2022 PDP Ps. 16 & Permenkes 24/2022 Ps. 32):
 *  - HR hanya melihat peserta MCU yang DIBIAYAI perusahaannya: mcu_peserta.penjamin_id = penjamin akun
 *    DAN kunjungan MCU masih ditanggung penjamin tsb (bila petugas mengubah cara bayar menjadi pribadi,
 *    data hilang dari portal).
 *  - Bawaan: identitas kerja (nama, NIP, bagian, jabatan) + status + KESIMPULAN kelaikan kerja saja.
 *    Catatan/saran dokter, isian pos pemeriksaan & ringkasan penunjang = HASIL RINCI → hanya bila
 *    persetujuan terakhir karyawan `rinci = 1` (mcu_persetujuan_hasil).
 *  - No. RM, NIK, alamat, kontak, alergi tidak pernah dikirim ke portal korporat.
 *  - Tagihan: invoice penjamin yang sudah DIKIRIM (modul kontrak/invoice). Baris non-MCU (mis. rawat
 *    jalan karyawan yang ditanggung perusahaan) hanya ditampilkan sebagai jumlah agregat tanpa nama.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { imporBatch } from '../mcu/mcu.service.js';

export const KESIMPULAN = {
  FIT: 'Fit (layak kerja)',
  FIT_CATATAN: 'Fit dengan catatan',
  TEMPORARY_UNFIT: 'Temporary unfit (sementara tidak layak)',
  UNFIT: 'Unfit (tidak layak)',
};

/** Subquery status persetujuan rinci terakhir (0 bila belum pernah). */
export const SQL_PERSETUJUAN = '(SELECT x.rinci FROM mcu_persetujuan_hasil x WHERE x.peserta_id = m.id ORDER BY x.id DESC LIMIT 1)';

const FROM_HR = `mcu_peserta m
  JOIN kunjungan k ON k.id = m.kunjungan_id AND k.penjamin_id = m.penjamin_id
  JOIN pasien p ON p.id = m.pasien_id
  JOIN paket_layanan pk ON pk.id = m.paket_id`;

const COLS_HR = `m.id, m.no_mcu, m.tanggal, m.status, m.batch, m.nip_karyawan, m.bagian, m.jabatan, p.nama, pk.nama AS paket_nama,
  IF(m.status = 'SELESAI', m.kesimpulan, NULL) AS kesimpulan, IF(m.status = 'SELESAI', m.disimpulkan_at, NULL) AS disimpulkan_at,
  COALESCE(${SQL_PERSETUJUAN}, 0) AS persetujuan_rinci`;

/** Nilai DATE dari MySQL (string 'YYYY-MM-DD' atau Date) → 'YYYY-MM-DD'. */
const tglStr = (v) => (v instanceof Date ? formatDate(v) : String(v).slice(0, 10));

const escLike = (s) => `%${String(s).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Filter peserta HR → where & params (penjamin akun selalu diterapkan). */
function filterHr(penjaminId, q) {
  const where = ['m.penjamin_id = ?'];
  const params = [penjaminId];
  if (q.dari) {
    where.push('m.tanggal >= ?');
    params.push(q.dari);
  }
  if (q.sampai) {
    where.push('m.tanggal <= ?');
    params.push(q.sampai);
  }
  if (q.status) {
    where.push('m.status = ?');
    params.push(q.status);
  }
  if (q.bagian) {
    where.push("COALESCE(NULLIF(m.bagian, ''), '-') = ?");
    params.push(q.bagian);
  }
  if (q.kesimpulan) {
    where.push("m.status = 'SELESAI' AND m.kesimpulan = ?");
    params.push(q.kesimpulan);
  }
  if (q.q) {
    where.push('(p.nama LIKE ? OR m.nip_karyawan LIKE ? OR m.no_mcu LIKE ? OR m.batch LIKE ?)');
    const like = escLike(q.q);
    params.push(like, like, like, like);
  }
  return { w: `WHERE ${where.join(' AND ')}`, params };
}

export async function daftarPesertaHr(penjaminId, q, paging) {
  const { w, params } = filterHr(penjaminId, q);
  const [rows, c] = await Promise.all([
    query(`SELECT ${COLS_HR} FROM ${FROM_HR} ${w} ORDER BY m.tanggal DESC, m.id DESC LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM ${FROM_HR} ${w}`, params),
  ]);
  return { rows: rows.map((r) => ({ ...r, persetujuan_rinci: Boolean(Number(r.persetujuan_rinci)) })), total: Number(c.total) };
}

/** Semua peserta sesuai filter (untuk unduhan Excel HR), maks 5000. */
export async function eksporPesertaHr(penjaminId, q) {
  const { w, params } = filterHr(penjaminId, q);
  const rows = await query(`SELECT ${COLS_HR} FROM ${FROM_HR} ${w} ORDER BY m.tanggal, p.nama LIMIT 5000`, params);
  return rows.map((r) => ({ ...r, persetujuan_rinci: Boolean(Number(r.persetujuan_rinci)) }));
}

/**
 * Detail satu peserta untuk HR. `rinci` hanya terisi bila karyawan menyetujui.
 * 404 bila bukan peserta perusahaan ini (tidak membedakan "tidak ada" dan "milik perusahaan lain").
 */
export async function detailPesertaHr(penjaminId, id) {
  const m = await queryOne(
    `SELECT ${COLS_HR}, m.kunjungan_id, p.jenis_kelamin, p.tanggal_lahir, pj.nama AS perusahaan,
            IF(m.status = 'SELESAI', ${NAMA_NAKES_SQL('d')}, NULL) AS dokter_nama,
            m.data, m.catatan_kesimpulan, m.saran
       FROM ${FROM_HR} JOIN penjamin pj ON pj.id = m.penjamin_id LEFT JOIN nakes d ON d.id = m.dokter_id
      WHERE m.id = ? AND m.penjamin_id = ?`,
    [id, penjaminId],
  );
  if (!m) throw NotFound('Peserta MCU');
  const boleh = Boolean(Number(m.persetujuan_rinci)) && m.status === 'SELESAI';
  const { data, catatan_kesimpulan: catatan, saran, kunjungan_id: kunjunganId, ...dasar } = m;
  let rinci = null;
  if (boleh) {
    const penunjang = await query(
      `SELECT o.no_order, o.jenis, o.status, o.waktu_selesai,
              (SELECT GROUP_CONCAT(l.nama ORDER BY l.nama SEPARATOR ', ') FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id
                WHERE oi.order_id = o.id AND oi.status <> 'BATAL') AS ringkasan,
              (SELECT COUNT(*) FROM order_penunjang_item oi JOIN hasil_lab h ON h.order_item_id = oi.id WHERE oi.order_id = o.id AND h.flag <> 'N') AS jumlah_abnormal
         FROM order_penunjang o WHERE o.kunjungan_id = ? AND o.status <> 'BATAL' ORDER BY o.id`,
      [kunjunganId],
    );
    rinci = { pos: data ?? {}, catatan_kesimpulan: catatan ?? null, saran: saran ?? null, penunjang };
  }
  return { ...dasar, persetujuan_rinci: Boolean(Number(m.persetujuan_rinci)), rinci };
}

/** Rekap per departemen (bagian) — hanya kategori kelaikan & status (tanpa temuan klinis). */
export async function rekapHr(penjaminId, { dari, sampai }) {
  const rows = await query(
    `SELECT COALESCE(NULLIF(m.bagian, ''), '-') AS bagian,
            COUNT(*) AS total,
            SUM(m.status = 'SELESAI') AS selesai,
            SUM(m.status IN ('TERDAFTAR','PEMERIKSAAN','MENUNGGU_KESIMPULAN')) AS proses,
            SUM(m.status = 'SELESAI' AND m.kesimpulan = 'FIT') AS fit,
            SUM(m.status = 'SELESAI' AND m.kesimpulan = 'FIT_CATATAN') AS fit_catatan,
            SUM(m.status = 'SELESAI' AND m.kesimpulan = 'TEMPORARY_UNFIT') AS temporary_unfit,
            SUM(m.status = 'SELESAI' AND m.kesimpulan = 'UNFIT') AS unfit
       FROM ${FROM_HR}
      WHERE m.penjamin_id = ? AND m.status <> 'BATAL' AND m.tanggal BETWEEN ? AND ?
      GROUP BY COALESCE(NULLIF(m.bagian, ''), '-') ORDER BY bagian`,
    [penjaminId, dari, sampai],
  );
  const angka = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'bagian' ? v : Number(v ?? 0)]));
  const per = rows.map(angka);
  const total = per.reduce(
    (a, r) => {
      for (const k of ['total', 'selesai', 'proses', 'fit', 'fit_catatan', 'temporary_unfit', 'unfit']) a[k] += r[k];
      return a;
    },
    { bagian: 'TOTAL', total: 0, selesai: 0, proses: 0, fit: 0, fit_catatan: 0, temporary_unfit: 0, unfit: 0 },
  );
  return { per_bagian: per, total };
}

// =============================================================================
// Paket & pengajuan
// =============================================================================
/** Paket MCU dengan kontrak aktif perusahaan yang berlaku pada tanggal (bawaan hari ini). */
export async function paketKontrak(penjaminId, tanggal = formatDate(), conn) {
  return query(
    `SELECT DISTINCT pk.id, pk.kode, pk.nama, kt.berlaku_mulai, kt.berlaku_sampai
       FROM mcu_kontrak kt JOIN paket_layanan pk ON pk.id = kt.paket_id
      WHERE kt.penjamin_id = ? AND kt.aktif = 1 AND pk.aktif = 1 AND pk.deleted_at IS NULL AND pk.jenis = 'MCU'
        AND kt.berlaku_mulai <= ? AND (kt.berlaku_sampai IS NULL OR kt.berlaku_sampai >= ?)
      ORDER BY pk.nama`,
    [penjaminId, tanggal, tanggal],
    conn,
  );
}

export async function assertPaketKontrak(penjaminId, paketId, tanggal, conn) {
  const ada = (await paketKontrak(penjaminId, tanggal, conn)).some((p) => Number(p.id) === Number(paketId));
  if (!ada) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { paket_id: 'Paket tidak termasuk kontrak MCU perusahaan yang berlaku pada tanggal tersebut' });
  }
}

const COLS_PENGAJUAN = `j.id, j.no_pengajuan, j.akun_id, j.paket_id, j.tanggal, j.batch, j.catatan, j.jumlah_peserta, j.status,
  j.jumlah_berhasil, j.jumlah_gagal, j.alasan_tolak, j.diproses_at, j.created_at, pk.nama AS paket_nama,
  hr.nama AS pengaju_nama, hr.email AS pengaju_email`;
const FROM_PENGAJUAN = `mcu_korporat_pengajuan j JOIN paket_layanan pk ON pk.id = j.paket_id JOIN mcu_korporat_pengguna hr ON hr.id = j.pengguna_id`;

export async function buatPengajuan(korporat, b) {
  if (b.tanggal < formatDate()) throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { tanggal: 'Tanggal MCU tidak boleh di masa lalu' });
  return transaction(async (conn) => {
    await assertPaketKontrak(korporat.penjaminId, b.paket_id, b.tanggal, conn);
    const no = await nextDailyNo(conn, 'MCUK');
    const r = await query(
      `INSERT INTO mcu_korporat_pengajuan (no_pengajuan, akun_id, pengguna_id, paket_id, tanggal, batch, catatan, jumlah_peserta, baris)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, korporat.akunId, korporat.penggunaId, b.paket_id, b.tanggal, b.batch ?? null, b.catatan ?? null, b.rows.length, JSON.stringify(b.rows)],
      conn,
    );
    return { id: r.insertId, no_pengajuan: no };
  });
}

/** Daftar pengajuan (HR: akunId wajib; petugas: semua / per akun / per status). */
export async function daftarPengajuan({ akunId, status }, paging) {
  const where = ['1=1'];
  const params = [];
  if (akunId) {
    where.push('j.akun_id = ?');
    params.push(akunId);
  }
  if (status) {
    where.push('j.status = ?');
    params.push(status);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(
      `SELECT ${COLS_PENGAJUAN}, COALESCE(a.nama_tampilan, pj.nama) AS perusahaan
         FROM ${FROM_PENGAJUAN} JOIN mcu_korporat_akun a ON a.id = j.akun_id JOIN penjamin pj ON pj.id = a.penjamin_id
         ${w} ORDER BY j.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM mcu_korporat_pengajuan j ${w}`, params),
  ]);
  return { rows, total: Number(c.total) };
}

export async function detailPengajuan(id, { akunId } = {}) {
  const j = await queryOne(
    `SELECT ${COLS_PENGAJUAN}, j.baris, j.hasil, COALESCE(a.nama_tampilan, pj.nama) AS perusahaan, a.penjamin_id
       FROM ${FROM_PENGAJUAN} JOIN mcu_korporat_akun a ON a.id = j.akun_id JOIN penjamin pj ON pj.id = a.penjamin_id
      WHERE j.id = ?${akunId ? ' AND j.akun_id = ?' : ''}`,
    akunId ? [id, akunId] : [id],
  );
  if (!j) throw NotFound('Pengajuan');
  return j;
}

export async function batalPengajuanHr(korporat, id) {
  const r = await query(
    "UPDATE mcu_korporat_pengajuan SET status = 'DIBATALKAN' WHERE id = ? AND akun_id = ? AND status = 'DIAJUKAN' AND diproses_at IS NULL",
    [id, korporat.akunId],
  );
  if (!r.affectedRows) {
    await detailPengajuan(id, { akunId: korporat.akunId }); // 404 bila bukan milik akun
    throw Conflict('Pengajuan sudah diproses / ditolak / dibatalkan');
  }
}

/** Klaim yang tertinggal > 10 menit (proses terputus) boleh diambil alih — pendaftaran per baris idempoten (duplikat ditolak). */
const KLAIM_BASI_MENIT = 10;

/**
 * Proses pengajuan oleh petugas: daftarkan setiap baris lewat mcu.imporBatch (kontrak perusahaan →
 * tagihan ke penjamin perusahaan). Baris yang gagal dilaporkan (tidak membatalkan baris lain).
 */
export async function prosesPengajuan(id, user) {
  const klaim = await query(
    `UPDATE mcu_korporat_pengajuan SET diproses_by = ?, diproses_at = NOW()
      WHERE id = ? AND status = 'DIAJUKAN' AND (diproses_at IS NULL OR diproses_at < NOW() - INTERVAL ${KLAIM_BASI_MENIT} MINUTE)`,
    [user.id, id],
  );
  const j = await detailPengajuan(id);
  if (!klaim.affectedRows) throw Conflict(j.status === 'DIAJUKAN' ? 'Pengajuan sedang diproses petugas lain' : `Pengajuan sudah ${j.status}`);
  const akun = await queryOne('SELECT aktif FROM mcu_korporat_akun WHERE id = ?', [j.akun_id]);
  const lepas = () => query('UPDATE mcu_korporat_pengajuan SET diproses_by = NULL, diproses_at = NULL WHERE id = ?', [id]);
  try {
    if (!akun?.aktif) throw Conflict('Akun korporat tidak aktif');
    await assertPaketKontrak(j.penjamin_id, j.paket_id, tglStr(j.tanggal));
  } catch (err) {
    await lepas();
    throw err;
  }
  const baris = Array.isArray(j.baris) ? j.baris : JSON.parse(j.baris ?? '[]');
  const hasil = await imporBatch({ rows: baris, paket_id: j.paket_id, penjamin_id: j.penjamin_id, tanggal: tglStr(j.tanggal), batch: j.batch ?? j.no_pengajuan }, user);
  const ringkas = hasil.hasil.map((h) => ({ baris: h.baris, ok: h.ok, nama: h.nama ?? null, no_mcu: h.no_mcu ?? null, pesan: h.ok ? null : String(h.pesan ?? '').slice(0, 300) }));
  await query(
    "UPDATE mcu_korporat_pengajuan SET status = 'SELESAI', hasil = ?, jumlah_berhasil = ?, jumlah_gagal = ?, diproses_by = ?, diproses_at = NOW() WHERE id = ?",
    [JSON.stringify(ringkas), hasil.berhasil, hasil.gagal, user.id, id],
  );
  return { berhasil: hasil.berhasil, gagal: hasil.gagal, hasil: ringkas };
}

export async function tolakPengajuan(id, alasan, user) {
  const r = await query(
    "UPDATE mcu_korporat_pengajuan SET status = 'DITOLAK', alasan_tolak = ?, diproses_by = ?, diproses_at = NOW() WHERE id = ? AND status = 'DIAJUKAN' AND diproses_at IS NULL",
    [alasan, user.id, id],
  );
  if (!r.affectedRows) {
    const j = await detailPengajuan(id);
    throw Conflict(j.status === 'DIAJUKAN' ? 'Pengajuan sedang diproses' : `Pengajuan sudah ${j.status}`);
  }
}

// =============================================================================
// Persetujuan karyawan (hasil rinci)
// =============================================================================
export async function riwayatPersetujuan(pesertaId) {
  return query(
    `SELECT x.id, x.rinci, x.cara, x.keterangan, x.created_at, u.nama AS dicatat_oleh
       FROM mcu_persetujuan_hasil x LEFT JOIN pengguna u ON u.id = x.dicatat_by WHERE x.peserta_id = ? ORDER BY x.id DESC`,
    [pesertaId],
  );
}

/** Catat persetujuan baru (append-only). Ditolak bila sama dengan status berlaku (tidak ada perubahan). */
export async function catatPersetujuan(pesertaId, { rinci, cara, keterangan, userId = null }) {
  return transaction(async (conn) => {
    const m = await queryOne('SELECT id, status FROM mcu_peserta WHERE id = ? FOR UPDATE', [pesertaId], conn);
    if (!m) throw NotFound('Peserta MCU');
    if (m.status === 'BATAL') throw Conflict('MCU dibatalkan');
    const akhir = await queryOne('SELECT rinci FROM mcu_persetujuan_hasil WHERE peserta_id = ? ORDER BY id DESC LIMIT 1', [pesertaId], conn);
    if ((akhir ? Boolean(akhir.rinci) : false) === Boolean(rinci)) {
      throw Conflict(rinci ? 'Persetujuan hasil rinci sudah tercatat' : 'Hasil rinci memang belum/tidak dibuka ke perusahaan');
    }
    const r = await query('INSERT INTO mcu_persetujuan_hasil (peserta_id, rinci, cara, keterangan, dicatat_by) VALUES (?, ?, ?, ?, ?)', [
      pesertaId, rinci ? 1 : 0, cara, keterangan ?? null, userId,
    ], conn);
    return { id: r.insertId };
  });
}

// =============================================================================
// Tagihan korporat (invoice penjamin yang sudah dikirim)
// =============================================================================
const STATUS_INVOICE_HR = ['DIKIRIM', 'SEBAGIAN', 'DIBAYAR'];

export async function daftarTagihanHr(penjaminId) {
  const rows = await query(
    `SELECT i.id, i.no_invoice, i.periode_dari, i.periode_sampai, i.total, i.dibayar, i.status, i.jatuh_tempo, i.dikirim_at,
            (SELECT COUNT(*) FROM invoice_penjamin_item it WHERE it.invoice_id = i.id) AS jumlah_tagihan
       FROM invoice_penjamin i WHERE i.penjamin_id = ? AND i.status IN (?) ORDER BY i.id DESC LIMIT 200`,
    [penjaminId, STATUS_INVOICE_HR],
  );
  return rows.map((r) => ({ ...r, total: Number(r.total), dibayar: Number(r.dibayar), sisa: Number(r.total) - Number(r.dibayar) }));
}

export async function detailTagihanHr(penjaminId, id) {
  const inv = await queryOne(
    `SELECT i.id, i.no_invoice, i.periode_dari, i.periode_sampai, i.total, i.dibayar, i.status, i.jatuh_tempo, i.dikirim_at, i.catatan, pj.nama AS perusahaan
       FROM invoice_penjamin i JOIN penjamin pj ON pj.id = i.penjamin_id WHERE i.id = ? AND i.penjamin_id = ? AND i.status IN (?)`,
    [id, penjaminId, STATUS_INVOICE_HR],
  );
  if (!inv) throw NotFound('Tagihan');
  const items = await query(
    `SELECT it.nominal, t.no_tagihan, m.id AS peserta_id, m.no_mcu, m.tanggal, m.nip_karyawan, m.bagian, pk.nama AS paket_nama,
            IF(m.id IS NULL, NULL, p.nama) AS nama
       FROM invoice_penjamin_item it JOIN tagihan t ON t.id = it.tagihan_id
       LEFT JOIN mcu_peserta m ON m.kunjungan_id = t.kunjungan_id AND m.penjamin_id = ?
       LEFT JOIN paket_layanan pk ON pk.id = m.paket_id
       LEFT JOIN pasien p ON p.id = m.pasien_id
      WHERE it.invoice_id = ? ORDER BY m.tanggal, it.id`,
    [penjaminId, id],
  );
  const mcu = items.filter((x) => x.peserta_id).map(({ peserta_id: pid, ...x }) => ({ peserta_id: pid, ...x, nominal: Number(x.nominal) }));
  const lain = items.filter((x) => !x.peserta_id);
  return {
    ...inv,
    total: Number(inv.total),
    dibayar: Number(inv.dibayar),
    sisa: Number(inv.total) - Number(inv.dibayar),
    item_mcu: mcu,
    lainnya: { jumlah: lain.length, nominal: lain.reduce((a, x) => a + Number(x.nominal), 0) },
  };
}

/** Identitas RS untuk kop dokumen portal (tanpa data sensitif). */
export async function identitasRs() {
  const row = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'rumah_sakit'");
  const dok = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'dokumen'");
  const br = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'branding'");
  const parse = (v) => (v && typeof v === 'object' ? v : (() => {
    try {
      return JSON.parse(v ?? '{}');
    } catch {
      return {};
    }
  })());
  const rs = parse(row?.nilai);
  const d = parse(dok?.nilai);
  const b = parse(br?.nilai);
  return {
    nama: rs.nama ?? 'Rumah Sakit',
    alamat: rs.alamat ?? null,
    kota: rs.kota ?? null,
    telepon: rs.telepon ?? null,
    email: rs.email ?? null,
    logo_url: typeof b.logo_url === 'string' && b.logo_url.startsWith('/files/public/') ? b.logo_url : null,
    kota_ttd: d.kota_ttd || rs.kota || null,
    warna_kop: typeof d.warna_kop === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(d.warna_kop) ? d.warna_kop : null,
  };
}

export const assertTanggal = (dari, sampai) => {
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  if ((Date.parse(sampai) - Date.parse(dari)) / 86_400_000 > 366) throw BadRequest('Rentang maksimal 1 tahun');
};
