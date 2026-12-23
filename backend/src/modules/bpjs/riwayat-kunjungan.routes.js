/**
 * RIWAYAT INTEGRASI BPJS SATU KUNJUNGAN (baca saja) — tab "Integrasi" di ruang kerja RME.
 *
 *   GET /bpjs/riwayat-kunjungan/:kid
 *     → { kunjungan, dokumen[] (SEP/SPRI/surat kontrol/rujukan/PRB/LPK), antrean (kode booking),
 *         taskid[] (kunjungan_waktu), klaim (status klaim & E-Klaim) + riwayat, log[] (integrasi_log), log_terbatas }
 *
 * integrasi_log tidak menyimpan kunjungan_id → baris dicocokkan lewat pengenal kunjungan yang muncul di
 * endpoint/request/respons (No. SEP, No. surat kontrol/SPRI/rujukan, kode booking antrean) dalam rentang waktu
 * kunjungan. No. kartu & NIK di log SUDAH disamarkan saat ditulis (bpjs.client samarkanPii) sehingga tidak bisa
 * dipakai sebagai kunci pencarian.
 *
 * KEAMANAN: izin BPJS/klaim/integrasi + aturan akses kunjungan (unit, pasien rahasia, log akses). Data pribadi
 * disamarkan: No. kartu (maskPribadi), isi request/respons log (samarkanPii) — isi request/respons hanya untuk
 * pemegang bpjs.monitoring / sistem.integrasi.
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { maskPribadi } from '../../core/mask.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { samarkanPii } from './bpjs.client.js';

export const riwayatKunjunganRouter = Router();

/** Izin membaca riwayat BPJS kunjungan. */
export const IZIN_RIWAYAT_BPJS = ['bpjs.lihat', 'bpjs.sep', 'bpjs.monitoring', 'bpjs.antrean', 'klaim.lihat', 'sistem.integrasi'];
const BATAS_LOG = 200;

const parseJson = (v) => {
  if (v == null || typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

riwayatKunjunganRouter.get('/:kid', requirePermission(...IZIN_RIWAYAT_BPJS), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const lihatIsiLog = hasPermission(req.user.izin, 'bpjs.monitoring') || hasPermission(req.user.izin, 'sistem.integrasi');

  const kunjunganIds = [k.id, k.kunjungan_asal_id].filter(Boolean);
  const [penjamin, dokumen, antrean, booking, taskid, klaim] = await Promise.all([
    queryOne('SELECT nama, jenis FROM penjamin WHERE id = ?', [k.penjamin_id]),
    query(
      `SELECT id, jenis, nomor, kunjungan_id, tanggal, status, created_at, updated_at
         FROM bpjs_dokumen WHERE kunjungan_id IN (?) OR (? IS NOT NULL AND jenis = 'SEP' AND nomor = ?)
        ORDER BY created_at, id`,
      [kunjunganIds, k.no_sep ?? null, k.no_sep ?? null],
    ),
    query('SELECT id, kode, kode_booking, status, created_at FROM antrean WHERE kunjungan_id = ? ORDER BY id', [k.id]),
    query('SELECT kode_booking, sumber, status, nomor_antrean, tanggal_periksa, checkin_at, terkirim_bpjs, respon_bpjs FROM bpjs_booking WHERE kunjungan_id = ? ORDER BY id', [k.id]),
    query('SELECT task_id, waktu, terkirim_bpjs, respon_bpjs, percobaan, terakhir_coba FROM kunjungan_waktu WHERE kunjungan_id = ? ORDER BY task_id', [k.id]),
    queryOne(
      `SELECT id, no_sep, status, kode_grup, deskripsi_grup, tgl_kirim, tgl_verifikasi, tgl_bayar,
              eklaim_status_kode, eklaim_status_nama, eklaim_status_at, catatan_verifikator, updated_at
         FROM klaim WHERE kunjungan_id = ?`,
      [k.id],
    ),
  ]);
  const klaimRiwayat = klaim
    ? await query(
        `SELECT r.dari_status, r.ke_status, r.catatan, r.created_at, u.nama AS pengguna_nama
           FROM klaim_riwayat r LEFT JOIN pengguna u ON u.id = r.pengguna_id WHERE r.klaim_id = ? ORDER BY r.id DESC LIMIT 50`,
        [klaim.id],
      )
    : [];

  // ---- integrasi_log: cocokkan lewat pengenal kunjungan ---------------------------------------
  const pengenal = [
    ...new Set(
      [k.no_sep, klaim?.no_sep, ...dokumen.map((d) => d.nomor), ...antrean.map((a) => a.kode_booking), ...booking.map((b) => b.kode_booking)]
        .filter((x) => typeof x === 'string' && x.trim().length >= 8)
        .map((x) => x.trim()),
    ),
  ].slice(0, 15);
  let log = [];
  let terpotong = false;
  if (pengenal.length) {
    const like = (s) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;
    const cocok = pengenal.map(() => '(l.endpoint LIKE ? OR l.request LIKE ? OR l.response LIKE ?)').join(' OR ');
    const rows = await query(
      `SELECT l.id, l.kode, l.arah, l.method, l.endpoint, l.status_http, l.kode_respon, l.pesan, l.durasi_ms, l.created_at,
              ${lihatIsiLog ? 'l.request, l.response,' : ''} u.nama AS pengguna_nama
         FROM integrasi_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id
        WHERE (l.kode LIKE 'BPJS%' OR l.kode IN ('EKLAIM','JKN'))
          AND l.created_at >= DATE_SUB(?, INTERVAL 2 DAY)
          AND (${cocok})
        ORDER BY l.id DESC LIMIT ${BATAS_LOG + 1}`,
      [k.waktu_daftar, ...pengenal.flatMap((p) => [like(p), like(p), like(p)])],
    );
    terpotong = rows.length > BATAS_LOG;
    log = rows.slice(0, BATAS_LOG).map((r) => ({
      ...r,
      endpoint: samarkanPii(r.endpoint),
      pesan: samarkanPii(r.pesan),
      ...(lihatIsiLog ? { request: samarkanPii(parseJson(r.request)), response: samarkanPii(parseJson(r.response)) } : {}),
    }));
  }

  return ok(res, {
    kunjungan: maskPribadi(
      { id: k.id, jenis: k.jenis, no_registrasi: k.no_registrasi, no_sep: k.no_sep, no_kartu: k.no_kartu, no_rujukan: k.no_rujukan, penjamin_nama: penjamin?.nama ?? null, penjamin_jenis: penjamin?.jenis ?? null },
      req.user,
    ),
    dokumen,
    antrean: antrean.filter((a) => a.kode_booking),
    booking,
    taskid,
    klaim: klaim ? { ...klaim, riwayat: klaimRiwayat } : null,
    log,
    log_terpotong: terpotong,
    log_isi: lihatIsiLog,
    pengenal_log: pengenal,
  });
});
