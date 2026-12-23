/**
 * BANK DARAH RS (BDRS) — logika bisnis.
 *
 * Status permintaan:
 *   DIMINTA ─periksa golongan─▶ DIPROSES ─crossmatch cukup─▶ SIAP ─semua diserahkan─▶ SELESAI
 *      └──────────────── batal (belum ada kantong diserahkan) ─────────────▶ BATAL
 *
 * Status kantong:
 *   TERSEDIA ─crossmatch kompatibel─▶ DICADANGKAN ─serah─▶ TERPAKAI
 *   TERSEDIA/DICADANGKAN ─lewat tanggal─▶ KEDALUWARSA ─▶ DIMUSNAHKAN / DIKEMBALIKAN (ke UTD)
 *   TERPAKAI ─kembali dari ruangan (belum ditransfusikan)─▶ TERSEDIA (layak) / DIMUSNAHKAN
 *
 * Status transfusi (per kantong yang diserahkan):
 *   DISERAHKAN ─mulai (wajib TTV pra)─▶ BERLANGSUNG ─selesai (wajib TTV pasca)─▶ SELESAI
 *        │                                  └─reaksi + hentikan─▶ DIHENTIKAN
 *        └─dikembalikan ke BDRS─▶ DIKEMBALIKAN (BPPD dibatalkan)
 *
 * Biaya (pola Hemodialisis — tindakan + item tagihan dalam SATU transaksi):
 *   crossmatch → layanan 'BD-XM' (atau layanan_id yang dipilih)
 *   kantong diserahkan → layanan BPPD komponen (darah_komponen.layanan_id)
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { addItem, removeItemByRef } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { cekKompatibel, hasilCrossmatch, hitungStatusPermintaan, saranFefo } from './darah.rules.js';

const PERMINTAAN_COLS = `dp.*, k.no_registrasi, k.jenis AS kunjungan_jenis, k.status AS kunjungan_status, k.pasien_id,
  p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.golongan_darah AS pasien_golongan, p.rhesus AS pasien_rhesus,
  u.nama AS unit_nama, dk.kode AS komponen_kode, dk.nama AS komponen_nama, dk.jenis AS komponen_jenis, dk.perlu_crossmatch,
  ${NAMA_NAKES_SQL('n')} AS dokter_nama, pj.nama AS penjamin_nama,
  (SELECT COUNT(*) FROM darah_transfusi t WHERE t.permintaan_id = dp.id AND t.status <> 'DIKEMBALIKAN') AS jumlah_diserahkan,
  (SELECT COUNT(*) FROM darah_kantong kt WHERE kt.permintaan_id = dp.id AND kt.status = 'DICADANGKAN') AS jumlah_dicadangkan,
  (SELECT COUNT(*) FROM darah_transfusi t WHERE t.permintaan_id = dp.id AND t.reaksi = 1) AS jumlah_reaksi`;
const PERMINTAAN_FROM = `darah_permintaan dp
  JOIN kunjungan k ON k.id = dp.kunjungan_id
  JOIN pasien p ON p.id = k.pasien_id
  JOIN penjamin pj ON pj.id = k.penjamin_id
  JOIN unit u ON u.id = dp.unit_id
  JOIN darah_komponen dk ON dk.id = dp.komponen_id
  LEFT JOIN nakes n ON n.id = dp.dokter_id`;

const AKTIF_TRANSFUSI = "status <> 'DIKEMBALIKAN'";

// =============================================================================
// KEDALUWARSA
// =============================================================================
/** Tandai kantong TERSEDIA/DICADANGKAN yang lewat tanggal kedaluwarsa. Mengembalikan jumlah baris. */
export async function tandaiKedaluwarsa() {
  return transaction(async (conn) => {
    // Kantong DICADANGKAN yang kedaluwarsa mengurangi jumlah cadangan permintaannya →
    // status permintaan (mis. SIAP) harus dihitung ulang agar tidak menyesatkan petugas.
    const terdampak = await query(
      "SELECT DISTINCT permintaan_id FROM darah_kantong WHERE status = 'DICADANGKAN' AND permintaan_id IS NOT NULL AND tgl_kedaluwarsa < CURDATE()",
      [],
      conn,
    );
    const r = await query(
      `UPDATE darah_kantong SET status = 'KEDALUWARSA', status_at = NOW(), status_alasan = 'Melewati tanggal kedaluwarsa'
        WHERE status IN ('TERSEDIA','DICADANGKAN') AND tgl_kedaluwarsa < CURDATE()`,
      [],
      conn,
    );
    for (const { permintaan_id: pid } of terdampak) await perbaruiStatus(conn, pid);
    return r.affectedRows ?? 0;
  });
}

// =============================================================================
// PERMINTAAN
// =============================================================================
export async function listPermintaan({ status, q, dari, sampai, unitIdsScope = null, kunjunganId = null }) {
  const where = ['1=1'];
  const params = [];
  if (kunjunganId) {
    where.push('dp.kunjungan_id = ?');
    params.push(kunjunganId);
  } else {
    if (dari) {
      where.push('dp.created_at >= ?');
      params.push(`${dari} 00:00:00`);
    }
    if (sampai) {
      where.push('dp.created_at <= ?');
      params.push(`${sampai} 23:59:59`);
    }
  }
  if (status === 'AKTIF') {
    // "Aktif" = belum selesai diproses BDRS, ATAU semua kantong sudah diserahkan tetapi transfusinya
    // belum tuntas — perawat ruangan masih harus memantau (TTV pra/15 menit/pasca, reaksi).
    where.push(`(dp.status IN ('DIMINTA','DIPROSES','SIAP')
      OR (dp.status = 'SELESAI' AND EXISTS (SELECT 1 FROM darah_transfusi tx WHERE tx.permintaan_id = dp.id AND tx.status IN ('DISERAHKAN','BERLANGSUNG'))))`);
  } else if (status) {
    where.push('dp.status IN (?)');
    params.push(String(status).split(','));
  }
  if (q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR dp.no_permintaan LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (unitIdsScope?.length) {
    where.push('(dp.unit_id IN (?) OR k.unit_id IN (?))');
    params.push(unitIdsScope, unitIdsScope);
  }
  return query(
    `SELECT ${PERMINTAAN_COLS} FROM ${PERMINTAAN_FROM} WHERE ${where.join(' AND ')}
      ORDER BY FIELD(dp.status,'DIMINTA','DIPROSES','SIAP','SELESAI','BATAL'), FIELD(dp.urgensi,'CITO','CADANGAN_OPERASI','BIASA'), dp.created_at DESC LIMIT 300`,
    params,
  );
}

export async function getPermintaan(id, conn) {
  const p = await queryOne(`SELECT ${PERMINTAAN_COLS} FROM ${PERMINTAAN_FROM} WHERE dp.id = ?`, [id], conn);
  if (!p) throw NotFound('Permintaan darah');
  p.crossmatch = await query(
    `SELECT x.*, kt.no_kantong, kt.golongan, kt.rhesus, kt.tgl_kedaluwarsa, kt.status AS kantong_status, u.nama AS pemeriksa_nama
       FROM darah_crossmatch x JOIN darah_kantong kt ON kt.id = x.kantong_id LEFT JOIN pengguna u ON u.id = x.diperiksa_by
      WHERE x.permintaan_id = ? ORDER BY x.diperiksa_at, x.id`,
    [id],
    conn,
  );
  p.transfusi = await query(
    `SELECT t.*, kt.no_kantong, kt.golongan, kt.rhesus, kt.volume_ml, kt.tgl_kedaluwarsa, u.nama AS penyerah_nama
       FROM darah_transfusi t JOIN darah_kantong kt ON kt.id = t.kantong_id LEFT JOIN pengguna u ON u.id = t.diserahkan_by
      WHERE t.permintaan_id = ? ORDER BY t.diserahkan_at, t.id`,
    [id],
    conn,
  );
  const obs = p.transfusi.length
    ? await query('SELECT * FROM darah_transfusi_obs WHERE transfusi_id IN (?) ORDER BY waktu, id', [p.transfusi.map((t) => t.id)], conn)
    : [];
  for (const t of p.transfusi) t.observasi = obs.filter((o) => o.transfusi_id === t.id);
  p.dicadangkan = await query(
    "SELECT id, no_kantong, golongan, rhesus, volume_ml, tgl_kedaluwarsa FROM darah_kantong WHERE permintaan_id = ? AND status = 'DICADANGKAN' ORDER BY tgl_kedaluwarsa",
    [id],
    conn,
  );
  return p;
}

/** Kunjungan aktif seorang pasien (untuk memilih kunjungan saat membuat permintaan). */
export function kunjunganAktif(pasienId) {
  return query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, u.nama AS unit_nama
       FROM kunjungan k JOIN unit u ON u.id = k.unit_id
      WHERE k.pasien_id = ? AND k.status IN ('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')
      ORDER BY k.waktu_daftar DESC LIMIT 20`,
    [pasienId],
  );
}

export async function buatPermintaan(data, user) {
  return transaction(async (conn) => {
    const k = await assertKunjunganAktif(data.kunjungan_id, conn);
    const komp = await queryOne('SELECT id FROM darah_komponen WHERE id = ? AND aktif = 1', [data.komponen_id], conn);
    if (!komp) throw BadRequest('Komponen darah tidak ditemukan / tidak aktif');
    const no = await nextDailyNo(conn, 'BD');
    const r = await query(
      `INSERT INTO darah_permintaan (no_permintaan, kunjungan_id, unit_id, dokter_id, komponen_id, jumlah_kantong, urgensi, diperlukan_at,
         indikasi, diagnosa, hb, trombosit, riwayat_transfusi, riwayat_reaksi, riwayat_hamil, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, k.id, k.unit_id, data.dokter_id ?? user.nakesId ?? k.dokter_id ?? null, komp.id, data.jumlah_kantong, data.urgensi, data.diperlukan_at ?? null,
        data.indikasi, data.diagnosa ?? null, data.hb ?? null, data.trombosit ?? null, data.riwayat_transfusi ? 1 : 0, data.riwayat_reaksi ? 1 : 0,
        data.riwayat_hamil ? 1 : 0, data.catatan ?? null, user.id],
      conn,
    );
    return { id: r.insertId, no_permintaan: no };
  });
}

/** Hitung ulang & simpan status permintaan (di dalam transaksi). */
async function perbaruiStatus(conn, id) {
  const p = await queryOne('SELECT id, status, jumlah_kantong, golongan_pasien FROM darah_permintaan WHERE id = ?', [id], conn);
  const n = await queryOne(
    `SELECT (SELECT COUNT(*) FROM darah_transfusi WHERE permintaan_id = ? AND ${AKTIF_TRANSFUSI}) AS diserahkan,
            (SELECT COUNT(*) FROM darah_kantong WHERE permintaan_id = ? AND status = 'DICADANGKAN') AS dicadangkan`,
    [id, id],
    conn,
  );
  const baru = hitungStatusPermintaan(p, { diserahkan: Number(n.diserahkan), dicadangkan: Number(n.dicadangkan) });
  if (baru !== p.status) await query('UPDATE darah_permintaan SET status = ? WHERE id = ?', [baru, id], conn);
  return baru;
}

async function kunciPermintaan(conn, id, { bolehStatus = ['DIMINTA', 'DIPROSES', 'SIAP'] } = {}) {
  const p = await queryOne(
    `SELECT dp.*, k.pasien_id, k.kelas_id, k.unit_id AS kunjungan_unit_id, dk.jenis AS komponen_jenis, dk.perlu_crossmatch, dk.layanan_id AS komponen_layanan_id, dk.nama AS komponen_nama
       FROM darah_permintaan dp JOIN kunjungan k ON k.id = dp.kunjungan_id JOIN darah_komponen dk ON dk.id = dp.komponen_id
      WHERE dp.id = ? FOR UPDATE`,
    [id],
    conn,
  );
  if (!p) throw NotFound('Permintaan darah');
  if (!bolehStatus.includes(p.status)) throw Conflict(`Permintaan berstatus ${p.status}`);
  return p;
}

/**
 * Catat hasil periksa golongan darah pasien (sampel diterima BDRS).
 * KESELAMATAN: bila berbeda dengan golongan yang sudah tercatat di data pasien → tolak
 * (indikasi salah identifikasi sampel / wrong blood in tube) — ambil sampel ulang.
 */
export async function periksaGolongan(id, { golongan, rhesus }, user) {
  return transaction(async (conn) => {
    const p = await kunciPermintaan(conn, id);
    const pas = await queryOne('SELECT id, golongan_darah, rhesus FROM pasien WHERE id = ? FOR UPDATE', [p.pasien_id], conn);
    const tercatatAbo = pas.golongan_darah && pas.golongan_darah !== '-' ? pas.golongan_darah : null;
    const tercatatRh = pas.rhesus === '+' || pas.rhesus === '-' ? pas.rhesus : null;
    if ((tercatatAbo && tercatatAbo !== golongan) || (tercatatRh && tercatatRh !== rhesus)) {
      throw Conflict(
        `Hasil periksa ${golongan}${rhesus} berbeda dengan golongan tercatat di data pasien (${tercatatAbo ?? '?'}${tercatatRh ?? '?'}). Ambil & periksa ulang sampel (risiko salah identifikasi).`,
      );
    }
    if (p.golongan_pasien && (p.golongan_pasien !== golongan || p.rhesus_pasien !== rhesus)) {
      const ada = await queryOne(`SELECT COUNT(*) AS n FROM darah_crossmatch WHERE permintaan_id = ?`, [id], conn);
      if (Number(ada.n)) throw Conflict('Golongan darah tidak bisa diubah setelah ada uji silang serasi');
    }
    await query(
      'UPDATE darah_permintaan SET golongan_pasien = ?, rhesus_pasien = ?, golongan_diperiksa_by = ?, golongan_diperiksa_at = NOW(), sampel_diterima_at = COALESCE(sampel_diterima_at, NOW()) WHERE id = ?',
      [golongan, rhesus, user.id, id],
      conn,
    );
    // Lengkapi data induk pasien bila sebelumnya belum diketahui.
    if (!tercatatAbo || !tercatatRh) await query('UPDATE pasien SET golongan_darah = ?, rhesus = ? WHERE id = ?', [golongan, rhesus, pas.id], conn);
    await perbaruiStatus(conn, id);
  });
}

/** Saran kantong (FEFO, cocok ABO/Rh, belum kedaluwarsa) untuk permintaan. */
export async function saranKantong(id) {
  await tandaiKedaluwarsa();
  const p = await queryOne(
    'SELECT dp.id, dp.komponen_id, dp.golongan_pasien, dp.rhesus_pasien, dk.jenis FROM darah_permintaan dp JOIN darah_komponen dk ON dk.id = dp.komponen_id WHERE dp.id = ?',
    [id],
  );
  if (!p) throw NotFound('Permintaan darah');
  if (!p.golongan_pasien) return { golongan_diperiksa: false, saran: [] };
  const rows = await query(
    "SELECT id, no_kantong, golongan, rhesus, volume_ml, tgl_aftap, tgl_kedaluwarsa, sumber, status FROM darah_kantong WHERE komponen_id = ? AND status = 'TERSEDIA' AND lolos_imltd = 1 ORDER BY tgl_kedaluwarsa, id LIMIT 500",
    [p.komponen_id],
  );
  return { golongan_diperiksa: true, saran: saranFefo(rows, { golongan: p.golongan_pasien, rhesus: p.rhesus_pasien }, p.jenis, formatDate()).slice(0, 30) };
}

/** Kunci & validasi kantong untuk permintaan (status, komponen, kedaluwarsa, IMLTD, ABO/Rh). */
async function kunciKantong(conn, p, kantongId, bolehStatus) {
  const kt = await queryOne('SELECT * FROM darah_kantong WHERE id = ? FOR UPDATE', [kantongId], conn);
  if (!kt) throw NotFound('Kantong darah');
  if (!bolehStatus(kt)) throw Conflict(`Kantong ${kt.no_kantong} berstatus ${kt.status}${kt.permintaan_id && kt.permintaan_id !== p.id ? ' untuk permintaan lain' : ''}`);
  if (Number(kt.komponen_id) !== Number(p.komponen_id)) throw Conflict(`Kantong ${kt.no_kantong} bukan komponen ${p.komponen_nama}`);
  if (String(kt.tgl_kedaluwarsa).slice(0, 10) < formatDate()) throw Conflict(`Kantong ${kt.no_kantong} sudah kedaluwarsa`);
  if (!kt.lolos_imltd) throw Conflict(`Kantong ${kt.no_kantong} tidak lolos uji saring IMLTD`);
  if (!p.golongan_pasien) throw Conflict('Periksa golongan darah pasien terlebih dahulu');
  const cek = cekKompatibel(p.komponen_jenis, { golongan: p.golongan_pasien, rhesus: p.rhesus_pasien }, kt);
  if (!cek.ok) throw Conflict(cek.alasan);
  return { kt, cek };
}

/** Tagihkan sebuah layanan sebagai tindakan (di dalam transaksi). */
async function tagihLayanan(conn, { layananId, kunjunganId, kelasId, unitId, user, catatan }) {
  const lay = await queryOne('SELECT id, nama FROM layanan WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [layananId], conn);
  if (!lay) throw BadRequest('Layanan/tarif bank darah tidak ditemukan atau tidak aktif');
  const waktu = formatDateTime();
  const { tarif } = await getTarif(lay.id, kelasId, formatDate(), conn);
  const t = await query(
    'INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id, catatan, created_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)',
    [kunjunganId, lay.id, unitId, waktu, tarif, user.nakesId ?? null, catatan.slice(0, 255), user.id],
    conn,
  );
  await addItem(conn, { kunjunganId, sumber: 'TINDAKAN', refTipe: 'tindakan', refId: t.insertId, deskripsi: lay.nama, unitId, qty: 1, harga: tarif, waktu });
  return t.insertId;
}

async function batalkanTagihan(conn, tindakanId) {
  if (!tindakanId) return;
  await removeItemByRef(conn, 'tindakan', tindakanId);
  await query('UPDATE tindakan SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [tindakanId], conn);
}

/**
 * Uji silang serasi satu kantong. Hasil KOMPATIBEL/BERSYARAT → kantong DICADANGKAN
 * untuk permintaan ini. INKOMPATIBEL → kantong tetap tersedia untuk pasien lain.
 * Biaya crossmatch ditagihkan setiap pemeriksaan.
 */
export async function crossmatch(id, data, user) {
  return transaction(async (conn) => {
    const p = await kunciPermintaan(conn, id);
    if (!p.perlu_crossmatch) throw BadRequest('Komponen ini tidak memerlukan uji silang serasi — langsung serahkan kantong yang cocok');
    const { kt } = await kunciKantong(conn, p, data.kantong_id, (k) => k.status === 'TERSEDIA' || (k.status === 'DICADANGKAN' && Number(k.permintaan_id) === Number(id)));
    const hasil = hasilCrossmatch(data.mayor, data.minor, data.autokontrol);

    let layananId = data.layanan_id;
    if (!layananId) layananId = (await queryOne("SELECT id FROM layanan WHERE kode = 'BD-XM' AND aktif = 1 AND deleted_at IS NULL", [], conn))?.id;
    if (!layananId) throw BadRequest('Layanan crossmatch (BD-XM) belum tersedia — pilih layanan/tarif');
    const tindakanId = await tagihLayanan(conn, { layananId, kunjunganId: p.kunjungan_id, kelasId: p.kelas_id, unitId: p.kunjungan_unit_id, user, catatan: `Crossmatch ${p.no_permintaan} kantong ${kt.no_kantong}` });

    const r = await query(
      `INSERT INTO darah_crossmatch (permintaan_id, kantong_id, metode, mayor, minor, autokontrol, hasil, catatan, tindakan_id, diperiksa_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, kt.id, data.metode, data.mayor, data.minor, data.autokontrol, hasil, data.catatan ?? null, tindakanId, user.id],
      conn,
    );
    if (hasil === 'INKOMPATIBEL') {
      if (kt.status === 'DICADANGKAN') await query("UPDATE darah_kantong SET status = 'TERSEDIA', permintaan_id = NULL, status_at = NOW() WHERE id = ?", [kt.id], conn);
    } else {
      await query("UPDATE darah_kantong SET status = 'DICADANGKAN', permintaan_id = ?, status_at = NOW() WHERE id = ?", [id, kt.id], conn);
    }
    await query('UPDATE darah_permintaan SET sampel_diterima_at = COALESCE(sampel_diterima_at, NOW()) WHERE id = ?', [id], conn);
    await perbaruiStatus(conn, id);
    return { id: r.insertId, hasil };
  });
}

/** Lepas kantong yang dicadangkan (kembali TERSEDIA). */
export async function lepasKantong(kantongId) {
  return transaction(async (conn) => {
    const kt = await queryOne('SELECT * FROM darah_kantong WHERE id = ? FOR UPDATE', [kantongId], conn);
    if (!kt) throw NotFound('Kantong darah');
    if (kt.status !== 'DICADANGKAN') throw Conflict(`Kantong berstatus ${kt.status}`);
    await query("UPDATE darah_kantong SET status = 'TERSEDIA', permintaan_id = NULL, status_at = NOW() WHERE id = ?", [kt.id], conn);
    await perbaruiStatus(conn, kt.permintaan_id);
    return kt.permintaan_id;
  });
}

/**
 * Serahkan kantong ke ruangan.
 *  - Komponen wajib crossmatch: kantong harus DICADANGKAN untuk permintaan ini dengan hasil
 *    crossmatch terakhir KOMPATIBEL, atau BERSYARAT + persetujuan DPJP.
 *  - Komponen tanpa crossmatch (TC, FFP, kriopresipitat): kantong TERSEDIA yang cocok.
 *  - Kecocokan ABO/Rh & kedaluwarsa diperiksa ulang saat serah (pemeriksaan ganda).
 *  - BPPD komponen ditagihkan.
 */
export async function serahKantong(id, data, user) {
  return transaction(async (conn) => {
    const p = await kunciPermintaan(conn, id, { bolehStatus: ['DIPROSES', 'SIAP'] });
    // Kantong tidak boleh dikeluarkan untuk kunjungan yang sudah batal / lama ditutup.
    await assertKunjunganAktif(p.kunjungan_id, conn);
    const n = await queryOne(`SELECT COUNT(*) AS n FROM darah_transfusi WHERE permintaan_id = ? AND ${AKTIF_TRANSFUSI}`, [id], conn);
    if (Number(n.n) >= p.jumlah_kantong) throw Conflict(`Semua ${p.jumlah_kantong} kantong permintaan ini sudah diserahkan`);

    const { kt, cek } = await kunciKantong(conn, p, data.kantong_id, (k) =>
      p.perlu_crossmatch ? k.status === 'DICADANGKAN' && Number(k.permintaan_id) === Number(id) : k.status === 'TERSEDIA',
    );
    let xmId = null;
    if (p.perlu_crossmatch) {
      const xm = await queryOne('SELECT id, hasil FROM darah_crossmatch WHERE permintaan_id = ? AND kantong_id = ? ORDER BY id DESC LIMIT 1', [id, kt.id], conn);
      if (!xm || xm.hasil === 'INKOMPATIBEL') throw Conflict(`Kantong ${kt.no_kantong} belum lolos uji silang serasi`);
      if (xm.hasil === 'BERSYARAT' && !data.persetujuan_dpjp) throw Conflict('Hasil crossmatch BERSYARAT (autokontrol positif) — wajib persetujuan DPJP sebelum diserahkan');
      xmId = xm.id;
    }

    let tindakanId = null;
    if (p.komponen_layanan_id) {
      tindakanId = await tagihLayanan(conn, { layananId: p.komponen_layanan_id, kunjunganId: p.kunjungan_id, kelasId: p.kelas_id, unitId: p.kunjungan_unit_id, user, catatan: `BPPD ${p.no_permintaan} kantong ${kt.no_kantong}` });
    }
    const r = await query(
      `INSERT INTO darah_transfusi (permintaan_id, kantong_id, crossmatch_id, diserahkan_by, penerima, persetujuan_dpjp, tindakan_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, kt.id, xmId, user.id, data.penerima, data.persetujuan_dpjp ? 1 : 0, tindakanId],
      conn,
    );
    await query("UPDATE darah_kantong SET status = 'TERPAKAI', permintaan_id = ?, status_at = NOW() WHERE id = ?", [id, kt.id], conn);
    await perbaruiStatus(conn, id);
    return { id: r.insertId, peringatan: cek.peringatan };
  });
}

async function kunciTransfusi(conn, tid) {
  const t = await queryOne('SELECT t.*, dp.kunjungan_id FROM darah_transfusi t JOIN darah_permintaan dp ON dp.id = t.permintaan_id WHERE t.id = ? FOR UPDATE', [tid], conn);
  if (!t) throw NotFound('Transfusi');
  return t;
}

/** Kantong dikembalikan ke BDRS sebelum ditransfusikan. Layak → TERSEDIA, tidak layak → DIMUSNAHKAN. BPPD dibatalkan. */
export async function kembalikanKantong(tid, { alasan, layak }, user) {
  return transaction(async (conn) => {
    const t = await kunciTransfusi(conn, tid);
    if (t.status !== 'DISERAHKAN') throw Conflict('Hanya kantong yang belum mulai ditransfusikan yang bisa dikembalikan');
    const kt = await queryOne('SELECT * FROM darah_kantong WHERE id = ? FOR UPDATE', [t.kantong_id], conn);
    await batalkanTagihan(conn, t.tindakan_id);
    await query("UPDATE darah_transfusi SET status = 'DIKEMBALIKAN', kembali_alasan = ? WHERE id = ?", [alasan, tid], conn);
    const kedaluwarsa = String(kt.tgl_kedaluwarsa).slice(0, 10) < formatDate();
    if (layak && !kedaluwarsa) {
      await query("UPDATE darah_kantong SET status = 'TERSEDIA', permintaan_id = NULL, status_at = NOW(), status_alasan = ? WHERE id = ?", [`Kembali dari ruangan: ${alasan}`.slice(0, 255), kt.id], conn);
    } else {
      await query("UPDATE darah_kantong SET status = 'DIMUSNAHKAN', status_at = NOW(), status_alasan = ? WHERE id = ?", [`Kembali tidak layak pakai: ${alasan}`.slice(0, 255), kt.id], conn);
    }
    await perbaruiStatus(conn, t.permintaan_id);
    return { permintaan_id: t.permintaan_id, kantong_status: layak && !kedaluwarsa ? 'TERSEDIA' : 'DIMUSNAHKAN', oleh: user.id };
  });
}

export async function tambahObservasi(tid, data, user) {
  return transaction(async (conn) => {
    const t = await kunciTransfusi(conn, tid);
    const boleh = data.fase === 'PRA' ? ['DISERAHKAN', 'BERLANGSUNG'] : ['BERLANGSUNG', 'DIHENTIKAN', 'SELESAI'];
    if (!boleh.includes(t.status)) throw Conflict(`Observasi ${data.fase} tidak bisa dicatat saat transfusi berstatus ${t.status}`);
    const r = await query(
      'INSERT INTO darah_transfusi_obs (transfusi_id, fase, waktu, sistolik, diastolik, nadi, respirasi, suhu, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [tid, data.fase, data.waktu ?? formatDateTime(), data.sistolik ?? null, data.diastolik ?? null, data.nadi ?? null, data.respirasi ?? null, data.suhu ?? null, data.catatan ?? null, user.id],
      conn,
    );
    return { id: r.insertId, permintaan_id: t.permintaan_id };
  });
}

export async function mulaiTransfusi(tid, user) {
  return transaction(async (conn) => {
    const t = await kunciTransfusi(conn, tid);
    if (t.status !== 'DISERAHKAN') throw Conflict(`Transfusi berstatus ${t.status}`);
    const pra = await queryOne("SELECT id FROM darah_transfusi_obs WHERE transfusi_id = ? AND fase = 'PRA' LIMIT 1", [tid], conn);
    if (!pra) throw Conflict('Catat tanda vital PRA-transfusi terlebih dahulu');
    // Closed-loop (N3-14, migrasi 748): bila diwajibkan, mulai HANYA lewat verifikasi samping pasien
    // (pindai gelang + kantong + petugas kedua) — POST /bank-darah/samping-pasien/transfusi/:id/mulai.
    const aturan = await queryOne('SELECT wajib_verifikasi FROM darah_bedside_aturan WHERE id = 1', [], conn);
    if (!aturan || Number(aturan.wajib_verifikasi)) {
      throw Conflict('Transfusi wajib dimulai lewat verifikasi di samping pasien (menu Transfusi di Samping Pasien: pindai gelang + kantong, verifikasi petugas kedua)');
    }
    await query("UPDATE darah_transfusi SET status = 'BERLANGSUNG', mulai_at = NOW(), pelaksana_by = ? WHERE id = ?", [user.id, tid], conn);
    return t.permintaan_id;
  });
}

export async function selesaiTransfusi(tid, { volume_masuk_ml }) {
  return transaction(async (conn) => {
    const t = await kunciTransfusi(conn, tid);
    if (t.status !== 'BERLANGSUNG') throw Conflict(`Transfusi berstatus ${t.status}`);
    const pasca = await queryOne("SELECT id FROM darah_transfusi_obs WHERE transfusi_id = ? AND fase = 'PASCA' LIMIT 1", [tid], conn);
    if (!pasca) throw Conflict('Catat tanda vital PASCA-transfusi terlebih dahulu');
    await query("UPDATE darah_transfusi SET status = 'SELESAI', selesai_at = NOW(), volume_masuk_ml = ? WHERE id = ?", [volume_masuk_ml ?? null, tid], conn);
    return t.permintaan_id;
  });
}

/**
 * Catat reaksi transfusi. Bila `hentikan` dan transfusi masih berjalan → DIHENTIKAN.
 * Event 'darah.reaksi' { transfusiId, permintaanId, kunjunganId } dikirim setelah commit
 * (dapat didengar modul mutu/IKP atau notifikasi).
 */
export async function catatReaksi(tid, data) {
  return transaction(async (conn) => {
    const t = await kunciTransfusi(conn, tid);
    if (!['BERLANGSUNG', 'SELESAI', 'DIHENTIKAN'].includes(t.status)) throw Conflict('Reaksi hanya dicatat untuk transfusi yang sudah dimulai');
    const hentikan = Boolean(data.hentikan) && t.status === 'BERLANGSUNG';
    await query(
      `UPDATE darah_transfusi SET reaksi = 1, reaksi_jenis = ?, reaksi_gejala = ?, reaksi_tindakan = ?, reaksi_at = COALESCE(reaksi_at, NOW())
         ${hentikan ? ", status = 'DIHENTIKAN', selesai_at = NOW(), volume_masuk_ml = ?" : ''} WHERE id = ?`,
      [data.jenis, data.gejala, data.tindakan ?? null, ...(hentikan ? [data.volume_masuk_ml ?? null] : []), tid],
      conn,
    );
    onCommit(conn, () => emitEvent('darah.reaksi', { transfusiId: tid, permintaanId: t.permintaan_id, kunjunganId: t.kunjungan_id }));
    return t.permintaan_id;
  });
}

/** Batalkan permintaan (belum ada kantong yang diserahkan). Kantong yang dicadangkan dilepas. */
export async function batalPermintaan(id, alasan) {
  return transaction(async (conn) => {
    await kunciPermintaan(conn, id);
    const n = await queryOne(`SELECT COUNT(*) AS n FROM darah_transfusi WHERE permintaan_id = ? AND ${AKTIF_TRANSFUSI}`, [id], conn);
    if (Number(n.n)) throw Conflict('Sudah ada kantong yang diserahkan — kembalikan kantong terlebih dahulu');
    await query("UPDATE darah_kantong SET status = 'TERSEDIA', permintaan_id = NULL, status_at = NOW() WHERE permintaan_id = ? AND status = 'DICADANGKAN'", [id], conn);
    await query("UPDATE darah_permintaan SET status = 'BATAL', alasan_batal = ? WHERE id = ?", [alasan, id], conn);
  });
}

// =============================================================================
// STOK KANTONG
// =============================================================================
export async function listKantong({ status, komponen_id, golongan, rhesus, q, page = 1, limit = 50 }) {
  await tandaiKedaluwarsa();
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('kt.status IN (?)');
    params.push(String(status).split(','));
  }
  if (komponen_id) {
    where.push('kt.komponen_id = ?');
    params.push(komponen_id);
  }
  if (golongan) {
    where.push('kt.golongan = ?');
    params.push(golongan);
  }
  if (rhesus) {
    where.push('kt.rhesus = ?');
    params.push(rhesus);
  }
  if (q) {
    where.push('(kt.no_kantong LIKE ? OR kt.no_dokumen LIKE ? OR kt.sumber LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(
      `SELECT kt.*, dk.kode AS komponen_kode, dk.nama AS komponen_nama, dp.no_permintaan, DATEDIFF(kt.tgl_kedaluwarsa, CURDATE()) AS sisa_hari
         FROM darah_kantong kt JOIN darah_komponen dk ON dk.id = kt.komponen_id LEFT JOIN darah_permintaan dp ON dp.id = kt.permintaan_id
        WHERE ${w} ORDER BY FIELD(kt.status,'TERSEDIA','DICADANGKAN','KEDALUWARSA','TERPAKAI','DIKEMBALIKAN','DIMUSNAHKAN'), kt.tgl_kedaluwarsa, kt.id LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM darah_kantong kt WHERE ${w}`, params),
  ]);
  return { rows, total: Number(total.total) };
}

/** Penerimaan kantong dari UTD (satu dokumen serah terima, banyak kantong). */
export async function terimaKantong({ sumber, no_dokumen, kantong }, user) {
  return transaction(async (conn) => {
    const hariIni = formatDate();
    const ids = [];
    const nomor = new Set();
    for (const k of kantong) {
      const no = k.no_kantong.trim().toUpperCase();
      if (nomor.has(no)) throw BadRequest(`No. kantong ${no} tercantum dua kali`);
      nomor.add(no);
      if (!k.lolos_imltd) throw BadRequest(`Kantong ${no}: hanya kantong yang lolos uji saring IMLTD (non-reaktif) yang boleh diterima`);
      if (k.tgl_kedaluwarsa < hariIni) throw BadRequest(`Kantong ${no} sudah kedaluwarsa`);
      if (k.tgl_aftap && k.tgl_aftap > k.tgl_kedaluwarsa) throw BadRequest(`Kantong ${no}: tanggal aftap setelah tanggal kedaluwarsa`);
      if (k.tgl_aftap && k.tgl_aftap > hariIni) throw BadRequest(`Kantong ${no}: tanggal aftap (pengambilan darah donor) tidak boleh di masa depan`);
      const komp = await queryOne('SELECT id FROM darah_komponen WHERE id = ? AND aktif = 1', [k.komponen_id], conn);
      if (!komp) throw BadRequest(`Kantong ${no}: komponen tidak valid`);
      const dup = await queryOne('SELECT id FROM darah_kantong WHERE no_kantong = ?', [no], conn);
      if (dup) throw Conflict(`No. kantong ${no} sudah terdaftar`);
      const r = await query(
        `INSERT INTO darah_kantong (no_kantong, komponen_id, golongan, rhesus, volume_ml, tgl_aftap, tgl_kedaluwarsa, sumber, no_dokumen, lolos_imltd, diterima_by, catatan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [no, komp.id, k.golongan, k.rhesus, k.volume_ml ?? null, k.tgl_aftap ?? null, k.tgl_kedaluwarsa, sumber, no_dokumen ?? null, user.id, k.catatan ?? null],
        conn,
      );
      ids.push(r.insertId);
    }
    return ids;
  });
}

/** Pemusnahan (berita acara) atau pengembalian ke UTD. */
export async function keluarkanKantong(kantongId, { aksi, alasan, no_berita_acara }) {
  return transaction(async (conn) => {
    const kt = await queryOne('SELECT * FROM darah_kantong WHERE id = ? FOR UPDATE', [kantongId], conn);
    if (!kt) throw NotFound('Kantong darah');
    if (!['TERSEDIA', 'KEDALUWARSA'].includes(kt.status)) throw Conflict(`Kantong berstatus ${kt.status} — lepas cadangan terlebih dahulu bila dicadangkan`);
    const status = aksi === 'MUSNAHKAN' ? 'DIMUSNAHKAN' : 'DIKEMBALIKAN';
    await query('UPDATE darah_kantong SET status = ?, status_at = NOW(), status_alasan = ?, no_berita_acara = ?, permintaan_id = NULL WHERE id = ?', [status, alasan, no_berita_acara ?? null, kt.id], conn);
    return status;
  });
}

// =============================================================================
// LAPORAN
// =============================================================================
/** Stok per komponen × golongan × rhesus. */
export async function laporanStok() {
  await tandaiKedaluwarsa();
  return query(
    `SELECT dk.id AS komponen_id, dk.kode AS komponen_kode, dk.nama AS komponen_nama, kt.golongan, kt.rhesus,
            SUM(kt.status = 'TERSEDIA') AS tersedia, SUM(kt.status = 'DICADANGKAN') AS dicadangkan,
            SUM(kt.status = 'TERSEDIA' AND kt.tgl_kedaluwarsa <= DATE_ADD(CURDATE(), INTERVAL 3 DAY)) AS segera_kedaluwarsa,
            SUM(kt.status = 'KEDALUWARSA') AS kedaluwarsa
       FROM darah_kantong kt JOIN darah_komponen dk ON dk.id = kt.komponen_id
      WHERE kt.status IN ('TERSEDIA','DICADANGKAN','KEDALUWARSA')
      GROUP BY dk.id, dk.kode, dk.nama, kt.golongan, kt.rhesus
      ORDER BY dk.kode, FIELD(kt.golongan,'O','A','B','AB'), kt.rhesus DESC`,
  );
}

/**
 * Pemakaian per periode per komponen + rasio C/T (crossmatch/transfusi) —
 * indikator efisiensi BDRS (ideal ≤ 2,0) — dan daftar rinci transfusi.
 */
export async function laporanPemakaian(dari, sampai) {
  const a = `${dari} 00:00:00`;
  const b = `${sampai} 23:59:59`;
  const per = await query(
    `SELECT dk.id, dk.kode, dk.nama, dk.perlu_crossmatch,
       (SELECT COUNT(*) FROM darah_permintaan p WHERE p.komponen_id = dk.id AND p.status <> 'BATAL' AND p.created_at BETWEEN ? AND ?) AS permintaan,
       (SELECT COALESCE(SUM(p.jumlah_kantong),0) FROM darah_permintaan p WHERE p.komponen_id = dk.id AND p.status <> 'BATAL' AND p.created_at BETWEEN ? AND ?) AS kantong_diminta,
       (SELECT COUNT(*) FROM darah_kantong k WHERE k.komponen_id = dk.id AND k.diterima_at BETWEEN ? AND ?) AS diterima,
       (SELECT COUNT(*) FROM darah_transfusi t JOIN darah_kantong k ON k.id = t.kantong_id WHERE k.komponen_id = dk.id AND t.status <> 'DIKEMBALIKAN' AND t.diserahkan_at BETWEEN ? AND ?) AS diserahkan,
       (SELECT COUNT(*) FROM darah_crossmatch x JOIN darah_kantong k ON k.id = x.kantong_id WHERE k.komponen_id = dk.id AND x.diperiksa_at BETWEEN ? AND ?) AS crossmatch,
       (SELECT COUNT(*) FROM darah_transfusi t JOIN darah_kantong k ON k.id = t.kantong_id WHERE k.komponen_id = dk.id AND t.reaksi = 1 AND t.diserahkan_at BETWEEN ? AND ?) AS reaksi,
       (SELECT COUNT(*) FROM darah_kantong k WHERE k.komponen_id = dk.id AND k.status = 'DIMUSNAHKAN' AND k.status_at BETWEEN ? AND ?) AS dimusnahkan,
       (SELECT COUNT(*) FROM darah_kantong k WHERE k.komponen_id = dk.id AND k.status = 'DIKEMBALIKAN' AND k.status_at BETWEEN ? AND ?) AS dikembalikan_utd
     FROM darah_komponen dk ORDER BY dk.kode`,
    [a, b, a, b, a, b, a, b, a, b, a, b, a, b, a, b],
  );
  const komponen = per.map((r) => {
    const n = (v) => Number(v ?? 0);
    const out = { ...r, permintaan: n(r.permintaan), kantong_diminta: n(r.kantong_diminta), diterima: n(r.diterima), diserahkan: n(r.diserahkan), crossmatch: n(r.crossmatch), reaksi: n(r.reaksi), dimusnahkan: n(r.dimusnahkan), dikembalikan_utd: n(r.dikembalikan_utd) };
    out.rasio_ct = r.perlu_crossmatch && out.diserahkan ? Math.round((out.crossmatch / out.diserahkan) * 100) / 100 : null;
    return out;
  });
  const rinci = await query(
    `SELECT t.id, t.diserahkan_at, t.status, t.reaksi, t.reaksi_jenis, kt.no_kantong, kt.golongan, kt.rhesus, dk.kode AS komponen_kode,
            dp.no_permintaan, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama
       FROM darah_transfusi t JOIN darah_kantong kt ON kt.id = t.kantong_id JOIN darah_komponen dk ON dk.id = kt.komponen_id
       JOIN darah_permintaan dp ON dp.id = t.permintaan_id JOIN kunjungan k ON k.id = dp.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = dp.unit_id
      WHERE t.diserahkan_at BETWEEN ? AND ? ORDER BY t.diserahkan_at LIMIT 5000`,
    [a, b],
  );
  return { komponen, rinci };
}
