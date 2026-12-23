/**
 * GATEWAY HL7 v2 / ASTM — /api/v1/hl7   (backlog P2-09; lihat docs/INTEROPERABILITAS.md §1)
 *
 *   GET  /hl7/pesan?arah=&status=&tujuan=&protokol=&q=&dari=&sampai=   log pesan (payload TERSAMAR)
 *   GET  /hl7/pesan/:id                     detail (payload tersamar)
 *   POST /hl7/pesan/:id/ulang               kirim ulang pesan keluar (dibangun ulang dari data terkini)
 *   POST /hl7/order/:orderId/kirim {kontrol: NW|CA}   kirim order manual ke LIS/RIS
 *   GET  /hl7/status                        konfigurasi ringkas + status pendengar + antrean
 *   POST /hl7/adt/kunjungan/:id {event: A01|A04|A08|A03}   kirim ADT kunjungan manual (N2-37)
 *   POST /hl7/adt/pasien/:id                 kirim ADT^A08 data pasien manual
 *
 * ADT otomatis (bila "Kirim ADT ke LIS/RIS" diaktifkan): kunjungan.dibuat → A01 (RI) / A04 (RJ/IGD),
 * kunjungan.selesai → A03, pasien.diubah → A08, pasien.digabung → A40 (MRG = No. RM duplikat).
 *
 * Transport (bukan HTTP): MLLP keluar ke LIS / broker Modality Worklist, pendengar MLLP
 * (ORU^R01) & ASTM E1381 — diatur di Konsol Sistem → Integrasi → "Gateway HL7 v2 / ASTM".
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { registerTester, requireIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { parseRange } from '../billing/billing.service.js';
import * as H from './hl7.js';
import { kirimMllp } from './mllp.js';
import * as svc from './hl7.service.js';

// ---- Uji koneksi: NMD^N02 (application management, tanpa data pasien) ---------------
registerTester('HL7_GATEWAY', async () => {
  const cfg = await svc.cfgGateway();
  const hasil = [];
  for (const [nama, t] of [['LIS', cfg.lis], ['RIS/MWL', cfg.ris]]) {
    if (!t.host) {
      hasil.push(`${nama}: host belum diisi`);
      continue;
    }
    const mulai = Date.now();
    try {
      const balas = await kirimMllp({
        host: t.host,
        port: t.port,
        pesan: H.bangunNmd({ sendingApp: cfg.sendingApp, sendingFacility: cfg.sendingFacility, receivingApp: t.app, controlId: H.controlId('T'), versi: cfg.versi }),
        timeoutMs: cfg.timeoutMs,
      });
      let kode = '?';
      try {
        kode = H.bacaAck(balas).kode;
      } catch {
        /* sebagian broker membalas NMD tanpa MSA — koneksi tetap terbukti */
      }
      hasil.push(`${nama}: terhubung ${t.host}:${t.port} (ACK ${kode}, ${Date.now() - mulai} ms)`);
    } catch (e) {
      return { ok: false, pesan: `${nama}: ${e.message}` };
    }
  }
  const p = svc.pendengarStatus();
  hasil.push(p.berjalan ? `Pendengar MLLP :${p.port_mllp}${p.port_astm ? `, ASTM :${p.port_astm}` : ''}` : `Pendengar tidak aktif${p.galat ? ` (${p.galat})` : ''}`);
  return { ok: true, pesan: hasil.join(' · ') };
});

// ---- Otomatis dari siklus order (pendengar tidak pernah menggagalkan pelayanan) --------
onEvent('penunjang.diterima', async ({ orderId, jenis }) => {
  if (jenis === 'LAB') await svc.antrekanDanKirim(orderId, 'NW');
});
// Order radiologi dikirim setelah ACSN dibuat (modul SATUSEHAT imaging, P1-04).
onEvent('imaging.acsn_siap', async ({ orderId }) => {
  await svc.antrekanDanKirim(orderId, 'NW');
});
// ADT keluar (N2-37) — pendengar tidak pernah menggagalkan pelayanan.
onEvent('kunjungan.dibuat', async ({ kunjunganId }) => {
  const k = await queryOne('SELECT pasien_id, jenis FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (k) await svc.antrekanAdt(k.jenis === 'RI' ? 'A01' : 'A04', { pasienId: k.pasien_id, kunjunganId });
});
onEvent('kunjungan.selesai', async ({ kunjunganId }) => {
  const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (k) await svc.antrekanAdt('A03', { pasienId: k.pasien_id, kunjunganId });
});
onEvent('pasien.diubah', async ({ pasienId }) => {
  if (pasienId) await svc.antrekanAdt('A08', { pasienId });
});
onEvent('pasien.digabung', async ({ pasienId, logId }) => {
  const log = await queryOne('SELECT no_rm_gabung FROM pasien_gabung_log WHERE id = ? AND pasien_tetap_id = ?', [logId, pasienId]);
  if (log?.no_rm_gabung) await svc.antrekanAdt('A40', { pasienId, konteks: { mrg_no_rm: log.no_rm_gabung } });
});
onEvent('penunjang.batal', async ({ orderId, jenis }) => {
  if (jenis === 'RADIOLOGI') {
    await query("UPDATE imaging_pantau SET mwl_status = 'BATAL' WHERE order_id = ?", [orderId]).catch(() => null);
  }
  if (jenis === 'LAB' || jenis === 'RADIOLOGI') await svc.antrekanDanKirim(orderId, 'CA');
});

if (process.env.NODE_ENV !== 'test') svc.mulaiGateway();

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('hl7.lihat', 'hl7.kelola', 'sistem.integrasi');
const kelola = requirePermission('hl7.kelola', 'sistem.integrasi');

const ENUM = {
  arah: ['KELUAR', 'MASUK'],
  status: ['PENDING', 'PROSES', 'TERKIRIM', 'DITOLAK', 'GAGAL', 'BATAL', 'DITERIMA', 'ERROR'],
  tujuan: ['LIS', 'RIS'],
  protokol: ['HL7', 'ASTM'],
};
const KOLOM = 'h.id, h.arah, h.protokol, h.tipe, h.kontrol, h.tujuan, h.control_id, h.pengirim, h.order_id, h.no_order, h.pasien_id, h.kunjungan_id, h.status, h.ack_code, h.ack_pesan, h.error, h.attempts, h.next_attempt_at, h.jumlah_hasil, h.remote, h.durasi_ms, h.terkirim_at, h.created_at, h.updated_at';

router.get('/pesan', lihat, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'h.id', defaultDir: 'DESC' });
  const periode = parseRange(req.query.dari, req.query.sampai, { defaultDays: 6 });
  const where = ['h.created_at >= ?', 'h.created_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [periode.dari, periode.sampai];
  for (const [k, opsi] of Object.entries(ENUM)) {
    const v = String(req.query[k] ?? '').toUpperCase();
    if (v && opsi.includes(v)) {
      where.push(`h.${k} = ?`);
      params.push(v);
    }
  }
  if (paging.search) {
    where.push('(h.no_order LIKE ? OR h.control_id LIKE ? OR h.pengirim LIKE ?)');
    const s = likeParam(paging.search);
    params.push(s, s, s);
  }
  // Jenis pesan: ORM (order), ORU (hasil), ADT (pasien/kunjungan), ASTM.
  const jenisPesan = String(req.query.jenis_pesan ?? '').toUpperCase();
  if (['ORM', 'ORU', 'ADT', 'ACK', 'NMD'].includes(jenisPesan)) {
    where.push('h.tipe LIKE ?');
    params.push(`${jenisPesan}^%`);
  }
  if (req.query.order_id && /^\d+$/.test(String(req.query.order_id))) {
    where.push('h.order_id = ?');
    params.push(Number(req.query.order_id));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT ${KOLOM} FROM hl7_pesan h ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM hl7_pesan h ${w}`, params),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), periode });
});

router.get('/pesan/:id', lihat, async (req, res) => {
  const row = await queryOne(`SELECT ${KOLOM}, h.payload FROM hl7_pesan h WHERE h.id = ?`, [paramId(req)]);
  if (!row) throw NotFound('Pesan HL7');
  return ok(res, row);
});

router.post('/pesan/:id/ulang', kelola, async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT id, arah, status, order_id FROM hl7_pesan WHERE id = ?', [id]);
  if (!row) throw NotFound('Pesan HL7');
  if (row.arah !== 'KELUAR') throw BadRequest('Hanya pesan keluar yang dapat dikirim ulang (pesan masuk dikirim ulang oleh LIS/RIS)');
  if (!['PENDING', 'GAGAL', 'DITOLAK', 'TERKIRIM'].includes(row.status)) throw BadRequest(`Pesan berstatus ${row.status} tidak dapat dikirim ulang`);
  await requireIntegrasi('HL7_GATEWAY');
  const status = await svc.ulangiPesan(id, req.user.id);
  await audit(req, { aksi: 'SEND', entitas: 'hl7_pesan', entitasId: id, data: { order_id: row.order_id, status } });
  return ok(res, await queryOne(`SELECT ${KOLOM} FROM hl7_pesan h WHERE h.id = ?`, [id]));
});

router.post(
  '/order/:orderId/kirim',
  kelola,
  validate({ body: z.object({ kontrol: z.enum(['NW', 'CA']).default('NW') }) }),
  async (req, res) => {
    const orderId = paramId(req, 'orderId');
    const o = await queryOne('SELECT id, jenis, status FROM order_penunjang WHERE id = ?', [orderId]);
    if (!o) throw NotFound('Order penunjang');
    if (!['LAB', 'RADIOLOGI'].includes(o.jenis)) throw BadRequest('Hanya order laboratorium/radiologi yang dikirim lewat HL7');
    if (o.status === 'DIMINTA') throw BadRequest('Order belum diterima unit tujuan');
    await requireIntegrasi('HL7_GATEWAY');
    const hasil = await svc.antrekanDanKirim(orderId, req.body.kontrol, { penggunaId: req.user.id, paksa: true });
    if (hasil.lewati) throw BadRequest(hasil.lewati);
    await audit(req, { aksi: 'SEND', entitas: 'hl7_order', entitasId: orderId, data: { kontrol: req.body.kontrol, pesan_id: hasil.id, status: hasil.status } });
    return ok(res, await queryOne(`SELECT ${KOLOM} FROM hl7_pesan h WHERE h.id = ?`, [hasil.id]));
  },
);

router.post(
  '/adt/kunjungan/:id',
  kelola,
  validate({ body: z.object({ event: z.enum(['A01', 'A04', 'A08', 'A03'], { error: 'Event ADT kunjungan harus A01/A04/A08/A03' }) }) }),
  async (req, res) => {
    const id = paramId(req);
    const k = await queryOne('SELECT id, pasien_id, jenis, status FROM kunjungan WHERE id = ?', [id]);
    if (!k) throw NotFound('Kunjungan');
    if (req.body.event === 'A03' && k.status !== 'SELESAI') throw BadRequest('ADT^A03 (pulang) hanya untuk kunjungan yang sudah selesai');
    if (req.body.event === 'A01' && k.jenis !== 'RI') throw BadRequest('ADT^A01 hanya untuk kunjungan rawat inap (gunakan A04 untuk RJ/IGD)');
    if (req.body.event === 'A04' && k.jenis === 'RI') throw BadRequest('Kunjungan rawat inap memakai ADT^A01');
    await requireIntegrasi('HL7_GATEWAY');
    const hasil = await svc.antrekanAdt(req.body.event, { pasienId: k.pasien_id, kunjunganId: k.id, penggunaId: req.user.id });
    if (hasil.lewati) throw BadRequest(hasil.lewati);
    await audit(req, { aksi: 'SEND', entitas: 'hl7_adt', entitasId: id, data: { event: req.body.event, pesan: hasil.pesan } });
    return ok(res, hasil.pesan);
  },
);

router.post('/adt/pasien/:id', kelola, async (req, res) => {
  const id = paramId(req);
  const p = await queryOne('SELECT id FROM pasien WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!p) throw NotFound('Pasien');
  await requireIntegrasi('HL7_GATEWAY');
  const hasil = await svc.antrekanAdt('A08', { pasienId: id, penggunaId: req.user.id });
  if (hasil.lewati) throw BadRequest(hasil.lewati);
  await audit(req, { aksi: 'SEND', entitas: 'hl7_adt', entitasId: id, data: { event: 'A08', pesan: hasil.pesan } });
  return ok(res, hasil.pesan);
});

router.get('/status', lihat, async (_req, res) => {
  const cfg = await svc.cfgGateway();
  const [antre] = await Promise.all([
    query(
      `SELECT arah, status, COUNT(*) AS n FROM hl7_pesan WHERE created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY) GROUP BY arah, status`,
    ),
  ]);
  return ok(res, {
    aktif: cfg.aktif,
    lis: { terisi: Boolean(cfg.lis.host), port: cfg.lis.port },
    ris: { terisi: Boolean(cfg.ris.host), port: cfg.ris.port },
    adt: cfg.adt,
    versi: cfg.versi,
    pendengar: { diminta: cfg.listen.aktif, ...svc.pendengarStatus() },
    ringkas_24_jam: antre.map((r) => ({ ...r, n: Number(r.n) })),
  });
});

export default { prefix: '/hl7', router };
