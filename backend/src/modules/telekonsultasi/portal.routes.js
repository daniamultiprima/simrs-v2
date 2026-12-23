/**
 * TELEKONSULTASI — AREA PASIEN PORTAL (/api/v1/portal/telekonsultasi; cookie sesi portal ber-path /api/v1/portal).
 * Dipasang oleh modul `telekonsultasi-portal`.
 *
 *   GET  /info                     layanan aktif?, poli, teks & versi persetujuan telemedis, durasi
 *   GET  /jadwal?unit_id           jadwal dokter poli yang melayani telekonsultasi (sisa kuota non-JKN)
 *   POST /booking                  { jadwal_id, tanggal, penjamin_id, keluhan } → booking portal jenis TELEKONSULTASI + sesi
 *   GET  /sesi · GET /sesi/:id     sesi milik pasien (+ status tagihan untuk pembayaran online)
 *   POST /sesi/:id/persetujuan     { setuju: true, versi }  (dicatat waktu, versi, IP; wali ditandai)
 *   POST /sesi/:id/gabung          akses ruang video (hanya saat ruang dibuka dokter): BAWAAN → token panggilan
 *                                  (namespace Socket.IO /tele) + ICE servers; JITSI/URL_TEMPLATE → tautan tab baru
 *   POST /sesi/:id/batal           { alasan? } — sebelum ruang dibuka
 * CHAT (chat.service.js; realtime namespace /tele-chat):
 *   GET  /chat/dokter?unit_id      dokter yang dapat dipilih SAAT INI (+ online, penuh, dokter jaga)
 *   POST /chat                     { unit_id, nakes_id|null (dokter jaga), penjamin_id, keluhan } → sesi CHAT
 *   GET  /chat/belum-dibaca        jumlah pesan dokter yang belum dibaca (badge)
 *   POST /sesi/:id/chat/token      token socket /tele-chat (terikat sesi ini)
 *   GET  /sesi/:id/pesan?sebelum&limit · POST /sesi/:id/pesan { teks, klien_id } · POST /sesi/:id/lampiran (multipart)
 *   GET  /sesi/:id/lampiran/:lampiranId · POST /sesi/:id/tanda { jenis: diterima|dibaca, sampai_id }
 * KEAMANAN: setiap akses memastikan sesi MILIK pasien sesi portal; keluarga/wali perlu hak BOOKING;
 * respons tanpa catatan internal; semua aksi tercatat di audit.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePortal } from '../portal/portal.auth.js';
import { perluHak } from '../portal/portal.keluarga.js';
import * as portalSvc from '../portal/portal.service.js';
import * as S from './sesi.service.js';
import * as C from './chat.service.js';
import { streamFile } from '../../core/files.js';
import { MASA_TOKEN_CHAT_DETIK, terbitkanTokenChat } from './sinyal.js';

export const portalTeleRouter = Router();
portalTeleRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
// Validasi sesi sendiri (tidak bergantung urutan pemasangan modul portal).
portalTeleRouter.use(requirePortal, perluHak('BOOKING'));

const reqLite = (req) => ({ ip: req.ip, id: req.id, user: null });
const auditPortal = (req, aksi, data) =>
  audit(reqLite(req), {
    aksi: `PORTAL_${aksi}`.slice(0, 20),
    entitas: 'tele_sesi',
    entitasId: data?.sesi_id ?? null,
    data: { ...data, pasien_id: req.portal.pasienId, ...(req.portal.akses ? { wali_pasien_id: req.portal.pemilikId, akses_id: req.portal.akses.id } : {}) },
  });

/** Bentuk sesi untuk pasien (tanpa catatan/alasan internal & data petugas). */
const publik = (s) => ({
  id: s.id,
  no_sesi: s.no_sesi,
  jenis: s.jenis ?? 'VIDEO',
  kode_booking: s.kode_booking,
  unit_nama: s.unit_nama,
  dokter_nama: s.dokter_nama,
  penjamin_nama: s.penjamin_nama,
  jadwal_mulai: s.jadwal_mulai,
  jadwal_selesai: s.jadwal_selesai,
  keluhan: s.keluhan,
  status: s.status,
  no_registrasi: s.no_registrasi,
  persetujuan_at: s.persetujuan_at,
  persetujuan_versi: s.persetujuan_versi,
  mulai_at: s.mulai_at,
  selesai_at: s.selesai_at,
  durasi_detik: s.durasi_detik,
  dibatalkan_oleh: s.dibatalkan_oleh,
  chat_balas_at: s.chat_balas_at ?? null,
  chat_batas_at: s.chat_batas_at ?? null,
  ringkasan: s.ringkasan ?? null,
});

async function sesiMilik(req) {
  await S.sinkronStatus();
  const s = await S.getSesi(paramId(req));
  if (Number(s.pasien_id) !== Number(req.portal.pasienId)) throw NotFound('Sesi telekonsultasi');
  return s;
}

portalTeleRouter.get('/info', async (_req, res) => {
  const cfg = await S.pengaturanTele();
  const unit = cfg.aktif && cfg.unit_ids.length ? await query("SELECT id, nama FROM unit WHERE id IN (?) AND aktif = 1 AND deleted_at IS NULL AND jenis = 'POLI' ORDER BY nama", [cfg.unit_ids]) : [];
  return ok(res, {
    aktif: cfg.aktif && unit.length > 0,
    unit,
    durasi_menit: cfg.durasi_menit,
    teks_persetujuan: cfg.teks_persetujuan,
    versi_persetujuan: cfg.versi_persetujuan,
    wajib_lunas_sebelum_gabung: cfg.wajib_lunas_sebelum_gabung,
    bayar_di_muka: cfg.bayar_di_muka,
    chat: {
      aktif: cfg.aktif && cfg.chat_aktif && unit.length > 0,
      wajib_bayar: S.chatWajibBayar(cfg),
      mode_durasi: cfg.chat_mode_durasi,
      durasi_menit: cfg.chat_durasi_menit,
      lampiran_maks_mb: cfg.chat_lampiran_maks_mb,
      lampiran_tipe: cfg.chat_lampiran_tipe,
    },
  });
});

portalTeleRouter.get('/jadwal', async (req, res) => {
  const cfg = await S.pengaturanTele();
  if (!cfg.aktif) return ok(res, []);
  const semua = await portalSvc.jadwal({ unit_id: req.query.unit_id });
  return ok(res, semua.filter((j) => cfg.unit_ids.includes(Number(j.unit_id))));
});

const bookingSchema = z
  .object({ jadwal_id: zx.id('Pilih jadwal'), tanggal: zx.date(), penjamin_id: zx.id('Pilih cara bayar'), keluhan: zx.str(300, 'Tuliskan keluhan singkat untuk dokter') })
  .strict();
portalTeleRouter.post('/booking', validate({ body: bookingSchema }), async (req, res) => {
  const cfg = await S.pengaturanTele();
  if (!cfg.aktif) throw new AppError(409, 'TELE_NONAKTIF', 'Layanan telekonsultasi belum tersedia');
  const [j] = await query('SELECT id, unit_id, jam_mulai FROM jadwal_dokter WHERE id = ? AND aktif = 1', [req.body.jadwal_id]);
  if (!j) throw NotFound('Jadwal');
  if (!cfg.unit_ids.includes(Number(j.unit_id))) throw Conflict('Poliklinik ini belum melayani telekonsultasi');
  // Kuota, hari praktik, dokter berhalangan, penjamin non-JKN & batas booking aktif: aturan booking portal yang sama.
  const b = await portalSvc.buatBooking(req.portal.pasienId, req.body);
  let sesiId;
  try {
    sesiId = await S.sesiDariBooking({ bookingId: b.id, pasienId: req.portal.pasienId, jadwal: j, tanggal: b.tanggal, nomorUrut: b.nomor_urut, keluhan: req.body.keluhan }, cfg);
  } catch (err) {
    await query("UPDATE portal_booking SET status = 'BATAL' WHERE id = ? AND status = 'DIPESAN'", [b.id]);
    throw err;
  }
  await auditPortal(req, 'TELE_BOOKING', { sesi_id: sesiId, kode: b.kode_booking, tanggal: b.tanggal });
  return created(res, publik(await S.getSesi(sesiId)));
});

portalTeleRouter.get('/sesi', async (req, res) => {
  await S.sinkronStatus();
  const rows = await query(`${S.SELECT_SESI} WHERE s.pasien_id = ? ORDER BY s.jadwal_mulai DESC LIMIT 50`, [req.portal.pasienId]);
  const ids = rows.filter((r) => r.jenis === 'CHAT').map((r) => r.id);
  const belum = ids.length ? await query("SELECT sesi_id, COUNT(*) AS n FROM tele_chat_pesan WHERE sesi_id IN (?) AND pengirim = 'DOKTER' AND dibaca_at IS NULL GROUP BY sesi_id", [ids]) : [];
  const peta = new Map(belum.map((b) => [Number(b.sesi_id), Number(b.n)]));
  return ok(res, rows.map((r) => ({ ...publik(r), belum_dibaca: peta.get(Number(r.id)) ?? 0 })));
});

// ---- CHAT ---------------------------------------------------------------------------------------
portalTeleRouter.get('/chat/dokter', async (req, res) => {
  const cfg = await S.pengaturanTele();
  const unitId = Number(req.query.unit_id);
  if (!cfg.aktif || !cfg.chat_aktif || !cfg.unit_ids.includes(unitId)) return ok(res, []);
  return ok(res, await C.dokterTersedia(unitId, cfg));
});

portalTeleRouter.get('/chat/belum-dibaca', async (req, res) => ok(res, { jumlah: await C.belumDibacaPasien(req.portal.pasienId) }));

const chatBaruSchema = z
  .object({ unit_id: zx.id('Pilih poliklinik'), nakes_id: zx.optId(), penjamin_id: zx.id('Pilih cara bayar'), keluhan: zx.str(300, 'Tuliskan keluhan singkat untuk dokter') })
  .strict();
portalTeleRouter.post('/chat', validate({ body: chatBaruSchema }), async (req, res) => {
  const cfg = await S.pengaturanTele();
  const id = await C.buatSesiChat(req.portal.pasienId, req.body, cfg);
  await auditPortal(req, 'TCHAT_BARU', { sesi_id: id, unit_id: req.body.unit_id, dokter_jaga: !req.body.nakes_id });
  return created(res, publik(await S.getSesi(id)));
});

async function sesiChatMilik(req) {
  const s = await sesiMilik(req);
  if (s.jenis !== 'CHAT') throw NotFound('Sesi chat');
  return s;
}

portalTeleRouter.post('/sesi/:id/chat/token', async (req, res) => {
  const s = await sesiChatMilik(req);
  return ok(res, { token: terbitkanTokenChat({ peran: 'PASIEN', sesiId: s.id, pasienId: req.portal.pasienId, pelaku: req.portal.akses ? 'WALI' : 'PASIEN' }), kedaluwarsa_detik: MASA_TOKEN_CHAT_DETIK });
});

portalTeleRouter.get('/sesi/:id/pesan', async (req, res) => {
  const s = await sesiChatMilik(req);
  return ok(res, await C.daftarPesan(s.id, { sebelum: req.query.sebelum, limit: Math.min(Number(req.query.limit) || 40, 100) }));
});

const pesanSchema = z.object({ teks: zx.str(C.MAKS_TEKS, 'Pesan kosong'), klien_id: z.string().trim().regex(/^[A-Za-z0-9_-]{6,40}$/).optional() }).strict();
portalTeleRouter.post('/sesi/:id/pesan', validate({ body: pesanSchema }), async (req, res) => {
  const s = await sesiChatMilik(req);
  const p = await C.kirimPesan(s, { pengirim: 'PASIEN', teks: req.body.teks, klienId: req.body.klien_id ?? null, wali: Boolean(req.portal.akses) }, await S.pengaturanTele());
  return created(res, p);
});

portalTeleRouter.post('/sesi/:id/lampiran', C.unggahChat, async (req, res) => {
  const s = await sesiChatMilik(req);
  const p = await C.kirimLampiran(s, { file: req.file, pengirim: 'PASIEN', klienId: req.body?.klien_id ?? null, teks: req.body?.teks ?? null, wali: Boolean(req.portal.akses) }, await S.pengaturanTele());
  await auditPortal(req, 'TCHAT_LAMPIRAN', { sesi_id: s.id, lampiran_id: p.lampiran?.id ?? null });
  return created(res, p);
});

portalTeleRouter.get('/sesi/:id/lampiran/:lampiranId', async (req, res) => {
  const s = await sesiChatMilik(req);
  const row = await C.lampiranSesi(s.id, paramId(req, 'lampiranId'));
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  streamFile(res, row, { download: req.query.unduh === '1' });
});

const tandaSchema = z.object({ jenis: z.enum(['diterima', 'dibaca']), sampai_id: zx.id('sampai_id wajib') }).strict();
portalTeleRouter.post('/sesi/:id/tanda', validate({ body: tandaSchema }), async (req, res) => {
  const s = await sesiChatMilik(req);
  return ok(res, { diperbarui: await C.tandaiPesan(s.id, 'PASIEN', req.body.jenis, req.body.sampai_id) });
});

portalTeleRouter.get('/sesi/:id', async (req, res) => {
  let s = await sesiMilik(req);
  // Chat: begitu persetujuan + pembayaran terpenuhi, ruang chat dibuka (pasien sedang memantau halaman ini).
  if (s.jenis === 'CHAT' && s.status === 'TERJADWAL') s = await C.bukaJikaSiap(s, await S.pengaturanTele());
  const belum = s.jenis === 'CHAT' ? await query("SELECT COUNT(*) AS n FROM tele_chat_pesan WHERE sesi_id = ? AND pengirim = 'DOKTER' AND dibaca_at IS NULL", [s.id]) : [{ n: 0 }];
  const ruang = s.jenis === 'CHAT' ? await query('SELECT ruang IS NOT NULL AS ada FROM tele_sesi WHERE id = ?', [s.id]) : [{ ada: 0 }];
  return ok(res, { ...publik(s), tagihan: await S.tagihanSesi(s.kunjungan_id), belum_dibaca: Number(belum[0]?.n ?? 0), video_tersedia: Boolean(Number(ruang[0]?.ada)) });
});

const persetujuanSchema = z.object({ setuju: z.literal(true, { error: 'Centang persetujuan untuk melanjutkan' }), versi: z.string().trim().min(1).max(40) }).strict();
portalTeleRouter.post('/sesi/:id/persetujuan', validate({ body: persetujuanSchema }), async (req, res) => {
  const s = await sesiMilik(req);
  const cfg = await S.pengaturanTele();
  let r = await S.catatPersetujuan(s, { versi: req.body.versi, ip: req.ip, wali: Boolean(req.portal.akses) }, cfg);
  await auditPortal(req, 'TELE_SETUJU', { sesi_id: s.id, versi: req.body.versi });
  if (r.jenis === 'CHAT') r = await C.bukaJikaSiap(r, cfg); // tanpa kewajiban bayar → chat langsung dibuka
  return ok(res, publik(r));
});

// Bayar di muka: terbitkan tagihan jasa konsultasi lalu pasien membayar online (menu Tagihan / Midtrans).
portalTeleRouter.post('/sesi/:id/bayar', async (req, res) => {
  const s = await sesiMilik(req);
  const t = await S.siapkanBayarDiMuka(s, await S.pengaturanTele());
  await auditPortal(req, 'TELE_BAYAR_DI_MUKA', { sesi_id: s.id, tagihan_id: t?.id ?? null });
  return ok(res, t);
});

portalTeleRouter.post('/sesi/:id/gabung', async (req, res) => {
  const s = await sesiMilik(req);
  if (!s.persetujuan_at) throw new AppError(409, 'BELUM_PERSETUJUAN', 'Berikan persetujuan telemedis terlebih dahulu');
  const cfg = await S.pengaturanTele();
  if (cfg.wajib_lunas_sebelum_gabung) {
    const t = await S.tagihanSesi(s.kunjungan_id);
    if (!t || t.status !== 'LUNAS') {
      throw new AppError(409, 'BELUM_LUNAS', t?.dapat_dibayar_online ? 'Selesaikan pembayaran tagihan telekonsultasi terlebih dahulu (menu Tagihan)' : 'Tagihan telekonsultasi belum diterbitkan/dilunasi — hubungi rumah sakit');
    }
  }
  // Nama tampil untuk dokter di panggilan bawaan (dokter sudah melihat identitas pasien di RME).
  const t = await S.tautanGabung(s, { peran: 'PASIEN', nama: req.portal.akses ? `${s.pasien_nama} (keluarga)` : s.pasien_nama, ip: req.ip, pelaku: req.portal.akses ? 'WALI' : 'PASIEN' });
  await auditPortal(req, 'TELE_GABUNG', { sesi_id: s.id });
  return ok(res, { tautan: t });
});

portalTeleRouter.post('/sesi/:id/batal', validate({ body: z.object({ alasan: zx.optStr(255) }).strict() }), async (req, res) => {
  const s = await sesiMilik(req);
  const r = await S.batal(s, { alasan: req.body.alasan || 'Dibatalkan pasien melalui portal', oleh: 'PASIEN', ip: req.ip });
  C.kabarAkhirChat(r, 'BATAL');
  await auditPortal(req, 'TELE_BATAL', { sesi_id: s.id });
  return ok(res, publik(r));
});
