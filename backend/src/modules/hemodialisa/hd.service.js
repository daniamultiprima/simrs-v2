/**
 * HEMODIALISA — logika bisnis.
 *
 * Alur sesi:
 *   DIJADWALKAN ──mulai──▶ BERLANGSUNG ──selesai──▶ SELESAI
 *        └────── batal (hanya sebelum mulai) ──────▶ BATAL
 *
 * Setiap sesi melekat ke sebuah KUNJUNGAN rawat jalan di unit HD (dibuat
 * otomatis), sehingga RME, tagihan, klaim & SATUSEHAT memakai alur standar.
 *  - mulai   : mesin → DIPAKAI, kunjungan → DILAYANI
 *  - selesai : tindakan HD ditagihkan (tarif sesuai kelas), mesin → SIAP,
 *              kunjungan → SELESAI (event kunjungan.selesai → SATUSEHAT)
 * Biaya administrasi tidak ditambahkan (HD adalah tindakan berulang).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextNoRegistrasi } from '../../core/numbering.js';
import { formatDate, formatDateTime, hariIso } from '../../utils/date.js';
import { addItem } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { batalkanTagihan } from '../billing/tagihan-batal.js';
import { likeParam } from '../../core/http.js';

const SESI_COLS = `s.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi, p.id AS pasien_id,
  k.no_registrasi, k.status AS kunjungan_status, pj.nama AS penjamin_nama, m.kode AS mesin_kode, m.nama AS mesin_nama, m.khusus AS mesin_khusus,
  ${NAMA_NAKES_SQL('n')} AS petugas_nama, l.nama AS layanan_nama`;
const SESI_FROM = `hd_sesi s
  JOIN kunjungan k ON k.id = s.kunjungan_id
  JOIN pasien p ON p.id = k.pasien_id
  JOIN penjamin pj ON pj.id = k.penjamin_id
  LEFT JOIN hd_mesin m ON m.id = s.mesin_id
  LEFT JOIN nakes n ON n.id = s.petugas_id
  LEFT JOIN layanan l ON l.id = s.layanan_id`;

export async function listSesi({ tanggal, shift, status, q, unitIdsScope = null }) {
  const where = ['s.tanggal = ?'];
  const params = [tanggal];
  if (unitIdsScope?.length) {
    where.push('k.unit_id IN (?)');
    params.push(unitIdsScope);
  }
  if (shift) {
    where.push('s.shift = ?');
    params.push(shift);
  }
  if (status) {
    where.push('s.status IN (?)');
    params.push(String(status).split(','));
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(likeParam(q), likeParam(q));
  }
  return query(`SELECT ${SESI_COLS} FROM ${SESI_FROM} WHERE ${where.join(' AND ')} ORDER BY FIELD(s.shift,'PAGI','SIANG','SORE','MALAM'), m.kode, p.nama LIMIT 300`, params);
}

export async function getSesi(id, conn) {
  const s = await queryOne(`SELECT ${SESI_COLS} FROM ${SESI_FROM} WHERE s.id = ?`, [id], conn);
  if (!s) throw NotFound('Sesi hemodialisa');
  s.observasi = await query('SELECT * FROM hd_observasi WHERE sesi_id = ? ORDER BY waktu', [id], conn);
  return s;
}

/** Riwayat sesi seorang pasien (untuk tren BB & UF). */
export function riwayatPasien(pasienId, limit = 24) {
  return query(
    `SELECT s.id, s.tanggal, s.shift, s.status, s.bb_pre, s.bb_post, s.bb_kering, s.uf_goal, s.uf_tercapai, s.td_pre, s.td_post, s.komplikasi
       FROM hd_sesi s JOIN kunjungan k ON k.id = s.kunjungan_id WHERE k.pasien_id = ? ORDER BY s.tanggal DESC, s.id DESC LIMIT ?`,
    [pasienId, limit],
  );
}

/** Pastikan mesin tidak dipakai dua sesi aktif di tanggal & shift yang sama. */
async function assertMesinBebas(conn, mesinId, tanggal, shift, exceptId = 0, { kunci = true } = {}) {
  if (!mesinId) return;
  // FOR UPDATE pada baris mesin → dua penjadwalan mesin yang sama diserialkan (sebelumnya hanya gap-lock
  // pada hd_sesi: dua transaksi bersamaan sama-sama lolos lalu salah satunya gagal DEADLOCK → galat 500).
  // `kunci: false` untuk jalur yang sudah memegang baris sesi bermesin ini (mulai) — urutan kunci
  // sesi → mesin di sana berlawanan dengan buat sesi (mesin → sesi) dan bisa deadlock.
  const m = await queryOne(`SELECT id, status, aktif FROM hd_mesin WHERE id = ?${kunci ? ' FOR UPDATE' : ''}`, [mesinId], conn);
  if (!m || !m.aktif) throw BadRequest('Mesin HD tidak ditemukan / tidak aktif');
  if (m.status === 'RUSAK' || m.status === 'PERAWATAN') throw Conflict(`Mesin sedang ${m.status.toLowerCase()}`);
  const bentrok = await queryOne(
    "SELECT s.id FROM hd_sesi s WHERE s.mesin_id = ? AND s.tanggal = ? AND s.shift = ? AND s.status IN ('DIJADWALKAN','BERLANGSUNG') AND s.id <> ? FOR UPDATE",
    [mesinId, tanggal, shift, exceptId],
    conn,
  );
  if (bentrok) throw Conflict('Mesin sudah terjadwal untuk sesi lain pada tanggal & shift tersebut');
}

/**
 * Buat sesi (+ kunjungan RJ di unit HD) — di dalam transaksi.
 * Jika pasien sudah punya kunjungan aktif di unit HD hari itu, kunjungan dipakai ulang.
 */
async function buatSesiTx(conn, { pasien_id, tanggal, shift, mesin_id, penjamin_id, dokter_id }, user) {
  const pasien = await queryOne('SELECT id, penjamin_id, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [pasien_id], conn);
  if (!pasien) throw NotFound('Pasien');
  if (pasien.is_meninggal) throw Conflict('Pasien tercatat meninggal dunia');
  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'HD' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1", [], conn);
  if (!unit) throw BadRequest('Belum ada unit Hemodialisis yang aktif');

  const dup = await queryOne(
    `SELECT s.id FROM hd_sesi s JOIN kunjungan k ON k.id = s.kunjungan_id
      WHERE k.pasien_id = ? AND s.tanggal = ? AND s.status <> 'BATAL'`,
    [pasien_id, tanggal],
    conn,
  );
  if (dup) throw Conflict('Pasien sudah memiliki sesi HD pada tanggal tersebut');
  await assertMesinBebas(conn, mesin_id, tanggal, shift);

  let penjaminId = penjamin_id ?? pasien.penjamin_id;
  if (!penjaminId) penjaminId = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 ORDER BY id LIMIT 1", [], conn))?.id;
  if (!penjaminId) throw BadRequest('Penjamin wajib dipilih');

  const noReg = await nextNoRegistrasi(conn, 'RJ', new Date(`${tanggal}T00:00:00`));
  const waktu = tanggal === formatDate() ? formatDateTime() : `${tanggal} 07:00:00`;
  const k = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, cara_masuk, keluhan_utama, waktu_daftar, created_by)
     VALUES (?, ?, 'RJ', ?, ?, ?, 'MENUNGGU', 'KONTROL', 'Hemodialisis rutin', ?, ?)`,
    [noReg, pasien_id, unit.id, dokter_id ?? null, penjaminId, waktu, user.id],
    conn,
  );
  // Bawa berat badan kering dari sesi sebelumnya (memudahkan perawat).
  const last = await queryOne(
    "SELECT s.bb_kering, s.akses_vaskular, s.dialisat, s.dialiser FROM hd_sesi s JOIN kunjungan k ON k.id = s.kunjungan_id WHERE k.pasien_id = ? AND s.status = 'SELESAI' ORDER BY s.tanggal DESC LIMIT 1",
    [pasien_id],
    conn,
  );
  const r = await query(
    'INSERT INTO hd_sesi (kunjungan_id, mesin_id, tanggal, shift, bb_kering, akses_vaskular, dialisat, dialiser, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [k.insertId, mesin_id ?? null, tanggal, shift, last?.bb_kering ?? null, last?.akses_vaskular ?? null, last?.dialisat ?? null, last?.dialiser ?? null, user.id],
    conn,
  );
  // Siklus kunjungan standar (SATUSEHAT Encounter "arrived", antrean, layar) — sama dengan pendaftaran biasa.
  onCommit(conn, () => emitEvent('kunjungan.dibuat', { kunjunganId: k.insertId, jenis: 'RJ' }));
  return { id: r.insertId, kunjungan_id: k.insertId };
}

export function buatSesi(data, user) {
  return transaction((conn) => buatSesiTx(conn, data, user));
}

/**
 * Buat sesi otomatis dari jadwal rutin untuk satu tanggal.
 * Idempoten: pasien yang sudah punya sesi pada tanggal itu dilewati.
 */
export async function generateDariJadwal(tanggal, user) {
  const hari = hariIso(new Date(`${tanggal}T00:00:00`));
  const jadwal = await query('SELECT * FROM hd_jadwal WHERE hari = ? AND aktif = 1 ORDER BY shift, mesin_id', [hari]);
  const hasil = { dibuat: 0, dilewati: 0, gagal: [] };
  for (const j of jadwal) {
    try {
      await transaction((conn) => buatSesiTx(conn, { pasien_id: j.pasien_id, tanggal, shift: j.shift, mesin_id: j.mesin_id }, user));
      hasil.dibuat += 1;
    } catch (err) {
      if (err.status === 409 && /sudah memiliki sesi/.test(err.message)) hasil.dilewati += 1;
      else hasil.gagal.push({ pasien_id: j.pasien_id, pesan: err.message });
    }
  }
  return hasil;
}

const UBAH_FIELDS = ['mesin_id', 'akses_vaskular', 'bb_kering', 'bb_pre', 'td_pre', 'keluhan_pre', 'uf_goal', 'qb', 'qd', 'durasi_menit', 'dialisat', 'dialiser', 'dialiser_reuse', 'heparin_awal', 'heparin_lanjut', 'catatan', 'petugas_id', 'layanan_id'];

export async function ubahSesi(id, data) {
  return transaction(async (conn) => {
    const s = await queryOne('SELECT * FROM hd_sesi WHERE id = ? FOR UPDATE', [id], conn);
    if (!s) throw NotFound('Sesi hemodialisa');
    if (s.status === 'SELESAI' || s.status === 'BATAL') throw Conflict(`Sesi sudah ${s.status}, tidak bisa diubah`);
    const gantiMesin = data.mesin_id !== undefined && Number(data.mesin_id ?? 0) !== Number(s.mesin_id ?? 0);
    // Mesin yang sedang berjalan berstatus DIPAKAI — mengganti di tengah sesi membuat status mesin kacau.
    if (gantiMesin && s.status === 'BERLANGSUNG') throw Conflict('Mesin tidak bisa diganti saat sesi HD berlangsung');
    if (gantiMesin) await assertMesinBebas(conn, data.mesin_id, s.tanggal, s.shift, id);
    const cols = UBAH_FIELDS.filter((f) => data[f] !== undefined);
    if (cols.length) await query(`UPDATE hd_sesi SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => data[c]), id], conn);
  });
}

export async function mulaiSesi(id, user) {
  return transaction(async (conn) => {
    const s = await queryOne('SELECT * FROM hd_sesi WHERE id = ? FOR UPDATE', [id], conn);
    if (!s) throw NotFound('Sesi hemodialisa');
    if (s.status !== 'DIJADWALKAN') throw Conflict(`Sesi berstatus ${s.status}`);
    if (!s.mesin_id) throw Conflict('Pilih mesin HD terlebih dahulu');
    if (s.bb_pre == null || !s.td_pre) throw Conflict('Isi BB & tekanan darah pre-HD terlebih dahulu');
    await assertMesinBebas(conn, s.mesin_id, s.tanggal, s.shift, id, { kunci: false });
    // Mesin fisik masih dipakai sesi lain yang belum selesai (mis. shift sebelumnya molor).
    const dipakai = await queryOne("SELECT id FROM hd_sesi WHERE mesin_id = ? AND status = 'BERLANGSUNG' AND id <> ? FOR UPDATE", [s.mesin_id, id], conn);
    if (dipakai) throw Conflict('Mesin masih dipakai sesi HD lain yang belum diselesaikan');
    const k = await queryOne('SELECT status FROM kunjungan WHERE id = ? FOR UPDATE', [s.kunjungan_id], conn);
    if (!k || k.status === 'BATAL' || k.status === 'SELESAI') throw Conflict(`Kunjungan sesi ini sudah ${k?.status ?? 'tidak ada'} — buat sesi baru`);
    await query("UPDATE hd_sesi SET status = 'BERLANGSUNG', mulai_at = NOW(), petugas_id = COALESCE(petugas_id, ?) WHERE id = ?", [user.nakesId ?? null, id], conn);
    await query("UPDATE hd_mesin SET status = 'DIPAKAI' WHERE id = ?", [s.mesin_id], conn);
    const mulai = await query("UPDATE kunjungan SET status = 'DILAYANI', waktu_mulai = COALESCE(waktu_mulai, NOW()) WHERE id = ? AND status IN ('MENUNGGU','TERDAFTAR')", [s.kunjungan_id], conn);
    if (mulai.affectedRows) onCommit(conn, () => emitEvent('kunjungan.dimulai', { kunjunganId: s.kunjungan_id }));
  });
}

export async function tambahObservasi(id, data, user) {
  return transaction(async (conn) => {
    const s = await queryOne('SELECT status FROM hd_sesi WHERE id = ? FOR UPDATE', [id], conn);
    if (!s) throw NotFound('Sesi hemodialisa');
    if (s.status !== 'BERLANGSUNG') throw Conflict('Observasi intradialisis hanya saat sesi berlangsung');
    const r = await query(
      'INSERT INTO hd_observasi (sesi_id, waktu, sistolik, diastolik, nadi, respirasi, suhu, qb, uf_rate, tmp, vp, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, data.waktu ?? formatDateTime(), data.sistolik ?? null, data.diastolik ?? null, data.nadi ?? null, data.respirasi ?? null, data.suhu ?? null,
        data.qb ?? null, data.uf_rate ?? null, data.tmp ?? null, data.vp ?? null, data.catatan ?? null, user.id],
      conn,
    );
    return r.insertId;
  });
}

export async function hapusObservasi(obsId) {
  const r = await query(
    "DELETE o FROM hd_observasi o JOIN hd_sesi s ON s.id = o.sesi_id WHERE o.id = ? AND s.status = 'BERLANGSUNG'",
    [obsId],
  );
  if (!r.affectedRows) throw Conflict('Observasi tidak ditemukan atau sesi sudah selesai');
}

export async function selesaiSesi(id, data, user) {
  const out = await transaction(async (conn) => {
    const s = await queryOne('SELECT * FROM hd_sesi WHERE id = ? FOR UPDATE', [id], conn);
    if (!s) throw NotFound('Sesi hemodialisa');
    if (s.status !== 'BERLANGSUNG') throw Conflict(`Sesi berstatus ${s.status}`);
    const k = await queryOne('SELECT id, kelas_id, unit_id, status FROM kunjungan WHERE id = ? FOR UPDATE', [s.kunjungan_id], conn);

    // Layanan HD: dari input, sesi, atau default HD-RUTIN.
    let layananId = data.layanan_id ?? s.layanan_id;
    if (!layananId) layananId = (await queryOne("SELECT id FROM layanan WHERE kode = 'HD-RUTIN' AND aktif = 1", [], conn))?.id;
    if (!layananId) throw BadRequest('Pilih layanan/tarif hemodialisa');
    const lay = await queryOne('SELECT id, nama, kategori FROM layanan WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [layananId], conn);
    if (!lay || lay.kategori !== 'HEMODIALISA') throw BadRequest('Layanan harus berkategori Hemodialisis');

    const waktu = formatDateTime();
    const { tarif } = await getTarif(lay.id, k.kelas_id, formatDate(), conn);
    const t = await query(
      'INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id, catatan, created_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)',
      [k.id, lay.id, k.unit_id, waktu, tarif, s.petugas_id ?? user.nakesId ?? null, `Sesi HD ${s.tanggal} ${s.shift}`, user.id],
      conn,
    );
    await addItem(conn, { kunjunganId: k.id, sumber: 'TINDAKAN', refTipe: 'tindakan', refId: t.insertId, deskripsi: lay.nama, unitId: k.unit_id, qty: 1, harga: tarif, waktu });

    await query(
      `UPDATE hd_sesi SET status = 'SELESAI', selesai_at = NOW(), bb_post = ?, td_post = ?, uf_tercapai = ?, komplikasi = ?,
              catatan = COALESCE(?, catatan), layanan_id = ?, tindakan_id = ? WHERE id = ?`,
      [data.bb_post ?? null, data.td_post ?? null, data.uf_tercapai ?? null, data.komplikasi ?? null, data.catatan ?? null, lay.id, t.insertId, id],
      conn,
    );
    if (s.mesin_id) await query("UPDATE hd_mesin SET status = 'SIAP' WHERE id = ? AND status = 'DIPAKAI'", [s.mesin_id], conn);
    if (k.status !== 'SELESAI') {
      await query("UPDATE kunjungan SET status = 'SELESAI', waktu_selesai = NOW(), cara_pulang = 'ATAS_PERSETUJUAN', keadaan_pulang = 'MEMBAIK' WHERE id = ?", [k.id], conn);
      onCommit(conn, () => emitEvent('kunjungan.selesai', { kunjunganId: k.id, jenis: 'RJ' }));
    }
    return { tindakan_id: t.insertId, tarif };
  });
  return out;
}

export async function batalSesi(id, alasan) {
  return transaction(async (conn) => {
    const s = await queryOne('SELECT * FROM hd_sesi WHERE id = ? FOR UPDATE', [id], conn);
    if (!s) throw NotFound('Sesi hemodialisa');
    if (s.status !== 'DIJADWALKAN') throw Conflict('Hanya sesi yang belum dimulai yang bisa dibatalkan');
    await query("UPDATE hd_sesi SET status = 'BATAL', catatan = CONCAT_WS(' | ', ?, catatan) WHERE id = ?", [`[BATAL] ${alasan}`.slice(0, 255), id], conn);
    // Kunjungan otomatis ikut batal bila belum ada data pelayanan lain.
    const ada = await queryOne(
      `SELECT (SELECT COUNT(*) FROM tindakan WHERE kunjungan_id = ? AND deleted_at IS NULL)
            + (SELECT COUNT(*) FROM resep WHERE kunjungan_id = ?)
            + (SELECT COUNT(*) FROM order_penunjang WHERE kunjungan_id = ?) AS n`,
      [s.kunjungan_id, s.kunjungan_id, s.kunjungan_id],
      conn,
    );
    if (!ada.n) {
      const batal = await query("UPDATE kunjungan SET status = 'BATAL', alasan_batal = ? WHERE id = ? AND status IN ('MENUNGGU','TERDAFTAR')", [`Sesi HD dibatalkan: ${alasan}`.slice(0, 255), s.kunjungan_id], conn);
      if (batal.affectedRows) onCommit(conn, () => emitEvent('kunjungan.batal', { kunjunganId: s.kunjungan_id }));
      for (const t of await query("SELECT id FROM tagihan WHERE kunjungan_id = ? AND status = 'TERBUKA' AND total = 0", [s.kunjungan_id], conn)) {
        await batalkanTagihan(conn, t.id, { alasan: `Sesi HD dibatalkan: ${alasan}`, hanyaStatus: ['TERBUKA'], lewatiBilaTerkunci: true });
      }
    }
  });
}

/** Jadwal rutin: cek bentrok slot mesin & pasien ganda pada hari+shift yang sama. */
export async function simpanJadwal(data, id = null) {
  return transaction(async (conn) => {
    const slot = await queryOne(
      'SELECT id FROM hd_jadwal WHERE mesin_id = ? AND hari = ? AND shift = ? AND aktif = 1 AND id <> ? FOR UPDATE',
      [data.mesin_id, data.hari, data.shift, id ?? 0],
      conn,
    );
    if (slot) throw Conflict('Slot mesin pada hari & shift tersebut sudah terisi');
    const ganda = await queryOne('SELECT id FROM hd_jadwal WHERE pasien_id = ? AND hari = ? AND aktif = 1 AND id <> ?', [data.pasien_id, data.hari, id ?? 0], conn);
    if (ganda) throw Conflict('Pasien sudah memiliki jadwal HD pada hari tersebut');
    if (id) {
      const r = await query('UPDATE hd_jadwal SET pasien_id = ?, mesin_id = ?, hari = ?, shift = ?, catatan = ? WHERE id = ? AND aktif = 1', [data.pasien_id, data.mesin_id, data.hari, data.shift, data.catatan ?? null, id], conn);
      if (!r.affectedRows) throw NotFound('Jadwal HD');
      return id;
    }
    const r = await query('INSERT INTO hd_jadwal (pasien_id, mesin_id, hari, shift, catatan) VALUES (?, ?, ?, ?, ?)', [data.pasien_id, data.mesin_id, data.hari, data.shift, data.catatan ?? null], conn);
    return r.insertId;
  });
}

export function listJadwal(unitIdsScope = null) {
  const scope = unitIdsScope?.length ? ' AND m.unit_id IN (?)' : '';
  return query(
    `SELECT j.*, p.no_rm, p.nama AS pasien_nama, m.kode AS mesin_kode, m.nama AS mesin_nama
       FROM hd_jadwal j JOIN pasien p ON p.id = j.pasien_id JOIN hd_mesin m ON m.id = j.mesin_id
      WHERE j.aktif = 1${scope} ORDER BY j.hari, FIELD(j.shift,'PAGI','SIANG','SORE','MALAM'), m.kode`,
    scope ? [unitIdsScope] : [],
  );
}

/** Rekap periode: jumlah sesi, per mesin, komplikasi, rata-rata UF. */
export async function rekap(dari, sampai) {
  const [ringkas] = await query(
    `SELECT COUNT(*) AS sesi, SUM(s.status = 'SELESAI') AS selesai, SUM(s.status = 'BATAL') AS batal,
            SUM(s.komplikasi IS NOT NULL AND s.komplikasi <> '') AS dengan_komplikasi,
            COUNT(DISTINCT k.pasien_id) AS pasien, ROUND(AVG(CASE WHEN s.status = 'SELESAI' THEN s.uf_tercapai END)) AS rata_uf
       FROM hd_sesi s JOIN kunjungan k ON k.id = s.kunjungan_id WHERE s.tanggal BETWEEN ? AND ?`,
    [dari, sampai],
  );
  const perMesin = await query(
    `SELECT m.kode, m.nama, COUNT(s.id) AS sesi FROM hd_mesin m
       LEFT JOIN hd_sesi s ON s.mesin_id = m.id AND s.status = 'SELESAI' AND s.tanggal BETWEEN ? AND ?
      WHERE m.aktif = 1 GROUP BY m.id ORDER BY m.kode`,
    [dari, sampai],
  );
  return { ...ringkas, per_mesin: perMesin };
}
