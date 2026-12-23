/**
 * KREDENSIAL & KEWENANGAN KLINIS — /api/v1/sdm/kredensial
 *
 * UU 17/2023: STR berlaku SEUMUR HIDUP; SIP berlaku 5 tahun selama STR berlaku.
 * Karena itu `berlaku_sampai` boleh kosong (seumur hidup).
 *
 *   GET    /?pegawai_id=             daftar kredensial
 *   GET    /peringatan?hari=90       kedaluwarsa / akan kedaluwarsa + nakes tanpa SIP aktif
 *   POST   /  PATCH /:id  DELETE /:id
 *   GET    /kewenangan?status=       surat penugasan & rincian kewenangan klinis
 *   POST   /kewenangan               ajukan
 *   POST   /kewenangan/:id/setujui   (komite/atasan; pembuat pengajuan tidak boleh menyetujui)
 *   POST   /kewenangan/:id/tolak
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { zs } from '../../core/standar/skema.js';
import { setujuiSchema, tolakSchema } from './pengajuan.js';
import { assertCanApprove } from '../../core/hierarki.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_PEGAWAI_SQL, getPegawai, ymd } from './common.js';

const ymdHariIni = () => ymd(new Date());

export const kredensialRouter = Router();

const JENIS = ['STR', 'SIP', 'SIK', 'SERTIFIKAT_KOMPETENSI', 'SERTIFIKAT_PELATIHAN', 'LAINNYA'];
/** Izin praktik → nomor dokumen standar (zs.noDokumen: huruf besar, spasi rapi, memuat angka) — sama dengan no_str/no_sip master nakes. */
const JENIS_NO_DOKUMEN = new Set(['STR', 'SIP', 'SIK']);
const noDokumenSchema = zs.noDokumen({ wajib: true, pesanWajib: 'Nomor wajib diisi' });

/**
 * Normalisasi & validasi nomor STR/SIP/SIK (MURNI). Sertifikat/lainnya tetap teks bebas (format penerbit beragam).
 * @returns {string|undefined} nomor ternormalisasi (undefined bila tidak diubah)
 */
export function normalNomorKredensial(jenis, nomor) {
  if (nomor === undefined || !JENIS_NO_DOKUMEN.has(jenis)) return nomor;
  const r = noDokumenSchema.safeParse(nomor);
  if (!r.success) throw ValidationError({ nomor: r.error.issues[0]?.message ?? 'Nomor dokumen tidak valid' });
  return r.data;
}
const kredSchema = z
  .object({
    pegawai_id: zx.id('Pegawai wajib dipilih'),
    jenis: z.enum(JENIS),
    nomor: zx.str(80),
    instansi: zx.optStr(150),
    tempat_praktik: zx.optStr(150),
    tanggal_terbit: zx.optDate(),
    berlaku_sampai: zx.optDate(),
    lampiran_id: zx.optId(),
    keterangan: zx.optStr(255),
  });

const SELECT = `SELECT k.*, DATE_FORMAT(k.berlaku_sampai, '%Y-%m-%d') AS berlaku_sampai, DATE_FORMAT(k.tanggal_terbit, '%Y-%m-%d') AS tanggal_terbit,
                       ${NAMA_PEGAWAI_SQL('p')} AS pegawai_nama, p.nip, u.nama AS unit_nama,
                       DATEDIFF(k.berlaku_sampai, CURDATE()) AS sisa_hari
                  FROM sdm_kredensial k JOIN sdm_pegawai p ON p.id = k.pegawai_id LEFT JOIN unit u ON u.id = p.unit_id`;

kredensialRouter.get('/', requirePermission('sdm.lihat', 'sdm.kelola'), async (req, res) => {
  const where = ['k.deleted_at IS NULL', 'p.deleted_at IS NULL'];
  const params = [];
  if (req.query.pegawai_id) {
    where.push('k.pegawai_id = ?');
    params.push(Number(req.query.pegawai_id));
  }
  if (req.query.jenis) {
    where.push('k.jenis = ?');
    params.push(String(req.query.jenis));
  }
  return ok(res, await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY k.berlaku_sampai IS NULL, k.berlaku_sampai LIMIT 500`, params));
});

kredensialRouter.get('/peringatan', requirePermission('sdm.lihat', 'sdm.kelola'), async (req, res) => {
  const hari = Math.min(365, Math.max(1, Number(req.query.hari) || 90));
  const [akanHabis, tanpaSip] = await Promise.all([
    query(`${SELECT} WHERE k.deleted_at IS NULL AND p.aktif = 1 AND p.deleted_at IS NULL AND k.berlaku_sampai IS NOT NULL
             AND k.berlaku_sampai <= DATE_ADD(CURDATE(), INTERVAL ? DAY) ORDER BY k.berlaku_sampai`, [hari]),
    // Tenaga kesehatan aktif yang tidak memiliki SIP masih berlaku → tidak boleh praktik mandiri.
    query(
      `SELECT p.id, ${NAMA_PEGAWAI_SQL('p')} AS pegawai_nama, p.nip, u.nama AS unit_nama, n.profesi
         FROM sdm_pegawai p JOIN nakes n ON n.id = p.nakes_id LEFT JOIN unit u ON u.id = p.unit_id
        WHERE p.aktif = 1 AND p.deleted_at IS NULL
          AND n.profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI','PERAWAT','BIDAN','APOTEKER','TTK','ANALIS','RADIOGRAFER','NUTRISIONIS','FISIOTERAPIS')
          AND NOT EXISTS (SELECT 1 FROM sdm_kredensial k WHERE k.pegawai_id = p.id AND k.jenis IN ('SIP','SIK') AND k.deleted_at IS NULL
                            AND (k.berlaku_sampai IS NULL OR k.berlaku_sampai >= CURDATE()))
        ORDER BY p.nama LIMIT 200`,
    ),
  ]);
  return ok(res, {
    kedaluwarsa: akanHabis.filter((k) => k.sisa_hari < 0),
    akan_kedaluwarsa: akanHabis.filter((k) => k.sisa_hari >= 0),
    tanpa_sip: tanpaSip,
  });
});

kredensialRouter.post('/', requirePermission('sdm.kelola'), validate({ body: kredSchema }), async (req, res) => {
  const d = req.body;
  await getPegawai(d.pegawai_id);
  d.nomor = normalNomorKredensial(d.jenis, d.nomor);
  if (d.tanggal_terbit && d.berlaku_sampai && d.berlaku_sampai < d.tanggal_terbit) throw BadRequest('Masa berlaku sebelum tanggal terbit');
  if (d.jenis === 'SIP' && !d.berlaku_sampai) throw BadRequest('SIP wajib memiliki masa berlaku (5 tahun)');
  if (d.tanggal_terbit && d.tanggal_terbit > ymdHariIni()) throw BadRequest('Tanggal terbit tidak boleh di masa depan');
  const cols = Object.keys(d).filter((c) => d[c] !== undefined);
  const r = await query(`INSERT INTO sdm_kredensial (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => d[c]));
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_kredensial', entitasId: r.insertId, data: d });
  return created(res, await queryOne(`${SELECT} WHERE k.id = ?`, [r.insertId]));
});

kredensialRouter.patch('/:id', requirePermission('sdm.kelola'), validate({ body: partialUpdate(kredSchema.omit({ pegawai_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const d = req.body;
  const cur = await queryOne("SELECT jenis, DATE_FORMAT(tanggal_terbit, '%Y-%m-%d') AS tanggal_terbit, DATE_FORMAT(berlaku_sampai, '%Y-%m-%d') AS berlaku_sampai FROM sdm_kredensial WHERE id = ? AND deleted_at IS NULL", [id]);
  if (!cur) throw NotFound('Kredensial');
  // Validasi atas nilai gabungan (lama + perubahan) — sama dengan aturan saat tambah.
  const jenis = d.jenis ?? cur.jenis;
  // Jenis berubah ke STR/SIP/SIK tanpa nomor baru → nomor lama tetap (tidak dipaksa ulang).
  if (d.nomor !== undefined) d.nomor = normalNomorKredensial(jenis, d.nomor);
  const terbit = d.tanggal_terbit !== undefined ? d.tanggal_terbit : cur.tanggal_terbit;
  const sampai = d.berlaku_sampai !== undefined ? d.berlaku_sampai : cur.berlaku_sampai;
  if (terbit && sampai && sampai < terbit) throw BadRequest('Masa berlaku sebelum tanggal terbit');
  if (jenis === 'SIP' && !sampai) throw BadRequest('SIP wajib memiliki masa berlaku (5 tahun)');
  if (d.tanggal_terbit && d.tanggal_terbit > ymdHariIni()) throw BadRequest('Tanggal terbit tidak boleh di masa depan');
  const cols = Object.keys(d).filter((c) => d[c] !== undefined);
  if (cols.length) {
    const r = await query(`UPDATE sdm_kredensial SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND deleted_at IS NULL`, [...cols.map((c) => d[c]), id]);
    if (!r.affectedRows) throw NotFound('Kredensial');
    await audit(req, { aksi: 'UPDATE', entitas: 'sdm_kredensial', entitasId: id, data: d });
  }
  return ok(res, await queryOne(`${SELECT} WHERE k.id = ?`, [id]));
});

kredensialRouter.delete('/:id', requirePermission('sdm.kelola'), async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE sdm_kredensial SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Kredensial');
  await audit(req, { aksi: 'DELETE', entitas: 'sdm_kredensial', entitasId: id });
  return ok(res, { id });
});

// ---- Kewenangan klinis ----------------------------------------------------
const kewSchema = z.object({
  pegawai_id: zx.id(),
  no_surat: zx.optStr(80),
  tanggal_mulai: zx.date(),
  berlaku_sampai: zx.date(),
  rincian: z.array(z.object({ kewenangan: zx.str(200), kategori: z.enum(['MANDIRI', 'SUPERVISI']).default('MANDIRI') })).min(1, 'Isi minimal satu kewenangan'),
  catatan: zx.optStr(255),
});

kredensialRouter.get('/kewenangan', requirePermission('sdm.lihat', 'sdm.kelola', 'sdm.setujui'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.status) {
    where.push('kk.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.pegawai_id) {
    where.push('kk.pegawai_id = ?');
    params.push(Number(req.query.pegawai_id));
  }
  const rows = await query(
    `SELECT kk.*, DATE_FORMAT(kk.tanggal_mulai, '%Y-%m-%d') AS tanggal_mulai, DATE_FORMAT(kk.berlaku_sampai, '%Y-%m-%d') AS berlaku_sampai,
            ${NAMA_PEGAWAI_SQL('p')} AS pegawai_nama, p.nip, ua.nama AS diajukan_nama, us.nama AS disetujui_nama
       FROM sdm_kewenangan_klinis kk JOIN sdm_pegawai p ON p.id = kk.pegawai_id
       LEFT JOIN pengguna ua ON ua.id = kk.diajukan_by LEFT JOIN pengguna us ON us.id = kk.disetujui_by
      WHERE ${where.join(' AND ')} ORDER BY kk.id DESC LIMIT 300`,
    params,
  );
  return ok(res, rows);
});

kredensialRouter.post('/kewenangan', requirePermission('sdm.kelola'), validate({ body: kewSchema }), async (req, res) => {
  const d = req.body;
  await getPegawai(d.pegawai_id);
  if (d.berlaku_sampai < d.tanggal_mulai) throw BadRequest('Tanggal berlaku tidak valid');
  const r = await query(
    'INSERT INTO sdm_kewenangan_klinis (pegawai_id, no_surat, tanggal_mulai, berlaku_sampai, rincian, catatan, diajukan_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [d.pegawai_id, d.no_surat ?? null, d.tanggal_mulai, d.berlaku_sampai, JSON.stringify(d.rincian), d.catatan ?? null, req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'sdm_kewenangan_klinis', entitasId: r.insertId, data: d });
  return created(res, { id: r.insertId });
});

async function putuskanKewenangan(req, status) {
  const id = paramId(req);
  return transaction(async (conn) => {
    const kk = await queryOne('SELECT * FROM sdm_kewenangan_klinis WHERE id = ? FOR UPDATE', [id], conn);
    if (!kk) throw NotFound('Pengajuan kewenangan klinis');
    if (kk.status !== 'DIAJUKAN') throw Conflict(`Pengajuan sudah ${kk.status.toLowerCase()}`);
    // Pegawai yang bersangkutan & pembuat pengajuan tidak boleh memutuskan sendiri.
    const p = await getPegawai(kk.pegawai_id, conn);
    if (p.pengguna_id === req.user.id) throw Forbidden('Tidak dapat memutuskan kewenangan klinis diri sendiri');
    await assertCanApprove(req.user, kk.diajukan_by, 'sdm.setujui');
    await query('UPDATE sdm_kewenangan_klinis SET status = ?, disetujui_by = ?, disetujui_at = NOW(), catatan = COALESCE(?, catatan) WHERE id = ?', [status, req.user.id, req.body?.catatan ?? null, id], conn);
    return id;
  });
}
kredensialRouter.post('/kewenangan/:id/setujui', requirePermission('sdm.setujui'), validate({ body: setujuiSchema }), async (req, res) => {
  const id = await putuskanKewenangan(req, 'DISETUJUI');
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_kewenangan_klinis', entitasId: id, data: { status: 'DISETUJUI' } });
  return ok(res, { id, status: 'DISETUJUI' });
});
kredensialRouter.post('/kewenangan/:id/tolak', requirePermission('sdm.setujui'), validate({ body: tolakSchema }), async (req, res) => {
  const id = await putuskanKewenangan(req, 'DITOLAK');
  await audit(req, { aksi: 'UPDATE', entitas: 'sdm_kewenangan_klinis', entitasId: id, data: { status: 'DITOLAK', catatan: req.body?.catatan } });
  return ok(res, { id, status: 'DITOLAK' });
});
