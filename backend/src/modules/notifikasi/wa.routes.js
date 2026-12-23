/**
 * WHATSAPP — WEBHOOK (publik, mesin-ke-mesin) & KOTAK MASUK PETUGAS  →  /api/v1/notifikasi/wa/...
 *
 * PUBLIK (tanpa cookie; dikecualikan dari CSRF di middlewares/security.js; body mentah disimpan di app.js):
 *   GET  /wa/webhook          verifikasi langganan Meta (hub.mode=subscribe, hub.verify_token, hub.challenge)
 *   POST /wa/webhook          status kirim/sampai/dibaca/gagal + pesan masuk (X-Hub-Signature-256 WAJIB valid)
 *   POST /wa/gateway-masuk    pesan masuk dari gateway generik { from, text, id?, name? } (header X-Webhook-Token)
 * PETUGAS (login):
 *   GET  /wa/ringkasan                     jumlah menunggu petugas & belum dibaca (wa_inbox.lihat)
 *   GET  /wa/percakapan?status=&q=         daftar percakapan (nomor disamarkan)
 *   GET  /wa/percakapan/:id                isi percakapan (≤ 200 pesan terakhir) — tercatat di audit
 *   POST /wa/percakapan/:id/ambil          ambil alih (wa_inbox.balas)
 *   POST /wa/percakapan/:id/balas {teks}   balas — hanya dalam jendela layanan 24 jam
 *   POST /wa/percakapan/:id/selesai        kembalikan ke chatbot
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound, Unauthorized } from '../../core/errors.js';
import { getIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { dalamJendela, KODE_INTEGRASI, uraiWebhook, verifikasiTandaTangan } from './wa-cloud.js';
import { kirimKePercakapan, terimaPesan } from './chatbot.js';
import { samarkan } from './notifikasi.service.js';

export const waPublikRouter = Router();
export const waInboxRouter = Router();

const webhookLimiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false });

const samaAman = (a, b) => {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

const nonaktif = (nama) => new AppError(503, 'INTEGRASI_NONAKTIF', `${nama} belum diaktifkan. Super Admin dapat mengisinya di Konsol Sistem → Integrasi.`);

// ---- Webhook Cloud API ------------------------------------------------------------------
waPublikRouter.get('/webhook', webhookLimiter, async (req, res) => {
  const cfg = await getIntegrasi(KODE_INTEGRASI);
  if (!cfg.aktif) throw nonaktif('WhatsApp Cloud API');
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = String(req.query['hub.challenge'] ?? '');
  if (mode === 'subscribe' && samaAman(token, cfg.rahasia?.verify_token) && /^[A-Za-z0-9_-]{1,200}$/.test(challenge)) {
    await logIntegrasi({ kode: KODE_INTEGRASI, arah: 'MASUK', method: 'GET', endpoint: '/notifikasi/wa/webhook', statusHttp: 200, kodeRespon: 'VERIFY', pesan: 'Verifikasi webhook berhasil' });
    return res.status(200).type('text/plain').send(challenge);
  }
  await logIntegrasi({ kode: KODE_INTEGRASI, arah: 'MASUK', method: 'GET', endpoint: '/notifikasi/wa/webhook', statusHttp: 403, kodeRespon: 'VERIFY_GAGAL', pesan: 'Verify token tidak cocok' });
  return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Verifikasi webhook ditolak' } });
});

const RANK = { SENT: 1, DELIVERED: 2, READ: 3 };
const STATUS_PESAN = { SENT: 'TERKIRIM', DELIVERED: 'SAMPAI', READ: 'DIBACA', FAILED: 'GAGAL' };

/** Terapkan status pengiriman (hanya maju: terkirim → sampai → dibaca; gagal selalu dicatat). */
export async function terapkanStatus(statuses) {
  for (const s of statuses) {
    const waktu = formatDateTime(s.waktu);
    if (s.status === 'FAILED') {
      await query(
        `UPDATE notifikasi_antrian SET status_provider = 'FAILED', status_provider_at = ?, error_provider = ?, status = 'GAGAL',
                error = LEFT(CONCAT('Gagal sampai: ', COALESCE(?, '-')), 255) WHERE provider_msg_id = ?`,
        [waktu, s.error, s.error, s.wamid],
      );
      await query("UPDATE wa_pesan SET status = 'GAGAL', error = ? WHERE wamid = ?", [s.error, s.wamid]);
    } else {
      await query(
        `UPDATE notifikasi_antrian SET status_provider = ?, status_provider_at = ?
          WHERE provider_msg_id = ? AND (status_provider IS NULL OR (status_provider <> 'FAILED' AND FIELD(status_provider, 'SENT', 'DELIVERED', 'READ') < ?))`,
        [s.status, waktu, s.wamid, RANK[s.status]],
      );
      await query(
        `UPDATE wa_pesan SET status = ? WHERE wamid = ? AND arah = 'KELUAR' AND status <> 'GAGAL'
            AND FIELD(status, 'TERKIRIM', 'SAMPAI', 'DIBACA') < ?`,
        [STATUS_PESAN[s.status], s.wamid, RANK[s.status]],
      );
    }
  }
}

waPublikRouter.post('/webhook', webhookLimiter, async (req, res) => {
  const cfg = await getIntegrasi(KODE_INTEGRASI);
  if (!cfg.aktif) throw nonaktif('WhatsApp Cloud API');
  if (!Buffer.isBuffer(req.rawBody) || !req.rawBody.length) throw BadRequest('Body webhook kosong');
  if (req.rawBody.length > 512 * 1024) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Webhook terlalu besar');
  if (!verifikasiTandaTangan(req.rawBody, req.get('x-hub-signature-256'), cfg.rahasia?.app_secret)) {
    await logIntegrasi({ kode: KODE_INTEGRASI, arah: 'MASUK', method: 'POST', endpoint: '/notifikasi/wa/webhook', statusHttp: 401, kodeRespon: 'SIGNATURE', pesan: 'Tanda tangan X-Hub-Signature-256 tidak valid' });
    throw Unauthorized('Tanda tangan webhook tidak valid');
  }
  const { statuses, messages } = uraiWebhook(req.body);
  await terapkanStatus(statuses);
  // Pesan masuk diproses berurutan per nomor di latar (balasan bot dikirim setelah respons 200 ke Meta).
  for (const m of messages) terimaPesan(m).catch((e) => console.error('[wa] proses pesan masuk gagal:', e.message));
  // Isi pesan tidak dicatat di log integrasi (data pribadi) — hanya jumlah.
  await logIntegrasi({ kode: KODE_INTEGRASI, arah: 'MASUK', method: 'POST', endpoint: '/notifikasi/wa/webhook', statusHttp: 200, kodeRespon: 'OK', pesan: `${statuses.length} status, ${messages.length} pesan` });
  return ok(res, { status: statuses.length, pesan: messages.length });
});

// ---- Pesan masuk gateway generik ---------------------------------------------------------
const gatewaySchema = z.object({
  from: z.string().trim().regex(/^\+?\d{9,16}$/, 'Nomor pengirim tidak valid'),
  text: z.string().max(4096).default(''),
  id: z.string().trim().max(100).optional(),
  name: z.string().trim().max(100).optional(),
});
waPublikRouter.post('/gateway-masuk', webhookLimiter, async (req, res) => {
  const cfg = await getIntegrasi('WHATSAPP');
  if (!cfg.aktif || !cfg.rahasia?.webhook_token) throw nonaktif('Webhook pesan masuk gateway WhatsApp');
  if (!samaAman(req.get('x-webhook-token'), cfg.rahasia.webhook_token)) {
    await logIntegrasi({ kode: 'WHATSAPP', arah: 'MASUK', method: 'POST', endpoint: '/notifikasi/wa/gateway-masuk', statusHttp: 401, kodeRespon: 'TOKEN', pesan: 'Token webhook salah' });
    throw Unauthorized('Token webhook tidak valid');
  }
  if ((await getIntegrasi(KODE_INTEGRASI)).aktif) throw Conflict('WhatsApp Cloud API aktif — pesan masuk diterima lewat webhook Cloud API');
  const p = gatewaySchema.safeParse(req.body ?? {});
  if (!p.success) throw BadRequest('Format pesan masuk tidak valid ({ from, text, id?, name? })');
  terimaPesan({ waId: p.data.from, nama: p.data.name ?? null, wamid: p.data.id ? `gw:${p.data.id}` : null, tipe: 'text', teks: p.data.text, pilihanId: null }).catch((e) =>
    console.error('[wa] proses pesan gateway gagal:', e.message),
  );
  await logIntegrasi({ kode: 'WHATSAPP', arah: 'MASUK', method: 'POST', endpoint: '/notifikasi/wa/gateway-masuk', statusHttp: 200, kodeRespon: 'OK', pesan: `dari ${samarkan(p.data.from)}` });
  return ok(res, { diterima: true });
});

// =============================================================================
// KOTAK MASUK PETUGAS
// =============================================================================
waInboxRouter.use(requireAuth);

const SELECT_PC = `
  SELECT c.id, c.wa_id, c.nama_profil, c.status, c.petugas_id, c.pasien_id, c.terakhir_masuk_at, c.terakhir_keluar_at, c.belum_dibaca, c.updated_at,
         IF(p.is_rahasia = 1, NULL, p.nama) AS pasien_nama, IF(p.is_rahasia = 1, NULL, p.no_rm) AS no_rm, u.nama AS petugas_nama,
         (SELECT LEFT(w.isi, 120) FROM wa_pesan w WHERE w.percakapan_id = c.id ORDER BY w.id DESC LIMIT 1) AS pesan_terakhir
    FROM wa_percakapan c LEFT JOIN pasien p ON p.id = c.pasien_id LEFT JOIN pengguna u ON u.id = c.petugas_id`;

const tampil = (r) => ({ ...r, wa_id: samarkan(r.wa_id), dalam_jendela: dalamJendela(r.terakhir_masuk_at) });

waInboxRouter.get('/ringkasan', requirePermission('wa_inbox.lihat', 'wa_inbox.balas'), async (req, res) => {
  const r = await queryOne(
    `SELECT SUM(status = 'MENUNGGU_PETUGAS') AS menunggu, SUM(status = 'DILAYANI_PETUGAS') AS dilayani,
            SUM(status = 'DILAYANI_PETUGAS' AND petugas_id = ?) AS milik_saya, COALESCE(SUM(IF(status <> 'BOT', belum_dibaca, 0)), 0) AS belum_dibaca
       FROM wa_percakapan`,
    [req.user.id],
  );
  return ok(res, { menunggu: Number(r?.menunggu ?? 0), dilayani: Number(r?.dilayani ?? 0), milik_saya: Number(r?.milik_saya ?? 0), belum_dibaca: Number(r?.belum_dibaca ?? 0) });
});

waInboxRouter.get(
  '/percakapan',
  requirePermission('wa_inbox.lihat', 'wa_inbox.balas'),
  validate({ query: z.object({ status: z.enum(['BOT', 'MENUNGGU_PETUGAS', 'DILAYANI_PETUGAS', 'PERLU']).optional(), q: z.string().trim().max(60).optional() }) }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['c.terakhir_masuk_at IS NOT NULL'];
    const params = [];
    if (q.status === 'PERLU') where.push("c.status IN ('MENUNGGU_PETUGAS','DILAYANI_PETUGAS')");
    else if (q.status) {
      where.push('c.status = ?');
      params.push(q.status);
    }
    if (q.q) {
      const d = q.q.replace(/\D/g, '');
      where.push(`(c.nama_profil LIKE ? OR (p.is_rahasia = 0 AND (p.nama LIKE ? OR p.no_rm = ?))${d.length >= 4 ? ' OR c.wa_id LIKE ?' : ''})`);
      const like = `%${q.q.replace(/[\\%_]/g, '\\$&')}%`;
      params.push(like, like, q.q, ...(d.length >= 4 ? [`%${d}`] : []));
    }
    const rows = await query(
      `${SELECT_PC} WHERE ${where.join(' AND ')}
        ORDER BY FIELD(c.status, 'MENUNGGU_PETUGAS', 'DILAYANI_PETUGAS', 'BOT'), c.terakhir_masuk_at DESC LIMIT 100`,
      params,
    );
    return ok(res, rows.map(tampil));
  },
);

async function ambilPc(id) {
  const pc = await queryOne(`${SELECT_PC} WHERE c.id = ?`, [id]);
  if (!pc) throw NotFound('Percakapan');
  return pc;
}

waInboxRouter.get('/percakapan/:id', requirePermission('wa_inbox.lihat', 'wa_inbox.balas'), async (req, res) => {
  const id = paramId(req);
  const pc = await ambilPc(id);
  const pesan = await query(
    `SELECT * FROM (SELECT w.id, w.arah, w.pengirim, w.tipe, w.isi, w.status, w.error, w.created_at, u.nama AS petugas_nama
                      FROM wa_pesan w LEFT JOIN pengguna u ON u.id = w.pengguna_id WHERE w.percakapan_id = ? ORDER BY w.id DESC LIMIT 200) x ORDER BY id`,
    [id],
  );
  if (Number(pc.belum_dibaca) && pc.status !== 'BOT') await query('UPDATE wa_percakapan SET belum_dibaca = 0 WHERE id = ?', [id]);
  await audit(req, { aksi: 'READ', entitas: 'wa_percakapan', entitasId: id, data: { pesan: pesan.length } });
  return ok(res, { ...tampil(pc), pesan });
});

waInboxRouter.post('/percakapan/:id/ambil', requirePermission('wa_inbox.balas'), async (req, res) => {
  const id = paramId(req);
  const pc = await ambilPc(id);
  if (pc.status === 'DILAYANI_PETUGAS' && Number(pc.petugas_id) !== Number(req.user.id)) throw Conflict(`Percakapan sedang dilayani ${pc.petugas_nama ?? 'petugas lain'}`);
  const r = await query(
    "UPDATE wa_percakapan SET status = 'DILAYANI_PETUGAS', petugas_id = ?, langkah = NULL, data = NULL WHERE id = ? AND (status <> 'DILAYANI_PETUGAS' OR petugas_id = ?)",
    [req.user.id, id, req.user.id],
  );
  if (!r.affectedRows) throw Conflict('Percakapan baru saja diambil petugas lain');
  await audit(req, { aksi: 'UPDATE', entitas: 'wa_percakapan', entitasId: id, data: { status: 'DILAYANI_PETUGAS' } });
  return ok(res, tampil(await ambilPc(id)));
});

waInboxRouter.post('/percakapan/:id/balas', requirePermission('wa_inbox.balas'), validate({ body: z.object({ teks: zx.str(4000, 'Pesan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const pc = await ambilPc(id);
  if (pc.status !== 'DILAYANI_PETUGAS' || Number(pc.petugas_id) !== Number(req.user.id)) throw Conflict('Ambil alih percakapan terlebih dahulu sebelum membalas');
  if (!dalamJendela(pc.terakhir_masuk_at)) {
    throw new AppError(409, 'JENDELA_TUTUP', 'Jendela layanan 24 jam sudah tertutup — pesan bebas tidak dapat dikirim. Tunggu pasien mengirim pesan lagi atau gunakan template resmi.');
  }
  const raw = await queryOne('SELECT id, wa_id FROM wa_percakapan WHERE id = ?', [id]);
  const hasil = await kirimKePercakapan(raw, req.body.teks, { pengirim: 'PETUGAS', penggunaId: req.user.id });
  await audit(req, { aksi: 'CREATE', entitas: 'wa_pesan', entitasId: id, data: { balas: true, ok: hasil.ok } });
  if (!hasil.ok) throw new AppError(502, 'KIRIM_GAGAL', `Pesan gagal dikirim: ${hasil.error}`);
  return ok(res, { terkirim: true });
});

waInboxRouter.post('/percakapan/:id/selesai', requirePermission('wa_inbox.balas'), async (req, res) => {
  const id = paramId(req);
  const pc = await ambilPc(id);
  if (pc.status === 'BOT') throw Conflict('Percakapan sudah ditangani chatbot');
  if (pc.status === 'DILAYANI_PETUGAS' && Number(pc.petugas_id) !== Number(req.user.id)) throw Conflict(`Percakapan sedang dilayani ${pc.petugas_nama ?? 'petugas lain'}`);
  await query("UPDATE wa_percakapan SET status = 'BOT', petugas_id = NULL, langkah = NULL, data = NULL, belum_dibaca = 0 WHERE id = ?", [id]);
  if (dalamJendela(pc.terakhir_masuk_at)) {
    const raw = await queryOne('SELECT id, wa_id FROM wa_percakapan WHERE id = ?', [id]);
    await kirimKePercakapan(raw, 'Sesi dengan petugas telah selesai. Terima kasih. Ketik MENU untuk layanan otomatis.', { pengirim: 'PETUGAS', penggunaId: req.user.id });
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'wa_percakapan', entitasId: id, data: { status: 'BOT' } });
  return ok(res, tampil(await ambilPc(id)));
});
