/**
 * MAPPING kode BPJS ↔ data lokal — /api/v1/bpjs/mapping
 *
 * SEP & antrean online memerlukan kode poli BPJS (unit.kode_bpjs) dan kode
 * dokter DPJP BPJS (nakes.kode_bpjs). Halaman ini membantu mengisinya dengan
 * mencari langsung ke referensi VClaim / Antrean RS.
 *
 *   GET   /poli          poli lokal + kode BPJS
 *   PATCH /poli/:id      { kode_bpjs }
 *   GET   /dokter        dokter lokal + kode DPJP BPJS
 *   PATCH /dokter/:id    { kode_bpjs }
 *   GET   /status        ringkasan kelengkapan mapping
 */
import { Router } from 'express';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL, KODE_POLI_BPJS_RE, KODE_DPJP_BPJS_RE, PESAN_KODE_POLI_BPJS, PESAN_KODE_DPJP_BPJS } from '../master/master.routes.js';

export const mappingRouter = Router();
const P = ['bpjs.mapping', 'bpjs.lihat', 'master.kelola'];

/**
 * Kode poli BPJS (referensi VClaim/Antrean, mis. "INT", "ANA") → huruf besar, 2–10 huruf/angka
 * (kolom unit.kode_bpjs VARCHAR(10)). Kode DPJP BPJS (HFIS) → angka saja (dikirim sebagai `kodedokter` numerik).
 * Pola & pesan didefinisikan di master.routes.js (dipakai juga master unit/nakes) agar satu sumber.
 */
const kodeMapping = (re, pesan, normal) => (v) => {
  if (v === undefined) throw BadRequest('kode_bpjs wajib dikirim (kosongkan untuk menghapus mapping)');
  if (v === null || (typeof v === 'string' && v.trim() === '')) return null;
  const s = normal(String(v).trim());
  if (!re.test(s)) throw BadRequest(pesan);
  return s;
};
const kodePoliValid = kodeMapping(KODE_POLI_BPJS_RE, PESAN_KODE_POLI_BPJS, (s) => s.toUpperCase());
const kodeDpjpValid = kodeMapping(KODE_DPJP_BPJS_RE, PESAN_KODE_DPJP_BPJS, (s) => s);

mappingRouter.get('/poli', requirePermission(...P), async (_req, res) =>
  ok(res, await query("SELECT id, kode, nama, jenis, kode_bpjs FROM unit WHERE jenis IN ('POLI','IGD') AND deleted_at IS NULL AND aktif = 1 ORDER BY nama")),
);
mappingRouter.patch('/poli/:id', requirePermission('bpjs.mapping', 'master.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE unit SET kode_bpjs = ? WHERE id = ? AND deleted_at IS NULL', [kodePoliValid(req.body?.kode_bpjs), id]);
  if (!r.affectedRows) throw NotFound('Unit');
  await audit(req, { aksi: 'UPDATE', entitas: 'unit', entitasId: id, data: { kode_bpjs: req.body?.kode_bpjs } });
  return ok(res, await queryOne('SELECT id, kode, nama, kode_bpjs FROM unit WHERE id = ?', [id]));
});

mappingRouter.get('/dokter', requirePermission(...P), async (_req, res) =>
  ok(
    res,
    await query(
      `SELECT n.id, n.kode, ${NAMA_NAKES_SQL('n')} AS nama, n.profesi, n.spesialisasi, n.kode_bpjs FROM nakes n
        WHERE n.profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') AND n.deleted_at IS NULL AND n.aktif = 1 ORDER BY n.nama`,
    ),
  ),
);
mappingRouter.patch('/dokter/:id', requirePermission('bpjs.mapping', 'master.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE nakes SET kode_bpjs = ? WHERE id = ? AND deleted_at IS NULL', [kodeDpjpValid(req.body?.kode_bpjs), id]);
  if (!r.affectedRows) throw NotFound('Dokter');
  await audit(req, { aksi: 'UPDATE', entitas: 'nakes', entitasId: id, data: { kode_bpjs: req.body?.kode_bpjs } });
  return ok(res, await queryOne(`SELECT n.id, ${NAMA_NAKES_SQL('n')} AS nama, n.kode_bpjs FROM nakes n WHERE n.id = ?`, [id]));
});

mappingRouter.get('/status', requirePermission(...P), async (_req, res) => {
  const [poli] = await query("SELECT COUNT(*) AS total, SUM(kode_bpjs IS NOT NULL AND kode_bpjs <> '') AS terisi FROM unit WHERE jenis = 'POLI' AND deleted_at IS NULL AND aktif = 1");
  const [dokter] = await query("SELECT COUNT(*) AS total, SUM(kode_bpjs IS NOT NULL AND kode_bpjs <> '') AS terisi FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') AND deleted_at IS NULL AND aktif = 1");
  const [apl] = await query('SELECT COUNT(*) AS total FROM bpjs_aplicares_ruang WHERE aktif = 1');
  return ok(res, { poli: { total: poli.total, terisi: Number(poli.terisi ?? 0) }, dokter: { total: dokter.total, terisi: Number(dokter.terisi ?? 0) }, aplicares_ruang: apl.total });
});
