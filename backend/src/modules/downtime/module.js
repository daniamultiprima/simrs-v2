/**
 * MODE DOWNTIME SIMRS — /api/v1/downtime  (STARKES KMK 1596/2024 MRMIK 13.1)
 *
 *   GET  /status                       (semua staf login) kejadian berlangsung/pemulihan → banner & mode susulan
 *   GET  /ringkasan                    kejadian aktif, snapshot terakhir, pengaturan, jumlah susulan
 *   GET  /pengaturan                   (ubah: PUT /pengaturan/downtime — izin downtime.kelola)
 *   Kejadian : GET/POST /kejadian · GET/PATCH /kejadian/:id · POST /kejadian/:id/pulih
 *              PUT /kejadian/:id/checklist/:idx · POST /kejadian/:id/tutup   (bukti: lampiran 'downtime_kejadian')
 *   Snapshot : GET /snapshot · POST /snapshot (buat manual) · POST /snapshot/:id/unduh { frasa, alasan }
 *   Susulan  : GET /susulan?kejadian_id= · GET /susulan/cek?entitas=&entitas_id= · POST /susulan (penanda manual)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { partialUpdate, zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { securityLog } from '../../middlewares/request-context.js';
import { emitTo } from '../../realtime/socket.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import * as snap from './snapshot.js';
import { bersihkanCacheKejadian, bolehSusulan, catatSusulan, pasangPengamatSusulan, MASA_SUSULAN_HARI } from './susulan.js';

registerLampiranEntitas('downtime_kejadian', { lihat: ['downtime.lihat', 'downtime.kelola'], tulis: ['downtime.kelola'], tipe: ['image', 'pdf'] });
pasangPengamatSusulan();
if (process.env.NODE_ENV !== 'test') snap.mulaiJobSnapshot();

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('downtime.lihat', 'downtime.kelola', 'downtime.snapshot');
const kelola = requirePermission('downtime.kelola');

// ---- Status ringan untuk semua staf (banner + pilihan kejadian mode susulan) ------------
router.get('/status', async (_req, res) => {
  const rows = await query(
    `SELECT id, no_kejadian, jenis, cakupan, sistem_terdampak, mulai_at, selesai_at, status, ditutup_at FROM downtime_kejadian
      WHERE status <> 'DITUTUP' OR ditutup_at >= NOW() - INTERVAL ? DAY ORDER BY mulai_at DESC LIMIT 20`,
    [MASA_SUSULAN_HARI],
  );
  return ok(res, { berlangsung: rows.filter((r) => r.status === 'BERLANGSUNG'), susulan: rows.filter((r) => bolehSusulan(r)) });
});

router.get('/ringkasan', lihat, async (_req, res) => {
  const [aktif, [terakhir], [n], cfg] = await Promise.all([
    query("SELECT id, no_kejadian, jenis, cakupan, mulai_at, status FROM downtime_kejadian WHERE status <> 'DITUTUP' ORDER BY mulai_at DESC"),
    query('SELECT id, sumber, ringkasan, created_at FROM downtime_snapshot WHERE dihapus_at IS NULL ORDER BY id DESC LIMIT 1'),
    query(`SELECT COUNT(*) AS kejadian_30, SUM(TIMESTAMPDIFF(MINUTE, mulai_at, COALESCE(selesai_at, NOW()))) AS menit_30,
                  (SELECT COUNT(*) FROM input_susulan WHERE created_at >= NOW() - INTERVAL 30 DAY) AS susulan_30
             FROM downtime_kejadian WHERE mulai_at >= NOW() - INTERVAL 30 DAY`),
    snap.pengaturanDowntime(),
  ]);
  return ok(res, { aktif, snapshot_terakhir: terakhir ?? null, kejadian_30: Number(n.kejadian_30 ?? 0), menit_30: Number(n.menit_30 ?? 0), susulan_30: Number(n.susulan_30 ?? 0), pengaturan: cfg });
});
router.get('/pengaturan', lihat, async (_req, res) => ok(res, await snap.pengaturanDowntime()));

// =============================================================================
// KEJADIAN (log gangguan)
// =============================================================================
const kejadianSchema = z.object({
  jenis: z.enum(['TERENCANA', 'TIDAK_TERENCANA'], { error: 'Pilih jenis downtime' }),
  cakupan: z.enum(['SIMRS_TOTAL', 'SEBAGIAN_MODUL', 'JARINGAN', 'LISTRIK', 'SERVER_DATABASE', 'INTEGRASI_EKSTERNAL', 'PERANGKAT'], { error: 'Pilih cakupan' }),
  sistem_terdampak: zx.optStr(255),
  unit_terdampak: zx.optStr(255),
  mulai_at: zx.datetime('Waktu mulai wajib diisi'),
  rencana_selesai_at: zx.datetime().optional().nullable(),
  sebab: zx.optStr(1000),
  dampak: zx.optStr(1000),
  tindakan: zx.optStr(2000),
  tiket_provider: zx.optStr(120),
});
const SELECT_KEJ = `SELECT d.*, a.nama AS pelapor_nama, b.nama AS penutup_nama,
    TIMESTAMPDIFF(MINUTE, d.mulai_at, COALESCE(d.selesai_at, NOW())) AS durasi_menit,
    (SELECT COUNT(*) FROM input_susulan s WHERE s.kejadian_id = d.id) AS jumlah_susulan,
    (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'downtime_kejadian' AND l.entitas_id = d.id AND l.deleted_at IS NULL) AS jumlah_bukti
  FROM downtime_kejadian d LEFT JOIN pengguna a ON a.id = d.dilaporkan_by LEFT JOIN pengguna b ON b.id = d.ditutup_by`;
async function getKejadian(id) {
  const r = await queryOne(`${SELECT_KEJ} WHERE d.id = ?`, [id]);
  if (!r) throw NotFound('Kejadian downtime');
  return r;
}
const cekWaktu = (b) => {
  const e = {};
  const now = Date.now() + 10 * 60_000;
  if (b.mulai_at && b.jenis === 'TIDAK_TERENCANA' && new Date(b.mulai_at.replace(' ', 'T')).getTime() > now) e.mulai_at = 'Gangguan tidak terencana tidak boleh di masa depan';
  if (b.rencana_selesai_at && b.mulai_at && b.rencana_selesai_at <= b.mulai_at) e.rencana_selesai_at = 'Rencana selesai harus setelah mulai';
  if (Object.keys(e).length) throw ValidationError(e);
};

router.get('/kejadian', lihat, validate({ query: z.object({ status: z.enum(['BERLANGSUNG', 'PULIH', 'DITUTUP']).optional(), tahun: zx.optNum(z.number().int().min(2000).max(2100)) }) }), async (req, res) => {
  const { status, tahun } = req.validQuery;
  const w = ['1=1'];
  const p = [];
  if (status) w.push('d.status = ?'), p.push(status);
  if (tahun) w.push('YEAR(d.mulai_at) = ?'), p.push(tahun);
  return ok(res, await query(`${SELECT_KEJ} WHERE ${w.join(' AND ')} ORDER BY d.mulai_at DESC LIMIT 300`, p));
});
router.get('/kejadian/:id', lihat, async (req, res) => ok(res, await getKejadian(paramId(req))));
router.post('/kejadian', kelola, validate({ body: kejadianSchema }), async (req, res) => {
  cekWaktu(req.body);
  const cfg = await snap.pengaturanDowntime();
  const b = req.body;
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'DT');
    const r = await query(
      `INSERT INTO downtime_kejadian (no_kejadian, jenis, cakupan, sistem_terdampak, unit_terdampak, mulai_at, rencana_selesai_at, sebab, dampak, tindakan, tiket_provider, checklist, dilaporkan_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.jenis, b.cakupan, b.sistem_terdampak ?? null, b.unit_terdampak ?? null, b.mulai_at, b.rencana_selesai_at ?? null, b.sebab ?? null, b.dampak ?? null, b.tindakan ?? null, b.tiket_provider ?? null,
        JSON.stringify(cfg.checklist_pemulihan.map((label, i) => ({ kode: i + 1, label, selesai: false, oleh: null, waktu: null, catatan: null }))), req.user.id],
      conn,
    );
    return r.insertId;
  });
  bersihkanCacheKejadian();
  await audit(req, { aksi: 'CREATE', entitas: 'downtime_kejadian', entitasId: id, data: b });
  emitTo('unit:KEAMANAN', 'downtime:kejadian', { id, status: 'BERLANGSUNG' });
  return created(res, await getKejadian(id));
});
router.patch('/kejadian/:id', kelola, validate({ body: partialUpdate(kejadianSchema).extend({ selesai_at: zx.datetime().optional().nullable() }) }), async (req, res) => {
  const id = paramId(req);
  const k = await getKejadian(id);
  if (k.status === 'DITUTUP') throw Conflict('Kejadian sudah ditutup');
  const gabung = { ...k, ...req.body };
  cekWaktu(gabung);
  if (gabung.selesai_at && gabung.selesai_at < gabung.mulai_at) throw ValidationError({ selesai_at: 'Selesai sebelum mulai' });
  const cols = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (cols.length) await query(`UPDATE downtime_kejadian SET ${cols.map(([c]) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
  bersihkanCacheKejadian();
  await audit(req, { aksi: 'UPDATE', entitas: 'downtime_kejadian', entitasId: id, data: req.body });
  return ok(res, await getKejadian(id));
});
router.post('/kejadian/:id/pulih', kelola, validate({ body: z.object({ selesai_at: zx.datetimeLalu().optional(), sebab: zx.optStr(1000), tindakan: zx.optStr(2000) }) }), async (req, res) => {
  const id = paramId(req);
  const k = await getKejadian(id);
  if (k.status !== 'BERLANGSUNG') throw Conflict('Kejadian tidak sedang berlangsung');
  const selesai = req.body.selesai_at ?? formatDateTime(new Date());
  if (selesai < k.mulai_at) throw ValidationError({ selesai_at: 'Waktu pulih sebelum waktu mulai' });
  await query("UPDATE downtime_kejadian SET status = 'PULIH', selesai_at = ?, sebab = COALESCE(?, sebab), tindakan = COALESCE(?, tindakan) WHERE id = ?", [selesai, req.body.sebab ?? null, req.body.tindakan ?? null, id]);
  bersihkanCacheKejadian();
  await audit(req, { aksi: 'UPDATE', entitas: 'downtime_kejadian', entitasId: id, data: { status: 'PULIH', selesai_at: selesai } });
  emitTo('unit:KEAMANAN', 'downtime:kejadian', { id, status: 'PULIH' });
  return ok(res, await getKejadian(id));
});
router.put('/kejadian/:id/checklist/:idx', kelola, validate({ body: z.object({ selesai: zx.bool(), catatan: zx.optStr(255) }) }), async (req, res) => {
  const id = paramId(req);
  const idx = Number(req.params.idx);
  const k = await getKejadian(id);
  if (k.status === 'DITUTUP') throw Conflict('Kejadian sudah ditutup');
  const list = Array.isArray(k.checklist) ? k.checklist : [];
  const item = list.find((c) => Number(c.kode) === idx);
  if (!item) throw NotFound('Butir checklist');
  Object.assign(item, { selesai: req.body.selesai, catatan: req.body.catatan ?? item.catatan ?? null, oleh: req.body.selesai ? req.user.nama : null, waktu: req.body.selesai ? formatDateTime(new Date()) : null });
  await query('UPDATE downtime_kejadian SET checklist = ? WHERE id = ?', [JSON.stringify(list), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'downtime_kejadian', entitasId: id, data: { checklist: idx, selesai: req.body.selesai } });
  return ok(res, await getKejadian(id));
});
router.post('/kejadian/:id/tutup', kelola, validate({ body: z.object({ catatan_tutup: zx.optStr(1000) }) }), async (req, res) => {
  const id = paramId(req);
  const k = await getKejadian(id);
  if (k.status !== 'PULIH') throw Conflict('Tandai sistem pulih sebelum menutup kejadian');
  const belum = (k.checklist ?? []).filter((c) => !c.selesai);
  if (belum.length && !req.body.catatan_tutup) throw ValidationError({ catatan_tutup: `${belum.length} butir checklist pemulihan belum selesai — jelaskan alasannya` });
  await query("UPDATE downtime_kejadian SET status = 'DITUTUP', ditutup_by = ?, ditutup_at = NOW(), catatan_tutup = ? WHERE id = ?", [req.user.id, req.body.catatan_tutup ?? null, id]);
  bersihkanCacheKejadian();
  await audit(req, { aksi: 'UPDATE', entitas: 'downtime_kejadian', entitasId: id, data: { status: 'DITUTUP', checklist_belum: belum.length } });
  return ok(res, await getKejadian(id));
});

// =============================================================================
// SNAPSHOT
// =============================================================================
router.get('/snapshot', requirePermission('downtime.snapshot', 'downtime.kelola'), async (_req, res) => {
  const rows = await query(
    `SELECT s.id, s.sumber, s.ukuran, s.sha256, s.ringkasan, s.durasi_ms, s.created_at, s.dihapus_at, u.nama AS dibuat_nama,
            (SELECT COUNT(*) FROM downtime_snapshot_unduh d WHERE d.snapshot_id = s.id) AS jumlah_unduh
       FROM downtime_snapshot s LEFT JOIN pengguna u ON u.id = s.dibuat_by ORDER BY s.id DESC LIMIT 100`,
  );
  const unduhan = await query(
    `SELECT d.id, d.snapshot_id, d.alasan, d.ip, d.created_at, u.nama AS pengguna_nama FROM downtime_snapshot_unduh d JOIN pengguna u ON u.id = d.pengguna_id
      ORDER BY d.id DESC LIMIT 50`,
  );
  return ok(res, { snapshot: rows, unduhan });
});
router.post('/snapshot', kelola, async (req, res) => {
  const s = await snap.buatSnapshot({ sumber: 'MANUAL', penggunaId: req.user.id });
  if (!s) throw Conflict('Snapshot sedang dibuat proses lain — coba lagi sebentar');
  await audit(req, { aksi: 'CREATE', entitas: 'downtime_snapshot', entitasId: s.id, data: s.ringkasan });
  return created(res, s);
});
router.post(
  '/snapshot/:id/unduh',
  requirePermission('downtime.snapshot'),
  validate({ body: z.object({ frasa: z.string().max(128), alasan: zx.str(255, 'Alasan unduh wajib diisi').refine((s) => s.length >= 10, 'Alasan minimal 10 karakter') }) }),
  async (req, res) => {
    const id = paramId(req);
    const galat = snap.cekFrasa(req.body.frasa, req.user.username);
    if (galat) throw ValidationError({ frasa: galat });
    const row = await queryOne('SELECT * FROM downtime_snapshot WHERE id = ?', [id]);
    if (!row) throw NotFound('Snapshot');
    if (row.dihapus_at) throw Conflict('Berkas snapshot sudah dihapus oleh rotasi');
    let data;
    try {
      data = await snap.bacaSnapshot(row);
    } catch (e) {
      securityLog('SNAPSHOT_RUSAK', req, { snapshot_id: id, galat: e.message });
      throw BadRequest('Berkas snapshot rusak atau tidak dapat dibuka');
    }
    const paket = await snap.enkripsiFrasa(Buffer.from(JSON.stringify(data), 'utf8'), req.body.frasa);
    const diunduhAt = formatDateTime(new Date());
    const html = snap.htmlLuring(paket, { judul: `Snapshot Downtime ${data.rumah_sakit} — ${data.dibuat_at}`, diunduhOleh: `${req.user.nama} (${req.user.username})`, diunduhAt });
    await query('INSERT INTO downtime_snapshot_unduh (snapshot_id, pengguna_id, alasan, ip) VALUES (?, ?, ?, ?)', [id, req.user.id, req.body.alasan, req.ip]);
    await audit(req, { aksi: 'UNDUH', entitas: 'downtime_snapshot', entitasId: id, data: { alasan: req.body.alasan, ...snap.ringkasData(data) } });
    securityLog('SNAPSHOT_DIUNDUH', req, { snapshot_id: id });
    const nama = `snapshot-downtime-${String(data.dibuat_at).replace(/[^0-9]/g, '').slice(0, 12)}.html`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nama}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    return res.send(html);
  },
);

// =============================================================================
// INPUT SUSULAN
// =============================================================================
router.get('/susulan', lihat, validate({ query: z.object({ kejadian_id: zx.optId(), entitas: z.string().regex(/^[a-z0-9_]{2,60}$/).optional() }) }), async (req, res) => {
  const { kejadian_id, entitas } = req.validQuery;
  const w = ['1=1'];
  const p = [];
  if (kejadian_id) w.push('s.kejadian_id = ?'), p.push(kejadian_id);
  if (entitas) w.push('s.entitas = ?'), p.push(entitas);
  const rows = await query(
    `SELECT s.*, d.no_kejadian, u.nama AS petugas_nama FROM input_susulan s JOIN downtime_kejadian d ON d.id = s.kejadian_id
       LEFT JOIN pengguna u ON u.id = s.dicatat_by WHERE ${w.join(' AND ')} ORDER BY s.id DESC LIMIT 500`,
    p,
  );
  return ok(res, rows);
});
/** Penanda untuk satu data (dipakai layar klinis untuk menampilkan label "input susulan"). */
router.get('/susulan/cek', validate({ query: z.object({ entitas: z.string().regex(/^[a-z0-9_]{2,60}$/), entitas_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }) }), async (req, res) => {
  const rows = await query(
    `SELECT s.id, s.aksi, s.waktu_asli, s.alasan, s.created_at, s.di_luar_periode, d.no_kejadian FROM input_susulan s JOIN downtime_kejadian d ON d.id = s.kejadian_id
      WHERE s.entitas = ? AND s.entitas_id = ? ORDER BY s.id`,
    [req.validQuery.entitas, req.validQuery.entitas_id],
  );
  return ok(res, rows);
});
router.post(
  '/susulan',
  lihat,
  validate({
    body: z.object({
      kejadian_id: zx.id('Pilih kejadian downtime'),
      entitas: z.string().regex(/^[a-z0-9_]{2,60}$/, 'Nama entitas tidak valid'),
      entitas_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, 'ID data tidak valid'),
      waktu_asli: zx.datetimeLalu('Waktu asli pelayanan wajib diisi'),
      alasan: zx.str(255, 'Alasan wajib diisi'),
    }),
  }),
  async (req, res) => {
    const b = req.body;
    const k = await queryOne('SELECT id, status, mulai_at, selesai_at, ditutup_at FROM downtime_kejadian WHERE id = ?', [b.kejadian_id]);
    if (!k) throw NotFound('Kejadian downtime');
    if (!bolehSusulan(k)) throw Conflict(`Kejadian sudah ditutup lebih dari ${MASA_SUSULAN_HARI} hari`);
    const id = await catatSusulan({ kejadianId: b.kejadian_id, entitas: b.entitas, entitasId: b.entitas_id, aksi: 'MANUAL', waktuAsli: b.waktu_asli, alasan: b.alasan, requestId: req.id, penggunaId: req.user.id });
    await audit(req, { aksi: 'CREATE', entitas: 'input_susulan', entitasId: id, data: b });
    return created(res, { id });
  },
);

export default { prefix: '/downtime', router };
