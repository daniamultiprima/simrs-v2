/**
 * KLAIM ALAT BANTU KESEHATAN NON-INA-CBG JKN (N2-06) — Permenkes 3/2023 Ps. 47.
 *
 * Kacamata, alat bantu dengar, protesa alat gerak, protesa gigi, korset tulang belakang, collar neck,
 * kruk dibayar BPJS DI LUAR paket INA-CBG sampai plafon per kelas hak rawat, dengan batas frekuensi
 * dan atas resep dokter spesialis. Selisih harga di atas plafon dibayar peserta.
 *
 * Implementasi:
 *  - master alat_bantu_jenis (+ alat_bantu_plafon per kelas 1/2/3), dapat dikonfigurasi;
 *  - pencatatan klaim memeriksa: kunjungan JKN, hak kelas, resep spesialis, riwayat frekuensi per pasien;
 *  - TAGIHAN TERPISAH dari tagihan kunjungan (INA-CBG): satu tagihan tanpa kunjungan_id ditautkan lewat
 *    alat_bantu_klaim.tagihan_id; penjaminnya = penjamin klaim alat bantu (pengaturan, jenis
 *    JAMINAN_LAIN) dengan ditanggung = nilai klaim → kasir memungut selisih, jurnal pendapatan & piutang
 *    terbentuk lewat posting tagihan biasa (piutang terpisah dari piutang klaim INA-CBG), pengajuan
 *    klaim bulanan memakai invoice kolektif penjamin (Tagihan ke Penjamin).
 *
 * Asumsi (dicatat di laporan): pengajuan klaim alat bantu ke BPJS dilakukan lewat aplikasi BPJS
 * (tidak ada web service publik yang terdokumentasi) — daftar klaim di sini menjadi lampiran pengajuan.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { likeParam, pageMeta, parsePaging } from '../../core/http.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { recalc } from '../billing/billing.core.js';
import { findActive, reverseJurnal } from '../akuntansi/jurnal.service.js';
import { tambahBulan } from './kasus.service.js';

const rp = (n) => Math.round(Number(n ?? 0));
export const KATEGORI = ['KACAMATA', 'ALAT_BANTU_DENGAR', 'PROTESA_GERAK', 'PROTESA_GIGI', 'KORSET', 'COLLAR_NECK', 'KRUK', 'LAINNYA'];
/** Jenis penjamin yang boleh menjadi penjamin klaim alat bantu (piutang terpisah dari klaim INA-CBG). */
const JENIS_PENJAMIN_KLAIM = ['JAMINAN_LAIN', 'ASURANSI', 'PERUSAHAAN'];

// =============================================================================
// MASTER JENIS & PLAFON
// =============================================================================
export async function daftarJenis({ semua = false } = {}) {
  const jenis = await query(`SELECT * FROM alat_bantu_jenis ${semua ? '' : 'WHERE aktif = 1'} ORDER BY nama`);
  const plafon = jenis.length ? await query('SELECT jenis_id, kelas_hak, plafon FROM alat_bantu_plafon WHERE jenis_id IN (?)', [jenis.map((j) => j.id)]) : [];
  return jenis.map((j) => ({
    ...j,
    plafon: Object.fromEntries(['1', '2', '3'].map((k) => [k, plafon.find((p) => p.jenis_id === j.id && p.kelas_hak === k)?.plafon ?? null])),
  }));
}

export async function simpanJenis(id, b, userId) {
  return transaction(async (conn) => {
    if (id) {
      const ada = await queryOne('SELECT id FROM alat_bantu_jenis WHERE id = ? FOR UPDATE', [id], conn);
      if (!ada) throw NotFound('Jenis alat bantu');
    }
    const dup = await queryOne('SELECT id FROM alat_bantu_jenis WHERE kode = ? AND id <> ?', [b.kode, id ?? 0], conn);
    if (dup) throw ValidationError({ kode: 'Kode sudah dipakai jenis lain' });
    const vals = [b.kode, b.nama, b.kategori, b.frekuensi_bulan, b.syarat_resep_spesialis ? 1 : 0, b.spesialis_syarat ?? null, b.syarat_lain ?? null, b.aktif ? 1 : 0, userId];
    let jid = id;
    if (id) {
      await query('UPDATE alat_bantu_jenis SET kode = ?, nama = ?, kategori = ?, frekuensi_bulan = ?, syarat_resep_spesialis = ?, spesialis_syarat = ?, syarat_lain = ?, aktif = ?, updated_by = ? WHERE id = ?', [...vals, id], conn);
    } else {
      jid = (await query('INSERT INTO alat_bantu_jenis (kode, nama, kategori, frekuensi_bulan, syarat_resep_spesialis, spesialis_syarat, syarat_lain, aktif, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', vals, conn)).insertId;
    }
    for (const kelas of ['1', '2', '3']) {
      const v = b.plafon[kelas];
      if (v == null) await query('DELETE FROM alat_bantu_plafon WHERE jenis_id = ? AND kelas_hak = ?', [jid, kelas], conn);
      else {
        await query('INSERT INTO alat_bantu_plafon (jenis_id, kelas_hak, plafon) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE plafon = VALUES(plafon)', [jid, kelas, v], conn);
      }
    }
    return jid;
  });
}

// =============================================================================
// PENGATURAN — penjamin klaim alat bantu
// =============================================================================
export async function getPengaturan(conn) {
  return (
    (await queryOne(
      `SELECT s.penjamin_id, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, pj.aktif AS penjamin_aktif
         FROM alat_bantu_pengaturan s LEFT JOIN penjamin pj ON pj.id = s.penjamin_id WHERE s.id = 1`,
      [],
      conn,
    )) ?? { penjamin_id: null }
  );
}

export async function setPengaturan({ penjamin_id: penjaminId }, userId) {
  const pj = await queryOne('SELECT id, jenis FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [penjaminId]);
  if (!pj) throw ValidationError({ penjamin_id: 'Penjamin tidak ditemukan / tidak aktif' });
  if (!JENIS_PENJAMIN_KLAIM.includes(pj.jenis)) {
    throw ValidationError({ penjamin_id: 'Pilih penjamin jenis Jaminan Lain (bukan BPJS/Umum) agar piutang & pengajuan klaim alat bantu terpisah dari klaim INA-CBG' });
  }
  await query('INSERT INTO alat_bantu_pengaturan (id, penjamin_id, updated_by) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE penjamin_id = VALUES(penjamin_id), updated_by = VALUES(updated_by)', [penjaminId, userId]);
  return getPengaturan();
}

/** Buat penjamin khusus "BPJS Kesehatan — Alat Bantu (non-INA-CBG)" bila belum ada, lalu jadikan pengaturan. */
export async function buatPenjaminKhusus(userId) {
  return transaction(async (conn) => {
    let pj = await queryOne("SELECT id, jenis, aktif, deleted_at FROM penjamin WHERE kode = 'BPJS-ABK' FOR UPDATE", [], conn);
    if (pj && (pj.deleted_at || !pj.aktif || !JENIS_PENJAMIN_KLAIM.includes(pj.jenis))) {
      throw Conflict('Penjamin kode BPJS-ABK sudah ada tetapi nonaktif/terhapus/bukan Jaminan Lain — perbaiki di Master Penjamin lalu pilih manual');
    }
    if (!pj) {
      const r = await query("INSERT INTO penjamin (kode, nama, jenis) VALUES ('BPJS-ABK', 'BPJS Kesehatan — Alat Bantu Kesehatan (non-INA-CBG)', 'JAMINAN_LAIN')", [], conn);
      pj = { id: r.insertId };
    }
    await query('INSERT INTO alat_bantu_pengaturan (id, penjamin_id, updated_by) VALUES (1, ?, ?) ON DUPLICATE KEY UPDATE penjamin_id = VALUES(penjamin_id), updated_by = VALUES(updated_by)', [pj.id, userId], conn);
    return getPengaturan(conn);
  });
}

// =============================================================================
// RIWAYAT FREKUENSI
// =============================================================================
/** Tanggal acuan pemberian terakhir (diserahkan → tanggal serah; belum → tanggal resep). */
const TGL_ACUAN = 'COALESCE(a.tanggal_serah, a.tanggal_resep)';

/**
 * Cek frekuensi: pemberian terakhir jenis yang sama (bukan BATAL/DITOLAK) + frekuensi_bulan.
 * @returns {Promise<{ boleh:boolean, terakhir:object|null, boleh_mulai:string|null, frekuensi_bulan:number }>}
 */
export async function cekFrekuensi(conn, { pasienId, jenisId, tanggal, kecualiId = 0 }) {
  const j = await queryOne('SELECT id, frekuensi_bulan FROM alat_bantu_jenis WHERE id = ?', [jenisId], conn);
  if (!j) throw NotFound('Jenis alat bantu');
  const terakhir = await queryOne(
    `SELECT a.id, a.no_klaim, ${TGL_ACUAN} AS tanggal, a.status FROM alat_bantu_klaim a
      WHERE a.pasien_id = ? AND a.jenis_id = ? AND a.status NOT IN ('BATAL','DITOLAK') AND a.id <> ?
      ORDER BY ${TGL_ACUAN} DESC, a.id DESC LIMIT 1`,
    [pasienId, jenisId, kecualiId],
    conn,
  );
  if (!terakhir) return { boleh: true, terakhir: null, boleh_mulai: null, frekuensi_bulan: j.frekuensi_bulan };
  const mulai = tambahBulan(String(terakhir.tanggal).slice(0, 10), j.frekuensi_bulan);
  return { boleh: String(tanggal).slice(0, 10) >= mulai, terakhir, boleh_mulai: mulai, frekuensi_bulan: j.frekuensi_bulan };
}

export async function riwayatPasien(pasienId) {
  return query(
    `SELECT a.id, a.no_klaim, a.status, a.tanggal_resep, a.tanggal_serah, a.harga, a.nilai_klaim, a.selisih_pasien, j.nama AS jenis_nama, j.kategori
       FROM alat_bantu_klaim a JOIN alat_bantu_jenis j ON j.id = a.jenis_id WHERE a.pasien_id = ? ORDER BY a.tanggal_resep DESC, a.id DESC LIMIT 100`,
    [pasienId],
  );
}

// =============================================================================
// KLAIM
// =============================================================================
const SELECT = `
  SELECT a.*, j.kode AS jenis_kode, j.nama AS jenis_nama, j.kategori, p.no_rm, p.nama AS pasien_nama,
         k.no_registrasi, k.jenis AS kunjungan_jenis, u.nama AS unit_nama,
         TRIM(CONCAT_WS(' ', NULLIF(n.gelar_depan,''), CONCAT(n.nama, IF(n.gelar_belakang IS NULL OR n.gelar_belakang = '', '', CONCAT(', ', n.gelar_belakang))))) AS dokter_nama,
         n.spesialisasi AS dokter_spesialisasi,
         t.no_tagihan, t.status AS tagihan_status, t.dibayar AS tagihan_dibayar,
         i.id AS invoice_id, i.no_invoice, i.status AS invoice_status,
         CASE WHEN a.status IN ('BATAL','DITOLAK') THEN a.status
              WHEN t.status = 'TERBUKA' THEN 'BELUM_FINAL'
              WHEN i.status IN ('SEBAGIAN','DIBAYAR') THEN CONCAT('INVOICE_', i.status)
              WHEN i.id IS NOT NULL THEN 'DIAJUKAN'
              ELSE 'SIAP_DIAJUKAN' END AS tahap_klaim
    FROM alat_bantu_klaim a
    JOIN alat_bantu_jenis j ON j.id = a.jenis_id
    JOIN pasien p ON p.id = a.pasien_id
    JOIN kunjungan k ON k.id = a.kunjungan_id
    LEFT JOIN unit u ON u.id = k.unit_id
    LEFT JOIN nakes n ON n.id = a.dokter_peresep_id
    LEFT JOIN tagihan t ON t.id = a.tagihan_id
    LEFT JOIN invoice_penjamin_item it ON it.tagihan_id = a.tagihan_id AND it.penjamin_id = t.penjamin_id
    LEFT JOIN invoice_penjamin i ON i.id = it.invoice_id`;

export async function list(q) {
  const paging = parsePaging(q, { sortable: { tanggal: 'a.tanggal_resep' }, defaultSort: 'a.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (q.status && ['TERCATAT', 'DISERAHKAN', 'DITOLAK', 'BATAL'].includes(String(q.status))) {
    where.push('a.status = ?');
    params.push(String(q.status));
  }
  if (q.jenis_id) {
    where.push('a.jenis_id = ?');
    params.push(Number(q.jenis_id));
  }
  if (q.kunjungan_id) {
    where.push('a.kunjungan_id = ?');
    params.push(Number(q.kunjungan_id));
  }
  if (q.dari && /^\d{4}-\d{2}-\d{2}$/.test(String(q.dari))) {
    where.push('a.tanggal_resep >= ?');
    params.push(String(q.dari));
  }
  if (q.sampai && /^\d{4}-\d{2}-\d{2}$/.test(String(q.sampai))) {
    where.push('a.tanggal_resep <= ?');
    params.push(String(q.sampai));
  }
  if (paging.search) {
    const s = likeParam(paging.search);
    where.push('(a.no_klaim LIKE ? OR p.no_rm LIKE ? OR p.nama LIKE ? OR a.no_sep LIKE ? OR k.no_registrasi LIKE ?)');
    params.push(s, s, likeParam(paging.search.toUpperCase()), s, s);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, sum] = await Promise.all([
    query(`${SELECT} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM alat_bantu_klaim a JOIN pasien p ON p.id = a.pasien_id JOIN kunjungan k ON k.id = a.kunjungan_id ${w}`, params),
    queryOne(
      `SELECT COALESCE(SUM(IF(a.status NOT IN ('BATAL','DITOLAK'), a.nilai_klaim, 0)), 0) AS klaim, COALESCE(SUM(IF(a.status NOT IN ('BATAL','DITOLAK'), a.selisih_pasien, 0)), 0) AS selisih
         FROM alat_bantu_klaim a JOIN pasien p ON p.id = a.pasien_id JOIN kunjungan k ON k.id = a.kunjungan_id ${w}`,
      params,
    ),
  ]);
  return { rows, meta: { ...pageMeta(paging, count.total), total_klaim: rp(sum.klaim), total_selisih: rp(sum.selisih) } };
}

export async function get(id, conn) {
  const r = await queryOne(`${SELECT} WHERE a.id = ?`, [id], conn);
  if (!r) throw NotFound('Klaim alat bantu');
  return r;
}

/** Hak kelas JKN kunjungan ('1'|'2'|'3'|null). */
async function hakKelasKunjungan(conn, k) {
  if (!k.kelas_hak_id) return null;
  const kl = await queryOne('SELECT kode_bpjs FROM kelas WHERE id = ?', [k.kelas_hak_id], conn);
  return ['1', '2', '3'].includes(String(kl?.kode_bpjs)) ? String(kl.kode_bpjs) : null;
}

/** Pratinjau sebelum mencatat: plafon kelas, nilai klaim, selisih, & cek frekuensi. */
export async function pratinjau({ kunjungan_id: kid, jenis_id: jenisId, kelas_hak: kelasBody, harga, tanggal_resep: tgl }) {
  const k = await queryOne('SELECT id, pasien_id, kelas_hak_id FROM kunjungan WHERE id = ?', [kid]);
  if (!k) throw NotFound('Kunjungan');
  const kelas = kelasBody ?? (await hakKelasKunjungan(undefined, k));
  const pl = kelas ? await queryOne('SELECT plafon FROM alat_bantu_plafon WHERE jenis_id = ? AND kelas_hak = ?', [jenisId, kelas]) : null;
  const frek = await cekFrekuensi(undefined, { pasienId: k.pasien_id, jenisId, tanggal: tgl ?? formatDate() });
  const plafon = pl ? rp(pl.plafon) : null;
  const h = harga != null ? rp(harga) : null;
  return {
    kelas_hak: kelas,
    plafon,
    nilai_klaim: plafon != null && h != null ? Math.min(h, plafon) : null,
    selisih_pasien: plafon != null && h != null ? Math.max(0, h - plafon) : null,
    frekuensi: frek,
  };
}

export async function create(b, userId) {
  return transaction(async (conn) => {
    const k = await queryOne(
      `SELECT k.id, k.pasien_id, k.status, k.waktu_daftar, k.unit_id, k.kelas_hak_id, k.no_sep, k.no_kartu, pj.jenis AS penjamin_jenis
         FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.id = ?`,
      [b.kunjungan_id],
      conn,
    );
    if (!k) throw NotFound('Kunjungan');
    if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
    if (k.penjamin_jenis !== 'BPJS') throw Conflict('Klaim alat bantu kesehatan hanya untuk kunjungan peserta JKN (penjamin BPJS Kesehatan)');
    // Serialisasi per pasien → cek frekuensi tidak bisa dilompati dua pencatatan bersamaan.
    await queryOne('SELECT id FROM pasien WHERE id = ? FOR UPDATE', [k.pasien_id], conn);

    const jenis = await queryOne('SELECT * FROM alat_bantu_jenis WHERE id = ? AND aktif = 1', [b.jenis_id], conn);
    if (!jenis) throw ValidationError({ jenis_id: 'Jenis alat bantu tidak ditemukan / tidak aktif' });
    const kelas = b.kelas_hak ?? (await hakKelasKunjungan(conn, k));
    if (!kelas) throw ValidationError({ kelas_hak: 'Hak kelas peserta JKN wajib diisi (isi hak kelas di kunjungan / pilih di sini)' });
    const pl = await queryOne('SELECT plafon FROM alat_bantu_plafon WHERE jenis_id = ? AND kelas_hak = ?', [jenis.id, kelas], conn);
    if (!pl) throw Conflict(`Plafon ${jenis.nama} untuk kelas ${kelas} belum diatur di Master Alat Bantu`);

    const hariIni = formatDate();
    const tglKunjungan = String(k.waktu_daftar).slice(0, 10);
    if (b.tanggal_resep > hariIni) throw ValidationError({ tanggal_resep: 'Tanggal resep tidak boleh melebihi hari ini' });
    if (b.tanggal_resep < tglKunjungan) throw ValidationError({ tanggal_resep: `Tanggal resep tidak boleh sebelum tanggal kunjungan (${tglKunjungan})` });

    // Syarat resep dokter spesialis (protesa gigi: dokter gigi / spesialis).
    if (jenis.syarat_resep_spesialis) {
      if (!b.dokter_peresep_id) throw ValidationError({ dokter_peresep_id: `Resep dokter spesialis wajib (${jenis.spesialis_syarat ?? 'spesialis'})` });
      const profesiBoleh = jenis.kategori === 'PROTESA_GIGI' ? ['DOKTER_SPESIALIS', 'DOKTER_GIGI'] : ['DOKTER_SPESIALIS'];
      const d = await queryOne('SELECT id, profesi FROM nakes WHERE id = ? AND deleted_at IS NULL', [b.dokter_peresep_id], conn);
      if (!d || !profesiBoleh.includes(d.profesi)) {
        throw ValidationError({ dokter_peresep_id: `Peresep harus ${jenis.kategori === 'PROTESA_GIGI' ? 'dokter gigi / dokter spesialis' : 'dokter spesialis'}` });
      }
    } else if (b.dokter_peresep_id) {
      const d = await queryOne('SELECT id FROM nakes WHERE id = ? AND deleted_at IS NULL', [b.dokter_peresep_id], conn);
      if (!d) throw ValidationError({ dokter_peresep_id: 'Dokter tidak ditemukan' });
    }

    const frek = await cekFrekuensi(conn, { pasienId: k.pasien_id, jenisId: jenis.id, tanggal: b.tanggal_resep });
    if (!frek.boleh) {
      throw new AppError(
        409,
        'FREKUENSI_ALAT_BANTU',
        `${jenis.nama} sudah diberikan ${String(frek.terakhir.tanggal).slice(0, 10)} (${frek.terakhir.no_klaim}); dapat diberikan lagi mulai ${frek.boleh_mulai} (${frek.frekuensi_bulan} bulan sekali).`,
        { terakhir: frek.terakhir, boleh_mulai: frek.boleh_mulai },
      );
    }

    const peng = await getPengaturan(conn);
    if (!peng.penjamin_id || !peng.penjamin_aktif || !JENIS_PENJAMIN_KLAIM.includes(peng.penjamin_jenis)) {
      throw new AppError(409, 'PENGATURAN_ALAT_BANTU', 'Penjamin klaim alat bantu belum diatur — buka Klaim Alat Bantu → Master & Pengaturan.');
    }

    const harga = rp(b.harga);
    const plafon = rp(pl.plafon);
    const nilaiKlaim = Math.min(harga, plafon);
    const selisih = harga - nilaiKlaim;
    const noKlaim = await nextDailyNo(conn, 'ABK');
    const r = await query(
      `INSERT INTO alat_bantu_klaim (no_klaim, kunjungan_id, pasien_id, jenis_id, kelas_hak, no_sep, no_kartu, dokter_peresep_id, tanggal_resep, spesifikasi,
                                     harga, plafon, nilai_klaim, selisih_pasien, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [noKlaim, k.id, k.pasien_id, jenis.id, kelas, k.no_sep ?? null, k.no_kartu ?? null, b.dokter_peresep_id ?? null, b.tanggal_resep, b.spesifikasi ?? null,
        harga, plafon, nilaiKlaim, selisih, userId],
      conn,
    );
    // Tagihan TERPISAH (bukan tagihan kunjungan / INA-CBG).
    const noTagihan = await nextDailyNo(conn, 'INV');
    const t = await query('INSERT INTO tagihan (no_tagihan, kunjungan_id, penjamin_id) VALUES (?, NULL, ?)', [noTagihan, peng.penjamin_id], conn);
    await query(
      `INSERT INTO tagihan_item (tagihan_id, sumber, ref_tipe, ref_id, deskripsi, unit_id, qty, harga, waktu, created_by)
       VALUES (?, 'LAINNYA', 'alat_bantu', ?, ?, ?, 1, ?, ?, ?)`,
      [t.insertId, r.insertId, `Alat bantu kesehatan JKN: ${jenis.nama} (${noKlaim})`.slice(0, 255), k.unit_id ?? null, harga, formatDateTime(), userId],
      conn,
    );
    await recalc(conn, t.insertId);
    await query('UPDATE tagihan SET ditanggung = ? WHERE id = ?', [nilaiKlaim, t.insertId], conn);
    await query('UPDATE alat_bantu_klaim SET tagihan_id = ? WHERE id = ?', [t.insertId, r.insertId], conn);
    return get(r.insertId, conn);
  });
}

async function lock(conn, id) {
  const a = await queryOne('SELECT * FROM alat_bantu_klaim WHERE id = ? FOR UPDATE', [id], conn);
  if (!a) throw NotFound('Klaim alat bantu');
  return a;
}

/** Alat diserahkan ke pasien (tanggal serah = acuan frekuensi berikutnya). */
export async function serahkan(id, { tanggal_serah: tgl }) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (a.status !== 'TERCATAT') throw Conflict(`Klaim berstatus ${a.status}`);
    if (tgl > formatDate()) throw ValidationError({ tanggal_serah: 'Tanggal serah tidak boleh melebihi hari ini' });
    if (tgl < String(a.tanggal_resep).slice(0, 10)) throw ValidationError({ tanggal_serah: 'Tanggal serah tidak boleh sebelum tanggal resep' });
    await query("UPDATE alat_bantu_klaim SET status = 'DISERAHKAN', tanggal_serah = ? WHERE id = ?", [tgl, id], conn);
    return get(id, conn);
  });
}

/** BPJS menolak klaim (verifikasi). Piutang tagihan tetap ada → tindak lanjut di Akuntansi → Piutang. */
export async function tolak(id, alasan) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (a.status !== 'DISERAHKAN') throw Conflict('Hanya klaim yang alatnya sudah diserahkan yang dapat ditandai ditolak');
    await query("UPDATE alat_bantu_klaim SET status = 'DITOLAK', alasan = ? WHERE id = ?", [alasan.slice(0, 255), id], conn);
    return get(id, conn);
  });
}

/**
 * Batalkan pencatatan: hanya bila tagihan alat bantu masih TERBUKA (belum/dibuka kembali) & belum ada
 * pembayaran/invoice. Bila tagihan pernah difinalkan (jurnal pendapatan & piutang sudah terbentuk),
 * jurnalnya DIBALIK dan kartu piutangnya dinolkan (BATAL) dalam transaksi yang sama.
 */
export async function batal(id, alasan, userId = null) {
  return transaction(async (conn) => {
    const a = await lock(conn, id);
    if (['BATAL', 'DITOLAK'].includes(a.status)) throw Conflict(`Klaim berstatus ${a.status}`);
    if (a.tagihan_id) {
      const t = await queryOne('SELECT id, status, dibayar FROM tagihan WHERE id = ? FOR UPDATE', [a.tagihan_id], conn);
      if (t.status !== 'TERBUKA') throw Conflict('Tagihan alat bantu sudah difinalkan — minta kasir membuka kembali tagihan (dan membatalkan pembayaran) terlebih dahulu');
      if (rp(t.dibayar) > 0) throw Conflict('Tagihan alat bantu sudah memiliki pembayaran');
      const online = await queryOne("SELECT order_id FROM pembayaran_online WHERE tagihan_id = ? AND status = 'MENUNGGU' LIMIT 1", [a.tagihan_id], conn);
      if (online) throw Conflict(`Masih ada pembayaran online yang menunggu (${online.order_id})`);
      const inv = await queryOne('SELECT i.no_invoice FROM invoice_penjamin_item it JOIN invoice_penjamin i ON i.id = it.invoice_id WHERE it.tagihan_id = ? LIMIT 1', [a.tagihan_id], conn);
      if (inv) throw Conflict(`Klaim sudah diajukan pada invoice ${inv.no_invoice} — batalkan invoice tersebut terlebih dahulu`);
      const pt = await queryOne('SELECT COUNT(*) AS n FROM piutang WHERE tagihan_id = ? AND (terbayar > 0 OR dihapus > 0)', [a.tagihan_id], conn);
      if (Number(pt.n)) throw Conflict('Piutang tagihan alat bantu sudah memiliki penerimaan/penghapusan — selesaikan di Akuntansi → Piutang');
      const j = await findActive(conn, 'TAGIHAN_FINAL', 'tagihan', a.tagihan_id);
      if (j?.status === 'POSTED') await reverseJurnal(conn, j.id, { alasan: `Klaim alat bantu ${a.no_klaim} dibatalkan: ${alasan}`.slice(0, 255), userId });
      await query("UPDATE piutang SET nominal = 0, status = 'BATAL' WHERE tagihan_id = ?", [a.tagihan_id], conn);
      await query(
        "UPDATE tagihan_item SET deleted_at = NOW(), ref_tipe = NULL, ref_id = NULL, deskripsi = LEFT(CONCAT('[BATAL] ', deskripsi), 255) WHERE tagihan_id = ? AND deleted_at IS NULL",
        [a.tagihan_id],
        conn,
      );
      await recalc(conn, a.tagihan_id);
      await query("UPDATE tagihan SET ditanggung = 0, diskon = 0, status = 'BATAL' WHERE id = ?", [a.tagihan_id], conn);
    }
    await query("UPDATE alat_bantu_klaim SET status = 'BATAL', alasan = ? WHERE id = ?", [alasan.slice(0, 255), id], conn);
    return get(id, conn);
  });
}

