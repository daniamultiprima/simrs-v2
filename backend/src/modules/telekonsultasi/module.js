/**
 * TELEKONSULTASI & TELE-EKSPERTISE — /api/v1/telekonsultasi  (N3-03)
 *
 * Antar-RS (TANPA login petugas; autentikasi HMAC per mitra + batas laju per IP — lihat ekspertise.js):
 *   POST /antar-rs/masuk             permintaan tele-ekspertise dari RS diampu
 *   POST /antar-rs/status            perubahan status / jawaban dari mitra
 * Petugas (login):
 *   GET  /pengaturan                 pengaturan (ubah: PUT /pengaturan/telekonsultasi — izin telekonsultasi.kelola)
 *   GET  /sesi?tanggal|dari&sampai&status&saya&q · GET /sesi/:id
 *   POST /sesi                       jadwalkan (kelola)
 *   POST /sesi/:id/buka | gabung | mulai | selesai     dokter sesi (layani)
 *                                    buka/gabung → { tautan }: BAWAAN (WebRTC di SIMRS, bawaan bila integrasi
 *                                    TELEMEDIS_VIDEO nonaktif) = token namespace /tele + ice_servers; JITSI/URL_TEMPLATE = url
 *   POST /sesi/:id/batal { alasan } | /tidak-hadir     (kelola / layani)
 *   GET  /mitra · GET /mitra/options · POST /mitra · PUT /mitra/:id · DELETE /mitra/:id   (mitra)
 *   GET  /ekspertise?arah&status&q · GET /ekspertise/:id
 *   GET  /ekspertise/penunjang?kunjungan_id     hasil penunjang final yang dapat dilampirkan
 *   POST /ekspertise                 KELUAR (kunjungan_id) atau MASUK manual (arah: MASUK)
 *   POST /ekspertise/:id/status      hub: DITERIMA | DITUNDA | STABILISASI | DITOLAK
 *   POST /ekspertise/:id/jawab       hub: { temuan, rekomendasi, saran_rujuk }
 *   POST /ekspertise/:id/respons     spoke (mitra MANUAL): catat respons pengampu
 *   POST /ekspertise/:id/batal | /selesai · POST /ekspertise/:id/rujukan { rujukan_id } · POST /ekspertise/:id/kirim-ulang
 * Chat telekonsultasi (mode CHAT, chat.service.js; realtime namespace /tele-chat):
 *   POST /chat/token                 token socket /tele-chat (lihat)
 *   GET  /chat/inbox?mode=aktif|selesai&semua=1   kotak masuk dokter (semua=1: pengelola, kecuali pasien rahasia)
 *   GET  /chat/template · POST /chat/template · DELETE /chat/template/:id   balasan cepat (layani; bersama = kelola)
 *   GET  /chat/kunjungan/:kunjunganId  transkrip semua sesi tele kunjungan (RME/cetak; rme.lihat atau izin tele)
 *   GET  /chat/:id · GET /chat/:id/pesan?sebelum&limit · GET /chat/:id/lampiran/:lampiranId   (lihat / rme.lihat + akses pasien)
 *   POST /chat/:id/pesan | lampiran | tanda | buka | video | selesai   dokter sesi (layani)
 * Portal pasien: modul `telekonsultasi-portal` (/api/v1/portal/telekonsultasi).
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { streamFile } from '../../core/files.js';
import { maskPribadi } from '../../core/mask.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import './video.js'; // registrasi integrasi TELEMEDIS_VIDEO
import * as S from './sesi.service.js';
import * as E from './ekspertise.js';
import * as C from './chat.service.js';
import { MASA_TOKEN_CHAT_DETIK, terbitkanTokenChat } from './sinyal.js';

const router = Router();

// =============================================================================
// ANTAR-RS (publik, HMAC)
// =============================================================================
const pesan429 = { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak permintaan antar-RS. Coba lagi nanti.' } };
const batasAntarRs = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false, message: pesan429 });
const teks = (n) => z.string().trim().min(1).max(n);
const optTeks = (n) => z.string().trim().max(n).nullable().optional();
const masukSchema = z.object({
  ref: z.string().trim().regex(/^\d{1,20}$/),
  no_permintaan: optTeks(40),
  layanan: teks(120),
  urgensi: z.enum(['BIASA', 'SEGERA', 'GAWAT']),
  pertanyaan: teks(10_000),
  ringkasan_klinis: optTeks(20_000),
  diagnosa_kerja: optTeks(255),
  peminta_nama: optTeks(150),
  pasien: z.object({
    inisial: optTeks(10),
    umur_tahun: z.number().int().min(0).max(150).nullable().optional(),
    umur_hari: z.number().int().min(0).max(366).nullable().optional(),
    jenis_kelamin: z.enum(['L', 'P']).nullable().optional(),
  }).strict(),
  lampiran: z.array(z.object({ jenis: z.enum(['LAB', 'RADIOLOGI', 'LAINNYA']), judul: teks(200), isi: teks(20_000) }).strict()).max(30).default([]),
}).strict();
const statusMasukSchema = z.object({
  ref_pengirim: z.string().trim().regex(/^\d{1,20}$/),
  ref_penerima: z.string().trim().regex(/^\d{1,20}$/),
  status: z.enum(['DITERIMA', 'DITUNDA', 'STABILISASI', 'DITOLAK', 'DIJAWAB', 'BATAL', 'SELESAI']),
  alasan: optTeks(5000),
  jawaban: z.object({ temuan: teks(10_000), rekomendasi: teks(10_000), saran_rujuk: z.boolean(), penjawab_nama: optTeks(150) }).strict().optional(),
}).strict().refine((b) => b.status !== 'DIJAWAB' || b.jawaban, { message: 'Jawaban wajib untuk status DIJAWAB', path: ['jawaban'] });

const auditMitra = (req, m, aksi, data) => audit({ ip: req.ip, id: req.id, user: null }, { aksi, entitas: 'tele_ekspertise', entitasId: data?.ref ?? null, data: { mitra: m.kode, ...data } });

router.post('/antar-rs/masuk', batasAntarRs, async (req, res) => {
  const m = await E.verifikasiMasuk(req);
  const b = masukSchema.safeParse(req.body ?? {});
  if (!b.success) throw ValidationError(Object.fromEntries(b.error.issues.map((i) => [i.path.join('.') || 'body', i.message])));
  const r = await E.terimaPermintaan(m, b.data);
  await auditMitra(req, m, 'ANTAR_RS_MASUK', { ref: r.ref, ref_mitra: b.data.ref, duplikat: r.duplikat });
  return created(res, r);
});

router.post('/antar-rs/status', batasAntarRs, async (req, res) => {
  const m = await E.verifikasiMasuk(req);
  const b = statusMasukSchema.safeParse(req.body ?? {});
  if (!b.success) throw ValidationError(Object.fromEntries(b.error.issues.map((i) => [i.path.join('.') || 'body', i.message])));
  const r = await E.terimaStatus(m, b.data);
  await auditMitra(req, m, 'ANTAR_RS_STATUS', { ref: b.data.ref_penerima, status: b.data.status, duplikat: r.duplikat });
  return ok(res, r);
});

// =============================================================================
// PETUGAS
// =============================================================================
router.use(requireAuth);
const lihat = requirePermission('telekonsultasi.lihat', 'telekonsultasi.layani', 'telekonsultasi.kelola', 'telekonsultasi.ekspertise');
const layani = requirePermission('telekonsultasi.layani');
const kelola = requirePermission('telekonsultasi.kelola');
const kelolaAtauLayani = requirePermission('telekonsultasi.kelola', 'telekonsultasi.layani');
const izinEks = requirePermission('telekonsultasi.ekspertise');
const izinMitra = requirePermission('telekonsultasi.mitra');

router.get('/pengaturan', lihat, async (_req, res) => {
  const cfg = await S.pengaturanTele();
  const unit = cfg.unit_ids.length ? await query('SELECT id, nama FROM unit WHERE id IN (?) ORDER BY nama', [cfg.unit_ids]) : [];
  return ok(res, { ...cfg, unit });
});

// ---- Sesi ----------------------------------------------------------------------------------
const tglSah = (v) => zx.date().safeParse(v).success;
router.get('/sesi', lihat, async (req, res) => {
  await S.sinkronStatus();
  const where = ['1=1'];
  const params = [];
  const tanggal = String(req.query.tanggal ?? '');
  const dari = String(req.query.dari ?? '');
  const sampai = String(req.query.sampai ?? '');
  if (tanggal) {
    if (!tglSah(tanggal)) throw ValidationError({ tanggal: 'Tanggal tidak valid (YYYY-MM-DD)' });
    where.push('s.jadwal_mulai >= ? AND s.jadwal_mulai < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(tanggal, tanggal);
  } else if (dari || sampai) {
    if ((dari && !tglSah(dari)) || (sampai && !tglSah(sampai))) throw ValidationError({ dari: 'Tanggal tidak valid (YYYY-MM-DD)' });
    if (dari) {
      where.push('s.jadwal_mulai >= ?');
      params.push(dari);
    }
    if (sampai) {
      where.push('s.jadwal_mulai < DATE_ADD(?, INTERVAL 1 DAY)');
      params.push(sampai);
    }
  }
  const status = String(req.query.status ?? '').toUpperCase();
  if (['TERJADWAL', 'DIBUKA', 'BERLANGSUNG', 'SELESAI', 'BATAL', 'TIDAK_HADIR'].includes(status)) {
    where.push('s.status = ?');
    params.push(status);
  }
  if (req.query.saya === '1') {
    where.push('s.nakes_id = ?');
    params.push(req.user.nakesId ?? 0);
  }
  if (isUnitRestricted(req.user)) {
    where.push('s.unit_id IN (?)');
    params.push(req.user.unitIds.map(Number));
  }
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  if (q) {
    where.push('(s.no_sesi LIKE ? OR p.no_rm = ? OR p.nama LIKE ?)');
    params.push(likeParam(q), q, likeParam(q));
  }
  const rows = await query(`${S.SELECT_SESI} WHERE ${where.join(' AND ')} AND p.is_rahasia = 0 ORDER BY s.jadwal_mulai, s.id LIMIT 300`, params);
  return ok(res, maskPribadi(rows, req.user));
});

async function sesiDenganAkses(req, aksi = 'BACA') {
  const s = await S.getSesi(paramId(req));
  if (isUnitRestricted(req.user) && !req.user.unitIds.map(Number).includes(Number(s.unit_id))) throw Object.assign(Forbidden('Sesi ini bukan di unit kerja Anda'), { code: 'BUKAN_UNIT' });
  await assertAksesPasien(req.user, s.pasien_id, { req, aksi, sumber: 'Telekonsultasi' });
  return s;
}

router.get('/sesi/:id', lihat, async (req, res) => {
  await S.sinkronStatus();
  const s = await sesiDenganAkses(req);
  const [log, tagihan] = await Promise.all([
    query('SELECT l.id, l.peristiwa, l.pelaku, l.catatan, l.created_at, u.nama AS pengguna_nama FROM tele_sesi_log l LEFT JOIN pengguna u ON u.id = l.pengguna_id WHERE l.sesi_id = ? ORDER BY l.id', [s.id]),
    S.tagihanSesi(s.kunjungan_id),
  ]);
  return ok(res, { ...maskPribadi(s, req.user), log, tagihan, bisa_layani: hasPermission(req.user.izin, 'telekonsultasi.layani') && (Number(req.user.nakesId) === Number(s.nakes_id) || req.user.izin.includes('*')) });
});

const jadwalSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  unit_id: zx.id('Poliklinik wajib dipilih'),
  nakes_id: zx.id('Dokter wajib dipilih'),
  penjamin_id: zx.id('Cara bayar wajib dipilih'),
  jadwal_mulai: zx.datetime('Jadwal wajib diisi'),
  keluhan: zx.optStr(300),
}).strict();
router.post('/sesi', kelola, validate({ body: jadwalSchema }), async (req, res) => {
  await assertAksesPasien(req.user, req.body.pasien_id, { req, aksi: 'TULIS', sumber: 'Telekonsultasi' });
  const id = await S.jadwalkanPetugas(req.body, req.user.id);
  const s = await S.getSesi(id);
  await audit(req, { aksi: 'CREATE', entitas: 'tele_sesi', entitasId: id, data: { no: s.no_sesi, pasien_id: s.pasien_id, jadwal: s.jadwal_mulai } });
  return created(res, maskPribadi(s, req.user));
});

router.post('/sesi/:id/buka', layani, async (req, res) => {
  const s = await sesiDenganAkses(req, 'TULIS');
  S.assertDokterSesi(req.user, s);
  if (s.jenis === 'CHAT') {
    const baru = await C.bukaChat(s, await S.pengaturanTele(), { penggunaId: req.user.id });
    await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: 'BUKA_CHAT', kunjungan_id: baru.kunjungan_id } });
    return ok(res, { sesi: maskPribadi(baru, req.user), tautan: null });
  }
  const baru = await S.bukaRuang(s, req.user, await S.pengaturanTele());
  const t = await S.tautanGabung(baru, { peran: 'DOKTER', nama: baru.dokter_nama, penggunaId: req.user.id, ip: req.ip });
  await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: 'BUKA', kunjungan_id: baru.kunjungan_id } });
  return ok(res, { sesi: maskPribadi(baru, req.user), tautan: t });
});

router.post('/sesi/:id/gabung', layani, async (req, res) => {
  const s = await sesiDenganAkses(req);
  S.assertDokterSesi(req.user, s);
  const t = await S.tautanGabung(s, { peran: 'DOKTER', nama: s.dokter_nama, penggunaId: req.user.id, ip: req.ip });
  return ok(res, { tautan: t });
});

for (const [aksi, fn] of [['mulai', (s, req) => S.mulai(s, req.user)], ['selesai', (s, req) => {
  const catatan = req.body?.catatan ? String(req.body.catatan).trim().slice(0, 1000) || null : null;
  return s.jenis === 'CHAT' ? C.selesaiChat(s, { oleh: 'DOKTER', penggunaId: req.user.id, ringkasan: req.body?.ringkasan ?? null }) : S.selesai(s, req.user, catatan);
}]]) {
  router.post(`/sesi/:id/${aksi}`, layani, async (req, res) => {
    const s = await sesiDenganAkses(req, 'TULIS');
    S.assertDokterSesi(req.user, s);
    const r = await fn(s, req);
    await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: aksi.toUpperCase(), durasi_detik: r.durasi_detik ?? null } });
    return ok(res, maskPribadi(r, req.user));
  });
}

router.post('/sesi/:id/batal', kelolaAtauLayani, validate({ body: z.object({ alasan: zx.str(255, 'Alasan pembatalan wajib diisi') }).strict() }), async (req, res) => {
  const s = await sesiDenganAkses(req);
  if (!hasPermission(req.user.izin, 'telekonsultasi.kelola')) S.assertDokterSesi(req.user, s);
  const r = await S.batal(s, { alasan: req.body.alasan, oleh: 'PETUGAS', penggunaId: req.user.id, ip: req.ip });
  C.kabarAkhirChat(r, 'BATAL');
  await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: 'BATAL', alasan: req.body.alasan } });
  return ok(res, maskPribadi(r, req.user));
});

router.post('/sesi/:id/tidak-hadir', kelolaAtauLayani, async (req, res) => {
  const s = await sesiDenganAkses(req);
  if (!hasPermission(req.user.izin, 'telekonsultasi.kelola')) S.assertDokterSesi(req.user, s);
  const r = await S.tidakHadir(s, req.user);
  C.kabarAkhirChat(r, 'TIDAK_HADIR');
  await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: 'TIDAK_HADIR' } });
  return ok(res, maskPribadi(r, req.user));
});

// ---- Chat telekonsultasi ---------------------------------------------------------------------
const lihatAtauRme = requirePermission('telekonsultasi.lihat', 'telekonsultasi.layani', 'telekonsultasi.kelola', 'rme.lihat');

router.post('/chat/token', lihat, async (req, res) => ok(res, { token: terbitkanTokenChat({ peran: 'DOKTER', penggunaId: req.user.id }), kedaluwarsa_detik: MASA_TOKEN_CHAT_DETIK }));

router.get('/chat/inbox', lihat, async (req, res) => {
  const pengelola = hasPermission(req.user.izin, 'telekonsultasi.kelola') || req.user.izin.includes('*');
  const semua = req.query.semua === '1' && pengelola;
  // Dokter: chat miliknya. Pengelola tanpa akun dokter: semua. Selain itu: kosong.
  const nakesId = semua ? null : req.user.nakesId != null ? Number(req.user.nakesId) : pengelola ? null : 0;
  const rows = await C.kotakMasuk({ nakesId, mode: req.query.mode === 'selesai' ? 'selesai' : 'aktif', unitIds: isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null });
  return ok(res, maskPribadi(rows, req.user));
});

router.get('/chat/template', lihat, async (req, res) => ok(res, await C.daftarTemplate(req.user.id)));
const templateSchema = z.object({ judul: zx.str(60, 'Judul wajib diisi'), teks: zx.str(1000, 'Isi balasan wajib diisi'), bersama: zx.bool().default(false) }).strict();
router.post('/chat/template', kelolaAtauLayani, validate({ body: templateSchema }), async (req, res) => {
  if (req.body.bersama && !hasPermission(req.user.izin, 'telekonsultasi.kelola')) throw Forbidden('Template bersama hanya dapat dibuat pengelola telekonsultasi');
  const r = await query('INSERT INTO tele_chat_template (pengguna_id, judul, teks, urutan, created_by) VALUES (?, ?, ?, 100, ?)', [req.body.bersama ? null : req.user.id, req.body.judul, req.body.teks, req.user.id]);
  await audit(req, { aksi: 'CREATE', entitas: 'tele_chat_template', entitasId: r.insertId, data: { judul: req.body.judul, bersama: req.body.bersama } });
  return created(res, { id: r.insertId });
});
router.delete('/chat/template/:id', kelolaAtauLayani, async (req, res) => {
  const t = await queryOne('SELECT id, pengguna_id FROM tele_chat_template WHERE id = ? AND deleted_at IS NULL', [paramId(req)]);
  if (!t) throw NotFound('Template');
  const boleh = t.pengguna_id == null ? hasPermission(req.user.izin, 'telekonsultasi.kelola') : Number(t.pengguna_id) === Number(req.user.id);
  if (!boleh) throw Forbidden('Bukan template Anda');
  await query('UPDATE tele_chat_template SET deleted_at = NOW() WHERE id = ?', [t.id]);
  await audit(req, { aksi: 'DELETE', entitas: 'tele_chat_template', entitasId: t.id });
  return ok(res, { id: t.id });
});

// Transkrip telekonsultasi sebuah kunjungan (bagian RME; aturan akses = membuka RME kunjungan tsb).
router.get('/chat/kunjungan/:kunjunganId', lihatAtauRme, async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kunjunganId'), 'BACA');
  return ok(res, await C.transkripKunjungan(k.id));
});

async function sesiChatAkses(req, aksi = 'BACA') {
  const s = await sesiDenganAkses(req, aksi);
  if (s.jenis !== 'CHAT') throw NotFound('Sesi chat');
  return s;
}
const bisaLayani = (req, s) => hasPermission(req.user.izin, 'telekonsultasi.layani') && (Number(req.user.nakesId) === Number(s.nakes_id) || req.user.izin.includes('*'));

router.get('/chat/:id', lihat, async (req, res) => {
  const s = await sesiChatAkses(req);
  const cfg = await S.pengaturanTele();
  const r = await queryOne('SELECT ruang FROM tele_sesi WHERE id = ?', [s.id]);
  return ok(res, {
    sesi: maskPribadi(s, req.user),
    bisa_layani: bisaLayani(req, s),
    video_tersedia: Boolean(r?.ruang),
    tagihan: await S.tagihanSesi(s.kunjungan_id),
    pengaturan: { mode_durasi: cfg.chat_mode_durasi, durasi_menit: cfg.chat_durasi_menit, lampiran_maks_mb: cfg.chat_lampiran_maks_mb, lampiran_tipe: cfg.chat_lampiran_tipe, wajib_bayar: S.chatWajibBayar(cfg) },
  });
});

router.get('/chat/:id/pesan', lihatAtauRme, async (req, res) => {
  const s = await sesiChatAkses(req);
  return ok(res, await C.daftarPesan(s.id, { sebelum: req.query.sebelum, limit: req.query.limit }));
});

router.get('/chat/:id/lampiran/:lampiranId', lihatAtauRme, async (req, res) => {
  const s = await sesiChatAkses(req);
  const row = await C.lampiranSesi(s.id, paramId(req, 'lampiranId'));
  // Berkas unggahan pasien tidak pernah dijalankan sebagai dokumen aktif (ditampilkan terisolasi).
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  streamFile(res, row, { download: req.query.unduh === '1' });
});

async function sesiChatDokter(req) {
  const s = await sesiChatAkses(req, 'TULIS');
  S.assertDokterSesi(req.user, s);
  return s;
}
const pesanSchema = z.object({ teks: zx.str(C.MAKS_TEKS, 'Pesan kosong'), klien_id: z.string().trim().regex(/^[A-Za-z0-9_-]{6,40}$/).optional() }).strict();
router.post('/chat/:id/pesan', layani, validate({ body: pesanSchema }), async (req, res) => {
  const s = await sesiChatDokter(req);
  const p = await C.kirimPesan(s, { pengirim: 'DOKTER', teks: req.body.teks, klienId: req.body.klien_id ?? null, penggunaId: req.user.id }, await S.pengaturanTele());
  return created(res, p);
});

router.post('/chat/:id/lampiran', layani, C.unggahChat, async (req, res) => {
  const s = await sesiChatDokter(req);
  const p = await C.kirimLampiran(s, { file: req.file, pengirim: 'DOKTER', penggunaId: req.user.id, klienId: req.body?.klien_id ?? null, teks: req.body?.teks ?? null }, await S.pengaturanTele());
  await audit(req, { aksi: 'CREATE', entitas: 'lampiran', entitasId: p.lampiran?.id ?? null, data: { entitas: 'tele_chat', sesi_id: s.id, nama: p.lampiran?.nama } });
  return created(res, p);
});

const tandaSchema = z.object({ jenis: z.enum(['diterima', 'dibaca']), sampai_id: zx.id('sampai_id wajib') }).strict();
router.post('/chat/:id/tanda', layani, validate({ body: tandaSchema }), async (req, res) => {
  const s = await sesiChatDokter(req);
  return ok(res, { diperbarui: await C.tandaiPesan(s.id, 'DOKTER', req.body.jenis, req.body.sampai_id) });
});

router.post('/chat/:id/buka', layani, async (req, res) => {
  const s = await sesiChatDokter(req);
  const baru = await C.bukaChat(s, await S.pengaturanTele(), { penggunaId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: 'BUKA_CHAT', kunjungan_id: baru.kunjungan_id } });
  return ok(res, maskPribadi(baru, req.user));
});

router.post('/chat/:id/video', layani, async (req, res) => {
  const s = await sesiChatDokter(req);
  const r = await C.ajakVideo(s, req.user, await S.pengaturanTele());
  await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: 'CHAT_AJAK_VIDEO' } });
  return ok(res, { sesi: maskPribadi(r.sesi, req.user), tautan: r.tautan });
});

router.post('/chat/:id/selesai', layani, validate({ body: z.object({ ringkasan: zx.optStr(4000) }).strict() }), async (req, res) => {
  const s = await sesiChatDokter(req);
  const r = await C.selesaiChat(s, { oleh: 'DOKTER', penggunaId: req.user.id, ringkasan: req.body.ringkasan ?? null });
  await audit(req, { aksi: 'UPDATE', entitas: 'tele_sesi', entitasId: s.id, data: { aksi: 'SELESAI_CHAT', durasi_detik: r.durasi_detik ?? null, ringkasan: Boolean(req.body.ringkasan) } });
  return ok(res, maskPribadi(r, req.user));
});

// ---- Mitra --------------------------------------------------------------------------------
const mitraSchema = z.object({
  kode: z.string().trim().regex(/^[A-Za-z0-9._-]{2,30}$/, 'Kode 2–30 karakter (huruf/angka/.-_)'),
  kode_kami: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[A-Za-z0-9._-]{2,30}$/, 'Kode 2–30 karakter (huruf/angka/.-_)').nullable().optional()),
  nama: zx.str(150),
  peran: z.enum(['PENGAMPU', 'DIAMPU', 'KEDUANYA']),
  mode: z.enum(['MANUAL', 'API']),
  base_url: zx.optStr(255),
  rahasia: z.string().max(200).nullable().optional(),
  layanan: zx.optStr(500),
  kontak: zx.optStr(255),
  aktif: zx.bool().default(true),
}).strict();

router.get('/mitra', requirePermission('telekonsultasi.mitra', 'telekonsultasi.ekspertise', 'telekonsultasi.lihat'), async (_req, res) => {
  const rows = await query('SELECT * FROM tele_mitra WHERE deleted_at IS NULL ORDER BY aktif DESC, nama');
  return ok(res, rows.map(E.publikMitra));
});
router.get('/mitra/options', requirePermission('telekonsultasi.ekspertise', 'telekonsultasi.mitra'), async (req, res) => {
  const peran = String(req.query.peran ?? '').toUpperCase();
  const filter = peran === 'PENGAMPU' ? " AND peran IN ('PENGAMPU','KEDUANYA')" : peran === 'DIAMPU' ? " AND peran IN ('DIAMPU','KEDUANYA')" : '';
  const rows = await query(`SELECT id, kode, nama, peran, mode, layanan FROM tele_mitra WHERE deleted_at IS NULL AND aktif = 1${filter} ORDER BY nama`);
  return ok(res, rows.map((r) => ({ value: r.id, label: `${r.nama}${r.mode === 'API' ? '' : ' (manual)'}`, ...r })));
});
router.post('/mitra', izinMitra, validate({ body: mitraSchema }), async (req, res) => {
  const id = await E.simpanMitra(null, req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'tele_mitra', entitasId: id, data: { ...req.body, rahasia: req.body.rahasia ? '***' : undefined } });
  return created(res, E.publikMitra(await queryOne('SELECT * FROM tele_mitra WHERE id = ?', [id])));
});
router.put('/mitra/:id', izinMitra, validate({ body: mitraSchema }), async (req, res) => {
  const id = paramId(req);
  await E.simpanMitra(id, req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'tele_mitra', entitasId: id, data: { ...req.body, rahasia: req.body.rahasia ? '***' : req.body.rahasia === null ? 'DIHAPUS' : undefined } });
  return ok(res, E.publikMitra(await queryOne('SELECT * FROM tele_mitra WHERE id = ?', [id])));
});
router.delete('/mitra/:id', izinMitra, async (req, res) => {
  const id = paramId(req);
  const m = await queryOne('SELECT id FROM tele_mitra WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!m) throw NotFound('Mitra');
  const aktif = await queryOne("SELECT COUNT(*) AS n FROM tele_ekspertise WHERE mitra_id = ? AND status NOT IN ('DIJAWAB','DITOLAK','SELESAI','BATAL')", [id]);
  if (Number(aktif.n)) throw ValidationError({ mitra: `Masih ada ${aktif.n} permintaan berjalan dengan mitra ini — nonaktifkan saja` });
  await query('UPDATE tele_mitra SET deleted_at = NOW(), aktif = 0, rahasia = NULL, updated_by = ? WHERE id = ?', [req.user.id, id]);
  await audit(req, { aksi: 'DELETE', entitas: 'tele_mitra', entitasId: id });
  return ok(res, { id });
});

// ---- Tele-ekspertise -----------------------------------------------------------------------
const izinLihatEks = requirePermission('telekonsultasi.ekspertise', 'telekonsultasi.lihat');
router.get('/ekspertise', izinLihatEks, async (req, res) => {
  const where = ['1=1'];
  const params = [];
  const arah = String(req.query.arah ?? '').toUpperCase();
  if (['KELUAR', 'MASUK'].includes(arah)) {
    where.push('e.arah = ?');
    params.push(arah);
  }
  const status = String(req.query.status ?? '').toUpperCase();
  if (status === 'TERBUKA') where.push("e.status IN ('DIKIRIM','DITERIMA','DITUNDA','STABILISASI')");
  else if (['DIKIRIM', 'DITERIMA', 'DITUNDA', 'STABILISASI', 'DITOLAK', 'DIJAWAB', 'SELESAI', 'BATAL'].includes(status)) {
    where.push('e.status = ?');
    params.push(status);
  }
  if (req.query.kunjungan_id) {
    where.push('e.kunjungan_id = ?');
    params.push(Number(req.query.kunjungan_id) || 0);
  }
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  if (q) {
    where.push('(e.no_permintaan LIKE ? OR e.layanan LIKE ? OR m.nama LIKE ? OR p.no_rm = ?)');
    params.push(likeParam(q), likeParam(q), likeParam(q), q);
  }
  // Pasien rahasia tidak tampil di daftar (dibuka lewat RME dengan akses darurat).
  const rows = await query(
    `SELECT e.id, e.no_permintaan, e.arah, e.mitra_id, m.nama AS mitra_nama, m.mode AS mitra_mode, e.kunjungan_id, k.no_registrasi, p.no_rm, p.nama AS pasien_nama,
            e.pasien_inisial, e.pasien_umur_tahun, e.pasien_jk, e.layanan, e.urgensi, e.status, e.status_at, e.saran_rujuk, e.sinkron, e.peminta_nama, e.penjawab_nama, e.created_at
       FROM tele_ekspertise e JOIN tele_mitra m ON m.id = e.mitra_id LEFT JOIN kunjungan k ON k.id = e.kunjungan_id LEFT JOIN pasien p ON p.id = e.pasien_id
      WHERE ${where.join(' AND ')} AND (p.id IS NULL OR p.is_rahasia = 0)
      ORDER BY (e.status IN ('DIKIRIM','DITERIMA','DITUNDA','STABILISASI')) DESC, FIELD(e.urgensi,'GAWAT','SEGERA','BIASA'), e.id DESC LIMIT 300`,
    params,
  );
  return ok(res, rows);
});

router.get('/ekspertise/penunjang', izinEks, async (req, res) => {
  const k = await kunjunganAkses(req, req.query.kunjungan_id, 'BACA');
  const rows = await query(
    `SELECT o.id, o.no_order, o.jenis, o.waktu_selesai, GROUP_CONCAT(l.nama ORDER BY oi.id SEPARATOR ', ') AS pemeriksaan
       FROM order_penunjang o JOIN order_penunjang_item oi ON oi.order_id = o.id AND oi.status <> 'BATAL' JOIN layanan l ON l.id = oi.layanan_id
      WHERE o.kunjungan_id = ? AND o.status = 'SELESAI' GROUP BY o.id ORDER BY o.waktu_selesai DESC`,
    [k.id],
  );
  return ok(res, rows);
});

async function eksDenganAkses(req) {
  const e = await E.getEkspertise(paramId(req));
  if (e.pasien_id) await assertAksesPasien(req.user, e.pasien_id, { req, sumber: 'Tele-ekspertise' });
  return e;
}
router.get('/ekspertise/:id', izinLihatEks, async (req, res) => ok(res, await eksDenganAkses(req)));

const lampiranManual = z.array(z.object({ judul: zx.str(200), isi: zx.str(20_000) }).strict()).max(20).default([]);
const keluarSchema = z.object({
  arah: z.literal('KELUAR'),
  mitra_id: zx.id('Pilih RS pengampu'),
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  konsul_id: zx.optId(),
  layanan: zx.str(120, 'Layanan/spesialisasi wajib diisi'),
  urgensi: z.enum(['BIASA', 'SEGERA', 'GAWAT']).default('BIASA'),
  pertanyaan: zx.str(10_000, 'Pertanyaan wajib diisi'),
  ringkasan_klinis: zx.optStr(20_000),
  diagnosa_kerja: zx.optStr(255),
  order_penunjang_ids: z.array(z.coerce.number().int().positive()).max(30).default([]),
  lampiran: lampiranManual,
}).strict();
const masukManualSchema = z.object({
  arah: z.literal('MASUK'),
  mitra_id: zx.id('Pilih RS diampu'),
  no_mitra: zx.optStr(40),
  pasien_inisial: zx.optStr(10),
  pasien_umur_tahun: zx.optNum(z.number().int().min(0).max(150)),
  pasien_umur_hari: zx.optNum(z.number().int().min(0).max(366)),
  pasien_jk: z.enum(['L', 'P']).nullable().optional(),
  layanan: zx.str(120, 'Layanan/spesialisasi wajib diisi'),
  urgensi: z.enum(['BIASA', 'SEGERA', 'GAWAT']).default('BIASA'),
  pertanyaan: zx.str(10_000, 'Pertanyaan wajib diisi'),
  ringkasan_klinis: zx.optStr(20_000),
  diagnosa_kerja: zx.optStr(255),
  peminta_nama: zx.optStr(150),
  lampiran: lampiranManual,
}).strict();

router.post('/ekspertise', izinEks, validate({ body: z.discriminatedUnion('arah', [keluarSchema, masukManualSchema]) }), async (req, res) => {
  let e;
  if (req.body.arah === 'KELUAR') {
    const k = await kunjunganAkses(req, req.body.kunjungan_id, 'TULIS');
    e = await E.buatKeluar(req, k, req.body);
  } else {
    e = await E.catatMasukManual(req, req.body);
  }
  await audit(req, { aksi: 'CREATE', entitas: 'tele_ekspertise', entitasId: e.id, data: { arah: e.arah, mitra_id: e.mitra_id, kunjungan_id: e.kunjungan_id, layanan: e.layanan } });
  return created(res, e);
});

const aksiEks = (path, schema, fn) =>
  router.post(`/ekspertise/:id/${path}`, izinEks, ...(schema ? [validate({ body: schema })] : []), async (req, res) => {
    const e0 = await eksDenganAkses(req);
    const e = await fn(req, e0);
    await audit(req, { aksi: 'UPDATE', entitas: 'tele_ekspertise', entitasId: e0.id, data: { aksi: path, ...(req.body ?? {}) } });
    return ok(res, e);
  });

aksiEks('status', z.object({ status: z.enum(['DITERIMA', 'DITUNDA', 'STABILISASI', 'DITOLAK']), alasan: zx.optStr(5000) }).strict(), (req, e) => E.ubahStatusHub(req, e.id, req.body));
aksiEks('jawab', z.object({ temuan: zx.str(10_000, 'Temuan wajib diisi'), rekomendasi: zx.str(10_000, 'Rekomendasi wajib diisi'), saran_rujuk: zx.bool().default(false) }).strict(), (req, e) => E.jawab(req, e.id, req.body));
aksiEks(
  'respons',
  z.object({
    status: z.enum(['DITERIMA', 'DITUNDA', 'STABILISASI', 'DITOLAK', 'DIJAWAB']),
    alasan: zx.optStr(5000),
    temuan: zx.optStr(10_000),
    rekomendasi: zx.optStr(10_000),
    saran_rujuk: zx.bool().default(false),
    penjawab_nama: zx.optStr(150),
  }).strict(),
  (req, e) => E.catatResponsManual(req, e.id, req.body),
);
aksiEks('batal', z.object({ alasan: zx.str(1000, 'Alasan pembatalan wajib diisi') }).strict(), (req, e) => E.tutupSpoke(req, e.id, { status: 'BATAL', alasan: req.body.alasan }));
aksiEks('selesai', null, (req, e) => E.tutupSpoke(req, e.id, { status: 'SELESAI', alasan: null }));
aksiEks('rujukan', z.object({ rujukan_id: zx.id('Rujukan wajib dipilih') }).strict(), (req, e) => E.tautkanRujukan(e.id, req.body.rujukan_id));
aksiEks('kirim-ulang', null, (_req, e) => E.kirimUlang(e.id));

if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('tele-ekspertise', 30_000, () => E.prosesOutbox(), { awalMs: 20_000 });
// Chat: buka otomatis sesi lunas, ingatkan dokter yang belum membalas, pengingat & tutup otomatis saat batas waktu.
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('tele-chat', 15_000, () => C.prosesChat(), { awalMs: 15_000 });
C.pasangPemicuChat();

export default { prefix: '/telekonsultasi', router };
