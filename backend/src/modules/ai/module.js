/**
 * LAYANAN AI — /api/v1/ai  (N3-01 saran koding, N3-02 AI scribe & ringkasan pulang)
 *
 * Tata kelola (izin ai.kelola / ai.audit):
 *   GET  /status                         kesiapan per fitur (tanpa rahasia) — untuk menampilkan tombol AI
 *   GET  /pengaturan · PUT /pengaturan   DPIA dasar, hanya on-premise, izin penyedia eksternal (dasar/PKS),
 *                                        simpan prompt, retensi, batas laju/token/biaya
 *   PUT  /fitur/:kode                    { aktif, catatan } — AKTIF hanya bila DPIA DISETUJUI
 *   GET  /panggilan · GET /panggilan/:id log panggilan (siapa, fitur, token, biaya; prompt tersamar bila disimpan)
 *   GET  /pemakaian                      ringkasan token & biaya hari ini / bulan ini per fitur
 * Saran koding (ai.koding):
 *   GET  /koding/:kunjunganId            saran terakhir · POST /koding/:kunjunganId buat saran baru
 *   POST /koding/item/:id/putuskan       { keputusan: DITERIMA|DITOLAK, alasan } — tidak menyimpan ke klaim
 *   GET  /koding-evaluasi?dari&sampai    akurasi (ai.audit / ai.kelola / ai.koding)
 * Scribe & ringkasan (ai.klinis):
 *   GET  /scribe/penjelasan              teks penjelasan perekaman + versi
 *   GET  /scribe/persetujuan?kunjungan_id · POST /scribe/persetujuan · POST /scribe/persetujuan/:id/cabut
 *   POST /scribe/transkripsi             multipart: file, kunjungan_id, persetujuan_id → transkrip
 *   GET  /scribe/transkripsi/:id
 *   POST /scribe/soap                    { kunjungan_id, transkripsi_id } → draf SOAP
 *   POST /ringkasan-pulang               { kunjungan_id } → draf isian Resume Medis
 *   POST /draf/:id/status                { status: DITERAPKAN|DIBUANG }
 * Semua respons saran/draf membawa `penanda` = "Saran AI — verifikasi sebelum digunakan".
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, NotFound, ValidationError, AppError } from '../../core/errors.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { formatDate } from '../../utils/date.js';
import './penyedia.js'; // registrasi integrasi AI_LLM & AI_STT
import { FITUR, KODE_FITUR, PENANDA_AI, getPengaturanAi, statusAi, statusDpia, assertFiturSiap } from './gerbang.js';
import * as koding from './koding.js';
import * as scribe from './scribe.js';

const router = Router();
router.use(requireAuth);

const SEMUA_AI = ['ai.koding', 'ai.klinis', 'ai.kelola', 'ai.audit'];
const kelola = requirePermission('ai.kelola');
const auditIzin = requirePermission('ai.audit', 'ai.kelola');
const izinKoding = requirePermission('ai.koding');
const izinKlinis = requirePermission('ai.klinis');
const denganPenanda = (data) => ({ ...data, penanda: PENANDA_AI });

// =============================================================================
// STATUS & PENGATURAN
// =============================================================================
router.get('/status', requirePermission(...SEMUA_AI), async (_req, res) => ok(res, await statusAi()));

router.get('/pengaturan', requirePermission('ai.kelola', 'ai.audit'), async (_req, res) => {
  const [peng, fitur, dpiaOpsi] = await Promise.all([
    getPengaturanAi(),
    query('SELECT f.*, u.nama AS diaktifkan_nama FROM ai_fitur f LEFT JOIN pengguna u ON u.id = f.diaktifkan_by'),
    query("SELECT id, no_dpia, versi, judul, status, pemicu FROM pdp_dpia WHERE status <> 'DIGANTI' ORDER BY id DESC LIMIT 200"),
  ]);
  const disetujuiOleh = peng.eksternal_disetujui_by ? await queryOne('SELECT nama FROM pengguna WHERE id = ?', [peng.eksternal_disetujui_by]) : null;
  return ok(res, {
    pengaturan: { ...peng, eksternal_disetujui_nama: disetujuiOleh?.nama ?? null },
    fitur: fitur.map((f) => ({ ...f, label: FITUR[f.kode]?.label ?? f.kode })),
    dpia: await statusDpia(peng.dpia_id),
    dpia_opsi: dpiaOpsi.map((d) => ({ ...d, pemicu: Array.isArray(d.pemicu) ? d.pemicu : JSON.parse(d.pemicu ?? '[]') })),
  });
});

const angkaInt = (min, maks) => zx.num(z.number().int().min(min).max(maks));
const pengaturanSchema = z.object({
  dpia_id: zx.optId(),
  hanya_on_premise: zx.bool(),
  izinkan_eksternal: zx.bool(),
  eksternal_dasar: zx.optStr(500),
  simpan_prompt: zx.bool(),
  retensi_prompt_hari: angkaInt(1, 365),
  retensi_audio_jam: angkaInt(0, 720),
  batas_per_jam_pengguna: angkaInt(1, 1000),
  batas_token_harian: angkaInt(0, 100_000_000),
  biaya_per_1k_masuk: zx.num(z.number().min(0).max(1_000_000)),
  biaya_per_1k_keluar: zx.num(z.number().min(0).max(1_000_000)),
  biaya_per_menit_audio: zx.num(z.number().min(0).max(1_000_000)),
  anggaran_bulanan: zx.num(z.number().min(0).max(100_000_000_000)),
}).strict();

router.put('/pengaturan', kelola, validate({ body: pengaturanSchema }), async (req, res) => {
  const b = req.body;
  if (b.izinkan_eksternal && b.hanya_on_premise) throw ValidationError({ izinkan_eksternal: 'Matikan "hanya on-premise" terlebih dahulu untuk mengizinkan penyedia eksternal' });
  if (b.izinkan_eksternal && !b.eksternal_dasar) throw ValidationError({ eksternal_dasar: 'Catat dasar pemrosesan & nomor PKS dengan penyedia eksternal (UU 27/2022 Ps. 51)' });
  const hasil = await transaction(async (conn) => {
    const lama = await queryOne('SELECT * FROM ai_pengaturan WHERE id = 1 FOR UPDATE', [], conn);
    if (b.dpia_id && !(await queryOne('SELECT id FROM pdp_dpia WHERE id = ?', [b.dpia_id], conn))) throw ValidationError({ dpia_id: 'DPIA tidak ditemukan' });
    const dpia = await statusDpia(b.dpia_id, conn);
    const adaAktif = await queryOne('SELECT COUNT(*) AS n FROM ai_fitur WHERE aktif = 1', [], conn);
    if (Number(adaAktif.n) && !dpia.ok) throw new AppError(409, 'AI_DPIA_BELUM', `Masih ada fitur AI aktif — DPIA yang dipilih harus DISETUJUI (${dpia.alasan}). Nonaktifkan fitur terlebih dahulu.`);
    if (b.izinkan_eksternal && !dpia.ok) throw new AppError(409, 'AI_DPIA_BELUM', `Penyedia eksternal hanya dapat diizinkan dengan DPIA yang DISETUJUI (${dpia.alasan})`);
    const mulaiEksternal = b.izinkan_eksternal && !Number(lama?.izinkan_eksternal);
    await query(
      `UPDATE ai_pengaturan SET dpia_id = ?, hanya_on_premise = ?, izinkan_eksternal = ?, eksternal_dasar = ?,
              eksternal_disetujui_by = ?, eksternal_disetujui_at = ?, simpan_prompt = ?, retensi_prompt_hari = ?, retensi_audio_jam = ?,
              batas_per_jam_pengguna = ?, batas_token_harian = ?, biaya_per_1k_masuk = ?, biaya_per_1k_keluar = ?, biaya_per_menit_audio = ?,
              anggaran_bulanan = ?, updated_by = ? WHERE id = 1`,
      [
        b.dpia_id ?? null, b.hanya_on_premise ? 1 : 0, b.izinkan_eksternal ? 1 : 0, b.izinkan_eksternal ? b.eksternal_dasar : null,
        b.izinkan_eksternal ? (mulaiEksternal ? req.user.id : lama.eksternal_disetujui_by) : null,
        b.izinkan_eksternal ? (mulaiEksternal ? new Date() : lama.eksternal_disetujui_at) : null,
        b.simpan_prompt ? 1 : 0, b.retensi_prompt_hari, b.retensi_audio_jam, b.batas_per_jam_pengguna, b.batas_token_harian,
        b.biaya_per_1k_masuk, b.biaya_per_1k_keluar, b.biaya_per_menit_audio, b.anggaran_bulanan, req.user.id,
      ],
      conn,
    );
    // Mematikan penyimpanan prompt → hapus prompt yang sudah tersimpan (minimisasi).
    if (!b.simpan_prompt && Number(lama?.simpan_prompt)) await query('UPDATE ai_panggilan SET prompt = NULL WHERE prompt IS NOT NULL', [], conn);
    return queryOne('SELECT * FROM ai_pengaturan WHERE id = 1', [], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'ai_pengaturan', entitasId: 1, data: b });
  return ok(res, hasil);
});

router.put('/fitur/:kode', kelola, validate({ body: z.object({ aktif: zx.bool(), catatan: zx.optStr(500) }).strict() }), async (req, res) => {
  const kode = String(req.params.kode).toUpperCase();
  if (!KODE_FITUR.includes(kode)) throw NotFound('Fitur AI');
  if (req.body.aktif) {
    const dpia = await statusDpia((await getPengaturanAi()).dpia_id);
    if (!dpia.ok) throw new AppError(409, 'AI_DPIA_BELUM', `Fitur AI tidak dapat diaktifkan: ${dpia.alasan}`);
  }
  const lama = await queryOne('SELECT aktif FROM ai_fitur WHERE kode = ?', [kode]);
  const baruAktif = req.body.aktif && !Number(lama?.aktif);
  if (req.body.aktif) {
    if (baruAktif) await query('UPDATE ai_fitur SET aktif = 1, catatan = ?, diaktifkan_by = ?, diaktifkan_at = NOW() WHERE kode = ?', [req.body.catatan ?? null, req.user.id, kode]);
    else await query('UPDATE ai_fitur SET catatan = ? WHERE kode = ?', [req.body.catatan ?? null, kode]);
  } else {
    await query('UPDATE ai_fitur SET aktif = 0, catatan = ?, diaktifkan_by = NULL, diaktifkan_at = NULL WHERE kode = ?', [req.body.catatan ?? null, kode]);
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'ai_fitur', entitasId: kode, data: req.body });
  return ok(res, await queryOne('SELECT * FROM ai_fitur WHERE kode = ?', [kode]));
});

// =============================================================================
// LOG PANGGILAN & PEMAKAIAN
// =============================================================================
const tglSah = (v) => zx.date().safeParse(v).success;
router.get('/panggilan', auditIzin, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'p.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const fitur = String(req.query.fitur ?? '').toUpperCase();
  if (fitur && KODE_FITUR.includes(fitur)) {
    where.push('p.fitur = ?');
    params.push(fitur);
  }
  const status = String(req.query.status ?? '').toUpperCase();
  if (['OK', 'GAGAL', 'DITOLAK'].includes(status)) {
    where.push('p.status = ?');
    params.push(status);
  }
  for (const [k, op] of [['dari', '>='], ['sampai', '<']]) {
    const v = String(req.query[k] ?? '');
    if (!v) continue;
    if (!tglSah(v)) throw ValidationError({ [k]: 'Tanggal tidak valid (YYYY-MM-DD)' });
    where.push(op === '>=' ? 'p.created_at >= ?' : 'p.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(v);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT p.id, p.fitur, p.jenis, p.penyedia, p.model, p.lokasi, p.pengguna_id, u.nama AS pengguna_nama, p.kunjungan_id, p.status, p.kode_galat, p.pesan_galat,
              p.token_masuk, p.token_keluar, p.detik_audio, p.biaya, p.durasi_ms, p.prompt_hash, (p.prompt IS NOT NULL) AS ada_prompt, p.created_at
         FROM ai_panggilan p LEFT JOIN pengguna u ON u.id = p.pengguna_id ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM ai_panggilan p ${w}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, ada_prompt: Boolean(Number(r.ada_prompt)) })), pageMeta(paging, count.total));
});

router.get('/panggilan/:id', requirePermission('ai.audit'), async (req, res) => {
  const r = await queryOne('SELECT p.*, u.nama AS pengguna_nama FROM ai_panggilan p LEFT JOIN pengguna u ON u.id = p.pengguna_id WHERE p.id = ?', [paramId(req)]);
  if (!r) throw NotFound('Panggilan AI');
  // Membuka isi prompt (teks klinis tersamar) tercatat di audit.
  if (r.prompt) await audit(req, { aksi: 'VIEW', entitas: 'ai_panggilan', entitasId: r.id, data: { kunjungan_id: r.kunjungan_id } });
  return ok(res, r);
});

router.get('/pemakaian', auditIzin, async (_req, res) => {
  const [hari, bulan, peng] = await Promise.all([
    query("SELECT fitur, COUNT(*) AS panggilan, SUM(status = 'OK') AS ok, SUM(status = 'GAGAL') AS gagal, SUM(status = 'DITOLAK') AS ditolak, COALESCE(SUM(token_masuk + token_keluar), 0) AS token, COALESCE(SUM(biaya), 0) AS biaya FROM ai_panggilan WHERE created_at >= CURDATE() GROUP BY fitur"),
    query("SELECT fitur, COUNT(*) AS panggilan, COALESCE(SUM(token_masuk + token_keluar), 0) AS token, COALESCE(SUM(detik_audio), 0) AS detik_audio, COALESCE(SUM(biaya), 0) AS biaya FROM ai_panggilan WHERE created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') GROUP BY fitur"),
    getPengaturanAi(),
  ]);
  const jumlah = (rows, k) => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  return ok(res, {
    hari_ini: { per_fitur: hari, token: jumlah(hari, 'token'), batas_token: Number(peng.batas_token_harian) },
    bulan_ini: { per_fitur: bulan, biaya: jumlah(bulan, 'biaya'), anggaran: Number(peng.anggaran_bulanan) },
  });
});

// =============================================================================
// SARAN KODING (N3-01)
// =============================================================================
router.get('/koding-evaluasi', requirePermission('ai.audit', 'ai.kelola', 'ai.koding'), async (req, res) => {
  const now = new Date();
  const q = z
    .object({ dari: zx.date().default(formatDate(new Date(now.getFullYear(), now.getMonth(), 1))), sampai: zx.date().default(formatDate(now)) })
    .safeParse(req.query);
  if (!q.success) throw ValidationError({ dari: 'Format tanggal YYYY-MM-DD' });
  if (q.data.dari > q.data.sampai) throw ValidationError({ sampai: 'Tanggal akhir sebelum tanggal awal' });
  return ok(res, await koding.evaluasi(q.data));
});

router.post('/koding/item/:id/putuskan', izinKoding, validate({ body: z.object({ keputusan: z.enum(['DITERIMA', 'DITOLAK']), alasan: zx.optStr(500) }).strict() }), async (req, res) => {
  const id = paramId(req);
  const it = await queryOne('SELECT s.kunjungan_id FROM ai_saran_koding_item i JOIN ai_saran_koding s ON s.id = i.saran_id WHERE i.id = ?', [id]);
  if (!it) throw NotFound('Kode saran');
  await kunjunganAkses(req, it.kunjungan_id, 'BACA');
  const r = await koding.putuskanItem(id, req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'ai_saran_koding_item', entitasId: id, data: { keputusan: req.body.keputusan, kode: r.kode, jenis: r.jenis } });
  return ok(res, r);
});

router.get('/koding/:kunjunganId', izinKoding, async (req, res) => {
  const kid = paramId(req, 'kunjunganId');
  await kunjunganAkses(req, kid, 'BACA');
  const s = await koding.saranTerakhir(kid);
  return ok(res, s ? denganPenanda(s) : null);
});

router.post('/koding/:kunjunganId', izinKoding, async (req, res) => {
  const kid = paramId(req, 'kunjunganId');
  await kunjunganAkses(req, kid, 'BACA');
  await assertFiturSiap('KODING', req, kid);
  const s = await koding.buatSaran(req, kid);
  await audit(req, { aksi: 'CREATE', entitas: 'ai_saran_koding', entitasId: s.id, data: { kunjungan_id: kid, valid: s.jumlah_valid, ditolak_sistem: s.jumlah_ditolak_sistem } });
  return created(res, denganPenanda(s));
});

// =============================================================================
// SCRIBE & RINGKASAN PULANG (N3-02)
// =============================================================================
router.get('/scribe/penjelasan', izinKlinis, (_req, res) => ok(res, { versi: scribe.PENJELASAN_REKAM_VERSI, teks: scribe.PENJELASAN_REKAM, maks_mb: scribe.MAKS_AUDIO_MB }));

router.get('/scribe/persetujuan', izinKlinis, async (req, res) => {
  const kid = Number(req.query.kunjungan_id);
  await kunjunganAkses(req, kid, 'BACA');
  return ok(res, await scribe.persetujuanAktif(kid));
});

const persetujuanSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  pemberi: z.enum(['PASIEN', 'WALI'], { error: 'Pilih pemberi persetujuan' }),
  nama_pemberi: zx.str(150, 'Nama pemberi persetujuan wajib diisi'),
  hubungan: zx.optStr(60),
  metode: z.enum(['LISAN_DISAKSIKAN', 'TERTULIS'], { error: 'Pilih metode persetujuan' }),
  saksi: zx.optStr(150),
  setuju: z.literal(true, { error: 'Persetujuan pasien/wali wajib dikonfirmasi' }),
}).strict();
router.post('/scribe/persetujuan', izinKlinis, validate({ body: persetujuanSchema }), async (req, res) => {
  const k = await kunjunganAkses(req, req.body.kunjungan_id, 'TULIS');
  const p = await scribe.catatPersetujuan(k, req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'ai_persetujuan_rekam', entitasId: p.id, data: { kunjungan_id: k.id, pemberi: p.pemberi, metode: p.metode, versi: p.penjelasan_versi } });
  return created(res, p);
});

router.post('/scribe/persetujuan/:id/cabut', izinKlinis, validate({ body: z.object({ alasan: zx.str(255, 'Alasan pencabutan wajib diisi') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const p = await queryOne('SELECT kunjungan_id FROM ai_persetujuan_rekam WHERE id = ?', [id]);
  if (!p) throw NotFound('Persetujuan perekaman');
  await kunjunganAkses(req, p.kunjungan_id, 'BACA');
  const r = await scribe.cabutPersetujuan(id, req.body.alasan, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'ai_persetujuan_rekam', entitasId: id, data: { dicabut: true, audio_dihapus: r.audio_dihapus } });
  return ok(res, r);
});

const unggahAudio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: scribe.MAKS_AUDIO_MB * 1024 * 1024, files: 1, fields: 10 },
  fileFilter: (_req, file, cb) => (/^(audio\/|video\/webm|application\/octet-stream)/.test(file.mimetype) ? cb(null, true) : cb(BadRequest('Berkas harus audio (webm, ogg, wav, mp3, m4a)'))),
}).single('file');
const pakaiUnggah = (req, res, next) =>
  unggahAudio(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return next(BadRequest(`Ukuran audio maksimal ${scribe.MAKS_AUDIO_MB} MB`));
    return next(err);
  });

router.post('/scribe/transkripsi', izinKlinis, pakaiUnggah, async (req, res) => {
  const b = z.object({ kunjungan_id: zx.id('Kunjungan wajib dipilih'), persetujuan_id: zx.id('Persetujuan perekaman wajib dipilih') }).safeParse(req.body ?? {});
  if (!b.success) throw ValidationError(Object.fromEntries(b.error.issues.map((i) => [String(i.path[0]), i.message])));
  const k = await kunjunganAkses(req, b.data.kunjungan_id, 'TULIS');
  if (!req.file) throw ValidationError({ file: 'Berkas audio wajib diunggah' });
  await assertFiturSiap('SCRIBE', req, k.id); // tolak sebelum audio menyentuh disk
  const t = await scribe.prosesAudio(req, { k, persetujuanId: b.data.persetujuan_id, file: req.file });
  await audit(req, { aksi: 'CREATE', entitas: 'ai_transkripsi', entitasId: t.id, data: { kunjungan_id: k.id, durasi: t.durasi_detik, audio_dihapus: !t.audio_tersimpan } });
  return created(res, denganPenanda(t));
});

router.get('/scribe/transkripsi/:id', izinKlinis, async (req, res) => {
  const t = await scribe.getTranskripsi(paramId(req));
  await kunjunganAkses(req, t.kunjungan_id, 'BACA');
  return ok(res, denganPenanda(t));
});

router.post('/scribe/soap', izinKlinis, validate({ body: z.object({ kunjungan_id: zx.id(), transkripsi_id: zx.id() }).strict() }), async (req, res) => {
  const k = await kunjunganAkses(req, req.body.kunjungan_id, 'TULIS');
  await assertFiturSiap('SCRIBE', req, k.id);
  const d = await scribe.draftSoap(req, { k, transkripsiId: req.body.transkripsi_id });
  await audit(req, { aksi: 'CREATE', entitas: 'ai_draf', entitasId: d.id, data: { jenis: 'SOAP', kunjungan_id: k.id } });
  return created(res, denganPenanda(d));
});

router.post('/ringkasan-pulang', izinKlinis, validate({ body: z.object({ kunjungan_id: zx.id() }).strict() }), async (req, res) => {
  const k = await kunjunganAkses(req, req.body.kunjungan_id, 'TULIS');
  await assertFiturSiap('RINGKASAN_PULANG', req, k.id);
  const d = await scribe.draftRingkasan(req, { k });
  await audit(req, { aksi: 'CREATE', entitas: 'ai_draf', entitasId: d.id, data: { jenis: 'RINGKASAN_PULANG', kunjungan_id: k.id } });
  return created(res, denganPenanda(d));
});

router.post('/draf/:id/status', izinKlinis, validate({ body: z.object({ status: z.enum(['DITERAPKAN', 'DIBUANG']) }).strict() }), async (req, res) => {
  const id = paramId(req);
  const d0 = await scribe.getDraf(id);
  await kunjunganAkses(req, d0.kunjungan_id, 'BACA');
  if (Number(d0.dibuat_by) !== req.user.id) throw new AppError(403, 'FORBIDDEN', 'Hanya pembuat draf yang dapat menandai draf ini');
  const d = await scribe.ubahStatusDraf(id, req.body.status);
  await audit(req, { aksi: 'UPDATE', entitas: 'ai_draf', entitasId: id, data: { status: d.status } });
  return ok(res, d);
});

if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('ai-retensi', 10 * 60_000, () => scribe.jalankanRetensi(), { awalMs: 60_000 });

export default { prefix: '/ai', router };
