/**
 * Endpoint KASIR / BILLING  →  /api/v1/billing
 *
 *   GET   /tagihan                       daftar tagihan (status, tanggal, cari, penjamin, jenis)
 *   GET   /tagihan/:id                   detail + item per kelompok + pembayaran
 *   GET   /kunjungan/:kid                tagihan sebuah kunjungan (dibuat jika belum ada)
 *   PATCH /tagihan/:id/diskon            { diskon, alasan }
 *   PATCH /tagihan/:id/penjamin          { ditanggung }
 *   POST  /tagihan/:id/final             kunci item, siap dibayar
 *   POST  /tagihan/:id/buka              { alasan } buka kembali (jika belum ada pembayaran)
 *   POST  /tagihan/:id/lunaskan-penjamin lunaskan jika sisa 0 (ditanggung penuh)
 *   POST  /tagihan/:id/bayar             { metode, jumlah, uang_diterima?, referensi? }
 *   GET   /pembayaran/:id                data kwitansi
 *   POST  /pembayaran/:id/batal          { alasan }
 *   GET   /rekap-kasir?tanggal=&kasir_id=  rekap kasir harian
 *   ---- Shift kasir (shift.routes.js) → /shift/... buka, tutup (hitung fisik), setor ----
 *   POST  /tagihan/:id/item              { layanan_id, qty, alasan } item manual (kasir.item, hanya TERBUKA)
 *   DELETE /tagihan/:id/item/:itemId     { alasan } hapus item manual
 *   POST  /tagihan/:id/final             { kontrak?: 'TERAPKAN'|'MANUAL', alasan?, abaikan_jkn_tertunda?, alasan_jkn_tertunda? } — lihat finalkan()
 *   GET   /tagihan/:id/porsi-penjamin    multi-penjamin: urutan, simulasi pembagian, porsi tersimpan
 *   POST  /tagihan/:id/porsi-penjamin/hitung-ulang  terapkan ulang pembagian (TERBUKA/FINAL)
 *   ---- Deposit / uang muka pasien (deposit.service.js) ----
 *   GET   /deposit?status=&jenis=&tanggal=&q=   daftar transaksi
 *   GET   /deposit/pasien/:pid           saldo + riwayat
 *   GET   /deposit/:id                   data bukti (cetak)
 *   POST  /deposit                       { pasien_id, kunjungan_id?, metode, jumlah, referensi?, keterangan? }
 *   POST  /deposit/refund                { pasien_id, metode, jumlah, referensi?, alasan } → MENUNGGU persetujuan
 *   POST  /deposit/:id/setujui           { referensi? } (kasir.deposit_setuju, bukan pengaju)
 *   POST  /deposit/:id/tolak             { alasan }
 *   POST  /deposit/:id/batal             { alasan }
 */
import { idempotent } from '../../middlewares/idempotency.js';
import { queryOne as qOne } from '../../db/pool.js';
import { guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { z } from 'zod';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import * as service from './billing.service.js';
import * as deposit from './deposit.service.js';
import { simulasiUntukKasir } from './porsi-penjamin.js';
import { Forbidden } from '../../core/errors.js';
import { pasangMonitorJkn } from './jkn-monitor.js';
import { shiftRouter } from './shift.routes.js';

// Monitoring biaya JKN berjalan: item tagihan berubah → ambang 75/90/100% → notifikasi DPJP/MPP/kepala ruang.
pasangMonitorJkn();

export const billingRouter = Router();
billingRouter.use(requireAuth);
// Shift kasir: buka/tutup/setor (shift.routes.js).
billingRouter.use('/shift', shiftRouter);

const alasanSchema = z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255) });
// null/"" DITOLAK (bukan 0): diskon/jumlah bayar tidak boleh ter-nol-kan diam-diam oleh isian tidak valid.
const angkaUang = z.number().min(0, 'Tidak boleh negatif').max(999_999_999_999);
const uang = zx.num(angkaUang, 'Nominal wajib diisi');

billingRouter.get('/tagihan', requirePermission('kasir.lihat'), async (req, res) => {
  const { rows, meta } = await service.list(req.query);
  return ok(res, rows, meta);
});

// KEAMANAN: tagihan kunjungan mengikuti akses kunjungannya.
const guardTagihan = guardKunjungan('id', {
  resolve: async (req) => (await qOne('SELECT kunjungan_id FROM tagihan WHERE id = ?', [Number(req.params.id)]))?.kunjungan_id,
});
billingRouter.get('/tagihan/:id', requirePermission('kasir.lihat', 'rme.lihat'), guardTagihan, async (req, res) => ok(res, await service.detail(paramId(req))));

billingRouter.get('/kunjungan/:kid', requirePermission('kasir.lihat', 'rme.lihat'), guardKunjungan('kid'), async (req, res) => ok(res, await service.detailByKunjungan(paramId(req, 'kid'))));

billingRouter.patch(
  '/tagihan/:id/diskon',
  requirePermission('kasir.final'),
  validate({ body: z.object({ diskon: uang, alasan: z.string().trim().max(255).optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const p = await service.ajukanDiskonBilaPerlu(id, req.body.diskon, req.body.alasan, req.user.id);
    if (p) {
      await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: p.pengajuan_id, data: { jenis: 'DISKON_KASIR', tagihan_id: id, diskon: req.body.diskon, alasan: req.body.alasan } });
      return res.status(202).json({ success: true, data: { ...(await service.detail(id)), persetujuan: p } });
    }
    await service.setDiskon(id, req.body.diskon);
    await audit(req, { aksi: 'UPDATE', entitas: 'tagihan', entitasId: id, data: { diskon: req.body.diskon, alasan: req.body.alasan } });
    return ok(res, await service.detail(id));
  },
);

billingRouter.patch('/tagihan/:id/penjamin', requirePermission('kasir.final'), validate({ body: z.object({ ditanggung: uang }) }), async (req, res) => {
  const id = paramId(req);
  await service.setDitanggung(id, req.body.ditanggung);
  await audit(req, { aksi: 'UPDATE', entitas: 'tagihan', entitasId: id, data: { ditanggung: req.body.ditanggung } });
  return ok(res, await service.detail(id));
});

const finalSchema = z
  .object({
    kontrak: z.enum(['TERAPKAN', 'MANUAL']).optional(),
    alasan: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(255).optional()),
    // Peserta JKN nonaktif sementara (SE 539/2026): kasir tetap memfinalkan dengan alasan (diaudit).
    abaikan_jkn_tertunda: zx.bool().optional(),
    alasan_jkn_tertunda: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(255).optional()),
  })
  .default({});
billingRouter.post('/tagihan/:id/final', requirePermission('kasir.final'), validate({ body: finalSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await service.finalkan(id, req.user.id, req.body ?? {});
  await audit(req, {
    aksi: 'UPDATE',
    entitas: 'tagihan',
    entitasId: id,
    data: {
      status: 'FINAL',
      kontrak: hasil.kontrak,
      ...(hasil.kontrak === 'MANUAL' ? { kontrak_dilewati_alasan: req.body.alasan } : {}),
      ...(req.body?.abaikan_jkn_tertunda ? { jkn_tertunda_diabaikan: req.body.alasan_jkn_tertunda } : {}),
    },
  });
  return ok(res, await service.detail(id));
});

// ---- Multi-penjamin (COB) -------------------------------------------------------
billingRouter.get('/tagihan/:id/porsi-penjamin', requirePermission('kasir.lihat', 'penjaminan.lihat'), guardTagihan, async (req, res) =>
  ok(res, await simulasiUntukKasir(paramId(req))),
);
billingRouter.post('/tagihan/:id/porsi-penjamin/hitung-ulang', requirePermission('kasir.final'), guardTagihan, async (req, res) => {
  const id = paramId(req);
  const r = await service.hitungUlangPorsi(id, req.user.id);
  await audit(req, {
    aksi: 'UPDATE',
    entitas: 'tagihan',
    entitasId: id,
    data: { porsi_penjamin: r.hasil.porsi.map((p) => ({ penjamin_id: p.penjamin_id, nominal: p.nominal, risk_sharing: p.risk_sharing })), ditanggung: r.hasil.ditanggung },
  });
  return ok(res, await service.detail(id));
});

// ---- Item manual (kasir.item) -------------------------------------------------
const itemSchema = z.object({
  layanan_id: zx.id('Pilih layanan / tarif'),
  qty: z.coerce.number({ error: 'Jumlah wajib diisi' }).positive('Jumlah harus lebih dari 0').max(1000, 'Jumlah maksimal 1.000'),
  alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255),
});
// Pilihan layanan + tarif yang BERLAKU untuk kelas kunjungan tagihan ini (harga tidak bisa diketik bebas).
billingRouter.get('/tagihan/:id/layanan-options', requirePermission('kasir.item'), guardTagihan, async (req, res) =>
  ok(res, await service.opsiLayananItem(paramId(req), String(req.query.q ?? ''), String(req.query.kategori ?? ''))),
);
billingRouter.post('/tagihan/:id/item', requirePermission('kasir.item'), guardTagihan, validate({ body: itemSchema }), async (req, res) => {
  const id = paramId(req);
  const r = await service.tambahItemManual(id, req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'tagihan_item', entitasId: r.itemId, data: { tagihan_id: id, layanan_id: req.body.layanan_id, layanan: r.layanan, qty: r.qty, harga: r.harga, alasan: req.body.alasan } });
  return ok(res, await service.detail(id));
});
billingRouter.delete('/tagihan/:id/item/:itemId', requirePermission('kasir.item'), guardTagihan, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const itemId = paramId(req, 'itemId');
  const r = await service.hapusItemManual(id, itemId, req.body.alasan);
  await audit(req, { aksi: 'DELETE', entitas: 'tagihan_item', entitasId: itemId, data: { tagihan_id: id, ...r, alasan: req.body.alasan } });
  return ok(res, await service.detail(id));
});

billingRouter.post('/tagihan/:id/buka', requirePermission('kasir.final'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await service.bukaKembali(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'tagihan', entitasId: id, data: { status: 'TERBUKA', alasan: req.body.alasan } });
  return ok(res, await service.detail(id));
});

billingRouter.post('/tagihan/:id/lunaskan-penjamin', requirePermission('kasir.bayar'), async (req, res) => {
  const id = paramId(req);
  await service.lunaskanPenjamin(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'tagihan', entitasId: id, data: { status: 'LUNAS', via: 'penjamin' } });
  return ok(res, await service.detail(id));
});

billingRouter.post(
  '/tagihan/:id/bayar',
  requirePermission('kasir.bayar'),
  idempotent(), // KEAMANAN: header Idempotency-Key mencegah pembayaran tercatat dobel saat kirim ulang
  validate({
    body: z.object({
      metode: z.enum(['TUNAI', 'DEBIT', 'KREDIT', 'TRANSFER', 'QRIS', 'DEPOSIT'], { error: 'Pilih metode pembayaran' }),
      jumlah: uang,
      uang_diterima: zx.optNum(angkaUang),
      referensi: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(60).optional()),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const result = await service.bayar(id, req.body, req.user.id);
    await audit(req, { aksi: 'CREATE', entitas: 'pembayaran', entitasId: result.pembayaran_id, data: { tagihan_id: id, metode: req.body.metode, jumlah: req.body.jumlah } });
    return ok(res, result);
  },
);

billingRouter.get('/pembayaran/:id', requirePermission('kasir.lihat'), async (req, res) => ok(res, await service.getPembayaran(paramId(req))));

billingRouter.post('/pembayaran/:id/batal', requirePermission('kasir.batal'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const result = await service.batalPembayaran(id, req.body.alasan, req.user);
  await audit(req, { aksi: 'DELETE', entitas: 'pembayaran', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, result);
});

billingRouter.get('/rekap-kasir', requirePermission('kasir.lihat'), async (req, res) => ok(res, await service.rekapKasir(req.query)));

// -----------------------------------------------------------------------------
// DEPOSIT / UANG MUKA PASIEN
// -----------------------------------------------------------------------------
const optRef = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().trim().max(60).optional());
const nominalDeposit = z.coerce.number({ error: 'Jumlah wajib diisi' }).positive('Jumlah harus lebih dari 0').max(999_999_999_999, 'Jumlah terlalu besar');

billingRouter.get('/deposit', requirePermission('kasir.lihat', 'kasir.deposit_setuju'), async (req, res) => ok(res, await deposit.listDeposit(req.query)));
billingRouter.get('/deposit/pasien/:pid', requirePermission('kasir.lihat', 'kasir.deposit_setuju', 'rawat_inap.lihat'), async (req, res) =>
  ok(res, await deposit.depositPasien(paramId(req, 'pid'))),
);
billingRouter.get('/deposit/:id', requirePermission('kasir.lihat', 'kasir.deposit_setuju'), async (req, res) => ok(res, await deposit.getDeposit(paramId(req))));

billingRouter.post(
  '/deposit',
  requirePermission('kasir.deposit'),
  idempotent(),
  validate({
    body: z.object({
      pasien_id: zx.id('Pilih pasien'),
      kunjungan_id: zx.optId(),
      metode: z.enum(['TUNAI', 'TRANSFER', 'QRIS'], { error: 'Pilih metode' }),
      jumlah: nominalDeposit,
      referensi: optRef,
      keterangan: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(255).optional()),
    }),
  }),
  async (req, res) => {
    const d = await deposit.terimaDeposit(req.body, req.user.id);
    await audit(req, { aksi: 'CREATE', entitas: 'deposit_pasien', entitasId: d.id, data: { jenis: 'TERIMA', pasien_id: d.pasien_id, metode: d.metode, jumlah: d.jumlah } });
    return ok(res, d);
  },
);

billingRouter.post(
  '/deposit/refund',
  requirePermission('kasir.deposit'),
  idempotent(),
  validate({
    body: z.object({
      pasien_id: zx.id('Pilih pasien'),
      metode: z.enum(['TUNAI', 'TRANSFER'], { error: 'Pilih metode pengembalian' }),
      jumlah: nominalDeposit,
      referensi: optRef,
      alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255),
    }),
  }),
  async (req, res) => {
    const d = await deposit.ajukanRefund(req.body, req.user.id);
    await audit(req, { aksi: 'CREATE', entitas: 'deposit_pasien', entitasId: d.id, data: { jenis: 'REFUND', status: 'MENUNGGU', pasien_id: d.pasien_id, jumlah: d.jumlah, alasan: req.body.alasan } });
    return ok(res, d);
  },
);

billingRouter.post('/deposit/:id/setujui', requirePermission('kasir.deposit_setuju'), validate({ body: z.object({ referensi: optRef }).default({}) }), async (req, res) => {
  const id = paramId(req);
  const d = await deposit.putuskanRefund(id, { setuju: true, referensi: req.body?.referensi }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'deposit_pasien', entitasId: id, data: { status: 'SAH', disetujui: true } });
  return ok(res, d);
});

billingRouter.post('/deposit/:id/tolak', requirePermission('kasir.deposit_setuju'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const d = await deposit.putuskanRefund(id, { setuju: false, alasan: req.body.alasan }, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'deposit_pasien', entitasId: id, data: { status: 'DITOLAK', alasan: req.body.alasan } });
  return ok(res, d);
});

billingRouter.post('/deposit/:id/batal', requirePermission('kasir.deposit', 'kasir.batal'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await qOne('SELECT jenis FROM deposit_pasien WHERE id = ?', [id]);
  // Penerimaan deposit (uang sudah masuk) hanya dibatalkan pemegang izin pembatalan kasir.
  if (row?.jenis === 'TERIMA' && !req.user.izin.includes('*') && !req.user.izin.includes('kasir.batal')) {
    throw Forbidden('Pembatalan penerimaan deposit memerlukan izin pembatalan kasir (kasir.batal)');
  }
  const d = await deposit.batalDeposit(id, req.body.alasan, req.user);
  await audit(req, { aksi: 'DELETE', entitas: 'deposit_pasien', entitasId: id, data: { alasan: req.body.alasan, jenis: d.jenis } });
  return ok(res, d);
});
