/**
 * ANTREAN ONLINE (admin RS) — /api/v1/bpjs/antrean
 *
 *   GET  /booking?tanggal&status&q       booking Mobile JKN (lokal)
 *   GET  /task?tanggal&gagal=true        status kirim TaskID per kunjungan
 *   POST /task/kirim-ulang               kirim ulang task yang tertunda (semua / per kunjungan)
 *   POST /kunjungan/:id/laporkan         laporkan kunjungan RJ ke BPJS (/antrean/add) manual
 *   GET  /bpjs/list-task?kodebooking     daftar task tercatat di server BPJS
 *   GET  /bpjs/dashboard?tanggal|bulan&tahun&waktu=rs|server
 *   GET  /bpjs/pendaftaran?tanggal | ?kodebooking | ?aktif=1
 *   GET  /bpjs/ref/poli | /ref/dokter | /ref/poli-fp | /ref/jadwal?poli&tanggal
 *   POST /jadwal/sync { unit_id, nakes_id }  kirim jadwal dokter lokal ke BPJS (updatejadwaldokter)
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok, parsePaging, pageMeta, likeParam, paramId } from '../../core/http.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import * as A from './bpjs.antrean.js';
import { jadwalDokterBody } from './bpjs.payload.js';

export const antreanOnlineRouter = Router();
const P = ['bpjs.antrean', 'antrean.kelola', 'bpjs.lihat'];
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const tglQ = (v) => (TGL.test(String(v ?? '')) ? String(v) : formatDate());

antreanOnlineRouter.get('/booking', requirePermission(...P), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'b.nomor', defaultDir: 'ASC' });
  const where = ['b.tanggal_periksa = ?'];
  const params = [tglQ(req.query.tanggal)];
  if (req.query.status) {
    where.push('b.status = ?');
    params.push(String(req.query.status));
  }
  if (paging.search) {
    where.push('(b.kode_booking LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR b.nomor_kartu LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = `FROM bpjs_booking b JOIN unit u ON u.id = b.unit_id JOIN nakes n ON n.id = b.nakes_id LEFT JOIN pasien p ON p.id = b.pasien_id`;
  const [rows, count] = await Promise.all([
    query(`SELECT b.*, u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama, p.nama AS pasien_nama, p.no_rm ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

/** Status TaskID per kunjungan pada tanggal tertentu (untuk memantau pelaporan ke BPJS). */
antreanOnlineRouter.get('/task', requirePermission(...P), async (req, res) => {
  const tanggal = tglQ(req.query.tanggal);
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, p.nama AS pasien_nama, p.no_rm, u.nama AS unit_nama,
            COALESCE(a.kode_booking, '') AS kode_booking, a.sumber,
            JSON_ARRAYAGG(JSON_OBJECT('id', kw.id, 'task', kw.task_id, 'waktu', kw.waktu, 'terkirim', kw.terkirim_bpjs, 'percobaan', kw.percobaan, 'respon', kw.respon_bpjs)) AS task
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
       JOIN kunjungan_waktu kw ON kw.kunjungan_id = k.id
       LEFT JOIN antrean a ON a.kunjungan_id = k.id AND a.jenis = 'POLI'
      WHERE k.jenis = 'RJ' AND k.waktu_daftar >= ? AND k.waktu_daftar < DATE_ADD(?, INTERVAL 1 DAY)
      GROUP BY k.id, a.kode_booking, a.sumber ORDER BY k.id DESC LIMIT 500`,
    [tanggal, tanggal],
  );
  const data = rows.map((r) => ({ ...r, task: (typeof r.task === 'string' ? JSON.parse(r.task) : r.task).sort((x, y) => x.task - y.task) }));
  const filtered = req.query.gagal === 'true' ? data.filter((r) => r.task.some((t) => !t.terkirim)) : data;
  return ok(res, filtered);
});

antreanOnlineRouter.post('/task/kirim-ulang', requirePermission('bpjs.antrean'), async (req, res) => {
  if (req.body?.kunjungan_id) {
    if (!Number.isInteger(Number(req.body.kunjungan_id)) || Number(req.body.kunjungan_id) <= 0) throw BadRequest('kunjungan_id tidak valid');
    const rows = await query('SELECT id FROM kunjungan_waktu WHERE kunjungan_id = ? AND terkirim_bpjs = 0 ORDER BY task_id', [Number(req.body.kunjungan_id)]);
    // Reset percobaan & jeda coba ulang; baris yang sedang dikirim (klaim < 20 dtk) dibiarkan.
    await query(
      'UPDATE kunjungan_waktu SET percobaan = 0, terakhir_coba = IF(terakhir_coba < DATE_SUB(NOW(), INTERVAL 20 SECOND), NULL, terakhir_coba) WHERE kunjungan_id = ? AND terkirim_bpjs = 0',
      [Number(req.body.kunjungan_id)],
    );
    let n = 0;
    for (const r of rows) if (await A.kirimTask(r.id)) n++;
    return ok(res, { terkirim: n, total: rows.length });
  }
  return ok(res, { terkirim: await A.prosesAntreanTask() });
});

antreanOnlineRouter.post('/kunjungan/:id/laporkan', requirePermission('bpjs.antrean'), async (req, res) => {
  const r = await A.laporkanKunjunganRj(paramId(req));
  if (r.gagal) throw BadRequest(r.gagal);
  if (r.kodeBooking) await A.prosesAntreanTask({ kunjunganId: paramId(req) });
  return ok(res, r);
});

// ---- Proxy data server BPJS -------------------------------------------------
antreanOnlineRouter.get('/bpjs/list-task', requirePermission(...P), async (req, res) => {
  if (!req.query.kodebooking) throw BadRequest('kodebooking wajib');
  return ok(res, (await A.listTask(String(req.query.kodebooking), req.user.id)).response);
});
antreanOnlineRouter.get('/bpjs/dashboard', requirePermission(...P), async (req, res) => {
  const waktu = req.query.waktu === 'server' ? 'server' : 'rs';
  const bulan = Number(req.query.bulan);
  const tahun = Number(req.query.tahun ?? new Date().getFullYear());
  if (req.query.bulan && (!Number.isInteger(bulan) || bulan < 1 || bulan > 12 || !Number.isInteger(tahun) || tahun < 2015 || tahun > 2100)) throw BadRequest('Bulan 1–12 dan tahun 2015–2100');
  const r = req.query.bulan
    ? await A.dashboardBulan(bulan, tahun, waktu, req.user.id)
    : await A.dashboardTanggal(tglQ(req.query.tanggal), waktu, req.user.id);
  return ok(res, r.response);
});
antreanOnlineRouter.get('/bpjs/pendaftaran', requirePermission(...P), async (req, res) => {
  let r;
  if (req.query.kodebooking) r = await A.pendaftaranKodeBooking(String(req.query.kodebooking), req.user.id);
  else if (req.query.aktif === '1') r = await A.pendaftaranAktif(req.user.id);
  else r = await A.pendaftaranTanggal(tglQ(req.query.tanggal), req.user.id);
  return ok(res, r.response);
});
antreanOnlineRouter.get('/bpjs/ref/poli', requirePermission(...P, 'bpjs.mapping'), async (req, res) => ok(res, (await A.refPoli(req.user.id)).response));
antreanOnlineRouter.get('/bpjs/ref/dokter', requirePermission(...P, 'bpjs.mapping'), async (req, res) => ok(res, (await A.refDokter(req.user.id)).response));
antreanOnlineRouter.get('/bpjs/ref/poli-fp', requirePermission(...P), async (req, res) => ok(res, (await A.refPoliFp(req.user.id)).response));
antreanOnlineRouter.get('/bpjs/ref/jadwal', requirePermission(...P), async (req, res) => {
  if (!req.query.poli) throw BadRequest('poli wajib');
  return ok(res, (await A.jadwalDokter(String(req.query.poli), tglQ(req.query.tanggal), req.user.id)).response);
});

/** Kirim jadwal dokter lokal (semua hari) ke BPJS agar tampil di Mobile JKN. */
antreanOnlineRouter.post('/jadwal/sync', requirePermission('bpjs.antrean', 'bpjs.mapping'), async (req, res) => {
  const unitId = Number(req.body?.unit_id);
  const nakesId = Number(req.body?.nakes_id);
  const u = await queryOne('SELECT kode_bpjs FROM unit WHERE id = ?', [unitId]);
  const n = await queryOne('SELECT kode_bpjs FROM nakes WHERE id = ?', [nakesId]);
  if (!u?.kode_bpjs || !n?.kode_bpjs) throw BadRequest('Mapping kode poli / dokter BPJS belum diisi');
  const jadwal = await query('SELECT hari, jam_mulai, jam_selesai FROM jadwal_dokter WHERE unit_id = ? AND nakes_id = ? AND aktif = 1 ORDER BY hari, jam_mulai', [unitId, nakesId]);
  if (!jadwal.length) throw NotFound('Jadwal dokter');
  // Catatan katalog: perubahan jadwal menunggu persetujuan BPJS (otomatis disetujui setelah pukul 00.00).
  const payload = jadwalDokterBody({ kodePoli: u.kode_bpjs, kodeSubspesialis: req.body?.kodesubspesialis, kodeDokter: n.kode_bpjs, jadwal });
  return ok(res, (await A.updateJadwalDokter(payload, req.user.id)).response);
});
