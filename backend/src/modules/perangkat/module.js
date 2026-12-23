/**
 * GATEWAY PERANGKAT MEDIS (IHE PCD-01) & NURSE CALL — /api/v1/perangkat   (N3-13, migrasi 747)
 *
 * DATA PERANGKAT (antrian validasi perawat → flowsheet ICU)
 *   GET    /perangkat/referensi                         parameter flowsheet, jenis perangkat & event
 *   GET    /perangkat/antrian?unit_id=&status=&dari=&sampai=&page=
 *   GET    /perangkat/antrian/:id                       detail + infus berjalan (pemetaan laju pompa)
 *   POST   /perangkat/antrian/:id/setujui { observasi?, catatan?, infus?: [{perangkat_id, infus_id}] }
 *   POST   /perangkat/antrian/:id/tolak   { alasan }
 *   GET/POST /perangkat/master   PATCH/DELETE /perangkat/master/:id        master perangkat
 *   GET/POST /perangkat/peta-mdc PATCH/DELETE /perangkat/peta-mdc/:id      pemetaan kode MDC
 *   GET    /perangkat/lokasi                            unit → kamar → bed (isian form master)
 *   GET    /perangkat/status                            status integrasi, pendengar HL7, klien MQTT
 *
 * NURSE CALL
 *   POST   /perangkat/nurse-call/event                  WEBHOOK mesin-ke-mesin (tanpa sesi; lihat kontrak di bawah)
 *   GET    /perangkat/nurse-call/aktif?unit_id=          panggilan terbuka (bed board / manajemen bed)
 *   POST   /perangkat/nurse-call/panggilan/:id/{tanggapi|hadir|selesai|batal}
 *   GET    /perangkat/nurse-call/panggilan?dari=&sampai=&unit_id=&status=&page=
 *   GET    /perangkat/nurse-call/laporan?dari=&sampai=&unit_id=          waktu respons per ruang & shift
 *   GET    /perangkat/nurse-call/cakupan-k04?unit_id=&hari=30           cakupan titik per TT (KRIS K04)
 *   GET/POST /perangkat/nurse-call/titik  PATCH/DELETE /perangkat/nurse-call/titik/:id
 *   GET    /perangkat/nurse-call/event-log?hasil=                       log event masuk (penelusuran)
 *
 * KONTRAK WEBHOOK NURSE CALL (HTTP; payload JSON yang sama dipakai kanal MQTT):
 *   POST /api/v1/perangkat/nurse-call/event
 *   Header: Content-Type: application/json, X-NurseCall-Token: <token>   (dikecualikan dari csrfGuard)
 *           Bila "Rahasia HMAC" diisi (WAJIB lalu): X-Timestamp: <unix detik, ±300 dtk>,
 *           X-Signature: hex(HMAC-SHA256(rahasia, "<X-Timestamp>\n" + baris)), baris = setiap event
 *           "<id_event>|<titik>|<event>|<waktu atau kosong>" digabung "\n" (urutan sesuai body).
 *   Body  : { id_event, titik, event: PANGGIL|DARURAT|TOILET|HADIR|RESET|BATAL, waktu?: ISO-8601, petugas? }
 *           atau { events: [ …maks 50 ] }
 *   Balas : 200 { hasil: [{ hasil: DIPROSES|DIABAIKAN|GALAT, pesan, panggilan_id? }] } · 401 token/tanda
 *           tangan salah · 403 IP tidak diizinkan · 422 format · 503 integrasi/kanal nonaktif.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, pageMeta, parsePaging } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { emitEvent } from '../../core/events.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { registerTester } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { notifyRme } from '../rme/rme.common.js';
import { parseRange } from '../billing/billing.service.js';
import { cfgGateway, daftarkanPenanganHl7, pendengarStatus } from '../hl7/hl7.service.js';
import { ipSumber } from '../hl7/mllp.js';
import { PARAMETER, apakahAcm, apakahPcd01, bacaAcm } from './pcd.js';
import { KODE_NURSE_CALL, KODE_PERANGKAT, cfgNurseCall, cfgPerangkat } from './konfigurasi.js';
import { KlienMqtt } from './mqtt.js';
import * as P from './perangkat.service.js';
import * as N from './nurse-call.service.js';

const galatAck = (kode, pesan) => Object.assign(new Error(pesan), { kodeAck: kode });

// =============================================================================
// PENANGAN GATEWAY HL7 (MLLP) — PCD-01 data perangkat & PCD-04 (ORU^R40) nurse call
// =============================================================================
daftarkanPenanganHl7({
  nama: 'perangkat-pcd01',
  cocok: apakahPcd01,
  proses: (msg, ctx) => P.terimaPcd(msg, { hl7PesanId: ctx.hl7PesanId }),
});
daftarkanPenanganHl7({
  nama: 'nurse-call-acm',
  cocok: apakahAcm,
  proses: async (msg, ctx) => {
    const cfg = await cfgNurseCall();
    if (!cfg.aktif || !cfg.hl7) throw galatAck('AR', 'Penerimaan nurse call HL7 (ORU^R40) nonaktif di SIMRS');
    const e = bacaAcm(msg, cfg.hl7PetaJenis);
    if (!e.lokasi) throw galatAck('AE', 'PV1-3 (lokasi titik panggil) kosong');
    const h = await N.prosesEvent({ titik: e.lokasi, event: e.event, waktu: e.waktu, id_event: e.id_event || null }, 'HL7', { remote: ctx.remote, lewatHl7: true });
    if (h.hasil === 'GALAT') throw galatAck('AE', h.pesan);
    return { jumlah: h.hasil === 'DIPROSES' ? 1 : 0, pesan: h.pesan };
  },
});

// =============================================================================
// WEBHOOK NURSE CALL (mesin-ke-mesin, tanpa sesi)
// =============================================================================
const eventSchema = z.object({
  id_event: z.string({ error: 'id_event wajib' }).trim().min(1, 'id_event wajib').max(80),
  titik: z.string({ error: 'titik wajib' }).trim().min(1, 'titik wajib').max(64),
  event: z.preprocess((v) => (typeof v === 'string' ? v.trim().toUpperCase() : v), z.enum(N.JENIS_EVENT, { error: `event harus salah satu: ${N.JENIS_EVENT.join(', ')}` })),
  waktu: z.string().max(40).nullable().optional(),
  petugas: z.string().trim().max(80).nullable().optional(),
});
const webhookSchema = z.union([z.object({ events: z.array(eventSchema).min(1).max(50) }), eventSchema]);
const daftarEvent = (b) => (Array.isArray(b.events) ? b.events : [b]);

const samaAman = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

/** Tanda tangan HMAC webhook (fungsi murni — diuji & dipakai server tiruan). */
export function tandaTanganNurseCall(rahasia, timestamp, events) {
  const baris = events.map((e) => [e.id_event, e.titik, e.event, e.waktu ?? ''].join('|')).join('\n');
  return crypto.createHmac('sha256', rahasia).update(`${timestamp}\n${baris}`).digest('hex');
}

const batasWebhook = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak event nurse call dari sumber ini' } },
});

const router = Router();

router.post('/nurse-call/event', batasWebhook, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const cfg = await cfgNurseCall();
  if (!cfg.aktif || !cfg.http) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Penerimaan nurse call lewat HTTP belum diaktifkan (Konsol Sistem → Integrasi → Nurse Call)');
  const remote = ipSumber(req.socket?.remoteAddress ?? req.ip);
  if (cfg.ipDiizinkan.length && !cfg.ipDiizinkan.includes(remote)) throw Forbidden('IP sumber tidak diizinkan');
  if (!cfg.token) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Token webhook nurse call belum diisi');
  const token = req.get('x-nursecall-token') ?? '';
  if (!token || !samaAman(token, cfg.token)) throw new AppError(401, 'UNAUTHORIZED', 'Token nurse call tidak valid');
  const parsed = webhookSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw ValidationError(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.') || '_', i.message])));
  const events = daftarEvent(parsed.data);
  if (cfg.hmacSecret) {
    const ts = Number(req.get('x-timestamp'));
    const sig = String(req.get('x-signature') ?? '').toLowerCase();
    if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) throw new AppError(401, 'UNAUTHORIZED', 'X-Timestamp tidak ada / kedaluwarsa (±300 detik)');
    if (!/^[0-9a-f]{64}$/.test(sig) || !samaAman(sig, tandaTanganNurseCall(cfg.hmacSecret, req.get('x-timestamp'), events))) throw new AppError(401, 'UNAUTHORIZED', 'Tanda tangan X-Signature tidak valid');
  }
  const hasil = [];
  for (const e of events) hasil.push(await N.prosesEvent(e, 'HTTP', { remote }));
  return ok(res, { hasil });
});

// =============================================================================
// KLIEN MQTT (supervisor: mulai/berhenti/ganti saat konfigurasi berubah) — per instans
// =============================================================================
const mqtt = { klien: null, kunci: '' };
const logMqtt = (m) => console.log(`[nurse-call] ${m}`);

/** Payload MQTT → event (JSON sama dengan webhook HTTP). */
export async function prosesPesanMqtt(topik, payload) {
  let json;
  try {
    json = JSON.parse(payload.toString('utf8'));
  } catch {
    await N.catatGalatMasuk('MQTT', `mqtt:${topik}`, 'Payload bukan JSON');
    return [];
  }
  const parsed = webhookSchema.safeParse(json);
  if (!parsed.success) {
    await N.catatGalatMasuk('MQTT', `mqtt:${topik}`, `Format event salah: ${parsed.error.issues[0]?.message ?? ''}`);
    return [];
  }
  const out = [];
  for (const e of daftarEvent(parsed.data)) out.push(await N.prosesEvent(e, 'MQTT', { remote: `mqtt:${topik}`.slice(0, 64) }));
  return out;
}

export async function sinkronMqtt() {
  const cfg = await cfgNurseCall();
  const m = cfg.mqtt;
  const mau = cfg.aktif && m.aktif && m.url && m.topik;
  const kunci = mau ? JSON.stringify(m) : '';
  if (kunci === mqtt.kunci) return statusMqtt();
  await hentikanMqtt();
  mqtt.kunci = kunci;
  if (!mau) return statusMqtt();
  mqtt.klien = new KlienMqtt({ url: m.url, topik: m.topik, clientId: m.clientId, username: m.username, password: m.password, onPesan: prosesPesanMqtt, log: logMqtt });
  await mqtt.klien.mulai();
  return statusMqtt();
}
export async function hentikanMqtt() {
  const k = mqtt.klien;
  mqtt.klien = null;
  mqtt.kunci = '';
  if (k) await k.henti();
}
export const statusMqtt = () => (mqtt.klien ? { aktif: true, ...mqtt.klien.status() } : { aktif: false });

registerTester(KODE_NURSE_CALL, async () => {
  const c = await cfgNurseCall();
  const kanal = [];
  if (c.http) {
    if (!c.token) return { ok: false, pesan: 'Kanal HTTP aktif tetapi token webhook belum diisi' };
    kanal.push(`HTTP (${c.hmacSecret ? 'token + HMAC' : 'token'})`);
  }
  if (c.hl7) {
    const gw = await cfgGateway();
    if (!gw.aktif || !gw.listen.aktif) return { ok: false, pesan: 'Kanal HL7 aktif tetapi pendengar MLLP Gateway HL7 belum aktif' };
    kanal.push(`HL7 ORU^R40 (MLLP :${gw.listen.port})`);
  }
  if (c.mqtt.aktif) {
    if (!c.mqtt.url || !c.mqtt.topik) return { ok: false, pesan: 'Kanal MQTT aktif tetapi URL broker / topik belum diisi' };
    const st = await sinkronMqtt();
    if (!st.terhubung) {
      for (let i = 0; i < 30 && !statusMqtt().terhubung; i++) await new Promise((r) => setTimeout(r, 100));
    }
    const s = statusMqtt();
    if (!s.terhubung) return { ok: false, pesan: `MQTT belum terhubung: ${s.galat ?? 'menunggu broker'}` };
    kanal.push(`MQTT ${c.mqtt.topik}`);
  }
  if (!kanal.length) return { ok: false, pesan: 'Belum ada kanal yang diaktifkan (HTTP / MQTT / HL7)' };
  return { ok: true, pesan: `Kanal siap: ${kanal.join(', ')}` };
});

if (process.env.NODE_ENV !== 'test') {
  const tick = () => void sinkronMqtt().catch((e) => logMqtt(`supervisor: ${e.message}`));
  setInterval(tick, 60_000).unref();
  setTimeout(tick, 5_000).unref();
  jadwalkanPekerja('perangkat-nurse-call-kedaluwarsa', 5 * 60_000, async () => {
    await P.tandaiKedaluwarsa();
    await N.tutupKedaluwarsa();
  });
}

// =============================================================================
// RUTE BERSESI
// =============================================================================
router.use(requireAuth);

const LIHAT_ANTRIAN = requirePermission('perangkat.lihat', 'perangkat.validasi', 'perangkat.kelola');
const VALIDASI = requirePermission('perangkat.validasi');
const KELOLA = requirePermission('perangkat.kelola');
const NC_LIHAT = requirePermission('nurse_call.lihat', 'nurse_call.tanggapi', 'nurse_call.laporan', 'nurse_call.kelola');
const NC_TANGGAPI = requirePermission('nurse_call.tanggapi');
const NC_LAPORAN = requirePermission('nurse_call.laporan', 'nurse_call.kelola');
const NC_KELOLA = requirePermission('nurse_call.kelola');

const JENIS_PERANGKAT = ['MONITOR', 'VENTILATOR', 'POMPA_INFUS', 'POMPA_SYRINGE', 'LAINNYA'];

router.get('/referensi', requirePermission('perangkat.lihat', 'perangkat.validasi', 'perangkat.kelola', 'nurse_call.lihat', 'nurse_call.kelola'), (_req, res) =>
  ok(res, {
    parameter: Object.entries(PARAMETER).map(([kode, p]) => ({ kode, label: p.label })),
    jenis_perangkat: JENIS_PERANGKAT,
    jenis_event: N.JENIS_EVENT,
  }),
);

router.get('/status', requirePermission('perangkat.kelola', 'nurse_call.kelola'), async (_req, res) => {
  const [p, n, gw] = await Promise.all([cfgPerangkat(), cfgNurseCall(), cfgGateway()]);
  ok(res, {
    perangkat: { aktif: p.aktif, slot_menit: p.slotMenit, kedaluwarsa_jam: p.kedaluwarsaJam, wajib_pid: p.wajibPid },
    gateway_hl7: { aktif: gw.aktif, pendengar_aktif: gw.listen.aktif, port: gw.listen.port, ...pendengarStatus() },
    nurse_call: { aktif: n.aktif, http: n.http, hl7: n.hl7, token_terisi: Boolean(n.token), hmac: Boolean(n.hmacSecret), target_respon_menit: n.targetDetik / 60, mqtt: { dikonfigurasi: n.mqtt.aktif, url: n.mqtt.url ? n.mqtt.url.replace(/\/\/[^@/]*@/, '//') : '', topik: n.mqtt.topik, ...statusMqtt() } },
    kode_integrasi: [KODE_PERANGKAT, KODE_NURSE_CALL],
  });
});

// ---- Antrian validasi ----------------------------------------------------------
const antrianQuery = z.object({
  unit_id: zx.optId(),
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['MENUNGGU', 'DISETUJUI', 'DITOLAK', 'KEDALUWARSA']).optional()),
  dari: zx.optDate(),
  sampai: zx.optDate(),
});

router.get('/antrian', LIHAT_ANTRIAN, validate({ query: antrianQuery }), async (req, res) => {
  const q = req.validQuery;
  const paging = parsePaging(req.query);
  const r = await P.daftarAntrian(req.user, { unitId: q.unit_id, status: q.status, dari: q.dari, sampai: q.sampai, page: paging.page, limit: paging.limit });
  res.json({ success: true, data: r.rows, meta: { ...pageMeta(paging, r.total), ringkasan: r.ringkasan, kedaluwarsa_jam: r.kedaluwarsa_jam } });
});

async function aksesAntrian(req, aksi) {
  const row = await queryOne('SELECT kunjungan_id FROM perangkat_observasi WHERE id = ?', [paramId(req)]);
  if (!row) throw NotFound('Data perangkat');
  await kunjunganAkses(req, row.kunjungan_id, aksi);
}

router.get('/antrian/:id', LIHAT_ANTRIAN, async (req, res) => {
  await aksesAntrian(req, 'BACA');
  ok(res, await P.getAntrian(paramId(req), req.user));
});

const setujuiSchema = z.object({
  observasi: z.record(z.string(), z.union([z.number(), z.string().max(30), z.null()])).optional(),
  catatan: zx.optStr(255),
  infus: z.array(z.object({ perangkat_id: zx.id('Pompa wajib dipilih'), infus_id: zx.id('Infus wajib dipilih') })).max(10).optional(),
});

router.post('/antrian/:id/setujui', VALIDASI, validate({ body: setujuiSchema }), async (req, res) => {
  await aksesAntrian(req, 'TULIS');
  const id = paramId(req);
  const h = await P.setujui(id, req.body, req.user);
  if (h.obs) {
    notifyRme(h.kunjungan, 'ttv');
    emitEvent('ttv.tersimpan', { ttvId: h.obs.ttvId, kunjunganId: h.row.kunjungan_id, skor: h.obs.skor, userId: req.user.id });
  }
  notifyRme(h.kunjungan, 'icu');
  await audit(req, {
    aksi: 'VERIFY',
    entitas: 'perangkat_observasi',
    entitasId: id,
    data: { status: 'DISETUJUI', kunjungan_id: h.row.kunjungan_id, icu_observasi_id: h.obs?.id ?? null, tanda_vital_id: h.obs?.ttvId ?? null, diubah_perawat: h.diubah, koreksi: req.body.observasi ?? null, titrasi: h.titrasi },
  });
  ok(res, await P.getAntrian(id, req.user));
});

router.post('/antrian/:id/tolak', VALIDASI, validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255) }) }), async (req, res) => {
  await aksesAntrian(req, 'BACA');
  const id = paramId(req);
  const r = await P.tolak(id, req.body.alasan, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'perangkat_observasi', entitasId: id, data: { status: 'DITOLAK', alasan: req.body.alasan, kunjungan_id: r.kunjungan_id } });
  ok(res, await P.getAntrian(id, req.user));
});

// ---- Lokasi (isian form) -----------------------------------------------------------
router.get('/lokasi', requirePermission('perangkat.kelola', 'nurse_call.kelola'), async (_req, res) => {
  const rows = await query(
    `SELECT u.id AS unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis, km.id AS kamar_id, km.kode AS kamar_kode, km.nama AS kamar_nama, tt.id AS bed_id, tt.kode AS bed_kode
       FROM unit u JOIN kamar km ON km.unit_id = u.id AND km.aktif = 1 AND km.deleted_at IS NULL
       LEFT JOIN tempat_tidur tt ON tt.kamar_id = km.id AND tt.aktif = 1
      WHERE u.aktif = 1 ORDER BY u.nama, km.nama, tt.kode LIMIT 5000`,
  );
  const unit = new Map();
  for (const r of rows) {
    if (!unit.has(r.unit_id)) unit.set(r.unit_id, { id: r.unit_id, nama: r.unit_nama, jenis: r.unit_jenis, kamar: new Map() });
    const u = unit.get(r.unit_id);
    if (!u.kamar.has(r.kamar_id)) u.kamar.set(r.kamar_id, { id: r.kamar_id, kode: r.kamar_kode, nama: r.kamar_nama, beds: [] });
    if (r.bed_id) u.kamar.get(r.kamar_id).beds.push({ id: r.bed_id, kode: r.bed_kode });
  }
  ok(res, [...unit.values()].map((u) => ({ ...u, kamar: [...u.kamar.values()] })));
});

async function cekBedUnit(bedId, unitId) {
  if (!bedId) return null;
  const b = await queryOne('SELECT tt.id, km.unit_id, km.id AS kamar_id FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id WHERE tt.id = ?', [bedId]);
  if (!b) throw ValidationError({ tempat_tidur_id: 'Bed tidak ditemukan' });
  if (unitId && Number(b.unit_id) !== Number(unitId)) throw ValidationError({ tempat_tidur_id: 'Bed bukan bagian dari unit yang dipilih' });
  return b;
}

// ---- Master perangkat ------------------------------------------------------------
const perangkatSchema = z.object({
  kode: z.string({ error: 'Kode wajib diisi' }).trim().min(3, 'Kode minimal 3 karakter').max(64).regex(/^[A-Za-z0-9._:\-]+$/, 'Kode hanya huruf, angka, titik, titik dua, garis bawah & strip (mis. EUI-64 0123456789ABCDEF)'),
  nama: zx.str(120, 'Nama wajib diisi'),
  jenis: z.enum(JENIS_PERANGKAT, { error: 'Jenis perangkat wajib dipilih' }),
  merek: zx.optStr(60),
  model: zx.optStr(60),
  no_seri: zx.optStr(60),
  unit_id: zx.id('Unit wajib dipilih'),
  tempat_tidur_id: zx.optId(),
  aktif: zx.bool().default(true),
  catatan: zx.optStr(255),
});
const KOL_PERANGKAT = ['kode', 'nama', 'jenis', 'merek', 'model', 'no_seri', 'unit_id', 'tempat_tidur_id', 'aktif', 'catatan'];
const dbVal = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? null));
const SELECT_PERANGKAT = `SELECT d.*, u.nama AS unit_nama, tt.kode AS bed_kode, km.nama AS kamar_nama FROM perangkat_medis d JOIN unit u ON u.id = d.unit_id
  LEFT JOIN tempat_tidur tt ON tt.id = d.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id`;

router.get('/master', requirePermission('perangkat.lihat', 'perangkat.kelola'), async (req, res) => {
  const where = ['d.deleted_at IS NULL'];
  const params = [];
  if (req.query.unit_id) {
    where.push('d.unit_id = ?');
    params.push(Number(req.query.unit_id) || 0);
  }
  ok(res, await query(`${SELECT_PERANGKAT} WHERE ${where.join(' AND ')} ORDER BY u.nama, d.nama LIMIT 1000`, params));
});

async function unitAda(unitId) {
  if (!(await queryOne('SELECT id FROM unit WHERE id = ?', [unitId]))) throw ValidationError({ unit_id: 'Unit tidak ditemukan' });
}
const dupKode = (e, label) => {
  if (e.code === 'ER_DUP_ENTRY') throw Conflict(`${label} sudah dipakai`);
  throw e;
};

router.post('/master', KELOLA, validate({ body: perangkatSchema }), async (req, res) => {
  const b = req.body;
  await unitAda(b.unit_id);
  await cekBedUnit(b.tempat_tidur_id, b.unit_id);
  const r = await query(`INSERT INTO perangkat_medis (${KOL_PERANGKAT.join(', ')}, created_by) VALUES (${KOL_PERANGKAT.map(() => '?').join(', ')}, ?)`, [...KOL_PERANGKAT.map((k) => dbVal(b[k])), req.user.id]).catch((e) => dupKode(e, 'Kode perangkat'));
  await audit(req, { aksi: 'CREATE', entitas: 'perangkat_medis', entitasId: r.insertId, data: b });
  created(res, await queryOne(`${SELECT_PERANGKAT} WHERE d.id = ?`, [r.insertId]));
});

router.patch('/master/:id', KELOLA, validate({ body: partialUpdate(perangkatSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await queryOne('SELECT * FROM perangkat_medis WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!lama) throw NotFound('Perangkat');
  const b = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  const unitId = b.unit_id ?? lama.unit_id;
  if (b.unit_id) await unitAda(b.unit_id);
  const bed = b.tempat_tidur_id !== undefined ? b.tempat_tidur_id : lama.tempat_tidur_id;
  await cekBedUnit(bed, unitId);
  const kol = KOL_PERANGKAT.filter((k) => k in b);
  if (kol.length) await query(`UPDATE perangkat_medis SET ${kol.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kol.map((k) => dbVal(b[k])), id]).catch((e) => dupKode(e, 'Kode perangkat'));
  await audit(req, { aksi: 'UPDATE', entitas: 'perangkat_medis', entitasId: id, data: { sebelum: Object.fromEntries(kol.map((k) => [k, lama[k]])), sesudah: b } });
  ok(res, await queryOne(`${SELECT_PERANGKAT} WHERE d.id = ?`, [id]));
});

router.delete('/master/:id', KELOLA, async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE perangkat_medis SET deleted_at = NOW(), aktif = 0 WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Perangkat');
  await audit(req, { aksi: 'DELETE', entitas: 'perangkat_medis', entitasId: id });
  ok(res, { id });
});

// ---- Pemetaan MDC ----------------------------------------------------------------
const petaSchema = z
  .object({
    kode_mdc: zx.optNum(z.number().int('Kode MDC bilangan bulat').min(1).max(4_294_967_295)),
    ref_id: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(/^MDC_[A-Z0-9_]{2,76}$/, 'REF ID diawali MDC_ (huruf besar, angka, garis bawah)').nullable().optional()),
    parameter: z.enum(Object.keys(PARAMETER), { error: 'Parameter flowsheet wajib dipilih' }),
    prioritas: zx.numOr(10, z.number().int().min(1).max(99)),
    keterangan: zx.optStr(150),
    aktif: zx.bool().default(true),
  });
const KOL_PETA = ['kode_mdc', 'ref_id', 'parameter', 'prioritas', 'keterangan', 'aktif'];

router.get('/peta-mdc', requirePermission('perangkat.lihat', 'perangkat.kelola'), async (_req, res) => ok(res, await query('SELECT * FROM perangkat_peta_mdc ORDER BY parameter, prioritas, id')));

router.post('/peta-mdc', KELOLA, validate({ body: petaSchema }), async (req, res) => {
  const b = req.body;
  if (b.kode_mdc == null && !b.ref_id) throw ValidationError({ kode_mdc: 'Isi kode MDC numerik dan/atau REF ID' });
  const r = await query(`INSERT INTO perangkat_peta_mdc (${KOL_PETA.join(', ')}, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)`, [...KOL_PETA.map((k) => dbVal(b[k])), req.user.id]).catch((e) => dupKode(e, 'Kode MDC / REF ID'));
  P.resetCachePeta();
  await audit(req, { aksi: 'CREATE', entitas: 'perangkat_peta_mdc', entitasId: r.insertId, data: b });
  created(res, await queryOne('SELECT * FROM perangkat_peta_mdc WHERE id = ?', [r.insertId]));
});

router.patch('/peta-mdc/:id', KELOLA, validate({ body: partialUpdate(petaSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await queryOne('SELECT * FROM perangkat_peta_mdc WHERE id = ?', [id]);
  if (!lama) throw NotFound('Pemetaan MDC');
  const b = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  const kodeAkhir = 'kode_mdc' in b ? b.kode_mdc : lama.kode_mdc;
  const refAkhir = 'ref_id' in b ? b.ref_id : lama.ref_id;
  if (kodeAkhir == null && !refAkhir) throw ValidationError({ kode_mdc: 'Isi kode MDC numerik dan/atau REF ID' });
  const kol = KOL_PETA.filter((k) => k in b);
  if (kol.length) await query(`UPDATE perangkat_peta_mdc SET ${kol.map((k) => `${k} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...kol.map((k) => dbVal(b[k])), req.user.id, id]).catch((e) => dupKode(e, 'Kode MDC / REF ID'));
  P.resetCachePeta();
  await audit(req, { aksi: 'UPDATE', entitas: 'perangkat_peta_mdc', entitasId: id, data: { sebelum: Object.fromEntries(kol.map((k) => [k, lama[k]])), sesudah: b } });
  ok(res, await queryOne('SELECT * FROM perangkat_peta_mdc WHERE id = ?', [id]));
});

router.delete('/peta-mdc/:id', KELOLA, async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM perangkat_peta_mdc WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Pemetaan MDC');
  P.resetCachePeta();
  await audit(req, { aksi: 'DELETE', entitas: 'perangkat_peta_mdc', entitasId: id });
  ok(res, { id });
});

// =============================================================================
// NURSE CALL — panggilan, aksi, laporan
// =============================================================================
router.get('/nurse-call/aktif', NC_LIHAT, validate({ query: z.object({ unit_id: zx.optId() }) }), async (req, res) => ok(res, await N.panggilanAktif(req.user, { unitId: req.validQuery.unit_id })));

const aksiSchema = z.object({ catatan: zx.optStr(255) });
for (const [jalur, aksi] of [['tanggapi', 'TANGGAPI'], ['hadir', 'HADIR'], ['selesai', 'SELESAI'], ['batal', 'BATAL']]) {
  const skema = aksi === 'BATAL' ? z.object({ catatan: z.string({ error: 'Alasan pembatalan wajib diisi' }).trim().min(3, 'Alasan minimal 3 karakter').max(255) }) : aksiSchema;
  router.post(`/nurse-call/panggilan/:id/${jalur}`, NC_TANGGAPI, validate({ body: skema }), async (req, res) => {
    const id = paramId(req);
    const p = await N.aksiPetugas(id, aksi, req.user, { catatan: req.body.catatan ?? null });
    await audit(req, { aksi: 'UPDATE', entitas: 'nurse_call_panggilan', entitasId: id, data: { aksi, status: p.status, respon_detik: p.respon_detik, catatan: req.body.catatan ?? null } });
    ok(res, p);
  });
}

const periodeQuery = z.object({
  dari: zx.optDate(),
  sampai: zx.optDate(),
  unit_id: zx.optId(),
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['AKTIF', 'DITANGGAPI', 'HADIR', 'SELESAI', 'BATAL', 'KEDALUWARSA']).optional()),
});

router.get('/nurse-call/panggilan', NC_LAPORAN, validate({ query: periodeQuery }), async (req, res) => {
  const q = req.validQuery;
  const { dari, sampai } = parseRange(q.dari, q.sampai, { defaultDays: 6 });
  const paging = parsePaging(req.query);
  const r = await N.daftarPanggilan(req.user, { unitId: q.unit_id, dari, sampai, status: q.status, page: paging.page, limit: paging.limit });
  ok(res, r.rows, pageMeta(paging, r.total));
});

router.get('/nurse-call/laporan', NC_LAPORAN, validate({ query: periodeQuery }), async (req, res) => {
  const q = req.validQuery;
  const { dari, sampai } = parseRange(q.dari, q.sampai, { defaultDays: 29 });
  ok(res, await N.laporan(req.user, { unitId: q.unit_id, dari, sampai }));
});

router.get('/nurse-call/cakupan-k04', requirePermission('nurse_call.laporan', 'nurse_call.kelola', 'kris.lihat'), validate({ query: z.object({ unit_id: zx.optId(), hari: zx.numOr(30, z.number().int().min(1).max(365)) }) }), async (req, res) =>
  ok(res, await N.cakupanK04(req.user, { unitId: req.validQuery.unit_id, hari: req.validQuery.hari })),
);

router.get('/nurse-call/event-log', NC_KELOLA, validate({ query: z.object({ hasil: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['DIPROSES', 'DIABAIKAN', 'GALAT']).optional()) }) }), async (req, res) => {
  const paging = parsePaging(req.query);
  const h = req.validQuery.hasil;
  const w = h ? 'WHERE hasil = ?' : '';
  const [rows, total] = await Promise.all([
    query(`SELECT * FROM nurse_call_event ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...(h ? [h] : []), paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS n FROM nurse_call_event ${w}`, h ? [h] : []),
  ]);
  ok(res, rows, pageMeta(paging, Number(total.n)));
});

// ---- Titik panggil ---------------------------------------------------------------
const titikSchema = z.object({
  kode: z.string({ error: 'Kode wajib diisi' }).trim().min(2, 'Kode minimal 2 karakter').max(64).regex(/^[A-Za-z0-9._:\-/]+$/, 'Kode hanya huruf, angka, titik, titik dua, garis miring, garis bawah & strip'),
  kode_hl7: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(120).regex(/^[^|~\\&]+$/, 'Kode lokasi HL7 tanpa karakter | ~ \\ &').nullable().optional()),
  nama: zx.str(120, 'Nama wajib diisi'),
  jenis_titik: z.enum(['BED', 'TOILET', 'KAMAR']).default('BED'),
  kamar_id: zx.optId(),
  tempat_tidur_id: zx.optId(),
  aktif: zx.bool().default(true),
});
const KOL_TITIK = ['kode', 'kode_hl7', 'nama', 'jenis_titik', 'unit_id', 'kamar_id', 'tempat_tidur_id', 'aktif'];
const SELECT_TITIK = `SELECT t.*, u.nama AS unit_nama, km.nama AS kamar_nama, tt.kode AS bed_kode FROM nurse_call_titik t JOIN unit u ON u.id = t.unit_id
  LEFT JOIN kamar km ON km.id = t.kamar_id LEFT JOIN tempat_tidur tt ON tt.id = t.tempat_tidur_id`;

/** Turunkan unit & kamar dari bed / kamar; BED wajib bed, TOILET/KAMAR wajib kamar. */
async function lokasiTitik(d) {
  if (d.jenis_titik === 'BED') {
    if (!d.tempat_tidur_id) throw ValidationError({ tempat_tidur_id: 'Titik jenis BED wajib memilih tempat tidur' });
    const b = await cekBedUnit(d.tempat_tidur_id);
    return { unit_id: b.unit_id, kamar_id: b.kamar_id, tempat_tidur_id: d.tempat_tidur_id };
  }
  if (!d.kamar_id) throw ValidationError({ kamar_id: 'Titik kamar mandi/kamar wajib memilih kamar' });
  const k = await queryOne('SELECT id, unit_id FROM kamar WHERE id = ? AND deleted_at IS NULL', [d.kamar_id]);
  if (!k) throw ValidationError({ kamar_id: 'Kamar tidak ditemukan' });
  return { unit_id: k.unit_id, kamar_id: k.id, tempat_tidur_id: null };
}

router.get('/nurse-call/titik', requirePermission('nurse_call.lihat', 'nurse_call.kelola'), async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.unit_id) {
    where.push('t.unit_id = ?');
    params.push(Number(req.query.unit_id) || 0);
  }
  ok(res, await query(`${SELECT_TITIK} WHERE ${where.join(' AND ')} ORDER BY u.nama, km.nama, tt.kode, t.kode LIMIT 2000`, params));
});

router.post('/nurse-call/titik', NC_KELOLA, validate({ body: titikSchema }), async (req, res) => {
  const d = { ...req.body, ...(await lokasiTitik(req.body)) };
  const r = await query(`INSERT INTO nurse_call_titik (${KOL_TITIK.join(', ')}, created_by) VALUES (${KOL_TITIK.map(() => '?').join(', ')}, ?)`, [...KOL_TITIK.map((k) => dbVal(d[k])), req.user.id]).catch((e) => dupKode(e, 'Kode titik / kode lokasi HL7'));
  await audit(req, { aksi: 'CREATE', entitas: 'nurse_call_titik', entitasId: r.insertId, data: d });
  created(res, await queryOne(`${SELECT_TITIK} WHERE t.id = ?`, [r.insertId]));
});

router.patch('/nurse-call/titik/:id', NC_KELOLA, validate({ body: partialUpdate(titikSchema) }), async (req, res) => {
  const id = paramId(req);
  const lama = await queryOne('SELECT * FROM nurse_call_titik WHERE id = ?', [id]);
  if (!lama) throw NotFound('Titik panggil');
  const b = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  const gabung = { ...lama, ...b };
  const lokasiBerubah = ['jenis_titik', 'kamar_id', 'tempat_tidur_id'].some((k) => k in b);
  const d = lokasiBerubah ? { ...b, ...(await lokasiTitik(gabung)) } : b;
  if (lokasiBerubah && (await queryOne("SELECT id FROM nurse_call_panggilan WHERE titik_id = ? AND status IN ('AKTIF','DITANGGAPI','HADIR')", [id]))) throw Conflict('Titik masih punya panggilan terbuka — selesaikan dahulu sebelum memindah lokasi');
  const kol = KOL_TITIK.filter((k) => k in d);
  if (kol.length) await query(`UPDATE nurse_call_titik SET ${kol.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...kol.map((k) => dbVal(d[k])), id]).catch((e) => dupKode(e, 'Kode titik / kode lokasi HL7'));
  await audit(req, { aksi: 'UPDATE', entitas: 'nurse_call_titik', entitasId: id, data: { sebelum: Object.fromEntries(kol.map((k) => [k, lama[k]])), sesudah: d } });
  ok(res, await queryOne(`${SELECT_TITIK} WHERE t.id = ?`, [id]));
});

router.delete('/nurse-call/titik/:id', NC_KELOLA, async (req, res) => {
  const id = paramId(req);
  const t = await queryOne('SELECT id FROM nurse_call_titik WHERE id = ?', [id]);
  if (!t) throw NotFound('Titik panggil');
  const dipakai = await queryOne('SELECT COUNT(*) AS n FROM nurse_call_panggilan WHERE titik_id = ?', [id]);
  if (Number(dipakai.n) > 0) throw Conflict(`Titik sudah punya ${dipakai.n} riwayat panggilan — nonaktifkan saja`);
  await query('DELETE FROM nurse_call_titik WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'nurse_call_titik', entitasId: id });
  ok(res, { id });
});

export default { prefix: '/perangkat', router };
