/**
 * PTO & VISITE APOTEKER (P2-07; Permenkes 72/2016 pelayanan farmasi klinik) — /api/v1/farmasi-klinis/pto
 *
 *   GET    /pasien?unit_id=          worklist pasien rawat inap aktif: jumlah obat aktif, high-alert,
 *                                    antibiotik, PTO terakhir (prioritas PTO)
 *   GET    /kunjungan/:kid           catatan PTO/visite + obat aktif 7 hari + referensi DRP (PCNE V9.1)
 *   POST   /kunjungan/:kid           tulis catatan (pto.tulis)
 *   PATCH  /:id                      ubah (penulis, ≤ 24 jam)
 *   DELETE /:id                      hapus lunak dengan alasan (penulis)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kunjunganAksesFarmasiKlinis, assertRuangFarmasiKlinis, lintasRuangRawat } from '../klinis-common/akses.js';
import { isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { maskPribadi } from '../../core/mask.js';
import { formatDateTime } from '../../utils/date.js';
import { PCNE_MASALAH, PCNE_PENYEBAB } from './farmasi-klinis.rules.js';

export const ptoRouter = Router();
const LIHAT = ['pto.lihat', 'pto.tulis'];

const drpSchema = z.object({
  masalah: z.enum(Object.keys(PCNE_MASALAH), { error: 'Kode masalah PCNE tidak valid' }),
  penyebab: z.preprocess((v) => (v === '' ? null : v), z.enum(Object.keys(PCNE_PENYEBAB)).nullable().optional()),
  obat: zx.optStr(200),
  uraian: zx.optStr(500),
});
const ptoSchema = z
  .object({
    jenis: z.enum(['PTO', 'VISITE']).default('PTO'),
    waktu: zx.datetimeLalu().optional(),
    subjektif: zx.optStr(2000),
    objektif: zx.optStr(2000),
    asesmen: zx.optStr(2000),
    drp: z.array(drpSchema).max(20).nullable().optional(),
    rekomendasi: zx.optStr(2000),
    tindak_lanjut: z.enum(['TIDAK_PERLU', 'MENUNGGU', 'DITERIMA', 'DITOLAK']).default('TIDAK_PERLU'),
    dokter_dihubungi: zx.optStr(150),
    catatan_tindak: zx.optStr(500),
  })
  .refine((b) => b.subjektif || b.objektif || b.asesmen || b.rekomendasi || b.drp?.length, { path: ['asesmen'], message: 'Isi minimal satu bagian catatan (S/O/A/P atau DRP)' })
  .refine((b) => !(b.drp?.length) || b.rekomendasi, { path: ['rekomendasi'], message: 'DRP ditemukan — tuliskan rekomendasi' });

ptoRouter.get('/pasien', requirePermission(...LIHAT), async (req, res) => {
  const unitId = Number(req.query.unit_id) || null;
  if (unitId) await assertRuangFarmasiKlinis(req.user, unitId);
  // Tanpa filter ruang: pengguna dibatasi unit hanya melihat ruangnya, KECUALI pemilik izin lintas ruang rawat
  // (farmasi_klinis.semua_ruang). Memakai isUnitRestricted agar izin akses.semua_unit juga dihormati.
  const batasiUnit = !unitId && isUnitRestricted(req.user) && !lintasRuangRawat(req.user);
  const rows = await query(
    `SELECT k.id AS kunjungan_id, k.no_registrasi, k.waktu_mulai, p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
            u.nama AS unit_nama, CONCAT(km.nama, ' / ', tt.kode) AS bed_nama,
            (SELECT COUNT(DISTINCT ri.barang_id) FROM resep r JOIN resep_item ri ON ri.resep_id = r.id
              WHERE r.kunjungan_id = k.id AND r.status <> 'BATAL' AND r.waktu_resep >= NOW() - INTERVAL 7 DAY) AS obat_aktif,
            (SELECT COUNT(DISTINCT ri.barang_id) FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
              WHERE r.kunjungan_id = k.id AND r.status <> 'BATAL' AND r.waktu_resep >= NOW() - INTERVAL 7 DAY AND b.high_alert = 1) AS high_alert,
            (SELECT COUNT(DISTINCT ri.barang_id) FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
              WHERE r.kunjungan_id = k.id AND r.status <> 'BATAL' AND r.waktu_resep >= NOW() - INTERVAL 7 DAY AND (b.aware IS NOT NULL OR b.atc_kode LIKE 'J01%')) AS antibiotik,
            (SELECT MAX(t.waktu) FROM pto_catatan t WHERE t.kunjungan_id = k.id AND t.deleted_at IS NULL) AS pto_terakhir
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
      WHERE k.jenis = 'RI' AND k.status IN ('MENUNGGU','DILAYANI','TRIASE') ${unitId ? 'AND k.unit_id = ?' : ''}
        ${batasiUnit ? 'AND k.unit_id IN (?)' : ''}
      ORDER BY (pto_terakhir IS NULL) DESC, high_alert DESC, antibiotik DESC, obat_aktif DESC
      LIMIT 300`,
    [...(unitId ? [unitId] : []), ...(batasiUnit ? [req.user.unitIds] : [])],
  );
  return ok(res, maskPribadi(rows, req.user).map((r) => ({ ...r, obat_aktif: Number(r.obat_aktif), high_alert: Number(r.high_alert), antibiotik: Number(r.antibiotik) })));
});

const SELECT = `SELECT t.*, ${NAMA_NAKES_SQL('n')} AS apoteker_nama, u.nama AS penulis_nama FROM pto_catatan t
  LEFT JOIN nakes n ON n.id = t.apoteker_id LEFT JOIN pengguna u ON u.id = t.created_by`;

ptoRouter.get('/kunjungan/:kid', requirePermission(...LIHAT, 'rme.lihat'), async (req, res) => {
  const k = await kunjunganAksesFarmasiKlinis(req, paramId(req, 'kid'), 'BACA');
  const [catatan, obat] = await Promise.all([
    query(`${SELECT} WHERE t.kunjungan_id = ? AND t.deleted_at IS NULL ORDER BY t.waktu DESC, t.id DESC`, [k.id]),
    query(
      `SELECT ri.id, ri.barang_id, b.nama, b.nama_tallman, b.kekuatan, b.satuan, b.high_alert, b.lasa, b.aware, ri.signa, ri.rute, ri.qty, ri.qty_diberikan, r.no_resep, r.status, r.waktu_resep
         FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND r.status <> 'BATAL' AND r.waktu_resep >= NOW() - INTERVAL 7 DAY ORDER BY r.waktu_resep DESC, ri.id`,
      [k.id],
    ),
  ]);
  return ok(res, {
    kunjungan: { id: k.id, no_registrasi: k.no_registrasi, pasien_id: k.pasien_id, pasien_nama: k.pasien_nama, no_rm: k.no_rm, alergi: k.alergi, jenis: k.jenis, status: k.status },
    catatan,
    obat,
    referensi: { masalah: PCNE_MASALAH, penyebab: PCNE_PENYEBAB },
  });
});

ptoRouter.post('/kunjungan/:kid', requirePermission('pto.tulis'), validate({ body: ptoSchema }), async (req, res) => {
  const k = await kunjunganAksesFarmasiKlinis(req, paramId(req, 'kid'), 'TULIS');
  const b = req.body;
  const r = await query(
    `INSERT INTO pto_catatan (kunjungan_id, pasien_id, jenis, waktu, apoteker_id, subjektif, objektif, asesmen, drp, rekomendasi, tindak_lanjut, dokter_dihubungi, catatan_tindak, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [k.id, k.pasien_id, b.jenis, b.waktu ?? formatDateTime(), req.user.nakesId ?? null, b.subjektif ?? null, b.objektif ?? null, b.asesmen ?? null,
      b.drp?.length ? JSON.stringify(b.drp) : null, b.rekomendasi ?? null, b.tindak_lanjut, b.dokter_dihubungi ?? null, b.catatan_tindak ?? null, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'pto_catatan', entitasId: r.insertId, data: { kunjungan_id: k.id, jenis: b.jenis, drp: b.drp?.length ?? 0 } });
  return created(res, await queryOne(`${SELECT} WHERE t.id = ?`, [r.insertId]));
});

async function milik(req, id) {
  const t = await queryOne('SELECT * FROM pto_catatan WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!t) throw NotFound('Catatan PTO');
  await kunjunganAksesFarmasiKlinis(req, t.kunjungan_id, 'TULIS');
  if (Number(t.created_by) !== Number(req.user.id)) throw Forbidden('Hanya penulis catatan yang dapat mengubah/menghapus');
  if (Date.now() - new Date(String(t.created_at).replace(' ', 'T')).getTime() > 24 * 3_600_000) throw Conflict('Catatan lebih dari 24 jam tidak dapat diubah — tulis catatan baru');
  return t;
}

ptoRouter.patch('/:id', requirePermission('pto.tulis'), validate({ body: z.object({ tindak_lanjut: z.enum(['TIDAK_PERLU', 'MENUNGGU', 'DITERIMA', 'DITOLAK']).optional(), dokter_dihubungi: zx.optStr(150), catatan_tindak: zx.optStr(500), rekomendasi: zx.optStr(2000), asesmen: zx.optStr(2000) }) }), async (req, res) => {
  const id = paramId(req);
  const lama = await milik(req, id);
  const d = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  if (!Object.keys(d).length) throw ValidationError({ tindak_lanjut: 'Tidak ada perubahan' });
  // Aturan yang sama dengan saat menulis: catatan ber-DRP wajib punya rekomendasi (tidak boleh dikosongkan).
  const drpLama = typeof lama.drp === 'string' ? JSON.parse(lama.drp) : lama.drp;
  if ('rekomendasi' in d && !d.rekomendasi && Array.isArray(drpLama) && drpLama.length) throw ValidationError({ rekomendasi: 'DRP ditemukan — rekomendasi tidak boleh dikosongkan' });
  await query(`UPDATE pto_catatan SET ${Object.keys(d).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...Object.values(d), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pto_catatan', entitasId: id, data: d });
  return ok(res, await queryOne(`${SELECT} WHERE t.id = ?`, [id]));
});

ptoRouter.delete('/:id', requirePermission('pto.tulis'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  await milik(req, id);
  await query('UPDATE pto_catatan SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [req.body.alasan, id]);
  await audit(req, { aksi: 'DELETE', entitas: 'pto_catatan', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});
