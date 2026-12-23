/**
 * KEPUASAN PASIEN & KOMPLAIN — /api/v1/kepuasan
 *
 * PUBLIK (tanpa login, untuk QR di ruang tunggu):
 *   GET  /publik/form?unit=KODE     pertanyaan + token formulir
 *   GET  /publik/undangan?u=TOKEN   formulir dari tautan survei otomatis setelah kunjungan (N2-24)
 *   POST /publik/respon             kirim jawaban survei (+ `undangan` = token tautan, sekali pakai)
 * INTERNAL:
 *   GET  /unit                      daftar unit + tautan QR survei
 *   GET  /respon?dari=&sampai=&unit_id=     GET /rekap?dari=&sampai=&unit_id=
 *   GET  /komplain   POST /komplain   PATCH /komplain/:id
 *   POST /komplain/:id/tanggapi { tanggapan }   POST /komplain/:id/selesai
 *
 * Perlindungan formulir publik dari penyalahgunaan:
 *   - rate limit per IP (5 kiriman / 15 menit)
 *   - token formulir ber-HMAC yang berumur 3 detik s/d 2 jam (bot yang mengirim
 *     instan / token palsu ditolak)
 *   - honeypot (field tersembunyi "website" harus kosong)
 *   - satu IP hanya boleh mengisi 1× per unit per 10 menit
 *   - IP tidak disimpan mentah, hanya hash SHA-256 + rahasia (privasi)
 *
 * Tautan survei otomatis (notifikasi/proaktif.js): token acak sekali pakai (hanya hash yang disimpan),
 * berlaku terbatas, terkait satu kunjungan → respons tercatat per kunjungan tanpa menyimpan identitas.
 * Komplain dari portal (kanal PORTAL) & chatbot WA (kanal WHATSAPP) masuk register yang sama
 * (komplain.service.js); tanggapan/penyelesaian memicu event `komplain.ditanggapi` / `komplain.selesai`.
 *
 * Nilai indeks: rata-rata jawaban (skala 1–4) × 25 → 25–100.
 * Mutu pelayanan: A ≥ 88,31 · B 76,61–88,30 · C 65,00–76,60 · D < 65 (pola IKM).
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { emitEvent } from '../../core/events.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';
import { BATAS_JAM, KANAL_KOMPLAIN, KATEGORI_KOMPLAIN, buatKomplain } from './komplain.service.js';

const TOKEN_MIN_MS = 3_000;
const TOKEN_MAX_MS = 2 * 60 * 60_000;
const hmac = (s) => crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update(s).digest('hex');
const ipHash = (ip) => crypto.createHash('sha256').update(`${ip}|${env.JWT_ACCESS_SECRET}`).digest('hex');

export function buatTokenForm(unitId, now = Date.now()) {
  const payload = `${unitId}.${now}`;
  return `${payload}.${hmac(payload).slice(0, 32)}`;
}

/** @returns {{ valid: boolean, alasan?: string }} */
export function cekTokenForm(token, unitId, now = Date.now()) {
  const [u, ts, sig] = String(token ?? '').split('.');
  if (!u || !ts || !sig) return { valid: false, alasan: 'Token formulir tidak valid' };
  const expected = hmac(`${u}.${ts}`).slice(0, 32);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return { valid: false, alasan: 'Token formulir tidak valid' };
  if (Number(u) !== Number(unitId)) return { valid: false, alasan: 'Token tidak sesuai unit' };
  const age = now - Number(ts);
  if (age < TOKEN_MIN_MS) return { valid: false, alasan: 'Pengisian terlalu cepat' };
  if (age > TOKEN_MAX_MS) return { valid: false, alasan: 'Formulir kedaluwarsa, muat ulang halaman' };
  return { valid: true };
}

export const mutuIkm = (nilai) => (nilai == null ? null : nilai >= 88.31 ? 'A (Sangat baik)' : nilai >= 76.61 ? 'B (Baik)' : nilai >= 65 ? 'C (Kurang baik)' : 'D (Tidak baik)');
export const hitungIkm = (jawaban) => {
  const vals = Object.values(jawaban).map(Number);
  return Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * 25 * 100) / 100;
};

const router = Router();
/** unit_id dari query: bilangan bulat positif, selain itu 400 (bukan NaN ke SQL → 500 "Unknown column NaN"). */
const idUnit = (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw BadRequest('Unit tidak valid');
  return n;
};

// ============================================================================ PUBLIK
const publikLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak pengiriman. Terima kasih, silakan coba lagi nanti.' } },
});
const formLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });

async function unitByKode(kode) {
  const u = await queryOne('SELECT id, kode, nama FROM unit WHERE kode = ? AND aktif = 1 AND deleted_at IS NULL', [String(kode ?? '').slice(0, 20)]);
  if (!u) throw NotFound('Unit layanan');
  return u;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Undangan survei dari token tautan (valid, belum dipakai, belum kedaluwarsa) atau null. */
async function undanganDariToken(token, conn) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const u = await queryOne(
    `SELECT su.id, su.kunjungan_id, su.unit_id, su.dipakai_at, su.berlaku_sampai, un.kode AS unit_kode, un.nama AS unit_nama
       FROM survei_undangan su JOIN unit un ON un.id = su.unit_id WHERE su.token_hash = ?${conn ? ' FOR UPDATE' : ''}`,
    [sha256(token)],
    conn,
  );
  return u ?? null;
}

router.get('/publik/undangan', formLimiter, async (req, res) => {
  const u = await undanganDariToken(req.query.u);
  if (!u) throw NotFound('Tautan survei');
  if (u.dipakai_at) throw Conflict('Survei untuk kunjungan ini sudah diisi. Terima kasih!');
  if (new Date(String(u.berlaku_sampai).replace(' ', 'T')) < new Date()) throw new AppError(410, 'KEDALUWARSA', 'Tautan survei sudah kedaluwarsa');
  const t = await queryOne("SELECT id, nama, pertanyaan FROM survei_template WHERE aktif = 1 ORDER BY kode = 'IKM9' DESC, id LIMIT 1");
  if (!t) throw NotFound('Template survei');
  const rs = await getSetting('rumah_sakit');
  ok(res, { unit: { kode: u.unit_kode, nama: u.unit_nama }, rumah_sakit: rs?.nama, template: t, form_token: buatTokenForm(u.unit_id), undangan: true });
});

router.get('/publik/form', formLimiter, async (req, res) => {
  const unit = await unitByKode(req.query.unit);
  const t = await queryOne("SELECT id, nama, pertanyaan FROM survei_template WHERE aktif = 1 ORDER BY kode = 'IKM9' DESC, id LIMIT 1");
  if (!t) throw NotFound('Template survei');
  const rs = await getSetting('rumah_sakit');
  ok(res, { unit: { kode: unit.kode, nama: unit.nama }, rumah_sakit: rs?.nama, template: t, form_token: buatTokenForm(unit.id) });
});

const responSchema = z.object({
  unit: z.string().max(20),
  form_token: z.string().max(200),
  jawaban: z.record(z.string().regex(/^U\d{1,2}$/), zx.num(z.number().int().min(1).max(4))),
  saran: z.string().trim().max(1000).optional(),
  jenis_kelamin: z.enum(['L', 'P']).optional(),
  kelompok_umur: z.enum(['<20', '20-29', '30-39', '40-49', '50-59', '>=60']).optional(),
  website: z.string().optional(), // honeypot — harus kosong
  undangan: z.string().max(100).optional(), // token tautan survei otomatis (sekali pakai)
});

router.post('/publik/respon', publikLimiter, validate({ body: responSchema }), async (req, res) => {
  const b = req.body;
  // Honeypot terisi → kemungkinan bot. Balas "sukses" agar bot tidak belajar, tapi jangan simpan.
  if (b.website) return ok(res, { terima_kasih: true });
  const unit = await unitByKode(b.unit);
  const cek = cekTokenForm(b.form_token, unit.id);
  if (!cek.valid) throw BadRequest(cek.alasan);
  const t = await queryOne("SELECT id, pertanyaan FROM survei_template WHERE aktif = 1 ORDER BY kode = 'IKM9' DESC, id LIMIT 1");
  if (!t) throw NotFound('Template survei');
  const wajib = (t.pertanyaan ?? []).map((q) => q.kode);
  if (!wajib.length) throw NotFound('Pertanyaan survei');
  const kurang = wajib.filter((k) => !b.jawaban[k]);
  if (kurang.length) throw BadRequest('Semua pertanyaan wajib dijawab');
  const jawaban = Object.fromEntries(wajib.map((k) => [k, b.jawaban[k]]));
  const hash = ipHash(req.ip);
  const dup = await queryOne('SELECT id FROM survei_respon WHERE ip_hash = ? AND unit_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 10 MINUTE)', [hash, unit.id]);
  if (dup) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Anda baru saja mengisi survei untuk layanan ini. Terima kasih!');
  const nilai = hitungIkm(jawaban);
  const simpan = (conn, undangan) =>
    query(
      'INSERT INTO survei_respon (template_id, unit_id, jawaban, nilai_ikm, saran, jenis_kelamin, kelompok_umur, ip_hash, undangan_id, kunjungan_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [t.id, unit.id, JSON.stringify(jawaban), nilai, b.saran || null, b.jenis_kelamin ?? null, b.kelompok_umur ?? null, hash, undangan?.id ?? null, undangan?.kunjungan_id ?? null],
      conn,
    );
  if (b.undangan) {
    // Tautan survei otomatis: sekali pakai, dikunci agar dua kiriman bersamaan tidak sama-sama tercatat.
    await transaction(async (conn) => {
      const u = await undanganDariToken(b.undangan, conn);
      if (!u || Number(u.unit_id) !== Number(unit.id)) throw BadRequest('Tautan survei tidak valid');
      if (u.dipakai_at) throw Conflict('Survei untuk kunjungan ini sudah diisi. Terima kasih!');
      if (new Date(String(u.berlaku_sampai).replace(' ', 'T')) < new Date()) throw new AppError(410, 'KEDALUWARSA', 'Tautan survei sudah kedaluwarsa');
      const r = await simpan(conn, u);
      await query('UPDATE survei_undangan SET dipakai_at = NOW(), respon_id = ? WHERE id = ?', [r.insertId, u.id], conn);
    });
  } else {
    await simpan(undefined, null);
  }
  ok(res, { terima_kasih: true });
});

// ============================================================================ INTERNAL
router.use(requireAuth);

// Harus tanggal kalender yang ada: 2026-02-31 lolos regex tetapi membuat MySQL melempar 500 "Incorrect DATETIME value".
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
function rentang(q) {
  const today = formatDate();
  const dari = isDate(q.dari) ? String(q.dari) : `${today.slice(0, 7)}-01`;
  const sampai = isDate(q.sampai) ? String(q.sampai) : today;
  if ((new Date(sampai) - new Date(dari)) / 86_400_000 > 366) throw BadRequest('Rentang maksimal 366 hari');
  return { dari, sampai };
}

router.get('/unit', requirePermission('kepuasan.lihat'), async (_req, res) => {
  ok(res, await query(`SELECT id, kode, nama, jenis FROM unit WHERE aktif = 1 AND deleted_at IS NULL AND jenis IN ('POLI','IGD',${SQL_JENIS_RAWAT},'LAB','RADIOLOGI','FARMASI','KASIR','ADMISI') ORDER BY jenis, nama`));
});

router.get('/respon', requirePermission('kepuasan.lihat'), async (req, res) => {
  const { dari, sampai } = rentang(req.query);
  const p = [dari, sampai];
  let w = '';
  if (req.query.unit_id) {
    w = ' AND r.unit_id = ?';
    p.push(idUnit(req.query.unit_id));
  }
  ok(res, await query(
    `SELECT r.id, r.unit_id, u.nama AS unit_nama, r.jawaban, r.nilai_ikm, r.saran, r.jenis_kelamin, r.kelompok_umur, r.created_at
       FROM survei_respon r JOIN unit u ON u.id = r.unit_id WHERE r.created_at >= ? AND r.created_at < DATE_ADD(?, INTERVAL 1 DAY)${w}
      ORDER BY r.id DESC LIMIT 1000`,
    p,
  ));
});

router.get('/rekap', requirePermission('kepuasan.lihat'), async (req, res) => {
  const { dari, sampai } = rentang(req.query);
  const p = [dari, sampai];
  let w = '';
  if (req.query.unit_id) {
    w = ' AND unit_id = ?';
    p.push(idUnit(req.query.unit_id));
  }
  const rows = await query(`SELECT jawaban, nilai_ikm, unit_id FROM survei_respon WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY)${w}`, p);
  const t = await queryOne("SELECT pertanyaan FROM survei_template WHERE kode = 'IKM9'");
  const unsur = (t?.pertanyaan ?? []).map((q) => {
    const vals = rows.map((r) => Number(r.jawaban?.[q.kode])).filter((v) => v >= 1);
    const nrr = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
    return { kode: q.kode, unsur: q.unsur, nrr: nrr == null ? null : Math.round(nrr * 100) / 100, indeks: nrr == null ? null : Math.round(nrr * 25 * 100) / 100 };
  });
  const ikm = rows.length ? Math.round((rows.reduce((s, r) => s + Number(r.nilai_ikm), 0) / rows.length) * 100) / 100 : null;
  const perUnit = await query(
    `SELECT u.nama AS unit_nama, COUNT(*) responden, ROUND(AVG(r.nilai_ikm),2) ikm FROM survei_respon r JOIN unit u ON u.id = r.unit_id
      WHERE r.created_at >= ? AND r.created_at < DATE_ADD(?, INTERVAL 1 DAY)${w.replace('unit_id', 'r.unit_id')} GROUP BY u.nama ORDER BY ikm`,
    p,
  );
  ok(res, { dari, sampai, responden: rows.length, ikm, mutu: mutuIkm(ikm), unsur, per_unit: perUnit });
});

// ---- Komplain ------------------------------------------------------------------------
const komplainSchema = z.object({
  // Waktu diterima tidak boleh di masa depan (merusak hitungan ketepatan waktu tanggap / SLA).
  diterima_at: zx.datetimeLalu('Waktu diterima wajib diisi').optional(),
  kanal: z.enum(KANAL_KOMPLAIN),
  kategori: z.enum(KATEGORI_KOMPLAIN),
  grading: z.enum(['HIJAU', 'KUNING', 'MERAH']),
  pelapor_nama: zx.optStr(150),
  pelapor_kontak: zx.optStr(80),
  unit_id: zx.optId(),
  pasien_id: zx.optId(),
  deskripsi: zx.str(5000, 'Isi pengaduan wajib diisi'),
  pic_id: zx.optId(),
});

const SELECT_K = `SELECT k.*, u.nama AS unit_nama, pc.nama AS pic_nama, p.no_rm, p.nama AS pasien_nama,
    TIMESTAMPDIFF(HOUR, k.diterima_at, COALESCE(k.ditanggapi_at, NOW())) AS jam_tanggap
  FROM komplain k LEFT JOIN unit u ON u.id = k.unit_id LEFT JOIN pengguna pc ON pc.id = k.pic_id LEFT JOIN pasien p ON p.id = k.pasien_id`;
const withTepat = (k) => ({ ...k, batas_jam: BATAS_JAM[k.grading], tepat_waktu: k.ditanggapi_at ? Number(k.jam_tanggap) <= BATAS_JAM[k.grading] : Number(k.jam_tanggap) <= BATAS_JAM[k.grading] ? null : false });

router.get('/komplain', requirePermission('komplain.kelola', 'kepuasan.lihat'), async (req, res) => {
  const { dari, sampai } = rentang(req.query);
  const p = [dari, sampai];
  let w = '';
  for (const [q, col] of [['status', 'k.status'], ['grading', 'k.grading'], ['unit_id', 'k.unit_id']]) {
    if (req.query[q]) {
      w += ` AND ${col} = ?`;
      p.push(String(req.query[q]));
    }
  }
  const rows = await query(`${SELECT_K} WHERE k.diterima_at >= ? AND k.diterima_at < DATE_ADD(?, INTERVAL 1 DAY)${w} ORDER BY k.status = 'SELESAI', k.diterima_at DESC LIMIT 500`, p);
  ok(res, rows.map(withTepat));
});

router.post('/komplain', requirePermission('komplain.kelola'), validate({ body: komplainSchema }), async (req, res) => {
  const b = req.body;
  const { id } = await buatKomplain(b, { userId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'komplain', entitasId: id, data: { kanal: b.kanal, kategori: b.kategori, grading: b.grading } });
  created(res, withTepat(await queryOne(`${SELECT_K} WHERE k.id = ?`, [id])));
});

router.patch('/komplain/:id', requirePermission('komplain.kelola'), validate({ body: partialUpdate(komplainSchema) }), async (req, res) => {
  const id = paramId(req);
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (!entries.length) throw BadRequest('Tidak ada perubahan');
  const r = await query(`UPDATE komplain SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ? AND status <> 'SELESAI'`, [...entries.map(([, v]) => v), id]);
  if (!r.affectedRows) throw Conflict('Komplain tidak ditemukan atau sudah selesai');
  ok(res, withTepat(await queryOne(`${SELECT_K} WHERE k.id = ?`, [id])));
});

router.post('/komplain/:id/tanggapi', requirePermission('komplain.kelola'), validate({ body: z.object({ tanggapan: zx.str(5000, 'Tanggapan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  // ditanggapi_at hanya diisi pada tanggapan PERTAMA (dasar INM kecepatan tanggap komplain).
  const r = await query("UPDATE komplain SET tanggapan = ?, ditanggapi_at = COALESCE(ditanggapi_at, NOW()), status = IF(status = 'BARU', 'DIPROSES', status) WHERE id = ? AND status <> 'SELESAI'", [req.body.tanggapan, id]);
  if (!r.affectedRows) throw Conflict('Komplain tidak ditemukan atau sudah selesai');
  await audit(req, { aksi: 'UPDATE', entitas: 'komplain', entitasId: id, data: { tanggapi: true } });
  emitEvent('komplain.ditanggapi', { komplainId: id }); // pemberitahuan ke pelapor portal/WA (notifikasi/proaktif.js)
  ok(res, withTepat(await queryOne(`${SELECT_K} WHERE k.id = ?`, [id])));
});

router.post('/komplain/:id/selesai', requirePermission('komplain.kelola'), async (req, res) => {
  const id = paramId(req);
  const k = await queryOne('SELECT tanggapan, status FROM komplain WHERE id = ?', [id]);
  if (!k) throw NotFound('Komplain');
  if (!k.tanggapan) throw Conflict('Isi tanggapan sebelum menutup pengaduan');
  if (k.status === 'SELESAI') throw Conflict('Komplain sudah selesai');
  await query("UPDATE komplain SET status = 'SELESAI', selesai_at = NOW() WHERE id = ?", [id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'komplain', entitasId: id, data: { status: 'SELESAI' } });
  emitEvent('komplain.selesai', { komplainId: id });
  ok(res, withTepat(await queryOne(`${SELECT_K} WHERE k.id = ?`, [id])));
});

export default { prefix: '/kepuasan', router };
