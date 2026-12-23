/**
 * RRT / CODE BLUE — logika aktivasi tim reaksi cepat (migrasi 641).
 *
 * Pemicu otomatis dari NEWS2 (RCP 2017, "Clinical response to NEWS trigger thresholds"):
 *   skor ≥ 7                 → RESPONS DARURAT: tim berkompetensi perawatan kritis (RRT) → aktivasi
 *                              otomatis + alarm realtime ke tim RRT, ruangan, dan DPJP.
 *   skor 5–6 / satu param. 3 → RESPONS SEGERA oleh klinisi → peringatan realtime ke ruangan & DPJP
 *                              (tanpa aktivasi RRT; perawat dapat mengaktifkan manual).
 * Pasien yang SUDAH di unit intensif / kamar operasi / IGD tidak memicu RRT otomatis (sudah dalam
 * pengawasan tim gawat darurat/intensif). Code Blue (henti jantung/napas) selalu aktivasi MANUAL.
 *
 * Satu kunjungan hanya punya satu aktivasi NEWS2 yang masih berjalan; skor tinggi berikutnya
 * diperbarui pada aktivasi yang sama (tidak membanjiri tim dengan alarm ganda).
 *
 * KEAMANAN: payload realtime TIDAK memuat nama/No. RM pasien (room unit:* terbuka bagi staf login);
 * detail diambil lewat API yang memeriksa izin & akses kunjungan.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDateTime } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';
import { hitungNews2 } from '../rme/ews.js';

export const AMBANG_RRT = 7;
export const AMBANG_SEGERA = 5;
/** Jenis unit yang tidak memicu RRT otomatis. */
export const UNIT_TANPA_RRT_OTOMATIS = ['ICU', 'HCU', 'NICU', 'PICU', 'ICCU', 'OK', 'IGD'];
export const STATUS_BERJALAN = ['AKTIF', 'DITERIMA', 'TIBA'];

/** Keputusan respons dari hasil NEWS2 (fungsi murni). */
export function keputusanNews2({ skor, ada_skor_3: adaSkor3 }, { unitJenis, kunjunganJenis } = {}) {
  if (skor === null || skor === undefined) return 'TIDAK_ADA';
  const dikecualikan = UNIT_TANPA_RRT_OTOMATIS.includes(unitJenis) || kunjunganJenis === 'IGD';
  if (skor >= AMBANG_RRT) return dikecualikan ? 'PERINGATAN' : 'AKTIVASI_RRT';
  if (skor >= AMBANG_SEGERA || adaSkor3) return 'PERINGATAN';
  return 'TIDAK_ADA';
}

export const SELECT = `
  SELECT r.*, u.nama AS unit_nama, p.no_rm, p.nama AS pasien_nama, p.is_rahasia, p.jenis_kelamin, p.tanggal_lahir,
         k.no_registrasi, k.dokter_id, TRIM(CONCAT_WS(' ', dp.gelar_depan, dp.nama, dp.gelar_belakang)) AS dpjp_nama,
         ga.nama AS diaktifkan_nama, gt.nama AS diterima_nama, gs.nama AS diselesaikan_nama,
         TIMESTAMPDIFF(SECOND, r.diaktifkan_at, r.diterima_at) AS detik_terima,
         TIMESTAMPDIFF(SECOND, r.diaktifkan_at, r.tiba_at) AS detik_tiba
    FROM rrt_aktivasi r
    LEFT JOIN unit u ON u.id = r.unit_id
    LEFT JOIN pasien p ON p.id = r.pasien_id
    LEFT JOIN kunjungan k ON k.id = r.kunjungan_id
    LEFT JOIN nakes dp ON dp.id = k.dokter_id
    LEFT JOIN pengguna ga ON ga.id = r.diaktifkan_oleh
    LEFT JOIN pengguna gt ON gt.id = r.diterima_oleh
    LEFT JOIN pengguna gs ON gs.id = r.diselesaikan_oleh`;

export async function getAktivasi(id, conn) {
  const r = await queryOne(`${SELECT} WHERE r.id = ?`, [id], conn);
  if (r && typeof r.anggota_tim === 'string') r.anggota_tim = JSON.parse(r.anggota_tim);
  return r;
}

/** Lokasi teks (kamar/bed) kunjungan. */
export async function lokasiKunjungan(kid, conn) {
  return queryOne(
    `SELECT k.id, k.pasien_id, k.unit_id, k.jenis, k.status, k.dokter_id, u.jenis AS unit_jenis, u.nama AS unit_nama,
            NULLIF(CONCAT_WS(' / ', km.nama, tt.kode), '') AS lokasi
       FROM kunjungan k JOIN unit u ON u.id = k.unit_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id
      WHERE k.id = ?`,
    [kid],
    conn,
  );
}

/** Siarkan aktivasi ke tim RRT, ruangan, DPJP, & ruang kerja RME pasien (tanpa data identitas). */
export function siarkan(a, event = 'rrt:aktivasi') {
  const payload = { id: a.id, no_aktivasi: a.no_aktivasi, jenis: a.jenis, pemicu: a.pemicu, status: a.status, unit_id: a.unit_id, unit_nama: a.unit_nama, lokasi: a.lokasi, skor_news2: a.skor_news2 };
  emitTo('unit:RRT', event, payload);
  if (a.unit_id) emitTo(`unit:${a.unit_id}`, event, payload);
  if (a.dokter_id) emitTo(`unit:nakes-${a.dokter_id}`, event, payload);
  if (a.kunjungan_id) emitTo(`kunjungan:${a.kunjungan_id}`, 'rme:update', { kunjunganId: a.kunjungan_id, tipe: 'rrt' });
}

/** Buat aktivasi (di dalam transaksi). */
export async function buatAktivasi(conn, { jenis, pemicu, kunjunganId = null, unitId = null, lokasi = null, ttvId = null, skor = null, keterangan = null, userId = null }) {
  let pasienId = null;
  let unit = unitId;
  let lok = lokasi;
  if (kunjunganId) {
    const k = await lokasiKunjungan(kunjunganId, conn);
    pasienId = k?.pasien_id ?? null;
    unit = unit ?? k?.unit_id ?? null;
    lok = lok ?? k?.lokasi ?? null;
  }
  const no = await nextDailyNo(conn, 'RRT');
  const r = await query(
    `INSERT INTO rrt_aktivasi (no_aktivasi, jenis, pemicu, kunjungan_id, pasien_id, unit_id, lokasi, tanda_vital_id, skor_news2, keterangan, status, diaktifkan_at, diaktifkan_oleh)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?)`,
    [no, jenis, pemicu, kunjunganId, pasienId, unit, lok, ttvId, skor, keterangan, formatDateTime(), userId],
    conn,
  );
  return r.insertId;
}

/**
 * Pendengar event `ttv.tersimpan` (rme/ttv.js & icu): evaluasi NEWS2 → aktivasi RRT / peringatan.
 * Dipanggil SETELAH TTV tersimpan; kegagalan di sini tidak menggagalkan penyimpanan TTV.
 */
export async function evaluasiTtv({ ttvId, kunjunganId }) {
  const t = await queryOne('SELECT * FROM tanda_vital WHERE id = ? AND deleted_at IS NULL', [ttvId]);
  if (!t) return null;
  const k = await lokasiKunjungan(kunjunganId);
  if (!k || k.status === 'SELESAI' || k.status === 'BATAL') return null;
  const news = hitungNews2(t);
  const keputusan = keputusanNews2(news, { unitJenis: k.unit_jenis, kunjunganJenis: k.jenis });
  if (keputusan === 'TIDAK_ADA') return { keputusan };
  if (keputusan === 'PERINGATAN') {
    const payload = { kunjungan_id: k.id, unit_id: k.unit_id, unit_nama: k.unit_nama, lokasi: k.lokasi, skor_news2: news.skor, ada_skor_3: news.ada_skor_3 };
    emitTo(`unit:${k.unit_id}`, 'news2:peringatan', payload);
    if (k.dokter_id) emitTo(`unit:nakes-${k.dokter_id}`, 'news2:peringatan', payload);
    return { keputusan };
  }
  const hasil = await transaction(async (conn) => {
    // Kunci baris kunjungan → dua TTV bersamaan tidak membuat dua aktivasi.
    await queryOne('SELECT id FROM kunjungan WHERE id = ? FOR UPDATE', [k.id], conn);
    const berjalan = await queryOne(
      `SELECT id, skor_news2 FROM rrt_aktivasi WHERE kunjungan_id = ? AND status IN (?) ORDER BY id DESC LIMIT 1`,
      [k.id, STATUS_BERJALAN],
      conn,
    );
    if (berjalan) {
      await query(
        "UPDATE rrt_aktivasi SET skor_news2 = GREATEST(COALESCE(skor_news2, 0), ?), keterangan = LEFT(CONCAT(COALESCE(keterangan, ''), ?), 500) WHERE id = ?",
        [news.skor, ` · NEWS2 ${news.skor} pukul ${String(t.waktu).slice(11, 16)}`, berjalan.id],
        conn,
      );
      return { id: berjalan.id, baru: false };
    }
    const id = await buatAktivasi(conn, { jenis: 'RRT', pemicu: 'NEWS2', kunjunganId: k.id, ttvId, skor: news.skor, keterangan: `NEWS2 ${news.skor} (otomatis) pukul ${String(t.waktu).slice(11, 16)}` });
    return { id, baru: true };
  });
  const a = await getAktivasi(hasil.id);
  siarkan(a, hasil.baru ? 'rrt:aktivasi' : 'rrt:update');
  return { keputusan, aktivasi: a, baru: hasil.baru };
}

/** Statistik log aktivasi dalam periode. */
export async function laporan(dari, sampai) {
  const rows = await query(`${SELECT} WHERE r.diaktifkan_at >= ? AND r.diaktifkan_at < DATE_ADD(?, INTERVAL 1 DAY) ORDER BY r.diaktifkan_at`, [dari, sampai]);
  const median = (arr) => {
    const a = arr.filter((x) => x !== null && x !== undefined).map(Number).sort((x, y) => x - y);
    if (!a.length) return null;
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  const sah = rows.filter((r) => r.status !== 'BATAL');
  const tiba = sah.map((r) => r.detik_tiba).filter((x) => x !== null);
  const perHasil = {};
  for (const r of sah) if (r.hasil) perHasil[r.hasil] = (perHasil[r.hasil] ?? 0) + 1;
  return {
    ringkasan: {
      total: rows.length,
      rrt: sah.filter((r) => r.jenis === 'RRT').length,
      code_blue: sah.filter((r) => r.jenis === 'CODE_BLUE').length,
      otomatis_news2: sah.filter((r) => r.pemicu === 'NEWS2').length,
      batal: rows.length - sah.length,
      median_menit_terima: median(sah.map((r) => r.detik_terima)) === null ? null : Math.round(median(sah.map((r) => r.detik_terima)) / 6) / 10,
      median_menit_tiba: median(tiba) === null ? null : Math.round(median(tiba) / 6) / 10,
      persen_tiba_5_menit: tiba.length ? Math.round((tiba.filter((d) => d <= 300).length / tiba.length) * 1000) / 10 : null,
      per_hasil: perHasil,
    },
    daftar: rows.map((r) => ({ ...r, anggota_tim: typeof r.anggota_tim === 'string' ? JSON.parse(r.anggota_tim) : r.anggota_tim })),
  };
}
