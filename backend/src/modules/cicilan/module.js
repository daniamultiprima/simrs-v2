/**
 * CICILAN / JANJI BAYAR PIUTANG PASIEN (N3-10) — /api/v1/cicilan
 *
 *   GET  /cicilan?status=&lewat=1&q=&page=        daftar rencana
 *   GET  /cicilan/kandidat?q=                      tagihan FINAL bersisa tanpa rencana berjalan
 *   GET  /cicilan/tagihan/:tagihanId               rencana berjalan/terakhir sebuah tagihan (untuk kasir)
 *   GET  /cicilan/aging?per=                       umur piutang per pasien (angsuran & piutang tanpa rencana)
 *   GET  /cicilan/:id                              detail + angsuran + pembayaran setelah rencana dibuat
 *   POST /cicilan                                  ajukan { tagihan_id, alasan, jumlah_angsuran+mulai+interval | angsuran[], jaminan…, penanggung… }
 *   POST /cicilan/:id/setujui  { catatan? }        (cicilan.setujui, bukan pengaju)
 *   POST /cicilan/:id/tolak    { catatan }
 *   POST /cicilan/:id/batal    { alasan }
 *   POST /cicilan/pengingat/jalankan               antrikan pengingat jatuh tempo sekarang (cicilan.setujui)
 * Pembayaran angsuran: kasir biasa (POST /billing/tagihan/:id/bayar) — jurnal & kuitansi tidak berubah.
 * Izin: cicilan.lihat · cicilan.ajukan · cicilan.setujui. Akses tagihan kunjungan mengikuti aturan akses kunjungan.
 */
import { Router } from 'express';
import { z } from 'zod';
import { queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { onEvent } from '../../core/events.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import * as svc from './cicilan.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('cicilan.lihat', 'cicilan.ajukan', 'cicilan.setujui');

// KEAMANAN: rencana bertaut tagihan kunjungan → akses mengikuti kunjungan (pasien rahasia / pembatasan unit).
const kunjunganDariTagihan = async (tagihanId) => (await queryOne('SELECT kunjungan_id FROM tagihan WHERE id = ?', [Number(tagihanId)]))?.kunjungan_id;
const guardRencana = guardKunjungan('id', {
  resolve: async (req) => {
    const r = await queryOne('SELECT tagihan_id FROM cicilan_rencana WHERE id = ?', [Number(req.params.id)]);
    return r ? kunjunganDariTagihan(r.tagihan_id) : null;
  },
});
const guardTagihanParam = guardKunjungan('tagihanId', { resolve: (req) => kunjunganDariTagihan(req.params.tagihanId) });
const guardTagihanBody = guardKunjungan('tagihan_id', { resolve: (req) => kunjunganDariTagihan(req.body?.tagihan_id) });

router.get('/', LIHAT, async (req, res) => {
  const { rows, meta } = await svc.daftar(req.query);
  return ok(res, rows, meta);
});

router.get('/kandidat', requirePermission('cicilan.ajukan'), async (req, res) => ok(res, await svc.kandidat(typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '')));

router.get('/aging', LIHAT, async (req, res) => {
  const per = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.per ?? '')) ? String(req.query.per) : formatDate();
  return ok(res, await svc.agingPasien(per));
});

router.get('/tagihan/:tagihanId', requirePermission('cicilan.lihat', 'cicilan.ajukan', 'cicilan.setujui', 'kasir.lihat'), guardTagihanParam, async (req, res) => {
  const id = paramId(req, 'tagihanId');
  const r = await queryOne("SELECT id FROM cicilan_rencana WHERE tagihan_id = ? ORDER BY status IN ('DIAJUKAN','AKTIF') DESC, id DESC LIMIT 1", [id]);
  return ok(res, r ? await svc.detail(r.id) : null);
});

router.post('/pengingat/jalankan', requirePermission('cicilan.setujui'), async (req, res) => {
  const hasil = await svc.prosesPengingat();
  await audit(req, { aksi: 'UPDATE', entitas: 'cicilan_pengingat', data: hasil });
  return ok(res, hasil);
});

router.get('/:id', LIHAT, guardRencana, async (req, res) => ok(res, await svc.detail(paramId(req))));

const opsiStr = (n) => zx.optStr(n);
const ajukanSchema = z
  .object({
    tagihan_id: zx.id('Tagihan wajib dipilih'),
    alasan: zx.str(255, 'Alasan mengangsur wajib diisi'),
    jumlah_angsuran: zx.optNum(z.number().int('Bilangan bulat').min(1, 'Minimal 1').max(36, 'Maksimal 36')),
    mulai: zx.date().optional(),
    interval: z.enum(['BULANAN', 'DUA_MINGGUAN', 'MINGGUAN']).default('BULANAN'),
    angsuran: z.array(z.object({ jatuh_tempo: zx.date(), nominal: zx.num(z.number().int('Rupiah bulat').positive('Harus > 0')) }).strict()).min(1).max(36).optional(),
    jaminan_jenis: z.enum(['TIDAK_ADA', 'KTP', 'KK', 'BPKB', 'SERTIFIKAT', 'SURAT_PERNYATAAN', 'LAINNYA']).default('TIDAK_ADA'),
    jaminan_keterangan: opsiStr(255),
    penanggung_nama: opsiStr(150),
    penanggung_hubungan: opsiStr(60),
    penanggung_hp: zs.telepon(), // E.164 (spasi/tanda hubung diterima, dinormalisasi)
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!b.angsuran?.length && !b.jumlah_angsuran) ctx.addIssue({ code: 'custom', path: ['jumlah_angsuran'], message: 'Isi jumlah angsuran atau susun jadwal' });
    if (b.jaminan_jenis !== 'TIDAK_ADA' && !b.jaminan_keterangan) ctx.addIssue({ code: 'custom', path: ['jaminan_keterangan'], message: 'Keterangan jaminan wajib diisi (mis. nomor BPKB)' });
  });

router.post('/', requirePermission('cicilan.ajukan'), validate({ body: ajukanSchema }), guardTagihanBody, async (req, res) => {
  const hasil = await svc.ajukan(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'cicilan_rencana', entitasId: hasil.id, data: { ...req.body, total: hasil.total } });
  return created(res, await svc.detail(hasil.id));
});

const catatanSchema = z.object({ catatan: zx.optStr(255) }).strict();
router.post('/:id/setujui', requirePermission('cicilan.setujui'), guardRencana, validate({ body: catatanSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await svc.putuskan(id, { setuju: true, catatan: req.body.catatan }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'cicilan_rencana', entitasId: id, data: { status: 'AKTIF', catatan: req.body.catatan } });
  return ok(res, r);
});

router.post('/:id/tolak', requirePermission('cicilan.setujui'), guardRencana, validate({ body: z.object({ catatan: zx.str(255, 'Alasan penolakan wajib diisi') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const r = await svc.putuskan(id, { setuju: false, catatan: req.body.catatan }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'cicilan_rencana', entitasId: id, data: { status: 'DITOLAK', catatan: req.body.catatan } });
  return ok(res, r);
});

router.post('/:id/batal', requirePermission('cicilan.ajukan', 'cicilan.setujui'), guardRencana, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }), async (req, res) => {
  const id = paramId(req);
  const r = await svc.batal(id, req.body.alasan, req.user);
  await audit(req, { aksi: 'DELETE', entitas: 'cicilan_rencana', entitasId: id, data: req.body });
  return ok(res, r);
});

// ---- Sinkron alokasi angsuran setelah pembayaran kasir (setelah commit) ----
const sinkronAman = (tagihanId) =>
  svc.sinkron(tagihanId).catch((e) => {
    if (e.code !== 'ER_NO_SUCH_TABLE') console.error(`[cicilan] sinkron tagihan #${tagihanId} gagal:`, e.message);
  });
onEvent('pembayaran.dibuat', ({ tagihanId }) => tagihanId && sinkronAman(tagihanId));
onEvent('pembayaran.batal', ({ tagihanId }) => tagihanId && sinkronAman(tagihanId));

// ---- Pengingat jatuh tempo: tiap jam, hanya 07.00–20.00 (tidak mengirim pesan malam hari) ----
if (process.env.NODE_ENV !== 'test') {
  jadwalkanPekerja('cicilan-pengingat', 60 * 60_000, async () => {
    const jam = new Date().getHours();
    if (jam < 7 || jam >= 20) return;
    try {
      await svc.prosesPengingat();
    } catch (e) {
      if (e.code !== 'ER_NO_SUCH_TABLE') throw e;
    }
  });
}

export default { prefix: '/cicilan', router };
