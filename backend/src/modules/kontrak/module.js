/**
 * KONTRAK PENJAMIN & HARGA — /api/v1/kontrak
 *
 *   GET    /kontrak                          daftar kontrak
 *   POST   /kontrak                          buat kontrak (header)
 *   GET    /kontrak/:id                      detail + aturan
 *   PATCH  /kontrak/:id                      ubah header
 *   DELETE /kontrak/:id                      hapus (soft) — hanya jika belum dipakai tagihan
 *   PUT    /kontrak/:id/aturan               simpan diskon, eksklusi, tingkat sekaligus
 *   GET    /kontrak/:id/peserta  POST /kontrak/:id/peserta  DELETE /kontrak/:id/peserta/:pid
 *   GET    /kontrak/cek-jaminan?pasien_id=&penjamin_id=&tanggal=
 *   GET    /kontrak/hitung/:tagihanId        simulasi kontrak pada tagihan (kasir)
 *   POST   /kontrak/terapkan/:tagihanId      terapkan ulang kontrak pada tagihan TERBUKA/FINAL
 *
 *   GET/POST /kontrak/invoice ...             tagihan kolektif ke penjamin
 *   GET/PUT/DELETE /kontrak/harga-obat ...    harga obat per jenis penjamin
 *   GET/PUT /kontrak/plafon-jkn               estimasi plafon JKN untuk monitoring
 *   GET    /kontrak/monitoring-jkn[/:kunjunganId]
 *   GET    /kontrak/obat-kronis  POST /kontrak/obat-kronis/status
 *
 *   /kontrak/penjaminan/...                   JKN tertunda, kasus KLL/kecelakaan kerja, plafon bawaan
 *                                             multi-penjamin, klaim alat bantu (penjaminan.routes.js)
 *
 * Risk sharing asuransi (POJK 36/2025): kolom rs_* pada kontrak & tingkat (produk).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { idempotent } from '../../middlewares/idempotency.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import * as svc from './kontrak.service.js';
import * as inv from './invoice.service.js';
import { assertNilaiBolehBerubah, jurnalUlangBilaFinal } from '../billing/billing.service.js';
import { penjaminanRouter } from './penjaminan.routes.js';

const rp = (n) => Math.round(Number(n ?? 0));

// Surat jaminan (GL), salinan kontrak, dsb.
registerLampiranEntitas('kontrak', { lihat: ['penjamin.lihat', 'penjamin.kontrak'], tulis: ['penjamin.kontrak'], tipe: ['image', 'pdf'] });

const router = Router();
router.use(requireAuth);

const LIHAT = ['penjamin.lihat', 'penjamin.kontrak', 'penjamin.invoice'];
const SUMBER = ['SEMUA', 'ADMINISTRASI', 'TINDAKAN', 'LAB', 'RADIOLOGI', 'OBAT', 'KAMAR', 'LAINNYA'];
const optMoney = () => zx.optNum(z.number().min(0).max(999_999_999_999));

// =============================================================================
// KONTRAK
// =============================================================================
const kontrakSchema = z
  .object({
    penjamin_id: zx.id('Penjamin wajib dipilih'),
    no_kontrak: zx.str(60, 'No. kontrak wajib diisi'),
    nama: zx.str(150, 'Nama kontrak wajib diisi'),
    berlaku_mulai: zx.date(),
    berlaku_sampai: zx.date(),
    jenis_tagihan: z.enum(['KOLEKTIF', 'PER_KUNJUNGAN']).default('KOLEKTIF'),
    termin_hari: zx.num(z.number().int().min(0).max(365)).default(30),
    kelas_hak_id: zx.optId(),
    wajib_jaminan: zx.bool().default(false),
    hanya_peserta: zx.bool().default(false),
    plafon_kunjungan: optMoney(),
    plafon_tahunan: optMoney(),
    // Risk sharing peserta (POJK 36/2025) — bawaan nonaktif; nilai bawaan 5%, maks Rp300 rb RJ / Rp3 jt RI.
    rs_aktif: zx.bool().default(false),
    rs_persen: zx.numOr(5, z.number().min(0, 'Minimal 0%').max(100, 'Maksimal 100%')),
    rs_maks_rj: zx.optNum(z.number().min(0).max(999_999_999_999)).default(300000),
    rs_maks_ri: zx.optNum(z.number().min(0).max(999_999_999_999)).default(3000000),
    rs_berlaku_mulai: zx.date().default('2026-03-22'),
    catatan: zx.optStr(500),
    aktif: zx.bool().default(true),
  });

const SELECT_KONTRAK = `
  SELECT k.*, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, kl.nama AS kelas_hak_nama,
         (SELECT COUNT(*) FROM kontrak_peserta kp WHERE kp.kontrak_id = k.id AND kp.aktif = 1) AS jumlah_peserta,
         (k.aktif = 1 AND CURDATE() BETWEEN k.berlaku_mulai AND k.berlaku_sampai) AS sedang_berlaku
    FROM kontrak_penjamin k JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN kelas kl ON kl.id = k.kelas_hak_id`;

router.get('/', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { nama: 'k.nama', berlaku: 'k.berlaku_sampai' }, defaultSort: 'k.id', defaultDir: 'DESC' });
  const where = ['k.deleted_at IS NULL'];
  const params = [];
  if (paging.search) {
    where.push('(k.nama LIKE ? OR k.no_kontrak LIKE ? OR pj.nama LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  if (req.query.penjamin_id) {
    where.push('k.penjamin_id = ?');
    params.push(Number(req.query.penjamin_id));
  }
  if (req.query.status === 'berlaku') where.push('k.aktif = 1 AND CURDATE() BETWEEN k.berlaku_mulai AND k.berlaku_sampai');
  if (req.query.status === 'habis') where.push('k.berlaku_sampai < CURDATE()');
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT_KONTRAK} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM kontrak_penjamin k JOIN penjamin pj ON pj.id = k.penjamin_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

async function assertPenjaminBerkontrak(penjaminId) {
  const pj = await queryOne('SELECT jenis FROM penjamin WHERE id = ? AND deleted_at IS NULL', [penjaminId]);
  if (!pj) throw NotFound('Penjamin');
  if (!svc.JENIS_BERKONTRAK.includes(pj.jenis)) throw BadRequest('Kontrak hanya untuk penjamin jenis asuransi, perusahaan, atau jaminan lain');
}

const insertCols = ['penjamin_id', 'no_kontrak', 'nama', 'berlaku_mulai', 'berlaku_sampai', 'jenis_tagihan', 'termin_hari', 'kelas_hak_id', 'wajib_jaminan', 'hanya_peserta', 'plafon_kunjungan', 'plafon_tahunan',
  'rs_aktif', 'rs_persen', 'rs_maks_rj', 'rs_maks_ri', 'rs_berlaku_mulai', 'catatan', 'aktif'];
const toDb = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v ?? null);

router.post('/', requirePermission('penjamin.kontrak'), validate({ body: kontrakSchema }), async (req, res) => {
  const b = req.body;
  if (b.berlaku_sampai < b.berlaku_mulai) throw BadRequest('Tanggal berakhir harus setelah tanggal mulai');
  await assertPenjaminBerkontrak(b.penjamin_id);
  const r = await query(
    `INSERT INTO kontrak_penjamin (${insertCols.join(', ')}, created_by) VALUES (${insertCols.map(() => '?').join(', ')}, ?)`,
    [...insertCols.map((c) => toDb(b[c])), req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'kontrak_penjamin', entitasId: r.insertId, data: b });
  return created(res, await svc.getKontrakLengkap(r.insertId));
});

router.get('/cek-jaminan', requirePermission(...LIHAT, 'pendaftaran.lihat', 'kasir.lihat'), async (req, res) => {
  const pasienId = Number(req.query.pasien_id);
  const penjaminId = Number(req.query.penjamin_id);
  if (!pasienId || !penjaminId) throw BadRequest('pasien_id & penjamin_id wajib');
  const tanggal = typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal) ? req.query.tanggal : undefined;
  return ok(res, await svc.cekJaminan({ pasienId, penjaminId, tanggal }));
});

router.get('/hitung/:tagihanId', requirePermission(...LIHAT, 'kasir.lihat'), async (req, res) => {
  const sim = await svc.simulasiKontrak(undefined, paramId(req, 'tagihanId'));
  if (!sim) return ok(res, null);
  const terapan = await queryOne('SELECT * FROM tagihan_kontrak WHERE tagihan_id = ?', [paramId(req, 'tagihanId')]);
  return ok(res, {
    kontrak: { id: sim.kontrak.id, no_kontrak: sim.kontrak.no_kontrak, nama: sim.kontrak.nama, wajib_jaminan: Boolean(sim.kontrak.wajib_jaminan) },
    peserta: sim.peserta ? { no_peserta: sim.peserta.no_peserta, hubungan: sim.peserta.hubungan } : null,
    tingkat: sim.tingkat ? { kode: sim.tingkat.kode, nama: sim.tingkat.nama } : null,
    alasan: sim.alasan ?? null,
    hasil: sim.hasil,
    sudah_diterapkan: Boolean(terapan),
  });
});

router.post('/terapkan/:tagihanId', requirePermission('kasir.final'), async (req, res) => {
  const id = paramId(req, 'tagihanId');
  const hasil = await transaction(async (conn) => {
    const t = await queryOne('SELECT status FROM tagihan WHERE id = ? FOR UPDATE', [id], conn);
    if (!t) throw NotFound('Tagihan');
    if (!['TERBUKA', 'FINAL'].includes(t.status)) throw Conflict('Kontrak hanya bisa diterapkan pada tagihan yang belum lunas');
    const tk = await queryOne('SELECT kunjungan_id FROM tagihan WHERE id = ?', [id], conn);
    if (await svc.kunjunganMultiPenjamin(conn, tk.kunjungan_id)) throw Conflict('Kunjungan memakai multi-penjamin — gunakan "Hitung ulang porsi" di kasir (kontrak tiap penjamin ikut dihitung).');
    await assertNilaiBolehBerubah(conn, id);
    const h = await svc.terapkanKontrakJikaAda(conn, id);
    if (!h) throw BadRequest('Tagihan ini tidak memakai kontrak penjamin');
    if (rp(h.diskon) + rp(h.ditanggung) > rp(h.total)) throw Conflict('Diskon + tanggungan melebihi total tagihan. Periksa kembali.');
    return { ...h, status: t.status };
  });
  // Tagihan FINAL yang nilainya berubah → jurnal pendapatan & piutang disusun ulang.
  jurnalUlangBilaFinal(id, hasil.status);
  await audit(req, { aksi: 'UPDATE', entitas: 'tagihan', entitasId: id, data: { kontrak: { diskon: hasil.diskon, ditanggung: hasil.ditanggung } } });
  return ok(res, hasil);
});

// =============================================================================
// INVOICE KOLEKTIF
// =============================================================================
const generateSchema = z.object({ penjamin_id: zx.id(), dari: zx.date(), sampai: zx.date(), kontrak_id: zx.optId(), catatan: zx.optStr(255) });
const bayarSchema = z.object({
  tanggal: zx.optDate(),
  jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(999_999_999_999)),
  referensi: zx.optStr(80),
  // Rekening kas/bank penerima → jurnal otomatis Dr Kas/Bank / Cr Piutang penjamin.
  rekening_id: zx.id('Rekening penerima wajib dipilih'),
  // Ada penerimaan di menu Piutang yang belum ditautkan tetapi pembayaran ini memang berbeda.
  konfirmasi_bukan_duplikat: zx.bool().optional(),
});
const tautkanSchema = z.object({ jurnal_id: zx.id('Jurnal penerimaan wajib dipilih'), bayar_id: zx.optId() });

router.get('/invoice', requirePermission('penjamin.invoice', 'penjamin.lihat'), async (req, res) => {
  const { rows, meta } = await inv.list(req.query);
  return ok(res, rows, meta);
});
router.get('/invoice/kandidat', requirePermission('penjamin.invoice'), async (req, res) => ok(res, await inv.kandidat(req.query)));
// Pilihan rekening penerima pada form pembayaran invoice (petugas invoice belum tentu punya izin kas & bank).
router.get('/invoice/rekening', requirePermission('penjamin.invoice'), async (_req, res) => ok(res, await inv.daftarRekening()));
// Penerimaan di Akuntansi → Piutang → Penerimaan atas tagihan invoice ini yang belum ditautkan.
router.get('/invoice/:id/penerimaan-terkait', requirePermission('penjamin.invoice', 'penjamin.lihat'), async (req, res) => ok(res, await inv.penerimaanTerkait(paramId(req))));
router.post('/invoice/:id/tautkan-penerimaan', requirePermission('penjamin.invoice'), validate({ body: tautkanSchema }), async (req, res) => {
  const r = await inv.tautkanPenerimaan(paramId(req), req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'invoice_penjamin', entitasId: paramId(req), data: { tautkan_penerimaan: req.body, ...r } });
  return ok(res, { ...r, invoice: await inv.detail(paramId(req)) });
});
router.post('/invoice', requirePermission('penjamin.invoice'), validate({ body: generateSchema }), async (req, res) => {
  if (req.body.sampai < req.body.dari) throw BadRequest('Periode tidak valid');
  const r = await inv.generate(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'invoice_penjamin', entitasId: r.id, data: req.body });
  return created(res, await inv.detail(r.id));
});
router.get('/invoice/:id', requirePermission('penjamin.invoice', 'penjamin.lihat'), async (req, res) => ok(res, await inv.detail(paramId(req))));
router.post('/invoice/:id/kirim', requirePermission('penjamin.invoice'), async (req, res) => {
  await inv.kirim(paramId(req));
  await audit(req, { aksi: 'UPDATE', entitas: 'invoice_penjamin', entitasId: paramId(req), data: { status: 'DIKIRIM' } });
  return ok(res, await inv.detail(paramId(req)));
});
router.post('/invoice/:id/bayar', requirePermission('penjamin.invoice'), idempotent(), validate({ body: bayarSchema }), async (req, res) => {
  const r = await inv.bayar(paramId(req), req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'invoice_penjamin_bayar', entitasId: paramId(req), data: req.body });
  return ok(res, { ...r, invoice: await inv.detail(paramId(req)) });
});
// Batalkan satu pembayaran invoice (salah catat) → jurnal dibalik / tautan dilepas, invoice dihitung ulang.
router.post(
  '/invoice/:id/bayar/:bayarId/batal',
  requirePermission('penjamin.invoice'),
  validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255) }) }),
  async (req, res) => {
    const r = await inv.batalBayar(paramId(req), paramId(req, 'bayarId'), req.body.alasan, req.user.id);
    await audit(req, { aksi: 'UPDATE', entitas: 'invoice_penjamin_bayar', entitasId: r.id, data: { status: 'DIBATALKAN', alasan: req.body.alasan, invoice_id: paramId(req), ...r } });
    return ok(res, { ...r, invoice: await inv.detail(paramId(req)) });
  },
);
router.post('/invoice/:id/batal', requirePermission('penjamin.invoice'), async (req, res) => {
  await inv.batal(paramId(req));
  await audit(req, { aksi: 'UPDATE', entitas: 'invoice_penjamin', entitasId: paramId(req), data: { status: 'BATAL' } });
  return ok(res, { id: paramId(req) });
});

// =============================================================================
// HARGA OBAT PER JENIS PENJAMIN
// =============================================================================
const JENIS_PJ = ['UMUM', 'BPJS', 'ASURANSI', 'PERUSAHAAN', 'JAMINAN_LAIN'];
const hargaSchema = z
  .object({
    penjamin_jenis: z.enum(JENIS_PJ),
    barang_id: zx.optId(),
    golongan: z.preprocess((v) => (v === '' ? null : v), z.enum(['BEBAS', 'BEBAS_TERBATAS', 'KERAS', 'PSIKOTROPIKA', 'NARKOTIKA', 'LAINNYA']).nullable().optional()),
    margin_persen: zx.optNum(z.number().min(0).max(500)),
    harga_tetap: optMoney(),
  })
  .refine((d) => d.margin_persen != null || d.harga_tetap != null, { path: ['margin_persen'], message: 'Isi margin % atau harga tetap' })
  .refine((d) => !(d.barang_id && d.golongan), { path: ['golongan'], message: 'Pilih salah satu: barang tertentu ATAU golongan' })
  .refine((d) => !(d.harga_tetap != null && !d.barang_id), { path: ['harga_tetap'], message: 'Harga tetap hanya untuk aturan per barang' });

router.get('/harga-obat', requirePermission('penjamin.kontrak', 'farmasi.stok'), async (req, res) => {
  const rows = await query(
    `SELECT h.*, b.kode AS barang_kode, b.nama AS barang_nama, b.harga_beli, b.harga_jual
       FROM harga_penjamin h LEFT JOIN barang b ON b.id = h.barang_id
      ${req.query.penjamin_jenis ? 'WHERE h.penjamin_jenis = ?' : ''}
      ORDER BY h.penjamin_jenis, h.barang_id IS NOT NULL, h.golongan IS NOT NULL, b.nama`,
    req.query.penjamin_jenis ? [String(req.query.penjamin_jenis)] : [],
  );
  return ok(res, rows);
});

router.put('/harga-obat', requirePermission('penjamin.kontrak'), validate({ body: hargaSchema }), async (req, res) => {
  const b = req.body;
  // UNIQUE dengan NULL tidak efektif di MySQL → cari manual lalu update/insert.
  const existing = await queryOne(
    'SELECT id FROM harga_penjamin WHERE penjamin_jenis = ? AND barang_id <=> ? AND golongan <=> ?',
    [b.penjamin_jenis, b.barang_id ?? null, b.golongan ?? null],
  );
  if (existing) {
    await query('UPDATE harga_penjamin SET margin_persen = ?, harga_tetap = ?, updated_by = ? WHERE id = ?', [b.margin_persen ?? null, b.harga_tetap ?? null, req.user.id, existing.id]);
  } else {
    await query(
      'INSERT INTO harga_penjamin (penjamin_jenis, barang_id, golongan, margin_persen, harga_tetap, updated_by) VALUES (?, ?, ?, ?, ?, ?)',
      [b.penjamin_jenis, b.barang_id ?? null, b.golongan ?? null, b.margin_persen ?? null, b.harga_tetap ?? null, req.user.id],
    );
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'harga_penjamin', entitasId: existing?.id ?? null, data: b });
  return ok(res, b);
});

router.delete('/harga-obat/:id', requirePermission('penjamin.kontrak'), async (req, res) => {
  const r = await query('DELETE FROM harga_penjamin WHERE id = ?', [paramId(req)]);
  if (!r.affectedRows) throw NotFound('Aturan harga');
  await audit(req, { aksi: 'DELETE', entitas: 'harga_penjamin', entitasId: paramId(req) });
  return ok(res, { id: paramId(req) });
});

router.get('/harga-obat/simulasi', requirePermission('penjamin.kontrak', 'farmasi.stok', 'farmasi.lihat'), async (req, res) => {
  const barangId = Number(req.query.barang_id);
  if (!barangId) throw BadRequest('barang_id wajib');
  const out = {};
  for (const j of JENIS_PJ) out[j] = (await svc.hargaJualPenjamin(undefined, [barangId], j)).get(barangId) ?? null;
  return ok(res, out);
});

// =============================================================================
// MONITORING BIAYA JKN & PLAFON
// =============================================================================
router.get('/plafon-jkn', requirePermission('penjamin.kontrak', 'klaim.lihat', 'kasir.lihat'), async (_req, res) =>
  ok(res, await query('SELECT p.*, k.nama AS kelas_nama FROM plafon_jkn p LEFT JOIN kelas k ON k.id = p.kelas_id ORDER BY FIELD(p.jenis,"RJ","IGD","RI"), p.kelas_id IS NOT NULL, k.urutan')),
);
const plafonSchema = z.object({
  items: z.array(z.object({ jenis: z.enum(['RJ', 'IGD', 'RI']), kelas_id: zx.optId(), plafon: zx.money(), keterangan: zx.optStr(150) })).max(50),
});
router.put('/plafon-jkn', requirePermission('penjamin.kontrak', 'klaim.kelola'), validate({ body: plafonSchema }), async (req, res) => {
  // UNIQUE (jenis, kelas_id) tidak berlaku untuk kelas NULL di MySQL → dua baris "semua kelas"
  // untuk layanan yang sama lolos dan monitoring memakai salah satunya secara acak.
  const kunci = req.body.items.map((it) => `${it.jenis}|${it.kelas_id ?? ''}`);
  const ganda = kunci.find((k, i) => kunci.indexOf(k) !== i);
  if (ganda) throw BadRequest(`Plafon ganda untuk ${ganda.split('|')[0]} ${ganda.split('|')[1] ? 'kelas yang sama' : 'semua kelas'} — satu layanan & kelas hanya boleh satu baris`);
  await transaction(async (conn) => {
    await query('DELETE FROM plafon_jkn', [], conn);
    for (const it of req.body.items) {
      await query('INSERT INTO plafon_jkn (jenis, kelas_id, plafon, keterangan) VALUES (?, ?, ?, ?)', [it.jenis, it.kelas_id ?? null, it.plafon, it.keterangan ?? null], conn);
    }
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'plafon_jkn', data: req.body });
  return ok(res, req.body.items);
});

router.get('/monitoring-jkn', requirePermission('penjamin.lihat', 'klaim.lihat', 'kasir.lihat', 'rawat_inap.lihat'), async (req, res) => ok(res, await svc.monitoringJkn(req.query)));
router.get('/monitoring-jkn/:kunjunganId', requirePermission('rme.lihat', 'kasir.lihat', 'klaim.lihat', 'penjamin.lihat'), async (req, res) =>
  ok(res, await svc.monitoringKunjungan(paramId(req, 'kunjunganId'))),
);

// =============================================================================
// OBAT KRONIS JKN
// =============================================================================
router.get('/obat-kronis', requirePermission('farmasi.lihat', 'klaim.lihat', 'penjamin.lihat'), async (req, res) => ok(res, await inv.daftarKronis(req.query)));
router.post(
  '/obat-kronis/status',
  requirePermission('farmasi.serah', 'klaim.kelola'),
  validate({ body: z.object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(500), status: z.enum(['BELUM', 'DIAJUKAN', 'DIKLAIM']) }) }),
  async (req, res) => {
    const n = await inv.setStatusKronis(req.body.ids, req.body.status);
    await audit(req, { aksi: 'UPDATE', entitas: 'resep_item_kronis', data: req.body });
    return ok(res, { diubah: n });
  },
);

// =============================================================================
// PENJAMINAN LANJUTAN (JKN tertunda, kasus kecelakaan, plafon COB, alat bantu) — sebelum rute /:id
// =============================================================================
router.use('/penjaminan', penjaminanRouter);

// =============================================================================
// DETAIL / UBAH / ATURAN / PESERTA (rute ber-:id diletakkan terakhir)
// =============================================================================
router.get('/:id', requirePermission(...LIHAT), async (req, res) => ok(res, await svc.getKontrakLengkap(paramId(req))));

router.patch('/:id', requirePermission('penjamin.kontrak'), validate({ body: partialUpdate(kontrakSchema) }), async (req, res) => {
  const id = paramId(req);
  const cur = await svc.getKontrakLengkap(id);
  const b = req.body;
  const mulai = b.berlaku_mulai ?? cur.berlaku_mulai;
  const sampai = b.berlaku_sampai ?? cur.berlaku_sampai;
  if (sampai < mulai) throw BadRequest('Tanggal berakhir harus setelah tanggal mulai');
  if (b.penjamin_id && b.penjamin_id !== cur.penjamin_id) await assertPenjaminBerkontrak(b.penjamin_id);
  const entries = Object.entries(b).filter(([k, v]) => v !== undefined && insertCols.includes(k));
  if (entries.length) {
    await query(`UPDATE kontrak_penjamin SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => toDb(v)), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'kontrak_penjamin', entitasId: id, data: b });
  }
  return ok(res, await svc.getKontrakLengkap(id));
});

router.delete('/:id', requirePermission('penjamin.kontrak'), async (req, res) => {
  const id = paramId(req);
  const used = await queryOne('SELECT COUNT(*) AS n FROM tagihan_kontrak WHERE kontrak_id = ?', [id]);
  if (used.n > 0) throw Conflict(`Kontrak sudah dipakai ${used.n} tagihan — nonaktifkan saja`);
  const r = await query('UPDATE kontrak_penjamin SET deleted_at = NOW(), aktif = 0 WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Kontrak');
  await audit(req, { aksi: 'DELETE', entitas: 'kontrak_penjamin', entitasId: id });
  return ok(res, { id });
});

const aturanSchema = z.object({
  diskon: z.array(z.object({ sumber: z.enum(SUMBER), tipe: z.enum(['PERSEN', 'NOMINAL']), nilai: zx.num(z.number().min(0).max(999_999_999)) }))
    .max(20)
    .refine((a) => new Set(a.map((d) => d.sumber)).size === a.length, 'Satu kategori hanya boleh punya satu aturan diskon')
    .refine((a) => a.every((d) => d.tipe !== 'PERSEN' || d.nilai <= 100), 'Diskon persen maksimal 100%'),
  eksklusi: z.array(z.object({
    jenis: z.enum(['LAYANAN', 'BARANG', 'SUMBER']),
    layanan_id: zx.optId(),
    barang_id: zx.optId(),
    sumber: z.preprocess((v) => (v === '' ? null : v), z.enum(SUMBER.slice(1)).nullable().optional()),
    keterangan: zx.optStr(255),
  }).refine((e) => (e.jenis === 'LAYANAN' ? e.layanan_id : e.jenis === 'BARANG' ? e.barang_id : e.sumber), 'Pilih layanan / obat / kategori yang dikecualikan')).max(200),
  tingkat: z.array(z.object({
    id: zx.optId(),
    kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,20}$/, 'Kode tingkat: huruf besar/angka'),
    nama: zx.str(100),
    kelas_hak_id: zx.optId(),
    plafon_kunjungan: optMoney(),
    plafon_tahunan: optMoney(),
    // Override risk sharing per produk/tingkat (kosong = ikut kontrak).
    rs_persen: zx.optNum(z.number().min(0).max(100)),
    rs_maks_rj: optMoney(),
    rs_maks_ri: optMoney(),
  })).max(30).refine((a) => new Set(a.map((t) => t.kode)).size === a.length, 'Kode tingkat tidak boleh sama'),
});

router.put('/:id/aturan', requirePermission('penjamin.kontrak'), validate({ body: aturanSchema }), async (req, res) => {
  const id = paramId(req);
  await svc.getKontrakLengkap(id);
  const b = req.body;
  await transaction(async (conn) => {
    await query('DELETE FROM kontrak_diskon WHERE kontrak_id = ?', [id], conn);
    for (const d of b.diskon) await query('INSERT INTO kontrak_diskon (kontrak_id, sumber, tipe, nilai) VALUES (?, ?, ?, ?)', [id, d.sumber, d.tipe, d.nilai], conn);
    await query('DELETE FROM kontrak_eksklusi WHERE kontrak_id = ?', [id], conn);
    for (const e of b.eksklusi) {
      await query('INSERT INTO kontrak_eksklusi (kontrak_id, jenis, layanan_id, barang_id, sumber, keterangan) VALUES (?, ?, ?, ?, ?, ?)', [
        id, e.jenis, e.jenis === 'LAYANAN' ? e.layanan_id : null, e.jenis === 'BARANG' ? e.barang_id : null, e.jenis === 'SUMBER' ? e.sumber : null, e.keterangan ?? null,
      ], conn);
    }
    // Tingkat: update yang ada (agar peserta tetap terhubung), tambah baru, hapus yang tidak dikirim.
    const keep = [];
    for (const t of b.tingkat) {
      if (t.id) {
        const r = await query('UPDATE kontrak_tingkat SET kode = ?, nama = ?, kelas_hak_id = ?, plafon_kunjungan = ?, plafon_tahunan = ?, rs_persen = ?, rs_maks_rj = ?, rs_maks_ri = ? WHERE id = ? AND kontrak_id = ?', [
          t.kode, t.nama, t.kelas_hak_id ?? null, t.plafon_kunjungan ?? null, t.plafon_tahunan ?? null, t.rs_persen ?? null, t.rs_maks_rj ?? null, t.rs_maks_ri ?? null, t.id, id,
        ], conn);
        if (r.affectedRows) keep.push(t.id);
      } else {
        const r = await query('INSERT INTO kontrak_tingkat (kontrak_id, kode, nama, kelas_hak_id, plafon_kunjungan, plafon_tahunan, rs_persen, rs_maks_rj, rs_maks_ri) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
          id, t.kode, t.nama, t.kelas_hak_id ?? null, t.plafon_kunjungan ?? null, t.plafon_tahunan ?? null, t.rs_persen ?? null, t.rs_maks_rj ?? null, t.rs_maks_ri ?? null,
        ], conn);
        keep.push(r.insertId);
      }
    }
    await query(`DELETE FROM kontrak_tingkat WHERE kontrak_id = ?${keep.length ? ' AND id NOT IN (?)' : ''}`, keep.length ? [id, keep] : [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kontrak_aturan', entitasId: id, data: { diskon: b.diskon.length, eksklusi: b.eksklusi.length, tingkat: b.tingkat.length } });
  return ok(res, await svc.getKontrakLengkap(id));
});

router.get('/:id/peserta', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'p.nama', defaultDir: 'ASC' });
  const where = ['kp.kontrak_id = ?'];
  const params = [paramId(req)];
  if (paging.search) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR kp.no_peserta LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT kp.*, p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, t.kode AS tingkat_kode, t.nama AS tingkat_nama
         FROM kontrak_peserta kp JOIN pasien p ON p.id = kp.pasien_id LEFT JOIN kontrak_tingkat t ON t.id = kp.tingkat_id
         ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM kontrak_peserta kp JOIN pasien p ON p.id = kp.pasien_id ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

const pesertaSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  tingkat_id: zx.optId(),
  no_peserta: zx.optStr(60),
  hubungan: z.enum(['KARYAWAN', 'PASANGAN', 'ANAK', 'LAINNYA']).default('KARYAWAN'),
  aktif: zx.bool().default(true),
});
router.post('/:id/peserta', requirePermission('penjamin.kontrak'), validate({ body: pesertaSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  if (b.tingkat_id && !(await queryOne('SELECT id FROM kontrak_tingkat WHERE id = ? AND kontrak_id = ?', [b.tingkat_id, id]))) throw BadRequest('Tingkat tidak ada pada kontrak ini');
  await query(
    `INSERT INTO kontrak_peserta (kontrak_id, pasien_id, tingkat_id, no_peserta, hubungan, aktif) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE tingkat_id = VALUES(tingkat_id), no_peserta = VALUES(no_peserta), hubungan = VALUES(hubungan), aktif = VALUES(aktif)`,
    [id, b.pasien_id, b.tingkat_id ?? null, b.no_peserta ?? null, b.hubungan, b.aktif ? 1 : 0],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'kontrak_peserta', entitasId: id, data: b });
  return created(res, await queryOne('SELECT * FROM kontrak_peserta WHERE kontrak_id = ? AND pasien_id = ?', [id, b.pasien_id]));
});
router.delete('/:id/peserta/:pid', requirePermission('penjamin.kontrak'), async (req, res) => {
  const r = await query('DELETE FROM kontrak_peserta WHERE id = ? AND kontrak_id = ?', [paramId(req, 'pid'), paramId(req)]);
  if (!r.affectedRows) throw NotFound('Peserta');
  await audit(req, { aksi: 'DELETE', entitas: 'kontrak_peserta', entitasId: paramId(req, 'pid') });
  return ok(res, { id: paramId(req, 'pid') });
});

export default { prefix: '/kontrak', router };
