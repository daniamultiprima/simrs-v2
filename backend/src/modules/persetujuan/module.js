/**
 * PERSETUJUAN BERBASIS NILAI — kotak masuk pengajuan (persetujuan.core.js).
 *   GET  /persetujuan            ?status=&jenis=&q=   (pengajuan sendiri + jenis yang boleh disetujui)
 *   GET  /persetujuan/ringkasan                        (jumlah menunggu yang bisa disetujui pengguna ini)
 *   POST /persetujuan/:id/setujui | /tolak | /batal
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { JENIS_PERSETUJUAN, batalkan, daftarkanPelaksana, setujui, tolak } from './persetujuan.core.js';
import { buatTransaksiKas } from '../akuntansi/kasbank.js';
import { bayarHutang } from '../akuntansi/hutang.js';
import { bayarHutangKolektif, catatUangMukaPemasok } from '../akuntansi/hutang-lanjut.js';
import { daftarGiro } from '../akuntansi/giro.js';
import { terbitkanPODalam } from '../logistik/pengadaan.service.js';
import { setDiskon } from '../billing/billing.service.js';

// ---- Pelaksana: aksi asli dijalankan saat disetujui (validasi ulang penuh; gagal → tetap DIAJUKAN) ----
daftarkanPelaksana('KAS_KELUAR', async (conn, data, { pengajuId }) => {
  const r = await buatTransaksiKas(conn, data, pengajuId);
  return { transaksi_kas_id: r.id, no_bukti: r.no_bukti, no_jurnal: r.jurnal?.no_jurnal ?? null };
});
// Semua pembayaran ke pemasok memakai satu jenis persetujuan; bentuknya dibedakan `data.tipe`.
daftarkanPelaksana('BAYAR_HUTANG', async (conn, data, { pengajuId }) => {
  if (data.tipe === 'KOLEKTIF') {
    const r = await bayarHutangKolektif(conn, data, pengajuId, { kecuali: true });
    return { no_bukti: r.no_bukti, no_jurnal: r.jurnal?.no_jurnal ?? null, total: r.total, jumlah_utang: r.jumlah_utang };
  }
  if (data.tipe === 'UANG_MUKA') {
    const r = await catatUangMukaPemasok(conn, data, pengajuId, { kecuali: true });
    return { uang_muka_id: r.id, no_uang_muka: r.no_uang_muka, no_jurnal: r.jurnal?.no_jurnal ?? null };
  }
  if (data.tipe === 'GIRO_KELUAR') {
    const r = await daftarGiro(conn, data, pengajuId, { kecuali: true });
    return { giro_id: r.id, no_registrasi: r.no_registrasi };
  }
  const r = await bayarHutang(conn, Number(data.hutang_id), data, pengajuId, { kecuali: true });
  return { hutang_id: Number(data.hutang_id), no_hutang: r.no_hutang, no_jurnal: r.jurnal?.no_jurnal ?? null, sisa: r.sisa };
});
daftarkanPelaksana('PO_LOGISTIK', async (conn, data, { pengajuId }) => terbitkanPODalam(conn, Number(data.po_id), pengajuId, { kecuali: true }));
// setDiskon memakai transaksinya sendiri (koneksi terpisah); idempoten (nilai sama → tanpa perubahan).
daftarkanPelaksana('DISKON_KASIR', async (_conn, data) => {
  await setDiskon(Number(data.tagihan_id), Number(data.diskon));
  return { tagihan_id: Number(data.tagihan_id), diskon: Number(data.diskon) };
});

const router = Router();
router.use(requireAuth);

const jenisBolehSetuju = (user) => Object.entries(JENIS_PERSETUJUAN).filter(([, j]) => hasPermission(user.izin, j.izin)).map(([k]) => k);

router.get('/', async (req, res) => {
  const pg = parsePaging(req.query);
  const boleh = jenisBolehSetuju(req.user);
  const where = [boleh.length ? '(p.diajukan_oleh = ? OR p.jenis IN (?))' : 'p.diajukan_oleh = ?'];
  const params = boleh.length ? [req.user.id, boleh] : [req.user.id];
  if (req.query.status) {
    where.push('p.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.jenis) {
    where.push('p.jenis = ?');
    params.push(String(req.query.jenis));
  }
  if (req.query.q) {
    where.push('(p.no_pengajuan LIKE ? OR p.ringkasan LIKE ?)');
    params.push(likeParam(req.query.q), likeParam(req.query.q));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    query(
      `SELECT p.id, p.no_pengajuan, p.jenis, p.ref_tipe, p.ref_id, p.nominal, p.batas, p.ringkasan, p.data, p.status, p.diajukan_oleh, p.diajukan_at,
              p.diputus_at, p.catatan, p.hasil, ua.nama AS diajukan_nama, ud.nama AS diputus_nama
         FROM persetujuan_nilai p LEFT JOIN pengguna ua ON ua.id = p.diajukan_oleh LEFT JOIN pengguna ud ON ud.id = p.diputus_oleh
         ${w} ORDER BY p.status = 'DIAJUKAN' DESC, p.id DESC LIMIT ? OFFSET ?`,
      [...params, pg.limit, pg.offset],
    ),
    queryOne(`SELECT COUNT(*) AS n FROM persetujuan_nilai p ${w}`, params),
  ]);
  const data = rows.map((r) => ({ ...r, label: JENIS_PERSETUJUAN[r.jenis]?.label, boleh_putus: boleh.includes(r.jenis) && Number(r.diajukan_oleh) !== Number(req.user.id) }));
  return ok(res, data, { ...pageMeta(pg, Number(total.n)), jenis: Object.fromEntries(Object.entries(JENIS_PERSETUJUAN).map(([k, j]) => [k, j.label])) });
});

router.get('/ringkasan', async (req, res) => {
  const boleh = jenisBolehSetuju(req.user);
  if (!boleh.length) return ok(res, { menunggu: 0, per_jenis: [] });
  const rows = await query(
    "SELECT jenis, COUNT(*) AS n, SUM(nominal) AS nominal FROM persetujuan_nilai WHERE status = 'DIAJUKAN' AND jenis IN (?) AND diajukan_oleh <> ? GROUP BY jenis",
    [boleh, req.user.id],
  );
  return ok(res, { menunggu: rows.reduce((a, r) => a + Number(r.n), 0), per_jenis: rows.map((r) => ({ jenis: r.jenis, label: JENIS_PERSETUJUAN[r.jenis].label, n: Number(r.n), nominal: Number(r.nominal) })) });
});

router.post('/:id/setujui', validate({ body: z.object({ catatan: zx.optStr(255) }) }), async (req, res) => {
  const r = await transaction((conn) => setujui(conn, paramId(req), req.user, req.body.catatan ?? null));
  await audit(req, { aksi: 'UPDATE', entitas: 'persetujuan_nilai', entitasId: r.id, data: { status: r.status, jenis: r.jenis, hasil: r.hasil } });
  return ok(res, r);
});

router.post('/:id/tolak', validate({ body: z.object({ catatan: zx.str(255, 'Alasan penolakan wajib diisi') }) }), async (req, res) => {
  const r = await transaction((conn) => tolak(conn, paramId(req), req.user, req.body.catatan));
  await audit(req, { aksi: 'UPDATE', entitas: 'persetujuan_nilai', entitasId: r.id, data: { status: r.status, catatan: req.body.catatan } });
  return ok(res, r);
});

router.post('/:id/batal', validate({ body: z.object({ catatan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const r = await transaction((conn) => batalkan(conn, paramId(req), req.user, req.body.catatan));
  await audit(req, { aksi: 'UPDATE', entitas: 'persetujuan_nilai', entitasId: r.id, data: { status: r.status, catatan: req.body.catatan } });
  return ok(res, r);
});

export default { prefix: '/persetujuan', router };
