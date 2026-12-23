/**
 * PERSETUJUAN (CONSENT) — /api/v1/consent
 *
 * Dasar: UU 17/2023 (persetujuan tindakan pelayanan kesehatan), UU 27/2022 PDP
 * (persetujuan pemrosesan data pribadi), standar akreditasi (hak pasien & keluarga).
 *
 *   GET    /verifikasi/:token         PUBLIK — cek keaslian dokumen dari QR (tanpa data sensitif)
 *   GET    /template                  daftar template aktif
 *   PATCH  /template/:id              ubah teks template (Admin RS)
 *   GET    /status?pasien_id=&kunjungan_id=   apakah general consent sudah ada & berlaku
 *   GET    /?pasien_id=&kunjungan_id=&jenis=&status=
 *   GET    /:id
 *   POST   /                          buat draf consent (isian penjelasan dokter)
 *   PATCH  /:id                       ubah draf
 *   POST   /:id/tandatangan           simpan tanda tangan (pasien/wali, saksi, dokter) → final
 *   POST   /:id/batal                 batalkan (dengan alasan; data tidak dihapus)
 *
 * Masa berlaku General Consent:
 *   - Rawat inap / IGD: per kunjungan (episode perawatan).
 *   - Rawat jalan: berlaku 1 tahun sejak ditandatangani (cukup sekali setahun).
 */
import { paramKunjungan, paramDariTabel, assertAksesKunjungan, assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { storeDataUrl } from '../../core/files.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { formatDateTime, hitungUmur } from '../../utils/date.js';
import { isDiriSendiri, kecakapanPasien, validasiPenandaTangan } from './kecakapan.js';

registerLampiranEntitas('consent', { lihat: ['consent.lihat', 'rme.lihat'], tulis: ['consent.buat'], tipe: ['image'] });

const GENERAL_RJ_BERLAKU_HARI = 365;

/** Inisial nama untuk verifikasi publik: "BUDI SANTOSO" → "B. S." (tanpa data identitas lain). */
export const inisial = (nama) =>
  String(nama ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0].toUpperCase()}.`)
    .join(' ');

/** Isi placeholder {{kunci}} pada teks template. Nilai kosong → garis titik-titik. */
export function renderTemplate(isi, ctx) {
  return String(isi).replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_m, k) => {
    const v = ctx[k];
    return v === undefined || v === null || v === '' ? '................' : String(v);
  });
}

async function konteks(conn, c, keputusan = 'SETUJU') {
  const p = await queryOne('SELECT nama, no_rm, tanggal_lahir FROM pasien WHERE id = ?', [c.pasien_id], conn);
  const d = c.dokter_id ? await queryOne(`SELECT ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE n.id = ?`, [c.dokter_id], conn) : null;
  const rs = await getSetting('rumah_sakit');
  return {
    ...(c.data ?? {}),
    nama_pasien: p?.nama,
    no_rm: p?.no_rm,
    umur: p?.tanggal_lahir ? hitungUmur(p.tanggal_lahir).teks : '',
    nama_dokter: d?.nama,
    nama_rs: rs?.nama,
    keputusan: keputusan === 'MENOLAK' ? 'MENOLAK' : 'MENYETUJUI',
  };
}

const SELECT = `
  SELECT c.*, t.kode AS template_kode, t.nama AS template_nama, t.fields AS template_fields,
         p.no_rm, p.nama AS pasien_nama, DATE_FORMAT(p.tanggal_lahir, '%Y-%m-%d') AS pasien_tanggal_lahir, p.status_kawin AS pasien_status_kawin, k.no_registrasi, ${NAMA_NAKES_SQL('n')} AS dokter_nama
    FROM consent c
    JOIN consent_template t ON t.id = c.template_id
    JOIN pasien p ON p.id = c.pasien_id
    LEFT JOIN kunjungan k ON k.id = c.kunjungan_id
    LEFT JOIN nakes n ON n.id = c.dokter_id`;

const withUrls = (c) =>
  c && {
    ...c,
    ttd: Object.fromEntries(['pasien', 'saksi1', 'saksi2', 'dokter'].map((r) => [r, c[`ttd_${r}_id`] ? `/api/v1/lampiran/${c[`ttd_${r}_id`]}` : null])),
  };

const router = Router();

// ---- PUBLIK: verifikasi keaslian dokumen (dipindai dari QR di cetakan) -------
const verifLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
router.get('/verifikasi/:token', verifLimiter, async (req, res) => {
  const token = String(req.params.token);
  if (!/^[a-f0-9]{32}$/.test(token)) return ok(res, { valid: false });
  const c = await queryOne(
    `SELECT c.jenis, c.judul, c.status, c.keputusan, c.ditandatangani_at, p.nama AS pasien_nama
       FROM consent c JOIN pasien p ON p.id = c.pasien_id WHERE c.token = ?`,
    [token],
  );
  const rs = await getSetting('rumah_sakit');
  if (!c || c.status === 'DRAFT') return ok(res, { valid: false, rumah_sakit: rs?.nama });
  // Hanya informasi minimal — TIDAK ada No. RM, NIK, diagnosis, atau isi dokumen.
  return ok(res, {
    valid: c.status === 'DITANDATANGANI',
    status: c.status,
    jenis: c.jenis,
    judul: c.judul,
    keputusan: c.keputusan,
    ditandatangani_at: c.ditandatangani_at,
    pasien_inisial: inisial(c.pasien_nama),
    rumah_sakit: rs?.nama,
  });
});

router.use(requireAuth);
// KEAMANAN: pemeriksaan akses (unit, pasien rahasia, log akses RM) untuk semua route ber-parameter.
router.param('kid', paramKunjungan());
// Hanya untuk /:id consent — BUKAN /template/:id (id template bisa kebetulan sama dengan id consent pasien lain).
router.param('id', paramDariTabel('consent', { pasienCol: 'pasien_id', hanyaJikaPath: /^\/\d+(\/|$)/ }));

router.get('/template', requirePermission('consent.lihat', 'consent.buat'), async (_req, res) => {
  ok(res, await query('SELECT * FROM consent_template WHERE aktif = 1 ORDER BY FIELD(jenis, "GENERAL","INFORMED","ANESTESI","TRANSFUSI","PENOLAKAN"), nama'));
});

router.patch(
  '/template/:id',
  requirePermission('pengaturan.ubah'),
  validate({ body: z.object({ nama: zx.str(150).optional(), isi: z.string().trim().min(20).max(20_000).optional(), aktif: zx.bool().optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
    if (!entries.length) throw BadRequest('Tidak ada perubahan');
    const r = await query(`UPDATE consent_template SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => (typeof v === 'boolean' ? (v ? 1 : 0) : v)), id]);
    if (!r.affectedRows) throw NotFound('Template');
    await audit(req, { aksi: 'UPDATE', entitas: 'consent_template', entitasId: id, data: req.body });
    ok(res, await queryOne('SELECT * FROM consent_template WHERE id = ?', [id]));
  },
);

/** Status general consent pasien (dipakai layar pendaftaran & RME untuk peringatan). */
export async function statusGeneralConsent(pasienId, kunjunganId) {
  const k = kunjunganId ? await queryOne('SELECT id, jenis FROM kunjungan WHERE id = ?', [kunjunganId]) : null;
  const perKunjungan = k && k.jenis !== 'RJ';
  const row = perKunjungan
    ? await queryOne("SELECT id, ditandatangani_at FROM consent WHERE jenis = 'GENERAL' AND status = 'DITANDATANGANI' AND kunjungan_id = ? ORDER BY id DESC LIMIT 1", [k.id])
    : await queryOne(
        `SELECT id, ditandatangani_at FROM consent WHERE jenis = 'GENERAL' AND status = 'DITANDATANGANI' AND pasien_id = ?
           AND ditandatangani_at >= DATE_SUB(NOW(), INTERVAL ${GENERAL_RJ_BERLAKU_HARI} DAY) ORDER BY id DESC LIMIT 1`,
        [pasienId],
      );
  return {
    ada: Boolean(row),
    consent_id: row?.id ?? null,
    ditandatangani_at: row?.ditandatangani_at ?? null,
    aturan: perKunjungan ? 'Per episode rawat (IGD/rawat inap)' : `Rawat jalan: berlaku ${GENERAL_RJ_BERLAKU_HARI} hari`,
  };
}

router.get('/status', requirePermission('consent.lihat', 'pendaftaran.lihat', 'rme.lihat'), async (req, res) => {
  const pasienId = Number(req.query.pasien_id);
  if (!Number.isSafeInteger(pasienId) || pasienId <= 0) throw BadRequest('pasien_id wajib diisi');
  const kid = req.query.kunjungan_id ? Number(req.query.kunjungan_id) : null;
  ok(res, { general: await statusGeneralConsent(pasienId, kid) });
});

router.get('/', requirePermission('consent.lihat', 'rme.lihat'), async (req, res) => {
  // Filter per pasien/kunjungan = membuka rekam medis pasien itu → aturan akses (rahasia/unit) & log akses.
  if (req.query.kunjungan_id) {
    const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [Number(req.query.kunjungan_id)]);
    if (k) await assertAksesKunjungan(req.user, k, { aksi: 'BACA', req, sumber: 'consent' });
  } else if (req.query.pasien_id && Number(req.query.pasien_id) > 0) {
    await assertAksesPasien(req.user, Number(req.query.pasien_id), { req, sumber: 'consent' });
  }
  const where = ['1=1'];
  const params = [];
  for (const [q, col] of [['pasien_id', 'c.pasien_id'], ['kunjungan_id', 'c.kunjungan_id'], ['jenis', 'c.jenis'], ['status', 'c.status']]) {
    if (req.query[q]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[q]));
    }
  }
  if (!req.query.pasien_id && !req.query.kunjungan_id) {
    // Tanpa filter pasien/kunjungan → batasi ke 30 hari terakhir (juga bila hanya filter jenis/status).
    where.push('c.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)');
  }
  const rows = await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY c.id DESC LIMIT 300`, params);
  ok(res, rows.map((r) => ({ ...withUrls(r), isi_snapshot: undefined })));
});

/** Kecakapan pasien menandatangani sendiri (usia dewasa dari pengaturan, kecuali sudah menikah). */
async function kecakapan(c) {
  const sistem = await getSetting('sistem');
  return kecakapanPasien({ tanggalLahir: c.pasien_tanggal_lahir, statusKawin: c.pasien_status_kawin, batasUsia: sistem?.usia_dewasa_consent });
}

router.get('/:id', requirePermission('consent.lihat', 'rme.lihat'), async (req, res) => {
  const c = await queryOne(`${SELECT} WHERE c.id = ?`, [paramId(req)]);
  if (!c) throw NotFound('Consent');
  ok(res, { ...withUrls(c), kecakapan: await kecakapan(c) });
});

const buatSchema = z.object({
  template_id: zx.id('Jenis persetujuan wajib dipilih'),
  pasien_id: zx.id('Pasien wajib dipilih'),
  kunjungan_id: zx.optId(),
  dokter_id: zx.optId(),
  judul: zx.optStr(200),
  data: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), z.string().max(4000)).default({}),
});

router.post('/', requirePermission('consent.buat'), validate({ body: buatSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (conn) => {
    const t = await queryOne('SELECT * FROM consent_template WHERE id = ? AND aktif = 1', [b.template_id], conn);
    if (!t) throw NotFound('Template consent');
    const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id], conn);
    if (!p) throw NotFound('Pasien');
    if (b.kunjungan_id) {
      const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [b.kunjungan_id], conn);
      if (!k || Number(k.pasien_id) !== b.pasien_id) throw BadRequest('Kunjungan tidak sesuai dengan pasien');
      await assertAksesKunjungan(req.user, k, { aksi: 'TULIS', req, sumber: 'consent' });
    } else {
      await assertAksesPasien(req.user, b.pasien_id, { aksi: 'TULIS', req, sumber: 'consent' });
    }
    // Pemberi penjelasan = DOKTER. Akun perawat yang tertaut nakes tidak boleh otomatis tercatat sebagai dokter.
    const akunDokter = req.user.nakesId && String(req.user.nakesProfesi ?? '').startsWith('DOKTER') ? Number(req.user.nakesId) : null;
    if (t.jenis !== 'GENERAL' && !b.dokter_id && !akunDokter) throw BadRequest('Dokter yang memberi penjelasan wajib dipilih');
    const dokterId = b.dokter_id ?? (t.jenis !== 'GENERAL' ? akunDokter : null);
    if (dokterId && !(await queryOne("SELECT id FROM nakes WHERE id = ? AND profesi LIKE 'DOKTER%' AND deleted_at IS NULL", [dokterId], conn))) {
      throw ValidationError({ dokter_id: 'Pemberi penjelasan harus dokter yang terdaftar' });
    }
    const judul = b.judul || (b.data.tindakan ? `${t.nama} — ${b.data.tindakan}` : t.nama);
    const draft = { pasien_id: b.pasien_id, dokter_id: dokterId, data: b.data };
    const r = await query(
      `INSERT INTO consent (token, template_id, jenis, kunjungan_id, pasien_id, judul, data, isi_snapshot, dokter_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [crypto.randomBytes(16).toString('hex'), t.id, t.jenis, b.kunjungan_id ?? null, b.pasien_id, judul.slice(0, 200), JSON.stringify(b.data),
        renderTemplate(t.isi, await konteks(conn, draft)), dokterId, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'consent', entitasId: id, data: { template_id: b.template_id, pasien_id: b.pasien_id } });
  const baru = await queryOne(`${SELECT} WHERE c.id = ?`, [id]);
  created(res, { ...withUrls(baru), kecakapan: await kecakapan(baru) });
});

router.patch('/:id', requirePermission('consent.buat'), validate({ body: partialUpdate(buatSchema.pick({ dokter_id: true, judul: true, data: true })) }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const c = await queryOne('SELECT c.*, t.isi FROM consent c JOIN consent_template t ON t.id = c.template_id WHERE c.id = ? FOR UPDATE', [id], conn);
    if (!c) throw NotFound('Consent');
    if (c.status !== 'DRAFT') throw Conflict('Consent yang sudah ditandatangani tidak dapat diubah. Batalkan lalu buat baru.');
    const next = { ...c, dokter_id: req.body.dokter_id ?? c.dokter_id, data: req.body.data ?? c.data };
    if (req.body.dokter_id && !(await queryOne("SELECT id FROM nakes WHERE id = ? AND profesi LIKE 'DOKTER%' AND deleted_at IS NULL", [req.body.dokter_id], conn))) {
      throw ValidationError({ dokter_id: 'Pemberi penjelasan harus dokter yang terdaftar' });
    }
    await query('UPDATE consent SET dokter_id = ?, judul = COALESCE(?, judul), data = ?, isi_snapshot = ? WHERE id = ?', [
      next.dokter_id, req.body.judul ?? null, JSON.stringify(next.data), renderTemplate(c.isi, await konteks(conn, next)), id,
    ], conn);
  });
  const draf = await queryOne(`${SELECT} WHERE c.id = ?`, [id]);
  ok(res, { ...withUrls(draf), kecakapan: await kecakapan(draf) });
});

const dataUrl = z.string().max(2_800_000).regex(/^data:image\/(png|jpeg|webp);base64,/, 'Tanda tangan tidak valid');
const ttdSchema = z.object({
  keputusan: z.enum(['SETUJU', 'MENOLAK']).default('SETUJU'),
  penanda_tangan_nama: zx.str(150, 'Nama penanda tangan wajib diisi'),
  penanda_tangan_hubungan: zx.str(40, 'Hubungan dengan pasien wajib diisi'),
  saksi1_nama: zx.optStr(150),
  saksi2_nama: zx.optStr(150),
  ttd_pasien: dataUrl,
  ttd_dokter: dataUrl.optional(),
  ttd_saksi1: dataUrl.optional(),
  ttd_saksi2: dataUrl.optional(),
});

router.post('/:id/tandatangan', requirePermission('consent.buat'), validate({ body: ttdSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const c = await queryOne('SELECT c.*, t.isi, t.fields FROM consent c JOIN consent_template t ON t.id = c.template_id WHERE c.id = ? FOR UPDATE', [id], conn);
    if (!c) throw NotFound('Consent');
    if (c.status !== 'DRAFT') throw Conflict('Consent sudah ditandatangani / dibatalkan');
    // Isian penjelasan wajib (diagnosis, risiko, alternatif, dst.) harus lengkap.
    const kurang = (c.fields ?? []).filter((f) => f.wajib && !String(c.data?.[f.key] ?? '').trim());
    if (kurang.length) throw BadRequest(`Penjelasan belum lengkap: ${kurang.map((f) => f.label).join(', ')}`);
    if (c.jenis === 'PENOLAKAN' && b.keputusan !== 'MENOLAK') throw BadRequest('Formulir penolakan harus berkeputusan MENOLAK');
    if (c.jenis !== 'GENERAL' && !b.ttd_dokter) throw BadRequest('Tanda tangan dokter yang memberi penjelasan wajib');
    // Permenkes 290/2008: persetujuan/penolakan tindakan kedokteran tertulis disaksikan — minimal satu saksi.
    if (c.jenis !== 'GENERAL' && !b.saksi1_nama && !b.saksi2_nama) throw BadRequest('Minimal satu saksi (keluarga atau petugas) wajib untuk persetujuan/penolakan tindakan');
    if (b.saksi1_nama && !b.ttd_saksi1) throw BadRequest('Tanda tangan saksi 1 wajib bila nama saksi diisi');
    if (b.saksi2_nama && !b.ttd_saksi2) throw BadRequest('Tanda tangan saksi 2 wajib bila nama saksi diisi');
    // Pasien belum dewasa (dan belum menikah) tidak dapat menandatangani sendiri → wajib orang tua/wali.
    if (isDiriSendiri(b.penanda_tangan_hubungan)) {
      const p = await queryOne("SELECT DATE_FORMAT(tanggal_lahir, '%Y-%m-%d') AS pasien_tanggal_lahir, status_kawin AS pasien_status_kawin FROM pasien WHERE id = ?", [c.pasien_id], conn);
      const pesan = validasiPenandaTangan(b.penanda_tangan_hubungan, await kecakapan(p ?? {}));
      if (pesan) throw ValidationError({ penanda_tangan_hubungan: pesan });
    }

    const simpan = (url, nama) => (url ? storeDataUrl({ dataUrl: url, entitas: 'consent', entitasId: id, nama, keterangan: `TTD ${nama}`, userId: req.user.id, conn }).then((l) => l.id) : null);
    const [ttdPasien, ttdDokter, ttdS1, ttdS2] = [await simpan(b.ttd_pasien, 'pasien'), await simpan(b.ttd_dokter, 'dokter'), await simpan(b.ttd_saksi1, 'saksi1'), await simpan(b.ttd_saksi2, 'saksi2')];
    const isi = renderTemplate(c.isi, await konteks(conn, c, b.keputusan));
    await query(
      `UPDATE consent SET status = 'DITANDATANGANI', keputusan = ?, penanda_tangan_nama = ?, penanda_tangan_hubungan = ?, saksi1_nama = ?, saksi2_nama = ?,
         ttd_pasien_id = ?, ttd_dokter_id = ?, ttd_saksi1_id = ?, ttd_saksi2_id = ?, isi_snapshot = ?, ditandatangani_at = ? WHERE id = ?`,
      [b.keputusan, b.penanda_tangan_nama, b.penanda_tangan_hubungan, b.saksi1_nama ?? null, b.saksi2_nama ?? null, ttdPasien, ttdDokter, ttdS1, ttdS2, isi, formatDateTime(), id],
      conn,
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'consent', entitasId: id, data: { tandatangan: true, keputusan: b.keputusan, penanda_tangan: b.penanda_tangan_nama } }, conn);
  });
  const hasil = await queryOne(`${SELECT} WHERE c.id = ?`, [id]);
  ok(res, { ...withUrls(hasil), kecakapan: await kecakapan(hasil) });
});

router.post('/:id/batal', requirePermission('consent.buat'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const r = await query("UPDATE consent SET status = 'DIBATALKAN', alasan_batal = ? WHERE id = ? AND status <> 'DIBATALKAN'", [req.body.alasan, id]);
  if (!r.affectedRows) throw NotFound('Consent aktif');
  await audit(req, { aksi: 'DELETE', entitas: 'consent', entitasId: id, data: { alasan: req.body.alasan } });
  // Kembalikan dokumen lengkap: frontend menaruh respons ini ke cache detail consent.
  ok(res, withUrls(await queryOne(`${SELECT} WHERE c.id = ?`, [id])));
});

export default { prefix: '/consent', router };
