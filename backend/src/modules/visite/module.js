/**
 * VISITE DPJP & KEHADIRAN DOKTER — /api/v1/visite
 * (pengganti "lembar visit dokter" & "hadir dokter" v1)
 *
 *   GET    /ruangan?unit_id=&tanggal=        pasien RI per ruangan + status visite hari itu
 *   GET    /kunjungan/:kid                    lembar visite (riwayat) 1 pasien
 *   POST   /kunjungan/:kid                    { nakes_id?, waktu?, peran, catatan }
 *   DELETE /:id                               { alasan } (soft, pencatat ≤ 24 jam)
 *   GET    /kehadiran?tanggal=                jadwal dokter hari itu + status kehadiran
 *   PUT    /kehadiran                         { nakes_id, unit_id?, tanggal, status, jam_datang?, keterangan? }
 *   GET    /inm7?dari=&sampai=                kepatuhan jam visite (07:00–14:00) per DPJP — data INM 7
 *
 * Kehadiran CUTI / TIDAK_PRAKTIK / DINAS_LUAR mengirim event 'jadwal.berubah'
 * setelah commit, agar modul BPJS dapat memperbarui jadwal Mobile JKN.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { emitEvent } from '../../core/events.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDate, formatDateTime, hariIso } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kunjunganAkses, assertUnitDiizinkan } from '../klinis-common/akses.js';
import { maskPribadi } from '../../core/mask.js';

const router = Router();
router.use(requireAuth);

const tgl = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : formatDate());
const parseDb = (s) => (s ? new Date(String(s).replace(' ', 'T')) : null);
/** Jam visite yang dianggap patuh untuk INM 7 (dapat disesuaikan kebijakan RS). */
export const JAM_VISITE = { mulai: '07:00:00', selesai: '14:00:00' };

router.get('/ruangan', requirePermission('visite.kelola', 'rawat_inap.lihat'), async (req, res) => {
  const unitId = Number(req.query.unit_id);
  if (!unitId) throw ValidationError({ unit_id: 'Pilih ruangan' });
  assertUnitDiizinkan(req.user, unitId);
  const tanggal = tgl(req.query.tanggal);
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.waktu_mulai, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir,
            CONCAT(km.nama, ' / ', tt.kode) AS bed_nama, k.dokter_id, ${NAMA_NAKES_SQL('d')} AS dpjp_nama,
            (SELECT MIN(v.waktu) FROM visite v WHERE v.kunjungan_id = k.id AND v.deleted_at IS NULL AND DATE(v.waktu) = ?) AS visite_pertama,
            (SELECT COUNT(*) FROM visite v WHERE v.kunjungan_id = k.id AND v.deleted_at IS NULL AND DATE(v.waktu) = ?) AS jumlah_visite
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN nakes d ON d.id = k.dokter_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
      WHERE k.jenis = 'RI' AND k.unit_id = ? AND k.status = 'DILAYANI'
      ORDER BY bed_nama`,
    [tanggal, tanggal, unitId],
  );
  return ok(res, maskPribadi(rows, req.user).map((r) => {
    const jam = r.visite_pertama ? String(r.visite_pertama).slice(11, 19) : null;
    return { ...r, jumlah_visite: Number(r.jumlah_visite), patuh_jam: jam ? jam >= JAM_VISITE.mulai && jam <= JAM_VISITE.selesai : null };
  }));
});

router.get('/kunjungan/:kid', requirePermission('visite.kelola', 'rme.lihat'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const rows = await query(
    `SELECT v.*, ${NAMA_NAKES_SQL('n')} AS dokter_nama, n.spesialisasi, n.no_sip, n.ttd_path FROM visite v JOIN nakes n ON n.id = v.nakes_id
      WHERE v.kunjungan_id = ? AND v.deleted_at IS NULL ORDER BY v.waktu`,
    [k.id],
  );
  return ok(res, { kunjungan: { id: k.id, no_registrasi: k.no_registrasi, no_rm: k.no_rm, pasien_nama: k.pasien_nama, jenis_kelamin: k.jenis_kelamin, tanggal_lahir: k.tanggal_lahir, waktu_mulai: k.waktu_mulai, waktu_selesai: k.waktu_selesai, dokter_id: k.dokter_id, unit_id: k.unit_id }, items: rows });
});

const visiteSchema = z.object({
  nakes_id: zx.optId(),
  waktu: zx.datetime().optional(),
  peran: z.enum(['DPJP_UTAMA', 'DPJP_TAMBAHAN', 'KONSULEN', 'DOKTER_JAGA']).default('DPJP_UTAMA'),
  catatan: zx.optStr(500),
});

router.post('/kunjungan/:kid', requirePermission('visite.kelola', 'rme.tulis'), validate({ body: visiteSchema }), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'TULIS');
  if (k.jenis !== 'RI') throw Conflict('Visite dicatat untuk pasien rawat inap');
  const b = req.body;
  // Akun DOKTER mencatat visitenya sendiri. Akun non-dokter yang tertaut nakes (perawat/karu)
  // mencatat atas nama dokter yang dipilih — bukan dirinya (dulu perawat tercatat sebagai "dokter visite").
  const akunDokter = Boolean(req.user.nakesId) && String(req.user.nakesProfesi ?? '').startsWith('DOKTER');
  const nakesId = akunDokter ? Number(req.user.nakesId) : Number(b.nakes_id) || null;
  if (!nakesId) throw ValidationError({ nakes_id: 'Dokter wajib dipilih' });
  if (!akunDokter) {
    const dr = await queryOne("SELECT id FROM nakes WHERE id = ? AND profesi LIKE 'DOKTER%' AND deleted_at IS NULL", [nakesId]);
    if (!dr) throw ValidationError({ nakes_id: 'Visite hanya dapat dicatat atas nama dokter yang terdaftar' });
  }
  const waktu = b.waktu ?? formatDateTime();
  if (parseDb(waktu).getTime() > Date.now() + 5 * 60_000) throw ValidationError({ waktu: 'Waktu visite tidak boleh di masa depan' });
  // Visite hanya dalam masa rawat (mulai dirawat s.d. pulang) — dasar INM 7 & lembar visite.
  if (waktu < String(k.waktu_mulai ?? k.waktu_daftar)) throw ValidationError({ waktu: 'Waktu visite sebelum pasien mulai dirawat' });
  if (k.waktu_selesai && waktu > String(k.waktu_selesai)) throw ValidationError({ waktu: 'Waktu visite setelah pasien pulang' });
  const r = await query('INSERT INTO visite (kunjungan_id, nakes_id, waktu, peran, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?)', [k.id, nakesId, waktu, b.peran, b.catatan ?? null, req.user.id]);
  emitTo(`unit:${k.unit_id}`, 'visite:update', { kunjunganId: k.id });
  await audit(req, { aksi: 'CREATE', entitas: 'visite', entitasId: r.insertId, data: { kunjungan_id: k.id, nakes_id: nakesId } });
  return created(res, await queryOne('SELECT * FROM visite WHERE id = ?', [r.insertId]));
});

router.delete('/:id', requirePermission('visite.kelola', 'rme.tulis'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM visite WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Visite');
  await kunjunganAkses(req, row.kunjungan_id, 'TULIS');
  if (Number(row.created_by) !== Number(req.user.id)) throw Forbidden('Hanya pencatat yang dapat menghapus visite');
  if (Date.now() - parseDb(row.created_at).getTime() > 24 * 3_600_000) throw Conflict('Catatan visite sudah lewat 24 jam dan terkunci');
  await query('UPDATE visite SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [req.body.alasan, id]);
  await audit(req, { aksi: 'DELETE', entitas: 'visite', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});

// ---- Kehadiran dokter ---------------------------------------------------------------
router.get('/kehadiran', requirePermission('visite.kelola', 'antrean.lihat', 'pendaftaran.lihat'), async (req, res) => {
  const tanggal = tgl(req.query.tanggal);
  const hari = hariIso(new Date(`${tanggal}T00:00:00`));
  const rows = await query(
    `SELECT j.id AS jadwal_id, j.nakes_id, j.unit_id, j.jam_mulai, j.jam_selesai, ${NAMA_NAKES_SQL('n')} AS dokter_nama, u.nama AS unit_nama,
            COALESCE(kh.status, kh0.status) AS status, COALESCE(kh.jam_datang, kh0.jam_datang) AS jam_datang, COALESCE(kh.keterangan, kh0.keterangan) AS keterangan
       FROM jadwal_dokter j
       JOIN nakes n ON n.id = j.nakes_id
       JOIN unit u ON u.id = j.unit_id
       LEFT JOIN dokter_kehadiran kh  ON kh.nakes_id = j.nakes_id AND kh.unit_id = j.unit_id AND kh.tanggal = ?
       LEFT JOIN dokter_kehadiran kh0 ON kh0.nakes_id = j.nakes_id AND kh0.unit_id = 0 AND kh0.tanggal = ?
      WHERE j.hari = ? AND j.aktif = 1
      ORDER BY u.nama, j.jam_mulai`,
    [tanggal, tanggal, hari],
  );
  return ok(res, { tanggal, items: rows });
});

const kehadiranSchema = z.object({
  nakes_id: zx.id('Dokter wajib dipilih'),
  unit_id: zx.numOr(0, z.number().int().min(0)),
  tanggal: zx.date(),
  status: z.enum(['HADIR', 'TERLAMBAT', 'CUTI', 'TIDAK_PRAKTIK', 'DINAS_LUAR']),
  jam_datang: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format jam HH:mm (00:00–23:59)').nullable().optional()),
  keterangan: zx.optStr(255),
});

router.put('/kehadiran', requirePermission('visite.kelola'), validate({ body: kehadiranSchema }), async (req, res) => {
  const b = req.body;
  if (['HADIR', 'TERLAMBAT'].includes(b.status) && b.tanggal > formatDate()) throw ValidationError({ status: 'Kehadiran hadir/terlambat tidak dapat dicatat untuk tanggal mendatang' });
  await query(
    `INSERT INTO dokter_kehadiran (nakes_id, unit_id, tanggal, status, jam_datang, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = VALUES(status), jam_datang = VALUES(jam_datang), keterangan = VALUES(keterangan), created_by = VALUES(created_by)`,
    [b.nakes_id, b.unit_id, b.tanggal, b.status, b.jam_datang ?? null, b.keterangan ?? null, req.user.id],
  );
  if (['CUTI', 'TIDAK_PRAKTIK', 'DINAS_LUAR'].includes(b.status)) {
    // Modul lain (mis. BPJS Antrean / pendaftaran) dapat menanggapi perubahan jadwal.
    emitEvent('jadwal.berubah', { nakesId: b.nakes_id, unitId: b.unit_id || null, tanggal: b.tanggal, status: b.status });
  }
  emitTo('antrean:POLI', 'antrean:update', { kehadiran: true });
  // Layar TV jadwal dokter (modul display) memperbarui status Praktik / Belum hadir / Cuti.
  emitEvent('kehadiran.berubah', { nakesId: b.nakes_id, unitId: b.unit_id || null, tanggal: b.tanggal, status: b.status });
  await audit(req, { aksi: 'UPDATE', entitas: 'dokter_kehadiran', entitasId: b.nakes_id, data: b });
  return ok(res, b);
});

// ---- INM 7 ------------------------------------------------------------------------------
router.get('/inm7', requirePermission('visite.kelola', 'mutu.lihat'), async (req, res) => {
  const dari = tgl(req.query.dari);
  const sampai = tgl(req.query.sampai);
  if (dari > sampai) throw ValidationError({ dari: 'Tanggal awal melewati tanggal akhir' });
  // Satuan: pasien-hari dengan visite DPJP pertama tercatat.
  const rows = await query(
    `SELECT v.nakes_id, ${NAMA_NAKES_SQL('n')} AS dokter_nama, COUNT(*) AS pasien_hari,
            SUM(TIME(v.pertama) BETWEEN ? AND ?) AS patuh
       FROM (SELECT kunjungan_id, nakes_id, DATE(waktu) AS tgl, MIN(waktu) AS pertama FROM visite
              WHERE deleted_at IS NULL AND peran = 'DPJP_UTAMA' AND waktu >= ? AND waktu < DATE_ADD(?, INTERVAL 1 DAY)
              GROUP BY kunjungan_id, nakes_id, DATE(waktu)) v
       JOIN nakes n ON n.id = v.nakes_id
      GROUP BY v.nakes_id ORDER BY dokter_nama`,
    [JAM_VISITE.mulai, JAM_VISITE.selesai, dari, sampai],
  );
  const total = rows.reduce((s, r) => s + Number(r.pasien_hari), 0);
  const patuh = rows.reduce((s, r) => s + Number(r.patuh), 0);
  return ok(res, { dari, sampai, jam: JAM_VISITE, total, patuh, persen: total ? Math.round((patuh / total) * 1000) / 10 : null, per_dokter: rows.map((r) => ({ ...r, pasien_hari: Number(r.pasien_hari), patuh: Number(r.patuh) })) });
});

export default { prefix: '/visite', router };
