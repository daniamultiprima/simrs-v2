/**
 * PEMBACA KTP-el (agen lokal) & QR IKD → isian form pasien — N3-12, migrasi 746.
 *
 *   GET  /dukcapil/klien              konfigurasi aman untuk browser (tanpa rahasia)
 *   POST /dukcapil/identitas/ektp     { data, waktu, verifikasi_chip, tanda_tangan, perangkat }
 *   POST /dukcapil/identitas/ikd      { qr }
 * Hasil: { data (field form pasien), wilayah (nama), peringatan[], terverifikasi, … }. Server TIDAK
 * menyimpan data balikan — hanya jejak (HMAC NIK, sumber, nama field yang terisi) di dukcapil_baca_identitas.
 *
 * PROTOKOL AGEN PEMBACA KTP-el "simrs-ektp/1" (ASUMSI — rancangan SIMRS, bukan standar Dukcapil):
 *   Agen = layanan kecil di PC loket yang mengendalikan pembaca KTP-el ber-SAM (kunci SAM dari
 *   Dukcapil). Browser membuka WebSocket ke `agen_url` (konfigurasi EKTP_PEMBACA). Pesan JSON teks:
 *     agen → browser  { "tipe":"halo", "protokol":"simrs-ektp/1", "perangkat":"<nama>", "sam":true|false }
 *     browser → agen  { "tipe":"baca", "id":"<id unik>" }
 *     agen → browser  { "tipe":"status", "id", "pesan":"Tempelkan KTP-el …" }          (0..n kali)
 *     agen → browser  { "tipe":"hasil", "id", "waktu":<epoch ms>, "verifikasi_chip":true|false,
 *                       "data":{ "nik","nama","tempat_lahir","tanggal_lahir","jenis_kelamin","golongan_darah",
 *                                "alamat","rt","rw","kelurahan","kecamatan","kabupaten","provinsi","agama",
 *                                "status_perkawinan","pekerjaan","kewarganegaraan" },
 *                       "tanda_tangan":"<hex HMAC-SHA256(kunci_agen, waktu + '.' + (verifikasi_chip?1:0) + '.' + JSON kanonik data)>" }
 *     agen → browser  { "tipe":"galat", "id", "kode":"KARTU_TIDAK_ADA|SAM_TIDAK_ADA|BACA_GAGAL|SIBUK", "pesan" }
 *   Agen TIDAK mengirim foto & sidik jari dari chip (tidak diperlukan untuk pendaftaran — minimisasi data).
 *   Agen wajib menolak Origin selain URL SIMRS. Tanda tangan HMAC (bila `kunci_agen` diisi) mencegah
 *   data karangan yang dikirim langsung dari browser; `waktu` dibatasi ±2 menit.
 *   Agen tiruan untuk uji: scripts/mock-integrasi/g2-ektp-agen-tiruan.js.
 */
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, ValidationError } from '../../core/errors.js';
import { getIntegrasi, logIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { KODE_EKTP, KODE_IKD, KODE_WAJAH, agenUrlSah, ambil, angkaCfg, autentikasi, hashNik, urlLayanan } from './konfigurasi.js';
import { aturanWajah } from './wajah.js';
import { kanonik, keFormPasien, lengkapiDariDb, periksaTandaTangan, uraiQrIkd } from './identitas.js';

export const identitasRouter = Router();

const batas = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `dukcapil-identitas:${req.user?.id ?? 'anon'}`,
  handler: (_req, _res, next) => next(new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak pembacaan identitas — tunggu sebentar')),
});

/** Konfigurasi aman untuk browser (tidak ada rahasia & tidak ada URL layanan Dukcapil). */
identitasRouter.get('/klien', requirePermission('pasien.lihat', 'pasien.tambah', 'pendaftaran.tambah', 'dukcapil.wajah', 'dukcapil.identitas'), async (_req, res) => {
  const [w, e, i] = await Promise.all([getIntegrasi(KODE_WAJAH), getIntegrasi(KODE_EKTP), getIntegrasi(KODE_IKD)]);
  const aw = aturanWajah(w);
  const agen = agenUrlSah(e.konfigurasi?.agen_url);
  return ok(res, {
    wajah: { aktif: w.aktif, ambang: aw.ambang, simpan_foto_diizinkan: aw.simpanFoto, retensi_hari: aw.retensiHari, maks_kb: aw.maksKb },
    ektp: {
      aktif: e.aktif && Boolean(agen),
      agen_url: e.aktif ? agen : null,
      batas_waktu_detik: Math.round(angkaCfg(e.konfigurasi?.batas_waktu_detik, 30, 5, 120)),
      pesan: e.aktif && !agen ? 'URL agen pembaca tidak sah (ws:// hanya 127.0.0.1/localhost, selain itu wss://)' : null,
    },
    ikd: { aktif: i.aktif, mode: String(i.konfigurasi?.mode_ikd || 'LOKAL').toUpperCase() === 'LAYANAN' ? 'LAYANAN' : 'LOKAL' },
  });
});

async function catat(req, { sumber, metode, hasil, nik, verifikasiChip = null, ttdValid = null, perangkat = null, fieldTerisi = null, pesan = null }) {
  await query(
    `INSERT INTO dukcapil_baca_identitas (sumber, metode, hasil, nik_hash, verifikasi_chip, tanda_tangan_valid, perangkat, field_terisi, pesan, pengguna_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [sumber, metode, hasil, nik ? hashNik(nik) : null, verifikasiChip == null ? null : verifikasiChip ? 1 : 0, ttdValid == null ? null : ttdValid ? 1 : 0,
      perangkat, fieldTerisi ? JSON.stringify(fieldTerisi) : null, pesan ? String(pesan).slice(0, 200) : null, req.user.id],
  );
}

/** Kanonik → hasil form; lempar 422 bila NIK tidak sah. */
async function keHasil(req, k, jejak) {
  const dasar = keFormPasien(k);
  if (dasar.galat.nik) {
    await catat(req, { ...jejak, hasil: 'DITOLAK', nik: null, pesan: dasar.galat.nik });
    throw ValidationError({ nik: dasar.galat.nik });
  }
  const hasil = await lengkapiDariDb(dasar);
  const terisi = Object.keys(hasil.data);
  await catat(req, { ...jejak, hasil: 'BERHASIL', nik: hasil.data.nik, fieldTerisi: terisi });
  await audit(req, { aksi: 'READ', entitas: 'dukcapil_identitas', data: { sumber: jejak.sumber, metode: jejak.metode, field_terisi: terisi } });
  return { data: hasil.data, wilayah: hasil.wilayah, peringatan: hasil.peringatan };
}

// -----------------------------------------------------------------------------
// e-KTP
// -----------------------------------------------------------------------------
const nilaiData = z.union([z.string().max(255), z.number(), z.boolean(), z.null()]);
const ektpSchema = z.object({
  data: z.record(z.string().max(40), nilaiData).refine((o) => Object.keys(o).length <= 60, 'Terlalu banyak field'),
  waktu: zx.optNum(z.number().int().positive()),
  verifikasi_chip: zx.bool().default(false),
  tanda_tangan: zx.optStr(128),
  perangkat: zx.optStr(80),
});

identitasRouter.post('/identitas/ektp', requirePermission('dukcapil.identitas'), batas, validate({ body: ektpSchema }), async (req, res) => {
  const cfg = await requireIntegrasi(KODE_EKTP);
  const b = req.body;
  const jejak = { sumber: 'EKTP', metode: 'AGEN_LOKAL', verifikasiChip: b.verifikasi_chip, perangkat: b.perangkat ?? null };
  const kunciAgen = cfg.rahasia?.kunci_agen;
  let ttdValid = null;
  if (kunciAgen) {
    const galat = periksaTandaTangan(kunciAgen, { waktu: b.waktu, verifikasi_chip: b.verifikasi_chip, data: b.data, tanda_tangan: b.tanda_tangan });
    ttdValid = !galat;
    if (galat) {
      await catat(req, { ...jejak, hasil: 'DITOLAK', nik: null, ttdValid, pesan: galat });
      throw ValidationError({ tanda_tangan: galat });
    }
  }
  const wajibChip = cfg.konfigurasi?.wajib_verifikasi_chip === true || cfg.konfigurasi?.wajib_verifikasi_chip === 'true';
  if (wajibChip && b.verifikasi_chip !== true) {
    await catat(req, { ...jejak, hasil: 'DITOLAK', nik: null, ttdValid, pesan: 'Data chip tidak diautentikasi SAM' });
    throw ValidationError({ verifikasi_chip: 'Data kartu tidak diautentikasi SAM oleh agen pembaca — periksa SAM/perangkat' });
  }
  const hasil = await keHasil(req, kanonik(b.data), { ...jejak, ttdValid });
  return ok(res, { ...hasil, sumber: 'EKTP', verifikasi_chip: b.verifikasi_chip, tanda_tangan_valid: ttdValid, terverifikasi: Boolean(b.verifikasi_chip && ttdValid) });
});

// -----------------------------------------------------------------------------
// QR IKD
// -----------------------------------------------------------------------------
async function panggilLayananIkd(cfg, qr, penggunaId) {
  const k = cfg.konfigurasi ?? {};
  const url = urlLayanan(cfg, 'path_verifikasi', 'Verifikasi QR IKD');
  await assertUrlAman(url, { label: 'Verifikasi QR IKD', mode: cfg.mode, izinkanPrivat: true });
  const { headers, body: kred } = autentikasi(cfg);
  const mulai = Date.now();
  let r;
  let json = null;
  try {
    r = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...kred, [k.field_qr || 'qr']: qr }), signal: AbortSignal.timeout(angkaCfg(k.batas_waktu_detik, 15, 3, 60) * 1000), redirect: 'error' });
    const teks = await r.text();
    try {
      json = teks && teks.length < 500_000 ? JSON.parse(teks) : null;
    } catch {
      json = null;
    }
  } catch (err) {
    await logIntegrasi({ kode: KODE_IKD, method: 'POST', endpoint: k.path_verifikasi, statusHttp: 0, kodeRespon: 'GAGAL', pesan: err.message, durasiMs: Date.now() - mulai, penggunaId });
    throw new AppError(502, 'IKD_TIDAK_TERHUBUNG', 'Layanan verifikasi IKD tidak dapat dihubungi');
  }
  const data = ambil(json, k.resp_data || 'data');
  const isi = Array.isArray(data) ? data[0] : data;
  const sah = r.ok && isi && typeof isi === 'object';
  await logIntegrasi({ kode: KODE_IKD, method: 'POST', endpoint: k.path_verifikasi, statusHttp: r.status, kodeRespon: sah ? 'OK' : 'GAGAL', pesan: sah ? 'Data diterima' : 'Tanpa data', durasiMs: Date.now() - mulai, request: { qr_panjang: qr.length }, penggunaId });
  if (!sah) {
    const galat = ambil(json, k.resp_galat || 'message');
    const pesan = typeof galat === 'string' ? galat.replace(/\s+/g, ' ').slice(0, 160) : `HTTP ${r.status}`;
    throw new AppError(r.ok || r.status < 500 ? 422 : 502, 'IKD_DITOLAK', `QR IKD tidak dapat diverifikasi: ${pesan}`);
  }
  return kanonik(isi);
}

identitasRouter.post('/identitas/ikd', requirePermission('dukcapil.identitas'), batas, validate({ body: z.object({ qr: zx.str(4096, 'Isi QR wajib diisi') }) }), async (req, res) => {
  const cfg = await requireIntegrasi(KODE_IKD);
  const layanan = String(cfg.konfigurasi?.mode_ikd || 'LOKAL').toUpperCase() === 'LAYANAN';
  if (layanan) {
    const k = await panggilLayananIkd(cfg, req.body.qr, req.user.id).catch(async (e) => {
      await catat(req, { sumber: 'IKD', metode: 'QR_LAYANAN', hasil: 'GAGAL', nik: null, pesan: e.message });
      throw e;
    });
    const hasil = await keHasil(req, k, { sumber: 'IKD', metode: 'QR_LAYANAN' });
    return ok(res, { ...hasil, sumber: 'IKD', terverifikasi: true });
  }
  const u = uraiQrIkd(req.body.qr);
  if (u.jenis !== 'DATA') {
    const pesan = u.jenis === 'TOKEN' ? 'QR IKD berupa token terenkripsi — hanya bisa dibuka layanan verifikasi Dukcapil (mode LAYANAN). Isi data manual atau aktifkan mode LAYANAN.' : u.pesan;
    await catat(req, { sumber: 'IKD', metode: 'QR_LOKAL', hasil: 'DITOLAK', nik: null, pesan });
    throw ValidationError({ qr: pesan });
  }
  const hasil = await keHasil(req, u.kanonik, { sumber: 'IKD', metode: 'QR_LOKAL' });
  return ok(res, { ...hasil, sumber: 'IKD', terverifikasi: false });
});
