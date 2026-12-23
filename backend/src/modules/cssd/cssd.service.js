/**
 * CSSD — logika bisnis siklus pemrosesan ulang alat (lihat migrasi 276_cssd.sql).
 *
 * Status paket:
 *   DITERIMA ─cuci─▶ DICUCI ─kemas─▶ DIKEMAS ─load─▶ STERILISASI ─rilis─▶ STERIL ─distribusi─▶ DIDISTRIBUSIKAN
 *                                       ▲                 │ load GAGAL (indikator kimia/biologis)
 *                                       └─────────────────┘ (kembali dikemas ulang & disterilkan ulang)
 *   STERIL / DIDISTRIBUSIKAN ─indikator biologis gagal─▶ RECALL ─kembali─▶ DITARIK (+ paket baru DITERIMA)
 *   STERIL / DIDISTRIBUSIKAN ─kedaluwarsa / kemasan rusak─▶ PROSES_ULANG (+ paket baru DITERIMA)
 *
 * Aturan keselamatan yang ditegakkan server:
 *  - Sterilisator uap pra-vakum tidak boleh memulai load sebelum uji Bowie-Dick hari itu LULUS.
 *  - Metode sterilisasi set harus sama dengan metode mesin (alat tidak tahan panas tidak masuk autoclave).
 *  - Load hanya DIRILIS bila indikator kimia eksternal & internal LULUS (dan biologis tidak GAGAL).
 *  - Load tidak bisa DIRILIS sebelum durasi siklus yang dicatat tercapai (dihitung dengan jam server
 *    sejak mulai_at); siklus yang dihentikan/gagal (hasil GAGAL) tetap boleh dicatat lebih awal.
 *  - Paket kedaluwarsa / dari load yang tidak dirilis / ditarik tidak bisa didistribusikan.
 *  - Indikator biologis GAGAL setelah rilis → recall otomatis seluruh paket load tsb (gudang & unit).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate, formatDateCompact, formatDateTime } from '../../utils/date.js';
import { likeParam } from '../../core/http.js';

// =============================================================================
// FUNGSI MURNI (diuji di tests/cssd.test.js)
// =============================================================================

/** Tanggal kedaluwarsa (YYYY-MM-DD) = tanggal steril + masa simpan (hari). */
export function hitungKedaluwarsa(tglSteril, masaHari) {
  const s = typeof tglSteril === 'string' ? tglSteril.slice(0, 10) : formatDate(tglSteril);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw BadRequest('Tanggal steril tidak valid');
  const n = Number(masaHari);
  if (!Number.isInteger(n) || n < 1) throw BadRequest('Masa simpan kemasan harus ≥ 1 hari');
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Status masa simpan relatif terhadap `hariIni` (YYYY-MM-DD): KEDALUWARSA | SEGERA (≤ ambang hari) | AMAN. */
export function statusKedaluwarsa(kedaluwarsa, hariIni = formatDate(), ambang = 3) {
  if (!kedaluwarsa) return null;
  const exp = String(kedaluwarsa).slice(0, 10);
  if (exp < hariIni) return 'KEDALUWARSA';
  const sisa = Math.round((Date.parse(`${exp}T00:00:00Z`) - Date.parse(`${hariIni}T00:00:00Z`)) / 86_400_000);
  return sisa <= ambang ? 'SEGERA' : 'AMAN';
}

/**
 * Keputusan rilis load dari hasil indikator.
 * @returns {'DIRILIS'|'GAGAL'}
 */
export function evaluasiLoad({ ik_eksternal, ik_internal, indikator_biologis }) {
  if (!ik_eksternal || !ik_internal) throw BadRequest('Hasil indikator kimia eksternal & internal wajib diisi');
  if (ik_eksternal === 'GAGAL' || ik_internal === 'GAGAL' || indikator_biologis === 'GAGAL') return 'GAGAL';
  return 'DIRILIS';
}

/**
 * Pesan penolakan bila load hendak DIRILIS sebelum durasi siklus tercapai, atau null bila boleh.
 * `berjalanDetik` dihitung server (TIMESTAMPDIFF mulai_at → NOW()), bukan dari jam klien.
 * Durasi tidak diketahui (null) → tidak ditahan; hasil GAGAL (siklus dihentikan/gagal) → tidak ditahan.
 * @param {{ hasil: 'DIRILIS'|'GAGAL', durasiMenit: number|null|undefined, berjalanDetik: number }} o
 */
export function tolakRilisDini({ hasil, durasiMenit, berjalanDetik }) {
  if (hasil !== 'DIRILIS' || durasiMenit == null || !(Number(durasiMenit) > 0)) return null;
  const perlu = Number(durasiMenit) * 60;
  const jalan = Math.max(0, Number(berjalanDetik) || 0);
  if (jalan >= perlu) return null;
  const sisa = Math.ceil((perlu - jalan) / 60);
  return `Siklus baru berjalan ${Math.floor(jalan / 60)} dari ${Number(durasiMenit)} menit — load belum bisa dirilis, tunggu ±${sisa} menit lagi. Bila siklus dihentikan/gagal, catat indikator GAGAL.`;
}

/** Mesin uap pra-vakum wajib uji Bowie-Dick harian sebelum load pertama. */
export const butuhBowieDick = (mesin) => mesin?.metode === 'UAP' && Boolean(Number(mesin?.pra_vakum ?? 1));

/**
 * Pilih paket yang harus ditarik dari sebuah load.
 * Paket di gudang (STERIL) → GUDANG_CSSD; sudah didistribusikan → UNIT penerima.
 * Paket yang sudah keluar dari siklus (DITARIK, PROSES_ULANG) atau gagal (kembali DIKEMAS) dilewati.
 */
export function pilihPaketRecall(pakets) {
  return (pakets ?? [])
    .filter((p) => p.status === 'STERIL' || p.status === 'DIDISTRIBUSIKAN')
    .map((p) => ({
      paket_id: p.id,
      lokasi: p.status === 'STERIL' ? 'GUDANG_CSSD' : 'UNIT',
      unit_id: p.status === 'DIDISTRIBUSIKAN' ? (p.distribusi_unit_id ?? null) : null,
      distribusi_id: p.status === 'DIDISTRIBUSIKAN' ? (p.distribusi_id ?? null) : null,
    }));
}

/** Alasan sebuah paket tidak boleh didistribusikan (null = boleh). */
export function alasanTolakDistribusi(p, hariIni = formatDate()) {
  if (!p) return 'tidak ditemukan';
  if (p.status !== 'STERIL') return `berstatus ${p.status}`;
  if (p.load_status !== 'DIRILIS') return `load ${p.no_load ?? ''} belum dirilis`.trim();
  if (p.indikator_biologis === 'GAGAL') return 'indikator biologis load GAGAL';
  if (!p.kedaluwarsa || String(p.kedaluwarsa).slice(0, 10) < hariIni) return 'sudah kedaluwarsa — proses ulang';
  return null;
}

// =============================================================================
// QUERY BANTU
// =============================================================================

const PAKET_COLS = `p.*, s.kode AS set_kode, s.nama AS set_nama, s.metode_default, ua.nama AS unit_asal_nama,
  l.no_load, l.status AS load_status, l.indikator_biologis, k.nama AS kemasan_nama,
  d.no_distribusi, d.unit_id AS distribusi_unit_id, ud.nama AS distribusi_unit_nama`;
const PAKET_FROM = `cssd_paket p
  JOIN cssd_set s ON s.id = p.set_id
  LEFT JOIN unit ua ON ua.id = p.unit_asal_id
  LEFT JOIN cssd_load l ON l.id = p.load_id
  LEFT JOIN cssd_kemasan k ON k.kode = p.kemasan
  LEFT JOIN cssd_distribusi d ON d.id = p.distribusi_id
  LEFT JOIN unit ud ON ud.id = d.unit_id`;

async function riwayat(conn, paketId, status, keterangan, userId) {
  await query('INSERT INTO cssd_paket_riwayat (paket_id, status, keterangan, pengguna_id) VALUES (?, ?, ?, ?)', [paketId, status, keterangan?.slice(0, 255) ?? null, userId ?? null], conn);
}

/** Kunci & ambil paket; pastikan semua ada dan berstatus `statusWajib`. */
async function kunciPaket(conn, ids, statusWajib) {
  const unik = [...new Set(ids.map(Number))];
  if (!unik.length) throw BadRequest('Pilih minimal satu paket');
  const rows = await query(`SELECT p.*, s.nama AS set_nama, s.metode_default, s.kemasan_default FROM cssd_paket p JOIN cssd_set s ON s.id = p.set_id WHERE p.id IN (?) FOR UPDATE`, [unik], conn);
  if (rows.length !== unik.length) throw NotFound('Sebagian paket');
  const salah = rows.filter((r) => r.status !== statusWajib);
  if (salah.length) throw Conflict(`Paket ${salah.map((r) => `${r.no_paket} (${r.status})`).join(', ')} tidak berstatus ${statusWajib}`);
  return rows;
}

/** Buat paket baru (siklus baru) untuk set yang sama — dipakai proses ulang & recall. */
async function paketPengganti(conn, lama, keterangan, userId) {
  const no = await nextDailyNo(conn, 'CS');
  const r = await query('INSERT INTO cssd_paket (no_paket, set_id, asal_paket_id, unit_asal_id, status) VALUES (?, ?, ?, ?, ?)', [no, lama.set_id, lama.id, lama.unit_asal_id, 'DITERIMA'], conn);
  await riwayat(conn, r.insertId, 'DITERIMA', `${keterangan} (dari ${lama.no_paket})`, userId);
  return { id: r.insertId, no_paket: no };
}

// =============================================================================
// PENERIMAAN → CUCI → KEMAS
// =============================================================================

export async function buatPenerimaan(b, user) {
  return transaction(async (conn) => {
    const unit = await queryOne('SELECT id FROM unit WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [b.unit_id], conn);
    if (!unit) throw BadRequest('Unit asal tidak ditemukan / tidak aktif');
    const total = b.items.reduce((n, i) => n + i.jumlah, 0);
    if (total > 200) throw BadRequest('Maksimal 200 paket dalam satu penerimaan');
    const no = await nextDailyNo(conn, 'CST');
    const pr = await query('INSERT INTO cssd_penerimaan (no_terima, unit_id, waktu, penyerah_nama, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?)', [
      no, b.unit_id, b.waktu ?? formatDateTime(), b.penyerah_nama ?? null, b.catatan ?? null, user.id,
    ], conn);
    const paket = [];
    for (const it of b.items) {
      const set = await queryOne('SELECT id, nama FROM cssd_set WHERE id = ? AND aktif = 1', [it.set_id], conn);
      if (!set) throw BadRequest(`Set #${it.set_id} tidak ditemukan / tidak aktif`);
      const ri = await query('INSERT INTO cssd_penerimaan_item (penerimaan_id, set_id, jumlah, kondisi, infeksius, catatan) VALUES (?, ?, ?, ?, ?, ?)', [
        pr.insertId, it.set_id, it.jumlah, it.kondisi, it.infeksius ? 1 : 0, it.catatan ?? null,
      ], conn);
      for (let i = 0; i < it.jumlah; i++) {
        const np = await nextDailyNo(conn, 'CS');
        const r = await query('INSERT INTO cssd_paket (no_paket, set_id, penerimaan_item_id, unit_asal_id, status) VALUES (?, ?, ?, ?, ?)', [np, it.set_id, ri.insertId, b.unit_id, 'DITERIMA'], conn);
        await riwayat(conn, r.insertId, 'DITERIMA', `Penerimaan ${no}${it.kondisi !== 'LENGKAP' ? ` — ${it.kondisi}` : ''}${it.infeksius ? ' — infeksius' : ''}`, user.id);
        paket.push({ id: r.insertId, no_paket: np, set_nama: set.nama });
      }
    }
    return { id: pr.insertId, no_terima: no, paket };
  });
}

export async function cuci(ids, metode, user) {
  return transaction(async (conn) => {
    const rows = await kunciPaket(conn, ids, 'DITERIMA');
    await query("UPDATE cssd_paket SET status = 'DICUCI', metode_cuci = ?, dicuci_at = NOW(), dicuci_oleh = ? WHERE id IN (?)", [metode, user.id, rows.map((r) => r.id)], conn);
    for (const r of rows) await riwayat(conn, r.id, 'DICUCI', `Dekontaminasi: ${metode}`, user.id);
    return { jumlah: rows.length };
  });
}

export async function kemas(ids, kemasan, user) {
  return transaction(async (conn) => {
    const rows = await kunciPaket(conn, ids, 'DICUCI');
    const out = [];
    for (const r of rows) {
      const kode = kemasan ?? r.kemasan_default;
      if (!kode) throw BadRequest(`Jenis kemasan untuk ${r.set_nama} belum ditentukan`);
      const k = await queryOne('SELECT kode FROM cssd_kemasan WHERE kode = ? AND aktif = 1', [kode], conn);
      if (!k) throw BadRequest(`Jenis kemasan ${kode} tidak dikenal / nonaktif`);
      await query("UPDATE cssd_paket SET status = 'DIKEMAS', kemasan = ?, dikemas_at = NOW(), dikemas_oleh = ? WHERE id = ?", [kode, user.id, r.id], conn);
      await riwayat(conn, r.id, 'DIKEMAS', `Kemasan ${kode}`, user.id);
      out.push(r.id);
    }
    return { jumlah: out.length };
  });
}

// =============================================================================
// BOWIE-DICK & LOAD STERILISASI
// =============================================================================

export async function catatBowieDick(b, user) {
  const tanggal = b.tanggal ?? formatDate();
  const m = await queryOne('SELECT id, metode, pra_vakum FROM cssd_mesin WHERE id = ? AND aktif = 1', [b.mesin_id]);
  if (!m) throw NotFound('Mesin sterilisator');
  if (!butuhBowieDick(m)) throw BadRequest('Uji Bowie-Dick hanya untuk sterilisator uap pra-vakum');
  // Uji ulang setelah GAGAL (mis. setelah perbaikan) menimpa hasil hari itu.
  await query(
    `INSERT INTO cssd_bowie_dick (mesin_id, tanggal, hasil, catatan, operator_id) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE hasil = VALUES(hasil), catatan = VALUES(catatan), operator_id = VALUES(operator_id), created_at = NOW()`,
    [b.mesin_id, tanggal, b.hasil, b.catatan ?? null, user.id],
  );
  return queryOne('SELECT * FROM cssd_bowie_dick WHERE mesin_id = ? AND tanggal = ?', [b.mesin_id, tanggal]);
}

export async function mulaiLoad(b, user) {
  return transaction(async (conn) => {
    const m = await queryOne('SELECT * FROM cssd_mesin WHERE id = ? AND aktif = 1 FOR UPDATE', [b.mesin_id], conn);
    if (!m) throw NotFound('Mesin sterilisator');
    if (m.status !== 'SIAP') throw Conflict(`Mesin sedang ${m.status.toLowerCase()}`);
    const tanggal = formatDate();
    if (butuhBowieDick(m)) {
      const bd = await queryOne('SELECT hasil FROM cssd_bowie_dick WHERE mesin_id = ? AND tanggal = ?', [m.id, tanggal], conn);
      if (!bd) throw Conflict(`Uji Bowie-Dick ${m.kode} hari ini belum dicatat`);
      if (bd.hasil !== 'LULUS') throw Conflict(`Uji Bowie-Dick ${m.kode} hari ini GAGAL — mesin tidak boleh dipakai`);
    }
    const rows = await kunciPaket(conn, b.paket_ids, 'DIKEMAS');
    const beda = rows.filter((r) => r.metode_default !== m.metode);
    if (beda.length) throw Conflict(`Metode sterilisasi tidak sesuai mesin (${m.metode}): ${[...new Set(beda.map((r) => `${r.set_nama} → ${r.metode_default}`))].join(', ')}`);

    const siklus = Number((await queryOne('SELECT COALESCE(MAX(siklus_ke), 0) + 1 AS n FROM cssd_load WHERE mesin_id = ? AND tanggal = ?', [m.id, tanggal], conn)).n);
    const noLoad = `${m.kode}-${formatDateCompact()}-${String(siklus).padStart(2, '0')}`;
    const l = await query('INSERT INTO cssd_load (no_load, mesin_id, tanggal, siklus_ke, metode, mulai_at, operator_id, catatan) VALUES (?, ?, ?, ?, ?, NOW(), ?, ?)', [
      noLoad, m.id, tanggal, siklus, m.metode, user.id, b.catatan ?? null,
    ], conn);
    await query("UPDATE cssd_paket SET status = 'STERILISASI', load_id = ? WHERE id IN (?)", [l.insertId, rows.map((r) => r.id)], conn);
    for (const r of rows) await riwayat(conn, r.id, 'STERILISASI', `Load ${noLoad}`, user.id);
    await query("UPDATE cssd_mesin SET status = 'DIPAKAI' WHERE id = ?", [m.id], conn);
    return { id: l.insertId, no_load: noLoad, siklus_ke: siklus };
  });
}

export async function selesaiLoad(id, b, user) {
  return transaction(async (conn) => {
    const l = await queryOne('SELECT *, TIMESTAMPDIFF(SECOND, mulai_at, NOW()) AS berjalan_detik FROM cssd_load WHERE id = ? FOR UPDATE', [id], conn);
    if (!l) throw NotFound('Load sterilisasi');
    if (l.status !== 'PROSES') throw Conflict(`Load sudah ${l.status}`);
    const hasil = evaluasiLoad(b);
    const dini = tolakRilisDini({ hasil, durasiMenit: b.durasi_menit, berjalanDetik: l.berjalan_detik });
    if (dini) throw new AppError(422, 'VALIDATION_ERROR', dini, { durasi_menit: dini });
    await query(
      `UPDATE cssd_load SET status = ?, selesai_at = NOW(), suhu_c = ?, tekanan_kpa = ?, durasi_menit = ?, ik_eksternal = ?, ik_internal = ?,
              indikator_biologis = ?, ib_dibaca_at = IF(? IS NULL, NULL, NOW()), catatan = COALESCE(?, catatan) WHERE id = ?`,
      [hasil, b.suhu_c ?? null, b.tekanan_kpa ?? null, b.durasi_menit ?? null, b.ik_eksternal, b.ik_internal, b.indikator_biologis ?? null, b.indikator_biologis ?? null, b.catatan ?? null, id],
      conn,
    );
    const pakets = await query('SELECT p.id, p.kemasan, k.masa_hari FROM cssd_paket p LEFT JOIN cssd_kemasan k ON k.kode = p.kemasan WHERE p.load_id = ? AND p.status = ? FOR UPDATE', [id, 'STERILISASI'], conn);
    const waktu = formatDateTime();
    for (const p of pakets) {
      if (hasil === 'DIRILIS') {
        const exp = hitungKedaluwarsa(waktu, p.masa_hari ?? 7);
        await query("UPDATE cssd_paket SET status = 'STERIL', tgl_steril = ?, kedaluwarsa = ? WHERE id = ?", [waktu, exp, p.id], conn);
        await riwayat(conn, p.id, 'STERIL', `Load ${l.no_load} dirilis, kedaluwarsa ${exp}`, user.id);
      } else {
        // Load gagal → paket dikemas ulang & disterilkan ulang di load lain.
        await query("UPDATE cssd_paket SET status = 'DIKEMAS', load_id = NULL WHERE id = ?", [p.id], conn);
        await riwayat(conn, p.id, 'DIKEMAS', `Load ${l.no_load} GAGAL — proses sterilisasi ulang`, user.id);
      }
    }
    await query("UPDATE cssd_mesin SET status = 'SIAP' WHERE id = ? AND status = 'DIPAKAI'", [l.mesin_id], conn);
    return { status: hasil, paket: pakets.length };
  });
}

/** Buat recall untuk seluruh paket load (di dalam transaksi). Idempoten per load. */
async function recallLoadTx(conn, l, alasan, user) {
  const ada = await queryOne('SELECT id, no_recall FROM cssd_recall WHERE load_id = ?', [l.id], conn);
  if (ada) return { id: ada.id, no_recall: ada.no_recall, jumlah: 0 };
  const pakets = await query(
    `SELECT p.id, p.status, p.distribusi_id, d.unit_id AS distribusi_unit_id FROM cssd_paket p LEFT JOIN cssd_distribusi d ON d.id = p.distribusi_id
      WHERE p.load_id = ? FOR UPDATE`,
    [l.id],
    conn,
  );
  const pilih = pilihPaketRecall(pakets);
  const no = await nextDailyNo(conn, 'CSR');
  const r = await query('INSERT INTO cssd_recall (no_recall, load_id, alasan, created_by) VALUES (?, ?, ?, ?)', [no, l.id, alasan.slice(0, 255), user.id], conn);
  for (const it of pilih) {
    await query('INSERT INTO cssd_recall_item (recall_id, paket_id, lokasi, unit_id, distribusi_id) VALUES (?, ?, ?, ?, ?)', [r.insertId, it.paket_id, it.lokasi, it.unit_id, it.distribusi_id], conn);
    await query("UPDATE cssd_paket SET status = 'RECALL' WHERE id = ?", [it.paket_id], conn);
    await riwayat(conn, it.paket_id, 'RECALL', `Recall ${no}: ${alasan}`, user.id);
  }
  await query("UPDATE cssd_load SET status = 'RECALL' WHERE id = ?", [l.id], conn);
  return { id: r.insertId, no_recall: no, jumlah: pilih.length };
}

/** Catat hasil indikator biologis (dibaca setelah inkubasi). GAGAL pada load yang sudah dirilis → recall otomatis. */
export async function catatIndikatorBiologis(id, hasil, user) {
  return transaction(async (conn) => {
    const l = await queryOne('SELECT * FROM cssd_load WHERE id = ? FOR UPDATE', [id], conn);
    if (!l) throw NotFound('Load sterilisasi');
    if (l.status === 'PROSES') throw Conflict('Selesaikan load terlebih dahulu');
    if (l.indikator_biologis && l.indikator_biologis !== hasil) throw Conflict(`Hasil indikator biologis sudah tercatat: ${l.indikator_biologis}`);
    if (l.indikator_biologis === hasil) return { status: l.status, recall: null };
    await query('UPDATE cssd_load SET indikator_biologis = ?, ib_dibaca_at = NOW() WHERE id = ?', [hasil, id], conn);
    if (hasil === 'GAGAL' && l.status === 'DIRILIS') {
      const recall = await recallLoadTx(conn, l, `Indikator biologis load ${l.no_load} GAGAL`, user);
      return { status: 'RECALL', recall };
    }
    return { status: l.status, recall: null };
  });
}

/** Recall manual oleh kepala CSSD (mis. temuan kerusakan mesin setelah load dirilis). */
export async function recallManual(id, alasan, user) {
  return transaction(async (conn) => {
    const l = await queryOne('SELECT * FROM cssd_load WHERE id = ? FOR UPDATE', [id], conn);
    if (!l) throw NotFound('Load sterilisasi');
    if (l.status !== 'DIRILIS') throw Conflict(`Recall hanya untuk load yang sudah dirilis (status ${l.status})`);
    return recallLoadTx(conn, l, alasan, user);
  });
}

export async function tanganiRecallItem(itemId, b, user) {
  return transaction(async (conn) => {
    const it = await queryOne('SELECT ri.*, r.status AS recall_status, r.no_recall FROM cssd_recall_item ri JOIN cssd_recall r ON r.id = ri.recall_id WHERE ri.id = ? FOR UPDATE', [itemId], conn);
    if (!it) throw NotFound('Item recall');
    if (it.recall_status !== 'TERBUKA') throw Conflict('Recall sudah ditutup');
    if (it.status_kembali !== 'BELUM') throw Conflict('Item recall sudah ditangani');
    const p = await queryOne('SELECT * FROM cssd_paket WHERE id = ? FOR UPDATE', [it.paket_id], conn);
    await query('UPDATE cssd_recall_item SET status_kembali = ?, ditangani_at = NOW(), catatan = ? WHERE id = ?', [b.status_kembali, b.catatan ?? null, itemId], conn);
    await query("UPDATE cssd_paket SET status = 'DITARIK' WHERE id = ?", [p.id], conn);
    const ket = b.status_kembali === 'DIKEMBALIKAN' ? `Kembali dari recall ${it.no_recall}` : `Recall ${it.no_recall}: SUDAH DIPAKAI — tindak lanjut PPI`;
    await riwayat(conn, p.id, 'DITARIK', ket, user.id);
    // Set fisik kembali ke CSSD → siklus baru (paket pengganti). Bila sudah dipakai, set kembali kotor lewat penerimaan biasa.
    const baru = b.status_kembali === 'DIKEMBALIKAN' ? await paketPengganti(conn, p, 'Proses ulang setelah recall', user.id) : null;
    return { paket_baru: baru };
  });
}

export async function tutupRecall(id, tindakLanjut) {
  return transaction(async (conn) => {
    const r = await queryOne('SELECT * FROM cssd_recall WHERE id = ? FOR UPDATE', [id], conn);
    if (!r) throw NotFound('Recall');
    if (r.status !== 'TERBUKA') throw Conflict('Recall sudah ditutup');
    const belum = await queryOne("SELECT COUNT(*) AS n FROM cssd_recall_item WHERE recall_id = ? AND status_kembali = 'BELUM'", [id], conn);
    if (Number(belum.n)) throw Conflict(`${belum.n} paket belum ditangani`);
    await query("UPDATE cssd_recall SET status = 'SELESAI', selesai_at = NOW(), tindak_lanjut = ? WHERE id = ?", [tindakLanjut, id], conn);
  });
}

// =============================================================================
// DISTRIBUSI & PROSES ULANG
// =============================================================================

export async function distribusi(b, user) {
  return transaction(async (conn) => {
    const unit = await queryOne('SELECT id FROM unit WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [b.unit_id], conn);
    if (!unit) throw BadRequest('Unit tujuan tidak ditemukan / tidak aktif');
    const nomor = [...new Set(b.no_paket.map((s) => s.trim().toUpperCase()).filter(Boolean))];
    if (!nomor.length) throw BadRequest('Pindai minimal satu No. paket');
    const rows = await query(
      `SELECT p.*, l.status AS load_status, l.no_load, l.indikator_biologis FROM cssd_paket p LEFT JOIN cssd_load l ON l.id = p.load_id
        WHERE p.no_paket IN (?) FOR UPDATE`,
      [nomor],
      conn,
    );
    const hariIni = formatDate();
    const tolak = nomor.map((n) => [n, alasanTolakDistribusi(rows.find((r) => r.no_paket === n), hariIni)]).filter(([, a]) => a);
    if (tolak.length) throw Conflict(`Tidak bisa didistribusikan: ${tolak.map(([n, a]) => `${n} (${a})`).join('; ')}`);
    const no = await nextDailyNo(conn, 'CSD');
    const d = await query('INSERT INTO cssd_distribusi (no_distribusi, unit_id, waktu, penerima_nama, catatan, created_by) VALUES (?, ?, NOW(), ?, ?, ?)', [
      no, b.unit_id, b.penerima_nama ?? null, b.catatan ?? null, user.id,
    ], conn);
    await query("UPDATE cssd_paket SET status = 'DIDISTRIBUSIKAN', distribusi_id = ? WHERE id IN (?)", [d.insertId, rows.map((r) => r.id)], conn);
    for (const r of rows) await riwayat(conn, r.id, 'DIDISTRIBUSIKAN', `Distribusi ${no}`, user.id);
    return { id: d.insertId, no_distribusi: no, jumlah: rows.length };
  });
}

export async function prosesUlang(id, alasan, user) {
  return transaction(async (conn) => {
    const p = await queryOne('SELECT * FROM cssd_paket WHERE id = ? FOR UPDATE', [id], conn);
    if (!p) throw NotFound('Paket');
    if (!['STERIL', 'DIDISTRIBUSIKAN'].includes(p.status)) throw Conflict(`Paket berstatus ${p.status} tidak bisa diproses ulang`);
    await query("UPDATE cssd_paket SET status = 'PROSES_ULANG' WHERE id = ?", [id], conn);
    await riwayat(conn, id, 'PROSES_ULANG', alasan, user.id);
    return paketPengganti(conn, p, `Proses ulang: ${alasan}`, user.id);
  });
}

// =============================================================================
// BACA
// =============================================================================

export function listPaket({ status, set_id, q, load_id }) {
  const where = ['1=1'];
  const params = [];
  if (status) {
    where.push('p.status IN (?)');
    params.push(String(status).split(','));
  }
  if (set_id) {
    where.push('p.set_id = ?');
    params.push(set_id);
  }
  if (load_id) {
    where.push('p.load_id = ?');
    params.push(load_id);
  }
  if (q) {
    where.push('(p.no_paket LIKE ? OR s.nama LIKE ? OR s.kode LIKE ? OR l.no_load LIKE ?)');
    params.push(...Array(4).fill(likeParam(q)));
  }
  return query(`SELECT ${PAKET_COLS} FROM ${PAKET_FROM} WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT 300`, params);
}

export async function getPaket(where, param) {
  const p = await queryOne(`SELECT ${PAKET_COLS} FROM ${PAKET_FROM} WHERE ${where}`, [param]);
  if (!p) throw NotFound('Paket');
  p.riwayat = await query(
    `SELECT r.*, u.nama AS pengguna_nama FROM cssd_paket_riwayat r LEFT JOIN pengguna u ON u.id = r.pengguna_id WHERE r.paket_id = ? ORDER BY r.waktu, r.id`,
    [p.id],
  );
  p.isi = await query('SELECT nama_item, jumlah, keterangan FROM cssd_set_item WHERE set_id = ? ORDER BY urutan, id', [p.set_id]);
  p.status_masa = statusKedaluwarsa(p.kedaluwarsa);
  return p;
}

export function listLoad({ dari, sampai, status }) {
  const where = ['l.tanggal BETWEEN ? AND ?'];
  const params = [dari, sampai];
  if (status) {
    where.push('l.status IN (?)');
    params.push(String(status).split(','));
  }
  return query(
    `SELECT l.*, m.kode AS mesin_kode, m.nama AS mesin_nama, u.nama AS operator_nama, (SELECT COUNT(*) FROM cssd_paket p WHERE p.load_id = l.id) AS jumlah_paket
       FROM cssd_load l JOIN cssd_mesin m ON m.id = l.mesin_id LEFT JOIN pengguna u ON u.id = l.operator_id
      WHERE ${where.join(' AND ')} ORDER BY l.tanggal DESC, l.id DESC LIMIT 300`,
    params,
  );
}

export async function getLoad(id) {
  const l = await queryOne(
    `SELECT l.*, m.kode AS mesin_kode, m.nama AS mesin_nama, u.nama AS operator_nama,
            IF(l.status = 'PROSES', TIMESTAMPDIFF(SECOND, l.mulai_at, NOW()), NULL) AS berjalan_detik
       FROM cssd_load l JOIN cssd_mesin m ON m.id = l.mesin_id
       LEFT JOIN pengguna u ON u.id = l.operator_id WHERE l.id = ?`,
    [id],
  );
  if (!l) throw NotFound('Load sterilisasi');
  l.paket = await query(`SELECT ${PAKET_COLS} FROM ${PAKET_FROM} WHERE p.load_id = ? ORDER BY p.id`, [id]);
  l.recall = await queryOne('SELECT id, no_recall, status FROM cssd_recall WHERE load_id = ?', [id]);
  return l;
}

export async function getDistribusi(id) {
  const d = await queryOne(
    `SELECT d.*, u.nama AS unit_nama, g.nama AS petugas_nama FROM cssd_distribusi d JOIN unit u ON u.id = d.unit_id LEFT JOIN pengguna g ON g.id = d.created_by WHERE d.id = ?`,
    [id],
  );
  if (!d) throw NotFound('Distribusi');
  d.paket = await query(`SELECT ${PAKET_COLS} FROM ${PAKET_FROM} WHERE p.distribusi_id = ? ORDER BY s.nama, p.no_paket`, [id]);
  return d;
}

export async function getRecall(id) {
  const r = await queryOne('SELECT r.*, l.no_load, l.tanggal AS load_tanggal, m.kode AS mesin_kode FROM cssd_recall r JOIN cssd_load l ON l.id = r.load_id JOIN cssd_mesin m ON m.id = l.mesin_id WHERE r.id = ?', [id]);
  if (!r) throw NotFound('Recall');
  r.item = await query(
    `SELECT ri.*, p.no_paket, s.nama AS set_nama, u.nama AS unit_nama, d.no_distribusi, d.waktu AS distribusi_waktu
       FROM cssd_recall_item ri JOIN cssd_paket p ON p.id = ri.paket_id JOIN cssd_set s ON s.id = p.set_id
       LEFT JOIN unit u ON u.id = ri.unit_id LEFT JOIN cssd_distribusi d ON d.id = ri.distribusi_id
      WHERE ri.recall_id = ? ORDER BY ri.lokasi, u.nama, p.no_paket`,
    [id],
  );
  // [P2-04, migrasi 642] Ketertelusuran: pasien yang dioperasi memakai paket dari load ini
  // (pindaian label paket di kamar operasi → ok_paket_steril). Dasar tindak lanjut Komite PPI.
  r.pasien_terdampak = await query(
    `SELECT s.paket_id, p.no_paket, s.dipindai_at, j.id AS jadwal_id, j.kodebooking, j.tanggal_operasi, j.jenis_tindakan,
            ps.id AS pasien_id, ps.no_rm, ps.nama AS pasien_nama, k.id AS kunjungan_id, k.no_registrasi
       FROM ok_paket_steril s JOIN cssd_paket p ON p.id = s.paket_id JOIN jadwal_operasi j ON j.id = s.jadwal_id
       JOIN kunjungan k ON k.id = j.kunjungan_id JOIN pasien ps ON ps.id = j.pasien_id
      WHERE p.load_id = ? ORDER BY j.tanggal_operasi, j.id`,
    [r.load_id],
  ).catch(() => []);
  return r;
}

/** Ringkasan papan kerja CSSD. */
export async function ringkasan() {
  const hariIni = formatDate();
  const [status, menungguIb, segera, mesin, recall] = await Promise.all([
    query("SELECT status, COUNT(*) AS n FROM cssd_paket WHERE status NOT IN ('DITARIK','PROSES_ULANG') GROUP BY status"),
    queryOne("SELECT COUNT(*) AS n FROM cssd_load WHERE status = 'DIRILIS' AND indikator_biologis IS NULL"),
    queryOne("SELECT SUM(kedaluwarsa < ?) AS kedaluwarsa, SUM(kedaluwarsa BETWEEN ? AND DATE_ADD(?, INTERVAL 3 DAY)) AS segera FROM cssd_paket WHERE status = 'STERIL'", [hariIni, hariIni, hariIni]),
    query(
      `SELECT m.id, m.kode, m.nama, m.metode, m.pra_vakum, m.status, bd.hasil AS bowie_dick
         FROM cssd_mesin m LEFT JOIN cssd_bowie_dick bd ON bd.mesin_id = m.id AND bd.tanggal = ? WHERE m.aktif = 1 ORDER BY m.kode`,
      [hariIni],
    ),
    queryOne("SELECT COUNT(*) AS n FROM cssd_recall WHERE status = 'TERBUKA'"),
  ]);
  return {
    per_status: Object.fromEntries(status.map((r) => [r.status, Number(r.n)])),
    load_menunggu_ib: Number(menungguIb.n),
    kedaluwarsa_gudang: Number(segera.kedaluwarsa ?? 0),
    segera_kedaluwarsa: Number(segera.segera ?? 0),
    recall_terbuka: Number(recall.n),
    mesin: mesin.map((m) => ({ ...m, wajib_bowie_dick: butuhBowieDick(m) })),
  };
}

/** Laporan periode: volume per unit, kinerja load & indikator, paket kedaluwarsa. */
export async function laporan(dari, sampai) {
  const [perUnit, load, bd, kedaluwarsa] = await Promise.all([
    query(
      `SELECT u.id, u.nama,
              COALESCE((SELECT SUM(i.jumlah) FROM cssd_penerimaan_item i JOIN cssd_penerimaan t ON t.id = i.penerimaan_id
                         WHERE t.unit_id = u.id AND DATE(t.waktu) BETWEEN ? AND ?), 0) AS diterima,
              COALESCE((SELECT COUNT(*) FROM cssd_paket p JOIN cssd_distribusi d ON d.id = p.distribusi_id
                         WHERE d.unit_id = u.id AND DATE(d.waktu) BETWEEN ? AND ?), 0) AS didistribusikan
         FROM unit u
        WHERE EXISTS (SELECT 1 FROM cssd_penerimaan t WHERE t.unit_id = u.id AND DATE(t.waktu) BETWEEN ? AND ?)
           OR EXISTS (SELECT 1 FROM cssd_distribusi d WHERE d.unit_id = u.id AND DATE(d.waktu) BETWEEN ? AND ?)
        ORDER BY u.nama`,
      [dari, sampai, dari, sampai, dari, sampai, dari, sampai],
    ),
    queryOne(
      `SELECT COUNT(*) AS total, SUM(status IN ('DIRILIS','RECALL')) AS dirilis, SUM(status = 'GAGAL') AS gagal, SUM(status = 'RECALL') AS recall,
              SUM(ik_eksternal = 'GAGAL' OR ik_internal = 'GAGAL') AS ik_gagal, SUM(indikator_biologis = 'GAGAL') AS ib_gagal,
              SUM(indikator_biologis IN ('LULUS','GAGAL')) AS ib_diuji
         FROM cssd_load WHERE tanggal BETWEEN ? AND ?`,
      [dari, sampai],
    ),
    queryOne("SELECT COUNT(*) AS total, SUM(hasil = 'GAGAL') AS gagal FROM cssd_bowie_dick WHERE tanggal BETWEEN ? AND ?", [dari, sampai]),
    query(
      `SELECT p.id, p.no_paket, p.status, p.kedaluwarsa, s.nama AS set_nama, ud.nama AS unit_nama
         FROM cssd_paket p JOIN cssd_set s ON s.id = p.set_id LEFT JOIN cssd_distribusi d ON d.id = p.distribusi_id LEFT JOIN unit ud ON ud.id = d.unit_id
        WHERE p.status IN ('STERIL','DIDISTRIBUSIKAN') AND p.kedaluwarsa < CURDATE() ORDER BY p.kedaluwarsa LIMIT 500`,
    ),
  ]);
  const n = (v) => Number(v ?? 0);
  return {
    per_unit: perUnit.map((r) => ({ ...r, diterima: n(r.diterima), didistribusikan: n(r.didistribusikan) })),
    load: Object.fromEntries(Object.entries(load).map(([k, v]) => [k, n(v)])),
    bowie_dick: { total: n(bd.total), gagal: n(bd.gagal) },
    kedaluwarsa,
  };
}
