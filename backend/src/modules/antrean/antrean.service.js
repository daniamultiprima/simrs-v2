/**
 * LOGIKA ANTREAN (admisi, poli, farmasi, kasir).
 *
 * Alur status:  MENUNGGU → DIPANGGIL → DILAYANI → SELESAI
 *                          ↘ LEWAT (tidak hadir, bisa dipanggil lagi)
 *               MENUNGGU / DIPANGGIL / LEWAT → BATAL
 *
 * Semua perubahan status mengirim event realtime ke room:
 *   antrean:<JENIS>            mis. antrean:POLI     (layar TV semua poli)
 *   antrean:<JENIS>-<unitId>   mis. antrean:POLI-3   (layar per poli)
 *
 * Catatan privasi: endpoint publik (layar TV / anjungan) TIDAK pernah
 * mengembalikan nama pasien — hanya nomor antrean & tujuan.
 */
import { pool, query, queryOne, transaction } from '../../db/pool.js';
import { nextNumber } from '../../core/numbering.js';
import { Conflict, NotFound, BadRequest } from '../../core/errors.js';
import { formatDate, formatDateCompact, formatDateTime, hariIso } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { catatWaktu } from './taskid.js';
import { emitEvent } from '../../core/events.js';
import { estimasiAntrean } from './eta.js';

export const JENIS_ANTREAN = ['ADMISI', 'POLI', 'FARMASI', 'KASIR'];
const DEFAULT_PREFIX = { ADMISI: 'A', POLI: 'P', FARMASI: 'R', KASIR: 'K' };

/** SELECT standar antrean + nama unit/dokter (+ nama pasien untuk petugas). */
const SELECT_ANTREAN = `
  SELECT a.id, a.tanggal, a.jenis, a.unit_id, a.nakes_id, a.nomor, a.kode, a.sumber, a.kode_booking,
         a.pasien_id, a.kunjungan_id, a.is_prioritas, a.status, a.loket, a.dipanggil_at, a.dilayani_at,
         a.selesai_at, a.jumlah_panggil, a.created_at,
         u.nama AS unit_nama, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dokter_nama,
         p.nama AS pasien_nama, p.no_rm
    FROM antrean a
    LEFT JOIN unit u ON u.id = a.unit_id
    LEFT JOIN nakes n ON n.id = a.nakes_id
    LEFT JOIN pasien p ON p.id = a.pasien_id`;

export async function getAntrean(id, conn = pool) {
  const row = await queryOne(`${SELECT_ANTREAN} WHERE a.id = ?`, [id], conn);
  if (!row) throw NotFound('Antrean');
  return row;
}

/** Data aman untuk dikirim ke layar publik (tanpa identitas pasien). */
const publicView = (a) => ({
  id: a.id,
  kode: a.kode,
  nomor: a.nomor,
  jenis: a.jenis,
  unit_id: a.unit_id,
  unit_nama: a.unit_nama,
  dokter_nama: a.dokter_nama,
  loket: a.loket,
  status: a.status,
  jumlah_panggil: a.jumlah_panggil,
  dipanggil_at: a.dipanggil_at,
});

/** Kirim event realtime untuk sebuah antrean. */
export function broadcast(a, event = 'antrean:update') {
  // [N2-24] Notifikasi proaktif "giliran ±N lagi" (modules/notifikasi/proaktif.js) dihitung ulang tiap antrean berubah.
  emitEvent('antrean.berubah', { jenis: a.jenis, unitId: a.unit_id ?? null, tanggal: a.tanggal });
  const payload = publicView(a);
  emitTo(`antrean:${a.jenis}`, event, payload);
  if (a.unit_id) emitTo(`antrean:${a.jenis}-${a.unit_id}`, event, payload);
  if (event !== 'antrean:update') {
    emitTo(`antrean:${a.jenis}`, 'antrean:update', payload);
    if (a.unit_id) emitTo(`antrean:${a.jenis}-${a.unit_id}`, 'antrean:update', payload);
  }
}

// =============================================================================
// KEHADIRAN DOKTER (modul visite) → dokter cuti / tidak praktik tidak menerima antrean
// =============================================================================
export const STATUS_TIDAK_PRAKTIK = ['CUTI', 'TIDAK_PRAKTIK', 'DINAS_LUAR'];

/**
 * Status tidak praktik dokter pada tanggal tsb (CUTI / TIDAK_PRAKTIK / DINAS_LUAR) atau null.
 * Catatan kehadiran per poli diutamakan; baris unit_id = 0 berlaku untuk semua poli dokter
 * (sama dengan GET /visite/kehadiran).
 */
export async function statusTidakPraktik(conn, nakesId, unitId, tanggal) {
  const rows = await query(
    'SELECT unit_id, status FROM dokter_kehadiran WHERE nakes_id = ? AND tanggal = ? AND unit_id IN (0, ?)',
    [nakesId, tanggal, unitId ?? 0],
    conn,
  );
  const row = rows.find((r) => Number(r.unit_id) === Number(unitId)) ?? rows.find((r) => Number(r.unit_id) === 0);
  return row && STATUS_TIDAK_PRAKTIK.includes(row.status) ? row.status : null;
}

// =============================================================================
// AMBIL NOMOR
// =============================================================================

/**
 * Buat nomor antrean baru. Dipanggil dari anjungan (publik), loket, maupun
 * otomatis saat pendaftaran kunjungan (antrean POLI).
 * WAJIB di dalam transaksi (`conn`).
 *
 * @param {*} conn
 * @param {{ jenis:string, unitId?:number|null, nakesId?:number|null, isPrioritas?:boolean, sumber?:string,
 *           pasienId?:number|null, kunjunganId?:number|null, kodeBooking?:string|null, abaikanKuota?:boolean }} d
 */
export async function buatAntrean(conn, d) {
  const jenis = d.jenis;
  if (!JENIS_ANTREAN.includes(jenis)) throw BadRequest('Jenis antrean tidak valid');
  const tanggal = formatDate();

  let unit = null;
  if (jenis !== 'ADMISI') {
    if (!d.unitId) throw BadRequest('Unit tujuan wajib dipilih');
    unit = await queryOne('SELECT id, nama, jenis, prefix_antrean, aktif FROM unit WHERE id = ? AND deleted_at IS NULL', [d.unitId], conn);
    if (!unit || !unit.aktif) throw NotFound('Unit tujuan');
    if (jenis === 'POLI' && unit.jenis !== 'POLI') throw BadRequest('Unit tujuan bukan poliklinik');
    if (jenis === 'FARMASI' && unit.jenis !== 'FARMASI') throw BadRequest('Unit tujuan bukan depo farmasi');
  }

  // Cek kuota dokter (jadwal dikunci agar dua pendaftar bersamaan tidak melebihi kuota).
  // Dokter bisa punya >1 sesi praktik di poli yang sama pada hari yang sama → kuota = jumlah semua sesi.
  if (jenis === 'POLI' && d.nakesId && !d.abaikanKuota) {
    const sesi = await query(
      'SELECT id, kuota FROM jadwal_dokter WHERE nakes_id = ? AND unit_id = ? AND hari = ? AND aktif = 1 ORDER BY id FOR UPDATE',
      [d.nakesId, d.unitId, hariIso()],
      conn,
    );
    if (!sesi.length) throw Conflict('Dokter tidak memiliki jadwal praktik di poli ini hari ini');
    const libur = await statusTidakPraktik(conn, d.nakesId, d.unitId, tanggal);
    if (libur) throw Conflict(`Dokter berstatus ${libur.replace('_', ' ').toLowerCase()} hari ini — pilih dokter lain atau daftarkan di luar jadwal`);
    const kuota = sesi.reduce((s, j) => s + Number(j.kuota), 0);
    const { n } = await queryOne(
      // FOR SHARE: baca data terkini (bukan snapshot transaksi) agar dua pendaftaran bersamaan tidak melewati kuota.
      "SELECT COUNT(*) AS n FROM antrean WHERE tanggal = ? AND jenis = 'POLI' AND unit_id = ? AND nakes_id = ? AND status <> 'BATAL' FOR SHARE",
      [tanggal, d.unitId, d.nakesId],
      conn,
    );
    if (n >= kuota) throw Conflict(`Kuota dokter hari ini sudah penuh (${kuota} pasien)`);
  }

  const nomor = await nextNumber(conn, `ANTREAN-${jenis}-${d.unitId ?? 0}-${formatDateCompact()}`);
  const prefix = (unit?.prefix_antrean || DEFAULT_PREFIX[jenis]).toUpperCase();
  const kode = `${prefix}-${String(nomor).padStart(3, '0')}`;

  const r = await query(
    `INSERT INTO antrean (tanggal, jenis, unit_id, nakes_id, nomor, kode, sumber, kode_booking, pasien_id, kunjungan_id, is_prioritas, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [tanggal, jenis, d.unitId ?? null, d.nakesId ?? null, nomor, kode, d.sumber ?? 'LOKET', d.kodeBooking ?? null, d.pasienId ?? null,
      d.kunjunganId ?? null, d.isPrioritas ? 1 : 0, formatDateTime()],
    conn,
  );
  if (jenis === 'ADMISI') await catatWaktu(conn, { antreanId: r.insertId, taskId: 1 });
  return getAntrean(r.insertId, conn);
}

/** Ambil nomor dari anjungan (publik). */
export async function ambilPublik(body) {
  const a = await transaction(async (conn) => {
    // Anjungan: sesi praktik yang sudah selesai hari ini tidak lagi menerbitkan nomor (pasien diarahkan ke loket).
    if (body.jenis === 'POLI' && body.nakes_id) {
      const buka = await queryOne(
        "SELECT COUNT(*) AS n FROM jadwal_dokter WHERE nakes_id = ? AND unit_id = ? AND hari = ? AND aktif = 1 AND jam_selesai > TIME_FORMAT(?, '%H:%i:%s')",
        [body.nakes_id, body.unit_id, hariIso(), formatDateTime().slice(11)],
        conn,
      );
      if (!buka.n) throw Conflict('Jam praktik dokter hari ini sudah selesai. Silakan ke loket pendaftaran.');
    }
    return buatAntrean(conn, { jenis: body.jenis, unitId: body.unit_id ?? null, nakesId: body.nakes_id ?? null, isPrioritas: body.is_prioritas, sumber: 'APM' });
  });
  broadcast(a);
  // Hitung jumlah yang menunggu di depannya (informasi untuk tiket).
  const { n } = await queryOne(
    "SELECT COUNT(*) AS n FROM antrean WHERE tanggal = ? AND jenis = ? AND unit_id <=> ? AND status = 'MENUNGGU' AND id < ?",
    [a.tanggal, a.jenis, a.unit_id, a.id],
  );
  // [N2-24] Perkiraan menit tunggu dari rata-rata layanan aktual (eta.js). Galat estimasi tidak menggagalkan tiket.
  const eta = await estimasiAntrean(a).catch(() => null);
  return { ...publicView(a), tanggal: a.tanggal, created_at: a.created_at, is_prioritas: a.is_prioritas, menunggu_sebelum: n, estimasi_menit: eta?.estimasi_menit ?? null };
}

// =============================================================================
// DATA UNTUK ANJUNGAN & LAYAR TV
// =============================================================================

/** Poli aktif + dokter yang praktik hari ini + sisa kuota. */
export async function layananHariIni() {
  const tanggal = formatDate();
  const rows = await query(
    `SELECT u.id AS unit_id, u.nama AS unit_nama, u.kode AS unit_kode, u.prefix_antrean,
            j.id AS jadwal_id, j.nakes_id, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dokter_nama, n.spesialisasi,
            TIME_FORMAT(j.jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(j.jam_selesai, '%H:%i') AS jam_selesai, j.kuota,
            (SELECT COUNT(*) FROM antrean a WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = u.id
                AND a.nakes_id = j.nakes_id AND a.status <> 'BATAL') AS terpakai
       FROM unit u
       JOIN jadwal_dokter j ON j.unit_id = u.id AND j.hari = ? AND j.aktif = 1
       JOIN nakes n ON n.id = j.nakes_id AND n.aktif = 1 AND n.deleted_at IS NULL
      WHERE u.jenis = 'POLI' AND u.aktif = 1 AND u.deleted_at IS NULL
      ORDER BY u.nama, j.jam_mulai`,
    [tanggal, hariIso()],
  );
  // Dokter yang hari ini cuti / tidak praktik / dinas luar tidak ditawarkan (anjungan & pendaftaran).
  const kehadiran = await query("SELECT nakes_id, unit_id, status FROM dokter_kehadiran WHERE tanggal = ?", [tanggal]);
  const libur = (nakesId, unitId) => {
    const row = kehadiran.find((k) => k.nakes_id === nakesId && Number(k.unit_id) === unitId) ?? kehadiran.find((k) => k.nakes_id === nakesId && Number(k.unit_id) === 0);
    return Boolean(row && STATUS_TIDAK_PRAKTIK.includes(row.status));
  };
  // Kuota = jumlah semua sesi dokter di poli tsb hari ini (sama dengan pengecekan di buatAntrean).
  const kuotaDokter = new Map();
  for (const r of rows) kuotaDokter.set(`${r.unit_id}:${r.nakes_id}`, (kuotaDokter.get(`${r.unit_id}:${r.nakes_id}`) ?? 0) + Number(r.kuota));
  const now = new Date();
  const jamSekarang = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  // Kelompokkan per poli.
  const map = new Map();
  for (const r of rows) {
    if (libur(r.nakes_id, r.unit_id)) continue;
    if (!map.has(r.unit_id)) map.set(r.unit_id, { unit_id: r.unit_id, unit_nama: r.unit_nama, unit_kode: r.unit_kode, dokter: [] });
    map.get(r.unit_id).dokter.push({
      jadwal_id: r.jadwal_id,
      nakes_id: r.nakes_id,
      nama: r.dokter_nama,
      spesialisasi: r.spesialisasi,
      jam_mulai: r.jam_mulai,
      jam_selesai: r.jam_selesai,
      kuota: r.kuota,
      sisa: Math.max(0, kuotaDokter.get(`${r.unit_id}:${r.nakes_id}`) - r.terpakai),
      // Sesi yang jam praktiknya sudah lewat (anjungan tidak lagi menerbitkan nomor untuk sesi ini).
      sudah_tutup: r.jam_selesai <= jamSekarang,
    });
  }
  return [...map.values()];
}

/** Data layar TV: nomor yang sedang dipanggil, riwayat panggilan, & jumlah menunggu. */
export async function dataDisplay(jenis, unitIds) {
  const tanggal = formatDate();
  const unitFilter = unitIds.length ? 'AND a.unit_id IN (?)' : '';
  const params = unitIds.length ? [tanggal, jenis, unitIds] : [tanggal, jenis];

  const [dipanggil, menunggu, berikutnya] = await Promise.all([
    query(
      `${SELECT_ANTREAN} WHERE a.tanggal = ? AND a.jenis = ? ${unitFilter} AND a.dipanggil_at IS NOT NULL
        AND a.status IN ('DIPANGGIL','DILAYANI','SELESAI') ORDER BY a.dipanggil_at DESC LIMIT 8`,
      params,
    ),
    query(
      `SELECT a.unit_id, COALESCE(u.nama, 'Pendaftaran') AS unit_nama, COUNT(*) AS jumlah
         FROM antrean a LEFT JOIN unit u ON u.id = a.unit_id
        WHERE a.tanggal = ? AND a.jenis = ? ${unitFilter} AND a.status = 'MENUNGGU'
        GROUP BY a.unit_id, u.nama ORDER BY unit_nama`,
      params,
    ),
    query(
      `${SELECT_ANTREAN} WHERE a.tanggal = ? AND a.jenis = ? ${unitFilter} AND a.status = 'MENUNGGU'
        ORDER BY a.is_prioritas DESC, a.nomor ASC LIMIT 8`,
      params,
    ),
  ]);
  return { dipanggil: dipanggil.map(publicView), menunggu, berikutnya: berikutnya.map(publicView) };
}

// =============================================================================
// KONSOL LOKET (petugas)
// =============================================================================

export async function list({ jenis, unit_id, status, tanggal }) {
  const where = ['a.tanggal = ?'];
  const params = [tanggal ?? formatDate()];
  if (jenis) {
    where.push('a.jenis = ?');
    params.push(jenis);
  }
  if (unit_id) {
    where.push('a.unit_id = ?');
    params.push(unit_id);
  }
  if (status) {
    where.push('a.status = ?');
    params.push(status);
  }
  // Maks 500 baris per hari per filter — cukup untuk satu loket/poli, tetap ringan.
  return query(`${SELECT_ANTREAN} WHERE ${where.join(' AND ')} ORDER BY a.is_prioritas DESC, a.nomor ASC LIMIT 500`, params);
}

/** Transisi status yang diizinkan per aksi. */
const ACTIONS = {
  panggil: { from: ['MENUNGGU', 'DIPANGGIL', 'LEWAT'], to: 'DIPANGGIL' },
  'panggil-ulang': { from: ['DIPANGGIL'], to: 'DIPANGGIL' },
  layani: { from: ['MENUNGGU', 'DIPANGGIL', 'LEWAT'], to: 'DILAYANI' },
  selesai: { from: ['DIPANGGIL', 'DILAYANI'], to: 'SELESAI' },
  lewati: { from: ['DIPANGGIL', 'MENUNGGU'], to: 'LEWAT' },
  batal: { from: ['MENUNGGU', 'DIPANGGIL', 'LEWAT'], to: 'BATAL' },
};

/**
 * Jalankan aksi pada antrean.
 * @param {number} id
 * @param {keyof ACTIONS} aksi
 * @param {{ loket?: string }} body
 */
export async function jalankanAksi(id, aksi, body = {}) {
  const rule = ACTIONS[aksi];
  if (!rule) throw BadRequest('Aksi tidak dikenal');

  const a = await transaction(async (conn) => {
    const cur = await queryOne('SELECT id, status, jenis, loket, kunjungan_id FROM antrean WHERE id = ? FOR UPDATE', [id], conn);
    if (!cur) throw NotFound('Antrean');
    if (!rule.from.includes(cur.status)) throw Conflict(`Antrean berstatus ${cur.status} tidak bisa di-${aksi}`);
    // Nomor poli yang tertaut kunjungan aktif tidak boleh dibatalkan sendirian (kunjungan tetap
    // MENUNGGU tanpa nomor & kuota dokter terbebas) — batalkan kunjungannya di menu pendaftaran.
    if (aksi === 'batal' && cur.jenis === 'POLI' && cur.kunjungan_id) {
      const k = await queryOne('SELECT no_registrasi, status FROM kunjungan WHERE id = ?', [cur.kunjungan_id], conn);
      if (k && !['SELESAI', 'BATAL'].includes(k.status)) {
        throw Conflict(`Nomor antrean ini milik kunjungan ${k.no_registrasi} yang masih aktif. Batalkan kunjungan di menu Pendaftaran.`);
      }
    }
    // Catatan: antrean yang sudah DIPANGGIL boleh dipanggil oleh loket lain — kolom loket diperbarui.
    const now = formatDateTime();
    const sets = ['status = ?'];
    const params = [rule.to];
    if (aksi === 'panggil' || aksi === 'panggil-ulang') {
      sets.push('jumlah_panggil = jumlah_panggil + 1', 'dipanggil_at = ?');
      params.push(now);
      if (body.loket) {
        sets.push('loket = ?');
        params.push(body.loket);
      }
    }
    if (aksi === 'layani') {
      sets.push('dilayani_at = COALESCE(dilayani_at, ?)', 'dipanggil_at = COALESCE(dipanggil_at, ?)');
      params.push(now, now);
      if (body.loket) {
        sets.push('loket = COALESCE(loket, ?)');
        params.push(body.loket);
      }
    }
    if (aksi === 'selesai') {
      sets.push('selesai_at = ?', 'dilayani_at = COALESCE(dilayani_at, ?)');
      params.push(now, now);
    }
    await query(`UPDATE antrean SET ${sets.join(', ')} WHERE id = ?`, [...params, id], conn);

    if (cur.jenis === 'ADMISI') {
      if (aksi === 'layani') await catatWaktu(conn, { antreanId: id, taskId: 2 });
      if (aksi === 'batal') await catatWaktu(conn, { antreanId: id, taskId: 99 });
    }
    return getAntrean(id, conn);
  });

  broadcast(a, aksi === 'panggil' || aksi === 'panggil-ulang' ? 'antrean:dipanggil' : 'antrean:update');
  return a;
}

/**
 * Panggil nomor berikutnya secara ATOMIK.
 * FOR UPDATE SKIP LOCKED: dua loket yang menekan tombol bersamaan tidak akan
 * pernah memanggil nomor yang sama — masing-masing mendapat nomor berbeda.
 */
export async function panggilBerikutnya({ jenis, unit_id, nakes_id, loket }) {
  const a = await transaction(async (conn) => {
    const where = ['tanggal = ?', 'jenis = ?', "status = 'MENUNGGU'"];
    const params = [formatDate(), jenis];
    if (unit_id) {
      where.push('unit_id = ?');
      params.push(unit_id);
    }
    if (nakes_id) {
      where.push('nakes_id = ?');
      params.push(nakes_id);
    }
    const next = await queryOne(
      `SELECT id FROM antrean WHERE ${where.join(' AND ')} ORDER BY is_prioritas DESC, nomor ASC LIMIT 1 FOR UPDATE SKIP LOCKED`,
      params,
      conn,
    );
    if (!next) return null;
    await query(
      "UPDATE antrean SET status = 'DIPANGGIL', jumlah_panggil = jumlah_panggil + 1, dipanggil_at = ?, loket = ? WHERE id = ?",
      [formatDateTime(), loket, next.id],
      conn,
    );
    return getAntrean(next.id, conn);
  });
  if (a) broadcast(a, 'antrean:dipanggil');
  return a;
}
