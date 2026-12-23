/**
 * Endpoint antrean:
 *
 * PUBLIK (tanpa login — anjungan & layar TV):
 *   GET  /antrean/publik/layanan                 poli + dokter praktik hari ini + sisa kuota
 *   POST /antrean/publik/ambil                   ambil nomor (ADMISI / POLI)
 *   GET  /antrean/publik/display?jenis=&unit_ids= data layar TV (tanpa nama pasien)
 *
 * PETUGAS (login):
 *   GET  /antrean?jenis=&unit_id=&status=        daftar antrean hari ini
 *   GET  /antrean/:id                            detail (untuk cetak ulang tiket)
 *   POST /antrean                                buat nomor dari loket (mis. pasien tanpa tiket)
 *   POST /antrean/panggil-berikutnya             panggil nomor berikutnya (atomik)
 *   POST /antrean/:id/panggil | panggil-ulang | layani | selesai | lewati | batal
 */
import { maskPribadi } from '../../core/mask.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ok, created, paramId } from '../../core/http.js';
import { zx } from '../../core/crud.js';
import { audit } from '../../core/audit.js';
import { transaction, queryOne } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import * as service from './antrean.service.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';

export const antreanRouter = Router();

// Anjungan publik: batasi 20 tiket / menit per IP (mencegah iseng menekan berulang).
const kioskLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak pengambilan nomor. Tunggu sebentar.' } },
});

const jenisEnum = z.enum(['ADMISI', 'POLI', 'FARMASI', 'KASIR'], { error: 'Jenis antrean tidak valid' });

const ambilPublikSchema = z
  .object({
    jenis: z.enum(['ADMISI', 'POLI'], { error: 'Jenis antrean tidak valid' }),
    unit_id: zx.optId(),
    nakes_id: zx.optId(),
    is_prioritas: zx.bool().default(false),
  })
  .refine((b) => b.jenis === 'ADMISI' || b.unit_id, { path: ['unit_id'], message: 'Pilih poli tujuan' });

const displayQuery = z.object({
  jenis: jenisEnum.default('POLI'),
  // "1,2,3" → [1,2,3]
  unit_ids: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 30) : [])),
});

// ---- PUBLIK -----------------------------------------------------------------
antreanRouter.get('/publik/layanan', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  return ok(res, await service.layananHariIni());
});

antreanRouter.post('/publik/ambil', kioskLimiter, validate({ body: ambilPublikSchema }), async (req, res) => {
  return created(res, await service.ambilPublik(req.body));
});

/**
 * CHECK-IN ANJUNGAN dengan kode booking — pasien yang sudah booking (portal
 * pasien "WB…" atau Mobile JKN) memindai QR / mengetik kodenya di anjungan,
 * lalu langsung mendapat tiket antrean poli (tanpa ke loket pendaftaran).
 * Publik (tanpa login) → dibatasi laju per IP & respons tidak memuat data pribadi.
 */
const checkinSchema = z.object({ kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{5,30}$/, 'Kode booking tidak valid') });
antreanRouter.post('/publik/checkin', kioskLimiter, validate({ body: checkinSchema }), async (req, res) => {
  const kode = req.body.kode;
  let antreanId = null;
  let pesanLoket = null;
  if (/^WB\d/.test(kode)) {
    // Booking dari portal pasien (non-JKN).
    const portal = await import('../portal/portal.service.js');
    const r = await portal.checkin({ kode_booking: kode }, { id: null });
    const row = await queryOne(
      "SELECT a.id FROM antrean a JOIN kunjungan k ON k.id = a.kunjungan_id WHERE k.no_registrasi = ? AND a.jenis = 'POLI' ORDER BY a.id DESC LIMIT 1",
      [r.no_registrasi],
    );
    antreanId = row?.id ?? null;
  } else {
    // Booking Mobile JKN — logika sama dengan WS RS yang dipanggil BPJS.
    const { checkinBookingJkn } = await import('../bpjs/wsrs.routes.js');
    const r = await checkinBookingJkn(kode);
    if (r.error) throw BadRequest(r.error);
    antreanId = r.antrean?.id ?? null;
    if (r.pasienBaru) pesanLoket = 'Pasien baru: silakan ke loket pendaftaran untuk melengkapi data.';
  }
  const t = antreanId
    ? await queryOne(
        `SELECT a.kode, a.created_at, a.is_prioritas, u.nama AS tujuan,
                NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dokter_nama,
                (SELECT COUNT(*) FROM antrean x WHERE x.tanggal = a.tanggal AND x.jenis = a.jenis AND x.unit_id <=> a.unit_id
                   AND x.status = 'MENUNGGU' AND x.nomor < a.nomor) AS menunggu_sebelum
           FROM antrean a LEFT JOIN unit u ON u.id = a.unit_id LEFT JOIN nakes n ON n.id = a.nakes_id WHERE a.id = ?`,
        [antreanId],
      )
    : null;
  return ok(res, { ...(t ?? {}), pesan: pesanLoket });
});

antreanRouter.get('/publik/display', validate({ query: displayQuery }), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return ok(res, await service.dataDisplay(req.validQuery.jenis, req.validQuery.unit_ids));
});

// ---- PETUGAS ----------------------------------------------------------------
antreanRouter.use(requireAuth);

const listQuery = z.object({
  jenis: jenisEnum.optional(),
  unit_id: zx.optId(),
  status: z.enum(['MENUNGGU', 'DIPANGGIL', 'DILAYANI', 'SELESAI', 'LEWAT', 'BATAL']).optional(),
  tanggal: zx.optDate(),
});

antreanRouter.get('/', requirePermission('antrean.lihat'), validate({ query: listQuery }), async (req, res) => {
  return ok(res, maskPribadi(await service.list(req.validQuery), req.user)); // KEAMANAN: samarkan data pribadi
});

antreanRouter.get('/:id', requirePermission('antrean.lihat', 'pendaftaran.lihat'), async (req, res) => {
  return ok(res, await service.getAntrean(paramId(req)));
});

const buatSchema = z.object({
  jenis: jenisEnum,
  unit_id: zx.optId(),
  nakes_id: zx.optId(),
  pasien_id: zx.optId(),
  is_prioritas: zx.bool().default(false),
  abaikan_kuota: zx.bool().default(false),
});

antreanRouter.post('/', requirePermission('antrean.kelola'), validate({ body: buatSchema }), async (req, res) => {
  const b = req.body;
  const a = await transaction((conn) =>
    service.buatAntrean(conn, { jenis: b.jenis, unitId: b.unit_id, nakesId: b.nakes_id, pasienId: b.pasien_id, isPrioritas: b.is_prioritas, abaikanKuota: b.abaikan_kuota, sumber: 'LOKET' }),
  );
  service.broadcast(a);
  await audit(req, { aksi: 'CREATE', entitas: 'antrean', entitasId: a.id, data: { kode: a.kode, jenis: a.jenis } });
  return created(res, a);
});

const berikutnyaSchema = z.object({
  jenis: jenisEnum,
  unit_id: zx.optId(),
  nakes_id: zx.optId(),
  loket: zx.str(20, 'Nama loket wajib diisi'),
});

antreanRouter.post('/panggil-berikutnya', requirePermission('antrean.kelola'), validate({ body: berikutnyaSchema }), async (req, res) => {
  const a = await service.panggilBerikutnya(req.body);
  return ok(res, a); // null = tidak ada antrean menunggu
});

const aksiSchema = z.object({ loket: zx.optStr(20) });

for (const aksi of ['panggil', 'panggil-ulang', 'layani', 'selesai', 'lewati', 'batal']) {
  antreanRouter.post(`/:id/${aksi}`, requirePermission('antrean.kelola'), validate({ body: aksiSchema }), async (req, res) => {
    const a = await service.jalankanAksi(paramId(req), aksi, req.body);
    if (aksi === 'batal') await audit(req, { aksi: 'UPDATE', entitas: 'antrean', entitasId: a.id, data: { status: 'BATAL' } });
    return ok(res, a);
  });
}
