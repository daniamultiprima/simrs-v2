/**
 * GIZI — /api/v1/gizi
 *
 * Alur: skrining gizi (asesmen MST di RME) → asesmen gizi ADIME (nutrisionis)
 *       → order diet → distribusi per waktu makan → etiket makanan → monitoring sisa.
 *
 *   GET    /pasien-rawat?unit_id=          pasien rawat inap aktif + diet aktif + skor MST
 *   GET    /kunjungan/:kid                 asesmen gizi & order diet kunjungan (panel RME)
 *   POST   /kunjungan/:kid/asesmen         asesmen gizi ADIME
 *   DELETE /asesmen/:id  { alasan }
 *   POST   /order                          order diet (satu order AKTIF per kunjungan; ganti=true menutup yang lama)
 *   PATCH  /order/:id                      ubah order aktif
 *   POST   /order/:id/selesai              hentikan order
 *   POST   /distribusi/generate            buat daftar distribusi dari order aktif (tanggal, waktu makan, ruangan)
 *   GET    /distribusi?tanggal=&waktu_makan=&unit_id=&status=   (juga untuk cetak etiket — mengikuti filter)
 *   PATCH  /distribusi/:id                 status antar & sisa makanan (Comstock 6 poin, total / per komponen)
 *   GET    /produksi?tanggal=&waktu_makan=&unit_id=  rekap porsi per jenis diet & bentuk makanan (dapur)
 *   GET    /sisa-makanan?dari=&sampai=&unit_id=      laporan sisa makanan (SPM: sisa ≤ 20 %)
 *   /kasus-anak/*                   register gizi buruk & stunting anak (PROGNAS SIGIZI) — ./kasus-anak.js
 *
 * Skrining gizi memakai formulir dinamis: MST (dewasa), NRS-2002 (dewasa rawat inap),
 * STRONGkids (anak) — lihat ./skrining.js untuk sumber & ambang skor.
 */
import { paramKunjungan, paramDariTabel, assertAksesKunjungan, assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { assertAuthorWindow } from '../rme/rme.common.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { formatDate, formatDateTime, hitungUmur } from '../../utils/date.js';
import { kasusAnakRouter } from './kasus-anak.js';
import { AMBANG_SISA_PERSEN, KODE_SKRINING, KOMPONEN_MAKANAN, SKALA_COMSTOCK, instrumenDisarankan, ringkasSkrining, sisaDariKomponen } from './skrining.js';

const WAKTU = ['PAGI', 'SNACK_PAGI', 'SIANG', 'SNACK_SORE', 'MALAM'];
const BENTUK = ['BIASA', 'LUNAK', 'SARING', 'CAIR', 'SONDE', 'PUASA'];
const STATUS_DIST = ['DISIAPKAN', 'DIANTAR', 'DITUNDA'];
const tgl = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : formatDate());
const parseJson = (v) => {
  if (v == null || typeof v === 'object') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
/** Peringatan bila pasien punya riwayat alergi tetapi order diet tidak mencantumkan alergi makanan. */
const peringatanAlergi = (alergiPasien, alergiOrder) =>
  alergiPasien && !alergiOrder ? `Pasien memiliki riwayat alergi: ${alergiPasien}. Pastikan alergi makanan dicantumkan pada order diet.` : null;

/**
 * Order diet ditutup/diganti → porsi yang BELUM diantar (DISIAPKAN) mulai hari ini dihapus dari
 * daftar distribusi. Tanpa ini porsi diet lama tetap masuk rekap produksi & etiket, dan setelah
 * "Buat daftar" ulang pasien mendapat dua porsi (diet lama + diet baru) pada waktu makan yang sama.
 */
const buangDistribusiTertunda = (orderId, conn) =>
  query("DELETE FROM gizi_distribusi WHERE diet_order_id = ? AND status = 'DISIAPKAN' AND tanggal >= CURDATE()", [orderId], conn);

const router = Router();
router.use(requireAuth);
// KEAMANAN: pemeriksaan akses (unit, pasien rahasia, log akses RM) untuk semua route ber-parameter.
router.param('kid', paramKunjungan());
// Register gizi buruk & stunting anak (PROGNAS SIGIZI) — ./kasus-anak.js
router.use('/kasus-anak', kasusAnakRouter);
router.param('id', (req, res, next, v) => {
  if (req.path.startsWith('/asesmen/')) return paramDariTabel('gizi_asesmen')(req, res, next, v);
  if (req.path.startsWith('/order/')) return paramDariTabel('diet_order')(req, res, next, v);
  if (req.path.startsWith('/distribusi/')) return paramDariTabel('gizi_distribusi')(req, res, next, v);
  return next();
});

/** Pasien rawat inap aktif dengan diet aktif & skor skrining gizi (MST) terbaru. */
router.get('/pasien-rawat', requirePermission('gizi.lihat'), async (req, res) => {
  const params = [KODE_SKRINING];
  let unitSql = '';
  if (req.query.unit_id) {
    unitSql = 'AND k.unit_id = ?';
    params.push(Number(req.query.unit_id));
  }
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.unit_id, u.nama AS unit_nama, p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama,
            p.jenis_kelamin, p.tanggal_lahir, p.alergi, CONCAT(km.nama, ' — ', tt.kode) AS bed_label, ${NAMA_NAKES_SQL('dp')} AS dpjp_nama,
            d.id AS diet_id, d.jenis_diet, rd.nama AS jenis_diet_nama, d.bentuk_makanan, d.waktu_makan, d.kalori, d.pantangan, d.alergi AS alergi_diet,
            (SELECT JSON_EXTRACT(a.data, '$._skor_mst') FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
              WHERE a.kunjungan_id = k.id AND ft.kode = 'SKRINING_GIZI_MST' AND a.deleted_at IS NULL ORDER BY a.waktu DESC LIMIT 1) AS skor_mst,
            -- Skrining terbaru dari instrumen mana pun (MST / NRS-2002 / STRONGkids), termasuk dari kunjungan asal (IGD → RI).
            (SELECT JSON_OBJECT('kode', ft.kode, 'data', a.data, 'waktu', a.waktu) FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
              WHERE a.kunjungan_id IN (k.id, COALESCE(k.kunjungan_asal_id, 0)) AND ft.kode IN (?) AND a.deleted_at IS NULL ORDER BY a.waktu DESC LIMIT 1) AS skrining_raw
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN nakes dp ON dp.id = k.dokter_id
       LEFT JOIN diet_order d ON d.kunjungan_id = k.id AND d.status = 'AKTIF'
       LEFT JOIN referensi rd ON rd.kategori = 'DIET' AND rd.kode = d.jenis_diet
      WHERE k.jenis = 'RI' AND k.status = 'DILAYANI' ${unitSql}
      ORDER BY u.nama, km.nama, tt.kode`,
    params,
  );
  ok(
    res,
    rows.map(({ skrining_raw, alergi_diet, ...r }) => {
      const umur = hitungUmur(r.tanggal_lahir);
      const raw = parseJson(skrining_raw);
      const skrining = raw ? ringkasSkrining(raw.kode, raw.data) : null;
      return {
        ...r,
        umur: umur.teks,
        umur_tahun: umur.tahun,
        skrining: skrining ? { ...skrining, waktu: raw.waktu } : null,
        skrining_disarankan: instrumenDisarankan(umur.tahun, 'RI'),
        peringatan_alergi: r.diet_id ? peringatanAlergi(r.alergi, alergi_diet) : null,
      };
    }),
  );
});

router.get('/kunjungan/:kid', requirePermission('gizi.lihat', 'rme.lihat'), async (req, res) => {
  const kid = paramId(req, 'kid');
  const [asesmen, orders, info, skr] = await Promise.all([
    query(`SELECT g.*, ${NAMA_NAKES_SQL('n')} AS petugas_nama FROM gizi_asesmen g LEFT JOIN nakes n ON n.id = g.petugas_id WHERE g.kunjungan_id = ? AND g.deleted_at IS NULL ORDER BY g.waktu DESC`, [kid]),
    query(`SELECT d.*, r.nama AS jenis_diet_nama, ${NAMA_NAKES_SQL('n')} AS pemesan_nama FROM diet_order d LEFT JOIN referensi r ON r.kategori='DIET' AND r.kode = d.jenis_diet LEFT JOIN nakes n ON n.id = d.pemesan_id WHERE d.kunjungan_id = ? ORDER BY d.id DESC`, [kid]),
    queryOne('SELECT k.jenis, k.kunjungan_asal_id, p.alergi, p.tanggal_lahir FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?', [kid]),
    query(
      `SELECT ft.kode, a.data, a.waktu FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
        WHERE a.kunjungan_id IN (?, (SELECT COALESCE(kunjungan_asal_id, 0) FROM kunjungan WHERE id = ?)) AND ft.kode IN (?) AND a.deleted_at IS NULL ORDER BY a.waktu DESC LIMIT 1`,
      [kid, kid, KODE_SKRINING],
    ),
  ]);
  const umur = info?.tanggal_lahir ? hitungUmur(info.tanggal_lahir).tahun : null;
  const s = skr[0] ? ringkasSkrining(skr[0].kode, skr[0].data) : null;
  ok(res, {
    asesmen,
    orders,
    aktif: orders.find((o) => o.status === 'AKTIF') ?? null,
    alergi_pasien: info?.alergi ?? null,
    skrining: s ? { ...s, waktu: skr[0].waktu } : null,
    skrining_disarankan: instrumenDisarankan(umur, info?.jenis),
  });
});

// Diagnosis gizi terstandar (IDNT / Nutrition Care Process): domain Asupan (NI), Klinis (NC),
// Perilaku-Lingkungan (NB); kode mis. NI-2.1, NC-3.1, NB-1.1. Pernyataan ditulis format PES.
const KODE_IDNT = /^N[ICB]-\d{1,2}(\.\d{1,2}){0,3}$/;
const angkaOpt = (min, max) => zx.optNum(z.number().min(min, `Minimal ${min}`).max(max, `Maksimal ${max}`));
const asesmenSchema = z
  .object({
    waktu: zx.datetimeLalu().optional(),
    asesmen: zx.optStr(4000),
    diagnosis: zx.optStr(2000),
    diagnosis_domain: z.preprocess((v) => (v === '' ? null : v), z.enum(['NI', 'NC', 'NB']).nullable().optional()),
    diagnosis_kode: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(KODE_IDNT, 'Format kode IDNT, mis. NI-2.1').nullable().optional()),
    intervensi: zx.optStr(2000),
    monitoring: zx.optStr(2000),
    evaluasi: zx.optStr(2000),
    berat_badan: angkaOpt(0.3, 400),
    tinggi_badan: angkaOpt(20, 250),
    lila: angkaOpt(5, 80),
    kebutuhan_kalori: zx.optNum(z.number().int().min(0).max(10_000)),
    kebutuhan_protein: angkaOpt(0, 500),
    petugas_id: zx.optId(),
  })
  .superRefine((b, ctx) => {
    if (b.diagnosis_kode && b.diagnosis_domain && !b.diagnosis_kode.startsWith(b.diagnosis_domain)) {
      ctx.addIssue({ code: 'custom', path: ['diagnosis_kode'], message: `Kode harus diawali ${b.diagnosis_domain} sesuai domain` });
    }
    if ((b.diagnosis_kode || b.diagnosis_domain) && !b.diagnosis) {
      ctx.addIssue({ code: 'custom', path: ['diagnosis'], message: 'Tuliskan pernyataan diagnosis gizi (format PES)' });
    }
  });

router.post('/kunjungan/:kid/asesmen', requirePermission('gizi.kelola'), validate({ body: asesmenSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  if (!b.asesmen && !b.diagnosis && !b.intervensi) throw BadRequest('Isi minimal asesmen, diagnosis gizi, atau intervensi');
  // Kunjungan batal / selesai > 2×24 jam terkunci (aturan RME), sama dengan catatan klinis lain.
  await assertKunjunganAktif(kid);
  const domain = b.diagnosis_domain ?? (b.diagnosis_kode ? b.diagnosis_kode.slice(0, 2) : null);
  const r = await query(
    `INSERT INTO gizi_asesmen (kunjungan_id, waktu, asesmen, diagnosis, diagnosis_domain, diagnosis_kode, intervensi, monitoring, evaluasi,
       berat_badan, tinggi_badan, lila, kebutuhan_kalori, kebutuhan_protein, petugas_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [kid, b.waktu ?? formatDateTime(), b.asesmen ?? null, b.diagnosis ?? null, domain, b.diagnosis_kode ?? null, b.intervensi ?? null, b.monitoring ?? null, b.evaluasi ?? null,
      b.berat_badan ?? null, b.tinggi_badan ?? null, b.lila ?? null, b.kebutuhan_kalori ?? null, b.kebutuhan_protein ?? null, b.petugas_id ?? req.user.nakesId ?? null, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'gizi_asesmen', entitasId: r.insertId, data: { kunjungan_id: kid } });
  created(res, await queryOne('SELECT * FROM gizi_asesmen WHERE id = ?', [r.insertId]));
});

router.delete('/asesmen/:id', requirePermission('gizi.kelola'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT created_by, created_at FROM gizi_asesmen WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('Asesmen gizi');
  // Catatan klinis: hanya penulisnya sendiri, ≤ 24 jam (koreksi berikutnya = catatan baru).
  assertAuthorWindow(row, req, 'Asesmen gizi');
  await query('UPDATE gizi_asesmen SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [req.body.alasan, id]);
  await audit(req, { aksi: 'DELETE', entitas: 'gizi_asesmen', entitasId: id, data: { alasan: req.body.alasan } });
  ok(res, { id });
});

const orderSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  tanggal_mulai: zx.date().optional(),
  tanggal_selesai: zx.optDate(),
  jenis_diet: zx.str(40, 'Jenis diet wajib dipilih'),
  bentuk_makanan: z.enum(BENTUK).default('BIASA'),
  waktu_makan: z.array(z.enum(WAKTU)).min(1, 'Pilih minimal satu waktu makan').max(5),
  kalori: zx.optNum(z.number().int().min(0).max(10_000)),
  alergi: zx.optStr(255),
  pantangan: zx.optStr(255),
  catatan: zx.optStr(255),
  pemesan_id: zx.optId(),
  /** true = order aktif sebelumnya otomatis dihentikan & diganti order ini. */
  ganti: zx.bool().default(false),
});

router.post('/order', requirePermission('gizi.kelola', 'rme.tulis'), validate({ body: orderSchema }), async (req, res) => {
  const b = req.body;
  const mulai = b.tanggal_mulai ?? formatDate();
  if (b.tanggal_selesai && b.tanggal_selesai < mulai) throw BadRequest('Tanggal selesai diet sebelum tanggal mulai');
  let alergiPasien = null;
  const id = await transaction(async (conn) => {
    const k = await queryOne('SELECT k.id, k.pasien_id, k.jenis, k.status, p.alergi FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ? FOR UPDATE', [b.kunjungan_id], conn);
    if (!k) throw NotFound('Kunjungan');
    // KEAMANAN: kunjungan dari body (bukan :kid) → periksa akses unit / pasien rahasia secara eksplisit.
    await assertAksesKunjungan(req.user, k, { aksi: 'TULIS', req, sumber: 'Order diet' });
    if (k.status !== 'DILAYANI') throw Conflict('Order diet hanya untuk pasien yang sedang dirawat');
    // Produksi & distribusi makanan hanya untuk pasien rawat inap / observasi IGD (bukan rawat jalan).
    if (k.jenis === 'RJ') throw Conflict('Order diet hanya untuk pasien rawat inap / IGD. Untuk rawat jalan gunakan edukasi/konseling gizi.');
    alergiPasien = k.alergi;
    if (!(await queryOne("SELECT id FROM referensi WHERE kategori = 'DIET' AND kode = ? AND aktif = 1", [b.jenis_diet], conn))) throw BadRequest('Jenis diet tidak dikenal');
    const aktif = await queryOne("SELECT id FROM diet_order WHERE kunjungan_id = ? AND status = 'AKTIF' FOR UPDATE", [k.id], conn);
    if (aktif) {
      // Kode khusus → frontend menawarkan "ganti order" hanya untuk konflik ini (bukan 409 lain).
      if (!b.ganti) throw Object.assign(Conflict('Pasien sudah memiliki order diet aktif. Ubah order tersebut atau pilih "ganti order".'), { code: 'DIET_AKTIF' });
      await query("UPDATE diet_order SET status = 'SELESAI', tanggal_selesai = GREATEST(tanggal_mulai, CURDATE()) WHERE id = ?", [aktif.id], conn);
      await buangDistribusiTertunda(aktif.id, conn);
    }
    const r = await query(
      `INSERT INTO diet_order (kunjungan_id, pasien_id, tanggal_mulai, tanggal_selesai, jenis_diet, bentuk_makanan, waktu_makan, kalori, alergi, pantangan, catatan, pemesan_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [k.id, k.pasien_id, mulai, b.tanggal_selesai ?? null, b.jenis_diet, b.bentuk_makanan, JSON.stringify(b.waktu_makan), b.kalori ?? null, b.alergi ?? null,
        b.pantangan ?? null, b.catatan ?? null, b.pemesan_id ?? req.user.nakesId ?? null, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'diet_order', entitasId: id, data: b });
  created(res, { ...(await queryOne('SELECT * FROM diet_order WHERE id = ?', [id])), peringatan_alergi: peringatanAlergi(alergiPasien, b.alergi) });
});

router.patch('/order/:id', requirePermission('gizi.kelola', 'rme.tulis'), validate({ body: partialUpdate(orderSchema.omit({ kunjungan_id: true, ganti: true })) }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const row = await queryOne("SELECT status, DATE_FORMAT(tanggal_mulai, '%Y-%m-%d') AS mulai, DATE_FORMAT(tanggal_selesai, '%Y-%m-%d') AS selesai FROM diet_order WHERE id = ?", [id]);
  if (!row) throw NotFound('Order diet');
  if (row.status !== 'AKTIF') throw Conflict('Hanya order aktif yang dapat diubah');
  if (b.jenis_diet && !(await queryOne("SELECT id FROM referensi WHERE kategori = 'DIET' AND kode = ? AND aktif = 1", [b.jenis_diet]))) throw BadRequest('Jenis diet tidak dikenal / nonaktif');
  const mulai = b.tanggal_mulai ?? row.mulai;
  // Bandingkan juga dengan tanggal selesai yang SUDAH tersimpan (mis. hanya tanggal mulai yang dimajukan).
  const selesai = b.tanggal_selesai !== undefined ? b.tanggal_selesai : row.selesai;
  if (selesai && selesai < mulai) throw BadRequest('Tanggal selesai diet sebelum tanggal mulai');
  const entries = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, k === 'waktu_makan' ? JSON.stringify(v) : v]);
  if (entries.length) await query(`UPDATE diet_order SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'diet_order', entitasId: id, data: b });
  ok(res, await queryOne('SELECT * FROM diet_order WHERE id = ?', [id]));
});

router.post('/order/:id/selesai', requirePermission('gizi.kelola', 'rme.tulis'), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const r = await query("UPDATE diet_order SET status = 'SELESAI', tanggal_selesai = GREATEST(tanggal_mulai, CURDATE()) WHERE id = ? AND status = 'AKTIF'", [id], conn);
    if (!r.affectedRows) throw NotFound('Order diet aktif');
    await buangDistribusiTertunda(id, conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'diet_order', entitasId: id, data: { status: 'SELESAI' } });
  ok(res, { id });
});

// ---- Distribusi -------------------------------------------------------------
const genSchema = z.object({ tanggal: zx.date(), waktu_makan: z.enum(WAKTU), unit_id: zx.optId() });

router.post('/distribusi/generate', requirePermission('gizi.kelola'), validate({ body: genSchema }), async (req, res) => {
  const { tanggal, waktu_makan, unit_id } = req.body;
  // Urutan sesuai placeholder: SELECT (tanggal, waktu) · mulai ≤ · selesai ≥ · JSON waktu · tgl daftar ≤
  const params = [tanggal, waktu_makan, tanggal, tanggal, waktu_makan, tanggal];
  let unitSql = '';
  if (unit_id) {
    unitSql = 'AND k.unit_id = ?';
    params.push(unit_id);
  }
  // INSERT IGNORE + UNIQUE(order, tanggal, waktu) → aman diklik berulang (idempoten).
  const r = await query(
    `INSERT IGNORE INTO gizi_distribusi (tanggal, waktu_makan, diet_order_id, kunjungan_id, unit_id, bed_label)
     SELECT ?, ?, d.id, k.id, k.unit_id, CONCAT(km.nama, ' — ', tt.kode)
       FROM diet_order d
       JOIN kunjungan k ON k.id = d.kunjungan_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
      WHERE d.status = 'AKTIF' AND d.tanggal_mulai <= ? AND (d.tanggal_selesai IS NULL OR d.tanggal_selesai >= ?)
        AND JSON_CONTAINS(d.waktu_makan, JSON_QUOTE(?)) AND d.bentuk_makanan <> 'PUASA'
        AND k.jenis = 'RI' AND k.status = 'DILAYANI' AND DATE(k.waktu_daftar) <= ? ${unitSql}`,
    params,
  );
  ok(res, { dibuat: r.affectedRows });
});

router.get('/distribusi', requirePermission('gizi.lihat'), async (req, res) => {
  const where = ['g.tanggal = ?'];
  const params = [tgl(req.query.tanggal)];
  if (req.query.waktu_makan) {
    if (!WAKTU.includes(String(req.query.waktu_makan))) throw BadRequest('Waktu makan tidak dikenal');
    where.push('g.waktu_makan = ?');
    params.push(String(req.query.waktu_makan));
  }
  if (req.query.unit_id) {
    where.push('g.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  if (req.query.status) {
    if (!STATUS_DIST.includes(String(req.query.status))) throw BadRequest('Status distribusi tidak dikenal');
    where.push('g.status = ?');
    params.push(String(req.query.status));
  }
  const rows = await query(
    `SELECT g.*, u.nama AS unit_nama, p.no_rm, p.nama AS pasien_nama, p.tanggal_lahir, p.jenis_kelamin, p.alergi AS alergi_pasien,
            d.jenis_diet, r.nama AS jenis_diet_nama, d.bentuk_makanan, d.kalori, d.alergi, d.pantangan, d.catatan AS catatan_diet
       FROM gizi_distribusi g
       JOIN diet_order d ON d.id = g.diet_order_id
       JOIN kunjungan k ON k.id = g.kunjungan_id
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = g.unit_id
       LEFT JOIN referensi r ON r.kategori = 'DIET' AND r.kode = d.jenis_diet
      WHERE ${where.join(' AND ')}
      ORDER BY u.nama, g.bed_label, FIELD(g.waktu_makan, 'PAGI','SNACK_PAGI','SIANG','SNACK_SORE','MALAM')
      LIMIT 1000`,
    params,
  );
  ok(res, rows);
});

// "" → null (belum dinilai), BUKAN 0 (= habis dimakan).
const nilaiComstock = zx.optNum(z.number().refine((v) => SKALA_COMSTOCK.includes(v), `Sisa makanan harus salah satu dari ${SKALA_COMSTOCK.join('/')} %`));
const distribusiPatchSchema = z.object({
  status: z.enum(STATUS_DIST).optional(),
  sisa_persen: nilaiComstock.nullable().optional(),
  sisa_komponen: z
    .object(Object.fromEntries(KOMPONEN_MAKANAN.map((k) => [k, nilaiComstock.nullable().optional()])))
    .strict()
    .nullable()
    .optional(),
  catatan: zx.optStr(255),
});

router.patch(
  '/distribusi/:id',
  requirePermission('gizi.kelola'),
  validate({ body: distribusiPatchSchema }),
  async (req, res) => {
    const id = paramId(req);
    const b = { ...req.body };
    const cur = await queryOne('SELECT id, status, diantar_at FROM gizi_distribusi WHERE id = ?', [id]);
    if (!cur) throw NotFound('Distribusi');
    // Sisa per komponen tanpa sisa total → hitung otomatis (dibulatkan ke skala Comstock).
    if (b.sisa_komponen && b.sisa_persen === undefined) b.sisa_persen = sisaDariKomponen(b.sisa_komponen);
    const statusAkhir = b.status ?? cur.status;
    if ((b.sisa_persen != null || b.sisa_komponen) && statusAkhir !== 'DIANTAR') throw Conflict('Sisa makanan dicatat setelah makanan berstatus "Diantar"');
    const entries = Object.entries(b)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, k === 'sisa_komponen' && v !== null ? JSON.stringify(v) : v]);
    if (b.status === 'DIANTAR' && !cur.diantar_at) entries.push(['diantar_at', formatDateTime()]);
    if (b.status && b.status !== 'DIANTAR') entries.push(['diantar_at', null], ['sisa_persen', null], ['sisa_komponen', null]);
    if (!entries.length) throw BadRequest('Tidak ada perubahan');
    const uniq = [...new Map(entries.map((e) => [e[0], e])).values()];
    await query(`UPDATE gizi_distribusi SET ${uniq.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...uniq.map(([, v]) => v), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'gizi_distribusi', entitasId: id, data: b });
    ok(res, await queryOne('SELECT * FROM gizi_distribusi WHERE id = ?', [id]));
  },
);

router.get('/produksi', requirePermission('gizi.lihat'), async (req, res) => {
  const params = [tgl(req.query.tanggal)];
  let w = '';
  if (req.query.waktu_makan) {
    if (!WAKTU.includes(String(req.query.waktu_makan))) throw BadRequest('Waktu makan tidak dikenal');
    w = 'AND g.waktu_makan = ?';
    params.push(String(req.query.waktu_makan));
  }
  if (req.query.unit_id) {
    w += ' AND g.unit_id = ?';
    params.push(Number(req.query.unit_id));
  }
  ok(res, await query(
    `SELECT g.waktu_makan, d.jenis_diet, r.nama AS jenis_diet_nama, d.bentuk_makanan, COUNT(*) AS porsi
       FROM gizi_distribusi g JOIN diet_order d ON d.id = g.diet_order_id
       LEFT JOIN referensi r ON r.kategori = 'DIET' AND r.kode = d.jenis_diet
      WHERE g.tanggal = ? ${w}
      GROUP BY g.waktu_makan, d.jenis_diet, r.nama, d.bentuk_makanan
      ORDER BY FIELD(g.waktu_makan, 'PAGI','SNACK_PAGI','SIANG','SNACK_SORE','MALAM'), porsi DESC`,
    params,
  ));
});

/**
 * Laporan sisa makanan (metode Comstock, taksiran visual). SPM RS: sisa ≤ 20 %.
 * Hanya porsi yang sudah DIANTAR & sisa-nya tercatat yang dihitung.
 */
router.get('/sisa-makanan', requirePermission('gizi.lihat'), async (req, res) => {
  const sampai = tgl(req.query.sampai);
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dari ?? '')) ? String(req.query.dari) : sampai;
  if (dari > sampai) throw BadRequest('Tanggal awal melewati tanggal akhir');
  const hari = (Date.parse(sampai) - Date.parse(dari)) / 86_400_000;
  if (hari > 92) throw BadRequest('Rentang laporan maksimal 3 bulan');
  const where = ["g.tanggal BETWEEN ? AND ?", "g.status = 'DIANTAR'"];
  const params = [dari, sampai];
  if (req.query.unit_id) {
    where.push('g.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  const w = where.join(' AND ');
  const agg = `COUNT(*) AS porsi, COUNT(g.sisa_persen) AS tercatat, ROUND(AVG(g.sisa_persen), 1) AS rata_sisa,
               SUM(g.sisa_persen > ${AMBANG_SISA_PERSEN}) AS porsi_sisa_tinggi`;
  const base = `FROM gizi_distribusi g JOIN diet_order d ON d.id = g.diet_order_id JOIN unit u ON u.id = g.unit_id
                LEFT JOIN referensi r ON r.kategori = 'DIET' AND r.kode = d.jenis_diet WHERE ${w}`;
  const [ringkas, perUnit, perDiet, perWaktu, pasien] = await Promise.all([
    queryOne(`SELECT ${agg} ${base}`, params),
    query(`SELECT g.unit_id, u.nama AS unit_nama, ${agg} ${base} GROUP BY g.unit_id, u.nama ORDER BY u.nama`, params),
    query(`SELECT d.jenis_diet, r.nama AS jenis_diet_nama, ${agg} ${base} GROUP BY d.jenis_diet, r.nama ORDER BY rata_sisa DESC`, params),
    query(`SELECT g.waktu_makan, ${agg} ${base} GROUP BY g.waktu_makan ORDER BY FIELD(g.waktu_makan, 'PAGI','SNACK_PAGI','SIANG','SNACK_SORE','MALAM')`, params),
    // Pasien dengan rata-rata sisa ≥ 50 % (asupan < 50 %) → perlu monitoring & evaluasi gizi.
    query(
      `SELECT g.kunjungan_id, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama, ${agg}
         ${base.replace('JOIN unit u', 'JOIN kunjungan k ON k.id = g.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u')}
        GROUP BY g.kunjungan_id, p.no_rm, p.nama, u.nama HAVING rata_sisa >= 50 ORDER BY rata_sisa DESC LIMIT 100`,
      params,
    ),
  ]);
  const num = (r) => ({ ...r, porsi: Number(r.porsi), tercatat: Number(r.tercatat), rata_sisa: r.rata_sisa == null ? null : Number(r.rata_sisa), porsi_sisa_tinggi: Number(r.porsi_sisa_tinggi ?? 0) });
  const rk = num(ringkas);
  ok(res, {
    dari,
    sampai,
    ambang_persen: AMBANG_SISA_PERSEN,
    ringkasan: { ...rk, memenuhi_spm: rk.rata_sisa == null ? null : rk.rata_sisa <= AMBANG_SISA_PERSEN },
    per_unit: perUnit.map(num),
    per_diet: perDiet.map(num),
    per_waktu: perWaktu.map(num),
    pasien_asupan_kurang: pasien.map(num),
  });
});

export default { prefix: '/gizi', router };
