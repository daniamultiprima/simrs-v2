/**
 * TANDA TANGAN ELEKTRONIK TERSERTIFIKASI — /api/v1/tte
 *
 *   GET    /tte/dokumen?status=&saya=1&q=          daftar dokumen
 *   POST   /tte/dokumen  (multipart: file PDF, jenis, judul, penandatangan_id, kunjungan_id?)
 *   GET    /tte/dokumen/:id
 *   GET    /tte/dokumen/:id/berkas?versi=asli|ttd  unduh PDF
 *   POST   /tte/dokumen/:id/tandatangani { passphrase }   (hanya penanda tangan yang ditetapkan)
 *   POST   /tte/dokumen/:id/batal { alasan }
 *   POST   /tte/verifikasi (multipart: file PDF)    cek hash lokal + verifikasi PSrE
 *   GET    /tte/penanda-tangan · PUT /tte/penanda-tangan · POST /tte/penanda-tangan/:id/cek
 *
 *   /tte/satusehat/...                              TTE via SATUSEHAT (Playbook TTE v1.1) — satusehat.routes.js
 *
 * KEAMANAN: passphrase hanya diteruskan ke PSrE (tidak disimpan, tidak di-log/audit);
 * percobaan tanda tangan dibatasi 5×/15 menit per pengguna (PSrE mengunci sertifikat
 * setelah passphrase salah berulang).
 */
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Forbidden, BadRequest } from '../../core/errors.js';
import { makeUploader, streamFile } from '../../core/files.js';
import { registerTester } from '../../core/integrasi.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { queryOne } from '../../db/pool.js';
import { getAdapter, PROVIDER } from './tte.adapters.js';
import * as svc from './tte.service.js';
import { satusehatTteRouter } from './satusehat.routes.js';
import { kabariStaf } from '../notif-staf/notif-staf.service.js';

registerTester('TTE', async (cfg) => {
  const provider = String(cfg.konfigurasi.provider || 'BSRE').toUpperCase();
  // Adapter generik tidak menghubungi server saat cek status → jangan laporkan "terhubung".
  if (provider !== 'BSRE') return { ok: false, pesan: `Uji koneksi belum tersedia untuk adapter generik ${provider} (menunggu spesifikasi & PKS penyedia)` };
  // Cek kredensial client dengan NIK dummy: 401 = kredensial salah; 5xx/non-JSON = gagal; respons JSON lain = terhubung.
  const r = await getAdapter(provider).status({ nik: '0000000000000000', cfg });
  return { ok: true, pesan: `Terhubung ke penyedia TTE (${String(cfg.konfigurasi.provider || 'BSRE').toUpperCase()}): ${r.pesan}` };
});

const router = Router();
router.use(requireAuth);
// Penautan dokumen final ke alur TTE SATUSEHAT (N2-16a).
router.use('/satusehat', satusehatTteRouter);
const lihat = requirePermission('tte.lihat', 'tte.unggah', 'tte.tandatangan', 'tte.kelola');
const unggah = requirePermission('tte.unggah', 'tte.kelola');
const kelola = requirePermission('tte.kelola');
const pdfUpload = makeUploader(['pdf'], 20);

const batasTtd = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => `tte:${req.user?.id ?? 'anon'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak percobaan tanda tangan. Coba lagi 15 menit lagi.' } },
});

/** Dokumen milik pasien → aturan akses pasien rahasia; selain pengelola hanya pembuat/penanda tangan. */
async function aksesDokumen(req, id) {
  const d = await svc.get(id);
  const sendiri = Number(d.penandatangan_id) === Number(req.user.id) || Number(d.created_by) === Number(req.user.id);
  if (!sendiri && !hasPermission(req.user.izin, 'tte.kelola') && !hasPermission(req.user.izin, 'tte.lihat')) throw Forbidden();
  if (d.pasien_id) await assertAksesPasien(req.user, d.pasien_id, { req, sumber: 'Dokumen TTE' });
  return d;
}

router.get(
  '/dokumen',
  lihat,
  validate({ query: z.object({ status: z.string().regex(/^[A-Z_,]*$/).optional(), saya: zx.bool().optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) }) }),
  async (req, res) => {
    const q = req.validQuery;
    // Tanpa izin lihat/kelola: hanya dokumen yang ditujukan kepada dirinya.
    const semua = hasPermission(req.user.izin, 'tte.lihat') || hasPermission(req.user.izin, 'tte.kelola');
    const r = await svc.list({ ...q, penandatanganId: q.saya || !semua ? req.user.id : null });
    return ok(res, r.rows, { page: q.page, limit: q.limit, total: r.total, totalPages: Math.ceil(r.total / q.limit) });
  },
);

const unggahSchema = z.object({
  jenis: z.enum(['RESUME_MEDIS', 'RINGKASAN_PULANG', 'SURAT', 'HASIL_PENUNJANG', 'CONSENT', 'LAINNYA']),
  judul: zx.str(200, 'Judul dokumen wajib diisi'),
  penandatangan_id: zx.id('Penanda tangan wajib dipilih'),
  kunjungan_id: zx.optId(),
  pasien_id: zx.optId(),
  ref_tabel: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^[a-z_]{1,40}$/).nullable().optional()),
  ref_id: zx.optId(),
});
router.post('/dokumen', unggah, pdfUpload, validate({ body: unggahSchema }), async (req, res) => {
  if (req.body.pasien_id) await assertAksesPasien(req.user, req.body.pasien_id, { req, sumber: 'Dokumen TTE', aksi: 'TULIS' });
  if (req.body.kunjungan_id) {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [req.body.kunjungan_id]);
    if (k) await assertAksesPasien(req.user, k.pasien_id, { req, sumber: 'Dokumen TTE', aksi: 'TULIS' });
  }
  const d = await svc.unggah({ ...req.body, file: req.file }, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'tte_dokumen', entitasId: d.id, data: { ...req.body, hash: d.hash_asli } });
  // Lonceng penanda tangan (modules/notif-staf) — kecuali mengunggah untuk dirinya sendiri.
  kabariStaf({
    jenis: 'TTE_MENUNGGU', tingkat: 'PENTING', judul: 'Dokumen menunggu TTE Anda', pesan: d.judul, tautan: '/tte',
    penggunaIds: [d.penandatangan_id], kecualiPenggunaId: req.user.id, entitas: 'tte_dokumen', entitasId: d.id, kunci: `tte:${d.id}:minta`,
  });
  return created(res, d);
});

router.get('/dokumen/:id', lihat, async (req, res) => ok(res, await aksesDokumen(req, paramId(req))));

router.get('/dokumen/:id/berkas', lihat, validate({ query: z.object({ versi: z.enum(['asli', 'ttd']).default('ttd') }) }), async (req, res) => {
  const d = await aksesDokumen(req, paramId(req));
  const lid = req.validQuery.versi === 'asli' ? d.lampiran_asli_id : d.lampiran_ttd_id;
  if (!lid) throw BadRequest('Dokumen belum ditandatangani');
  const row = await queryOne('SELECT * FROM lampiran WHERE id = ? AND deleted_at IS NULL', [lid]);
  if (!row) throw BadRequest('Berkas tidak ditemukan');
  await audit(req, { aksi: 'PRINT', entitas: 'tte_dokumen', entitasId: d.id, data: { versi: req.validQuery.versi } });
  return streamFile(res, row, { download: true });
});

router.post(
  '/dokumen/:id/tandatangani',
  requirePermission('tte.tandatangan'),
  batasTtd,
  validate({ body: z.object({ passphrase: z.string().min(1, 'Passphrase wajib diisi').max(200) }) }),
  async (req, res) => {
    const id = paramId(req);
    await aksesDokumen(req, id);
    let d;
    try {
      d = await svc.tandaTangani(id, req.body.passphrase, req.user);
    } finally {
      req.body.passphrase = undefined; // jangan sampai ikut tercatat di mana pun
    }
    await audit(req, { aksi: 'SIGN', entitas: 'tte_dokumen', entitasId: id, data: { provider: d.provider, hash_ttd: d.hash_ttd } });
    return ok(res, d);
  },
);

router.post('/dokumen/:id/batal', unggah, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  await aksesDokumen(req, id);
  const d = await svc.batalkan(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'tte_dokumen', entitasId: id, data: { status: 'DIBATALKAN', alasan: req.body.alasan } });
  return ok(res, d);
});

router.post('/verifikasi', lihat, pdfUpload, async (req, res) => {
  if (!req.file) throw BadRequest('Unggah berkas PDF');
  const hasil = await svc.verifikasi(req.file.buffer, req.user.id);
  await audit(req, { aksi: 'VERIFY', entitas: 'tte_dokumen', entitasId: hasil.dokumen?.id ?? null, data: { hash: hasil.hash, terdaftar: hasil.terdaftar } });
  return ok(res, hasil);
});

// ---- Penanda tangan ---------------------------------------------------------------
router.get('/penanda-tangan', requirePermission('tte.unggah', 'tte.kelola'), async (_req, res) => {
  const rows = await svc.listPenandaTangan();
  // NIK disamarkan untuk tampilan daftar (pengisian ulang dilakukan lengkap oleh pengelola).
  return ok(res, rows.map((r) => ({ ...r, nik: r.nik ? `${r.nik.slice(0, 4)}********${r.nik.slice(-4)}` : null })));
});
router.put(
  '/penanda-tangan',
  kelola,
  validate({ body: z.object({ pengguna_id: zx.id('Pengguna wajib dipilih'), nik: zx.nik(), provider: z.enum(PROVIDER).default('BSRE'), aktif: zx.bool().default(true) }) }),
  async (req, res) => {
    await svc.simpanPenandaTangan(req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'tte_penanda_tangan', entitasId: req.body.pengguna_id, data: { provider: req.body.provider, aktif: req.body.aktif } });
    return ok(res, { pengguna_id: req.body.pengguna_id });
  },
);
router.post('/penanda-tangan/:id/cek', kelola, async (req, res) => ok(res, await svc.cekStatus(paramId(req), req.user.id)));

export default { prefix: '/tte', router };
