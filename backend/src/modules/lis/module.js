/**
 * LIS — API MASUK DARI ALAT / MIDDLEWARE LABORATORIUM  →  /api/v1/lis
 *
 *   GET  /lis/worklist          order lab yang menunggu hasil (ditarik oleh LIS)
 *   POST /lis/hasil             LIS mengirim hasil pemeriksaan
 *   GET  /lis/log               riwayat pesan LIS (petugas lab, login biasa)
 *
 * KEAMANAN (komunikasi mesin-ke-mesin, TANPA cookie):
 *   Header wajib:
 *     X-LIS-Key        : key_id (Konsol Super Admin → Integrasi → LIS)
 *     X-LIS-Timestamp  : detik UNIX saat request dibuat
 *     X-LIS-Signature  : hex( HMAC-SHA256( secret, `${timestamp}.${payload}` ) )
 *                        payload = body mentah (POST) atau path+query (GET, mis. "/api/v1/lis/worklist?limit=50")
 *     X-LIS-Message-Id : id unik per pesan (POST) — pesan dengan id sama ditolak (anti duplikat)
 *   - Timestamp lebih dari 5 menit dari jam server → ditolak (anti replay).
 *   - Perbandingan tanda tangan constant-time.
 *   - POST wajib Content-Type: application/vnd.simrs.lis+json (body mentah dibaca apa
 *     adanya agar tanda tangan bisa diverifikasi byte-per-byte).
 *   - Hasil masuk berstatus DIPROSES — tetap WAJIB divalidasi petugas/dokter PK.
 */
import crypto from 'node:crypto';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta } from '../../core/http.js';
import { AppError, BadRequest, Conflict, NotFound, Unauthorized } from '../../core/errors.js';
import { getIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { formatIssues } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { simpanHasilLab } from '../penunjang/penunjang.service.js';
import { petakanHasilLab } from './lis.mapping.js';

const MAX_SKEW_DETIK = 300;
const router = Router();

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 240,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan LIS' } },
});

const hmacHex = (secret, data) => crypto.createHmac('sha256', secret).update(data, 'utf8').digest('hex');

/** Verifikasi tanda tangan. Mengembalikan konfigurasi integrasi bila sah. */
async function verifikasi(req, payload) {
  const cfg = await getIntegrasi('LIS');
  if (!cfg.aktif) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Integrasi LIS belum diaktifkan');
  const keyId = String(cfg.konfigurasi?.key_id ?? '');
  const secret = String(cfg.rahasia?.secret ?? '');
  if (!keyId || !secret) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Kredensial LIS belum lengkap');

  const key = String(req.get('x-lis-key') ?? '');
  const ts = Number(req.get('x-lis-timestamp'));
  const sig = String(req.get('x-lis-signature') ?? '').toLowerCase();
  const keyOk = key.length === keyId.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(keyId));
  if (!keyOk) throw Unauthorized('Key LIS tidak dikenal');
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > MAX_SKEW_DETIK) throw Unauthorized('Timestamp kedaluwarsa / tidak valid (maks selisih 5 menit)');
  const expected = hmacHex(secret, `${ts}.${payload}`);
  const sigOk = /^[0-9a-f]{64}$/.test(sig) && crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  if (!sigOk) throw Unauthorized('Tanda tangan LIS tidak valid');
  return cfg;
}

registerTester('LIS', async (cfg) => {
  if (!cfg.konfigurasi?.key_id) return { ok: false, pesan: 'Key ID belum diisi' };
  if (!cfg.rahasia?.secret) return { ok: false, pesan: 'Secret HMAC belum diisi' };
  if (String(cfg.rahasia.secret).length < 24) return { ok: false, pesan: 'Secret terlalu pendek (minimal 24 karakter acak)' };
  return { ok: true, pesan: 'Konfigurasi lengkap. LIS mengirim hasil ke POST /api/v1/lis/hasil.' };
});

// ---- Worklist (LIS menarik daftar order) -------------------------------------
router.get('/worklist', limiter, async (req, res) => {
  await verifikasi(req, req.originalUrl);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const orders = await query(
    `SELECT o.id, o.no_order, o.prioritas, o.status, o.waktu_order, o.waktu_sampel,
            p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir
       FROM order_penunjang o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
      WHERE o.jenis = 'LAB' AND o.status IN ('DITERIMA','SAMPEL_DIAMBIL','DIPROSES')
      ORDER BY (o.prioritas = 'CITO') DESC, o.waktu_order LIMIT ?`,
    [limit],
  );
  if (orders.length) {
    const params = await query(
      `SELECT oi.order_id, oi.id AS order_item_id, l.kode AS layanan_kode, l.nama AS layanan_nama, lp.kode, lp.nama, lp.satuan, lp.loinc
         FROM order_penunjang_item oi JOIN layanan l ON l.id = oi.layanan_id JOIN lab_parameter lp ON lp.layanan_id = oi.layanan_id AND lp.aktif = 1
        WHERE oi.order_id IN (?) AND oi.status <> 'BATAL' ORDER BY oi.id, lp.urutan`,
      [orders.map((o) => o.id)],
    );
    for (const o of orders) {
      o.parameter = params.filter((p) => p.order_id === o.id).map(({ order_id: _x, ...rest }) => rest);
      delete o.id;
    }
  }
  return ok(res, orders);
});

// ---- Terima hasil ---------------------------------------------------------------
const hasilSchema = z.object({
  no_order: z.string().trim().min(3).max(30),
  alat: z.string().trim().max(100).optional(),
  waktu: z.string().max(40).optional(),
  hasil: z
    .array(
      z
        .object({
          kode_parameter: z.string().trim().max(30).optional(),
          loinc: z.string().trim().max(20).optional(),
          nilai: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().min(1).max(100)),
          satuan: z.string().max(30).optional(),
          flag: z.string().max(5).optional(),
        })
        .refine((h) => h.kode_parameter || h.loinc, 'kode_parameter atau loinc wajib diisi'),
    )
    .min(1)
    .max(300),
});

router.post(
  '/hasil',
  limiter,
  // Body mentah (string) — tipe JSON standar sengaja ditolak agar tanda tangan bisa diverifikasi apa adanya.
  express.text({ type: 'application/vnd.simrs.lis+json', limit: '1mb' }),
  async (req, res) => {
    const started = Date.now();
    if (typeof req.body !== 'string') {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Gunakan Content-Type: application/vnd.simrs.lis+json');
    }
    const raw = req.body;
    const cfg = await verifikasi(req, raw);
    const messageId = String(req.get('x-lis-message-id') ?? '').trim();
    if (!/^[A-Za-z0-9._:-]{6,100}$/.test(messageId)) throw BadRequest('Header X-LIS-Message-Id wajib (6–100 karakter: huruf, angka, . _ : -)');

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      throw BadRequest('Body bukan JSON yang valid');
    }
    const parsed = hasilSchema.safeParse(body);
    if (!parsed.success) throw new AppError(422, 'VALIDATION_ERROR', 'Data hasil tidak valid', formatIssues(parsed.error.issues));
    const data = parsed.data;
    const keyId = String(cfg.konfigurasi.key_id);

    // Klaim message id lebih dulu (UNIQUE) → pesan ganda/replay dengan id sama ditolak.
    try {
      await query("INSERT INTO lis_pesan (message_id, key_id, no_order, alat, status) VALUES (?, ?, ?, ?, 'GAGAL')", [messageId, keyId, data.no_order, data.alat ?? null]);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw Conflict('Pesan dengan X-LIS-Message-Id ini sudah pernah diterima');
      throw err;
    }

    const selesai = async (status, extra) => {
      await query('UPDATE lis_pesan SET status = ?, jumlah_hasil = ?, tidak_cocok = ?, pesan = ? WHERE message_id = ?', [
        status, extra.jumlah ?? 0, extra.tidakCocok?.length ? JSON.stringify(extra.tidakCocok) : null, extra.pesan?.slice(0, 500) ?? null, messageId,
      ]);
      await logIntegrasi({ kode: 'LIS', arah: 'MASUK', method: 'POST', endpoint: '/lis/hasil', statusHttp: extra.http, kodeRespon: status, pesan: extra.pesan, durasiMs: Date.now() - started, request: { no_order: data.no_order, alat: data.alat, jumlah: data.hasil.length } });
    };

    try {
      const order = await queryOne("SELECT id, status FROM order_penunjang WHERE no_order = ? AND jenis = 'LAB'", [data.no_order]);
      if (!order) throw NotFound('Order laboratorium');

      // Petakan ke parameter: kode parameter dalam pemeriksaan order ini, atau kode LOINC
      // (logika bersama dengan gateway HL7/ASTM — lis.mapping.js).
      const { mapped, tidakCocok } = await petakanHasilLab(order.id, data.hasil, data.alat ? `LIS: ${data.alat}` : 'LIS');
      if (!mapped.length) throw new AppError(422, 'TIDAK_COCOK', 'Tidak ada parameter yang cocok dengan order ini', { tidak_cocok: tidakCocok });

      // Flag dihitung ulang oleh server (flag dari alat diabaikan — server = sumber kebenaran).
      const { kritis } = await simpanHasilLab(order.id, mapped, { id: null });
      await selesai('DITERIMA', { jumlah: mapped.length, tidakCocok, http: 201, pesan: kritis.length ? `${kritis.length} nilai kritis` : 'OK' });
      return created(res, { no_order: data.no_order, diterima: mapped.length, tidak_cocok: tidakCocok, kritis, status: 'DIPROSES', catatan: 'Hasil menunggu validasi petugas laboratorium' });
    } catch (err) {
      await selesai('GAGAL', { http: err.status ?? 500, pesan: err.message });
      throw err;
    }
  },
);

// ---- Log (untuk petugas lab, login biasa) --------------------------------------
router.get('/log', requireAuth, requirePermission('lab.lihat', 'lab.proses', 'lab.validasi', 'sistem.integrasi'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'id', defaultDir: 'DESC' });
  const [rows, count] = await Promise.all([
    query(`SELECT id, message_id, no_order, alat, status, jumlah_hasil, tidak_cocok, pesan, diterima_at FROM lis_pesan ${paging.orderSql} LIMIT ? OFFSET ?`, [paging.limit, paging.offset]),
    queryOne('SELECT COUNT(*) AS total FROM lis_pesan'),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

export default { prefix: '/lis', router };
