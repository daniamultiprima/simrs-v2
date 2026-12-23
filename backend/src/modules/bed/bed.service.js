/**
 * LOGIKA MANAJEMEN BED LANJUT (P2-03): daftar tunggu / permintaan bed, tugas kebersihan
 * (housekeeping) & turnaround, rencana/order pulang, papan okupansi, dan metrik alur pasien.
 *
 * Status tempat tidur tetap dikelola modul rawat inap (KOSONG/TERISI/DIBERSIHKAN/DIPESAN/RUSAK).
 * Modul ini menambah lapisan proses di atasnya:
 *   - bed DIBERSIHKAN  ⇄ tugas bed_kebersihan terbuka (MENUNGGU = kotor, PROSES = sedang dibersihkan);
 *     tugas SELESAI → bed KOSONG (siap). Sinkron otomatis lewat sinkronKebersihan().
 *   - bed DIPESAN      ⇄ permintaan bed berstatus DIALOKASIKAN (reservasi untuk pasien tertentu).
 *   - admisi RI        → permintaan pasien tsb otomatis SELESAI (tautkanAdmisi, dipanggil dari
 *     rawat-inap.routes.js di dalam transaksi admisi).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { onCommit } from '../../core/events.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { cekTahanBed, hitungMalam, lepasTahanBed, notifyBed } from '../rawat-inap/rawat-inap.service.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';

const now = () => formatDateTime(new Date());
const n = (v) => Number(v ?? 0);
const AKTIF_RI = "('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')";

export const SUMBER_PERMINTAAN = { IGD: 'IGD', RAWAT_JALAN: 'Rawat Jalan', OK: 'Kamar Operasi', ELEKTIF: 'Elektif / terjadwal', RUJUKAN_MASUK: 'Rujukan masuk', PINDAH_RUANG: 'Pindah ruang' };
export const PRIORITAS = { CITO: 'Cito (segera, mengancam nyawa)', SEGERA: 'Segera', ELEKTIF: 'Elektif' };
export const JENIS_ISOLASI = { AIRBORNE: 'Airborne', DROPLET: 'Droplet', KONTAK: 'Kontak', IMUNOKOMPROMI: 'Imunokompromi (isolasi protektif)' };
/** Urutan prioritas untuk daftar tunggu (CITO dulu, lalu yang paling lama menunggu). */
export const URUT_PRIORITAS = { CITO: 1, SEGERA: 2, ELEKTIF: 3 };

// =============================================================================
// PRIVASI daftar: pasien rahasia disamarkan bagi pengguna tanpa akses.rahasia
// =============================================================================
export function samarkanRahasia(row, user) {
  if (!row?.is_rahasia || hasPermission(user?.izin, 'akses.rahasia')) {
    const { is_rahasia: _r, ...rest } = row ?? {};
    return row ? rest : row;
  }
  const { is_rahasia: _r, ...rest } = row;
  return { ...rest, pasien_nama: 'PASIEN RAHASIA', no_rm: row.no_rm ? `${String(row.no_rm).slice(0, 2)}******` : null, rahasia: true };
}

/** Filter unit untuk pengguna yang dibatasi unit kerja (pengguna.unit_ids). */
function filterUnit(user, kolom) {
  if (!isUnitRestricted(user)) return { sql: '', params: [] };
  return { sql: ` AND ${kolom} IN (?)`, params: [user.unitIds.map(Number)] };
}

// =============================================================================
// KESESUAIAN BED × PASIEN (fungsi murni — diuji)
// =============================================================================
/**
 * Periksa apakah bed/kamar cocok untuk permintaan. Mengembalikan daftar masalah (kosong = cocok).
 * Aturan pembagian ruang KRIS (Perpres 59/2024 Ps. 46A): jenis kelamin, usia, penyakit infeksi.
 * @param {{ peruntukan_jk:string, peruntukan_usia:string, is_isolasi:number|boolean, jenis_isolasi?:string|null }} kamar
 * @param {{ jenis_kelamin:'L'|'P', umur_tahun:number, butuh_isolasi:boolean|number, jenis_isolasi?:string|null }} p
 */
export function cekKesesuaianBed(kamar, p) {
  const masalah = [];
  if (kamar.peruntukan_jk && kamar.peruntukan_jk !== 'CAMPUR' && p.jenis_kelamin && kamar.peruntukan_jk !== p.jenis_kelamin) {
    masalah.push(`Kamar khusus ${kamar.peruntukan_jk === 'L' ? 'laki-laki' : 'perempuan'}`);
  }
  const umur = Number(p.umur_tahun);
  if (Number.isFinite(umur)) {
    if (kamar.peruntukan_usia === 'DEWASA' && umur < 18) masalah.push('Kamar khusus pasien dewasa');
    if (kamar.peruntukan_usia === 'ANAK' && (umur >= 18 || umur < 1)) masalah.push('Kamar khusus pasien anak');
    if (kamar.peruntukan_usia === 'BAYI' && umur >= 1) masalah.push('Kamar khusus bayi');
  }
  if (p.butuh_isolasi && !Number(kamar.is_isolasi)) masalah.push('Pasien membutuhkan kamar isolasi');
  if (p.butuh_isolasi && p.jenis_isolasi && kamar.jenis_isolasi && Number(kamar.is_isolasi) && p.jenis_isolasi !== kamar.jenis_isolasi && p.jenis_isolasi === 'AIRBORNE') {
    masalah.push('Isolasi airborne membutuhkan kamar isolasi airborne (tekanan negatif)');
  }
  if (!p.butuh_isolasi && Number(kamar.is_isolasi) && kamar.jenis_isolasi === 'AIRBORNE') masalah.push('Kamar isolasi airborne hanya untuk pasien infeksi airborne');
  return masalah;
}

/** Selisih menit dua waktu 'YYYY-MM-DD HH:mm:ss' (null bila salah satu kosong). */
export function selisihMenit(a, b) {
  if (!a || !b) return null;
  const pa = new Date(String(a).replace(' ', 'T'));
  const pb = new Date(String(b).replace(' ', 'T'));
  return Math.round((pb - pa) / 60_000);
}

/** Median dari array angka (null bila kosong). */
export function median(arr) {
  const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
}

// =============================================================================
// KEBERSIHAN (HOUSEKEEPING)
// =============================================================================
/**
 * Selaraskan tugas kebersihan dengan status bed:
 *  1. bed DIBERSIHKAN tanpa tugas terbuka → buat tugas MENUNGGU (kotor sejak status diubah);
 *  2. tugas terbuka yang bednya sudah tidak DIBERSIHKAN (diubah langsung di bed board) → ditutup.
 * Idempoten & aman bersamaan (UNIQUE kunci_aktif + INSERT IGNORE).
 */
export async function sinkronKebersihan() {
  await query(
    `INSERT IGNORE INTO bed_kebersihan (tempat_tidur_id, jenis, status, kotor_at)
     SELECT tt.id, IF(km.is_isolasi = 1, 'ISOLASI', 'TERMINAL'), 'MENUNGGU', tt.updated_at
       FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id
      WHERE tt.status = 'DIBERSIHKAN' AND tt.aktif = 1
        AND NOT EXISTS (SELECT 1 FROM bed_kebersihan bk WHERE bk.kunci_aktif = tt.id)`,
  );
  await query(
    `UPDATE bed_kebersihan bk JOIN tempat_tidur tt ON tt.id = bk.tempat_tidur_id
        SET bk.status = IF(tt.status IN ('KOSONG','DIPESAN'), 'SELESAI', 'BATAL'),
            bk.selesai_at = NOW(),
            bk.catatan = COALESCE(bk.catatan, 'Status bed diubah langsung di bed board')
      WHERE bk.status IN ('MENUNGGU','PROSES') AND tt.status <> 'DIBERSIHKAN'`,
  );
  // Reservasi yang bednya diubah langsung (mis. DIPESAN → KOSONG di bed board) kembali ke antrean.
  await query(
    `UPDATE bed_permintaan bp JOIN tempat_tidur tt ON tt.id = bp.tempat_tidur_id
        SET bp.status = 'MENUNGGU', bp.tempat_tidur_id = NULL, bp.dialokasikan_at = NULL
      WHERE bp.status = 'DIALOKASIKAN' AND tt.status <> 'DIPESAN'`,
  );
}

export async function daftarKebersihan({ status, unitId, tanggal } = {}) {
  await sinkronKebersihan();
  const where = [];
  const params = [];
  if (status === 'AKTIF' || !status) where.push("bk.status IN ('MENUNGGU','PROSES')");
  else if (status === 'SELESAI') {
    where.push("bk.status = 'SELESAI' AND DATE(bk.selesai_at) = ?");
    params.push(tanggal ?? formatDate());
  } else {
    where.push('bk.status = ?');
    params.push(status);
  }
  if (unitId) {
    where.push('km.unit_id = ?');
    params.push(unitId);
  }
  const rows = await query(
    `SELECT bk.id, bk.tempat_tidur_id, bk.jenis, bk.status, bk.kotor_at, bk.mulai_at, bk.selesai_at, bk.petugas_nama, bk.catatan,
            tt.kode AS bed_kode, km.id AS kamar_id, km.nama AS kamar_nama, km.is_isolasi, km.jenis_isolasi, u.id AS unit_id, u.nama AS unit_nama,
            TIMESTAMPDIFF(MINUTE, bk.kotor_at, COALESCE(bk.selesai_at, NOW())) AS menit_kotor,
            (SELECT bp.no_permintaan FROM bed_permintaan bp WHERE bp.status = 'MENUNGGU' AND (bp.unit_tujuan_id = km.unit_id OR bp.unit_tujuan_id IS NULL) ORDER BY FIELD(bp.prioritas,'CITO','SEGERA','ELEKTIF'), bp.diminta_at LIMIT 1) AS ada_antrean
       FROM bed_kebersihan bk
       JOIN tempat_tidur tt ON tt.id = bk.tempat_tidur_id
       JOIN kamar km ON km.id = tt.kamar_id
       JOIN unit u ON u.id = km.unit_id
      WHERE ${where.join(' AND ')}
      ORDER BY (bk.status = 'PROSES') DESC, (ada_antrean IS NOT NULL) DESC, bk.kotor_at
      LIMIT 300`,
    params,
  );
  return rows.map((r) => ({ ...r, menit_kotor: n(r.menit_kotor), prioritas: Boolean(r.ada_antrean) }));
}

/** Tandai bed kosong sebagai kotor (mis. setelah tindakan/tumpahan) → tugas kebersihan. */
export async function tandaiKotor({ tempatTidurId, jenis, catatan }, user) {
  const unitId = await transaction(async (conn) => {
    const bed = await queryOne('SELECT tt.id, tt.status, tt.kunjungan_id, km.unit_id FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id WHERE tt.id = ? AND tt.aktif = 1 FOR UPDATE', [tempatTidurId], conn);
    if (!bed) throw NotFound('Tempat tidur');
    if (bed.kunjungan_id || bed.status === 'TERISI') throw Conflict('Bed sedang terisi pasien');
    if (bed.status === 'DIPESAN') throw Conflict('Bed sedang dipesan untuk pasien — lepas alokasi dulu');
    if (bed.status !== 'DIBERSIHKAN') await query("UPDATE tempat_tidur SET status = 'DIBERSIHKAN' WHERE id = ?", [bed.id], conn);
    await query(
      `INSERT INTO bed_kebersihan (tempat_tidur_id, jenis, status, kotor_at, catatan) VALUES (?, ?, 'MENUNGGU', ?, ?)
       ON DUPLICATE KEY UPDATE jenis = VALUES(jenis), catatan = COALESCE(VALUES(catatan), catatan)`,
      [bed.id, jenis, now(), catatan ?? null],
      conn,
    );
    onCommit(conn, () => notifyBed([bed.unit_id]));
    return bed.unit_id;
  });
  return { unitId, petugas: user.nama };
}

async function kunciTugas(conn, id) {
  const t = await queryOne(
    'SELECT bk.*, km.unit_id FROM bed_kebersihan bk JOIN tempat_tidur tt ON tt.id = bk.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id WHERE bk.id = ? FOR UPDATE',
    [id],
    conn,
  );
  if (!t) throw NotFound('Tugas kebersihan');
  return t;
}

export async function mulaiKebersihan(id, user) {
  return transaction(async (conn) => {
    const t = await kunciTugas(conn, id);
    if (t.status !== 'MENUNGGU') throw Conflict(`Tugas sudah ${t.status === 'PROSES' ? 'sedang dikerjakan' : 'ditutup'}`);
    await query("UPDATE bed_kebersihan SET status = 'PROSES', mulai_at = ?, petugas_id = ?, petugas_nama = ? WHERE id = ?", [now(), user.id, user.nama ?? null, id], conn);
    onCommit(conn, () => notifyBed([t.unit_id]));
    return { id, unitId: t.unit_id };
  });
}

/** Selesai dibersihkan → bed SIAP (KOSONG). Boleh langsung dari MENUNGGU (mulai = selesai). */
export async function selesaiKebersihan(id, { catatan } = {}, user) {
  return transaction(async (conn) => {
    const t = await kunciTugas(conn, id);
    if (!['MENUNGGU', 'PROSES'].includes(t.status)) throw Conflict('Tugas sudah ditutup');
    const waktu = now();
    await query(
      `UPDATE bed_kebersihan SET status = 'SELESAI', mulai_at = COALESCE(mulai_at, ?), selesai_at = ?,
              petugas_id = COALESCE(petugas_id, ?), petugas_nama = COALESCE(petugas_nama, ?), catatan = COALESCE(?, catatan)
        WHERE id = ?`,
      [waktu, waktu, user.id, user.nama ?? null, catatan ?? null, id],
      conn,
    );
    await query("UPDATE tempat_tidur SET status = 'KOSONG' WHERE id = ? AND status = 'DIBERSIHKAN' AND kunjungan_id IS NULL", [t.tempat_tidur_id], conn);
    onCommit(conn, () => notifyBed([t.unit_id]));
    return { id, unitId: t.unit_id, turnaround_menit: selisihMenit(t.kotor_at instanceof Date ? formatDateTime(t.kotor_at) : t.kotor_at, waktu) };
  });
}

// =============================================================================
// PERMINTAAN BED / DAFTAR TUNGGU
// =============================================================================
const SELECT_PERMINTAAN = `
  SELECT bp.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.is_rahasia,
         TIMESTAMPDIFF(YEAR, p.tanggal_lahir, CURDATE()) AS umur_tahun,
         ka.no_registrasi AS asal_no_registrasi, ka.jenis AS asal_jenis, ua.nama AS asal_unit_nama,
         ut.nama AS unit_tujuan_nama, kl.nama AS kelas_nama,
         TRIM(CONCAT_WS(' ', d.gelar_depan, d.nama, d.gelar_belakang)) AS dokter_nama,
         CONCAT(km.nama, ' — ', tt.kode) AS bed_nama, km.unit_id AS bed_unit_id,
         kri.no_registrasi AS ri_no_registrasi,
         TIMESTAMPDIFF(MINUTE, bp.diminta_at, COALESCE(bp.masuk_at, bp.batal_at, NOW())) AS menit_tunggu
    FROM bed_permintaan bp
    JOIN pasien p ON p.id = bp.pasien_id
    LEFT JOIN kunjungan ka ON ka.id = bp.kunjungan_asal_id
    LEFT JOIN unit ua ON ua.id = ka.unit_id
    LEFT JOIN unit ut ON ut.id = bp.unit_tujuan_id
    LEFT JOIN kelas kl ON kl.id = bp.kelas_id
    LEFT JOIN nakes d ON d.id = bp.dokter_id
    LEFT JOIN tempat_tidur tt ON tt.id = bp.tempat_tidur_id
    LEFT JOIN kamar km ON km.id = tt.kamar_id
    LEFT JOIN kunjungan kri ON kri.id = bp.kunjungan_ri_id`;

const bentukPermintaan = (r) => (r ? { ...r, menit_tunggu: n(r.menit_tunggu), umur_tahun: r.umur_tahun == null ? null : n(r.umur_tahun) } : null);

export async function daftarPermintaan({ status, q, unitId }, user) {
  const where = [];
  const params = [];
  if (!status || status === 'AKTIF') where.push("bp.status IN ('MENUNGGU','DIALOKASIKAN')");
  else {
    where.push('bp.status = ?');
    params.push(status);
    if (status === 'SELESAI' || status === 'BATAL') where.push('bp.diminta_at >= NOW() - INTERVAL 30 DAY');
  }
  if (unitId) {
    where.push('(bp.unit_tujuan_id = ? OR bp.unit_tujuan_id IS NULL)');
    params.push(unitId);
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR bp.no_permintaan LIKE ?)');
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    params.push(like, like, like);
  }
  const rows = await query(`${SELECT_PERMINTAAN} WHERE ${where.join(' AND ')} ORDER BY FIELD(bp.prioritas,'CITO','SEGERA','ELEKTIF'), bp.diminta_at LIMIT 300`, params);
  return rows.map((r) => samarkanRahasia(bentukPermintaan(r), user));
}

export async function getPermintaan(id, conn) {
  return bentukPermintaan(await queryOne(`${SELECT_PERMINTAAN} WHERE bp.id = ?`, [id], conn));
}

/** Buat permintaan bed. `asal` = kunjungan IGD/RJ yang mengorder rawat inap (opsional). */
export async function buatPermintaan(b, user, asal) {
  return transaction(async (conn) => {
    const pasienId = asal?.pasien_id ?? b.pasien_id;
    if (!pasienId) throw ValidationError({ pasien_id: 'Pilih pasien atau kunjungan asal' });
    const p = await queryOne('SELECT id, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [pasienId], conn);
    if (!p) throw NotFound('Pasien');
    if (p.is_meninggal) throw Conflict('Pasien tercatat meninggal');
    const ri = await queryOne(`SELECT no_registrasi FROM kunjungan WHERE pasien_id = ? AND jenis = 'RI' AND status IN ${AKTIF_RI} LIMIT 1`, [pasienId], conn);
    if (ri && b.sumber !== 'PINDAH_RUANG') throw Conflict(`Pasien sedang dirawat inap (${ri.no_registrasi}) — gunakan pindah bed`);
    const ada = await queryOne("SELECT no_permintaan FROM bed_permintaan WHERE pasien_id = ? AND status IN ('MENUNGGU','DIALOKASIKAN') LIMIT 1", [pasienId], conn);
    if (ada) throw Conflict(`Pasien sudah ada di daftar tunggu bed (${ada.no_permintaan})`);
    if (b.unit_tujuan_id) {
      const u = await queryOne(`SELECT id FROM unit WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND jenis IN (${SQL_JENIS_RAWAT})`, [b.unit_tujuan_id], conn);
      if (!u) throw ValidationError({ unit_tujuan_id: 'Ruang tujuan harus unit rawat yang aktif' });
    }
    const sumber = b.sumber ?? (asal ? (asal.jenis === 'IGD' ? 'IGD' : 'RAWAT_JALAN') : 'ELEKTIF');
    const no = await nextDailyNo(conn, 'PB');
    const r = await query(
      `INSERT INTO bed_permintaan (no_permintaan, pasien_id, kunjungan_asal_id, sumber, prioritas, unit_tujuan_id, kelas_id, butuh_isolasi, jenis_isolasi,
                                   dokter_id, indikasi, rencana_masuk, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, pasienId, asal?.id ?? null, sumber, b.prioritas, b.unit_tujuan_id ?? null, b.kelas_id ?? null, b.butuh_isolasi ? 1 : 0,
        b.butuh_isolasi ? (b.jenis_isolasi ?? null) : null, b.dokter_id ?? asal?.dokter_id ?? null, b.indikasi, b.rencana_masuk ?? null, b.catatan ?? null, user.id],
      conn,
    );
    onCommit(conn, () => notifyBed([b.unit_tujuan_id]));
    return r.insertId;
  });
}

async function kunciPermintaan(conn, id) {
  const bp = await queryOne('SELECT * FROM bed_permintaan WHERE id = ? FOR UPDATE', [id], conn);
  if (!bp) throw NotFound('Permintaan bed');
  return bp;
}

/** Lepas bed yang dipesan untuk sebuah permintaan (DIPESAN → KOSONG). Mengembalikan unit bed. */
async function lepasBedPesanan(conn, bedId) {
  if (!bedId) return null;
  const bed = await queryOne('SELECT tt.id, tt.status, tt.kunjungan_id, km.unit_id FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id WHERE tt.id = ? FOR UPDATE', [bedId], conn);
  if (bed && bed.status === 'DIPESAN' && !bed.kunjungan_id) await query("UPDATE tempat_tidur SET status = 'KOSONG' WHERE id = ?", [bedId], conn);
  return bed?.unit_id ?? null;
}

/** Alokasikan (pesan) bed untuk permintaan: bed KOSONG → DIPESAN. */
export async function alokasiBed(id, { tempat_tidur_id: bedId, abaikan_kesesuaian: abaikan }, user) {
  return transaction(async (conn) => {
    const bp = await kunciPermintaan(conn, id);
    if (!['MENUNGGU', 'DIALOKASIKAN'].includes(bp.status)) throw Conflict('Permintaan sudah selesai / dibatalkan');
    if (Number(bp.tempat_tidur_id) === Number(bedId)) throw Conflict('Bed tersebut sudah dialokasikan untuk permintaan ini');
    const bed = await queryOne(
      `SELECT tt.id, tt.kode, tt.status, tt.aktif, tt.kunjungan_id, km.id AS kamar_id, km.nama AS kamar_nama, km.unit_id, km.kelas_id,
              km.peruntukan_jk, km.peruntukan_usia, km.is_isolasi, km.jenis_isolasi, u.jenis AS unit_jenis
         FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
        WHERE tt.id = ? AND km.aktif = 1 AND km.deleted_at IS NULL AND u.aktif = 1 FOR UPDATE`,
      [bedId],
      conn,
    );
    if (!bed || !bed.aktif) throw NotFound('Tempat tidur');
    if (bed.status !== 'KOSONG' || bed.kunjungan_id) throw Conflict(`Bed ${bed.kamar_nama} — ${bed.kode} tidak kosong/siap (status: ${bed.status})`);
    // Bed sedang dipilih petugas lain di dialog admisi/pindah/alokasi → tolak (tahanan bed_tahan).
    await cekTahanBed(conn, bed.id, user.id);
    const p = await queryOne('SELECT jenis_kelamin, TIMESTAMPDIFF(YEAR, tanggal_lahir, CURDATE()) AS umur FROM pasien WHERE id = ?', [bp.pasien_id], conn);
    const masalah = cekKesesuaianBed(bed, { jenis_kelamin: p.jenis_kelamin, umur_tahun: n(p.umur), butuh_isolasi: Boolean(bp.butuh_isolasi), jenis_isolasi: bp.jenis_isolasi });
    if (masalah.length && !abaikan) throw Object.assign(Conflict(`Bed tidak sesuai: ${masalah.join('; ')}`), { code: 'BED_TIDAK_SESUAI', details: { masalah } });
    const unitLama = await lepasBedPesanan(conn, bp.tempat_tidur_id);
    // UPDATE bersyarat: hanya bila bed masih KOSONG tanpa penghuni (jaring pengaman selain FOR UPDATE di atas).
    const upd = await query("UPDATE tempat_tidur SET status = 'DIPESAN' WHERE id = ? AND status = 'KOSONG' AND kunjungan_id IS NULL", [bed.id], conn);
    if (upd.affectedRows !== 1) throw Conflict(`Bed ${bed.kamar_nama} — ${bed.kode} baru saja dipakai petugas lain. Pilih bed lain.`);
    await lepasTahanBed(conn, bed.id);
    await query("UPDATE bed_permintaan SET status = 'DIALOKASIKAN', tempat_tidur_id = ?, dialokasikan_at = ?, alokasi_by = ? WHERE id = ?", [bed.id, now(), user.id, id], conn);
    onCommit(conn, () => notifyBed([bed.unit_id, unitLama]));
    return { masalah };
  });
}

export async function lepasAlokasi(id) {
  return transaction(async (conn) => {
    const bp = await kunciPermintaan(conn, id);
    if (bp.status !== 'DIALOKASIKAN') throw Conflict('Permintaan belum dialokasikan bed');
    const unit = await lepasBedPesanan(conn, bp.tempat_tidur_id);
    await query("UPDATE bed_permintaan SET status = 'MENUNGGU', tempat_tidur_id = NULL, dialokasikan_at = NULL WHERE id = ?", [id], conn);
    onCommit(conn, () => notifyBed([unit]));
  });
}

export async function batalPermintaan(id, alasan) {
  return transaction(async (conn) => {
    const bp = await kunciPermintaan(conn, id);
    if (!['MENUNGGU', 'DIALOKASIKAN'].includes(bp.status)) throw Conflict('Permintaan sudah selesai / dibatalkan');
    const unit = bp.status === 'DIALOKASIKAN' ? await lepasBedPesanan(conn, bp.tempat_tidur_id) : null;
    await query("UPDATE bed_permintaan SET status = 'BATAL', batal_at = ?, alasan_batal = ? WHERE id = ?", [now(), alasan, id], conn);
    onCommit(conn, () => notifyBed([unit, bp.unit_tujuan_id]));
  });
}

/**
 * KONTRAK dengan admisi rawat inap (dipanggil di DALAM transaksi admisi, sebelum bed ditempati):
 *  - bed yang DIPESAN untuk permintaan pasien LAIN tidak boleh dipakai;
 *  - permintaan pasien ini (yang dipilih, atau yang masih terbuka) ditandai SELESAI dan bed
 *    pesanan lain miliknya dilepas.
 * @returns {Promise<{ permintaanId:number|null, unitDilepas:number|null }>}
 */
export async function tautkanAdmisi(conn, { bedId, pasienId, kunjunganId, permintaanId = null, waktu }) {
  const pesanan = await queryOne("SELECT id, no_permintaan, pasien_id FROM bed_permintaan WHERE tempat_tidur_id = ? AND status = 'DIALOKASIKAN' FOR UPDATE", [bedId], conn);
  if (pesanan && Number(pesanan.pasien_id) !== Number(pasienId)) {
    throw Conflict(`Bed sudah dipesan untuk pasien lain (permintaan ${pesanan.no_permintaan})`);
  }
  let bp = null;
  if (permintaanId) {
    bp = await queryOne('SELECT * FROM bed_permintaan WHERE id = ? FOR UPDATE', [permintaanId], conn);
    if (!bp) throw NotFound('Permintaan bed');
    if (Number(bp.pasien_id) !== Number(pasienId)) throw ValidationError({ permintaan_bed_id: 'Permintaan bed bukan milik pasien ini' });
    if (!['MENUNGGU', 'DIALOKASIKAN'].includes(bp.status)) throw Conflict('Permintaan bed sudah selesai / dibatalkan');
  } else {
    bp = await queryOne("SELECT * FROM bed_permintaan WHERE pasien_id = ? AND status IN ('MENUNGGU','DIALOKASIKAN') ORDER BY id DESC LIMIT 1 FOR UPDATE", [pasienId], conn);
  }
  if (!bp) return { permintaanId: null, unitDilepas: null };
  const unitDilepas = bp.tempat_tidur_id && Number(bp.tempat_tidur_id) !== Number(bedId) ? await lepasBedPesanan(conn, bp.tempat_tidur_id) : null;
  await query("UPDATE bed_permintaan SET status = 'SELESAI', tempat_tidur_id = ?, kunjungan_ri_id = ?, masuk_at = ? WHERE id = ?", [bedId, kunjunganId, waktu, bp.id], conn);
  return { permintaanId: bp.id, unitDilepas };
}

// =============================================================================
// RENCANA PULANG (estimasi, order pulang, keluar ruangan)
// =============================================================================
export async function daftarRencanaPulang({ unitId, filter }, user) {
  const where = ["k.jenis = 'RI'", `k.status IN ${AKTIF_RI}`];
  const params = [];
  if (unitId) {
    where.push('k.unit_id = ?');
    params.push(unitId);
  }
  if (filter === 'HARI_INI') where.push('(rp.estimasi_pulang <= CURDATE() OR rp.order_pulang_at IS NOT NULL)');
  if (filter === 'ORDER') where.push('rp.order_pulang_at IS NOT NULL');
  if (filter === 'TANPA_ESTIMASI') where.push('rp.estimasi_pulang IS NULL');
  const fu = filterUnit(user, 'k.unit_id');
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.waktu_mulai, k.waktu_daftar, k.unit_id, u.nama AS unit_nama,
            p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.is_rahasia,
            CONCAT(km.nama, ' — ', tt.kode) AS bed_nama, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis,
            TRIM(CONCAT_WS(' ', d.gelar_depan, d.nama, d.gelar_belakang)) AS dokter_nama,
            rp.estimasi_pulang, rp.estimasi_sumber, rp.order_pulang_at, rp.keluar_ruang_at, rp.catatan,
            mk.status AS mpp_status, mk.estimasi_los_hari AS mpp_los
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN nakes d ON d.id = k.dokter_id
       LEFT JOIN ri_rencana_pulang rp ON rp.kunjungan_id = k.id
       LEFT JOIN mpp_kasus mk ON mk.kunjungan_id = k.id
      WHERE ${where.join(' AND ')}${fu.sql}
      ORDER BY (rp.order_pulang_at IS NULL), rp.estimasi_pulang IS NULL, rp.estimasi_pulang, u.nama, km.nama
      LIMIT 500`,
    [...params, ...fu.params],
  );
  const hariIni = formatDate();
  return rows.map((r) => {
    const masuk = r.waktu_mulai ?? r.waktu_daftar;
    const los = Math.max(1, hitungMalam(masuk, new Date()));
    const est = r.estimasi_pulang ? String(r.estimasi_pulang).slice(0, 10) : null;
    return samarkanRahasia({ ...r, los_hari: los, estimasi_los_total: est ? Math.max(1, hitungMalam(masuk, `${est} 12:00:00`)) : null, lewat_estimasi: Boolean(est && est < hariIni && !r.order_pulang_at) }, user);
  });
}

/** Simpan estimasi tanggal pulang (EDD). */
export async function simpanEstimasi(kid, { estimasi_pulang, catatan, sumber = 'DPJP' }, user, conn) {
  await query(
    `INSERT INTO ri_rencana_pulang (kunjungan_id, estimasi_pulang, estimasi_sumber, catatan, updated_by) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE estimasi_pulang = VALUES(estimasi_pulang), estimasi_sumber = VALUES(estimasi_sumber),
       catatan = COALESCE(VALUES(catatan), catatan), updated_by = VALUES(updated_by)`,
    [kid, estimasi_pulang ?? null, estimasi_pulang ? sumber : null, catatan ?? null, user.id],
    conn,
  );
}

export async function orderPulang(kid, { waktu, batal = false }, user) {
  await query(
    `INSERT INTO ri_rencana_pulang (kunjungan_id, order_pulang_at, order_pulang_by, updated_by) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE order_pulang_at = VALUES(order_pulang_at), order_pulang_by = VALUES(order_pulang_by), updated_by = VALUES(updated_by)`,
    [kid, batal ? null : waktu, batal ? null : user.id, user.id],
  );
}

export async function keluarRuang(kid, waktu, user) {
  await query(
    `INSERT INTO ri_rencana_pulang (kunjungan_id, keluar_ruang_at, updated_by) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE keluar_ruang_at = VALUES(keluar_ruang_at), updated_by = VALUES(updated_by)`,
    [kid, waktu, user.id],
  );
}

// =============================================================================
// DAFTAR TEMPAT TIDUR (pilihan bed untuk alokasi / tandai kotor — tanpa identitas pasien)
// =============================================================================
/**
 * Bed unit rawat aktif beserta atribut kamar. Dipakai petugas yang tidak memegang izin rawat inap
 * (mis. petugas kebersihan, admisi) — /rawat-inap/bed-tersedia butuh rawat_inap.lihat.
 * `permintaanId` → setiap bed diberi `masalah` (cekKesesuaianBed) terhadap pasien permintaan tsb.
 */
export async function daftarTempatTidur({ unitId, status, permintaanId } = {}) {
  const where = ['tt.aktif = 1', 'km.aktif = 1', 'km.deleted_at IS NULL', 'u.aktif = 1', 'u.deleted_at IS NULL', `u.jenis IN (${SQL_JENIS_RAWAT})`];
  const params = [];
  if (unitId) {
    where.push('km.unit_id = ?');
    params.push(unitId);
  }
  if (status) {
    where.push('tt.status = ?');
    params.push(status);
  }
  let pasien = null;
  if (permintaanId) {
    pasien = await queryOne(
      `SELECT bp.butuh_isolasi, bp.jenis_isolasi, bp.kelas_id, bp.unit_tujuan_id, p.jenis_kelamin, TIMESTAMPDIFF(YEAR, p.tanggal_lahir, CURDATE()) AS umur
         FROM bed_permintaan bp JOIN pasien p ON p.id = bp.pasien_id WHERE bp.id = ?`,
      [permintaanId],
    );
    if (!pasien) throw NotFound('Permintaan bed');
  }
  const rows = await query(
    `SELECT tt.id, tt.kode, tt.status, tt.alokasi_jkn, km.id AS kamar_id, km.nama AS kamar_nama, km.unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis,
            km.kelas_id, kl.nama AS kelas_nama, km.peruntukan_jk, km.peruntukan_usia, km.is_isolasi, km.jenis_isolasi, km.kris_status,
            bk.status AS kebersihan, bt.pengguna_id AS ditahan_pengguna_id, bt.pengguna_nama AS ditahan_oleh
       FROM tempat_tidur tt
       JOIN kamar km ON km.id = tt.kamar_id
       JOIN unit u ON u.id = km.unit_id
       JOIN kelas kl ON kl.id = km.kelas_id
       LEFT JOIN bed_kebersihan bk ON bk.kunci_aktif = tt.id
       LEFT JOIN bed_tahan bt ON bt.tempat_tidur_id = tt.id AND bt.kedaluwarsa_at > NOW()
      WHERE ${where.join(' AND ')}
      ORDER BY u.nama, km.nama, tt.kode
      LIMIT 500`,
    params,
  );
  return rows.map((r) => {
    const out = { ...r, alokasi_jkn: Boolean(r.alokasi_jkn), is_isolasi: Boolean(r.is_isolasi) };
    if (!pasien) return out;
    return {
      ...out,
      masalah: cekKesesuaianBed(r, { jenis_kelamin: pasien.jenis_kelamin, umur_tahun: n(pasien.umur), butuh_isolasi: Boolean(pasien.butuh_isolasi), jenis_isolasi: pasien.jenis_isolasi }),
      sesuai_unit: !pasien.unit_tujuan_id || Number(pasien.unit_tujuan_id) === Number(r.unit_id),
      sesuai_kelas: !pasien.kelas_id || Number(pasien.kelas_id) === Number(r.kelas_id),
    };
  });
}

// =============================================================================
// PAPAN OKUPANSI (data agregat per ruang — tanpa identitas pasien)
// =============================================================================
export async function okupansi(user) {
  await sinkronKebersihan();
  const fu = filterUnit(user, 'u.id');
  const [beds, pulang, antre] = await Promise.all([
    query(
      `SELECT u.id AS unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis,
              COUNT(tt.id) AS total, SUM(tt.status = 'TERISI') AS terisi, SUM(tt.status = 'KOSONG') AS siap,
              SUM(tt.status = 'DIBERSIHKAN' AND COALESCE(bk.status, 'MENUNGGU') = 'MENUNGGU') AS kotor,
              SUM(tt.status = 'DIBERSIHKAN' AND bk.status = 'PROSES') AS dibersihkan,
              SUM(tt.status = 'DIPESAN') AS dipesan, SUM(tt.status = 'RUSAK') AS rusak,
              SUM(tt.status = 'KOSONG' AND km.is_isolasi = 1) AS siap_isolasi,
              SUM(tt.status = 'TERISI' AND p.jenis_kelamin = 'L') AS terisi_l, SUM(tt.status = 'TERISI' AND p.jenis_kelamin = 'P') AS terisi_p,
              MIN(CASE WHEN tt.status = 'DIBERSIHKAN' THEN bk.kotor_at END) AS kotor_terlama
         FROM tempat_tidur tt
         JOIN kamar km ON km.id = tt.kamar_id AND km.aktif = 1 AND km.deleted_at IS NULL
         JOIN unit u ON u.id = km.unit_id AND u.aktif = 1 AND u.deleted_at IS NULL AND u.jenis IN (${SQL_JENIS_RAWAT})
         LEFT JOIN bed_kebersihan bk ON bk.kunci_aktif = tt.id
         LEFT JOIN kunjungan k ON k.id = tt.kunjungan_id
         LEFT JOIN pasien p ON p.id = k.pasien_id
        WHERE tt.aktif = 1${fu.sql}
        GROUP BY u.id, u.nama, u.jenis
        ORDER BY u.nama`,
      fu.params,
    ),
    query(
      `SELECT k.unit_id, SUM(rp.estimasi_pulang <= CURDATE()) AS estimasi_hari_ini, SUM(rp.estimasi_pulang = CURDATE() + INTERVAL 1 DAY) AS estimasi_besok,
              SUM(rp.order_pulang_at IS NOT NULL) AS order_pulang
         FROM kunjungan k JOIN ri_rencana_pulang rp ON rp.kunjungan_id = k.id
        WHERE k.jenis = 'RI' AND k.status IN ${AKTIF_RI}
        GROUP BY k.unit_id`,
    ),
    query(
      `SELECT bp.unit_tujuan_id, COUNT(*) AS menunggu, SUM(bp.prioritas = 'CITO') AS cito, MIN(bp.diminta_at) AS terlama
         FROM bed_permintaan bp WHERE bp.status = 'MENUNGGU' GROUP BY bp.unit_tujuan_id`,
    ),
  ]);
  const pulangMap = new Map(pulang.map((r) => [Number(r.unit_id), r]));
  const antreMap = new Map(antre.map((r) => [r.unit_tujuan_id == null ? 'umum' : Number(r.unit_tujuan_id), r]));
  const sekarang = Date.now();
  const menitSejak = (t) => (t ? Math.round((sekarang - new Date(String(t).replace(' ', 'T')).getTime()) / 60_000) : null);
  const units = beds.map((b) => {
    const pl = pulangMap.get(Number(b.unit_id)) ?? {};
    const an = antreMap.get(Number(b.unit_id)) ?? {};
    const total = n(b.total);
    const terisi = n(b.terisi);
    return {
      unit_id: b.unit_id,
      unit_nama: b.unit_nama,
      unit_jenis: b.unit_jenis,
      total,
      terisi,
      siap: n(b.siap),
      kotor: n(b.kotor),
      dibersihkan: n(b.dibersihkan),
      dipesan: n(b.dipesan),
      rusak: n(b.rusak),
      siap_isolasi: n(b.siap_isolasi),
      terisi_l: n(b.terisi_l),
      terisi_p: n(b.terisi_p),
      bor: total ? Math.round((terisi / total) * 1000) / 10 : 0,
      kotor_terlama_menit: menitSejak(b.kotor_terlama),
      estimasi_pulang_hari_ini: n(pl.estimasi_hari_ini),
      estimasi_pulang_besok: n(pl.estimasi_besok),
      order_pulang: n(pl.order_pulang),
      antrean: n(an.menunggu),
      antrean_cito: n(an.cito),
    };
  });
  const umum = antreMap.get('umum') ?? {};
  const sum = (k) => units.reduce((a, u) => a + u[k], 0);
  const total = sum('total');
  const semuaAntre = antre.reduce((a, r) => a + n(r.menunggu), 0);
  const terlama = antre.map((r) => r.terlama).filter(Boolean).sort()[0] ?? null;
  return {
    units,
    ringkasan: {
      total,
      terisi: sum('terisi'),
      siap: sum('siap'),
      kotor: sum('kotor'),
      dibersihkan: sum('dibersihkan'),
      dipesan: sum('dipesan'),
      rusak: sum('rusak'),
      bor: total ? Math.round((sum('terisi') / total) * 1000) / 10 : 0,
      estimasi_pulang_hari_ini: sum('estimasi_pulang_hari_ini'),
      order_pulang: sum('order_pulang'),
      antrean: semuaAntre,
      antrean_tanpa_ruang: n(umum.menunggu),
      antrean_terlama_menit: menitSejak(terlama),
    },
    server_time: now(),
  };
}

// =============================================================================
// METRIK ALUR PASIEN
// =============================================================================
export async function metrik(dari, sampai) {
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  const akhir = `${sampai} 23:59:59`;
  const awal = `${dari} 00:00:00`;
  const [bersih, tunggu, pulang] = await Promise.all([
    query(
      `SELECT TIMESTAMPDIFF(MINUTE, kotor_at, selesai_at) AS total, TIMESTAMPDIFF(MINUTE, kotor_at, mulai_at) AS respon, TIMESTAMPDIFF(MINUTE, mulai_at, selesai_at) AS durasi
         FROM bed_kebersihan WHERE status = 'SELESAI' AND selesai_at BETWEEN ? AND ?`,
      [awal, akhir],
    ),
    query(
      `SELECT sumber, prioritas, TIMESTAMPDIFF(MINUTE, diminta_at, masuk_at) AS menit
         FROM bed_permintaan WHERE status = 'SELESAI' AND masuk_at BETWEEN ? AND ?`,
      [awal, akhir],
    ),
    query(
      `SELECT k.waktu_selesai, rp.order_pulang_at, rp.keluar_ruang_at, rp.estimasi_pulang
         FROM kunjungan k LEFT JOIN ri_rencana_pulang rp ON rp.kunjungan_id = k.id
        WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND k.waktu_selesai BETWEEN ? AND ?`,
      [awal, akhir],
    ),
  ]);
  const rata = (a) => {
    const x = a.filter((v) => Number.isFinite(v));
    return x.length ? Math.round(x.reduce((s, v) => s + v, 0) / x.length) : null;
  };
  const col = (rows, k) => rows.map((r) => (r[k] == null ? NaN : Number(r[k])));
  const perSumber = {};
  for (const r of tunggu) (perSumber[r.sumber] ??= []).push(Number(r.menit));
  const waktuKeluar = (r) => r.keluar_ruang_at ?? r.waktu_selesai;
  const jamKeluar = pulang.map((r) => new Date(String(waktuKeluar(r)).replace(' ', 'T')).getHours());
  const orderKeluar = pulang.map((r) => selisihMenit(r.order_pulang_at, waktuKeluar(r))).filter((v) => v != null && v >= 0);
  const denganEstimasi = pulang.filter((r) => r.estimasi_pulang);
  const tepatEstimasi = denganEstimasi.filter((r) => String(r.estimasi_pulang).slice(0, 10) === String(waktuKeluar(r)).slice(0, 10));
  return {
    periode: { dari, sampai },
    kebersihan: { jumlah: bersih.length, turnaround_rata: rata(col(bersih, 'total')), turnaround_median: median(col(bersih, 'total')), respon_rata: rata(col(bersih, 'respon')), durasi_rata: rata(col(bersih, 'durasi')) },
    permintaan: {
      jumlah: tunggu.length,
      tunggu_rata: rata(col(tunggu, 'menit')),
      tunggu_median: median(col(tunggu, 'menit')),
      per_sumber: Object.entries(perSumber).map(([sumber, a]) => ({ sumber, jumlah: a.length, tunggu_rata: rata(a), tunggu_median: median(a) })),
    },
    pulang: {
      jumlah: pulang.length,
      sebelum_siang: jamKeluar.filter((h) => h < 12).length,
      persen_sebelum_siang: pulang.length ? Math.round((jamKeluar.filter((h) => h < 12).length / pulang.length) * 1000) / 10 : null,
      dengan_order: orderKeluar.length,
      order_ke_keluar_rata: rata(orderKeluar),
      order_ke_keluar_median: median(orderKeluar),
      dengan_estimasi: denganEstimasi.length,
      persen_tepat_estimasi: denganEstimasi.length ? Math.round((tepatEstimasi.length / denganEstimasi.length) * 1000) / 10 : null,
    },
  };
}
