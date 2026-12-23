/**
 * AMBULANS — logika bisnis order perjalanan (lihat migrasi 277_ambulans.sql).
 *
 *   MENUNGGU ─tugaskan─▶ DITUGASKAN ─berangkat─▶ BERANGKAT ─tiba─▶ TIBA ─selesai─▶ SELESAI
 *       └───────────── batal (sebelum berangkat) ─────────────▶ BATAL
 *
 *  - tugaskan : armada SIAP & aktif (jenis cocok dengan jenis order), minimal satu SOPIR,
 *               kru tidak sedang bertugas di order lain → armada BERTUGAS
 *  - berangkat: km awal ≥ odometer terakhir armada
 *  - selesai  : km akhir ≥ km awal; tarif dihitung; bila tertaut kunjungan → item tagihan
 *               (sumber LAINNYA, ref ambulans_order) di transaksi yang sama;
 *               armada SIAP & odometer diperbarui
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { addItem } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';

// =============================================================================
// FUNGSI MURNI (diuji di tests/ambulans.test.js)
// =============================================================================

export const AKTIF = ['DITUGASKAN', 'BERANGKAT', 'TIBA'];

/** Mobil jenazah hanya untuk order jenazah, dan order jenazah wajib memakai mobil jenazah. */
export function assertArmadaCocok(jenisOrder, jenisArmada) {
  if (jenisOrder === 'JENAZAH' && jenisArmada !== 'JENAZAH') throw Conflict('Order jenazah harus memakai mobil jenazah');
  if (jenisOrder !== 'JENAZAH' && jenisArmada === 'JENAZAH') throw Conflict('Mobil jenazah tidak boleh dipakai mengangkut pasien');
}

/** Jarak yang ditagihkan: odometer (km akhir − km awal) bila ada, jika tidak perkiraan jarak. */
export function kmTagih({ km_awal, km_akhir, jarak_km }) {
  if (km_awal != null && km_akhir != null) {
    if (Number(km_akhir) < Number(km_awal)) throw BadRequest('Km akhir tidak boleh lebih kecil dari km awal');
    return Number(km_akhir) - Number(km_awal);
  }
  return jarak_km != null ? Number(jarak_km) : 0;
}

/**
 * Hitung tarif ambulans.
 *   FLAT  : tarif layanan (bila ada) atau tarif dasar
 *   PER_KM: tarif dasar + tarif per km × max(0, ceil(km) − km termasuk)
 * @returns {number} dibulatkan ke rupiah
 */
export function hitungTarifAmbulans(aturan, km, tarifLayanan = null) {
  if (!aturan) return 0;
  const dasar = Number(aturan.tarif_dasar ?? 0);
  if (aturan.metode === 'FLAT') return Math.round(tarifLayanan != null && aturan.layanan_id ? Number(tarifLayanan) : dasar);
  if (aturan.metode === 'PER_KM') {
    const lebih = Math.max(0, Math.ceil(Number(km ?? 0) - 1e-9) - Number(aturan.km_termasuk ?? 0));
    return Math.round(dasar + Number(aturan.tarif_per_km ?? 0) * lebih);
  }
  throw BadRequest(`Metode tarif ${aturan.metode} tidak dikenal`);
}

// =============================================================================
// QUERY
// =============================================================================

const ORDER_COLS = `o.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, k.no_registrasi,
  a.kode AS armada_kode, a.no_polisi, a.nama AS armada_nama, a.jenis AS armada_jenis,
  u.nama AS pemohon_unit_nama, t.nama AS tarif_nama, t.metode AS tarif_metode, g.nama AS dibuat_oleh`;
const ORDER_FROM = `ambulans_order o
  LEFT JOIN pasien p ON p.id = o.pasien_id
  LEFT JOIN kunjungan k ON k.id = o.kunjungan_id
  LEFT JOIN ambulans_armada a ON a.id = o.armada_id
  LEFT JOIN unit u ON u.id = o.pemohon_unit_id
  LEFT JOIN ambulans_tarif t ON t.id = o.tarif_id
  LEFT JOIN pengguna g ON g.id = o.created_by`;

export function listOrder({ dari, sampai, status, q, armada_id }) {
  const where = ['DATE(o.waktu_diminta) BETWEEN ? AND ?'];
  const params = [dari, sampai];
  if (status) {
    where.push('o.status IN (?)');
    params.push(String(status).split(','));
  }
  if (armada_id) {
    where.push('o.armada_id = ?');
    params.push(armada_id);
  }
  if (q) {
    where.push('(o.no_order LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR o.nama_penumpang LIKE ? OR o.alamat_tujuan LIKE ?)');
    params.push(...Array(5).fill(`%${q}%`));
  }
  // Order aktif selalu ikut tampil walau di luar rentang tanggal (agar tidak "hilang" dari papan).
  return query(
    `SELECT ${ORDER_COLS} FROM ${ORDER_FROM} WHERE (${where.join(' AND ')}) OR (o.status IN ('MENUNGGU','DITUGASKAN','BERANGKAT','TIBA') AND ? = 1)
      ORDER BY FIELD(o.status,'MENUNGGU','DITUGASKAN','BERANGKAT','TIBA','SELESAI','BATAL'), o.prioritas = 'GAWAT_DARURAT' DESC, o.waktu_diminta DESC LIMIT 300`,
    [...params, status || q || armada_id ? 0 : 1],
  );
}

export async function getOrder(id, conn) {
  const o = await queryOne(`SELECT ${ORDER_COLS} FROM ${ORDER_FROM} WHERE o.id = ?`, [id], conn);
  if (!o) throw NotFound('Order ambulans');
  o.kru = await query(
    `SELECT ok.kru_id, kr.nama, kr.peran, kr.no_hp, kr.no_sim, ${NAMA_NAKES_SQL('n')} AS nakes_nama
       FROM ambulans_order_kru ok JOIN ambulans_kru kr ON kr.id = ok.kru_id LEFT JOIN nakes n ON n.id = kr.nakes_id
      WHERE ok.order_id = ? ORDER BY FIELD(kr.peran,'SOPIR','DOKTER','PERAWAT','BIDAN','LAINNYA'), kr.nama`,
    [id],
    conn,
  );
  return o;
}

/** Kunjungan pasien yang bisa ditautkan (60 hari terakhir, tidak batal). */
export function kunjunganPasien(pasienId) {
  return query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, u.nama AS unit_nama, t.status AS tagihan_status
       FROM kunjungan k JOIN unit u ON u.id = k.unit_id LEFT JOIN tagihan t ON t.kunjungan_id = k.id
      WHERE k.pasien_id = ? AND k.status <> 'BATAL' AND k.waktu_daftar >= DATE_SUB(NOW(), INTERVAL 60 DAY)
      ORDER BY k.waktu_daftar DESC LIMIT 20`,
    [pasienId],
  );
}

// =============================================================================
// ALUR ORDER
// =============================================================================

export async function buatOrder(b, user) {
  return transaction(async (conn) => {
    if (b.kunjungan_id) {
      const k = await queryOne('SELECT id, pasien_id, status FROM kunjungan WHERE id = ?', [b.kunjungan_id], conn);
      if (!k) throw NotFound('Kunjungan');
      if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
      if (b.pasien_id && Number(k.pasien_id) !== Number(b.pasien_id)) throw BadRequest('Kunjungan bukan milik pasien yang dipilih');
      b.pasien_id = k.pasien_id;
    }
    if (!b.pasien_id && !b.nama_penumpang) throw BadRequest('Pilih pasien atau isi nama penumpang');
    if (b.tarif_id) await aturanTarif(conn, b.tarif_id);
    const no = await nextDailyNo(conn, 'AMB');
    const r = await query(
      `INSERT INTO ambulans_order (no_order, jenis, prioritas, pasien_id, kunjungan_id, nama_penumpang, no_hp, alamat_jemput, alamat_tujuan, tujuan_faskes,
                                   jarak_km, waktu_diminta, pemohon_unit_id, pemohon_nama, catatan, tarif_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.jenis, b.prioritas, b.pasien_id ?? null, b.kunjungan_id ?? null, b.nama_penumpang ?? null, b.no_hp ?? null, b.alamat_jemput, b.alamat_tujuan,
        b.tujuan_faskes ?? null, b.jarak_km ?? null, b.waktu_diminta ?? formatDateTime(), b.pemohon_unit_id ?? null, b.pemohon_nama ?? null, b.catatan ?? null,
        b.tarif_id ?? null, user.id],
      conn,
    );
    return { id: r.insertId, no_order: no };
  });
}

async function aturanTarif(conn, id) {
  const t = await queryOne('SELECT * FROM ambulans_tarif WHERE id = ? AND aktif = 1', [id], conn);
  if (!t) throw BadRequest('Aturan tarif ambulans tidak ditemukan / nonaktif');
  return t;
}

async function kunciOrder(conn, id, statusBoleh) {
  const o = await queryOne('SELECT * FROM ambulans_order WHERE id = ? FOR UPDATE', [id], conn);
  if (!o) throw NotFound('Order ambulans');
  if (!statusBoleh.includes(o.status)) throw Conflict(`Order berstatus ${o.status}`);
  return o;
}

export async function tugaskan(id, b) {
  return transaction(async (conn) => {
    const o = await kunciOrder(conn, id, ['MENUNGGU', 'DITUGASKAN']);
    const a = await queryOne('SELECT * FROM ambulans_armada WHERE id = ? FOR UPDATE', [b.armada_id], conn);
    if (!a || !a.aktif) throw BadRequest('Armada tidak ditemukan / nonaktif');
    assertArmadaCocok(o.jenis, a.jenis);
    // Penugasan ulang (ganti armada) sebelum berangkat diperbolehkan.
    const armadaLama = o.status === 'DITUGASKAN' ? o.armada_id : null;
    if (Number(armadaLama) !== Number(a.id) && a.status !== 'SIAP') throw Conflict(`Armada ${a.no_polisi} sedang ${a.status.toLowerCase()}`);

    const kruIds = [...new Set(b.kru_ids.map(Number))];
    // FOR UPDATE: dua penugasan bersamaan untuk kru yang sama diserialkan, sehingga
    // pemeriksaan "kru sedang bertugas" di bawah tidak bisa lolos dua-duanya.
    const kru = await query('SELECT id, nama, peran, aktif, sim_berlaku FROM ambulans_kru WHERE id IN (?) ORDER BY id FOR UPDATE', [kruIds], conn);
    if (kru.length !== kruIds.length || kru.some((k) => !k.aktif)) throw BadRequest('Sebagian kru tidak ditemukan / nonaktif');
    const sopir = kru.filter((k) => k.peran === 'SOPIR');
    if (!sopir.length) throw BadRequest('Minimal satu sopir harus ditugaskan');
    const hariIni = formatDate();
    const simMati = sopir.filter((k) => k.sim_berlaku && String(k.sim_berlaku).slice(0, 10) < hariIni);
    if (simMati.length) throw Conflict(`SIM sopir ${simMati.map((k) => k.nama).join(', ')} sudah tidak berlaku`);
    const sibuk = await query(
      `SELECT kr.nama, o.no_order FROM ambulans_order_kru ok JOIN ambulans_order o ON o.id = ok.order_id JOIN ambulans_kru kr ON kr.id = ok.kru_id
        WHERE ok.kru_id IN (?) AND o.id <> ? AND o.status IN (?)`,
      [kruIds, id, AKTIF],
      conn,
    );
    if (sibuk.length) throw Conflict(`Kru sedang bertugas: ${sibuk.map((s) => `${s.nama} (${s.no_order})`).join(', ')}`);
    const tarifId = b.tarif_id ?? o.tarif_id;
    if (tarifId) await aturanTarif(conn, tarifId);

    if (armadaLama && Number(armadaLama) !== Number(a.id)) await query("UPDATE ambulans_armada SET status = 'SIAP' WHERE id = ? AND status = 'BERTUGAS'", [armadaLama], conn);
    await query("UPDATE ambulans_armada SET status = 'BERTUGAS' WHERE id = ?", [a.id], conn);
    await query('DELETE FROM ambulans_order_kru WHERE order_id = ?', [id], conn);
    for (const k of kruIds) await query('INSERT INTO ambulans_order_kru (order_id, kru_id) VALUES (?, ?)', [id, k], conn);
    await query("UPDATE ambulans_order SET status = 'DITUGASKAN', armada_id = ?, tarif_id = ?, ditugaskan_at = COALESCE(ditugaskan_at, NOW()) WHERE id = ?", [a.id, tarifId ?? null, id], conn);
  });
}

export async function berangkat(id, b) {
  return transaction(async (conn) => {
    const o = await kunciOrder(conn, id, ['DITUGASKAN']);
    const a = await queryOne('SELECT km_terakhir FROM ambulans_armada WHERE id = ? FOR UPDATE', [o.armada_id], conn);
    if (Number(b.km_awal) < Number(a.km_terakhir)) throw BadRequest(`Km awal tidak boleh lebih kecil dari odometer terakhir armada (${a.km_terakhir})`);
    await query("UPDATE ambulans_order SET status = 'BERANGKAT', berangkat_at = ?, km_awal = ? WHERE id = ?", [b.waktu ?? formatDateTime(), b.km_awal, id], conn);
  });
}

export async function tiba(id, b) {
  return transaction(async (conn) => {
    const o = await kunciOrder(conn, id, ['BERANGKAT']);
    const waktu = b.waktu ?? formatDateTime();
    if (waktu < String(o.berangkat_at)) throw BadRequest('Waktu tiba sebelum waktu berangkat');
    await query("UPDATE ambulans_order SET status = 'TIBA', tiba_at = ? WHERE id = ?", [waktu, id], conn);
  });
}

export async function selesai(id, b, user) {
  return transaction(async (conn) => {
    const o = await kunciOrder(conn, id, ['TIBA']);
    const waktu = b.waktu ?? formatDateTime();
    if (waktu < String(o.tiba_at)) throw BadRequest('Waktu kembali sebelum waktu tiba');
    const km = kmTagih({ km_awal: o.km_awal, km_akhir: b.km_akhir, jarak_km: o.jarak_km });
    const tarifId = b.tarif_id ?? o.tarif_id;
    let total = 0;
    let aturan = null;
    let kunjungan = null;
    if (o.kunjungan_id) kunjungan = await queryOne('SELECT id, kelas_id, unit_id FROM kunjungan WHERE id = ?', [o.kunjungan_id], conn);
    if (tarifId) {
      aturan = await aturanTarif(conn, tarifId);
      const tl = aturan.layanan_id ? (await getTarif(aturan.layanan_id, kunjungan?.kelas_id ?? null, formatDate(), conn)).tarif : null;
      total = hitungTarifAmbulans(aturan, km, tl);
    }
    let ditagihkan = 0;
    if (kunjungan && total > 0) {
      const desk = `Ambulans ${o.no_order} — ${aturan.nama}${aturan.metode === 'PER_KM' ? ` (${km} km)` : ''}`;
      await addItem(conn, { kunjunganId: kunjungan.id, sumber: 'LAINNYA', refTipe: 'ambulans_order', refId: o.id, deskripsi: desk, unitId: kunjungan.unit_id, qty: 1, harga: total, waktu });
      ditagihkan = 1;
    }
    await query(
      `UPDATE ambulans_order SET status = 'SELESAI', kembali_at = ?, km_akhir = ?, bbm_liter = ?, bbm_biaya = ?, km_tagih = ?, total_tarif = ?, tarif_id = ?, ditagihkan = ?,
              catatan = COALESCE(?, catatan) WHERE id = ?`,
      [waktu, b.km_akhir ?? null, b.bbm_liter ?? null, b.bbm_biaya ?? null, km, total, tarifId ?? null, ditagihkan, b.catatan ?? null, id],
      conn,
    );
    await query("UPDATE ambulans_armada SET status = IF(status = 'BERTUGAS', 'SIAP', status), km_terakhir = GREATEST(km_terakhir, ?) WHERE id = ?", [b.km_akhir ?? 0, o.armada_id], conn);
    return { km_tagih: km, total_tarif: total, ditagihkan: Boolean(ditagihkan), petugas: user.id };
  });
}

export async function batal(id, alasan) {
  return transaction(async (conn) => {
    const o = await kunciOrder(conn, id, ['MENUNGGU', 'DITUGASKAN']);
    if (o.armada_id) await query("UPDATE ambulans_armada SET status = 'SIAP' WHERE id = ? AND status = 'BERTUGAS'", [o.armada_id], conn);
    await query("UPDATE ambulans_order SET status = 'BATAL', alasan_batal = ? WHERE id = ?", [alasan, id], conn);
  });
}

/** Laporan pemakaian armada per periode (order SELESAI). */
export async function laporan(dari, sampai) {
  const [perArmada, perJenis, total] = await Promise.all([
    query(
      `SELECT a.id, a.kode, a.no_polisi, a.nama, a.jenis, COUNT(o.id) AS perjalanan,
              COALESCE(SUM(o.km_akhir - o.km_awal), 0) AS km_tempuh, COALESCE(SUM(o.bbm_liter), 0) AS bbm_liter,
              COALESCE(SUM(o.bbm_biaya), 0) AS bbm_biaya, COALESCE(SUM(o.total_tarif), 0) AS pendapatan,
              COALESCE(SUM(TIMESTAMPDIFF(MINUTE, o.berangkat_at, o.kembali_at)), 0) AS menit_bertugas
         FROM ambulans_armada a
         LEFT JOIN ambulans_order o ON o.armada_id = a.id AND o.status = 'SELESAI' AND DATE(o.berangkat_at) BETWEEN ? AND ?
        GROUP BY a.id ORDER BY a.kode`,
      [dari, sampai],
    ),
    query(
      `SELECT jenis, COUNT(*) AS jumlah, SUM(status = 'SELESAI') AS selesai, SUM(status = 'BATAL') AS batal,
              ROUND(AVG(CASE WHEN status = 'SELESAI' AND prioritas = 'GAWAT_DARURAT' THEN TIMESTAMPDIFF(MINUTE, waktu_diminta, berangkat_at) END), 1) AS respon_gd_menit
         FROM ambulans_order WHERE DATE(waktu_diminta) BETWEEN ? AND ? GROUP BY jenis ORDER BY jenis`,
      [dari, sampai],
    ),
    queryOne(
      `SELECT COUNT(*) AS order_total, SUM(status = 'SELESAI') AS selesai, SUM(status = 'BATAL') AS batal,
              ROUND(AVG(CASE WHEN status = 'SELESAI' THEN TIMESTAMPDIFF(MINUTE, waktu_diminta, berangkat_at) END), 1) AS rata_respon_menit
         FROM ambulans_order WHERE DATE(waktu_diminta) BETWEEN ? AND ?`,
      [dari, sampai],
    ),
  ]);
  const n = (v) => Number(v ?? 0);
  return {
    per_armada: perArmada.map((r) => ({ ...r, perjalanan: n(r.perjalanan), km_tempuh: n(r.km_tempuh), bbm_liter: n(r.bbm_liter), bbm_biaya: n(r.bbm_biaya), pendapatan: n(r.pendapatan), menit_bertugas: n(r.menit_bertugas) })),
    per_jenis: perJenis.map((r) => ({ ...r, jumlah: n(r.jumlah), selesai: n(r.selesai), batal: n(r.batal), respon_gd_menit: r.respon_gd_menit == null ? null : n(r.respon_gd_menit) })),
    total: { order_total: n(total.order_total), selesai: n(total.selesai), batal: n(total.batal), rata_respon_menit: total.rata_respon_menit == null ? null : n(total.rata_respon_menit) },
  };
}
