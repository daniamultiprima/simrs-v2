/**
 * SERAH TERIMA DINAS SBAR & KLASIFIKASI KETERGANTUNGAN PASIEN (N3-15) — /api/v1/serah-terima
 *
 * Modul tersendiri (bukan di askep/module.js) agar berkas modul askep tidak berubah; data dibaca
 * dari RME/askep/eMAR/alergi/penunjang (sbar.data.js) & jadwal dinas SDM (hanya baca).
 *
 *   GET  /shift                                   pemetaan shift dinas (pagi/siang/malam) + shift saat ini
 *   PUT  /shift                                   { items:[{ periode, shift_id }] } atur pemetaan (serah_terima.kelola)
 *   GET  /ruang?unit_id=&tanggal=&shift_id=       daftar pasien ruang + status serah terima & ketergantungan
 *   POST /ruang/serahkan                          { unit_id, tanggal, shift_id, kunjungan_ids? } serahkan massal (draf otomatis)
 *   POST /ruang/terima                            { unit_id, tanggal, shift_id, ids[], username, password, catatan_penerima? }
 *   GET  /ruang/lembar?unit_id=&tanggal=&shift_id= lembar serah terima ruang (cetak)
 *   GET  /kunjungan/:kid?tanggal=&shift_id=       data otomatis + draf SBAR + catatan (bila ada)
 *   PUT  /kunjungan/:kid                          { tanggal, shift_id, situation, background, assessment, recommendation, catatan } simpan draf
 *   GET  /:id                                     detail (cetak)
 *   POST /:id/serahkan | /:id/tarik               penyerah
 *   POST /:id/kembalikan { alasan }               calon penerima mengembalikan ke draf
 *   POST /:id/terima { username, password, catatan_penerima? }   tanda terima = autentikasi ulang akun penerima
 *   POST /:id/adendum { isi }                     koreksi setelah diterima
 *
 *   GET  /ketergantungan/kriteria                 instrumen Douglas/Orem + koefisien
 *   GET  /ketergantungan/kunjungan/:kid           riwayat penilaian pasien
 *   PUT  /ketergantungan/kunjungan/:kid           { tanggal, shift_id, kriteria[], catatan } nilai (upsert per shift)
 *   GET  /ketergantungan/ruang?unit_id=&tanggal=&shift_id=   sensus + kebutuhan perawat vs jadwal (satu shift)
 *   GET  /ketergantungan/rekap?unit_id=&dari=&sampai=        tren kebutuhan vs jadwal (≤ 62 hari)
 */
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { kunjunganAkses, assertUnitDiizinkan } from '../klinis-common/akses.js';
import { formatDate } from '../../utils/date.js';
import * as st from './serah-terima.service.js';
import * as kt from './ketergantungan.service.js';
import { KOEFISIEN_DOUGLAS, KRITERIA, LABEL_KATEGORI, klasifikasi } from './ketergantungan.calc.js';
import { daftarShift, getUnitPelayanan, resolveShift, shiftSekarang } from './shift.service.js';
import { fmtDt } from './sbar.calc.js';

const router = Router();
router.use(requireAuth);

const LIHAT_ST = ['serah_terima.lihat', 'serah_terima.tulis', 'serah_terima.terima'];
const LIHAT_KT = ['ketergantungan.lihat', 'ketergantungan.nilai', 'ketergantungan.rekap'];
const pesan429 = { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak percobaan konfirmasi penerima. Tunggu beberapa menit.' } };
// Per akun yang sedang login: mencegah penebakan kata sandi akun penerima dari satu sesi.
const batasTerima = rateLimit({ windowMs: 5 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: (req) => `serah-terima:${req.user?.id ?? 0}`, message: pesan429 });

const notifyRuang = (unitId) => emitTo(`unit:${unitId}`, 'serah-terima:update', { unitId });

const tanggalQ = (v) => {
  const s = String(v ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00`))) throw ValidationError({ tanggal: 'Format tanggal YYYY-MM-DD' });
  return s;
};
const idQ = (v, field, pesan) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw ValidationError({ [field]: pesan });
  return n;
};
const ruangQ = (q) => ({ unitId: idQ(q.unit_id, 'unit_id', 'Pilih ruangan'), tanggal: tanggalQ(q.tanggal), shiftId: idQ(q.shift_id, 'shift_id', 'Pilih shift') });

// =============================================================================
// SHIFT DINAS
// =============================================================================
router.get('/shift', requirePermission(...LIHAT_ST, ...LIHAT_KT, 'serah_terima.kelola'), async (_req, res) => {
  const { shifts, saat_ini } = await shiftSekarang();
  const master = await query("SELECT id, kode, nama, TIME_FORMAT(jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(jam_selesai, '%H:%i') AS jam_selesai FROM sdm_shift WHERE aktif = 1 AND is_libur = 0 AND jam_mulai IS NOT NULL ORDER BY jam_mulai");
  return ok(res, { shifts, saat_ini, master, hari_ini: formatDate() });
});

const shiftSchema = z.object({
  items: z
    .array(z.object({ periode: z.enum(['PAGI', 'SIANG', 'MALAM']), shift_id: zx.id('Pilih shift') }))
    .min(1, 'Minimal satu periode')
    .max(3)
    .refine((a) => new Set(a.map((x) => x.periode)).size === a.length, 'Satu periode hanya boleh satu shift')
    .refine((a) => new Set(a.map((x) => x.shift_id)).size === a.length, 'Satu shift hanya boleh untuk satu periode'),
});
router.put('/shift', requirePermission('serah_terima.kelola'), validate({ body: shiftSchema }), async (req, res) => {
  const ids = req.body.items.map((i) => i.shift_id);
  const valid = await query('SELECT id FROM sdm_shift WHERE id IN (?) AND aktif = 1 AND is_libur = 0 AND jam_mulai IS NOT NULL AND jam_selesai IS NOT NULL', [ids]);
  if (valid.length !== ids.length) throw ValidationError({ items: 'Shift harus shift kerja aktif dengan jam mulai & selesai (bukan libur)' });
  await transaction(async (conn) => {
    await query('DELETE FROM keperawatan_shift', [], conn);
    for (const i of req.body.items) await query('INSERT INTO keperawatan_shift (shift_id, periode, updated_by) VALUES (?, ?, ?)', [i.shift_id, i.periode, req.user.id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'keperawatan_shift', data: req.body });
  return ok(res, await daftarShift());
});

// =============================================================================
// KETERGANTUNGAN (sebelum rute /:id)
// =============================================================================
router.get('/ketergantungan/kriteria', requirePermission(...LIHAT_KT), (_req, res) => ok(res, { kriteria: KRITERIA, koefisien: KOEFISIEN_DOUGLAS, label: LABEL_KATEGORI }));

router.get('/ketergantungan/kunjungan/:kid', requirePermission('ketergantungan.lihat', 'ketergantungan.nilai'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  const rows = await query(
    `SELECT kp.id, DATE_FORMAT(kp.tanggal, '%Y-%m-%d') AS tanggal, kp.shift_id, s.nama AS shift_nama, kp.periode, kp.kriteria, kp.jumlah, kp.kategori, kp.catatan,
            kp.created_at, kp.updated_at, u.nama AS penilai_nama, un.nama AS unit_nama
       FROM ketergantungan_pasien kp JOIN sdm_shift s ON s.id = kp.shift_id JOIN pengguna u ON u.id = kp.dinilai_oleh JOIN unit un ON un.id = kp.unit_id
      WHERE kp.kunjungan_id = ? ORDER BY kp.mulai_shift DESC LIMIT 200`,
    [k.id],
  );
  return ok(res, rows);
});

const nilaiSchema = z.object({
  tanggal: zx.date(),
  shift_id: zx.id('Pilih shift'),
  kriteria: z.array(z.string().trim().max(5)).min(1, 'Centang minimal satu kriteria').max(KRITERIA.length),
  catatan: zx.optStr(500),
});
router.put('/ketergantungan/kunjungan/:kid', requirePermission('ketergantungan.nilai'), validate({ body: nilaiSchema }), async (req, res) => {
  const b = req.body;
  let hasil;
  try {
    hasil = klasifikasi(b.kriteria);
  } catch (e) {
    throw ValidationError({ kriteria: e.message });
  }
  const sh = await resolveShift(b.tanggal, b.shift_id);
  const r = await transaction(async (conn) => {
    const k = await kunjunganAkses(req, paramId(req, 'kid'), 'TULIS', conn);
    if (k.jenis !== 'RI') throw ValidationError({ kunjungan_id: 'Klasifikasi ketergantungan hanya untuk pasien rawat inap' });
    if (!st.STATUS_AKTIF_KUNJUNGAN.includes(k.status)) throw Conflict('Pasien sudah pulang / kunjungan tidak aktif');
    // Penilaian shift sebelum pasien masuk ruang rawat tidak masuk akal.
    const masuk = await queryOne('SELECT MIN(masuk_at) AS t FROM kunjungan_bed WHERE kunjungan_id = ?', [k.id], conn);
    if (masuk?.t && new Date(String(masuk.t).replace(' ', 'T')) >= sh.selesai) throw ValidationError({ shift_id: 'Pasien belum dirawat pada shift ini' });
    const lama = await queryOne('SELECT id, kategori FROM ketergantungan_pasien WHERE kunjungan_id = ? AND tanggal = ? AND shift_id = ? FOR UPDATE', [k.id, b.tanggal, b.shift_id], conn);
    const nilai = [JSON.stringify(hasil.kriteria), JSON.stringify(hasil.jumlah), hasil.kategori, b.catatan ?? null, req.user.nakesId ?? null, req.user.id];
    if (lama) {
      await query('UPDATE ketergantungan_pasien SET kriteria = ?, jumlah = ?, kategori = ?, catatan = ?, nakes_id = ?, dinilai_oleh = ?, unit_id = ? WHERE id = ?', [...nilai, k.unit_id, lama.id], conn);
      return { id: lama.id, baru: false, sebelum: lama.kategori, unit_id: k.unit_id, kunjungan_id: k.id };
    }
    const ins = await query(
      `INSERT INTO ketergantungan_pasien (kriteria, jumlah, kategori, catatan, nakes_id, dinilai_oleh, kunjungan_id, pasien_id, unit_id, tanggal, shift_id, periode, mulai_shift)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [...nilai, k.id, k.pasien_id, k.unit_id, b.tanggal, b.shift_id, sh.shift.periode, fmtDt(sh.mulai)],
      conn,
    );
    return { id: ins.insertId, baru: true, unit_id: k.unit_id, kunjungan_id: k.id };
  });
  await audit(req, { aksi: r.baru ? 'CREATE' : 'UPDATE', entitas: 'ketergantungan_pasien', entitasId: r.id, data: { kunjungan_id: r.kunjungan_id, tanggal: b.tanggal, shift_id: b.shift_id, kriteria: hasil.kriteria, kategori: hasil.kategori, sebelum: r.sebelum ?? null } });
  notifyRuang(r.unit_id);
  const out = { id: r.id, ...hasil, periode: sh.shift.periode };
  return r.baru ? created(res, out) : ok(res, out);
});

router.get('/ketergantungan/ruang', requirePermission(...LIHAT_KT), async (req, res) => {
  const { unitId, tanggal, shiftId } = ruangQ(req.query);
  assertUnitDiizinkan(req.user, unitId);
  const unit = await getUnitPelayanan(unitId, { hanyaRawat: true });
  return ok(res, { unit, ...(await kt.kebutuhanShift(req.user, unitId, tanggal, shiftId)) });
});

router.get('/ketergantungan/rekap', requirePermission('ketergantungan.rekap'), async (req, res) => {
  const unitId = idQ(req.query.unit_id, 'unit_id', 'Pilih ruangan');
  assertUnitDiizinkan(req.user, unitId);
  const unit = await getUnitPelayanan(unitId, { hanyaRawat: true });
  const dari = tanggalQ(req.query.dari);
  const sampai = tanggalQ(req.query.sampai);
  return ok(res, { unit, dari, sampai, ...(await kt.rekap(unitId, dari, sampai)) });
});

// =============================================================================
// SERAH TERIMA — RUANG
// =============================================================================
router.get('/ruang', requirePermission(...LIHAT_ST), async (req, res) => {
  const q = ruangQ(req.query);
  return ok(res, await st.daftarRuang(req.user, q));
});

router.get('/ruang/lembar', requirePermission(...LIHAT_ST), async (req, res) => ok(res, await st.lembarRuang(req, ruangQ(req.query))));

const ruangBody = { unit_id: zx.id('Pilih ruangan'), tanggal: zx.date(), shift_id: zx.id('Pilih shift') };
router.post(
  '/ruang/serahkan',
  requirePermission('serah_terima.tulis'),
  validate({ body: z.object({ ...ruangBody, kunjungan_ids: z.array(z.coerce.number().int().positive()).max(200).optional() }) }),
  async (req, res) => {
    const r = await st.serahkanRuang(req, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'serah_terima', data: { serahkan_massal: req.body, ids: r.diserahkan.map((x) => x.id), dilewati: r.dilewati } });
    notifyRuang(req.body.unit_id);
    return ok(res, r);
  },
);

const kredensial = {
  username: zx.str(100, 'Username penerima wajib diisi'),
  password: z.string({ error: 'Kata sandi penerima wajib diisi' }).min(1, 'Kata sandi penerima wajib diisi').max(200),
  catatan_penerima: zx.optStr(500),
};
router.post(
  '/ruang/terima',
  requirePermission('serah_terima.terima'),
  batasTerima,
  validate({ body: z.object({ ...ruangBody, ids: z.array(z.coerce.number().int().positive()).min(1, 'Pilih serah terima yang diterima').max(200), ...kredensial }) }),
  async (req, res) => {
    const r = await st.terimaRuang(req, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'serah_terima', data: { terima_massal: { unit_id: req.body.unit_id, tanggal: req.body.tanggal, shift_id: req.body.shift_id }, penerima_id: r.penerima.id, ids: r.diterima.map((x) => x.id), gagal: r.gagal } });
    notifyRuang(req.body.unit_id);
    return ok(res, r);
  },
);

// =============================================================================
// SERAH TERIMA — PER KUNJUNGAN
// =============================================================================
router.get('/kunjungan/:kid', requirePermission(...LIHAT_ST), async (req, res) => {
  const tanggal = tanggalQ(req.query.tanggal);
  const shiftId = idQ(req.query.shift_id, 'shift_id', 'Pilih shift');
  return ok(res, await st.detailKunjungan(req, paramId(req, 'kid'), { tanggal, shiftId }));
});

const teks = () => zx.optStr(4000);
const drafSchema = z.object({ tanggal: zx.date(), shift_id: zx.id('Pilih shift'), situation: teks(), background: teks(), assessment: teks(), recommendation: teks(), catatan: zx.optStr(500) });
router.put('/kunjungan/:kid', requirePermission('serah_terima.tulis'), validate({ body: drafSchema }), async (req, res) => {
  const r = await st.simpanDraf(req, paramId(req, 'kid'), req.body);
  await audit(req, { aksi: r.baru ? 'CREATE' : 'UPDATE', entitas: 'serah_terima', entitasId: r.id, data: { kunjungan_id: paramId(req, 'kid'), tanggal: req.body.tanggal, shift_id: req.body.shift_id, draf: true } });
  const d = await st.detailSt(r.id);
  notifyRuang(d.unit_id);
  return r.baru ? created(res, d) : ok(res, d);
});

// =============================================================================
// SERAH TERIMA — PER CATATAN (rute ber-:id terakhir)
// =============================================================================
router.get('/:id', requirePermission(...LIHAT_ST), async (req, res) => {
  const d = await st.detailSt(paramId(req));
  await kunjunganAkses(req, d.kunjungan_id, 'BACA');
  return ok(res, d);
});

router.post('/:id/serahkan', requirePermission('serah_terima.tulis'), async (req, res) => {
  const r = await st.serahkan(req, paramId(req));
  const d = await st.detailSt(r.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'serah_terima', entitasId: r.id, data: { status: 'DISERAHKAN', hash_isi: d.hash_isi } });
  notifyRuang(r.unit_id);
  return ok(res, d);
});

router.post('/:id/tarik', requirePermission('serah_terima.tulis'), async (req, res) => {
  const r = await st.tarik(req, paramId(req));
  await audit(req, { aksi: 'UPDATE', entitas: 'serah_terima', entitasId: r.id, data: { status: 'DRAF', tarik: true } });
  notifyRuang(r.unit_id);
  return ok(res, await st.detailSt(r.id));
});

router.post('/:id/kembalikan', requirePermission('serah_terima.terima'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const r = await st.kembalikan(req, paramId(req), req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'serah_terima', entitasId: r.id, data: { status: 'DRAF', dikembalikan: req.body.alasan } });
  notifyRuang(r.unit_id);
  return ok(res, await st.detailSt(r.id));
});

router.post('/:id/terima', requirePermission('serah_terima.terima'), batasTerima, validate({ body: z.object(kredensial) }), async (req, res) => {
  const r = await st.terima(req, paramId(req), req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'serah_terima', entitasId: r.id, data: { status: 'DITERIMA', penerima_id: r.penerima.id, metode: 'KATA_SANDI' } });
  notifyRuang(r.unit_id);
  return ok(res, await st.detailSt(r.id));
});

router.post('/:id/adendum', requirePermission('serah_terima.tulis'), validate({ body: z.object({ isi: zx.str(1000, 'Isi adendum wajib diisi') }) }), async (req, res) => {
  const r = await st.tambahAdendum(req, paramId(req), req.body.isi);
  await audit(req, { aksi: 'CREATE', entitas: 'serah_terima_adendum', entitasId: r.id, data: { serah_terima_id: r.serah_terima_id, isi: req.body.isi } });
  return created(res, await st.detailSt(r.serah_terima_id));
});

export default { prefix: '/serah-terima', router };
