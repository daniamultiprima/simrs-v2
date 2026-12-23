/**
 * WS RS — WEB SERVICE YANG DISEDIAKAN RS UNTUK DIPANGGIL BPJS / MOBILE JKN.
 *
 * Alamat yang didaftarkan ke BPJS:  https://<domain-rs>/api/v1/bpjs/ws-rs
 *
 *   GET  /token                 header x-username, x-password  → { token }
 *   (header x-token + x-username untuk semua endpoint berikut)
 *   POST /statusantrean         { kodepoli, kodedokter, tanggalperiksa, jampraktek }
 *   POST /ambilantrean          { nomorkartu, nik, nohp, kodepoli, norm, tanggalperiksa, kodedokter, jampraktek, jeniskunjungan, nomorreferensi }
 *   POST /sisaantrean           { kodebooking }
 *   POST /batalantrean          { kodebooking, keterangan }
 *   POST /checkin               { kodebooking, waktu (epoch ms) }
 *   POST /pasienbaru            { nomorkartu, nik, nomorkk, nama, jeniskelamin, tanggallahir, nohp, alamat, kodeprop, ... }
 *   POST /jadwaloperasirs       { tanggalawal, tanggalakhir }
 *   POST /jadwaloperasipasien   { nopeserta }
 *   POST /ambilantreanfarmasi   { kodebooking }   → { jenisresep, nomorantrean, keterangan }
 *   POST /statusantreanfarmasi  { kodebooking }   → { jenisresep, totalantrean, sisaantrean, antreanpanggil, keterangan }
 *
 * Format respons persis gaya BPJS:  { metadata: { code, message }, response }
 *   code 200 = sukses, 201 = gagal/validasi, 202 = pasien baru (wajib daftar dulu).
 * Tidak memakai cookie login; dilindungi token bertanda tangan (1 jam) + rate limit.
 */
import { normalTelepon, normalRtRw } from '../../core/standar/index.js';
import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../../config/env.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { getIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { nextNumber } from '../../core/numbering.js';
import { formatDate, formatDateCompact, formatDateTime, hariIso } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import * as pasienService from '../pasien/pasien.service.js';
import { pasienSchema } from '../pasien/pasien.schema.js';
import * as kunjunganService from '../kunjungan/kunjungan.service.js';
import { broadcast, getAntrean } from '../antrean/antrean.service.js';
import { catatWaktu } from '../antrean/taskid.js';
import { AppError } from '../../core/errors.js';
import { samarkanPii } from './bpjs.client.js';

export const wsrsRouter = Router();

// ---- Respons gaya BPJS -------------------------------------------------------
const kirim = (res, code, message, response) => res.json(response === undefined ? { metadata: { code, message } } : { response, metadata: { code, message } });
const gagal = (res, message, code = 201) => kirim(res, code, message);

wsrsRouter.use(
  rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => gagal(res, 'Terlalu banyak permintaan'),
  }),
);

// Catat setiap permintaan masuk (tanpa password/token; NIK, No. kartu, nama, HP, alamat disamarkan).
wsrsRouter.use((req, res, next) => {
  const started = Date.now();
  const origJson = res.json.bind(res);
  res.json = (body) => {
    logIntegrasi({
      kode: 'BPJS_ANTREAN',
      arah: 'MASUK',
      method: req.method,
      endpoint: `ws-rs${req.path}`,
      statusHttp: res.statusCode,
      kodeRespon: body?.metadata?.code,
      pesan: body?.metadata?.message,
      durasiMs: Date.now() - started,
      request: req.method === 'GET' ? null : samarkanPii(req.body),
      response: samarkanPii(body?.response),
    });
    return origJson(body);
  };
  next();
});

// ---- Token -------------------------------------------------------------------
const TOKEN_SECRET = crypto.createHash('sha256').update(`${env.APP_KEY}:ws-rs-bpjs`).digest();
const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function buatToken(username, ttlDetik = 3600) {
  const payload = b64u(JSON.stringify({ u: username, exp: Math.floor(Date.now() / 1000) + ttlDetik }));
  const sig = b64u(crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest());
  return `${payload}.${sig}`;
}

export function verifikasiToken(token, username) {
  const [payload, sig] = String(token ?? '').split('.');
  if (!payload || !sig) return false;
  const expected = b64u(crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.u === username && data.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

/** Bandingkan string dengan waktu konstan (cegah timing attack). */
function samaAman(a, b) {
  const x = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const y = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(x, y);
}

wsrsRouter.get('/token', async (req, res) => {
  const cfg = await getIntegrasi('BPJS_ANTREAN');
  if (!cfg.aktif || !cfg.konfigurasi.ws_username || !cfg.rahasia.ws_password) return gagal(res, 'Layanan WS RS belum diaktifkan');
  const u = req.get('x-username');
  const p = req.get('x-password');
  const valid = samaAman(u, cfg.konfigurasi.ws_username) & samaAman(p, cfg.rahasia.ws_password); // & agar keduanya selalu dievaluasi
  if (!valid) return gagal(res, 'Username atau Password Tidak Sesuai');
  return kirim(res, 200, 'Ok', { token: buatToken(u) });
});

/** Semua endpoint selain /token wajib token valid. */
wsrsRouter.use(async (req, res, next) => {
  const cfg = await getIntegrasi('BPJS_ANTREAN');
  if (!cfg.aktif) return gagal(res, 'Layanan WS RS belum diaktifkan');
  const u = req.get('x-username');
  if (!u || !samaAman(u, cfg.konfigurasi.ws_username) || !verifikasiToken(req.get('x-token'), u)) return gagal(res, 'Token Expired / tidak valid');
  next();
});

// ---- Helper -----------------------------------------------------------------
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const JAM = /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/;
const hariDari = (tgl) => {
  const d = new Date(`${tgl}T00:00:00`);
  return hariIso(d);
};

/** Cari poli (unit) & dokter lokal dari kode BPJS + jadwal yang cocok. */
async function cariJadwal({ kodepoli, kodedokter, tanggalperiksa, jampraktek }, conn) {
  // Di dalam transaksi (ambil antrean): pembacaan SEBELUM kunci jadwal juga "locking read" (FOR SHARE).
  // SELECT biasa di sini akan membentuk snapshot REPEATABLE READ sebelum baris jadwal dikunci, sehingga
  // hitungKuota() membaca pemakaian kuota basi dan dua booking bersamaan bisa melampaui kuota JKN.
  const share = conn ? ' FOR SHARE' : '';
  const unit = await queryOne(`SELECT id, nama, prefix_antrean FROM unit WHERE kode_bpjs = ? AND jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL LIMIT 1${share}`, [kodepoli], conn);
  if (!unit) return { error: 'Poli tidak ditemukan' };
  const dokter = await queryOne(`SELECT id, ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE n.kode_bpjs = ? AND n.aktif = 1 AND n.deleted_at IS NULL LIMIT 1${share}`, [String(kodedokter)], conn);
  if (!dokter) return { error: 'Dokter tidak ditemukan' };
  const jadwal = await queryOne(
    `SELECT id, jam_mulai, jam_selesai, kuota, kuota_jkn FROM jadwal_dokter
      WHERE nakes_id = ? AND unit_id = ? AND hari = ? AND aktif = 1
        AND (? = '' OR CONCAT(LEFT(jam_mulai,5),'-',LEFT(jam_selesai,5)) = ?)
      ORDER BY jam_mulai LIMIT 1 ${conn ? 'FOR UPDATE' : ''}`,
    [dokter.id, unit.id, hariDari(tanggalperiksa), jampraktek ?? '', jampraktek ?? ''],
    conn,
  );
  if (!jadwal) return { error: 'Jadwal dokter tidak tersedia pada tanggal / jam tersebut' };
  return { unit, dokter, jadwal, jam: `${String(jadwal.jam_mulai).slice(0, 5)}-${String(jadwal.jam_selesai).slice(0, 5)}` };
}

/** Hitung pemakaian kuota (booking aktif + antrean poli hari H). */
async function hitungKuota(j, tanggal, conn) {
  const b = await queryOne(
    `SELECT SUM(jenis_pasien = 'JKN') AS jkn, SUM(jenis_pasien <> 'JKN') AS non FROM bpjs_booking
      WHERE tanggal_periksa = ? AND unit_id = ? AND nakes_id = ? AND status <> 'BATAL'`,
    [tanggal, j.unit.id, j.dokter.id],
    conn,
  );
  // Pasien loket (bukan booking) pada hari H.
  const w = await queryOne(
    `SELECT SUM(pj.jenis = 'BPJS') AS jkn, SUM(pj.jenis <> 'BPJS' OR pj.jenis IS NULL) AS non
       FROM antrean a LEFT JOIN kunjungan k ON k.id = a.kunjungan_id LEFT JOIN penjamin pj ON pj.id = k.penjamin_id
      WHERE a.tanggal = ? AND a.jenis = 'POLI' AND a.unit_id = ? AND a.nakes_id = ? AND a.status <> 'BATAL' AND a.sumber <> 'MOBILE_JKN'`,
    [tanggal, j.unit.id, j.dokter.id],
    conn,
  );
  const kuotaJkn = j.jadwal.kuota_jkn;
  const kuotaNon = Math.max(0, j.jadwal.kuota - kuotaJkn);
  const pakaiJkn = Number(b?.jkn ?? 0) + Number(w?.jkn ?? 0);
  const pakaiNon = Number(b?.non ?? 0) + Number(w?.non ?? 0);
  return { kuotaJkn, kuotaNon, sisaJkn: Math.max(0, kuotaJkn - pakaiJkn), sisaNon: Math.max(0, kuotaNon - pakaiNon), total: pakaiJkn + pakaiNon };
}

/** Estimasi dilayani: jam mulai praktik + (nomor-1) × 10 menit, dalam epoch ms. */
const estimasi = (tanggal, jam, nomor) => new Date(`${tanggal}T${jam.slice(0, 5)}:00`).getTime() + (nomor - 1) * 10 * 60_000;

function kodeBookingBaru() {
  const t = formatDateCompact().slice(2);
  return `JKN${t}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

// ---- STATUS ANTREAN ----------------------------------------------------------
wsrsRouter.post('/statusantrean', async (req, res) => {
  const b = req.body ?? {};
  if (!b.kodepoli || !b.kodedokter || !TGL.test(b.tanggalperiksa ?? '')) return gagal(res, 'Data tidak lengkap / format tanggal salah');
  if (b.tanggalperiksa < formatDate()) return gagal(res, 'Tanggal periksa tidak berlaku');
  const j = await cariJadwal(b);
  if (j.error) return gagal(res, j.error);
  const kuota = await hitungKuota(j, b.tanggalperiksa);
  const dipanggil = await queryOne(
    "SELECT kode FROM antrean WHERE tanggal = ? AND jenis = 'POLI' AND unit_id = ? AND nakes_id = ? AND status IN ('DIPANGGIL','DILAYANI','SELESAI') ORDER BY dipanggil_at DESC LIMIT 1",
    [b.tanggalperiksa, j.unit.id, j.dokter.id],
  );
  const selesai = await queryOne("SELECT COUNT(*) AS n FROM antrean WHERE tanggal = ? AND jenis = 'POLI' AND unit_id = ? AND nakes_id = ? AND status IN ('SELESAI','DILAYANI')", [b.tanggalperiksa, j.unit.id, j.dokter.id]);
  return kirim(res, 200, 'Ok', {
    namapoli: j.unit.nama,
    namadokter: j.dokter.nama,
    totalantrean: kuota.total,
    sisaantrean: Math.max(0, kuota.total - selesai.n),
    antreanpanggil: dipanggil?.kode ?? '-',
    sisakuotajkn: kuota.sisaJkn,
    kuotajkn: kuota.kuotaJkn,
    sisakuotanonjkn: kuota.sisaNon,
    kuotanonjkn: kuota.kuotaNon,
    keterangan: '',
  });
});

// ---- AMBIL ANTREAN -----------------------------------------------------------
wsrsRouter.post('/ambilantrean', async (req, res) => {
  const b = req.body ?? {};
  if (!TGL.test(b.tanggalperiksa ?? '')) return gagal(res, 'Format Tanggal Tidak Sesuai, format yang benar adalah yyyy-mm-dd');
  if (b.tanggalperiksa < formatDate()) return gagal(res, 'Tanggal Periksa Tidak Berlaku');
  const maks = formatDate(new Date(Date.now() + 90 * 86_400_000)); // zona waktu RS, bukan UTC
  if (b.tanggalperiksa > maks) return gagal(res, 'Tanggal periksa maksimal 90 hari ke depan');
  if (b.nomorkartu && !/^\d{13}$/.test(b.nomorkartu)) return gagal(res, 'Format Nomor Kartu Tidak Sesuai');
  if (b.nik && !/^\d{16}$/.test(b.nik)) return gagal(res, 'Format NIK Tidak Sesuai');
  if (b.jampraktek && !JAM.test(b.jampraktek)) return gagal(res, 'Format jam praktik HH:mm-HH:mm');
  const jenisKunjungan = Number(b.jeniskunjungan);
  if (![1, 2, 3, 4].includes(jenisKunjungan)) return gagal(res, 'Jenis kunjungan tidak valid (1-4)');

  // Pasien: cari berdasarkan No. kartu, lalu NIK, lalu No. RM.
  const pasien = await queryOne(
    `SELECT id, no_rm, nama FROM pasien WHERE deleted_at IS NULL AND is_meninggal = 0 AND
       ((? <> '' AND no_bpjs = ?) OR (? <> '' AND nik = ?) OR (? <> '' AND no_rm = ?)) LIMIT 1`,
    [b.nomorkartu ?? '', b.nomorkartu ?? '', b.nik ?? '', b.nik ?? '', b.norm ?? '', b.norm ?? ''],
  );
  if (!pasien) return kirim(res, 202, 'Data pasien ini tidak ditemukan, silahkan Melakukan Registrasi Pasien Baru');

  try {
    const hasil = await transaction(async (conn) => {
      const j = await cariJadwal(b, conn);
      if (j.error) return { error: j.error };
      const dobel = await queryOne(
        "SELECT kode_booking FROM bpjs_booking WHERE pasien_id = ? AND tanggal_periksa = ? AND unit_id = ? AND status <> 'BATAL' LIMIT 1",
        [pasien.id, b.tanggalperiksa, j.unit.id],
        conn,
      );
      if (dobel) return { error: 'Nomor Antrean Hanya Dapat Diambil 1 Kali Pada Tanggal Yang Sama' };
      const kuota = await hitungKuota(j, b.tanggalperiksa, conn);
      if (kuota.sisaJkn <= 0) return { error: 'Kuota JKN untuk jadwal ini sudah penuh' };

      // Nomor dari penghitung yang sama dengan antrean poli hari H → tidak bentrok.
      const nomor = await nextNumber(conn, `ANTREAN-POLI-${j.unit.id}-${b.tanggalperiksa.replaceAll('-', '')}`);
      const kode = `${(j.unit.prefix_antrean || 'P').toUpperCase()}-${String(nomor).padStart(3, '0')}`;
      const kodeBooking = kodeBookingBaru();
      const est = estimasi(b.tanggalperiksa, j.jam, nomor);
      // Pasien yang belum pernah berkunjung (mis. baru didaftarkan lewat /pasienbaru) → alur admisi
      // (task 1–2) saat check-in, bukan kunjungan otomatis dengan data rekam medis yang belum lengkap.
      const pernah = await queryOne('SELECT 1 AS ada FROM kunjungan WHERE pasien_id = ? LIMIT 1', [pasien.id], conn);
      await query(
        `INSERT INTO bpjs_booking (kode_booking, sumber, tanggal_periksa, unit_id, nakes_id, jadwal_id, jam_praktek, pasien_id, nomor_kartu, nik, no_hp,
                                   jenis_pasien, jenis_kunjungan, nomor_referensi, nomor, nomor_antrean, estimasi_dilayani, pasien_baru)
         VALUES (?, 'MOBILE_JKN', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'JKN', ?, ?, ?, ?, ?, ?)`,
        [kodeBooking, b.tanggalperiksa, j.unit.id, j.dokter.id, j.jadwal.id, j.jam, pasien.id, b.nomorkartu || null, b.nik || null,
          // No. HP disimpan E.164 (standar data); nilai tak dikenali dipertahankan apa adanya.
          b.nohp ? (normalTelepon(b.nohp) ?? String(b.nohp).slice(0, 20)) : null,
          jenisKunjungan, b.nomorreferensi ? String(b.nomorreferensi).slice(0, 40) : null, nomor, kode, est, pernah ? 0 : 1],
        conn,
      );
      return {
        nomorantrean: kode,
        angkaantrean: nomor,
        kodebooking: kodeBooking,
        norm: pasien.no_rm,
        namapoli: j.unit.nama,
        namadokter: j.dokter.nama,
        estimasidilayani: est,
        sisakuotajkn: kuota.sisaJkn - 1,
        kuotajkn: kuota.kuotaJkn,
        sisakuotanonjkn: kuota.sisaNon,
        kuotanonjkn: kuota.kuotaNon,
        keterangan: 'Peserta harap 60 menit lebih awal guna pencatatan administrasi.',
      };
    });
    if (hasil.error) return gagal(res, hasil.error);
    return kirim(res, 200, 'Ok', hasil);
  } catch (err) {
    console.error('[ws-rs] ambilantrean:', err.message);
    return gagal(res, 'Gagal mengambil antrean, silakan coba lagi');
  }
});

// ---- SISA ANTREAN ------------------------------------------------------------
wsrsRouter.post('/sisaantrean', async (req, res) => {
  const bk = await queryOne(
    `SELECT bk.*, u.nama AS namapoli, ${NAMA_NAKES_SQL('n')} AS namadokter FROM bpjs_booking bk
       JOIN unit u ON u.id = bk.unit_id JOIN nakes n ON n.id = bk.nakes_id WHERE bk.kode_booking = ?`,
    [String(req.body?.kodebooking ?? '')],
  );
  if (!bk) return gagal(res, 'Antrean Tidak Ditemukan');
  if (bk.status === 'BATAL') return gagal(res, 'Antrean sudah dibatalkan');
  const s = await queryOne(
    `SELECT SUM(nomor < ? AND status IN ('MENUNGGU','DIPANGGIL')) AS sisa,
            (SELECT kode FROM antrean x WHERE x.tanggal = ? AND x.jenis='POLI' AND x.unit_id = ? AND x.nakes_id = ? AND x.status IN ('DIPANGGIL','DILAYANI','SELESAI') ORDER BY x.dipanggil_at DESC LIMIT 1) AS panggil
       FROM antrean WHERE tanggal = ? AND jenis = 'POLI' AND unit_id = ? AND nakes_id = ?`,
    [bk.nomor, bk.tanggal_periksa, bk.unit_id, bk.nakes_id, bk.tanggal_periksa, bk.unit_id, bk.nakes_id],
  );
  // Booking yang belum check-in juga dihitung sebagai antrean di depan.
  const belum = await queryOne("SELECT COUNT(*) AS n FROM bpjs_booking WHERE tanggal_periksa = ? AND unit_id = ? AND nakes_id = ? AND status = 'BOOKING' AND nomor < ?", [bk.tanggal_periksa, bk.unit_id, bk.nakes_id, bk.nomor]);
  const sisa = Number(s?.sisa ?? 0) + Number(belum.n);
  return kirim(res, 200, 'Ok', {
    nomorantrean: bk.nomor_antrean,
    namapoli: bk.namapoli,
    namadokter: bk.namadokter,
    sisaantrean: sisa,
    antreanpanggil: s?.panggil ?? '-',
    waktutunggu: sisa * 10 * 60, // detik
    keterangan: '',
  });
});

// ---- BATAL ANTREAN -----------------------------------------------------------
wsrsRouter.post('/batalantrean', async (req, res) => {
  const kode = String(req.body?.kodebooking ?? '');
  const ket = String(req.body?.keterangan ?? 'Dibatalkan peserta').slice(0, 255);
  const out = await transaction(async (conn) => {
    const bk = await queryOne('SELECT * FROM bpjs_booking WHERE kode_booking = ? FOR UPDATE', [kode], conn);
    if (!bk) return { error: 'Antrean Tidak Ditemukan' };
    if (bk.status === 'BATAL') return { error: 'Antrean Tidak Ditemukan atau Sudah Dibatalkan' };
    if (bk.status !== 'BOOKING') return { error: 'Pasien Sudah Dilayani, Antrean Tidak Dapat Dibatalkan' };
    await query("UPDATE bpjs_booking SET status = 'BATAL', keterangan_batal = ? WHERE id = ?", [ket, bk.id], conn);
    return { ok: true };
  });
  if (out.error) return gagal(res, out.error);
  return kirim(res, 200, 'Ok');
});

// ---- CHECK-IN ----------------------------------------------------------------
/**
 * Check-in booking Mobile JKN. Dipakai oleh WS RS (dipanggil server BPJS) DAN
 * anjungan RS (pasien memindai kode booking) — satu logika, hasil identik.
 * @returns {Promise<{ error: string } | { ok: true, antrean: object|null, kunjunganId: number|null }>}
 */
export async function checkinBookingJkn(kode, waktuMs = Date.now()) {
  let hasil;
  try {
    hasil = await transaction(async (conn) => {
      const bk = await queryOne('SELECT * FROM bpjs_booking WHERE kode_booking = ? FOR UPDATE', [kode], conn);
      if (!bk) return { error: 'Antrean Tidak Ditemukan' };
      if (bk.status === 'BATAL') return { error: 'Antrean sudah dibatalkan' };
      if (bk.status !== 'BOOKING') return { error: 'Pasien sudah check-in' };
      if (bk.tanggal_periksa !== formatDate()) return { error: 'Check-in hanya dapat dilakukan pada tanggal periksa' };

      const r = await query(
        `INSERT INTO antrean (tanggal, jenis, unit_id, nakes_id, nomor, kode, sumber, kode_booking, pasien_id, status, created_at)
         VALUES (?, 'POLI', ?, ?, ?, ?, 'MOBILE_JKN', ?, ?, 'MENUNGGU', ?)`,
        [bk.tanggal_periksa, bk.unit_id, bk.nakes_id, bk.nomor, bk.nomor_antrean, bk.kode_booking, bk.pasien_id, formatDateTime(new Date(waktuMs))],
        conn,
      );
      await query("UPDATE bpjs_booking SET status = 'CHECKIN', checkin_at = ?, antrean_id = ? WHERE id = ?", [formatDateTime(new Date(waktuMs)), r.insertId, bk.id], conn);
      // Pasien baru menunggu admisi (task 1). Pasien lama langsung ke poli (task 3 dicatat saat kunjungan dibuat).
      if (bk.pasien_baru || !bk.pasien_id) await catatWaktu(conn, { antreanId: r.insertId, taskId: 1, waktu: new Date(waktuMs) });
      return { bk, antreanId: r.insertId };
    });
  } catch (err) {
    console.error('[ws-rs] checkin:', err.message);
    return { error: 'Check-in gagal, silakan ke loket pendaftaran' };
  }
  if (hasil.error) return hasil;

  // Pasien lama: daftarkan kunjungan RJ otomatis (penjamin BPJS) agar langsung masuk antrean poli.
  const { bk, antreanId } = hasil;
  let kunjunganId = null;
  if (bk.pasien_id && !bk.pasien_baru) {
    try {
      const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
      const caraMasuk = { 1: 'RUJUKAN_FKTP', 2: 'RUJUKAN_INTERNAL', 3: 'KONTROL', 4: 'RUJUKAN_FKRTL' }[bk.jenis_kunjungan] ?? 'RUJUKAN_FKTP';
      const k = await kunjunganService.daftar(
        {
          pasien_id: bk.pasien_id, jenis: 'RJ', unit_id: bk.unit_id, dokter_id: bk.nakes_id, penjamin_id: pj?.id,
          cara_masuk: caraMasuk, no_rujukan: bk.nomor_referensi, no_kartu: bk.nomor_kartu, antrean_id: antreanId,
          is_prioritas: false, abaikan_kuota: true, catatan: `Check-in Mobile JKN ${bk.kode_booking}`,
        },
        { id: null, nama: 'Mobile JKN', izin: [] },
      );
      await query('UPDATE bpjs_booking SET kunjungan_id = ? WHERE id = ?', [k.id, bk.id]);
      kunjunganId = k.id;
    } catch (err) {
      // Tetap sukses check-in; petugas loket menyelesaikan pendaftaran manual.
      console.error('[ws-rs] daftar otomatis gagal:', err.message);
    }
  }
  const antrean = await getAntrean(antreanId);
  broadcast(antrean);
  return { ok: true, antrean, kunjunganId, pasienBaru: Boolean(bk.pasien_baru || !bk.pasien_id) };
}

wsrsRouter.post('/checkin', async (req, res) => {
  const r = await checkinBookingJkn(String(req.body?.kodebooking ?? ''), Number(req.body?.waktu) || Date.now());
  if (r.error) return gagal(res, r.error);
  return kirim(res, 200, 'Ok');
});

// ---- PASIEN BARU -------------------------------------------------------------
wsrsRouter.post('/pasienbaru', async (req, res) => {
  const b = req.body ?? {};
  if (!/^\d{13}$/.test(b.nomorkartu ?? '')) return gagal(res, 'Format Nomor Kartu Tidak Sesuai');
  if (!/^\d{16}$/.test(b.nik ?? '')) return gagal(res, 'Format NIK Tidak Sesuai');
  if (!b.nama || !TGL.test(b.tanggallahir ?? '')) return gagal(res, 'Nama & tanggal lahir wajib diisi (yyyy-mm-dd)');
  if (!['L', 'P'].includes(b.jeniskelamin)) return gagal(res, 'Jenis kelamin harus L / P');
  const ada = await queryOne('SELECT no_rm FROM pasien WHERE (nik = ? OR no_bpjs = ?) AND deleted_at IS NULL LIMIT 1', [b.nik, b.nomorkartu]);
  if (ada) return gagal(res, `Data Peserta Sudah Pernah Dientrikan (No. RM ${ada.no_rm})`);
  try {
    const kel = b.kodekel ? await queryOne('SELECT kode FROM wilayah WHERE kode = ? AND level = 4', [String(b.kodekel)]) : null;
    // Validasi & normalisasi SAMA dengan form Data Pasien (pasienSchema): struktur NIK, nama, tanggal lahir.
    // HP/RT/RW yang tidak dikenali dikosongkan (dilengkapi petugas admisi), bukan disimpan mentah.
    const parsed = pasienSchema.safeParse({
      nik: b.nik, no_bpjs: b.nomorkartu, nama: String(b.nama), jenis_kelamin: b.jeniskelamin, tanggal_lahir: b.tanggallahir,
      no_hp: b.nohp ? normalTelepon(b.nohp) : null, alamat: b.alamat ? String(b.alamat).slice(0, 255) : null,
      rt: b.rt ? normalRtRw(b.rt) : null, rw: b.rw ? normalRtRw(b.rw) : null, kelurahan_kode: kel?.kode ?? null,
      kewarganegaraan: 'Indonesia', catatan: 'Didaftarkan via Mobile JKN',
    });
    if (!parsed.success) {
      const isu = parsed.error.issues[0];
      return gagal(res, isu?.path?.[0] === 'nik' ? 'Format NIK Tidak Sesuai' : `Data ${isu?.path?.join('.') || 'pasien'} tidak sesuai: ${isu?.message ?? 'periksa kembali'}`);
    }
    const { no_rm: noRm } = await pasienService.create(parsed.data, null);
    // Tandai booking pasien ini (bila ada) sebagai pasien baru agar alur admisi dipakai.
    return kirim(res, 200, 'Harap datang ke admisi untuk melengkapi data rekam medis', { norm: noRm });
  } catch (err) {
    // Pesan validasi (AppError) diteruskan; galat internal (SQL dsb.) tidak dibocorkan ke pihak luar.
    if (!(err instanceof AppError)) console.error('[ws-rs] pasienbaru:', err.message);
    return gagal(res, err instanceof AppError ? `Pendaftaran pasien gagal: ${err.message}` : 'Pendaftaran pasien gagal, silakan daftar di loket RS');
  }
});

// ---- ANTREAN FARMASI (katalog Antrean RS: "Ambil/Status Antrean Farmasi") ---------
/**
 * Antrean farmasi dibuat otomatis saat dokter mengirim resep (modul farmasi).
 * Mobile JKN hanya menanyakan nomor & status berdasarkan kode booking poli.
 */
async function resepDariKodeBooking(kodeBooking) {
  return queryOne(
    `SELECT r.id, r.status, r.depo_id, r.antrean_id, fa.kode AS nomor_farmasi, fa.nomor AS angka_farmasi, fa.tanggal AS tanggal_farmasi,
            (SELECT COUNT(*) FROM resep_item ri WHERE ri.resep_id = r.id AND ri.racikan_grup IS NOT NULL) AS n_racik
       FROM antrean ap
       JOIN resep r ON r.kunjungan_id = ap.kunjungan_id AND r.status <> 'BATAL'
       LEFT JOIN antrean fa ON fa.id = r.antrean_id
      WHERE ap.kode_booking = ? AND ap.jenis = 'POLI'
      ORDER BY r.id DESC LIMIT 1`,
    [String(kodeBooking ?? '')],
  );
}

wsrsRouter.post('/ambilantreanfarmasi', async (req, res) => {
  const kode = String(req.body?.kodebooking ?? '');
  if (!kode) return gagal(res, 'Kode booking wajib diisi');
  const r = await resepDariKodeBooking(kode);
  if (!r) return gagal(res, 'Resep untuk kode booking ini belum ada / antrean tidak ditemukan');
  if (!r.nomor_farmasi) return gagal(res, 'Antrean farmasi belum tersedia, silakan ke loket farmasi');
  return kirim(res, 200, 'Ok', { jenisresep: Number(r.n_racik) > 0 ? 'Racikan' : 'Non racikan', nomorantrean: r.angka_farmasi, keterangan: `Nomor antrean farmasi ${r.nomor_farmasi}` });
});

wsrsRouter.post('/statusantreanfarmasi', async (req, res) => {
  const kode = String(req.body?.kodebooking ?? '');
  if (!kode) return gagal(res, 'Kode booking wajib diisi');
  const r = await resepDariKodeBooking(kode);
  if (!r || !r.nomor_farmasi) return gagal(res, 'Antrean farmasi tidak ditemukan');
  const s = await queryOne(
    `SELECT COUNT(*) AS total, SUM(status IN ('MENUNGGU','DIPANGGIL') AND nomor < ?) AS sisa,
            (SELECT x.kode FROM antrean x WHERE x.tanggal = ? AND x.jenis = 'FARMASI' AND x.unit_id = ? AND x.status IN ('DIPANGGIL','DILAYANI','SELESAI') ORDER BY x.dipanggil_at DESC LIMIT 1) AS panggil
       FROM antrean WHERE tanggal = ? AND jenis = 'FARMASI' AND unit_id = ? AND status <> 'BATAL'`,
    [r.angka_farmasi, r.tanggal_farmasi, r.depo_id, r.tanggal_farmasi, r.depo_id],
  );
  return kirim(res, 200, 'Ok', {
    jenisresep: Number(r.n_racik) > 0 ? 'Racikan' : 'Non racikan',
    totalantrean: Number(s?.total ?? 0),
    sisaantrean: Number(s?.sisa ?? 0),
    antreanpanggil: s?.panggil ?? '-',
    keterangan: r.status === 'DISERAHKAN' ? 'Obat sudah diserahkan' : r.status === 'DISIAPKAN' ? 'Obat siap diambil' : '',
  });
});

// ---- JADWAL OPERASI ----------------------------------------------------------
/** Tabel jadwal_operasi dibuat modul Kamar Operasi; jika belum ada → daftar kosong. */
async function jadwalOperasi(where, params) {
  try {
    return await query(
      `SELECT jo.kode_booking AS kodebooking, jo.tanggal AS tanggaloperasi, jo.jenis_tindakan AS jenistindakan,
              u.kode_bpjs AS kodepoli, u.nama AS namapoli, IF(jo.status = 'SELESAI', 1, 0) AS terlaksana,
              p.no_bpjs AS nopeserta, UNIX_TIMESTAMP(jo.updated_at) * 1000 AS lastupdate
         FROM jadwal_operasi jo JOIN kunjungan k ON k.id = jo.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
         LEFT JOIN unit u ON u.id = jo.unit_asal_id
        WHERE ${where} ORDER BY jo.tanggal LIMIT 500`,
      params,
    );
  } catch {
    return [];
  }
}

wsrsRouter.post('/jadwaloperasirs', async (req, res) => {
  const { tanggalawal: a, tanggalakhir: z } = req.body ?? {};
  if (!TGL.test(a ?? '') || !TGL.test(z ?? '')) return gagal(res, 'Format Tanggal Tidak Sesuai, format yang benar adalah yyyy-mm-dd');
  if (a > z) return gagal(res, 'Tanggal Akhir Tidak Boleh Lebih Kecil dari Tanggal Awal');
  return kirim(res, 200, 'Ok', { list: await jadwalOperasi('jo.tanggal BETWEEN ? AND ?', [a, z]) });
});

wsrsRouter.post('/jadwaloperasipasien', async (req, res) => {
  const no = String(req.body?.nopeserta ?? '');
  if (!/^\d{13}$/.test(no)) return gagal(res, 'Format Nomor Kartu Tidak Sesuai');
  const list = (await jadwalOperasi('p.no_bpjs = ? AND jo.tanggal >= CURDATE()', [no])).map(({ nopeserta: _n, lastupdate: _l, ...r }) => r);
  return kirim(res, 200, 'Ok', { list });
});
