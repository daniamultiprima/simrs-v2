/**
 * MASTER TERMINOLOGI KLINIS (subset SNOMED CT / LOINC / Kemkes) & DATA KLINIS
 * BERKODE per kunjungan — dipasang di /api/v1/satusehat.
 *
 *   GET    /satusehat/terminologi?subset=&q=&aktif=&page=&limit=   cari (picker klinisi & halaman master)
 *   GET    /satusehat/terminologi/subset                           daftar subset + jumlah
 *   POST   /satusehat/terminologi                                  tambah kode (satusehat.mapping / master.kelola)
 *   PATCH  /satusehat/terminologi/:id                              ubah label/sinonim/pemetaan/aktif
 *
 *   GET    /satusehat/klinis/kunjungan/:kid                        data terkode kunjungan (+ status terkirim)
 *   POST   /satusehat/klinis/kunjungan/:kid                        { jenis, terminologi_id, teks?, waktu?, luaran_terminologi_id?, kualitatif? }
 *   DELETE /satusehat/klinis/kunjungan/:kid/:id                    hapus (ditolak bila sudah terkirim)
 *
 * Kode divalidasi dengan validator bersama (core/standar/klinis.js): SNOMED CT
 * (Verhoeff), LOINC (digit cek). Kode dikirim apa adanya ke SATUSEHAT oleh fase
 * KLINIS (bundle.builder.js#buildKlinis).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { zx } from '../../core/crud.js';
import { validLoinc, validSnomed } from '../../core/standar/klinis.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertAksesKunjungan, assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { now } from '../rme/rme.common.js';

export const SUBSET = ['KELUHAN', 'PROGNOSIS', 'KONDISI_PULANG', 'EDUKASI', 'TINDAK_LANJUT', 'DIET', 'TRIASE', 'TRANSPORTASI', 'RIWAYAT_KELUARGA', 'TUJUAN', 'RISIKO', 'RISIKO_LUARAN'];
const SISTEM = ['SNOMED', 'LOINC', 'KEMKES', 'KPTL'];

/** Jenis data terkode kunjungan → subset terminologi yang boleh dipakai. */
export const JENIS_SUBSET = {
  KELUHAN_UTAMA: 'KELUHAN',
  KELUHAN_PENYERTA: 'KELUHAN',
  PROGNOSIS: 'PROGNOSIS',
  KONDISI_PULANG: 'KONDISI_PULANG',
  EDUKASI: 'EDUKASI',
  // Playbook Rawat Inap v6.0 lanjutan (fase KLINIS_LANJUT, migrasi 681).
  RIWAYAT_KELUARGA: 'RIWAYAT_KELUARGA',
  TUJUAN_PERAWATAN: 'TUJUAN',
  PENILAIAN_RISIKO: 'RISIKO',
};
/** Tingkat risiko kualitatif (http://terminology.hl7.org/CodeSystem/risk-probability). */
export const KUALITATIF = ['negligible', 'low', 'moderate', 'high', 'certain'];
/** Jenis yang hanya boleh satu per kunjungan (baris baru menggantikan yang lama bila belum terkirim). */
const TUNGGAL = new Set(['KELUHAN_UTAMA', 'PROGNOSIS', 'KONDISI_PULANG']);

/** Validasi format kode per sistem (fungsi murni, diuji). */
export function kodeValid(sistem, kode) {
  const s = String(kode ?? '').trim();
  if (sistem === 'SNOMED') return validSnomed(s);
  if (sistem === 'LOINC') return validLoinc(s) || /^LA\d{1,6}-\d$/.test(s);
  if (sistem === 'KPTL') return /^\d{1,10}$/.test(s);
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$/.test(s);
}

const PILIH = ['rme.lihat', 'rme.tulis', 'satusehat.lihat', 'satusehat.mapping', 'master.kelola', 'gizi.lihat', 'igd.layani'];
const KELOLA = requirePermission('satusehat.mapping', 'master.kelola');

const terminologiSchema = z
  .object({
    subset: z.enum(SUBSET, { error: 'Subset tidak dikenal' }),
    sistem: z.enum(SISTEM, { error: 'Sistem kode tidak dikenal' }).default('SNOMED'),
    kode: zx.str(30, 'Kode wajib diisi'),
    display: zx.str(255, 'Display resmi wajib diisi (salin persis dari browser SNOMED/LOINC)'),
    nama: zx.str(255, 'Label Bahasa Indonesia wajib diisi'),
    sinonim: zx.optStr(500),
    kode_lokal: zx.optStr(40),
    urutan: zx.numOr(0, z.number().int().min(0).max(9999)),
    aktif: zx.bool().default(true),
  })
  .refine((b) => kodeValid(b.sistem, b.kode), { path: ['kode'], message: 'Format kode tidak valid untuk sistem ini (SNOMED: SCTID dengan digit cek; LOINC: nnnnn-n / LAnnnn-n)' });

const patchSchema = z.object({
  display: zx.str(255).optional(),
  nama: zx.str(255).optional(),
  sinonim: zx.optStr(500),
  kode_lokal: zx.optStr(40),
  urutan: zx.num(z.number().int().min(0).max(9999)).optional(),
  aktif: zx.bool().optional(),
});

export const terminologiRouter = Router();

terminologiRouter.get('/terminologi/subset', requirePermission(...PILIH), async (_req, res) => {
  const rows = await query('SELECT subset, COUNT(*) AS jumlah, SUM(aktif) AS aktif FROM terminologi GROUP BY subset ORDER BY subset');
  return ok(res, SUBSET.map((s) => ({ subset: s, jumlah: Number(rows.find((r) => r.subset === s)?.jumlah ?? 0), aktif: Number(rows.find((r) => r.subset === s)?.aktif ?? 0) })));
});

/** Opsi untuk Combobox klinisi: { value, label, kode, display, sistem } (maks 30, aktif saja). */
terminologiRouter.get('/terminologi/options', requirePermission(...PILIH), async (req, res) => {
  const s = String(req.query.subset ?? '').toUpperCase();
  if (!SUBSET.includes(s)) throw BadRequest('Subset tidak dikenal');
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const params = [s];
  let cari = '';
  if (q) {
    const l = likeParam(q);
    cari = 'AND (nama LIKE ? OR display LIKE ? OR sinonim LIKE ? OR kode LIKE ?)';
    params.push(l, l, l, `${q}%`);
  }
  const rows = await query(
    `SELECT MIN(id) AS id, sistem, kode, MIN(display) AS display, MIN(nama) AS nama, MIN(urutan) AS urutan FROM terminologi
      WHERE subset = ? AND aktif = 1 ${cari} GROUP BY sistem, kode ORDER BY urutan, nama LIMIT 30`,
    params,
  );
  return ok(res, rows.map((r) => ({ value: r.id, label: `${r.nama} — ${r.display}`, kode: r.kode, display: r.display, sistem: r.sistem })));
});

terminologiRouter.get('/terminologi', requirePermission(...PILIH), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { nama: 't.nama', kode: 't.kode', urutan: 't.urutan' }, defaultSort: 't.subset, t.urutan, t.id', defaultDir: 'ASC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.subset) {
    const s = String(req.query.subset).toUpperCase();
    if (!SUBSET.includes(s)) throw BadRequest('Subset tidak dikenal');
    where.push('t.subset = ?');
    params.push(s);
  }
  if (req.query.aktif !== 'semua') where.push('t.aktif = 1');
  if (paging.search) {
    where.push('(t.nama LIKE ? OR t.display LIKE ? OR t.sinonim LIKE ? OR t.kode LIKE ? OR t.kode_lokal = ?)');
    const l = likeParam(paging.search);
    params.push(l, l, l, `${paging.search}%`, paging.search);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT t.* FROM terminologi t ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM terminologi t ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

terminologiRouter.post('/terminologi', KELOLA, validate({ body: terminologiSchema }), async (req, res) => {
  const b = req.body;
  const ada = await queryOne('SELECT id FROM terminologi WHERE subset = ? AND sistem = ? AND kode = ? AND kode_lokal = ?', [b.subset, b.sistem, b.kode.trim(), b.kode_lokal ?? '']);
  if (ada) throw Conflict('Kode ini sudah ada di subset tersebut');
  const r = await query(
    'INSERT INTO terminologi (subset, sistem, kode, display, nama, sinonim, kode_lokal, urutan, aktif, sumber) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [b.subset, b.sistem, b.kode.trim(), b.display, b.nama, b.sinonim ?? null, b.kode_lokal ?? '', b.urutan, b.aktif ? 1 : 0, 'Input RS'],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'terminologi', entitasId: r.insertId, data: b });
  return created(res, { id: r.insertId });
});

terminologiRouter.patch('/terminologi/:id', KELOLA, validate({ body: patchSchema }), async (req, res) => {
  const id = paramId(req);
  const cur = await queryOne('SELECT * FROM terminologi WHERE id = ?', [id]);
  if (!cur) throw NotFound('Kode terminologi');
  const b = req.body;
  const set = [];
  const params = [];
  for (const col of ['display', 'nama', 'sinonim', 'kode_lokal', 'urutan', 'aktif']) {
    if (b[col] === undefined) continue;
    set.push(`${col} = ?`);
    params.push(col === 'aktif' ? (b[col] ? 1 : 0) : col === 'kode_lokal' ? (b[col] ?? '') : b[col]);
  }
  if (!set.length) return ok(res, { id });
  try {
    await query(`UPDATE terminologi SET ${set.join(', ')} WHERE id = ?`, [...params, id]);
  } catch (e) {
    if (e?.code === 'ER_DUP_ENTRY') throw Conflict('Kombinasi kode & pemetaan lokal sudah ada');
    throw e;
  }
  await audit(req, { aksi: 'UPDATE', entitas: 'terminologi', entitasId: id, data: b });
  return ok(res, { id });
});

// ---- Data klinis berkode per kunjungan --------------------------------------
const klinisSchema = z
  .object({
    jenis: z.enum(Object.keys(JENIS_SUBSET), { error: 'Jenis data tidak dikenal' }),
    terminologi_id: zx.id('Pilih kode dari daftar'),
    teks: zx.optStr(1000),
    waktu: zx.datetimeLalu().optional(),
    // Khusus PENILAIAN_RISIKO: luaran yang diprediksi (subset RISIKO_LUARAN, opsional) & tingkat risiko (wajib).
    luaran_terminologi_id: zx.optId(),
    kualitatif: z.enum(KUALITATIF, { error: 'Tingkat risiko tidak dikenal' }).optional().nullable(),
  })
  .refine((b) => b.jenis !== 'PENILAIAN_RISIKO' || Boolean(b.kualitatif), { path: ['kualitatif'], message: 'Tingkat risiko wajib dipilih' })
  .refine((b) => b.jenis === 'PENILAIAN_RISIKO' || (!b.kualitatif && !b.luaran_terminologi_id), { path: ['kualitatif'], message: 'Tingkat risiko & luaran hanya untuk penilaian risiko' });

async function aksesKunjungan(req, aksi) {
  const kid = paramId(req, 'kid');
  const k = await queryOne('SELECT id, pasien_id, unit_id, status FROM kunjungan WHERE id = ?', [kid]);
  if (!k) throw NotFound('Kunjungan');
  await assertAksesKunjungan(req.user, k, { aksi, req, sumber: `SATUSEHAT klinis ${req.method}` });
  return k;
}

const SELECT_KLINIS = `SELECT t.id, t.jenis, t.sistem, t.kode, t.display, t.teks, t.waktu, t.luaran_kode, t.luaran_display, t.kualitatif, t.nakes_id, n.nama AS nakes_nama,
       (SELECT sr.resource_id FROM satusehat_resource sr WHERE sr.entitas = 'kunjungan_terkode' AND sr.entitas_id = t.id LIMIT 1) AS satusehat_id
  FROM kunjungan_terkode t LEFT JOIN nakes n ON n.id = t.nakes_id`;

terminologiRouter.get('/klinis/kunjungan/:kid', requirePermission('rme.lihat', 'rme.tulis'), async (req, res) => {
  const k = await aksesKunjungan(req, 'BACA');
  return ok(res, await query(`${SELECT_KLINIS} WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY FIELD(t.jenis, 'KELUHAN_UTAMA','KELUHAN_PENYERTA','RIWAYAT_KELUARGA','PROGNOSIS','TUJUAN_PERAWATAN','PENILAIAN_RISIKO','KONDISI_PULANG','EDUKASI'), t.waktu, t.id`, [k.id]));
});

terminologiRouter.post('/klinis/kunjungan/:kid', requirePermission('rme.tulis'), validate({ body: klinisSchema }), async (req, res) => {
  const k = await aksesKunjungan(req, 'TULIS');
  const b = req.body;
  const term = await queryOne('SELECT * FROM terminologi WHERE id = ? AND aktif = 1', [b.terminologi_id]);
  if (!term) throw BadRequest('Kode tidak ditemukan atau nonaktif');
  if (term.subset !== JENIS_SUBSET[b.jenis]) throw BadRequest(`Kode "${term.nama}" bukan bagian subset ${JENIS_SUBSET[b.jenis]}`);
  if (b.jenis === 'KONDISI_PULANG' && !['DILAYANI', 'SELESAI'].includes(k.status)) throw Conflict('Kondisi saat pulang diisi saat/ sesudah pasien dilayani');
  let luaran = null;
  if (b.luaran_terminologi_id) {
    luaran = await queryOne("SELECT kode, display FROM terminologi WHERE id = ? AND aktif = 1 AND subset = 'RISIKO_LUARAN' AND sistem = 'SNOMED'", [b.luaran_terminologi_id]);
    if (!luaran) throw BadRequest('Luaran risiko tidak ditemukan / bukan subset RISIKO_LUARAN');
  }

  const id = await transaction(async (conn) => {
    await assertKunjunganAktif(k.id, conn);
    if (TUNGGAL.has(b.jenis)) {
      const lama = await query(
        `SELECT t.id, (SELECT 1 FROM satusehat_resource sr WHERE sr.entitas = 'kunjungan_terkode' AND sr.entitas_id = t.id LIMIT 1) AS terkirim
           FROM kunjungan_terkode t WHERE t.kunjungan_id = ? AND t.jenis = ? AND t.deleted_at IS NULL FOR UPDATE`,
        [k.id, b.jenis],
        conn,
      );
      if (lama.some((x) => x.terkirim)) throw Conflict('Data ini sudah terkirim ke SATUSEHAT dan tidak dapat diganti');
      if (lama.length) await query('UPDATE kunjungan_terkode SET deleted_at = NOW() WHERE id IN (?)', [lama.map((x) => x.id)], conn);
    } else {
      const dup = await queryOne('SELECT id FROM kunjungan_terkode WHERE kunjungan_id = ? AND jenis = ? AND sistem = ? AND kode = ? AND deleted_at IS NULL', [k.id, b.jenis, term.sistem, term.kode], conn);
      if (dup) throw Conflict(`"${term.nama}" sudah dicatat pada kunjungan ini`);
    }
    const r = await query(
      `INSERT INTO kunjungan_terkode (kunjungan_id, jenis, sistem, kode, display, teks, luaran_kode, luaran_display, kualitatif, waktu, nakes_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [k.id, b.jenis, term.sistem, term.kode, term.display, b.teks ?? null, luaran?.kode ?? null, luaran?.display ?? null, b.kualitatif ?? null, b.waktu ?? now(), req.user.nakesId ?? null, req.user.id],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'kunjungan_terkode', entitasId: id, data: { kunjungan_id: k.id, jenis: b.jenis, kode: term.kode } });
  return created(res, { id });
});

terminologiRouter.delete('/klinis/kunjungan/:kid/:id', requirePermission('rme.tulis'), async (req, res) => {
  const k = await aksesKunjungan(req, 'TULIS');
  const id = paramId(req);
  await assertKunjunganAktif(k.id);
  const row = await queryOne(`${SELECT_KLINIS} WHERE t.id = ? AND t.kunjungan_id = ? AND t.deleted_at IS NULL`, [id, k.id]);
  if (!row) throw NotFound('Data terkode');
  if (row.satusehat_id) throw Conflict('Data ini sudah terkirim ke SATUSEHAT dan tidak dapat dihapus');
  await query('UPDATE kunjungan_terkode SET deleted_at = NOW() WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'kunjungan_terkode', entitasId: id });
  return ok(res, { id });
});
