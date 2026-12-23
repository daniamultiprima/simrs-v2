/**
 * ESTIMASI WAKTU TUNGGU ANTREAN (ETA) — N2-24.
 *
 * Dihitung dari rata-rata LAYANAN AKTUAL, bukan angka tetap:
 *   POLI    : rata-rata lama dilayani dokter (TaskID 4 → 5) 30 hari terakhir, per DOKTER di poli tsb;
 *             bila sampel < 5 → per POLI; bila masih kurang → jeda rata-rata antar-panggilan hari ini;
 *             terakhir → bawaan 10 menit.
 *             ETA = jumlah di depan × rata-rata layanan (+ sisa waktu sampai jam praktik dimulai bila
 *             dokter belum mulai).
 *   ADMISI  : rata-rata layanan admisi (TaskID 2 → 3) 30 hari; di depan × rata-rata.
 *   FARMASI : rata-rata penyiapan resep (waktu resep → siap) 14 hari terakhir di depo tsb, dipisah
 *             racikan/non-racikan; ETA = rata-rata − waktu yang sudah berjalan (min 1 menit bila belum siap).
 *   KASIR   : di depan × bawaan.
 * Urutan antrean mengikuti pemanggilan (prioritas dulu, lalu nomor) dan per dokter bila antrean ber-dokter.
 * Nilai rata-rata di-cache 5 menit per kunci agar ringan dipanggil berulang (portal, chatbot, notifikasi).
 */
import { query, queryOne } from '../../db/pool.js';
import { formatDate, formatDateTime, hariIso } from '../../utils/date.js';

export const ETA_BAWAAN_MENIT = 10;
const MIN_SAMPEL = 5;
const CACHE_MS = 5 * 60_000;
const cache = new Map();

async function memo(kunci, fn) {
  const hit = cache.get(kunci);
  if (hit && hit.exp > Date.now()) return hit.val;
  const val = await fn();
  cache.set(kunci, { val, exp: Date.now() + CACHE_MS });
  if (cache.size > 2000) cache.clear();
  return val;
}

/** Rata-rata durasi (menit) antar dua TaskID untuk kunjungan dengan filter tambahan. */
async function rataTask(dariTask, keTask, { unitId = null, dokterId = null } = {}) {
  const where = ['k2.waktu_daftar >= NOW() - INTERVAL 30 DAY', "k2.status <> 'BATAL'"];
  const params = [];
  if (unitId) {
    where.push('k2.unit_id = ?');
    params.push(unitId);
  }
  if (dokterId) {
    where.push('k2.dokter_id = ?');
    params.push(dokterId);
  }
  const r = await queryOne(
    `SELECT COUNT(*) AS n, AVG(d) AS rata FROM (
        SELECT TIMESTAMPDIFF(SECOND, a.waktu, b.waktu) / 60 AS d
          FROM kunjungan_waktu a
          JOIN kunjungan_waktu b ON b.kunjungan_id = a.kunjungan_id AND b.task_id = ?
          JOIN kunjungan k2 ON k2.id = a.kunjungan_id
         WHERE a.task_id = ? AND ${where.join(' AND ')}
      ) x WHERE d >= 0.5 AND d <= 180`,
    [keTask, dariTask, ...params],
  );
  return { n: Number(r?.n ?? 0), rata: r?.rata == null ? null : Number(r.rata) };
}

/** Jeda rata-rata antar-panggilan hari ini (menit) untuk antrean sejenis — cadangan bila riwayat TaskID kurang. */
async function jedaPanggilan(jenis, unitId, nakesId) {
  const rows = await query(
    `SELECT dipanggil_at FROM antrean WHERE tanggal = ? AND jenis = ? AND unit_id <=> ? ${nakesId ? 'AND nakes_id = ?' : ''}
        AND dipanggil_at IS NOT NULL ORDER BY dipanggil_at`,
    [formatDate(), jenis, unitId ?? null, ...(nakesId ? [nakesId] : [])],
  );
  if (rows.length < MIN_SAMPEL) return null;
  const t = rows.map((r) => new Date(String(r.dipanggil_at).replace(' ', 'T')).getTime());
  const selisih = [];
  for (let i = 1; i < t.length; i++) {
    const m = (t[i] - t[i - 1]) / 60_000;
    if (m >= 0.5 && m <= 120) selisih.push(m);
  }
  return selisih.length >= MIN_SAMPEL - 1 ? selisih.reduce((s, x) => s + x, 0) / selisih.length : null;
}

/**
 * Rata-rata lama layanan per pasien (menit) untuk sebuah antrean.
 * @returns {Promise<{ menit:number, dasar:'DOKTER'|'POLI'|'HARI_INI'|'BAWAAN' }>}
 */
export async function rataLayanan({ jenis, unitId = null, nakesId = null }) {
  return memo(`${jenis}:${unitId ?? '-'}:${nakesId ?? '-'}`, async () => {
    if (jenis === 'POLI') {
      if (nakesId) {
        const d = await rataTask(4, 5, { unitId, dokterId: nakesId });
        if (d.n >= MIN_SAMPEL && d.rata) return { menit: d.rata, dasar: 'DOKTER' };
      }
      const u = await rataTask(4, 5, { unitId });
      if (u.n >= MIN_SAMPEL && u.rata) return { menit: u.rata, dasar: 'POLI' };
    } else if (jenis === 'ADMISI') {
      const a = await rataTask(2, 3);
      if (a.n >= MIN_SAMPEL && a.rata) return { menit: a.rata, dasar: 'POLI' };
    }
    const j = await jedaPanggilan(jenis, unitId, nakesId);
    if (j) return { menit: j, dasar: 'HARI_INI' };
    return { menit: ETA_BAWAAN_MENIT, dasar: 'BAWAAN' };
  });
}

/** Rata-rata durasi penyiapan resep (menit) di depo, dipisah racikan. */
export async function rataPenyiapanResep(depoId, racikan) {
  return memo(`RESEP:${depoId}:${racikan ? 1 : 0}`, async () => {
    const r = await queryOne(
      `SELECT COUNT(*) AS n, AVG(d) AS rata FROM (
          SELECT TIMESTAMPDIFF(SECOND, waktu_resep, waktu_siap) / 60 AS d FROM resep
           WHERE depo_id = ? AND racikan = ? AND waktu_siap IS NOT NULL AND waktu_resep >= NOW() - INTERVAL 14 DAY
        ) x WHERE d >= 0.5 AND d <= 480`,
      [depoId, racikan ? 1 : 0],
    );
    if (Number(r?.n) >= MIN_SAMPEL && r.rata) return { menit: Number(r.rata), dasar: 'DEPO' };
    return { menit: racikan ? 45 : 20, dasar: 'BAWAAN' };
  });
}

/** Jumlah antrean MENUNGGU di depan (urutan pemanggilan: prioritas dulu, lalu nomor; per dokter bila ada). */
export async function jumlahDiDepan(a) {
  const r = await queryOne(
    `SELECT COUNT(*) AS n FROM antrean
      WHERE tanggal = ? AND jenis = ? AND unit_id <=> ? AND status = 'MENUNGGU' AND id <> ?
        ${a.nakes_id ? 'AND nakes_id = ?' : ''}
        AND (is_prioritas > ? OR (is_prioritas = ? AND nomor < ?))`,
    [String(a.tanggal).slice(0, 10), a.jenis, a.unit_id ?? null, a.id, ...(a.nakes_id ? [a.nakes_id] : []), a.is_prioritas ? 1 : 0, a.is_prioritas ? 1 : 0, a.nomor],
  );
  return Number(r?.n ?? 0);
}

/** Menit sampai jam praktik dokter dimulai hari ini (0 bila sudah mulai / sudah ada yang dipanggil). */
async function menitSampaiPraktik(a) {
  if (a.jenis !== 'POLI' || !a.nakes_id || !a.unit_id) return 0;
  const sudah = await queryOne(
    "SELECT 1 AS x FROM antrean WHERE tanggal = ? AND jenis = 'POLI' AND unit_id = ? AND nakes_id = ? AND dipanggil_at IS NOT NULL LIMIT 1",
    [String(a.tanggal).slice(0, 10), a.unit_id, a.nakes_id],
  );
  if (sudah) return 0;
  const j = await queryOne(
    "SELECT MIN(jam_mulai) AS mulai FROM jadwal_dokter WHERE nakes_id = ? AND unit_id = ? AND hari = ? AND aktif = 1 AND jam_selesai > TIME_FORMAT(?, '%H:%i:%s')",
    [a.nakes_id, a.unit_id, hariIso(), formatDateTime().slice(11)],
  );
  if (!j?.mulai) return 0;
  const [h, m] = String(j.mulai).split(':').map(Number);
  const now = new Date();
  const mulai = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
  return Math.max(0, Math.round((mulai.getTime() - now.getTime()) / 60_000));
}

/**
 * Estimasi untuk satu baris antrean.
 * @param {{ id:number, tanggal:string, jenis:string, unit_id:number|null, nakes_id:number|null, nomor:number, is_prioritas:number|boolean, status:string }} a
 * @returns {Promise<{ di_depan:number, estimasi_menit:number|null, rata_layanan_menit:number|null, dasar:string }>}
 */
export async function estimasiAntrean(a) {
  if (a.status !== 'MENUNGGU') return { di_depan: 0, estimasi_menit: a.status === 'LEWAT' ? null : 0, rata_layanan_menit: null, dasar: 'DIPANGGIL' };
  const di_depan = await jumlahDiDepan(a);
  const rata = await rataLayanan({ jenis: a.jenis, unitId: a.unit_id, nakesId: a.nakes_id });
  const tunda = await menitSampaiPraktik(a);
  return {
    di_depan,
    estimasi_menit: Math.max(di_depan > 0 ? 1 : 0, Math.round(di_depan * rata.menit + tunda)),
    rata_layanan_menit: Math.round(rata.menit * 10) / 10,
    dasar: rata.dasar,
  };
}

/**
 * Estimasi obat siap untuk resep (antrean farmasi).
 * @param {{ depo_id:number, racikan:number|boolean, status:string, waktu_resep:string }} r
 * @returns {Promise<{ estimasi_menit:number|null, rata_penyiapan_menit:number, dasar:string }>}
 */
export async function estimasiResep(r) {
  const rata = await rataPenyiapanResep(r.depo_id, Boolean(Number(r.racikan)));
  if (['DISIAPKAN', 'DISERAHKAN'].includes(r.status)) return { estimasi_menit: 0, rata_penyiapan_menit: Math.round(rata.menit), dasar: rata.dasar };
  if (!['DIKIRIM', 'DITELAAH'].includes(r.status)) return { estimasi_menit: null, rata_penyiapan_menit: Math.round(rata.menit), dasar: rata.dasar };
  const berjalan = (Date.now() - new Date(String(r.waktu_resep).replace(' ', 'T')).getTime()) / 60_000;
  return { estimasi_menit: Math.max(1, Math.round(rata.menit - Math.max(0, berjalan))), rata_penyiapan_menit: Math.round(rata.menit), dasar: rata.dasar };
}

/** Untuk pengujian: kosongkan cache rata-rata. */
export function resetEtaCache() {
  cache.clear();
}
