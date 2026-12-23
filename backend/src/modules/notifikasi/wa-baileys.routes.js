/**
 * WHATSAPP SCAN QR (Baileys) — KONSOL SUPER ADMIN  →  /api/v1/notifikasi/wa-baileys/...
 *
 *   GET  /wa-baileys/status       status koneksi + QR mentah (selama MENUNGGU_SCAN)
 *   POST /wa-baileys/hubungkan    mulai koneksi → QR (menunggu ≤ 8 dtk sampai QR/terhubung)
 *   POST /wa-baileys/putuskan     logout perangkat tertaut + hapus sesi (wajib pindai ulang)
 *   POST /wa-baileys/uji {tujuan} kirim pesan uji lewat nomor tertaut
 *
 * Izin: sistem.kelola atau sistem.integrasi (sama dengan kartu Konsol → Integrasi). Semua aksi tercatat
 * di audit log (nomor tujuan tersamar). QR tidak dicatat.
 */
import { Router } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, BadRequest } from '../../core/errors.js';
import { getIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { samarkan } from './notifikasi.service.js';
import * as wa from './wa-baileys.js';

export const waBaileysRouter = Router();
waBaileysRouter.use(requirePermission('sistem.kelola', 'sistem.integrasi'));

waBaileysRouter.get('/status', async (_req, res) => {
  const cfg = await getIntegrasi(wa.KODE_BAILEYS);
  return ok(res, { ...wa.status(), aktif: cfg.aktif });
});

waBaileysRouter.post('/hubungkan', async (req, res) => {
  if (!wa.diizinkanInstans()) throw new AppError(409, 'WA_BAILEYS_NONAKTIF', 'WhatsApp scan QR dimatikan di server ini (env WA_BAILEYS=0).');
  await wa.start();
  const s = await wa.tungguStatus(['MENUNGGU_SCAN', 'TERHUBUNG', 'TERPUTUS']);
  await audit(req, { aksi: 'UPDATE', entitas: 'wa_baileys', entitasId: wa.KODE_BAILEYS, data: { aksi: 'hubungkan', status: s.status } });
  const cfg = await getIntegrasi(wa.KODE_BAILEYS);
  return ok(res, { ...s, aktif: cfg.aktif });
});

waBaileysRouter.post('/putuskan', async (req, res) => {
  const sebelum = wa.status();
  const s = await wa.logout();
  await audit(req, { aksi: 'UPDATE', entitas: 'wa_baileys', entitasId: wa.KODE_BAILEYS, data: { aksi: 'putuskan', nomor: sebelum.nomor } });
  const cfg = await getIntegrasi(wa.KODE_BAILEYS);
  return ok(res, { ...s, aktif: cfg.aktif });
});

const ujiSchema = z.object({
  tujuan: z.string().trim().min(5).max(30),
  isi: z.string().trim().min(1).max(1000).optional(),
});
waBaileysRouter.post('/uji', validate({ body: ujiSchema }), async (req, res) => {
  const { tujuan, isi } = req.body;
  if (!wa.jidDariTelepon(tujuan)) throw BadRequest('Nomor WhatsApp tidak valid (contoh 0812-3456-7890, atau +60 12-345 6789 untuk luar negeri)');
  const cfg = await getIntegrasi(wa.KODE_BAILEYS);
  const started = Date.now();
  let hasil;
  try {
    const r = await wa.kirimTeks(tujuan, isi ?? 'Pesan uji dari SIMRS: WhatsApp (scan QR) terhubung dan dapat mengirim pesan.', cfg);
    hasil = { ok: true, pesan: 'Pesan uji terkirim', msg_id: r.msgId };
  } catch (err) {
    hasil = { ok: false, pesan: err.message };
  }
  await audit(req, { aksi: 'CREATE', entitas: 'notifikasi_uji', entitasId: wa.KODE_BAILEYS, data: { kanal: 'WA', provider: wa.PROVIDER_BAILEYS, tujuan: samarkan(tujuan), ok: hasil.ok } });
  return ok(res, { ...hasil, durasi_ms: Date.now() - started });
});
