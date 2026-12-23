/**
 * JASA PELAYANAN BERBASIS ATURAN (remunerasi indeks/poin/tim) — /api/v1/jaspel   (P2-16)
 *
 * Sumber pool: komponen `jasa_pelayanan` tarif tindakan (tarif_layanan) × qty pada bulan layanan,
 * DITAGIH (semua tindakan kunjungan non-batal) atau DIBAYAR (hanya tindakan di tagihan LUNAS),
 * × persen_dibagi. Distribusi: lihat jaspel.engine.js. Hasil yang DITETAPKAN dibaca saat
 * penggajian menghitung slip (item JASPEL). Periode tanpa penetapan = perilaku lama (% periode).
 *
 *   GET    /opsi                                 referensi peran, kategori layanan, profesi
 *   GET    /faktor            POST /faktor       PATCH /faktor/:id
 *   GET    /faktor/:id/ref    PUT /faktor/:id/ref   nilai faktor per grade/jabatan
 *   GET    /indeks?q=&unit_id=                   indeks & poin pegawai aktif
 *   PUT    /indeks/:pegawaiId { nilai: { [faktor_id]: number|null } }   (null = kembali ke bawaan)
 *   GET    /aturan            POST /aturan       PATCH /aturan/:id   DELETE /aturan/:id
 *   POST   /simulasi { gaji_periode_id, sumber_pool, persen_dibagi, geser_bulan }   pratinjau (tidak disimpan)
 *   GET    /periode/:gajiPeriodeId               distribusi yang sudah ditetapkan (null bila belum)
 *   POST   /periode/:gajiPeriodeId/tetapkan      simpan distribusi → slip memakai hasil ini (periode → DRAFT)
 *   DELETE /periode/:gajiPeriodeId/tetapkan      batalkan (kembali ke % periode)
 *   …/mitra                                      penyaluran porsi dokter mitra (bukan pegawai) + PPh 21 — mitra.js (N2-08)
 *
 * Izin: jaspel.lihat (baca) · jaspel.kelola (ubah & tetapkan). Data penghasilan = rahasia.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_PEGAWAI_SQL } from '../sdm/common.js';
import { PERAN, PERAN_LABEL, cekPorsi, hitungPoin } from './jaspel.engine.js';
import { distribusiTersimpan, getPeriodeGaji, hitungDistribusi, konteksIndeks } from './jaspel.service.js';
import { assertTanpaMitraAktif, mitraRouter } from './mitra.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('jaspel.lihat', 'jaspel.kelola');
const KELOLA = requirePermission('jaspel.kelola');

const KATEGORI_LAYANAN = ['ADMINISTRASI', 'KONSULTASI', 'TINDAKAN', 'OPERASI', 'LAB', 'RADIOLOGI', 'KAMAR', 'VISITE', 'GIZI', 'LAINNYA'];
const PROFESI = ['DOKTER', 'DOKTER_SPESIALIS', 'DOKTER_GIGI', 'PERAWAT', 'BIDAN', 'APOTEKER', 'TTK', 'ANALIS', 'RADIOGRAFER', 'NUTRISIONIS', 'FISIOTERAPIS', 'LAINNYA'];

router.get('/opsi', LIHAT, async (_req, res) => {
  const kategori = await query("SELECT DISTINCT kategori FROM layanan WHERE deleted_at IS NULL ORDER BY kategori");
  return ok(res, {
    peran: PERAN.map((p) => ({ value: p, label: PERAN_LABEL[p] })),
    kategori_layanan: [...new Set([...KATEGORI_LAYANAN, ...kategori.map((k) => k.kategori)])].map((k) => ({ value: k, label: k })),
    profesi: PROFESI.map((p) => ({ value: p, label: p.replace(/_/g, ' ') })),
  });
});

// =============================================================================
// FAKTOR INDEKS
// =============================================================================
const faktorSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,20}$/, 'Huruf besar, angka, garis bawah (2–20)'),
  nama: zx.str(100),
  bobot: zx.num(z.number().min(0, 'Tidak boleh negatif').max(100)),
  sumber: z.enum(['MANUAL', 'GRADE', 'JABATAN']).default('MANUAL'),
  nilai_default: zx.numOr(0, z.number().min(0).max(1000)),
  keterangan: zx.optStr(255),
  urutan: zx.numOr(0, z.number().int().min(0).max(9999)),
  aktif: zx.bool().default(true),
}).strict();

router.get('/faktor', LIHAT, async (_req, res) => ok(res, await query('SELECT * FROM jaspel_faktor ORDER BY urutan, id')));

router.post('/faktor', KELOLA, validate({ body: faktorSchema }), async (req, res) => {
  const b = req.body;
  if (await queryOne('SELECT id FROM jaspel_faktor WHERE kode = ?', [b.kode])) throw Conflict('Kode faktor sudah dipakai');
  const r = await query('INSERT INTO jaspel_faktor (kode, nama, bobot, sumber, nilai_default, keterangan, urutan, aktif) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [b.kode, b.nama, b.bobot, b.sumber, b.nilai_default, b.keterangan ?? null, b.urutan, b.aktif ? 1 : 0]);
  await audit(req, { aksi: 'CREATE', entitas: 'jaspel_faktor', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM jaspel_faktor WHERE id = ?', [r.insertId]));
});

router.patch('/faktor/:id', KELOLA, validate({ body: partialUpdate(faktorSchema.omit({ kode: true })).strict() }), async (req, res) => {
  const id = paramId(req);
  const e = Object.entries(req.body).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (!e.length) throw BadRequest('Tidak ada perubahan');
  const r = await query(`UPDATE jaspel_faktor SET ${e.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), id]);
  if (!r.affectedRows) throw NotFound('Faktor indeks');
  await audit(req, { aksi: 'UPDATE', entitas: 'jaspel_faktor', entitasId: id, data: req.body });
  return ok(res, await queryOne('SELECT * FROM jaspel_faktor WHERE id = ?', [id]));
});

router.get('/faktor/:id/ref', LIHAT, async (req, res) => {
  const f = await queryOne('SELECT id, sumber FROM jaspel_faktor WHERE id = ?', [paramId(req)]);
  if (!f) throw NotFound('Faktor indeks');
  if (f.sumber === 'MANUAL') return ok(res, []);
  const tabel = f.sumber === 'GRADE' ? 'sdm_grade' : 'sdm_jabatan';
  const rows = await query(
    `SELECT x.id AS ref_id, x.kode, x.nama, r.nilai FROM ${tabel} x
       LEFT JOIN jaspel_faktor_ref r ON r.faktor_id = ? AND r.ref_tipe = ? AND r.ref_id = x.id
      WHERE x.aktif = 1 ORDER BY x.kode`,
    [f.id, f.sumber],
  );
  return ok(res, rows.map((r) => ({ ...r, nilai: r.nilai == null ? null : Number(r.nilai) })));
});

router.put(
  '/faktor/:id/ref',
  KELOLA,
  validate({ body: z.object({ items: z.array(z.object({ ref_id: zx.id(), nilai: zx.optNum(z.number().min(0).max(1000)) })).max(500) }).strict() }),
  async (req, res) => {
    const id = paramId(req);
    const f = await queryOne('SELECT id, sumber FROM jaspel_faktor WHERE id = ?', [id]);
    if (!f) throw NotFound('Faktor indeks');
    if (f.sumber === 'MANUAL') throw BadRequest('Faktor bersumber MANUAL tidak memakai nilai per grade/jabatan');
    await transaction(async (conn) => {
      for (const it of req.body.items) {
        if (it.nilai == null) await query('DELETE FROM jaspel_faktor_ref WHERE faktor_id = ? AND ref_tipe = ? AND ref_id = ?', [id, f.sumber, it.ref_id], conn);
        else await query('INSERT INTO jaspel_faktor_ref (faktor_id, ref_tipe, ref_id, nilai) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai)', [id, f.sumber, it.ref_id, it.nilai], conn);
      }
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'jaspel_faktor_ref', entitasId: id, data: req.body });
    return ok(res, { id, jumlah: req.body.items.length });
  },
);

// =============================================================================
// INDEKS PEGAWAI
// =============================================================================
router.get('/indeks', LIHAT, async (req, res) => {
  const where = ['p.deleted_at IS NULL', 'p.aktif = 1'];
  const params = [];
  if (req.query.q) {
    where.push('(p.nama LIKE ? OR p.nip LIKE ?)');
    params.push(likeParam(String(req.query.q)), likeParam(String(req.query.q)));
  }
  if (req.query.unit_id) {
    where.push('p.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  const [peg, ix] = await Promise.all([
    query(
      `SELECT p.id, p.nip, ${NAMA_PEGAWAI_SQL('p')} AS nama, p.unit_id, u.nama AS unit_nama, p.grade_id, g.nama AS grade_nama, p.jabatan_id, j.nama AS jabatan_nama, n.profesi
         FROM sdm_pegawai p LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN sdm_grade g ON g.id = p.grade_id
         LEFT JOIN sdm_jabatan j ON j.id = p.jabatan_id LEFT JOIN nakes n ON n.id = p.nakes_id
        WHERE ${where.join(' AND ')} ORDER BY p.nama LIMIT 500`,
      params,
    ),
    konteksIndeks(),
  ]);
  return ok(res, {
    faktor: ix.faktor,
    rows: peg.map((p) => {
      const { poin, rincian } = hitungPoin(p, ix.faktor, ix.ref, ix.khusus);
      const khusus = Object.fromEntries(ix.faktor.filter((f) => ix.khusus.has(`${p.id}:${f.id}`)).map((f) => [f.kode, true]));
      return { ...p, poin, nilai: rincian, khusus };
    }),
  });
});

router.put(
  '/indeks/:pegawaiId',
  KELOLA,
  validate({ body: z.object({ nilai: z.record(z.string().regex(/^\d+$/, 'ID faktor tidak valid'), zx.optNum(z.number().min(0, 'Tidak boleh negatif').max(1000))) }).strict() }),
  async (req, res) => {
    const pegawaiId = paramId(req, 'pegawaiId');
    if (!(await queryOne('SELECT id FROM sdm_pegawai WHERE id = ? AND deleted_at IS NULL', [pegawaiId]))) throw NotFound('Pegawai');
    const ids = Object.keys(req.body.nilai).map(Number);
    if (ids.length) {
      const ada = await query('SELECT id FROM jaspel_faktor WHERE id IN (?)', [ids]);
      if (ada.length !== ids.length) throw BadRequest('Faktor indeks tidak dikenal');
    }
    await transaction(async (conn) => {
      for (const [fid, v] of Object.entries(req.body.nilai)) {
        if (v == null) await query('DELETE FROM jaspel_indeks_pegawai WHERE pegawai_id = ? AND faktor_id = ?', [pegawaiId, Number(fid)], conn);
        else await query('INSERT INTO jaspel_indeks_pegawai (pegawai_id, faktor_id, nilai, updated_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)', [pegawaiId, Number(fid), v, req.user.id], conn);
      }
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'jaspel_indeks_pegawai', entitasId: pegawaiId, data: req.body });
    return ok(res, { pegawai_id: pegawaiId });
  },
);

// =============================================================================
// ATURAN DISTRIBUSI
// =============================================================================
const peranSchema = z.object({
  peran: z.enum(PERAN, { error: 'Peran tidak valid' }),
  profesi: z.preprocess((v) => (v === '' ? null : v), z.enum(PROFESI).nullable().optional()),
  persen: zx.num(z.number().gt(0, 'Porsi harus > 0').max(100, 'Maksimal 100%')),
});
const aturanSchema = z.object({
  nama: zx.str(120, 'Nama aturan wajib diisi'),
  layanan_id: zx.optId(),
  kategori_layanan: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toUpperCase().regex(/^[A-Z_]{2,20}$/, 'Kategori tidak valid').nullable().optional()),
  unit_id: zx.optId(),
  aktif: zx.bool().default(true),
  catatan: zx.optStr(255),
  peran: z.array(peranSchema).min(1, 'Isi minimal satu porsi peran').max(12),
}).strict();

const SELECT_ATURAN = `SELECT a.*, l.nama AS layanan_nama, u.nama AS unit_nama FROM jaspel_aturan a LEFT JOIN layanan l ON l.id = a.layanan_id LEFT JOIN unit u ON u.id = a.unit_id`;
async function aturanLengkap(where, params) {
  const rows = await query(`${SELECT_ATURAN} WHERE a.deleted_at IS NULL${where} ORDER BY a.aktif DESC, (a.layanan_id IS NULL), (a.kategori_layanan IS NULL), (a.unit_id IS NULL), a.nama`, params);
  if (!rows.length) return rows;
  const peran = await query('SELECT * FROM jaspel_aturan_peran WHERE aturan_id IN (?) ORDER BY urutan, id', [rows.map((r) => r.id)]);
  return rows.map((r) => ({ ...r, peran: peran.filter((p) => p.aturan_id === r.id).map((p) => ({ peran: p.peran, profesi: p.profesi, persen: Number(p.persen) })) }));
}

async function cekReferensiAturan(b) {
  const msg = cekPorsi(b.peran);
  if (msg) throw BadRequest(msg);
  if (b.layanan_id && !(await queryOne('SELECT id FROM layanan WHERE id = ? AND deleted_at IS NULL', [b.layanan_id]))) throw BadRequest('Layanan tidak ditemukan');
  if (b.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id]))) throw BadRequest('Unit tidak ditemukan');
}

async function simpanPeran(conn, aturanId, peran) {
  await query('DELETE FROM jaspel_aturan_peran WHERE aturan_id = ?', [aturanId], conn);
  let i = 0;
  for (const p of peran) await query('INSERT INTO jaspel_aturan_peran (aturan_id, peran, profesi, persen, urutan) VALUES (?, ?, ?, ?, ?)', [aturanId, p.peran, p.peran === 'TIM_UNIT' ? (p.profesi ?? null) : null, p.persen, i++], conn);
}

router.get('/aturan', LIHAT, async (_req, res) => ok(res, await aturanLengkap('', [])));

router.post('/aturan', KELOLA, validate({ body: aturanSchema }), async (req, res) => {
  const b = req.body;
  await cekReferensiAturan(b);
  const id = await transaction(async (conn) => {
    const r = await query('INSERT INTO jaspel_aturan (nama, layanan_id, kategori_layanan, unit_id, aktif, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [b.nama, b.layanan_id ?? null, b.kategori_layanan ?? null, b.unit_id ?? null, b.aktif ? 1 : 0, b.catatan ?? null, req.user.id], conn);
    await simpanPeran(conn, r.insertId, b.peran);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'jaspel_aturan', entitasId: id, data: b });
  return created(res, (await aturanLengkap(' AND a.id = ?', [id]))[0]);
});

router.patch('/aturan/:id', KELOLA, validate({ body: partialUpdate(aturanSchema).strict() }), async (req, res) => {
  const id = paramId(req);
  const lama = (await aturanLengkap(' AND a.id = ?', [id]))[0];
  if (!lama) throw NotFound('Aturan jasa pelayanan');
  const b = req.body;
  await cekReferensiAturan({ ...lama, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) });
  await transaction(async (conn) => {
    const e = Object.entries(b).filter(([k, v]) => k !== 'peran' && v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
    if (e.length) await query(`UPDATE jaspel_aturan SET ${e.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), id], conn);
    if (b.peran) await simpanPeran(conn, id, b.peran);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jaspel_aturan', entitasId: id, data: b });
  return ok(res, (await aturanLengkap(' AND a.id = ?', [id]))[0]);
});

router.delete('/aturan/:id', KELOLA, async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE jaspel_aturan SET deleted_at = NOW(), aktif = 0 WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Aturan jasa pelayanan');
  await audit(req, { aksi: 'DELETE', entitas: 'jaspel_aturan', entitasId: id });
  return ok(res, { id });
});

// =============================================================================
// SIMULASI & PENETAPAN
// =============================================================================
const opsiSchema = z.object({
  sumber_pool: z.enum(['DITAGIH', 'DIBAYAR']).default('DITAGIH'),
  persen_dibagi: zx.num(z.number().min(0, 'Isi 0–100').max(100, 'Isi 0–100')).default(100),
  geser_bulan: zx.numOr(0, z.number().int().min(0).max(1)),
});

router.post('/simulasi', LIHAT, validate({ body: opsiSchema.extend({ gaji_periode_id: zx.id('Periode gaji wajib dipilih') }).strict() }), async (req, res) => {
  const periode = await getPeriodeGaji(undefined, req.body.gaji_periode_id);
  return ok(res, await hitungDistribusi(undefined, periode, req.body));
});

// Pilihan periode gaji untuk tab Simulasi. Peran Keuangan/Manajemen punya jaspel.lihat tetapi tidak
// gaji.lihat → dulu memanggil /penggajian/periode (403) dan dropdown tampil "Belum ada periode".
const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
router.get('/periode-gaji', LIHAT, async (_req, res) => {
  const rows = await query('SELECT id, tahun, bulan, status FROM gaji_periode ORDER BY tahun DESC, bulan DESC LIMIT 60');
  return ok(res, rows.map((r) => ({ ...r, nama: `${NAMA_BULAN[r.bulan - 1]} ${r.tahun}` })));
});

router.get('/periode/:gajiPeriodeId', LIHAT, async (req, res) => {
  const id = paramId(req, 'gajiPeriodeId');
  const p = await getPeriodeGaji(undefined, id);
  return ok(res, { periode: { id: p.id, tahun: p.tahun, bulan: p.bulan, status: p.status, jasa_pelayanan_persen: Number(p.jasa_pelayanan_persen) }, distribusi: await distribusiTersimpan(id) });
});

function assertPeriodeBisaDiubah(p) {
  if (!['DRAFT', 'DIHITUNG'].includes(p.status)) throw Conflict(`Periode gaji berstatus ${p.status} — batalkan persetujuan gaji terlebih dahulu`);
}

router.post('/periode/:gajiPeriodeId/tetapkan', KELOLA, validate({ body: opsiSchema.strict() }), async (req, res) => {
  const id = paramId(req, 'gajiPeriodeId');
  const ringkas = await transaction(async (conn) => {
    const p = await getPeriodeGaji(conn, id, { lock: true });
    assertPeriodeBisaDiubah(p);
    await assertTanpaMitraAktif(conn, id);
    const h = await hitungDistribusi(conn, p, req.body);
    await query('DELETE FROM jaspel_periode WHERE gaji_periode_id = ?', [id], conn);
    const r = await query(
      `INSERT INTO jaspel_periode (gaji_periode_id, bulan_layanan, sumber_pool, persen_dibagi, jumlah_tindakan, total_jasa, total_pool, total_tersalur, total_tidak_tersalur, ringkasan, ditetapkan_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, h.bulan_layanan, h.sumber_pool, h.persen_dibagi, h.jumlah_tindakan, h.total_jasa, h.total_pool, h.total_tersalur, h.total_tidak_tersalur,
        JSON.stringify({ per_aturan: h.per_aturan, tidak_tersalur: h.tidak_tersalur, geser_bulan: h.geser_bulan }), req.user.id],
      conn,
    );
    for (const x of h.hasil) {
      await query('INSERT INTO jaspel_hasil (jaspel_periode_id, pegawai_id, poin, langsung, tim, kebersamaan, total, jumlah_tindakan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [r.insertId, x.pegawai_id, x.poin, x.langsung, x.tim, x.kebersamaan, x.total, x.jumlah_tindakan], conn);
    }
    // Slip yang sudah dihitung menjadi basi → wajib hitung ulang sebelum disetujui.
    if (p.status === 'DIHITUNG') await query("UPDATE gaji_periode SET status = 'DRAFT' WHERE id = ?", [id], conn);
    return { bulan_layanan: h.bulan_layanan, total_pool: h.total_pool, total_tersalur: h.total_tersalur, total_tidak_tersalur: h.total_tidak_tersalur, pegawai: h.hasil.length };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jaspel_periode', entitasId: id, data: { tetapkan: true, ...req.body, ...ringkas } });
  return ok(res, await distribusiTersimpan(id));
});

router.delete('/periode/:gajiPeriodeId/tetapkan', KELOLA, async (req, res) => {
  const id = paramId(req, 'gajiPeriodeId');
  await transaction(async (conn) => {
    const p = await getPeriodeGaji(conn, id, { lock: true });
    assertPeriodeBisaDiubah(p);
    await assertTanpaMitraAktif(conn, id);
    const r = await query('DELETE FROM jaspel_periode WHERE gaji_periode_id = ?', [id], conn);
    if (!r.affectedRows) throw NotFound('Distribusi jasa pelayanan periode ini');
    if (p.status === 'DIHITUNG') await query("UPDATE gaji_periode SET status = 'DRAFT' WHERE id = ?", [id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'jaspel_periode', entitasId: id });
  return ok(res, { gaji_periode_id: id });
});

// Penyaluran jasa dokter mitra (bukan pegawai) dengan pemotongan PPh 21 & jurnal (N2-08).
router.use(mitraRouter);

export default { prefix: '/jaspel', router };
