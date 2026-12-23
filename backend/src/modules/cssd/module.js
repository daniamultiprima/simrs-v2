/**
 * CSSD / INSTALASI STERILISASI SENTRAL — /api/v1/cssd
 *
 *   Master  : /cssd/set (CRUD) + PUT /cssd/set/:id/isi · /cssd/mesin (CRUD) · GET/PATCH /cssd/kemasan
 *   Papan   : GET /cssd/ringkasan
 *   Siklus  : POST /cssd/penerimaan                 alat kotor dari unit → paket DITERIMA
 *             GET  /cssd/penerimaan?dari=&sampai=
 *             POST /cssd/paket/cuci  { paket_ids, metode_cuci }
 *             POST /cssd/paket/kemas { paket_ids, kemasan? }
 *             GET  /cssd/paket?status=&set_id=&q=   GET /cssd/paket/:id   GET /cssd/paket/no/:no (pindai)
 *             POST /cssd/paket/:id/proses-ulang { alasan }  (kedaluwarsa / kemasan rusak)
 *   Steril  : POST /cssd/bowie-dick { mesin_id, hasil }
 *             POST /cssd/load { mesin_id, paket_ids }      GET /cssd/load?dari=&sampai=   GET /cssd/load/:id
 *             POST /cssd/load/:id/selesai { parameter + indikator kimia (+ biologis) }
 *             POST /cssd/load/:id/indikator-biologis { hasil }   → GAGAL setelah rilis = recall otomatis
 *             POST /cssd/load/:id/recall { alasan }               (manual, cssd.kelola)
 *   Distrib : POST /cssd/distribusi { unit_id, no_paket[] }   GET /cssd/distribusi   GET /cssd/distribusi/:id
 *   Recall  : GET /cssd/recall · GET /cssd/recall/:id · POST /cssd/recall-item/:id · POST /cssd/recall/:id/tutup
 *   Cetak   : GET /cssd/label?ids=   Laporan: GET /cssd/laporan?dari=&sampai=
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import * as svc from './cssd.service.js';

const router = Router();
const METODE = z.enum(['UAP', 'PLASMA', 'EO', 'PANAS_KERING']);

// ---- Master (pabrik CRUD; baca = semua pengguna login, ubah = cssd.kelola) --------
router.use(
  '/set',
  createCrudRouter({
    table: 'cssd_set',
    label: 'Set instrumen',
    softDelete: false,
    permission: 'cssd.kelola',
    schema: z.object({
      kode: zx.str(30),
      nama: zx.str(150),
      kategori: z.enum(['INSTRUMEN_SET', 'INSTRUMEN_SATUAN', 'LINEN', 'LAINNYA']).default('INSTRUMEN_SET'),
      unit_pemilik_id: zx.optId(),
      metode_default: METODE.default('UAP'),
      kemasan_default: zx.optStr(30),
      catatan: zx.optStr(255),
      aktif: zx.bool().default(true),
    }),
    columns: 't.*, u.nama AS unit_pemilik_nama, (SELECT COUNT(*) FROM cssd_set_item i WHERE i.set_id = t.id) AS jumlah_jenis_item',
    from: 'cssd_set t LEFT JOIN unit u ON u.id = t.unit_pemilik_id',
    optionLabel: "CONCAT(t.kode, ' — ', t.nama)",
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.nama ASC',
    filters: { aktif: 't.aktif', kategori: 't.kategori', metode_default: 't.metode_default' },
  }),
);
router.use(
  '/mesin',
  createCrudRouter({
    table: 'cssd_mesin',
    label: 'Mesin sterilisator',
    softDelete: false,
    permission: 'cssd.kelola',
    schema: z.object({
      kode: zx.str(20).regex(/^[A-Za-z0-9-]+$/, 'Kode hanya huruf, angka, tanda minus'),
      nama: zx.str(80),
      metode: METODE,
      pra_vakum: zx.bool().default(true),
      merk: zx.optStr(80),
      no_seri: zx.optStr(60),
      alat_id: zx.optId(),
      status: z.enum(['SIAP', 'DIPAKAI', 'PERAWATAN', 'RUSAK']).default('SIAP'),
      aktif: zx.bool().default(true),
    }),
    columns: 't.*, a.kode AS alat_kode',
    from: 'cssd_mesin t LEFT JOIN alat a ON a.id = t.alat_id',
    optionLabel: "CONCAT(t.kode, ' — ', t.nama, ' (', t.metode, ')')",
    searchable: ['t.kode', 't.nama', 't.merk'],
    defaultSort: 't.kode ASC',
    filters: { aktif: 't.aktif', status: 't.status', metode: 't.metode' },
  }),
);

router.use(requireAuth);
const lihat = requirePermission('cssd.lihat', 'cssd.proses', 'cssd.kelola');
const proses = requirePermission('cssd.proses');
const kelola = requirePermission('cssd.kelola');
const ids = z.array(z.coerce.number().int().positive()).min(1, 'Pilih minimal satu paket').max(200, 'Maksimal 200 paket sekaligus');
const alasan = zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter');
const periode = z.object({ dari: zx.date(), sampai: zx.date() }).refine((v) => v.sampai >= v.dari, 'Tanggal akhir sebelum tanggal awal');

// ---- Isi set & kemasan ------------------------------------------------------------
router.get('/set/:id/isi', lihat, async (req, res) => ok(res, await query('SELECT * FROM cssd_set_item WHERE set_id = ? ORDER BY urutan, id', [paramId(req)])));
router.put(
  '/set/:id/isi',
  kelola,
  validate({ body: z.object({ items: z.array(z.object({ nama_item: zx.str(150), jumlah: zx.num(z.number().int('Jumlah harus bilangan bulat').min(1, 'Jumlah minimal 1').max(999, 'Jumlah maksimal 999')), keterangan: zx.optStr(255) })).max(200) }) }),
  async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      if (!(await queryOne('SELECT id FROM cssd_set WHERE id = ? FOR UPDATE', [id], conn))) throw NotFound('Set instrumen');
      await query('DELETE FROM cssd_set_item WHERE set_id = ?', [id], conn);
      for (const [i, it] of req.body.items.entries()) {
        await query('INSERT INTO cssd_set_item (set_id, nama_item, jumlah, keterangan, urutan) VALUES (?, ?, ?, ?, ?)', [id, it.nama_item, it.jumlah, it.keterangan ?? null, i], conn);
      }
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'cssd_set_item', entitasId: id, data: req.body });
    return ok(res, await query('SELECT * FROM cssd_set_item WHERE set_id = ? ORDER BY urutan, id', [id]));
  },
);
router.get('/kemasan', lihat, async (_req, res) => ok(res, await query('SELECT * FROM cssd_kemasan ORDER BY urutan, kode')));
router.patch(
  '/kemasan/:kode',
  kelola,
  validate({ body: z.object({ nama: zx.str(80).optional(), masa_hari: zx.num(z.number().int().min(1).max(3650)).optional(), aktif: zx.bool().optional() }) }),
  async (req, res) => {
    const cols = ['nama', 'masa_hari', 'aktif'].filter((c) => req.body[c] !== undefined);
    if (!cols.length) throw BadRequest('Tidak ada perubahan');
    const r = await query(`UPDATE cssd_kemasan SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE kode = ?`, [...cols.map((c) => req.body[c]), req.params.kode]);
    if (!r.affectedRows) throw NotFound('Jenis kemasan');
    await audit(req, { aksi: 'UPDATE', entitas: 'cssd_kemasan', entitasId: req.params.kode, data: req.body });
    return ok(res, await queryOne('SELECT * FROM cssd_kemasan WHERE kode = ?', [req.params.kode]));
  },
);

router.get('/ringkasan', lihat, async (_req, res) => ok(res, await svc.ringkasan()));

// ---- Penerimaan alat kotor ----------------------------------------------------------
const penerimaanSchema = z.object({
  unit_id: zx.id('Unit asal wajib dipilih'),
  waktu: z.preprocess((v) => (v === '' ? undefined : v), zx.datetimeLalu().optional()),
  penyerah_nama: zx.optStr(100),
  catatan: zx.optStr(255),
  items: z
    .array(
      z.object({
        set_id: zx.id('Set wajib dipilih'),
        jumlah: zx.num(z.number().int('Jumlah harus bilangan bulat').min(1, 'Jumlah minimal 1').max(50, 'Jumlah maksimal 50')),
        kondisi: z.enum(['LENGKAP', 'TIDAK_LENGKAP', 'RUSAK']).default('LENGKAP'),
        infeksius: zx.bool().default(false),
        catatan: zx.optStr(255),
      }),
    )
    .min(1, 'Isi minimal satu set')
    .max(50),
});
router.post('/penerimaan', proses, validate({ body: penerimaanSchema }), async (req, res) => {
  const r = await svc.buatPenerimaan(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'cssd_penerimaan', entitasId: r.id, data: req.body });
  return created(res, r);
});
router.get('/penerimaan', lihat, validate({ query: periode }), async (req, res) => {
  const { dari, sampai } = req.validQuery;
  return ok(
    res,
    await query(
      `SELECT t.*, u.nama AS unit_nama, g.nama AS petugas_nama, (SELECT SUM(i.jumlah) FROM cssd_penerimaan_item i WHERE i.penerimaan_id = t.id) AS jumlah
         FROM cssd_penerimaan t JOIN unit u ON u.id = t.unit_id LEFT JOIN pengguna g ON g.id = t.created_by
        WHERE DATE(t.waktu) BETWEEN ? AND ? ORDER BY t.waktu DESC LIMIT 300`,
      [dari, sampai],
    ),
  );
});

// ---- Paket ----------------------------------------------------------------------------
router.get(
  '/paket',
  lihat,
  validate({ query: z.object({ status: z.string().regex(/^[A-Z_,]*$/).optional(), set_id: zx.optId(), load_id: zx.optId(), q: z.string().trim().max(60).optional() }) }),
  async (req, res) => ok(res, (await svc.listPaket(req.validQuery)).map((p) => ({ ...p, status_masa: svc.statusKedaluwarsa(p.kedaluwarsa) }))),
);
router.get('/paket/no/:no', lihat, async (req, res) => ok(res, await svc.getPaket('p.no_paket = ?', String(req.params.no).trim().toUpperCase().slice(0, 30))));
router.get('/paket/:id', lihat, async (req, res) => ok(res, await svc.getPaket('p.id = ?', paramId(req))));
router.post('/paket/cuci', proses, validate({ body: z.object({ paket_ids: ids, metode_cuci: z.enum(['MANUAL', 'WASHER_DISINFECTOR', 'ULTRASONIK']) }) }), async (req, res) => {
  const r = await svc.cuci(req.body.paket_ids, req.body.metode_cuci, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'cssd_paket', data: { aksi: 'CUCI', ...req.body } });
  return ok(res, r);
});
router.post('/paket/kemas', proses, validate({ body: z.object({ paket_ids: ids, kemasan: zx.optStr(30) }) }), async (req, res) => {
  const r = await svc.kemas(req.body.paket_ids, req.body.kemasan ?? null, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'cssd_paket', data: { aksi: 'KEMAS', ...req.body } });
  return ok(res, r);
});
router.post('/paket/:id/proses-ulang', proses, validate({ body: z.object({ alasan }) }), async (req, res) => {
  const r = await svc.prosesUlang(paramId(req), req.body.alasan, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'cssd_paket', entitasId: paramId(req), data: { aksi: 'PROSES_ULANG', ...req.body, paket_baru: r } });
  return ok(res, r);
});

// ---- Bowie-Dick & load ----------------------------------------------------------------
router.post(
  '/bowie-dick',
  proses,
  validate({ body: z.object({ mesin_id: zx.id('Mesin wajib dipilih'), tanggal: z.preprocess((v) => (v === '' ? undefined : v), zx.dateLalu().optional()), hasil: z.enum(['LULUS', 'GAGAL']), catatan: zx.optStr(255) }) }),
  async (req, res) => {
    const r = await svc.catatBowieDick(req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'cssd_bowie_dick', entitasId: r.id, data: req.body });
    return ok(res, r);
  },
);
router.post('/load', proses, validate({ body: z.object({ mesin_id: zx.id('Mesin wajib dipilih'), paket_ids: ids, catatan: zx.optStr(500) }) }), async (req, res) => {
  const r = await svc.mulaiLoad(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'cssd_load', entitasId: r.id, data: req.body });
  return created(res, await svc.getLoad(r.id));
});
router.get('/load', lihat, validate({ query: z.object({ dari: zx.optDate(), sampai: zx.optDate(), status: z.string().regex(/^[A-Z_,]*$/).optional() }) }), async (req, res) => {
  const q = req.validQuery;
  const hariIni = formatDate();
  return ok(res, await svc.listLoad({ dari: q.dari ?? hariIni, sampai: q.sampai ?? q.dari ?? hariIni, status: q.status }));
});
router.get('/load/:id', lihat, async (req, res) => ok(res, await svc.getLoad(paramId(req))));
const num = (min, max) => zx.optNum(z.number().min(min, `Minimal ${min}`).max(max, `Maksimal ${max}`));
const HASIL = z.enum(['LULUS', 'GAGAL']);
router.post(
  '/load/:id/selesai',
  proses,
  validate({
    body: z.object({
      suhu_c: num(0, 300),
      tekanan_kpa: num(-200, 1000),
      durasi_menit: num(1, 1440),
      ik_eksternal: HASIL,
      ik_internal: HASIL,
      indikator_biologis: z.preprocess((v) => (v === '' ? null : v), z.enum(['LULUS', 'GAGAL', 'TIDAK_DIUJI']).nullable().optional()),
      catatan: zx.optStr(500),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const r = await svc.selesaiLoad(id, req.body, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'cssd_load', entitasId: id, data: { ...req.body, hasil: r.status } });
    return ok(res, await svc.getLoad(id));
  },
);
router.post('/load/:id/indikator-biologis', proses, validate({ body: z.object({ hasil: z.enum(['LULUS', 'GAGAL', 'TIDAK_DIUJI']) }) }), async (req, res) => {
  const id = paramId(req);
  const r = await svc.catatIndikatorBiologis(id, req.body.hasil, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'cssd_load', entitasId: id, data: { indikator_biologis: req.body.hasil, recall: r.recall } });
  return ok(res, { ...r, load: await svc.getLoad(id) });
});
router.post('/load/:id/recall', kelola, validate({ body: z.object({ alasan }) }), async (req, res) => {
  const id = paramId(req);
  const r = await svc.recallManual(id, req.body.alasan, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'cssd_recall', entitasId: r.id, data: { load_id: id, ...req.body } });
  return created(res, r);
});

// ---- Distribusi -------------------------------------------------------------------------
router.post(
  '/distribusi',
  proses,
  validate({ body: z.object({ unit_id: zx.id('Unit tujuan wajib dipilih'), penerima_nama: zx.optStr(100), catatan: zx.optStr(255), no_paket: z.array(z.string().trim().max(30)).min(1).max(200) }) }),
  async (req, res) => {
    const r = await svc.distribusi(req.body, req.user);
    await audit(req, { aksi: 'CREATE', entitas: 'cssd_distribusi', entitasId: r.id, data: req.body });
    return created(res, r);
  },
);
router.get('/distribusi', lihat, validate({ query: periode }), async (req, res) => {
  const { dari, sampai } = req.validQuery;
  return ok(
    res,
    await query(
      `SELECT d.*, u.nama AS unit_nama, g.nama AS petugas_nama, (SELECT COUNT(*) FROM cssd_paket p WHERE p.distribusi_id = d.id) AS jumlah
         FROM cssd_distribusi d JOIN unit u ON u.id = d.unit_id LEFT JOIN pengguna g ON g.id = d.created_by
        WHERE DATE(d.waktu) BETWEEN ? AND ? ORDER BY d.waktu DESC LIMIT 300`,
      [dari, sampai],
    ),
  );
});
router.get('/distribusi/:id', lihat, async (req, res) => ok(res, await svc.getDistribusi(paramId(req))));

// ---- Recall -------------------------------------------------------------------------------
router.get('/recall', lihat, async (_req, res) =>
  ok(
    res,
    await query(
      `SELECT r.*, l.no_load, (SELECT COUNT(*) FROM cssd_recall_item i WHERE i.recall_id = r.id) AS jumlah,
              (SELECT COUNT(*) FROM cssd_recall_item i WHERE i.recall_id = r.id AND i.status_kembali = 'BELUM') AS belum
         FROM cssd_recall r JOIN cssd_load l ON l.id = r.load_id ORDER BY r.status = 'TERBUKA' DESC, r.id DESC LIMIT 200`,
    ),
  ),
);
router.get('/recall/:id', lihat, async (req, res) => ok(res, await svc.getRecall(paramId(req))));
router.post(
  '/recall-item/:id',
  proses,
  validate({ body: z.object({ status_kembali: z.enum(['DIKEMBALIKAN', 'SUDAH_DIPAKAI']), catatan: zx.optStr(255) }) }),
  async (req, res) => {
    const id = paramId(req);
    const r = await svc.tanganiRecallItem(id, req.body, req.user);
    await audit(req, { aksi: 'UPDATE', entitas: 'cssd_recall_item', entitasId: id, data: { ...req.body, ...r } });
    return ok(res, r);
  },
);
router.post('/recall/:id/tutup', kelola, validate({ body: z.object({ tindak_lanjut: zx.str(1000, 'Tindak lanjut wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  await svc.tutupRecall(id, req.body.tindak_lanjut);
  await audit(req, { aksi: 'UPDATE', entitas: 'cssd_recall', entitasId: id, data: { status: 'SELESAI', ...req.body } });
  return ok(res, await svc.getRecall(id));
});

// ---- Cetak label & laporan ----------------------------------------------------------------
router.get('/label', lihat, validate({ query: z.object({ ids: z.string().regex(/^\d+(,\d+){0,199}$/, 'Daftar paket tidak valid') }) }), async (req, res) => {
  const list = req.validQuery.ids.split(',').map(Number);
  const rows = await query(
    `SELECT p.id, p.no_paket, p.status, p.tgl_steril, p.kedaluwarsa, s.kode AS set_kode, s.nama AS set_nama, l.no_load, l.metode, k.nama AS kemasan_nama, ua.nama AS unit_asal_nama
       FROM cssd_paket p JOIN cssd_set s ON s.id = p.set_id LEFT JOIN cssd_load l ON l.id = p.load_id LEFT JOIN cssd_kemasan k ON k.kode = p.kemasan LEFT JOIN unit ua ON ua.id = p.unit_asal_id
      WHERE p.id IN (?) ORDER BY p.id`,
    [list],
  );
  return ok(res, rows);
});
router.get('/laporan', lihat, validate({ query: periode }), async (req, res) => ok(res, await svc.laporan(req.validQuery.dari, req.validQuery.sampai)));

export default { prefix: '/cssd', router };
