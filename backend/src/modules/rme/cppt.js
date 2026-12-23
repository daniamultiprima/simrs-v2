/**
 * CPPT — Catatan Perkembangan Pasien Terintegrasi (format SOAP) + verifikasi DPJP.
 * Instruksi lisan/telepon wajib dikonfirmasi (TBaK) & diverifikasi DPJP — SKP 2 / STARKES.
 *
 *   GET    /rme/kunjungan/:kid/cppt
 *   POST   /rme/kunjungan/:kid/cppt
 *   PATCH  /rme/cppt/:id                  hanya penulis, ≤ 24 jam, belum diverifikasi
 *   DELETE /rme/cppt/:id   { alasan }     soft delete + audit
 *   POST   /rme/cppt/:id/verifikasi       oleh DPJP pasien
 *   POST   /rme/cppt/verifikasi-massal    { ids: [] }
 *   GET    /rme/cppt/belum-verifikasi?dokter_id=&tanggal=&unit_id=
 *
 * Aturan: catatan yang ditulis DPJP sendiri otomatis terverifikasi.
 *
 * [N2-28] Dokumentasi cepat (modules/dokumentasi-cepat): CPPT dari "salin CPPT sebelumnya" mengirim
 * `disalin_dari_id` (CPPT pasien yang sama). Bila isi S/O/A/P masih IDENTIK dengan sumber (sidik SOAP
 * yang sama dengan deteksi CPPT tersalin di klaim/fraud.js), penulis wajib `konfirmasi_salin: true`
 * (422 bila tidak) → `salin_identik` = 1. CPPT dari templat mencatat `templat_id`.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { getKunjungan, assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { alasanSchema, assertAuthorWindow, isSuper, notifyRme, now, resolveNakes } from './rme.common.js';
import { sidikSoap } from '../dokumentasi-cepat/sidik.js';

const text = (max = 5000) => z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(max, `Maksimal ${max} karakter`).nullable().optional());

const cpptSchema = z.object({
  waktu: zx.datetimeLalu().optional(),
  subjective: text(),
  objective: text(),
  assessment: text(),
  plan: text(),
  instruksi: text(),
  penulis_id: zx.optId(),
  // SKP 2 — instruksi lisan/telepon: Tulis, Baca ulang, Konfirmasi (TBaK) + dokter pemberi instruksi.
  tbak: zx.bool().default(false),
  tbak_pemberi_id: zx.optId(),
  tbak_konfirmasi: zx.bool().optional(),
  // [N2-28] salin-maju & templat (lihat kepala berkas).
  disalin_dari_id: zx.optId(),
  konfirmasi_salin: zx.bool().optional(),
  templat_id: zx.optId(),
});
const cpptUpdateSchema = partialUpdate(cpptSchema.omit({ penulis_id: true, tbak: true, tbak_pemberi_id: true, tbak_konfirmasi: true, disalin_dari_id: true, templat_id: true }));

const PESAN_SALIN_IDENTIK = 'Isi S/O/A/P masih sama persis dengan CPPT yang disalin. Sesuaikan dengan kondisi pasien saat ini, atau konfirmasi bahwa isinya memang masih berlaku.';

/** [N2-28] CPPT sumber salin-maju: milik pasien yang sama & belum dihapus. */
async function cpptSumber(id, pasienId, conn) {
  return queryOne(
    `SELECT c.id, c.subjective, c.objective, c.assessment, c.plan FROM cppt c JOIN kunjungan ks ON ks.id = c.kunjungan_id
      WHERE c.id = ? AND c.deleted_at IS NULL AND ks.pasien_id = ?`,
    [id, pasienId],
    conn,
  );
}

/** Instruksi lisan/telepon wajib lengkap: isi instruksi, pemberi instruksi, dan konfirmasi baca ulang. */
function assertTbak(d) {
  if (!d.tbak) return;
  const e = {};
  if (!d.instruksi) e.instruksi = 'Tuliskan instruksi lisan/telepon yang diterima';
  if (!d.tbak_pemberi_id) e.tbak_pemberi_id = 'Dokter pemberi instruksi wajib dipilih';
  if (d.tbak_konfirmasi !== true) e.tbak_konfirmasi = 'Konfirmasi bahwa instruksi sudah dibaca ulang & dikonfirmasi ke pemberi';
  if (Object.keys(e).length) throw ValidationError(e);
}

function assertSoapTerisi(d) {
  if (!['subjective', 'objective', 'assessment', 'plan', 'instruksi'].some((k) => d[k])) {
    throw ValidationError({ subjective: 'Isi minimal salah satu bagian S / O / A / P' });
  }
}

/** Profesi tampilan: semua jenis dokter disatukan "DOKTER". */
const profesiLabel = (p) => (p && p.startsWith('DOKTER') ? 'DOKTER' : p ?? 'LAINNYA');

const SELECT = `
  SELECT c.*, ${NAMA_NAKES_SQL('pn')} AS penulis_nama, ${NAMA_NAKES_SQL('vf')} AS verifikator_nama, ${NAMA_NAKES_SQL('tb')} AS tbak_pemberi_nama, sc.waktu AS disalin_dari_waktu
    FROM cppt c
    JOIN nakes pn ON pn.id = c.penulis_id
    LEFT JOIN nakes vf ON vf.id = c.verified_by
    LEFT JOIN nakes tb ON tb.id = c.tbak_pemberi_id
    LEFT JOIN cppt sc ON sc.id = c.disalin_dari_id`;

export const cpptRouter = Router();

cpptRouter.get('/kunjungan/:kid/cppt', requirePermission('rme.lihat'), async (req, res) => {
  const kid = paramId(req, 'kid');
  const withDeleted = req.query.terhapus === 'true';
  const rows = await query(`${SELECT} WHERE c.kunjungan_id = ? ${withDeleted ? '' : 'AND c.deleted_at IS NULL'} ORDER BY c.waktu DESC, c.id DESC`, [kid]);
  return ok(res, rows);
});

/**
 * Dokter verifikator: akun yang tertaut ke data nakes SELALU memakai dirinya sendiri
 * (parameter dokter_id diabaikan — tidak bisa melihat/memverifikasi atas nama dokter lain).
 * Hanya Super Admin (tanpa tautan nakes) yang boleh memilih dokter.
 */
function dokterVerifikator(req, dariBody) {
  if (req.user.nakesId) return Number(req.user.nakesId);
  if (isSuper(req)) return Number(dariBody || 0) || null;
  throw Forbidden('Akun Anda belum ditautkan ke data dokter — verifikasi CPPT hanya oleh DPJP / dokter pemberi instruksi.');
}

cpptRouter.get('/cppt/belum-verifikasi', requirePermission('rme.verifikasi'), async (req, res) => {
  const dokterId = dokterVerifikator(req, req.query.dokter_id);
  const where = ['c.deleted_at IS NULL', 'c.is_verified = 0'];
  const params = [];
  if (dokterId) {
    // DPJP pasien, atau dokter yang memberi instruksi lisan/telepon (TBaK).
    where.push('(k.dokter_id = ? OR c.tbak_pemberi_id = ?)');
    params.push(dokterId, dokterId);
  } else if (!isSuper(req)) {
    throw ValidationError({ dokter_id: 'Pilih dokter (DPJP)' });
  }
  if (typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal)) {
    where.push('c.waktu >= ? AND c.waktu < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(req.query.tanggal, req.query.tanggal);
  }
  if (req.query.unit_id) {
    where.push('k.unit_id = ?');
    params.push(Number(req.query.unit_id));
  }
  const BATAS = 300;
  const [rows, count] = await Promise.all([
    query(
      `${SELECT.replace('FROM cppt c', 'FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id')
        .replace('SELECT c.*,', 'SELECT c.*, k.no_registrasi, k.jenis, p.no_rm, p.nama AS pasien_nama, u.nama AS unit_nama,')}
        WHERE ${where.join(' AND ')} ORDER BY c.waktu ASC LIMIT ${BATAS}`,
      params,
    ),
    queryOne(`SELECT COUNT(*) AS total FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id WHERE ${where.join(' AND ')}`, params),
  ]);
  // meta.total → frontend memberi tahu bila daftar terpotong (verifikasi bertahap, terlama dulu).
  return ok(res, rows, { total: Number(count.total), limit: BATAS });
});

cpptRouter.post('/kunjungan/:kid/cppt', requirePermission('rme.tulis'), validate({ body: cpptSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const d = req.body;
  assertSoapTerisi(d);
  assertTbak(d);
  const penulisId = resolveNakes(req, d.penulis_id, 'Penulis CPPT');

  const { id, k } = await transaction(async (conn) => {
    const k = await assertKunjunganAktif(kid, conn);
    const nakes = await queryOne('SELECT profesi FROM nakes WHERE id = ? AND deleted_at IS NULL', [penulisId], conn);
    if (!nakes) throw NotFound('Tenaga kesehatan penulis');
    if (d.tbak) {
      const pemberi = await queryOne("SELECT id FROM nakes WHERE id = ? AND profesi LIKE 'DOKTER%' AND deleted_at IS NULL", [d.tbak_pemberi_id], conn);
      if (!pemberi) throw ValidationError({ tbak_pemberi_id: 'Pemberi instruksi harus dokter yang terdaftar' });
      if (Number(d.tbak_pemberi_id) === penulisId) throw ValidationError({ tbak_pemberi_id: 'Instruksi lisan diterima dari dokter lain — bukan dari penulis sendiri' });
    }
    // [N2-28] Salin-maju: sumber harus CPPT pasien yang sama; isi identik wajib dikonfirmasi penulis.
    let salinIdentik = 0;
    if (d.disalin_dari_id) {
      const src = await cpptSumber(d.disalin_dari_id, k.pasien_id, conn);
      if (!src) throw ValidationError({ disalin_dari_id: 'CPPT sumber tidak ditemukan atau bukan milik pasien ini' });
      salinIdentik = sidikSoap({ subjective: d.subjective ?? null, objective: d.objective ?? null, assessment: d.assessment ?? null, plan: d.plan ?? null }) === sidikSoap(src) ? 1 : 0;
      if (salinIdentik && d.konfirmasi_salin !== true) throw ValidationError({ konfirmasi_salin: PESAN_SALIN_IDENTIK });
    }
    if (d.templat_id && !(await queryOne('SELECT id FROM templat_cppt WHERE id = ?', [d.templat_id], conn))) {
      throw ValidationError({ templat_id: 'Templat tidak ditemukan' });
    }
    // Catatan DPJP sendiri otomatis terverifikasi — kecuali TBaK, yang wajib diverifikasi pemberi instruksi.
    const autoVerif = !d.tbak && k.dokter_id && Number(k.dokter_id) === penulisId;
    const r = await query(
      `INSERT INTO cppt (kunjungan_id, waktu, profesi, penulis_id, subjective, objective, assessment, plan, instruksi, disalin_dari_id, salin_identik, templat_id,
                         tbak, tbak_pemberi_id, is_verified, verified_by, verified_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [kid, d.waktu ?? now(), profesiLabel(nakes.profesi), penulisId, d.subjective ?? null, d.objective ?? null, d.assessment ?? null, d.plan ?? null,
        d.instruksi ?? null, d.disalin_dari_id ?? null, salinIdentik, d.templat_id ?? null,
        d.tbak ? 1 : 0, d.tbak ? d.tbak_pemberi_id : null, autoVerif ? 1 : 0, autoVerif ? penulisId : null, autoVerif ? now() : null, req.user.id],
      conn,
    );
    return { id: r.insertId, k };
  });

  notifyRme(k, 'cppt');
  await audit(req, { aksi: 'CREATE', entitas: 'cppt', entitasId: id, data: { kunjungan_id: kid, tbak: d.tbak || undefined, disalin_dari_id: d.disalin_dari_id ?? undefined, konfirmasi_salin: d.disalin_dari_id ? Boolean(d.konfirmasi_salin) : undefined, templat_id: d.templat_id ?? undefined } });
  return created(res, await queryOne(`${SELECT} WHERE c.id = ?`, [id]));
});

cpptRouter.patch('/cppt/:id', requirePermission('rme.tulis'), validate({ body: cpptUpdateSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM cppt WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('CPPT');
  assertAuthorWindow(row, req, 'CPPT');
  if (row.is_verified) throw Conflict('CPPT sudah diverifikasi DPJP sehingga tidak bisa diubah. Tulis CPPT koreksi baru.');
  const k = await assertKunjunganAktif(row.kunjungan_id);

  const cols = ['waktu', 'subjective', 'objective', 'assessment', 'plan', 'instruksi'].filter((c) => req.body[c] !== undefined);
  assertSoapTerisi({ ...row, ...req.body });
  if (row.tbak && req.body.instruksi === null) throw ValidationError({ instruksi: 'Instruksi lisan/telepon (TBaK) tidak boleh dikosongkan' });
  // [N2-28] CPPT salin-maju: hitung ulang kesamaan dengan sumber; menjadi identik → wajib konfirmasi.
  let setSalin = '';
  const salinParams = [];
  if (row.disalin_dari_id && cols.some((c) => ['subjective', 'objective', 'assessment', 'plan'].includes(c))) {
    const src = await cpptSumber(row.disalin_dari_id, k.pasien_id);
    const identik = src && sidikSoap(Object.fromEntries(['subjective', 'objective', 'assessment', 'plan'].map((c) => [c, req.body[c] !== undefined ? req.body[c] : row[c]]))) === sidikSoap(src) ? 1 : 0;
    if (identik && !row.salin_identik && req.body.konfirmasi_salin !== true) throw ValidationError({ konfirmasi_salin: PESAN_SALIN_IDENTIK });
    setSalin = ', salin_identik = ?';
    salinParams.push(identik);
  }
  if (cols.length) {
    // `AND is_verified = 0`: DPJP bisa memverifikasi di antara pemeriksaan di atas & UPDATE ini —
    // catatan yang sudah diverifikasi tidak boleh berubah isinya.
    const r = await query(`UPDATE cppt SET ${cols.map((c) => `${c} = ?`).join(', ')}${setSalin} WHERE id = ? AND is_verified = 0 AND deleted_at IS NULL`, [...cols.map((c) => req.body[c]), ...salinParams, id]);
    if (!r.affectedRows) throw Conflict('CPPT baru saja diverifikasi/dihapus sehingga tidak bisa diubah. Muat ulang halaman.');
    notifyRme(k, 'cppt');
    // Simpan isi lama di audit agar riwayat perubahan rekam medis bisa ditelusuri.
    await audit(req, { aksi: 'UPDATE', entitas: 'cppt', entitasId: id, data: { sebelum: Object.fromEntries(cols.map((c) => [c, row[c]])), sesudah: req.body } });
  }
  return ok(res, await queryOne(`${SELECT} WHERE c.id = ?`, [id]));
});

cpptRouter.delete('/cppt/:id', requirePermission('rme.tulis', 'rme.hapus'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const row = await queryOne('SELECT * FROM cppt WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw NotFound('CPPT');
  assertAuthorWindow(row, req, 'CPPT');
  if (row.is_verified) throw Conflict('CPPT yang sudah diverifikasi tidak bisa dihapus');
  const k = await assertKunjunganAktif(row.kunjungan_id);
  const r = await query('UPDATE cppt SET deleted_at = NOW(), alasan_hapus = ? WHERE id = ? AND is_verified = 0 AND deleted_at IS NULL', [req.body.alasan, id]);
  if (!r.affectedRows) throw Conflict('CPPT baru saja diverifikasi/dihapus. Muat ulang halaman.');
  notifyRme(k, 'cppt');
  await audit(req, { aksi: 'DELETE', entitas: 'cppt', entitasId: id, data: { alasan: req.body.alasan, isi: { s: row.subjective, o: row.objective, a: row.assessment, p: row.plan } } });
  return ok(res, { id });
});

/** Verifikasi satu/banyak CPPT oleh DPJP. Mengembalikan jumlah yang terverifikasi. */
async function verifikasi(req, ids) {
  const verifier = dokterVerifikator(req, req.body?.dokter_id);
  if (!verifier) throw ValidationError({ dokter_id: 'Pilih dokter (DPJP)' });
  return transaction(async (conn) => {
    const rows = await query(
      `SELECT c.id, c.is_verified, c.tbak, c.tbak_pemberi_id, k.dokter_id FROM cppt c JOIN kunjungan k ON k.id = c.kunjungan_id
        WHERE c.id IN (?) AND c.deleted_at IS NULL FOR UPDATE`,
      [ids],
      conn,
    );
    if (rows.length !== ids.length) throw NotFound('Sebagian CPPT');
    for (const r of rows) {
      const bolehVerif = Number(r.dokter_id) === verifier || (r.tbak && Number(r.tbak_pemberi_id) === verifier);
      if (!isSuper(req) && !bolehVerif) {
        throw Forbidden(r.tbak ? 'Hanya DPJP atau dokter pemberi instruksi (TBaK) yang dapat memverifikasi CPPT ini' : 'Hanya DPJP pasien yang dapat memverifikasi CPPT ini');
      }
    }
    const todo = rows.filter((r) => !r.is_verified).map((r) => r.id);
    if (todo.length) {
      await query('UPDATE cppt SET is_verified = 1, verified_by = ?, verified_at = NOW() WHERE id IN (?)', [verifier, todo], conn);
    }
    return todo;
  });
}

cpptRouter.post('/cppt/:id/verifikasi', requirePermission('rme.verifikasi'), async (req, res) => {
  const id = paramId(req);
  const done = await verifikasi(req, [id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'cppt', entitasId: id, data: { verifikasi: true } });
  const row = await queryOne(`${SELECT} WHERE c.id = ?`, [id]);
  notifyRme(await getKunjungan(row.kunjungan_id), 'cppt');
  return ok(res, { ...row, baru_diverifikasi: done.length > 0 });
});

cpptRouter.post(
  '/cppt/verifikasi-massal',
  requirePermission('rme.verifikasi'),
  validate({ body: z.object({ ids: z.array(z.coerce.number().int().positive()).min(1, 'Pilih minimal satu CPPT').max(300), dokter_id: zx.optId() }) }),
  async (req, res) => {
    const ids = [...new Set(req.body.ids)];
    const done = await verifikasi(req, ids);
    await audit(req, { aksi: 'UPDATE', entitas: 'cppt', data: { verifikasi_massal: done } });
    return ok(res, { jumlah: done.length });
  },
);
