/**
 * SELF SECURITY ASSESSMENT & PENTEST — /api/v1/asesmen-keamanan  (kredensialing FKRTL 2026, OWASP ASVS 4.0.3 L2)
 *
 *   GET  /ringkasan                         skor asesmen terakhir, temuan terbuka per tingkat, pentest
 *   GET  /cek-otomatis                      hasil pemeriksaan otomatis (konfigurasi & data sistem)
 *   Katalog : GET /kontrol · POST /kontrol (butir INTERNAL) · PATCH /kontrol/:id
 *   Asesmen : GET/POST /asesmen · GET /asesmen/:id · PUT /asesmen/:id/hasil/:kontrolId
 *             POST /asesmen/:id/selesai · POST /asesmen/:id/batal   (bukti: lampiran 'ssa_hasil')
 *   Pentest : GET/POST /pentest · GET/PATCH /pentest/:id               (laporan: lampiran 'keamanan_pentest')
 *   Temuan  : GET/POST /temuan · PATCH /temuan/:id · POST /temuan/:id/status
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { partialUpdate, zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { registerLampiranEntitas } from '../lampiran/module.js';
import { hitungSkor, jalankanCekOtomatis, TENGGAT_HARI } from './cek-otomatis.js';

registerLampiranEntitas('ssa_hasil', { lihat: ['asesmen_keamanan.lihat', 'asesmen_keamanan.kelola'], tulis: ['asesmen_keamanan.kelola'], tipe: ['image', 'pdf'] });
registerLampiranEntitas('keamanan_pentest', { lihat: ['asesmen_keamanan.lihat', 'asesmen_keamanan.kelola'], tulis: ['asesmen_keamanan.kelola'], tipe: ['pdf', 'image'] });

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('asesmen_keamanan.lihat', 'asesmen_keamanan.kelola');
const kelola = requirePermission('asesmen_keamanan.kelola');

/** Tambah N hari ke tanggal YYYY-MM-DD. */
export function tambahHari(tgl, n) {
  const d = new Date(`${tgl}T00:00:00`);
  d.setDate(d.getDate() + n);
  return formatDate(d);
}
/** Target perbaikan bawaan sebuah temuan. */
export const targetBawaan = (tingkat, dari = formatDate()) => (TENGGAT_HARI[tingkat] == null ? null : tambahHari(dari, TENGGAT_HARI[tingkat]));

router.get('/ringkasan', lihat, async (_req, res) => {
  const [[a], temuan, [lewat], [pt]] = await Promise.all([
    query("SELECT id, no_asesmen, judul, periode, status, skor, selesai_at FROM ssa_asesmen WHERE status <> 'BATAL' ORDER BY id DESC LIMIT 1"),
    query("SELECT tingkat, COUNT(*) AS n FROM keamanan_temuan WHERE status IN ('TERBUKA','DALAM_PERBAIKAN','SELESAI_DIPERBAIKI') GROUP BY tingkat"),
    query("SELECT COUNT(*) AS n FROM keamanan_temuan WHERE status IN ('TERBUKA','DALAM_PERBAIKAN') AND target_selesai < CURDATE()"),
    query(
      `SELECT (SELECT MAX(COALESCE(laporan_diterima_at, jadwal_selesai, jadwal_mulai)) FROM keamanan_pentest WHERE status IN ('LAPORAN_DITERIMA','SELESAI')) AS terakhir,
              (SELECT MIN(jadwal_mulai) FROM keamanan_pentest WHERE status = 'TERJADWAL' AND jadwal_mulai >= CURDATE()) AS berikut`,
    ),
  ]);
  return ok(res, { asesmen_terakhir: a ?? null, temuan_terbuka: Object.fromEntries(temuan.map((t) => [t.tingkat, Number(t.n)])), temuan_lewat: Number(lewat.n), pentest_terakhir: pt.terakhir, pentest_berikut: pt.berikut });
});
router.get('/cek-otomatis', lihat, async (_req, res) => ok(res, await jalankanCekOtomatis()));

// ---- Katalog ---------------------------------------------------------------------
router.get('/kontrol', lihat, async (_req, res) => ok(res, await query('SELECT * FROM ssa_kontrol ORDER BY urutan, kode')));
const kontrolSchema = z.object({
  kode: z.string().trim().regex(/^[A-Z0-9][A-Z0-9.-]{1,29}$/, 'Kode huruf besar/angka/titik/-'),
  bab: zx.str(120),
  judul: zx.str(500),
  panduan_bukti: zx.optStr(500),
  urutan: zx.numOr(9000, z.number().int().min(0).max(99999)),
});
router.post('/kontrol', kelola, validate({ body: kontrolSchema }), async (req, res) => {
  if (await queryOne('SELECT id FROM ssa_kontrol WHERE kode = ?', [req.body.kode])) throw Conflict(`Kode ${req.body.kode} sudah ada`);
  const b = req.body;
  const r = await query("INSERT INTO ssa_kontrol (kode, sumber, bab, judul, panduan_bukti, urutan) VALUES (?, 'INTERNAL', ?, ?, ?, ?)", [b.kode, b.bab, b.judul, b.panduan_bukti ?? null, b.urutan]);
  await audit(req, { aksi: 'CREATE', entitas: 'ssa_kontrol', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM ssa_kontrol WHERE id = ?', [r.insertId]));
});
router.patch('/kontrol/:id', kelola, validate({ body: partialUpdate(kontrolSchema.omit({ kode: true })).extend({ aktif: zx.bool().optional() }) }), async (req, res) => {
  const id = paramId(req);
  const k = await queryOne('SELECT * FROM ssa_kontrol WHERE id = ?', [id]);
  if (!k) throw NotFound('Butir periksa');
  // Teks butir ASVS/kredensialing mengikuti sumber resmi — hanya status aktif yang boleh diubah.
  const b = k.sumber === 'INTERNAL' ? req.body : { aktif: req.body.aktif };
  const cols = Object.entries(b).filter(([, v]) => v !== undefined).map(([c, v]) => [c, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (cols.length) await query(`UPDATE ssa_kontrol SET ${cols.map(([c]) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'ssa_kontrol', entitasId: id, data: b });
  return ok(res, await queryOne('SELECT * FROM ssa_kontrol WHERE id = ?', [id]));
});

// ---- Asesmen ---------------------------------------------------------------------
async function getAsesmen(id) {
  const a = await queryOne('SELECT a.*, u.nama AS dibuat_nama, s.nama AS selesai_nama FROM ssa_asesmen a LEFT JOIN pengguna u ON u.id = a.dibuat_by LEFT JOIN pengguna s ON s.id = a.selesai_by WHERE a.id = ?', [id]);
  if (!a) throw NotFound('Asesmen');
  a.hasil = await query(
    `SELECT h.*, k.kode, k.sumber, k.bab, k.judul, k.panduan_bukti, k.cek_otomatis, u.nama AS penilai_nama,
            (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'ssa_hasil' AND l.entitas_id = h.id AND l.deleted_at IS NULL) AS jumlah_bukti
       FROM ssa_hasil h JOIN ssa_kontrol k ON k.id = h.kontrol_id LEFT JOIN pengguna u ON u.id = h.dinilai_by
      WHERE h.asesmen_id = ? ORDER BY k.urutan, k.kode`,
    [id],
  );
  const hitung = (s) => a.hasil.filter((h) => h.status === s).length;
  a.rekap = { total: a.hasil.length, belum: hitung('BELUM'), memenuhi: hitung('MEMENUHI'), sebagian: hitung('SEBAGIAN'), tidak: hitung('TIDAK_MEMENUHI'), tidak_berlaku: hitung('TIDAK_BERLAKU'), skor_sementara: hitungSkor(a.hasil.filter((h) => h.status !== 'BELUM').map((h) => h.status)) };
  a.temuan = await query('SELECT id, no_temuan, judul, tingkat, status, target_selesai FROM keamanan_temuan WHERE asesmen_id = ? ORDER BY id', [id]);
  return a;
}
router.get('/asesmen', lihat, async (_req, res) => ok(res, await query('SELECT a.*, u.nama AS dibuat_nama FROM ssa_asesmen a LEFT JOIN pengguna u ON u.id = a.dibuat_by ORDER BY a.id DESC LIMIT 100')));
router.get('/asesmen/:id', lihat, async (req, res) => ok(res, await getAsesmen(paramId(req))));
router.post('/asesmen', kelola, validate({ body: z.object({ judul: zx.str(200), periode: zx.str(40, 'Periode wajib diisi'), penanggung_jawab: zx.optStr(150) }) }), async (req, res) => {
  if (await queryOne("SELECT id FROM ssa_asesmen WHERE status = 'BERJALAN'")) throw Conflict('Masih ada asesmen yang berjalan — selesaikan atau batalkan dahulu');
  const otomatis = await jalankanCekOtomatis();
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'SSA');
    const r = await query('INSERT INTO ssa_asesmen (no_asesmen, judul, periode, penanggung_jawab, dibuat_by) VALUES (?, ?, ?, ?, ?)', [no, req.body.judul, req.body.periode, req.body.penanggung_jawab ?? null, req.user.id], conn);
    const kontrol = await query('SELECT id, cek_otomatis FROM ssa_kontrol WHERE aktif = 1', [], conn);
    if (!kontrol.length) throw BadRequest('Katalog butir periksa kosong');
    // Butir dengan cek otomatis diberi bukti awal (status tetap BELUM sampai penilai memutuskan).
    await query(
      `INSERT INTO ssa_hasil (asesmen_id, kontrol_id, hasil_otomatis, bukti) VALUES ${kontrol.map(() => '(?, ?, ?, ?)').join(', ')}`,
      kontrol.flatMap((k) => {
        const o = k.cek_otomatis ? otomatis[k.cek_otomatis] : null;
        return [r.insertId, k.id, o ? JSON.stringify(o) : null, o ? `[Otomatis ${formatDate()}] ${o.keterangan}` : null];
      }),
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'ssa_asesmen', entitasId: id, data: req.body });
  return created(res, await getAsesmen(id));
});
router.put(
  '/asesmen/:id/hasil/:kontrolId',
  kelola,
  validate({ body: z.object({ status: z.enum(['BELUM', 'MEMENUHI', 'SEBAGIAN', 'TIDAK_MEMENUHI', 'TIDAK_BERLAKU']), bukti: zx.optStr(2000), catatan: zx.optStr(1000), muat_ulang_otomatis: zx.bool().default(false) }) }),
  async (req, res) => {
    const id = paramId(req);
    const kid = paramId(req, 'kontrolId');
    const a = await queryOne('SELECT status FROM ssa_asesmen WHERE id = ?', [id]);
    if (!a) throw NotFound('Asesmen');
    if (a.status !== 'BERJALAN') throw Conflict('Asesmen sudah selesai/batal');
    const h = await queryOne('SELECT h.id, k.cek_otomatis FROM ssa_hasil h JOIN ssa_kontrol k ON k.id = h.kontrol_id WHERE h.asesmen_id = ? AND h.kontrol_id = ?', [id, kid]);
    if (!h) throw NotFound('Butir asesmen');
    const b = req.body;
    if (['MEMENUHI', 'SEBAGIAN'].includes(b.status) && !b.bukti) {
      const lamp = await queryOne("SELECT COUNT(*) AS n FROM lampiran WHERE entitas = 'ssa_hasil' AND entitas_id = ? AND deleted_at IS NULL", [h.id]);
      if (!Number(lamp.n)) throw ValidationError({ bukti: 'Butir yang memenuhi wajib disertai bukti (uraian atau lampiran)' });
    }
    if (['TIDAK_BERLAKU', 'TIDAK_MEMENUHI'].includes(b.status) && !b.catatan) throw ValidationError({ catatan: 'Jelaskan alasan / rencana tindak lanjut' });
    const otomatis = b.muat_ulang_otomatis && h.cek_otomatis ? (await jalankanCekOtomatis())[h.cek_otomatis] : undefined;
    await query(
      `UPDATE ssa_hasil SET status = ?, bukti = ?, catatan = ?, dinilai_by = ?, dinilai_at = NOW()${otomatis ? ', hasil_otomatis = ?' : ''} WHERE id = ?`,
      [b.status, b.bukti ?? null, b.catatan ?? null, req.user.id, ...(otomatis ? [JSON.stringify(otomatis)] : []), h.id],
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'ssa_hasil', entitasId: h.id, data: { status: b.status } });
    return ok(res, await queryOne('SELECT * FROM ssa_hasil WHERE id = ?', [h.id]));
  },
);
router.post('/asesmen/:id/selesai', kelola, validate({ body: z.object({ ringkasan: zx.str(2000, 'Ringkasan hasil wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const a = await getAsesmen(id);
  if (a.status !== 'BERJALAN') throw Conflict('Asesmen sudah selesai/batal');
  if (a.rekap.belum) throw Conflict(`${a.rekap.belum} butir belum dinilai`);
  const skor = hitungSkor(a.hasil.map((h) => h.status));
  await query("UPDATE ssa_asesmen SET status = 'SELESAI', skor = ?, ringkasan = ?, selesai_by = ?, selesai_at = NOW() WHERE id = ?", [skor, req.body.ringkasan, req.user.id, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'ssa_asesmen', entitasId: id, data: { status: 'SELESAI', skor } });
  return ok(res, await getAsesmen(id));
});
router.post('/asesmen/:id/batal', kelola, validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  const r = await query("UPDATE ssa_asesmen SET status = 'BATAL', ringkasan = CONCAT('[BATAL] ', ?) WHERE id = ? AND status = 'BERJALAN'", [req.body.alasan, id]);
  if (!r.affectedRows) throw Conflict('Asesmen tidak sedang berjalan');
  await audit(req, { aksi: 'UPDATE', entitas: 'ssa_asesmen', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await getAsesmen(id));
});

// ---- Pentest -----------------------------------------------------------------------
const pentestSchema = z.object({
  jenis: z.enum(['PENTEST_EKSTERNAL', 'PENTEST_INTERNAL', 'VA_SCAN', 'AUDIT_KODE', 'REVIEW_KONFIGURASI']),
  pelaksana: zx.str(150, 'Pelaksana wajib diisi'),
  independen: zx.bool().default(true),
  lingkup: zx.str(1000, 'Lingkup wajib diisi'),
  metodologi: zx.optStr(255),
  jadwal_mulai: zx.date('Tanggal mulai wajib diisi'),
  jadwal_selesai: zx.optDate(),
  status: z.enum(['TERJADWAL', 'BERLANGSUNG', 'LAPORAN_DITERIMA', 'SELESAI', 'BATAL']).default('TERJADWAL'),
  laporan_diterima_at: zx.optDate(),
  ringkasan: zx.optStr(2000),
  pentest_berikut: zx.optDate(),
});
const cekPentest = (b) => {
  const e = {};
  if (b.jadwal_selesai && b.jadwal_mulai && b.jadwal_selesai < b.jadwal_mulai) e.jadwal_selesai = 'Selesai sebelum mulai';
  if (['LAPORAN_DITERIMA', 'SELESAI'].includes(b.status) && !b.laporan_diterima_at) e.laporan_diterima_at = 'Tanggal laporan diterima wajib diisi';
  if (b.laporan_diterima_at && b.laporan_diterima_at > formatDate()) e.laporan_diterima_at = 'Tidak boleh di masa depan';
  if (Object.keys(e).length) throw ValidationError(e);
};
const SELECT_PT = `SELECT p.*, u.nama AS dibuat_nama,
    (SELECT COUNT(*) FROM keamanan_temuan t WHERE t.pentest_id = p.id) AS jumlah_temuan,
    (SELECT COUNT(*) FROM keamanan_temuan t WHERE t.pentest_id = p.id AND t.status IN ('TERBUKA','DALAM_PERBAIKAN')) AS temuan_terbuka,
    (SELECT COUNT(*) FROM lampiran l WHERE l.entitas = 'keamanan_pentest' AND l.entitas_id = p.id AND l.deleted_at IS NULL) AS jumlah_dokumen
  FROM keamanan_pentest p LEFT JOIN pengguna u ON u.id = p.created_by`;
async function getPentest(id) {
  const p = await queryOne(`${SELECT_PT} WHERE p.id = ?`, [id]);
  if (!p) throw NotFound('Pentest');
  return p;
}
router.get('/pentest', lihat, async (_req, res) => ok(res, await query(`${SELECT_PT} ORDER BY p.jadwal_mulai DESC LIMIT 200`)));
router.get('/pentest/:id', lihat, async (req, res) => ok(res, await getPentest(paramId(req))));
router.post('/pentest', kelola, validate({ body: pentestSchema }), async (req, res) => {
  cekPentest(req.body);
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'PT');
    const cols = [['no_pentest', no], ...Object.entries(req.body).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]), ['created_by', req.user.id]];
    const r = await query(`INSERT INTO keamanan_pentest (${cols.map(([k]) => `\`${k}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(([, v]) => v), conn);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'keamanan_pentest', entitasId: id, data: req.body });
  return created(res, await getPentest(id));
});
router.patch('/pentest/:id', kelola, validate({ body: partialUpdate(pentestSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await getPentest(id);
  cekPentest({ ...lama, ...req.body });
  const cols = Object.entries(req.body).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (cols.length) await query(`UPDATE keamanan_pentest SET ${cols.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'keamanan_pentest', entitasId: id, data: req.body });
  return ok(res, await getPentest(id));
});

// ---- Temuan ------------------------------------------------------------------------
const temuanSchema = z.object({
  pentest_id: zx.optId(),
  asesmen_id: zx.optId(),
  judul: zx.str(255),
  deskripsi: zx.optStr(10000),
  tingkat: z.enum(['KRITIS', 'TINGGI', 'SEDANG', 'RENDAH', 'INFO'], { error: 'Pilih tingkat' }),
  cvss: zx.optNum(z.number().min(0).max(10)),
  referensi: zx.optStr(255),
  komponen: zx.optStr(255),
  rekomendasi: zx.optStr(2000),
  pic: zx.optStr(150),
  target_selesai: zx.optDate(),
});
const SELECT_TM = `SELECT t.*, p.no_pentest, p.pelaksana, a.no_asesmen, v.nama AS verifikator_nama, r.nama AS penyetuju_risiko_nama,
    (t.status IN ('TERBUKA','DALAM_PERBAIKAN') AND t.target_selesai < CURDATE()) AS lewat_tenggat
  FROM keamanan_temuan t LEFT JOIN keamanan_pentest p ON p.id = t.pentest_id LEFT JOIN ssa_asesmen a ON a.id = t.asesmen_id
  LEFT JOIN pengguna v ON v.id = t.diverifikasi_by LEFT JOIN pengguna r ON r.id = t.risiko_disetujui_by`;
async function getTemuan(id) {
  const t = await queryOne(`${SELECT_TM} WHERE t.id = ?`, [id]);
  if (!t) throw NotFound('Temuan');
  return t;
}
router.get(
  '/temuan',
  lihat,
  validate({ query: z.object({ status: z.string().regex(/^[A-Z_,]*$/).optional(), tingkat: z.enum(['KRITIS', 'TINGGI', 'SEDANG', 'RENDAH', 'INFO']).optional(), pentest_id: zx.optId(), terbuka: zx.bool().optional() }) }),
  async (req, res) => {
    const { status, tingkat, pentest_id, terbuka } = req.validQuery;
    const w = ['1=1'];
    const p = [];
    if (status) w.push('t.status IN (?)'), p.push(status.split(',').filter(Boolean));
    if (tingkat) w.push('t.tingkat = ?'), p.push(tingkat);
    if (pentest_id) w.push('t.pentest_id = ?'), p.push(pentest_id);
    if (terbuka) w.push("t.status IN ('TERBUKA','DALAM_PERBAIKAN','SELESAI_DIPERBAIKI')");
    return ok(res, await query(`${SELECT_TM} WHERE ${w.join(' AND ')} ORDER BY FIELD(t.tingkat,'KRITIS','TINGGI','SEDANG','RENDAH','INFO'), t.target_selesai IS NULL, t.target_selesai, t.id DESC LIMIT 500`, p));
  },
);
router.post('/temuan', kelola, validate({ body: temuanSchema }), async (req, res) => {
  const b = { ...req.body };
  if (b.pentest_id && !(await queryOne('SELECT id FROM keamanan_pentest WHERE id = ?', [b.pentest_id]))) throw ValidationError({ pentest_id: 'Pentest tidak ditemukan' });
  if (b.asesmen_id && !(await queryOne('SELECT id FROM ssa_asesmen WHERE id = ?', [b.asesmen_id]))) throw ValidationError({ asesmen_id: 'Asesmen tidak ditemukan' });
  b.target_selesai = b.target_selesai ?? targetBawaan(b.tingkat);
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'TMN');
    const cols = [['no_temuan', no], ...Object.entries(b).filter(([, v]) => v !== undefined), ['created_by', req.user.id]];
    const r = await query(`INSERT INTO keamanan_temuan (${cols.map(([k]) => `\`${k}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map(([, v]) => v), conn);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'keamanan_temuan', entitasId: id, data: { judul: b.judul, tingkat: b.tingkat } });
  return created(res, await getTemuan(id));
});
router.patch('/temuan/:id', kelola, validate({ body: partialUpdate(temuanSchema.omit({ pentest_id: true, asesmen_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const t = await getTemuan(id);
  if (['DIVERIFIKASI', 'BUKAN_TEMUAN'].includes(t.status)) throw Conflict('Temuan sudah ditutup');
  const cols = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (cols.length) await query(`UPDATE keamanan_temuan SET ${cols.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'keamanan_temuan', entitasId: id, data: req.body });
  return ok(res, await getTemuan(id));
});
/**
 * Alur remediasi: TERBUKA → DALAM_PERBAIKAN → SELESAI_DIPERBAIKI → DIVERIFIKASI (uji ulang).
 * DIVERIFIKASI oleh pengguna berbeda dari pencatat perbaikan. DITERIMA_RISIKO wajib alasan &
 * hanya level ≥ 80 (Admin RS / Super Admin) untuk temuan KRITIS/TINGGI.
 */
const TRANSISI_TEMUAN = {
  TERBUKA: ['DALAM_PERBAIKAN', 'SELESAI_DIPERBAIKI', 'DITERIMA_RISIKO', 'BUKAN_TEMUAN'],
  DALAM_PERBAIKAN: ['SELESAI_DIPERBAIKI', 'DITERIMA_RISIKO', 'TERBUKA'],
  SELESAI_DIPERBAIKI: ['DIVERIFIKASI', 'DALAM_PERBAIKAN'],
  DITERIMA_RISIKO: ['TERBUKA'],
  DIVERIFIKASI: [],
  BUKAN_TEMUAN: [],
};
export const assertTransisiTemuan = (dari, ke) => {
  if (!(TRANSISI_TEMUAN[dari] ?? []).includes(ke)) throw Conflict(`Status temuan ${dari} tidak dapat diubah ke ${ke}`);
};
router.post(
  '/temuan/:id/status',
  kelola,
  validate({ body: z.object({ status: z.enum(Object.keys(TRANSISI_TEMUAN)), catatan: zx.optStr(2000) }) }),
  async (req, res) => {
    const id = paramId(req);
    const t = await getTemuan(id);
    const ke = req.body.status;
    assertTransisiTemuan(t.status, ke);
    const catatan = req.body.catatan ?? null;
    if (['SELESAI_DIPERBAIKI', 'DITERIMA_RISIKO', 'BUKAN_TEMUAN'].includes(ke) && !catatan) throw ValidationError({ catatan: 'Catatan wajib diisi' });
    if (ke === 'DITERIMA_RISIKO' && ['KRITIS', 'TINGGI'].includes(t.tingkat) && req.user.peran.level < 80) throw Forbidden('Penerimaan risiko temuan kritis/tinggi hanya oleh Admin RS / pimpinan');
    if (ke === 'DIVERIFIKASI') {
      if (Number(t.diperbaiki_by) === req.user.id) throw Forbidden('Verifikasi (uji ulang) harus oleh petugas lain dari pencatat perbaikan');
    }
    const set = { status: ke };
    if (ke === 'SELESAI_DIPERBAIKI') Object.assign(set, { diperbaiki_at: formatDateTime(new Date()), diperbaiki_by: req.user.id, catatan_perbaikan: catatan });
    if (ke === 'DIVERIFIKASI') Object.assign(set, { diverifikasi_by: req.user.id, diverifikasi_at: formatDateTime(new Date()) });
    if (ke === 'DITERIMA_RISIKO') Object.assign(set, { alasan_terima_risiko: catatan, risiko_disetujui_by: req.user.id });
    if (ke === 'BUKAN_TEMUAN') Object.assign(set, { catatan_perbaikan: catatan });
    const cols = Object.entries(set);
    await query(`UPDATE keamanan_temuan SET ${cols.map(([k]) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'keamanan_temuan', entitasId: id, data: { status: ke, catatan } });
    return ok(res, await getTemuan(id));
  },
);

export default { prefix: '/asesmen-keamanan', router };
