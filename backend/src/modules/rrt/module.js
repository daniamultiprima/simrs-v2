/**
 * RRT / CODE BLUE — /api/v1/rrt   (P2-05, migrasi 641)
 *
 *   GET  /rrt?dari=&sampai=&status=&jenis=     log aktivasi
 *   GET  /rrt/aktif                            aktivasi berjalan (papan tim)
 *   GET  /rrt/laporan?dari=&sampai=            statistik waktu respons & luaran
 *   GET  /rrt/:id                              detail
 *   POST /rrt                                  aktivasi manual { jenis, kunjungan_id? | unit_id + lokasi, keterangan }
 *   POST /rrt/:id/terima                       tim menerima panggilan (rrt.respon)
 *   POST /rrt/:id/tiba    { waktu? }           tim tiba di lokasi (rrt.respon)
 *   POST /rrt/:id/selesai { hasil, tindakan, anggota_tim[], catatan, waktu? }   (rrt.respon)
 *   POST /rrt/:id/batal   { alasan }           alarm palsu / dibatalkan (rrt.aktifkan)
 *
 * Aktivasi OTOMATIS dari NEWS2 ≥ 7: pendengar event `ttv.tersimpan` (lihat rrt.service.js).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { assertAksesKunjungan, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import * as svc from './rrt.service.js';

onEvent('ttv.tersimpan', (p) => svc.evaluasiTtv(p));

const router = Router();
router.use(requireAuth);

const lihat = requirePermission('rrt.lihat', 'rrt.respon');
const aktifkan = requirePermission('rrt.aktifkan', 'rrt.respon');
const respon = requirePermission('rrt.respon');

/** Akses detail aktivasi yang menyangkut pasien: aturan akses kunjungan (unit/rahasia) — kecuali anggota tim RRT. */
async function cekAkses(req, a, aksi = 'BACA') {
  if (!a) throw NotFound('Aktivasi RRT');
  if (!a.kunjungan_id) return;
  const timRrt = req.user.izin.includes('*') || req.user.izin.includes('rrt.respon');
  if (timRrt) {
    // Tim RRT melayani seluruh RS → tidak dibatasi unit, tetapi pasien rahasia & log akses tetap berlaku.
    await assertAksesKunjungan({ ...req.user, unitIds: null }, { id: a.kunjungan_id, pasien_id: a.pasien_id }, { aksi, req, sumber: 'RRT' });
  } else {
    await assertAksesKunjungan(req.user, { id: a.kunjungan_id, pasien_id: a.pasien_id }, { aksi, req, sumber: 'RRT' });
  }
}

/** Daftar: pengguna terbatas unit (bukan tim RRT) hanya melihat aktivasi unitnya; nama pasien rahasia disamarkan. */
function saring(req, rows) {
  const timRrt = req.user.izin.includes('*') || req.user.izin.includes('rrt.respon');
  const unit = !timRrt && isUnitRestricted(req.user) ? new Set(req.user.unitIds.map(Number)) : null;
  const rahasiaBoleh = req.user.izin.includes('*') || req.user.izin.includes('akses.rahasia');
  return rows
    .filter((r) => !unit || unit.has(Number(r.unit_id)))
    .map((r) => (r.is_rahasia && !rahasiaBoleh ? { ...r, pasien_nama: 'Pasien (rahasia)', no_rm: null, tanggal_lahir: null } : r));
}

const periode = z.object({ dari: zx.optDate(), sampai: zx.optDate(), status: z.string().regex(/^[A-Z_,]*$/).optional(), jenis: z.enum(['RRT', 'CODE_BLUE']).optional() });

router.get('/', lihat, validate({ query: periode }), async (req, res) => {
  const q = req.validQuery;
  const sampai = q.sampai ?? formatDate();
  const dari = q.dari ?? formatDate(new Date(Date.now() - 30 * 86_400_000));
  const where = ['r.diaktifkan_at >= ?', 'r.diaktifkan_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const p = [dari, sampai];
  if (q.status) {
    where.push('r.status IN (?)');
    p.push(q.status.split(',').filter(Boolean));
  }
  if (q.jenis) {
    where.push('r.jenis = ?');
    p.push(q.jenis);
  }
  const rows = await query(`${svc.SELECT} WHERE ${where.join(' AND ')} ORDER BY r.diaktifkan_at DESC LIMIT 500`, p);
  ok(res, saring(req, rows));
});

router.get('/aktif', lihat, async (req, res) => {
  const rows = await query(`${svc.SELECT} WHERE r.status IN (?) ORDER BY r.jenis = 'CODE_BLUE' DESC, r.diaktifkan_at`, [svc.STATUS_BERJALAN]);
  ok(res, saring(req, rows));
});

router.get('/laporan', lihat, validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }).refine((v) => v.sampai >= v.dari, 'Tanggal akhir sebelum tanggal awal') }), async (req, res) => {
  const hasil = await svc.laporan(req.validQuery.dari, req.validQuery.sampai);
  ok(res, { ...hasil, daftar: saring(req, hasil.daftar) });
});

router.get('/:id', lihat, async (req, res) => {
  const a = await svc.getAktivasi(paramId(req));
  await cekAkses(req, a);
  ok(res, a);
});

const aktivasiSchema = z
  .object({
    jenis: z.enum(['RRT', 'CODE_BLUE'], { error: 'Pilih RRT atau Code Blue' }),
    kunjungan_id: zx.optId(),
    unit_id: zx.optId(),
    lokasi: zx.optStr(150),
    keterangan: zx.optStr(500),
  })
  .refine((b) => b.kunjungan_id || b.unit_id || b.lokasi, { path: ['lokasi'], message: 'Pilih pasien atau isi lokasi kejadian' });

router.post('/', aktifkan, validate({ body: aktivasiSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (conn) => {
    if (b.kunjungan_id) {
      const k = await queryOne('SELECT id, pasien_id, unit_id, status FROM kunjungan WHERE id = ?', [b.kunjungan_id], conn);
      if (!k) throw ValidationError({ kunjungan_id: 'Kunjungan tidak ditemukan' });
      if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
      // Code blue darurat: pengguna mana pun yang berwenang mengaktifkan boleh memanggil tim untuk pasien mana pun
      // (keselamatan jiwa) — akses tetap tercatat di log akses RM.
      await assertAksesKunjungan({ ...req.user, unitIds: null }, k, { aksi: 'TULIS', req, sumber: 'aktivasi RRT' });
      await queryOne('SELECT id FROM kunjungan WHERE id = ? FOR UPDATE', [k.id], conn);
      const berjalan = await queryOne('SELECT id, no_aktivasi, jenis FROM rrt_aktivasi WHERE kunjungan_id = ? AND status IN (?) ORDER BY id DESC LIMIT 1', [k.id, svc.STATUS_BERJALAN], conn);
      if (berjalan && !(b.jenis === 'CODE_BLUE' && berjalan.jenis === 'RRT')) throw Conflict(`Masih ada aktivasi berjalan untuk pasien ini (${berjalan.no_aktivasi})`);
      if (berjalan) {
        // Eskalasi RRT → Code Blue pada aktivasi yang sama.
        await query("UPDATE rrt_aktivasi SET jenis = 'CODE_BLUE', status = 'AKTIF', keterangan = LEFT(CONCAT(COALESCE(keterangan, ''), ' · Eskalasi CODE BLUE ', ?), 500) WHERE id = ?", [formatDateTime().slice(11, 16), berjalan.id], conn);
        return berjalan.id;
      }
    } else if (b.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id], conn))) {
      throw ValidationError({ unit_id: 'Unit tidak ditemukan' });
    }
    return svc.buatAktivasi(conn, { jenis: b.jenis, pemicu: 'MANUAL', kunjunganId: b.kunjungan_id ?? null, unitId: b.unit_id ?? null, lokasi: b.lokasi ?? null, keterangan: b.keterangan ?? null, userId: req.user.id });
  });
  const a = await svc.getAktivasi(id);
  svc.siarkan(a);
  await audit(req, { aksi: 'CREATE', entitas: 'rrt_aktivasi', entitasId: id, data: b });
  created(res, a);
});

/** Ubah status dengan transisi yang sah. */
async function ubah(req, { dari, ke, set, params, cek }) {
  const id = paramId(req);
  await transaction(async (conn) => {
    const a = await queryOne('SELECT * FROM rrt_aktivasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!a) throw NotFound('Aktivasi RRT');
    if (!dari.includes(a.status)) throw Conflict(`Aktivasi berstatus ${a.status} — tidak dapat diubah ke ${ke}`);
    if (cek) cek(a);
    await query(`UPDATE rrt_aktivasi SET status = ?, ${set} WHERE id = ?`, [ke, ...params, id], conn);
  });
  const a = await svc.getAktivasi(id);
  svc.siarkan(a, 'rrt:update');
  await audit(req, { aksi: 'UPDATE', entitas: 'rrt_aktivasi', entitasId: id, data: { status: ke, ...req.body } });
  return a;
}

const waktuLalu = z.object({ waktu: zx.datetimeLalu().optional() });
const sesudah = (batas, waktu, label) => {
  if (batas && waktu < String(batas)) throw ValidationError({ waktu: `Waktu tidak boleh sebelum ${label}` });
};

router.post('/:id/terima', respon, async (req, res) => {
  const a = await ubah(req, { dari: ['AKTIF'], ke: 'DITERIMA', set: 'diterima_at = ?, diterima_oleh = ?', params: [formatDateTime(), req.user.id] });
  ok(res, a);
});

router.post('/:id/tiba', respon, validate({ body: waktuLalu }), async (req, res) => {
  const w = req.body.waktu ?? formatDateTime();
  const a = await ubah(req, {
    dari: ['AKTIF', 'DITERIMA'],
    ke: 'TIBA',
    set: 'tiba_at = ?, diterima_at = COALESCE(diterima_at, ?), diterima_oleh = COALESCE(diterima_oleh, ?)',
    params: [w, w, req.user.id],
    cek: (x) => sesudah(x.diaktifkan_at, w, 'waktu aktivasi'),
  });
  ok(res, a);
});

const HASIL = ['STABIL_DI_RUANGAN', 'PINDAH_ICU', 'PINDAH_HCU', 'PINDAH_OK', 'ROSC', 'MENINGGAL', 'DNR', 'ALARM_PALSU', 'LAINNYA'];
const selesaiSchema = z.object({
  waktu: zx.datetimeLalu().optional(),
  hasil: z.enum(HASIL, { error: 'Luaran wajib dipilih' }),
  tindakan: z.string().trim().max(2000).optional().nullable(),
  anggota_tim: z.array(z.string().trim().min(2).max(100)).max(15).default([]),
  catatan: zx.optStr(1000),
});

router.post('/:id/selesai', respon, validate({ body: selesaiSchema }), async (req, res) => {
  const b = req.body;
  const w = b.waktu ?? formatDateTime();
  if (b.hasil !== 'ALARM_PALSU' && !b.anggota_tim.length) throw ValidationError({ anggota_tim: 'Catat minimal satu anggota tim yang merespons' });
  const a = await ubah(req, {
    dari: ['AKTIF', 'DITERIMA', 'TIBA'],
    ke: 'SELESAI',
    set: 'selesai_at = ?, tiba_at = COALESCE(tiba_at, ?), hasil = ?, tindakan = ?, anggota_tim = ?, catatan = ?, diselesaikan_oleh = ?',
    params: [w, w, b.hasil, b.tindakan || null, JSON.stringify(b.anggota_tim), b.catatan ?? null, req.user.id],
    cek: (x) => sesudah(x.tiba_at ?? x.diaktifkan_at, w, x.tiba_at ? 'tim tiba' : 'waktu aktivasi'),
  });
  ok(res, a);
});

router.post('/:id/batal', aktifkan, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const a = await ubah(req, { dari: ['AKTIF', 'DITERIMA', 'TIBA'], ke: 'BATAL', set: 'alasan_batal = ?, selesai_at = ?', params: [req.body.alasan, formatDateTime()] });
  ok(res, a);
});

export default { prefix: '/rrt', router };
