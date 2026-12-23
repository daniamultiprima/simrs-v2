/**
 * ICRA — INFECTION CONTROL RISK ASSESSMENT untuk renovasi/konstruksi  (/api/v1/mfk/icra)
 * Dasar: STARKES (KMK HK.01.07/MENKES/1596/2024) bab PPI & MFK — penilaian risiko pengendalian infeksi
 * sebelum renovasi/konstruksi/pembongkaran, langkah pencegahan sesuai kelas (matriks tipe konstruksi ×
 * kelompok risiko pasien, CDC/ASHE), persetujuan & pemantauan oleh Komite/Tim PPI.
 *
 *   GET  /icra/matriks                            matriks & daftar langkah pengendalian
 *   GET  /icra?status=&page= · GET /icra/:id      (+ inspeksi)
 *   POST /icra                                    ajukan (icra.ajukan) — langkah wajib kelas minimal harus dicentang
 *   PATCH /icra/:id                               ubah pengajuan (DIAJUKAN/DITOLAK → DIAJUKAN)
 *   POST /icra/:id/keputusan { keputusan, kelas_ditetapkan, catatan, langkah? }   (icra.setujui, bukan pengaju)
 *   POST /icra/:id/mulai · POST /icra/:id/selesai · POST /icra/:id/batal { alasan }
 *   POST /icra/:id/inspeksi { tanggal, patuh, temuan, tindakan }                     (icra.setujui; saat BERJALAN)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { LANGKAH_ICRA, MATRIKS_ICRA, SEL_III_IV, kelasIcra, kelasLebihKetat, langkahWajib } from './mfk.rules.js';

registerLampiranEntitas('icra_proyek', { lihat: ['icra.lihat', 'icra.ajukan', 'icra.setujui'], tulis: ['icra.ajukan', 'icra.setujui'], tipe: ['pdf', 'image'] });

export const icraRouter = Router();
const LIHAT = requirePermission('icra.lihat', 'icra.ajukan', 'icra.setujui');
const AJUKAN = requirePermission('icra.ajukan', 'icra.setujui');
const SETUJUI = requirePermission('icra.setujui');
const KODE_LANGKAH = LANGKAH_ICRA.map((l) => l.kode);

const SELECT = `SELECT p.*, u.nama AS unit_nama, pa.nama AS diajukan_oleh, pp.nama AS ppi_oleh,
       (SELECT COUNT(*) FROM icra_inspeksi i WHERE i.proyek_id = p.id) AS jumlah_inspeksi,
       (SELECT COUNT(*) FROM icra_inspeksi i WHERE i.proyek_id = p.id AND i.patuh = 0) AS inspeksi_tidak_patuh
  FROM icra_proyek p LEFT JOIN unit u ON u.id = p.unit_id LEFT JOIN pengguna pa ON pa.id = p.diajukan_by LEFT JOIN pengguna pp ON pp.id = p.ppi_by`;

async function ambil(id, conn) {
  const p = await queryOne(`${SELECT} WHERE p.id = ?`, [id], conn);
  if (!p) throw NotFound('ICRA');
  p.langkah = p.langkah ?? [];
  p.langkah_wajib = langkahWajib(p.kelas_ditetapkan ?? p.kelas_minimal);
  p.langkah_kurang = p.langkah_wajib.filter((k) => !p.langkah.includes(k));
  return p;
}

icraRouter.get('/icra/matriks', LIHAT, (_req, res) => ok(res, { matriks: MATRIKS_ICRA, sel_iii_iv: [...SEL_III_IV], langkah: LANGKAH_ICRA }));

icraRouter.get(
  '/icra',
  LIHAT,
  validate({ query: z.object({ status: z.enum(['DIAJUKAN', 'DISETUJUI', 'DITOLAK', 'BERJALAN', 'SELESAI', 'BATAL']).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(30) }) }),
  async (req, res) => {
    const q = req.validQuery;
    const w = q.status ? 'WHERE p.status = ?' : '';
    const params = q.status ? [q.status] : [];
    const [rows, total] = await Promise.all([
      query(`${SELECT} ${w} ORDER BY FIELD(p.status,'DIAJUKAN','BERJALAN','DISETUJUI','DITOLAK','SELESAI','BATAL'), p.tanggal_mulai DESC, p.id DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
      queryOne(`SELECT COUNT(*) AS n FROM icra_proyek p ${w}`, params),
    ]);
    return ok(res, rows.map((r) => ({ ...r, jumlah_inspeksi: Number(r.jumlah_inspeksi), inspeksi_tidak_patuh: Number(r.inspeksi_tidak_patuh) })), {
      page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)),
    });
  },
);

icraRouter.get('/icra/:id', LIHAT, async (req, res) => {
  const p = await ambil(paramId(req));
  p.inspeksi = await query('SELECT i.*, u.nama AS petugas_nama FROM icra_inspeksi i LEFT JOIN pengguna u ON u.id = i.petugas_id WHERE i.proyek_id = ? ORDER BY i.tanggal DESC, i.id DESC', [p.id]);
  return ok(res, p);
});

const proyekSchema = z
  .object({
    nama_proyek: zx.str(200),
    unit_id: zx.optId(),
    lokasi: zx.str(255, 'Lokasi pekerjaan wajib diisi'),
    deskripsi: z.string({ error: 'Deskripsi pekerjaan wajib diisi' }).trim().min(10, 'Deskripsi minimal 10 karakter').max(5000),
    pelaksana: zx.optStr(150),
    tanggal_mulai: zx.date(),
    tanggal_selesai: zx.date(),
    tipe_konstruksi: z.enum(['A', 'B', 'C', 'D'], { error: 'Pilih tipe konstruksi' }),
    kelompok_risiko: z.enum(['RENDAH', 'SEDANG', 'TINGGI', 'TERTINGGI'], { error: 'Pilih kelompok risiko pasien' }),
    area_terdampak: zx.optStr(500),
    langkah: z.array(z.enum(KODE_LANGKAH)).max(KODE_LANGKAH.length).default([]),
  })
  .refine((b) => b.tanggal_selesai >= b.tanggal_mulai, { path: ['tanggal_selesai'], message: 'Tanggal selesai sebelum tanggal mulai' });

/** Langkah wajib kelas minimal harus dicentang. */
function cekLangkah(kelas, langkah) {
  const kurang = langkahWajib(kelas).filter((k) => !langkah.includes(k));
  if (kurang.length) {
    const label = LANGKAH_ICRA.filter((l) => kurang.includes(l.kode)).map((l) => l.label);
    throw Object.assign(BadRequest(`Langkah pengendalian kelas ${kelas} belum lengkap: ${label.join('; ')}`), { details: { langkah: `${kurang.length} langkah wajib belum dicentang` } });
  }
}

icraRouter.post('/icra', AJUKAN, validate({ body: proyekSchema }), async (req, res) => {
  const b = req.body;
  if (b.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id]))) throw NotFound('Unit');
  const kelas = kelasIcra(b.tipe_konstruksi, b.kelompok_risiko);
  const langkah = [...new Set(b.langkah)];
  cekLangkah(kelas.minimal, langkah);
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'ICRA');
    const r = await query(
      `INSERT INTO icra_proyek (no_icra, nama_proyek, unit_id, lokasi, deskripsi, pelaksana, tanggal_mulai, tanggal_selesai, tipe_konstruksi, kelompok_risiko, kelas_minimal, area_terdampak, langkah, diajukan_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.nama_proyek, b.unit_id ?? null, b.lokasi, b.deskripsi, b.pelaksana ?? null, b.tanggal_mulai, b.tanggal_selesai, b.tipe_konstruksi, b.kelompok_risiko, kelas.minimal, b.area_terdampak ?? null, JSON.stringify(langkah), req.user.id],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'icra_proyek', entitasId: r.insertId, data: { no_icra: no, kelas_minimal: kelas.minimal } }, conn);
    return r.insertId;
  });
  return created(res, { ...(await ambil(id)), rekomendasi_kelas: kelas.rekomendasi });
});

icraRouter.patch('/icra/:id', AJUKAN, validate({ body: proyekSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const p = await queryOne('SELECT * FROM icra_proyek WHERE id = ? FOR UPDATE', [id], conn);
    if (!p) throw NotFound('ICRA');
    if (!['DIAJUKAN', 'DITOLAK'].includes(p.status)) throw Conflict('ICRA yang sudah disetujui/berjalan tidak dapat diubah — ajukan ICRA baru bila lingkup berubah');
    if (Number(p.diajukan_by) !== Number(req.user.id) && !hasPermission(req.user.izin, 'icra.setujui')) throw Forbidden('Hanya pengaju atau Tim PPI yang dapat mengubah pengajuan');
    if (b.unit_id && !(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id], conn))) throw NotFound('Unit');
    const kelas = kelasIcra(b.tipe_konstruksi, b.kelompok_risiko);
    const langkah = [...new Set(b.langkah)];
    cekLangkah(kelas.minimal, langkah);
    await query(
      `UPDATE icra_proyek SET nama_proyek = ?, unit_id = ?, lokasi = ?, deskripsi = ?, pelaksana = ?, tanggal_mulai = ?, tanggal_selesai = ?, tipe_konstruksi = ?, kelompok_risiko = ?,
         kelas_minimal = ?, kelas_ditetapkan = NULL, area_terdampak = ?, langkah = ?, status = 'DIAJUKAN', ppi_by = NULL, ppi_at = NULL WHERE id = ?`,
      [b.nama_proyek, b.unit_id ?? null, b.lokasi, b.deskripsi, b.pelaksana ?? null, b.tanggal_mulai, b.tanggal_selesai, b.tipe_konstruksi, b.kelompok_risiko, kelas.minimal, b.area_terdampak ?? null, JSON.stringify(langkah), id],
      conn,
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'icra_proyek', entitasId: id, data: { kelas_minimal: kelas.minimal, diajukan_ulang: p.status === 'DITOLAK' } }, conn);
  });
  return ok(res, await ambil(id));
});

icraRouter.post(
  '/icra/:id/keputusan',
  SETUJUI,
  validate({
    body: z
      .object({
        keputusan: z.enum(['DISETUJUI', 'DITOLAK']),
        kelas_ditetapkan: z.enum(['I', 'II', 'III', 'IV']).optional(),
        catatan: zx.optStr(1000),
        langkah: z.array(z.enum(KODE_LANGKAH)).max(KODE_LANGKAH.length).optional(),
      })
      .refine((b) => b.keputusan !== 'DITOLAK' || (b.catatan && b.catatan.length >= 5), { path: ['catatan'], message: 'Isi alasan penolakan (min. 5 karakter)' })
      .refine((b) => b.keputusan !== 'DISETUJUI' || b.kelas_ditetapkan, { path: ['kelas_ditetapkan'], message: 'Tetapkan kelas pencegahan' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    await transaction(async (conn) => {
      const p = await queryOne('SELECT * FROM icra_proyek WHERE id = ? FOR UPDATE', [id], conn);
      if (!p) throw NotFound('ICRA');
      if (p.status !== 'DIAJUKAN') throw Conflict(`ICRA berstatus ${p.status} — tidak menunggu keputusan`);
      // Pemisahan tugas: pengaju tidak menyetujui pengajuannya sendiri.
      if (Number(p.diajukan_by) === Number(req.user.id)) throw Forbidden('Keputusan ICRA harus diberikan oleh anggota Tim PPI selain pengaju');
      const langkah = b.langkah ? [...new Set(b.langkah)] : p.langkah ?? [];
      if (b.keputusan === 'DISETUJUI') {
        if (!kelasLebihKetat(b.kelas_ditetapkan, p.kelas_minimal)) throw BadRequest(`Kelas pencegahan minimal ${p.kelas_minimal} (matriks ICRA)`);
        cekLangkah(b.kelas_ditetapkan, langkah);
      }
      await query('UPDATE icra_proyek SET status = ?, kelas_ditetapkan = ?, langkah = ?, ppi_by = ?, ppi_at = NOW(), ppi_catatan = ? WHERE id = ?', [
        b.keputusan, b.keputusan === 'DISETUJUI' ? b.kelas_ditetapkan : null, JSON.stringify(langkah), req.user.id, b.catatan ?? null, id,
      ], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'icra_proyek', entitasId: id, data: { keputusan: b.keputusan, kelas: b.kelas_ditetapkan ?? null } }, conn);
    });
    return ok(res, await ambil(id));
  },
);

const ubahStatus = (path, dari, ke, pesan) =>
  icraRouter.post(`/icra/:id/${path}`, AJUKAN, validate({ body: z.object({ alasan: zx.optStr(255) }) }), async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      const p = await queryOne('SELECT * FROM icra_proyek WHERE id = ? FOR UPDATE', [id], conn);
      if (!p) throw NotFound('ICRA');
      if (!dari.includes(p.status)) throw Conflict(pesan);
      if (ke === 'SELESAI') {
        const insp = await queryOne('SELECT COUNT(*) AS n, SUM(patuh = 1) AS patuh FROM icra_inspeksi WHERE proyek_id = ?', [id], conn);
        if (!Number(insp.n)) throw BadRequest('Belum ada inspeksi PPI — lakukan inspeksi akhir sebelum menutup ICRA');
      }
      if (ke === 'BATAL' && !(req.body.alasan && req.body.alasan.length >= 5)) throw BadRequest('Isi alasan pembatalan (min. 5 karakter)');
      await query('UPDATE icra_proyek SET status = ?, ppi_catatan = IF(? IS NULL, ppi_catatan, CONCAT_WS(\' · \', ppi_catatan, ?)) WHERE id = ?', [ke, req.body.alasan ?? null, req.body.alasan ? `Batal: ${req.body.alasan}` : null, id], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'icra_proyek', entitasId: id, data: { status: ke, alasan: req.body.alasan ?? null } }, conn);
    });
    return ok(res, await ambil(id));
  });
ubahStatus('mulai', ['DISETUJUI'], 'BERJALAN', 'Pekerjaan hanya dapat dimulai setelah ICRA disetujui PPI');
ubahStatus('selesai', ['BERJALAN'], 'SELESAI', 'Hanya ICRA yang sedang berjalan yang dapat diselesaikan');
ubahStatus('batal', ['DIAJUKAN', 'DISETUJUI', 'DITOLAK'], 'BATAL', 'ICRA yang sedang berjalan/selesai tidak dapat dibatalkan');

icraRouter.post(
  '/icra/:id/inspeksi',
  SETUJUI,
  validate({
    body: z
      .object({ tanggal: zx.dateLalu(), patuh: zx.bool(), temuan: zx.optStr(500), tindakan: zx.optStr(500) })
      .refine((b) => b.patuh || (b.temuan && b.tindakan), { path: ['temuan'], message: 'Isi temuan & tindakan perbaikan bila tidak patuh' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const p = await queryOne('SELECT status, tanggal_mulai FROM icra_proyek WHERE id = ?', [id]);
    if (!p) throw NotFound('ICRA');
    if (p.status !== 'BERJALAN') throw Conflict('Inspeksi dicatat saat pekerjaan berjalan');
    const b = req.body;
    const r = await query('INSERT INTO icra_inspeksi (proyek_id, tanggal, patuh, temuan, tindakan, petugas_id) VALUES (?, ?, ?, ?, ?, ?)', [id, b.tanggal, b.patuh ? 1 : 0, b.temuan ?? null, b.tindakan ?? null, req.user.id]);
    await audit(req, { aksi: 'CREATE', entitas: 'icra_inspeksi', entitasId: r.insertId, data: { proyek_id: id, patuh: b.patuh } });
    return created(res, await ambil(id));
  },
);
