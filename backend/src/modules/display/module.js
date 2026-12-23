/**
 * LAYAR INFORMASI PUBLIK (TV / signage) — /api/v1/display
 *
 * PUBLIK (tanpa login, HANYA-BACA, data agregat tanpa identitas pasien, dibatasi laju):
 *   GET  /publik/info?layar=informasi        pengaturan layar + slide aktif (pengumuman, tarif, edukasi, video)
 *   GET  /publik/profil/:kode                opsi TV tersimpan (unit, tema, interval, panel)
 *   GET  /publik/kamar?unit_ids=1,2          ketersediaan tempat tidur per ruang × kelas (angka = SIRANAP)
 *   GET  /publik/jadwal?unit_ids=&rentang=hari|minggu   jadwal praktik + status realtime + sisa kuota
 *   GET  /publik/farmasi?unit_ids=           status resep per nomor antrean (diproses / siap diambil)
 *   GET  /publik/igd                         jumlah pasien IGD per level triase (tanpa nama)
 *   (antrean memakai /antrean/publik/display yang sudah ada)
 *
 * ADMIN (login; izin layar_informasi.kelola atau pengaturan.ubah):
 *   GET/PUT        /admin/pengaturan
 *   GET/POST       /admin/slide        PUT/DELETE /admin/slide/:id     PUT /admin/slide-urutan
 *   GET/POST       /admin/profil       PUT/DELETE /admin/profil/:id
 *   POST           /admin/gambar       unggah gambar slide (PNG/JPG/WEBP ≤ 5 MB → /files/public/layar/)
 *   POST           /admin/muat-ulang   perintahkan semua TV memuat ulang halaman
 *
 * REALTIME: socket room `display:<kamar|jadwal|farmasi|info|igd>` event 'display:refresh'
 * (lihat display.realtime.js) + room `display:semua` event 'display:muat-ulang'.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { makeUploader, validMagic, FILE_TYPES } from '../../core/files.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { cached, kabarkan, muatUlangSemua } from './display.realtime.js';
import * as svc from './display.service.js';

const router = Router();

// =============================================================================
// PUBLIK
// =============================================================================

// TV memuat ulang saat ada siaran + cadangan berkala; 240/menit per IP cukup longgar
// untuk beberapa TV di balik satu NAT, namun mencegah penyalahgunaan (scraping/DoS).
const publikLimiter = rateLimit({
  windowMs: 60_000,
  limit: 240,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan layar. Tunggu sebentar.' } },
});

/** Ramah cache: browser/proxy wajib validasi ulang (ETag → 304 bila tidak berubah). */
function publik(_req, res, next) {
  res.set('Cache-Control', 'no-cache');
  res.set('X-Robots-Tag', 'noindex');
  next();
}

const unitQuery = z.object({ unit_ids: z.string().max(300).optional().transform(svc.parseIds) });
const ttl = (s) => s * 1000;

router.get('/publik/info', publikLimiter, publik, validate({ query: z.object({ layar: z.enum(svc.JENIS_LAYAR).optional() }) }), async (req, res) => {
  const layar = req.validQuery.layar ?? null;
  return ok(res, await cached(`info:${layar ?? '*'}`, ttl(30), () => svc.dataInfo(layar)));
});

router.get('/publik/profil/:kode', publikLimiter, publik, async (req, res) => {
  const kode = String(req.params.kode ?? '').toLowerCase();
  const p = await cached(`info:profil:${kode}`, ttl(30), () => svc.profilPublik(kode));
  if (!p) throw NotFound('Profil layar');
  return ok(res, p);
});

router.get('/publik/kamar', publikLimiter, publik, validate({ query: unitQuery }), async (req, res) => {
  const ids = req.validQuery.unit_ids;
  return ok(res, await cached(`kamar:${ids.join(',')}`, ttl(20), () => svc.dataKamar(ids)));
});

router.get(
  '/publik/jadwal',
  publikLimiter,
  publik,
  validate({ query: unitQuery.extend({ rentang: z.enum(['hari', 'minggu']).default('hari') }) }),
  async (req, res) => {
    const { unit_ids: ids, rentang } = req.validQuery;
    // Sisa kuota ikut berubah setiap ada pendaftaran → cache singkat.
    if (rentang === 'minggu') return ok(res, await cached(`jadwal:minggu:${ids.join(',')}`, ttl(60), () => svc.jadwalMingguan(ids)));
    return ok(res, await cached(`jadwal:hari:${ids.join(',')}`, ttl(5), () => svc.jadwalHariIni(ids)));
  },
);

router.get('/publik/farmasi', publikLimiter, publik, validate({ query: unitQuery }), async (req, res) => {
  const ids = req.validQuery.unit_ids;
  return ok(
    res,
    await cached(`farmasi:${ids.join(',')}`, ttl(5), async () => {
      const { farmasi_inisial } = await svc.getPengaturan();
      return svc.dataFarmasi(ids, { tampilInisial: farmasi_inisial });
    }),
  );
});

router.get('/publik/igd', publikLimiter, publik, async (_req, res) => {
  return ok(
    res,
    await cached('igd', ttl(10), async () => {
      const { kapasitas_igd } = await svc.getPengaturan();
      return svc.dataIgd(kapasitas_igd);
    }),
  );
});

// =============================================================================
// ADMIN
// =============================================================================
const admin = Router();
admin.use(requireAuth, requirePermission('layar_informasi.kelola', 'pengaturan.ubah'));

// ---- Pengaturan umum ----------------------------------------------------------
admin.get('/pengaturan', async (_req, res) => ok(res, await svc.getPengaturan()));

admin.put('/pengaturan', validate({ body: svc.PENGATURAN_SCHEMA }), async (req, res) => {
  const data = await svc.simpanPengaturan(req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'layar_pengaturan', entitasId: 'umum', data });
  for (const t of ['info', 'farmasi', 'igd']) kabarkan(t);
  return ok(res, data);
});

// ---- Slide --------------------------------------------------------------------
const nullableStr = (max) => z.preprocess((v) => (v === '' || v === undefined ? null : v), z.string().trim().max(max).nullable());
const slideSchema = z
  .object({
    judul: zx.str(150, 'Judul wajib diisi'),
    jenis: z.enum(svc.JENIS_SLIDE, { error: 'Jenis slide tidak valid' }),
    isi: nullableStr(2000),
    gambar_url: z.preprocess(
      (v) => (v === '' || v === undefined ? null : v),
      z.string().regex(svc.GAMBAR_URL_RE, 'Gambar harus diunggah lewat tombol Unggah').nullable(),
    ),
    video_url: nullableStr(500),
    data: z
      .object({
        layanan_ids: z.array(z.coerce.number().int().positive()).max(40).default([]),
        baris: z
          .array(z.object({ nama: zx.str(120, 'Nama layanan wajib diisi'), harga: zx.optNum(z.number().min(0).max(999_999_999)).default(null), keterangan: nullableStr(120).default(null) }))
          .max(40)
          .default([]),
      })
      .nullable()
      .default(null),
    warna: z.enum(svc.WARNA_SLIDE).default('BRAND'),
    durasi_detik: zx.num(z.number().int().min(3).max(600)).default(12),
    layar: z.array(z.enum(svc.JENIS_LAYAR)).max(7).nullable().default(null),
    urutan: zx.numOr(0, z.number().int().min(0).max(100000)),
    aktif: zx.bool().default(true),
    mulai: z.preprocess((v) => (v === '' || v === undefined ? null : v), zx.datetime().nullable()),
    selesai: z.preprocess((v) => (v === '' || v === undefined ? null : v), zx.datetime().nullable()),
  })
  .refine((b) => !b.mulai || !b.selesai || b.mulai <= b.selesai, { path: ['selesai'], message: 'Waktu selesai harus setelah waktu mulai' })
  .refine((b) => b.jenis !== 'GAMBAR' || b.gambar_url, { path: ['gambar_url'], message: 'Slide gambar wajib memiliki gambar' })
  .refine((b) => b.jenis !== 'VIDEO' || b.video_url, { path: ['video_url'], message: 'Slide video wajib memiliki URL video' })
  .refine((b) => b.jenis !== 'TARIF' || (b.data && (b.data.layanan_ids.length || b.data.baris.length)), { path: ['data'], message: 'Pilih layanan atau isi baris tarif' });

const SLIDE_COLS = ['judul', 'jenis', 'isi', 'gambar_url', 'video_url', 'data', 'warna', 'durasi_detik', 'layar', 'urutan', 'aktif', 'mulai', 'selesai'];
const slideValues = (b) => SLIDE_COLS.map((c) => (c === 'data' || c === 'layar' ? (b[c] == null ? null : JSON.stringify(b[c])) : c === 'aktif' ? (b.aktif ? 1 : 0) : b[c]));

admin.get('/slide', async (_req, res) => {
  const rows = await query('SELECT * FROM layar_slide WHERE deleted_at IS NULL ORDER BY urutan, id');
  return ok(res, rows);
});

admin.post('/slide', validate({ body: slideSchema }), async (req, res) => {
  const b = req.body;
  b.video_url = await svc.validasiVideoUrl(b.video_url);
  const r = await query(
    `INSERT INTO layar_slide (${SLIDE_COLS.join(', ')}, created_by, updated_by) VALUES (${SLIDE_COLS.map(() => '?').join(', ')}, ?, ?)`,
    [...slideValues(b), req.user.id, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'layar_slide', entitasId: r.insertId, data: { judul: b.judul, jenis: b.jenis } });
  kabarkan('info');
  return created(res, await queryOne('SELECT * FROM layar_slide WHERE id = ?', [r.insertId]));
});

admin.put('/slide/:id', validate({ body: slideSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  b.video_url = await svc.validasiVideoUrl(b.video_url);
  const r = await query(`UPDATE layar_slide SET ${SLIDE_COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ? WHERE id = ? AND deleted_at IS NULL`, [
    ...slideValues(b),
    req.user.id,
    id,
  ]);
  if (!r.affectedRows) throw NotFound('Slide');
  await audit(req, { aksi: 'UPDATE', entitas: 'layar_slide', entitasId: id, data: { judul: b.judul, jenis: b.jenis, aktif: b.aktif } });
  kabarkan('info');
  return ok(res, await queryOne('SELECT * FROM layar_slide WHERE id = ?', [id]));
});

admin.delete('/slide/:id', async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE layar_slide SET deleted_at = NOW(), updated_by = ? WHERE id = ? AND deleted_at IS NULL', [req.user.id, id]);
  if (!r.affectedRows) throw NotFound('Slide');
  await audit(req, { aksi: 'DELETE', entitas: 'layar_slide', entitasId: id });
  kabarkan('info');
  return ok(res, { id });
});

admin.put('/slide-urutan', validate({ body: z.object({ ids: z.array(zx.id()).min(1).max(200) }) }), async (req, res) => {
  await transaction(async (conn) => {
    for (const [i, id] of req.body.ids.entries()) await query('UPDATE layar_slide SET urutan = ? WHERE id = ? AND deleted_at IS NULL', [(i + 1) * 10, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'layar_slide', entitasId: 'urutan', data: { ids: req.body.ids } });
  kabarkan('info');
  return ok(res, { ids: req.body.ids });
});

// ---- Profil layar ---------------------------------------------------------------
const profilSchema = z.object({
  kode: z
    .string()
    .trim()
    .toLowerCase()
    .regex(svc.KODE_PROFIL_RE, 'Kode hanya huruf kecil, angka, dan tanda minus (mis. lobi-utama)'),
  nama: zx.str(120, 'Nama layar wajib diisi'),
  jenis: z.enum(svc.JENIS_LAYAR, { error: 'Jenis layar tidak valid' }),
  opsi: svc.OPSI_SCHEMA.default(svc.OPSI_SCHEMA.parse({})),
  lokasi: zx.optStr(120),
  aktif: zx.bool().default(true),
});

admin.get('/profil', async (_req, res) => ok(res, await query('SELECT * FROM layar_profil ORDER BY nama')));

async function simpanProfil(req, id = null) {
  const b = req.body;
  const dup = await queryOne('SELECT id FROM layar_profil WHERE kode = ? AND id <> ?', [b.kode, id ?? 0]);
  if (dup) throw Conflict(`Kode "${b.kode}" sudah dipakai layar lain`);
  const vals = [b.kode, b.nama, b.jenis, JSON.stringify(b.opsi), b.lokasi ?? null, b.aktif ? 1 : 0, req.user.id];
  if (id) {
    const r = await query('UPDATE layar_profil SET kode = ?, nama = ?, jenis = ?, opsi = ?, lokasi = ?, aktif = ?, updated_by = ? WHERE id = ?', [...vals, id]);
    if (!r.affectedRows) throw NotFound('Profil layar');
    return id;
  }
  const r = await query('INSERT INTO layar_profil (kode, nama, jenis, opsi, lokasi, aktif, updated_by, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [...vals, req.user.id]);
  return r.insertId;
}

admin.post('/profil', validate({ body: profilSchema }), async (req, res) => {
  const id = await simpanProfil(req);
  await audit(req, { aksi: 'CREATE', entitas: 'layar_profil', entitasId: id, data: req.body });
  kabarkan('info');
  return created(res, await queryOne('SELECT * FROM layar_profil WHERE id = ?', [id]));
});

admin.put('/profil/:id', validate({ body: profilSchema }), async (req, res) => {
  const id = paramId(req);
  await simpanProfil(req, id);
  await audit(req, { aksi: 'UPDATE', entitas: 'layar_profil', entitasId: id, data: req.body });
  kabarkan('info');
  muatUlangSemua(req.body.kode); // TV dengan profil ini memuat ulang agar opsi baru berlaku
  return ok(res, await queryOne('SELECT * FROM layar_profil WHERE id = ?', [id]));
});

admin.delete('/profil/:id', async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM layar_profil WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Profil layar');
  await audit(req, { aksi: 'DELETE', entitas: 'layar_profil', entitasId: id });
  kabarkan('info');
  return ok(res, { id });
});

// ---- Unggah gambar slide (folder PUBLIK — gambar ditampilkan di TV tanpa login) ----
// Hanya PNG/JPG/WEBP (tanpa SVG), isi file dicek "magic bytes", nama acak.
const uploadGambar = makeUploader(['image'], 5);
admin.post('/gambar', uploadGambar, async (req, res) => {
  if (!req.file) throw BadRequest('File gambar wajib diunggah');
  const t = FILE_TYPES[req.file.mimetype];
  if (!t || t.group !== 'image' || !validMagic(req.file.buffer, req.file.mimetype)) throw BadRequest('Isi file bukan gambar PNG/JPG/WEBP yang valid');
  const dir = path.resolve(env.UPLOAD_DIR, 'public', 'layar');
  await fs.mkdir(dir, { recursive: true });
  const name = `${crypto.randomBytes(12).toString('hex')}${t.ext}`;
  await fs.writeFile(path.join(dir, name), req.file.buffer);
  await audit(req, { aksi: 'CREATE', entitas: 'layar_gambar', entitasId: name });
  return created(res, { url: `/files/public/layar/${name}` });
});

admin.post('/muat-ulang', async (req, res) => {
  muatUlangSemua();
  await audit(req, { aksi: 'UPDATE', entitas: 'layar_profil', entitasId: 'muat-ulang' });
  return ok(res, { dikirim: true });
});

router.use('/admin', admin);

export default { prefix: '/display', router };
