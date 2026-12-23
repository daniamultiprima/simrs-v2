/**
 * KEPATUHAN KRIS & SARANA TEMPAT TIDUR — /api/v1/kris   (backlog P1-07)
 *
 * KRIS dimodelkan sebagai ATRIBUT KAMAR (bukan baris master `kelas`, lihat migrasi 630):
 *   GET   /kris/kriteria                  12 kriteria (Perpres 59/2024 Ps. 46A) + pengecualian
 *   GET   /kris/kamar?unit_id=&status=    kamar unit rawat + atribut KRIS + jumlah TT/JKN + peringatan data
 *   GET   /kris/kamar/:id                 detail + riwayat penilaian
 *   PATCH /kris/kamar/:id                 atribut: peruntukan KRIS, kapasitas, pembagian ruang, isolasi, pengecualian
 *   PUT   /kris/kamar/:id/alokasi-jkn     { bed_ids?, alokasi_jkn }   alokasi TT JKN (semua/sebagian TT kamar)
 *   POST  /kris/kamar/:id/penilaian       penilaian 12 kriteria (hasil per butir + penilai + tanggal)
 *   GET   /kris/penilaian/:pid            detail penilaian (cetak; bukti foto = lampiran entitas kamar_kris_penilaian)
 *   GET   /kris/laporan?unit_id=          skor sarana TT: % TT KRIS, % TT JKN, % TT isolasi vs target + per ruang & per kriteria
 *   GET   /kris/pengaturan · PUT /kris/pengaturan   target skor (kepemilikan RS, % KRIS/JKN/isolasi)
 *
 * Perubahan alokasi/kapasitas memicu event 'bed.berubah' → Aplicares (hanya TT alokasi JKN)
 * & SIRANAP disinkronkan ulang, layar TV kamar dimuat ulang.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { emitEvent } from '../../core/events.js';
import { formatDate } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { KRIS_DIKECUALIKAN, LABEL_JENIS_RAWAT, SQL_JENIS_RAWAT, isKrisDikecualikan } from '../rawat-inap/jenis-unit.js';
import { KRITERIA_KRIS, KODE_KRITERIA, MAKS_TT_KRIS, cekDataKriteria, skorPenilaian, skorSaranaTt, statusEfektif } from './kriteria.js';

registerLampiranEntitas('kamar_kris_penilaian', { lihat: ['kris.lihat', 'kris.kelola'], tulis: ['kris.kelola'], tipe: ['image', 'pdf'] });

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('kris.lihat', 'kris.kelola');
const kelola = requirePermission('kris.kelola');

export const PENGATURAN_SCHEMA = z.object({
  kepemilikan: z.enum(['PEMERINTAH', 'SWASTA']).default('SWASTA'),
  target_kris_persen: zx.numOr(40, z.number().min(0).max(100)),
  target_jkn_persen: zx.numOr(60, z.number().min(0).max(100)),
  target_isolasi_persen: zx.numOr(10, z.number().min(0).max(100)),
  maks_bed_kris: zx.numOr(MAKS_TT_KRIS, z.number().int().min(1).max(MAKS_TT_KRIS)),
});

export async function getPengaturanKris() {
  const row = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'sarana_tt'");
  const nilai = typeof row?.nilai === 'string' ? JSON.parse(row.nilai) : (row?.nilai ?? {});
  const r = PENGATURAN_SCHEMA.safeParse(nilai);
  return r.success ? r.data : PENGATURAN_SCHEMA.parse({});
}

const SELECT_KAMAR = `
  SELECT km.id, km.kode, km.nama, km.unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis, km.kelas_id, kl.kode AS kelas_kode, kl.nama AS kelas_nama,
         km.is_isolasi, km.jenis_isolasi, km.tekanan_negatif, km.kris_peruntukan, km.kris_status, km.kris_skor, km.kris_dinilai_at, km.kris_alasan_kecuali,
         km.kapasitas_maks, km.peruntukan_jk, km.peruntukan_usia,
         (SELECT COUNT(*) FROM tempat_tidur tt WHERE tt.kamar_id = km.id AND tt.aktif = 1) AS jumlah_tt,
         (SELECT COUNT(*) FROM tempat_tidur tt WHERE tt.kamar_id = km.id AND tt.aktif = 1 AND tt.alokasi_jkn = 1) AS tt_jkn,
         (SELECT COUNT(*) FROM tempat_tidur tt WHERE tt.kamar_id = km.id AND tt.aktif = 1 AND tt.status = 'TERISI') AS tt_terisi,
         (SELECT p.id FROM kamar_kris_penilaian p WHERE p.kamar_id = km.id ORDER BY p.tanggal DESC, p.id DESC LIMIT 1) AS penilaian_terakhir_id
    FROM kamar km JOIN unit u ON u.id = km.unit_id JOIN kelas kl ON kl.id = km.kelas_id
   WHERE km.aktif = 1 AND km.deleted_at IS NULL AND u.deleted_at IS NULL AND u.jenis IN (${SQL_JENIS_RAWAT})`;

/** Bentuk baris kamar + status efektif + peringatan data. */
function bentukKamar(r, maks) {
  if (!r) return null;
  const num = (v) => Number(v ?? 0);
  const row = { ...r, jumlah_tt: num(r.jumlah_tt), tt_jkn: num(r.tt_jkn), tt_terisi: num(r.tt_terisi) };
  const status = statusEfektif(row, isKrisDikecualikan);
  const peringatan = [];
  if (status !== 'DIKECUALIKAN') {
    for (const pesan of Object.values(cekDataKriteria(row, maks))) peringatan.push(pesan);
    if (row.kelas_kode === 'KRIS') peringatan.push('Kamar masih memakai kelas lama "KRIS" — pindahkan ke kelas tarif yang sesuai (Master → Kamar)');
    if (row.kris_peruntukan && status === 'BELUM_DINILAI') peringatan.push('Kamar KRIS belum dinilai 12 kriteria');
  }
  if (row.is_isolasi && !row.jenis_isolasi) peringatan.push('Jenis isolasi belum diisi');
  return {
    ...row,
    kris_status_efektif: status,
    alasan_kecuali: isKrisDikecualikan(row.unit_jenis) ? `${KRIS_DIKECUALIKAN[row.unit_jenis]} — dikecualikan dari KRIS (Perpres 59/2024 Ps. 46A)` : row.kris_alasan_kecuali,
    unit_jenis_label: LABEL_JENIS_RAWAT[row.unit_jenis] ?? row.unit_jenis,
    peringatan,
  };
}

router.get('/kriteria', lihat, async (_req, res) =>
  ok(res, { kriteria: KRITERIA_KRIS, maks_tt: MAKS_TT_KRIS, dikecualikan: Object.entries(KRIS_DIKECUALIKAN).map(([jenis, alasan]) => ({ jenis, label: LABEL_JENIS_RAWAT[jenis], alasan })) }),
);

router.get(
  '/kamar',
  lihat,
  validate({ query: z.object({ unit_id: zx.optId(), status: z.enum(['BELUM_DINILAI', 'MEMENUHI', 'BELUM_MEMENUHI', 'DIKECUALIKAN']).optional(), q: z.string().trim().max(60).optional() }) }),
  async (req, res) => {
    const { unit_id: unitId, status, q } = req.validQuery;
    const where = [];
    const params = [];
    if (unitId) {
      where.push('km.unit_id = ?');
      params.push(unitId);
    }
    if (q) {
      where.push('(km.nama LIKE ? OR km.kode LIKE ? OR u.nama LIKE ?)');
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like, like);
    }
    const peng = await getPengaturanKris();
    const rows = (await query(`${SELECT_KAMAR}${where.length ? ` AND ${where.join(' AND ')}` : ''} ORDER BY u.nama, km.nama LIMIT 500`, params)).map((r) => bentukKamar(r, peng.maks_bed_kris));
    return ok(res, status ? rows.filter((r) => r.kris_status_efektif === status) : rows);
  },
);

async function getKamar(id, maks) {
  const r = bentukKamar(await queryOne(`${SELECT_KAMAR} AND km.id = ?`, [id]), maks);
  if (!r) throw NotFound('Kamar');
  return r;
}

const bentukPenilaian = (p) => (p ? { ...p, hasil: typeof p.hasil === 'string' ? JSON.parse(p.hasil) : p.hasil } : null);

router.get('/kamar/:id', lihat, async (req, res) => {
  const peng = await getPengaturanKris();
  const kamar = await getKamar(paramId(req), peng.maks_bed_kris);
  const [penilaian, beds] = await Promise.all([
    query('SELECT p.*, pg.nama AS dibuat_oleh FROM kamar_kris_penilaian p LEFT JOIN pengguna pg ON pg.id = p.created_by WHERE p.kamar_id = ? ORDER BY p.tanggal DESC, p.id DESC LIMIT 50', [kamar.id]),
    query('SELECT id, kode, status, alokasi_jkn FROM tempat_tidur WHERE kamar_id = ? AND aktif = 1 ORDER BY kode', [kamar.id]),
  ]);
  return ok(res, { ...kamar, beds, penilaian: penilaian.map(bentukPenilaian) });
});

const atributSchema = z
  .object({
    kris_peruntukan: zx.bool().optional(),
    kapasitas_maks: zx.optNum(z.number().int('Bilangan bulat').min(1, 'Minimal 1').max(20, 'Maksimal 20')),
    peruntukan_jk: z.enum(['L', 'P', 'CAMPUR']).optional(),
    peruntukan_usia: z.enum(['DEWASA', 'ANAK', 'BAYI', 'CAMPUR']).optional(),
    is_isolasi: zx.bool().optional(),
    jenis_isolasi: z.preprocess((v) => (v === '' ? null : v), z.enum(['AIRBORNE', 'DROPLET', 'KONTAK', 'IMUNOKOMPROMI']).nullable().optional()),
    tekanan_negatif: zx.bool().optional(),
    dikecualikan: zx.bool().optional(),
    kris_alasan_kecuali: zx.optStr(255),
  })
  .refine((b) => !b.dikecualikan || b.kris_alasan_kecuali, { path: ['kris_alasan_kecuali'], message: 'Dasar pengecualian wajib diisi' })
  .refine((b) => !(b.tekanan_negatif && b.is_isolasi === false), { path: ['tekanan_negatif'], message: 'Tekanan negatif hanya untuk kamar isolasi' });

router.patch('/kamar/:id', kelola, validate({ body: atributSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const peng = await getPengaturanKris();
  const lama = await getKamar(id, peng.maks_bed_kris);
  const kris = b.kris_peruntukan ?? Boolean(lama.kris_peruntukan);
  const kapasitas = b.kapasitas_maks !== undefined ? b.kapasitas_maks : lama.kapasitas_maks;
  if (kris && kapasitas && kapasitas > peng.maks_bed_kris) throw ValidationError({ kapasitas_maks: `Kamar KRIS maksimal ${peng.maks_bed_kris} TT` });
  if (kapasitas && lama.jumlah_tt > kapasitas) throw ValidationError({ kapasitas_maks: `Kamar sudah berisi ${lama.jumlah_tt} TT aktif — nonaktifkan/pindahkan TT dulu` });
  const isolasi = b.is_isolasi ?? Boolean(lama.is_isolasi);
  if (isolasi && (b.jenis_isolasi === null || (b.jenis_isolasi === undefined && !lama.jenis_isolasi))) throw ValidationError({ jenis_isolasi: 'Jenis isolasi wajib diisi untuk kamar isolasi' });

  const set = {};
  for (const k of ['kapasitas_maks', 'peruntukan_jk', 'peruntukan_usia', 'jenis_isolasi']) if (b[k] !== undefined) set[k] = b[k];
  for (const k of ['kris_peruntukan', 'is_isolasi', 'tekanan_negatif']) if (b[k] !== undefined) set[k] = b[k] ? 1 : 0;
  if (b.is_isolasi === false) Object.assign(set, { jenis_isolasi: null, tekanan_negatif: 0 });
  if (kris && set.kapasitas_maks === undefined && !lama.kapasitas_maks) set.kapasitas_maks = peng.maks_bed_kris;
  if (b.dikecualikan === true) Object.assign(set, { kris_status: 'DIKECUALIKAN', kris_alasan_kecuali: b.kris_alasan_kecuali });
  if (b.dikecualikan === false && lama.kris_status === 'DIKECUALIKAN') {
    // Kembali dinilai: pakai hasil penilaian terakhir bila ada.
    const p = lama.penilaian_terakhir_id ? await queryOne('SELECT memenuhi FROM kamar_kris_penilaian WHERE id = ?', [lama.penilaian_terakhir_id]) : null;
    Object.assign(set, { kris_status: p ? (p.memenuhi ? 'MEMENUHI' : 'BELUM_MEMENUHI') : 'BELUM_DINILAI', kris_alasan_kecuali: null });
  }
  const entries = Object.entries(set);
  if (entries.length) await query(`UPDATE kamar SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'kamar_kris', entitasId: id, data: b });
  emitEvent('bed.berubah', { unitIds: [lama.unit_id] });
  emitEvent('display.berubah', { topik: 'kamar' });
  return ok(res, await getKamar(id, peng.maks_bed_kris));
});

router.put(
  '/kamar/:id/alokasi-jkn',
  kelola,
  validate({ body: z.object({ alokasi_jkn: zx.bool(), bed_ids: z.array(z.coerce.number().int().positive()).max(50).optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const kamar = await queryOne('SELECT id, unit_id FROM kamar WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!kamar) throw NotFound('Kamar');
    const { alokasi_jkn: jkn, bed_ids: bedIds } = req.body;
    const r = bedIds?.length
      ? await query('UPDATE tempat_tidur SET alokasi_jkn = ? WHERE kamar_id = ? AND id IN (?)', [jkn ? 1 : 0, id, bedIds])
      : await query('UPDATE tempat_tidur SET alokasi_jkn = ? WHERE kamar_id = ? AND aktif = 1', [jkn ? 1 : 0, id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'tempat_tidur_alokasi_jkn', entitasId: id, data: req.body });
    emitEvent('bed.berubah', { unitIds: [kamar.unit_id] });
    return ok(res, { kamar_id: id, diubah: r.affectedRows });
  },
);

const penilaianSchema = z.object({
  tanggal: zx.dateLalu('Tanggal verifikasi wajib diisi'),
  penilai: zx.str(150, 'Nama tim/petugas penilai wajib diisi'),
  hasil: z.partialRecord(z.enum(KODE_KRITERIA), z.object({ memenuhi: zx.bool(), catatan: zx.optStr(300) })),
  catatan: zx.optStr(1000),
}).superRefine((b, ctx) => {
  for (const k of KODE_KRITERIA) if (!b.hasil?.[k]) ctx.addIssue({ code: 'custom', path: ['hasil', k], message: `Kriteria ${k} belum dinilai` });
});

router.post('/kamar/:id/penilaian', kelola, validate({ body: penilaianSchema }), async (req, res) => {
  const id = paramId(req);
  const peng = await getPengaturanKris();
  const b = req.body;
  const out = await transaction(async (conn) => {
    const kamar = bentukKamar(await queryOne(`${SELECT_KAMAR} AND km.id = ? FOR UPDATE`, [id], conn), peng.maks_bed_kris);
    if (!kamar) throw NotFound('Kamar');
    if (kamar.kris_status_efektif === 'DIKECUALIKAN') throw Conflict('Kamar dikecualikan dari KRIS — ubah pengecualian dulu bila ingin dinilai');
    // Butir yang dapat dicek dari data sistem tidak boleh ditandai memenuhi bila data berkata lain.
    const tolak = {};
    for (const [kode, pesan] of Object.entries(cekDataKriteria(kamar, peng.maks_bed_kris))) if (b.hasil[kode]?.memenuhi) tolak[`hasil.${kode}`] = pesan;
    if (Object.keys(tolak).length) throw ValidationError(tolak);
    const s = skorPenilaian(b.hasil);
    const r = await query(
      'INSERT INTO kamar_kris_penilaian (kamar_id, tanggal, hasil, skor, memenuhi, penilai, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, b.tanggal, JSON.stringify(b.hasil), s.skor, s.memenuhi ? 1 : 0, b.penilai, b.catatan ?? null, req.user.id],
      conn,
    );
    // Penilaian lebih lama dari penilaian terakhir tidak mengubah status kamar (input susulan).
    const terbaru = await queryOne('SELECT id FROM kamar_kris_penilaian WHERE kamar_id = ? ORDER BY tanggal DESC, id DESC LIMIT 1', [id], conn);
    if (Number(terbaru.id) === Number(r.insertId)) {
      await query('UPDATE kamar SET kris_status = ?, kris_skor = ?, kris_dinilai_at = ? WHERE id = ?', [s.memenuhi ? 'MEMENUHI' : 'BELUM_MEMENUHI', s.skor, b.tanggal, id], conn);
    }
    return { id: r.insertId, unitId: kamar.unit_id, ...s };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kamar_kris_penilaian', entitasId: out.id, data: { kamar_id: id, tanggal: b.tanggal, skor: out.skor, memenuhi: out.memenuhi } });
  emitEvent('bed.berubah', { unitIds: [out.unitId] });
  return created(res, bentukPenilaian(await queryOne('SELECT * FROM kamar_kris_penilaian WHERE id = ?', [out.id])));
});

router.get('/penilaian/:pid', lihat, async (req, res) => {
  const p = await queryOne(
    `SELECT p.*, km.kode AS kamar_kode, km.nama AS kamar_nama, u.nama AS unit_nama, kl.nama AS kelas_nama, pg.nama AS dibuat_oleh,
            (SELECT COUNT(*) FROM tempat_tidur tt WHERE tt.kamar_id = km.id AND tt.aktif = 1) AS jumlah_tt
       FROM kamar_kris_penilaian p JOIN kamar km ON km.id = p.kamar_id JOIN unit u ON u.id = km.unit_id JOIN kelas kl ON kl.id = km.kelas_id
       LEFT JOIN pengguna pg ON pg.id = p.created_by WHERE p.id = ?`,
    [paramId(req, 'pid')],
  );
  if (!p) throw NotFound('Penilaian KRIS');
  return ok(res, { ...bentukPenilaian(p), kriteria: KRITERIA_KRIS });
});

// ---- Laporan skor sarana tempat tidur -----------------------------------------------------
router.get('/laporan', lihat, validate({ query: z.object({ unit_id: zx.optId() }) }), async (req, res) => {
  const peng = await getPengaturanKris();
  const unitId = req.validQuery.unit_id;
  const kamar = (await query(`${SELECT_KAMAR}${unitId ? ' AND km.unit_id = ?' : ''} ORDER BY u.nama, km.nama`, unitId ? [unitId] : [])).map((r) => bentukKamar(r, peng.maks_bed_kris));
  const penilaianIds = kamar.map((k) => k.penilaian_terakhir_id).filter(Boolean);
  const penilaian = penilaianIds.length ? await query('SELECT id, hasil FROM kamar_kris_penilaian WHERE id IN (?)', [penilaianIds]) : [];
  const hasilMap = new Map(penilaian.map((p) => [Number(p.id), typeof p.hasil === 'string' ? JSON.parse(p.hasil) : p.hasil]));

  const tt = { total: 0, kris: 0, jkn: 0, isolasi: 0, dikecualikan: 0, kris_peruntukan: 0 };
  const perUnit = new Map();
  const perStatus = { BELUM_DINILAI: 0, MEMENUHI: 0, BELUM_MEMENUHI: 0, DIKECUALIKAN: 0 };
  const perKriteria = Object.fromEntries(KODE_KRITERIA.map((k) => [k, { dinilai: 0, memenuhi: 0 }]));
  for (const k of kamar) {
    const s = k.kris_status_efektif;
    perStatus[s] += 1;
    tt.total += k.jumlah_tt;
    tt.jkn += k.tt_jkn;
    if (k.is_isolasi) tt.isolasi += k.jumlah_tt;
    if (s === 'MEMENUHI') tt.kris += k.jumlah_tt;
    if (s === 'DIKECUALIKAN') tt.dikecualikan += k.jumlah_tt;
    if (k.kris_peruntukan) tt.kris_peruntukan += k.jumlah_tt;
    if (!perUnit.has(k.unit_id)) perUnit.set(k.unit_id, { unit_id: k.unit_id, unit_nama: k.unit_nama, unit_jenis: k.unit_jenis_label, kamar: 0, tt: 0, tt_kris: 0, tt_jkn: 0, tt_isolasi: 0, tt_dikecualikan: 0 });
    const u = perUnit.get(k.unit_id);
    u.kamar += 1;
    u.tt += k.jumlah_tt;
    u.tt_jkn += k.tt_jkn;
    if (s === 'MEMENUHI') u.tt_kris += k.jumlah_tt;
    if (k.is_isolasi) u.tt_isolasi += k.jumlah_tt;
    if (s === 'DIKECUALIKAN') u.tt_dikecualikan += k.jumlah_tt;
    const h = hasilMap.get(Number(k.penilaian_terakhir_id));
    if (h && s !== 'DIKECUALIKAN') {
      for (const kode of KODE_KRITERIA) {
        perKriteria[kode].dinilai += 1;
        if (h[kode]?.memenuhi) perKriteria[kode].memenuhi += 1;
      }
    }
  }
  return ok(res, {
    tanggal: formatDate(),
    pengaturan: peng,
    tt,
    skor: skorSaranaTt(tt, peng),
    per_status: perStatus,
    per_unit: [...perUnit.values()],
    per_kriteria: KRITERIA_KRIS.map((k) => ({ kode: k.kode, label: k.label, ...perKriteria[k.kode] })),
    kamar_bermasalah: kamar.filter((k) => k.peringatan.length || k.kris_status_efektif === 'BELUM_MEMENUHI').map((k) => ({
      id: k.id, nama: k.nama, unit_nama: k.unit_nama, kris_status_efektif: k.kris_status_efektif, kris_skor: k.kris_skor, peringatan: k.peringatan,
    })),
  });
});

router.get('/pengaturan', lihat, async (_req, res) => ok(res, await getPengaturanKris()));
router.put('/pengaturan', kelola, validate({ body: PENGATURAN_SCHEMA }), async (req, res) => {
  await query(
    "INSERT INTO pengaturan (kunci, nilai, is_publik, updated_by) VALUES ('sarana_tt', ?, 0, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)",
    [JSON.stringify(req.body), req.user.id],
  );
  await audit(req, { aksi: 'UPDATE', entitas: 'pengaturan', entitasId: 'sarana_tt', data: req.body });
  return ok(res, await getPengaturanKris());
});

export default { prefix: '/kris', router };
