/**
 * Endpoint SURAT KETERANGAN  →  /api/v1/surat
 *
 *   GET    /jenis          katalog jenis surat + definisi field form
 *   GET    /               daftar (jenis, dari, sampai, q = no surat / nama / No. RM)
 *   GET    /:id            detail untuk cetak (pasien, dokter, pengaturan RS)
 *   POST   /               buat surat (nomor otomatis per jenis per tahun)
 *   PATCH  /:id            ubah (hanya pembuat, di hari yang sama)
 *   DELETE /:id?alasan=    hapus (soft delete, wajib alasan)
 */
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { nextNoSurat } from '../../core/numbering.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { hitungUmur } from '../../utils/date.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { SURAT_JENIS, validateSuratData, catalogPublic } from './surat.catalog.js';
import { parseRange } from '../billing/billing.service.js';

export const suratRouter = Router();
suratRouter.use(requireAuth);

const NAMA_NAKES = `TRIM(CONCAT_WS(' ', NULLIF(n.gelar_depan,''), CONCAT(n.nama, IF(n.gelar_belakang IS NULL OR n.gelar_belakang = '', '', CONCAT(', ', n.gelar_belakang)))))`;

const createSchema = z.object({
  jenis: z.enum(Object.keys(SURAT_JENIS), { error: 'Jenis surat tidak valid' }),
  pasien_id: zx.id('Pasien wajib dipilih'),
  kunjungan_id: zx.optId(),
  dokter_id: zx.id('Dokter wajib dipilih'),
  tanggal: zx.date('Tanggal surat wajib diisi'),
  data: z.record(z.string(), z.any()).default({}),
});

suratRouter.get('/jenis', requirePermission('surat.lihat', 'surat.tambah'), (_req, res) => ok(res, catalogPublic()));

suratRouter.get('/', requirePermission('surat.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 's.tanggal', nomor: 's.no_surat' }, defaultSort: 's.id', defaultDir: 'DESC' });
  const where = ['s.deleted_at IS NULL'];
  const params = [];
  if (req.query.jenis) {
    where.push('s.jenis = ?');
    params.push(String(req.query.jenis));
  }
  // Pencarian (nomor surat / nama / No. RM) tidak dibatasi tanggal kecuali diminta.
  if (req.query.dari || !paging.search) {
    const { dari, sampai } = parseRange(req.query.dari, req.query.sampai, { defaultDays: 30 });
    where.push('s.tanggal BETWEEN ? AND ?');
    params.push(dari, sampai);
  }
  if (paging.search) {
    // v1: pencarian nomor surat tidak berfungsi. Di sini nomor dicari apa adanya
    // ("001/SKS" atau "SKS/RS/XI") maupun nama/No. RM pasien.
    where.push('(s.no_surat LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search.toUpperCase()), likeParam(paging.search));
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const from = 'FROM surat s JOIN pasien p ON p.id = s.pasien_id JOIN nakes n ON n.id = s.dokter_id';
  const [rows, count] = await Promise.all([
    query(
      `SELECT s.id, s.no_surat, s.jenis, s.tanggal, s.pasien_id, s.kunjungan_id, s.dokter_id, s.created_at, s.created_by,
              (SELECT sm.id FROM smpk sm WHERE sm.surat_id = s.id) AS smpk_id,
              p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, ${NAMA_NAKES} AS dokter_nama
         ${from} ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${whereSql}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, jenis_nama: SURAT_JENIS[r.jenis]?.nama ?? r.jenis })), pageMeta(paging, count.total));
});

suratRouter.get('/:id', requirePermission('surat.lihat'), async (req, res) => {
  const id = paramId(req);
  const s = await queryOne(
    `SELECT s.*, p.no_rm, p.nik, p.nama AS pasien_nama, p.jenis_kelamin, p.tempat_lahir, p.tanggal_lahir, p.alamat, p.pekerjaan,
            pk.nama AS pekerjaan_nama, ${NAMA_NAKES} AS dokter_nama, n.no_sip, n.ttd_path, n.spesialisasi,
            k.no_registrasi, k.waktu_daftar, u.nama AS unit_nama, (SELECT sm.id FROM smpk sm WHERE sm.surat_id = s.id) AS smpk_id
       FROM surat s
       JOIN pasien p ON p.id = s.pasien_id
       JOIN nakes n ON n.id = s.dokter_id
       LEFT JOIN referensi pk ON pk.kategori = 'PEKERJAAN' AND pk.kode = p.pekerjaan
       LEFT JOIN kunjungan k ON k.id = s.kunjungan_id
       LEFT JOIN unit u ON u.id = k.unit_id
      WHERE s.id = ? AND s.deleted_at IS NULL`,
    [id],
  );
  if (!s) throw NotFound('Surat');
  await assertAksesPasien(req.user, s.pasien_id, { req, sumber: 'Surat' }); // KEAMANAN
  const def = SURAT_JENIS[s.jenis];
  return ok(res, {
    ...s,
    umur: hitungUmur(s.tanggal_lahir, new Date(`${s.tanggal}T00:00:00`)),
    jenis_nama: def?.nama,
    judul: def?.judul,
    sections: def?.sections ?? [],
  });
});

suratRouter.post('/', requirePermission('surat.tambah'), validate({ body: createSchema }), async (req, res) => {
  const b = req.body;
  const def = SURAT_JENIS[b.jenis];
  const pasien = await queryOne('SELECT id, jenis_kelamin, tanggal_lahir, is_meninggal FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id]);
  if (!pasien) throw NotFound('Pasien');
  // KEAMANAN: pasien rahasia (VIP / kasus sensitif) — sama dengan GET /:id.
  await assertAksesPasien(req.user, b.pasien_id, { req, aksi: 'TULIS', sumber: 'Buat surat' });
  const dokter = await queryOne("SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [b.dokter_id]);
  if (!dokter) throw BadRequest('Penanda tangan harus dokter yang terdaftar');
  if (b.kunjungan_id) {
    const k = await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [b.kunjungan_id]);
    if (!k || k.pasien_id !== b.pasien_id) throw BadRequest('Kunjungan bukan milik pasien ini');
  }

  const { data, errors } = validateSuratData(b.jenis, b.data);
  if (Object.keys(errors).length) throw ValidationError(Object.fromEntries(Object.entries(errors).map(([k, v]) => [`data.${k}`, v])));
  def.check?.(data, pasien);
  if (b.jenis === 'KET_KEMATIAN') {
    if (data.tanggal_meninggal < String(pasien.tanggal_lahir).slice(0, 10)) throw ValidationError({ 'data.tanggal_meninggal': 'Tanggal meninggal sebelum tanggal lahir pasien' });
    const ada = await queryOne("SELECT no_surat FROM surat WHERE pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL LIMIT 1", [b.pasien_id]);
    if (ada) throw Conflict(`Surat keterangan kematian pasien ini sudah diterbitkan (${ada.no_surat})`);
  }

  const settings = await getAllSettings();
  const result = await transaction(async (conn) => {
    const noSurat = await nextNoSurat(conn, def.kode_nomor, settings.rumah_sakit.kode_rs || 'RS', new Date(`${b.tanggal}T00:00:00`));
    const r = await query(
      'INSERT INTO surat (no_surat, jenis, pasien_id, kunjungan_id, dokter_id, tanggal, data, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [noSurat, b.jenis, b.pasien_id, b.kunjungan_id ?? null, b.dokter_id, b.tanggal, JSON.stringify(data), req.user.id],
      conn,
    );
    // Surat kematian → tandai pasien meninggal (agar tidak bisa didaftarkan lagi).
    if (b.jenis === 'KET_KEMATIAN') {
      await query('UPDATE pasien SET is_meninggal = 1, tanggal_meninggal = ? WHERE id = ?', [`${data.tanggal_meninggal} ${data.jam_meninggal}:00`, b.pasien_id], conn);
    }
    return { id: r.insertId, no_surat: noSurat };
  });
  await audit(req, { aksi: 'CREATE', entitas: 'surat', entitasId: result.id, data: { no_surat: result.no_surat, jenis: b.jenis } });
  return created(res, result);
});

suratRouter.patch(
  '/:id',
  requirePermission('surat.tambah'),
  validate({ body: z.object({ dokter_id: zx.optId(), tanggal: zx.optDate(), data: z.record(z.string(), z.any()).optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const s = await queryOne('SELECT * FROM surat WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!s) throw NotFound('Surat');
    // Surat kematian yang sudah dilengkapi menjadi SMPK (N2-10) hanya diubah lewat menu SMPK agar
    // data terstruktur, data surat lama, & kiriman SATUSEHAT tetap sinkron.
    if (s.jenis === 'KET_KEMATIAN' && (await queryOne('SELECT id FROM smpk WHERE surat_id = ?', [id]))) throw Conflict('Surat ini adalah SMPK — ubah lewat menu SMPK');
    const isSuper = req.user.izin.includes('*');
    if (!isSuper && (Number(s.created_by) !== Number(req.user.id) || String(s.created_at).slice(0, 10) !== formatDate())) {
      throw Forbidden('Surat hanya bisa diubah oleh pembuatnya pada hari yang sama');
    }
    await assertAksesPasien(req.user, s.pasien_id, { req, aksi: 'TULIS', sumber: 'Ubah surat' }); // KEAMANAN
    const sets = [];
    const params = [];
    let dataBaru = null;
    if (req.body.data) {
      const { data, errors } = validateSuratData(s.jenis, req.body.data);
      if (Object.keys(errors).length) throw ValidationError(Object.fromEntries(Object.entries(errors).map(([k, v]) => [`data.${k}`, v])));
      const pasien = await queryOne('SELECT id, jenis_kelamin, tanggal_lahir, is_meninggal FROM pasien WHERE id = ?', [s.pasien_id]);
      SURAT_JENIS[s.jenis]?.check?.(data, pasien);
      dataBaru = data;
      sets.push('data = ?');
      params.push(JSON.stringify(data));
    }
    if (req.body.dokter_id) {
      // Sama dengan saat membuat: penanda tangan wajib dokter aktif.
      const dokter = await queryOne("SELECT id FROM nakes WHERE id = ? AND aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI')", [req.body.dokter_id]);
      if (!dokter) throw BadRequest('Penanda tangan harus dokter yang terdaftar');
      sets.push('dokter_id = ?');
      params.push(req.body.dokter_id);
    }
    // Tanggal surat tidak mengubah nomor (nomor sudah diterbitkan).
    if (req.body.tanggal) {
      sets.push('tanggal = ?');
      params.push(req.body.tanggal);
    }
    if (sets.length) {
      await transaction(async (conn) => {
        await query(`UPDATE surat SET ${sets.join(', ')} WHERE id = ?`, [...params, id], conn);
        // Koreksi waktu kematian ikut memperbarui data induk pasien.
        if (s.jenis === 'KET_KEMATIAN' && dataBaru) {
          await query('UPDATE pasien SET tanggal_meninggal = ? WHERE id = ?', [`${dataBaru.tanggal_meninggal} ${dataBaru.jam_meninggal}:00`, s.pasien_id], conn);
        }
      });
    }
    await audit(req, { aksi: 'UPDATE', entitas: 'surat', entitasId: id, data: req.body });
    return ok(res, { id });
  },
);

suratRouter.delete('/:id', requirePermission('surat.hapus'), async (req, res) => {
  const id = paramId(req);
  const alasan = String(req.query.alasan ?? req.body?.alasan ?? '').trim();
  if (alasan.length < 3) throw BadRequest('Alasan hapus wajib diisi (minimal 3 karakter)');
  const hasil = await transaction(async (conn) => {
    const s = await queryOne('SELECT id, jenis, pasien_id FROM surat WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [id], conn);
    if (!s) throw NotFound('Surat');
    await query('UPDATE surat SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ?', [alasan.slice(0, 255), id], conn);
    // Surat kematian yang salah terbit dihapus → status meninggal pasien dikembalikan, KECUALI
    // ada dasar lain (surat kematian aktif lain / kunjungan dengan cara pulang meninggal).
    let pulihkan = false;
    if (s.jenis === 'KET_KEMATIAN') {
      const lain = await queryOne(
        `SELECT (SELECT COUNT(*) FROM surat WHERE pasien_id = ? AND jenis = 'KET_KEMATIAN' AND deleted_at IS NULL)
              + (SELECT COUNT(*) FROM kunjungan WHERE pasien_id = ? AND status = 'SELESAI' AND (cara_pulang = 'MENINGGAL' OR keadaan_pulang LIKE 'MENINGGAL%')) AS n`,
        [s.pasien_id, s.pasien_id],
        conn,
      );
      if (!Number(lain.n)) {
        await query('UPDATE pasien SET is_meninggal = 0, tanggal_meninggal = NULL WHERE id = ?', [s.pasien_id], conn);
        pulihkan = true;
      }
    }
    return { pulihkan };
  });
  await audit(req, { aksi: 'DELETE', entitas: 'surat', entitasId: id, data: { alasan, status_meninggal_dipulihkan: hasil.pulihkan || undefined } });
  return ok(res, { id });
});
