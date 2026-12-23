/**
 * VERIFIKASI WAJAH KE DUKCAPIL (biometrik) — N3-12, migrasi 746.
 *
 *   POST   /dukcapil/wajah/verifikasi           { pasien_id | nik, foto, persetujuan, persetujuan_oleh, … }
 *   GET    /dukcapil/wajah/riwayat/:pasienId    riwayat verifikasi (tanpa foto)
 *   GET    /dukcapil/wajah/:id/foto             foto tersimpan (hanya bila penyimpanan diaktifkan) — dukcapil.kelola
 *   DELETE /dukcapil/wajah/:id/foto { alasan }  hapus foto sebelum masa retensi — dukcapil.kelola
 *
 * PRIVASI (UU 27/2022 PDP — data biometrik = data pribadi spesifik):
 *  - Wajib persetujuan pasien/wali (dicatat siapa yang menyetujui).
 *  - Foto hanya diteruskan ke layanan Dukcapil lalu DIBUANG dari memori. Yang disimpan: skor, hasil,
 *    ambang, HMAC foto, ukuran, petugas, waktu. Log integrasi tanpa foto & tanpa NIK.
 *  - Foto disimpan HANYA bila konfigurasi `simpan_foto` aktif DAN petugas mengisi dasar pemrosesan
 *    (≥ 10 karakter) DAN verifikasi menghasilkan skor (COCOK/TIDAK_COCOK). Berkas berada di folder
 *    privat (core/files.js, entitas lampiran `dukcapil_wajah` — TIDAK terdaftar di modul lampiran
 *    umum sehingga hanya bisa dibuka lewat endpoint ini) dan dihapus otomatis saat retensi habis.
 * Kontrak layanan & asumsi: lihat konfigurasi.js.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { logIntegrasi, requireIntegrasi } from '../../core/integrasi.js';
import { assertUrlAman } from '../../core/url-guard.js';
import { storeFile, streamFile, validMagic } from '../../core/files.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { env } from '../../config/env.js';
import { formatDate } from '../../utils/date.js';
import { KODE_WAJAH, ambil, angkaCfg, autentikasi, hashFoto, hashNik, urlLayanan } from './konfigurasi.js';

const ENTITAS_FOTO = 'dukcapil_wajah';
const PRIVATE_DIR = path.resolve(env.UPLOAD_DIR, 'private');

/** Konfigurasi verifikasi wajah yang sudah dibatasi nilainya. */
export function aturanWajah(cfg) {
  const k = cfg.konfigurasi ?? {};
  return {
    ambang: angkaCfg(k.ambang_skor, 80, 0, 100),
    skorMaks: [1, 10, 100].includes(Number(k.skor_maks)) ? Number(k.skor_maks) : 100,
    maksKb: angkaCfg(k.maks_kb, 1024, 50, 2048),
    simpanFoto: k.simpan_foto === true || k.simpan_foto === 'true' || k.simpan_foto === 1,
    retensiHari: Math.round(angkaCfg(k.retensi_hari, 30, 1, 365)),
    batasMs: angkaCfg(k.batas_waktu_detik, 20, 3, 120) * 1000,
  };
}

/**
 * Dekode foto: data URL JPEG/PNG atau base64 polos (tipe dikenali dari magic bytes).
 * @returns {{ buf: Buffer, mime: 'image/jpeg'|'image/png' }}  — lempar 422 bila tidak sah
 */
export function dekodeFoto(foto, maksKb) {
  const s = String(foto ?? '').trim();
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=\s]+)$/.exec(s);
  const b64 = m ? m[2] : s;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw ValidationError({ foto: 'Foto harus JPEG/PNG (data URL atau base64)' });
  const buf = Buffer.from(b64.replace(/\s/g, ''), 'base64');
  let mime = m?.[1] ?? null;
  if (!mime) mime = validMagic(buf, 'image/jpeg') ? 'image/jpeg' : validMagic(buf, 'image/png') ? 'image/png' : null;
  if (!mime || !validMagic(buf, mime)) throw ValidationError({ foto: 'Isi foto bukan JPEG/PNG yang sah' });
  if (buf.length < 2048) throw ValidationError({ foto: 'Foto terlalu kecil / kosong — ambil ulang foto wajah' });
  if (buf.length > maksKb * 1024) throw ValidationError({ foto: `Foto terlalu besar (maks ${maksKb} KB)` });
  return { buf, mime };
}

const benar = (v) => v === true || v === 1 || (typeof v === 'string' && /^(true|1|y|ya|yes|match|cocok|sesuai)$/i.test(v.trim()));
const salah = (v) => v === false || v === 0 || (typeof v === 'string' && /^(false|0|n|tidak|no|not\s*match|tidak\s*cocok|tidak\s*sesuai)$/i.test(v.trim()));

/**
 * Tafsirkan respons layanan (fungsi murni).
 * @returns {{ hasil:'COCOK'|'TIDAK_COCOK'|'TIDAK_DITEMUKAN'|'GAGAL', skor:number|null, pesan:string|null }}
 */
export function tafsirkanWajah(json, { httpOk = true, httpStatus = 200 } = {}, cfg) {
  const k = cfg.konfigurasi ?? {};
  const { ambang, skorMaks } = aturanWajah(cfg);
  const galatRaw = ambil(json, k.resp_galat || 'message');
  const galat = galatRaw == null || typeof galatRaw === 'object' ? null : String(galatRaw).replace(/\s+/g, ' ').slice(0, 160);
  const tidakAda = galat != null && /tidak\s+ditemukan|not\s+found|nik\s+tidak\s+(terdaftar|ada)/i.test(galat);
  if (!httpOk) return { hasil: tidakAda && httpStatus < 500 ? 'TIDAK_DITEMUKAN' : 'GAGAL', skor: null, pesan: `HTTP ${httpStatus}${galat ? `: ${galat}` : ''}` };
  if (!json || typeof json !== 'object') return { hasil: 'GAGAL', skor: null, pesan: 'Respons layanan tidak dikenali' };
  const mentah = ambil(json, k.resp_skor || 'score');
  const n = typeof mentah === 'number' ? mentah : typeof mentah === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(mentah) ? Number(mentah) : null;
  if (n == null || !Number.isFinite(n)) {
    return { hasil: tidakAda ? 'TIDAK_DITEMUKAN' : 'GAGAL', skor: null, pesan: galat ?? 'Respons tidak memuat skor kecocokan' };
  }
  const skor = Math.round(Math.min(100, Math.max(0, (n / skorMaks) * 100)) * 100) / 100;
  const keputusan = k.resp_cocok ? ambil(json, k.resp_cocok) : undefined;
  // Layanan menyatakan TIDAK cocok → tidak cocok walau skor ≥ ambang (keputusan paling ketat dipakai).
  const cocok = skor >= ambang && !salah(keputusan) && (keputusan == null || benar(keputusan) || typeof keputusan === 'number');
  return { hasil: cocok ? 'COCOK' : 'TIDAK_COCOK', skor, pesan: null };
}

/** Panggil layanan face recognition. Tidak pernah mencatat foto/NIK. */
async function panggilLayanan(cfg, { nik, buf, penggunaId }) {
  const k = cfg.konfigurasi ?? {};
  const aturan = aturanWajah(cfg);
  const url = urlLayanan(cfg, 'path_verifikasi', 'Verifikasi wajah Dukcapil');
  await assertUrlAman(url, { label: 'Verifikasi wajah Dukcapil', mode: cfg.mode, izinkanPrivat: true });
  const { headers, body: kred } = autentikasi(cfg);
  const body = { ...kred, [k.field_nik || 'nik']: String(nik), [k.field_foto || 'image']: buf.toString('base64') };
  if (k.field_ambang) body[k.field_ambang] = Math.round((aturan.ambang / 100) * aturan.skorMaks * 1000) / 1000;
  const mulai = Date.now();
  const endpoint = String(k.path_verifikasi);
  try {
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(aturan.batasMs), redirect: 'error' });
    const teks = await r.text();
    let json = null;
    try {
      json = teks && teks.length < 1_000_000 ? JSON.parse(teks) : null;
    } catch {
      json = null;
    }
    const hasil = tafsirkanWajah(json, { httpOk: r.ok, httpStatus: r.status }, cfg);
    await logIntegrasi({ kode: KODE_WAJAH, method: 'POST', endpoint, statusHttp: r.status, kodeRespon: hasil.hasil, pesan: hasil.pesan ?? hasil.hasil, durasiMs: Date.now() - mulai, request: { foto_kb: Math.round(buf.length / 1024) }, response: { hasil: hasil.hasil, skor: hasil.skor }, penggunaId });
    return { ...hasil, durasiMs: Date.now() - mulai };
  } catch (err) {
    const pesan = err.name === 'TimeoutError' || err.name === 'AbortError' ? 'Batas waktu layanan habis' : 'Layanan tidak dapat dihubungi';
    await logIntegrasi({ kode: KODE_WAJAH, method: 'POST', endpoint, statusHttp: 0, kodeRespon: 'GAGAL', pesan: `${pesan}: ${err.message}`.slice(0, 300), durasiMs: Date.now() - mulai, penggunaId });
    return { hasil: 'GAGAL', skor: null, pesan, durasiMs: Date.now() - mulai };
  }
}

/** Hapus berkas foto fisik + tandai baris (dipakai hapus manual & retensi). */
async function hapusFoto(row, alasan, conn) {
  if (row.lampiran_id) {
    const l = await queryOne('SELECT path FROM lampiran WHERE id = ?', [row.lampiran_id], conn);
    if (l?.path) {
      const full = path.resolve(PRIVATE_DIR, l.path);
      if (full.startsWith(PRIVATE_DIR + path.sep)) await fs.rm(full, { force: true });
    }
    await query('UPDATE lampiran SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [row.lampiran_id], conn);
  }
  await query('UPDATE dukcapil_verifikasi_wajah SET foto_dihapus_at = NOW(), foto_dihapus_alasan = ? WHERE id = ?', [String(alasan).slice(0, 255), row.id], conn);
}

/** Pekerja retensi: hapus foto yang masa simpannya sudah lewat. @returns {Promise<number>} */
export async function hapusFotoKedaluwarsa(batas = 200) {
  const rows = await query(
    'SELECT id, lampiran_id FROM dukcapil_verifikasi_wajah WHERE foto_disimpan = 1 AND foto_dihapus_at IS NULL AND retensi_sampai < ? ORDER BY id LIMIT ?',
    [formatDate(), batas],
  );
  for (const r of rows) await hapusFoto(r, 'Masa retensi habis (otomatis)');
  return rows.length;
}

// =============================================================================
// ROUTER
// =============================================================================
export const wajahRouter = Router();

const batasVerifikasi = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `dukcapil-wajah:${req.user?.id ?? 'anon'}`,
  handler: (_req, _res, next) => next(new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak verifikasi wajah — tunggu sebentar')),
});

const verifikasiSchema = z
  .object({
    pasien_id: zx.optId(),
    nik: z.preprocess((v) => (v === '' || v === null ? undefined : v), zx.nik().optional()),
    foto: z.string({ error: 'Foto wajah wajib diambil' }).min(100, 'Foto wajah wajib diambil').max(3_000_000, 'Foto terlalu besar'),
    persetujuan: zx.bool().refine((v) => v === true, 'Persetujuan pasien/wali atas pemrosesan data biometrik wajib dicentang'),
    persetujuan_oleh: z.enum(['PASIEN', 'WALI']).default('PASIEN'),
    nama_wali: zx.optStr(120),
    tujuan: z.enum(['PENDAFTARAN', 'VERIFIKASI_ULANG', 'KLAIM', 'LAINNYA']).default('PENDAFTARAN'),
    simpan_foto: zx.bool().default(false),
    dasar_penyimpanan: zx.optStr(255),
  })
  .superRefine((d, ctx) => {
    if (!d.pasien_id === !d.nik) ctx.addIssue({ code: 'custom', path: ['pasien_id'], message: 'Pilih pasien ATAU isi NIK (salah satu)' });
    if (d.persetujuan_oleh === 'WALI' && !d.nama_wali) ctx.addIssue({ code: 'custom', path: ['nama_wali'], message: 'Nama wali yang menyetujui wajib diisi' });
    if (d.simpan_foto) {
      if (!d.pasien_id) ctx.addIssue({ code: 'custom', path: ['simpan_foto'], message: 'Foto hanya dapat disimpan untuk pasien yang sudah terdaftar' });
      if (!d.dasar_penyimpanan || d.dasar_penyimpanan.length < 10) ctx.addIssue({ code: 'custom', path: ['dasar_penyimpanan'], message: 'Dasar/tujuan penyimpanan foto wajib diisi (min. 10 karakter)' });
    }
  });

wajahRouter.post('/wajah/verifikasi', requirePermission('dukcapil.wajah'), batasVerifikasi, validate({ body: verifikasiSchema }), async (req, res) => {
  const b = req.body;
  let nik = b.nik ?? null;
  if (b.pasien_id) {
    await assertAksesPasien(req.user, b.pasien_id, { req, sumber: 'Verifikasi wajah Dukcapil' });
    const p = await queryOne('SELECT nik FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.pasien_id]);
    if (!p) throw NotFound('Pasien');
    if (!/^\d{16}$/.test(String(p.nik ?? ''))) throw ValidationError({ pasien_id: 'Pasien belum memiliki NIK 16 digit' });
    nik = String(p.nik);
  }
  const cfg = await requireIntegrasi(KODE_WAJAH);
  const aturan = aturanWajah(cfg);
  if (b.simpan_foto && !aturan.simpanFoto) throw ValidationError({ simpan_foto: 'Penyimpanan foto verifikasi tidak diizinkan di konfigurasi integrasi' });
  const dekode = dekodeFoto(b.foto, aturan.maksKb);
  const mime = dekode.mime;
  const buf = dekode.buf;
  b.foto = null; // jangan pertahankan salinan foto lebih lama dari perlu
  const fotoHash = hashFoto(buf);
  const ukuran = buf.length;
  const h = await panggilLayanan(cfg, { nik, buf, penggunaId: req.user.id });
  const simpan = b.simpan_foto && aturan.simpanFoto && (h.hasil === 'COCOK' || h.hasil === 'TIDAK_COCOK');
  const retensi = simpan ? formatDate(new Date(Date.now() + aturan.retensiHari * 86_400_000)) : null;

  const id = await transaction(async (conn) => {
    const r = await query(
      `INSERT INTO dukcapil_verifikasi_wajah (pasien_id, nik_hash, hasil, skor, ambang, foto_hash, foto_mime, foto_ukuran, tujuan, persetujuan_oleh, nama_wali,
         foto_disimpan, dasar_penyimpanan, retensi_sampai, pesan, durasi_ms, pengguna_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.pasien_id ?? null, hashNik(nik), h.hasil, h.skor, aturan.ambang, fotoHash, mime, ukuran, b.tujuan, b.persetujuan_oleh, b.persetujuan_oleh === 'WALI' ? b.nama_wali : null,
        simpan ? 1 : 0, simpan ? b.dasar_penyimpanan : null, retensi, h.pesan ? String(h.pesan).slice(0, 200) : null, h.durasiMs ?? null, req.user.id],
      conn,
    );
    if (simpan) {
      const l = await storeFile({
        file: { buffer: buf, mimetype: mime, size: ukuran, originalname: `verifikasi-wajah-${r.insertId}${mime === 'image/png' ? '.png' : '.jpg'}` },
        entitas: ENTITAS_FOTO,
        entitasId: r.insertId,
        keterangan: `Foto verifikasi wajah — retensi s.d. ${retensi}`,
        userId: req.user.id,
        folder: 'dukcapil-wajah',
        conn,
      });
      await query('UPDATE dukcapil_verifikasi_wajah SET lampiran_id = ? WHERE id = ?', [l.id, r.insertId], conn);
    }
    await audit(req, { aksi: 'VERIFY', entitas: 'dukcapil_wajah', entitasId: r.insertId, data: { pasien_id: b.pasien_id ?? null, hasil: h.hasil, skor: h.skor, ambang: aturan.ambang, persetujuan_oleh: b.persetujuan_oleh, foto_disimpan: simpan } }, conn);
    return r.insertId;
  });
  return ok(res, {
    id,
    hasil: h.hasil,
    skor: h.skor,
    ambang: aturan.ambang,
    pesan: h.pesan,
    foto_disimpan: simpan,
    retensi_sampai: retensi,
    ...(b.simpan_foto && !simpan ? { catatan: 'Foto tidak disimpan karena verifikasi tidak menghasilkan skor' } : {}),
  });
});

wajahRouter.get('/wajah/riwayat/:pasienId', requirePermission('pasien.lihat'), async (req, res) => {
  const pid = paramId(req, 'pasienId');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Riwayat verifikasi wajah Dukcapil' });
  const p = await queryOne('SELECT nik FROM pasien WHERE id = ? AND deleted_at IS NULL', [pid]);
  if (!p) throw NotFound('Pasien');
  // Verifikasi sebelum pasien disimpan (pasien_id NULL) ditautkan lewat HMAC NIK.
  const nh = /^\d{16}$/.test(String(p.nik ?? '')) ? hashNik(p.nik) : null;
  const rows = await query(
    `SELECT v.id, v.hasil, v.skor, v.ambang, v.tujuan, v.persetujuan_oleh, v.nama_wali, v.foto_disimpan, v.retensi_sampai,
            (v.foto_disimpan = 1 AND v.foto_dihapus_at IS NULL AND v.lampiran_id IS NOT NULL) AS foto_tersedia,
            v.foto_dihapus_at, v.pesan, v.created_at, u.nama AS pengguna_nama
       FROM dukcapil_verifikasi_wajah v LEFT JOIN pengguna u ON u.id = v.pengguna_id
      WHERE v.pasien_id = ? ${nh ? 'OR (v.pasien_id IS NULL AND v.nik_hash = ?)' : ''}
      ORDER BY v.id DESC LIMIT 20`,
    nh ? [pid, nh] : [pid],
  );
  return ok(res, rows.map((r) => ({ ...r, foto_disimpan: Boolean(r.foto_disimpan), foto_tersedia: Boolean(r.foto_tersedia) })));
});

async function barisFoto(req, aksi) {
  const v = await queryOne('SELECT id, pasien_id, lampiran_id, foto_disimpan, foto_dihapus_at FROM dukcapil_verifikasi_wajah WHERE id = ?', [paramId(req)]);
  if (!v) throw NotFound('Verifikasi wajah');
  if (!v.pasien_id || !v.foto_disimpan || !v.lampiran_id) throw NotFound('Foto verifikasi (tidak disimpan)');
  await assertAksesPasien(req.user, v.pasien_id, { req, aksi, sumber: 'Foto verifikasi wajah Dukcapil' });
  if (v.foto_dihapus_at) throw Conflict('Foto verifikasi sudah dihapus');
  return v;
}

wajahRouter.get('/wajah/:id/foto', requirePermission('dukcapil.kelola'), async (req, res) => {
  const v = await barisFoto(req, 'BACA');
  const l = await queryOne('SELECT * FROM lampiran WHERE id = ? AND entitas = ? AND deleted_at IS NULL', [v.lampiran_id, ENTITAS_FOTO]);
  if (!l) throw NotFound('Berkas foto');
  await audit(req, { aksi: 'VIEW', entitas: 'dukcapil_wajah', entitasId: v.id, data: { pasien_id: v.pasien_id, lihat_foto: true } });
  return streamFile(res, l);
});

wajahRouter.delete(
  '/wajah/:id/foto',
  requirePermission('dukcapil.kelola'),
  validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(5, 'Alasan minimal 5 karakter').max(255) }) }),
  async (req, res) => {
    const v = await barisFoto(req, 'TULIS');
    await transaction(async (conn) => {
      const kunci = await queryOne('SELECT id, lampiran_id, foto_dihapus_at FROM dukcapil_verifikasi_wajah WHERE id = ? FOR UPDATE', [v.id], conn);
      if (kunci.foto_dihapus_at) throw Conflict('Foto verifikasi sudah dihapus');
      await hapusFoto(kunci, req.body.alasan, conn);
      await audit(req, { aksi: 'DELETE', entitas: 'dukcapil_wajah', entitasId: v.id, data: { foto: true, alasan: req.body.alasan } }, conn);
    });
    return ok(res, { id: v.id, foto_dihapus: true });
  },
);

// Retensi foto: setiap jam (aman multi-instans lewat kunci pekerja).
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('dukcapil-foto-retensi', 60 * 60 * 1000, () => hapusFotoKedaluwarsa(), { awalMs: 60_000 });

