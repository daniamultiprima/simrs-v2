/**
 * LAMPIRAN GENERIK — /api/v1/lampiran
 *
 *   GET    /lampiran?entitas=pasien&entitas_id=12     daftar lampiran
 *   POST   /lampiran   (multipart: file, entitas, entitas_id, keterangan)
 *   POST   /lampiran/data-url  { dataUrl, entitas, entitas_id, nama }  (tanda tangan / foto kamera)
 *   GET    /lampiran/:id          tampilkan (inline — untuk viewer gambar/PDF/DICOM)
 *   GET    /lampiran/:id?unduh=1  unduh
 *   DELETE /lampiran/:id  { alasan }
 *
 * Izin per entitas didaftarkan oleh modul pemiliknya:
 *   registerLampiranEntitas('pegawai', { lihat: ['sdm.lihat'], tulis: ['sdm.kelola'], tipe: ['image','pdf'] })
 * Entitas yang tidak terdaftar ditolak.
 */
import { assertAksesKunjungan, assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { makeUploader, storeFile, storeDataUrl, streamFile } from '../../core/files.js';
import { requireAuth } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';

/** @type {Map<string, { lihat:string[], tulis:string[], tipe:string[] }>} */
const ENTITAS = new Map();

export function registerLampiranEntitas(entitas, { lihat, tulis, tipe = ['image', 'pdf'], akses = null }) {
  // `akses(user, entitasId, req, aksi)` opsional: pemeriksaan akses per baris milik modul pemilik
  // (mis. usg_pemeriksaan → aturan akses kunjungan & kunci laporan final). Melempar galat bila ditolak.
  ENTITAS.set(entitas, { lihat, tulis, tipe, akses });
}

// Entitas inti.
registerLampiranEntitas('pasien', { lihat: ['pasien.lihat', 'rme.lihat'], tulis: ['pasien.ubah', 'pasien.tambah'], tipe: ['image', 'pdf'] });
registerLampiranEntitas('kunjungan', { lihat: ['rme.lihat'], tulis: ['rme.tulis'], tipe: ['image', 'pdf', 'dicom'] });
// Semua jenis penunjang (lab, radiologi, PA, mikrobiologi, endoskopi) — petugas PA/mikro/endoskopi
// juga mengunggah & melihat lampiran hasil (galeri gambar endoskopi, foto makroskopis PA).
registerLampiranEntitas('order_penunjang', {
  lihat: ['rme.lihat', ...['lab', 'radiologi', 'pa', 'mikro', 'endoskopi'].flatMap((p) => [`${p}.lihat`, `${p}.proses`, `${p}.validasi`])],
  tulis: ['lab.proses', 'radiologi.proses', 'pa.proses', 'mikro.proses', 'endoskopi.proses'],
  tipe: ['image', 'pdf', 'dicom'],
});
registerLampiranEntitas('nakes', { lihat: ['master.lihat'], tulis: ['master.kelola'], tipe: ['image', 'pdf'] });

function rule(entitas) {
  const r = ENTITAS.get(entitas);
  if (!r) throw BadRequest(`Jenis lampiran "${entitas}" tidak dikenal`);
  return r;
}
const can = (user, codes) => codes.some((c) => hasPermission(user.izin, c));
/** Jenis order penunjang → awalan izin instalasinya. */
const IZIN_JENIS_ORDER = { LAB: 'lab', RADIOLOGI: 'radiologi', PA: 'pa', MIKRO: 'mikro', ENDOSKOPI: 'endoskopi' };


// KEAMANAN: lampiran klinis mengikuti aturan akses kunjungan/pasiennya
// (pembatasan unit, pasien rahasia, log akses rekam medis).
// `aksi`: 'BACA' (lihat/unduh) atau 'TULIS' (unggah/hapus) — unggah & hapus juga wajib
// lolos pembatasan unit & status rahasia, bukan hanya izin modul (cegah IDOR).
async function assertAksesEntitas(user, entitas, entitasId, req, aksi = 'BACA') {
  const tulis = aksi === 'TULIS';
  if (entitas === 'kunjungan') {
    const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [entitasId]);
    if (k) await assertAksesKunjungan(user, k, { req, aksi, sumber: 'Lampiran kunjungan' });
    else if (tulis) throw NotFound('Kunjungan');
  } else if (entitas === 'order_penunjang') {
    const k = await queryOne('SELECT k.id, k.pasien_id, k.unit_id, o.status AS order_status, o.jenis AS order_jenis FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id WHERE o.id = ?', [entitasId]);
    // Unggah/hapus lampiran hasil hanya oleh petugas instalasi pemilik order (lab.proses untuk order LAB,
    // radiologi.proses untuk RADIOLOGI, dst.) — sama dengan endpoint /penunjang/order/:id/lampiran.
    if (k && tulis) {
      const prefix = IZIN_JENIS_ORDER[k.order_jenis];
      if (!prefix || !['proses', 'validasi'].some((a) => hasPermission(user.izin, `${prefix}.${a}`))) throw Forbidden('Lampiran hasil hanya dapat diubah petugas instalasi pemilik order');
    }
    if (k) await assertAksesKunjungan(user, k, { req, aksi, sumber: 'Lampiran penunjang' });
    else if (tulis) throw NotFound('Order penunjang');
    // Hasil yang sudah divalidasi (SELESAI) / dibatalkan terkunci — lampiran hasil tidak boleh ditambah/dihapus.
    if (k && tulis && ['SELESAI', 'BATAL'].includes(k.order_status)) throw Conflict(`Order sudah ${k.order_status}, lampiran hasil terkunci`);
  } else if (entitas === 'pasien') {
    await assertAksesPasien(user, entitasId, { req, aksi, sumber: 'Lampiran pasien' });
  } else if (ENTITAS.get(entitas)?.akses) {
    await ENTITAS.get(entitas).akses(user, entitasId, req, aksi);
  }
}

/** entitas_id dari query/body → bilangan bulat positif atau 400. */
function idEntitas(v) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw BadRequest('entitas_id tidak valid');
  return n;
}

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const entitas = String(req.query.entitas ?? '');
  if (!can(req.user, rule(entitas).lihat)) throw Forbidden();
  const entitasId = idEntitas(req.query.entitas_id);
  await assertAksesEntitas(req.user, entitas, entitasId, req);
  const rows = await query(
    `SELECT l.id, l.nama_asli, l.mime, l.ukuran, l.keterangan, l.created_at, u.nama AS diunggah_oleh
       FROM lampiran l LEFT JOIN pengguna u ON u.id = l.created_by
      WHERE l.entitas = ? AND l.entitas_id = ? AND l.deleted_at IS NULL ORDER BY l.id DESC`,
    [entitas, entitasId],
  );
  return ok(res, rows.map((r) => ({ ...r, url: `/api/v1/lampiran/${r.id}` })));
});

/** Unggah file. Tipe file divalidasi setelah entitas diketahui. */
router.post('/', (req, res, next) => makeUploader(['image', 'pdf', 'dicom'])(req, res, next), async (req, res) => {
  const entitas = String(req.body.entitas ?? '');
  const r = rule(entitas);
  if (!can(req.user, r.tulis)) throw Forbidden();
  const entitasId = idEntitas(req.body.entitas_id);
  const group = req.file?.mimetype === 'application/pdf' ? 'pdf' : req.file?.mimetype === 'application/dicom' ? 'dicom' : 'image';
  if (!r.tipe.includes(group)) throw BadRequest(`Lampiran ${entitas} hanya menerima: ${r.tipe.join(', ')}`);
  await assertAksesEntitas(req.user, entitas, entitasId, req, 'TULIS');
  const lamp = await storeFile({ file: req.file, entitas, entitasId, keterangan: req.body.keterangan, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'lampiran', entitasId: lamp.id, data: { entitas, entitasId, nama: lamp.nama_asli } });
  return created(res, { ...lamp, url: `/api/v1/lampiran/${lamp.id}` });
});

const dataUrlSchema = z.object({
  dataUrl: z.string().max(3_000_000),
  entitas: z.string().max(60),
  entitas_id: z.coerce.number().int().positive(),
  nama: z.string().max(60).optional(),
  keterangan: z.string().max(255).optional(),
});
router.post('/data-url', validate({ body: dataUrlSchema }), async (req, res) => {
  const b = req.body;
  if (!can(req.user, rule(b.entitas).tulis)) throw Forbidden();
  await assertAksesEntitas(req.user, b.entitas, b.entitas_id, req, 'TULIS');
  const lamp = await storeDataUrl({ dataUrl: b.dataUrl, entitas: b.entitas, entitasId: b.entitas_id, nama: b.nama, keterangan: b.keterangan, userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'lampiran', entitasId: lamp.id, data: { entitas: b.entitas, entitasId: b.entitas_id } });
  return created(res, { ...lamp, url: `/api/v1/lampiran/${lamp.id}` });
});

router.get('/:id', async (req, res) => {
  const row = await queryOne('SELECT * FROM lampiran WHERE id = ? AND deleted_at IS NULL', [paramId(req)]);
  if (!row) throw NotFound('Lampiran');
  if (!can(req.user, rule(row.entitas).lihat)) throw Forbidden();
  await assertAksesEntitas(req.user, row.entitas, Number(row.entitas_id), req);
  streamFile(res, row, { download: req.query.unduh === '1' });
});

router.delete('/:id', async (req, res) => {
  const row = await queryOne('SELECT * FROM lampiran WHERE id = ? AND deleted_at IS NULL', [paramId(req)]);
  if (!row) throw NotFound('Lampiran');
  if (!can(req.user, rule(row.entitas).tulis)) throw Forbidden();
  const alasan = String(req.body?.alasan ?? '').trim();
  if (alasan.length < 3) throw BadRequest('Alasan hapus wajib diisi');
  await assertAksesEntitas(req.user, row.entitas, Number(row.entitas_id), req, 'TULIS');
  // LEFT(..., 255): kolom keterangan VARCHAR(255) — tanpa ini hapus gagal (data terlalu panjang).
  await query("UPDATE lampiran SET deleted_at = NOW(), keterangan = LEFT(CONCAT(COALESCE(keterangan, ''), ' [dihapus: ', ?, ']'), 255) WHERE id = ? AND deleted_at IS NULL", [alasan.slice(0, 120), row.id]);
  await audit(req, { aksi: 'DELETE', entitas: 'lampiran', entitasId: row.id, data: { alasan } });
  return ok(res, { id: row.id });
});

export default { prefix: '/lampiran', router };
