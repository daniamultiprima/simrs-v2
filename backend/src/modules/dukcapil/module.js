/**
 * VERIFIKASI NIK DUKCAPIL — /api/v1/dukcapil
 *
 *   POST /dukcapil/verifikasi { pasien_id }    cocokkan NIK + nama + tanggal lahir pasien
 *   GET  /dukcapil/riwayat/:pasienId           riwayat hasil verifikasi (tanpa data balikan)
 *   /dukcapil/wajah/*, /dukcapil/identitas/*, /dukcapil/klien  → wajah.js & baca-identitas.js (N3-12)
 *
 * STATUS: ADAPTER SIAP, MENUNGGU PKS. Akses data kependudukan hanya boleh setelah RS
 * menandatangani Perjanjian Kerja Sama (PKS) hak akses dengan Ditjen Dukcapil
 * (Permendagri 102/2019 tentang pemberian hak akses & pemanfaatan data kependudukan);
 * koneksi lewat jaringan khusus/VPN dengan IP terdaftar. Pola permintaan yang umum
 * dipakai mitra: POST JSON { nik, user_id, password, ip_user } → { content: [ {...} ] }
 * (galat: content[0].RESPON). Path & nama field WAJIB dicocokkan dengan dokumen teknis
 * yang diterima saat PKS — ubah `bentukPermintaan`/`bandingkan` bila berbeda.
 *
 * Privasi (UU 27/2022 PDP): data balikan Dukcapil TIDAK disimpan & tidak di-log; yang
 * disimpan hanya hasil cocok/tidak per atribut + hash NIK. Alternatif tanpa PKS: NIK
 * tervalidasi lewat SATUSEHAT (Patient by NIK) atau VClaim (peserta by NIK).
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, NotFound } from '../../core/errors.js';
import { logIntegrasi, registerTester, requireIntegrasi } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { gabungUrl } from '../surveilans/adapter.js';
import { env } from '../../config/env.js';
// N3-12: verifikasi wajah (biometrik), pembaca KTP-el & QR IKD — berkas terpisah (migrasi 746).
import { wajahRouter } from './wajah.js';
import { identitasRouter } from './baca-identitas.js';

const KODE = 'DUKCAPIL';

/** Normalisasi nama untuk pembandingan (huruf besar, tanpa gelar/tanda baca, spasi tunggal). */
export const normNama = (s) =>
  String(s ?? '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** "31-12-1990" / "1990-12-31" → "1990-12-31". */
export function normTanggal(s) {
  const t = String(s ?? '').trim();
  let m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function bentukPermintaan(nik, cfg) {
  return { nik: String(nik), user_id: String(cfg.konfigurasi.user_id ?? ''), password: String(cfg.rahasia.password ?? ''), ip_user: String(cfg.konfigurasi.ip_user ?? '') };
}

/**
 * Bandingkan respons Dukcapil dengan data pasien (fungsi murni, diuji di test).
 * @returns {{ hasil:'SESUAI'|'TIDAK_SESUAI'|'TIDAK_DITEMUKAN', rincian:Record<string,boolean>, pesan?:string }}
 */
export function bandingkan(json, pasien) {
  const content = json?.content;
  const row = Array.isArray(content) ? content[0] : content && typeof content === 'object' ? content : null;
  if (!row || row.RESPON || !row.NIK) {
    if (!json || typeof json !== 'object') return { hasil: 'GAGAL', rincian: {}, pesan: 'Respons Dukcapil tidak dikenali' };
    const galat = row?.RESPON ?? json.RESPON ?? json.message ?? null;
    const respon = String(galat ?? 'Data tidak ditemukan').slice(0, 120);
    // Galat layanan (kuota habis, user/IP tidak terdaftar, password salah, …) BUKAN berarti NIK
    // tidak ada — jangan dicatat sebagai TIDAK_DITEMUKAN agar petugas tidak salah menyimpulkan.
    const tidakAda = galat == null || /tidak\s+ditemukan|not\s+found/i.test(respon);
    return { hasil: tidakAda ? 'TIDAK_DITEMUKAN' : 'GAGAL', rincian: {}, pesan: respon };
  }
  const rincian = {
    nik: String(row.NIK) === String(pasien.nik),
    nama: normNama(row.NAMA_LGKP) === normNama(pasien.nama),
    tanggal_lahir: normTanggal(row.TGL_LHR) === normTanggal(pasien.tanggal_lahir),
  };
  if (row.JENIS_KLMIN && pasien.jenis_kelamin) rincian.jenis_kelamin = /^L/i.test(row.JENIS_KLMIN) === (pasien.jenis_kelamin === 'L');
  return { hasil: Object.values(rincian).every(Boolean) ? 'SESUAI' : 'TIDAK_SESUAI', rincian };
}

registerTester(KODE, async (cfg) => {
  const lengkap = cfg.konfigurasi.base_url && cfg.konfigurasi.path && cfg.konfigurasi.user_id && cfg.rahasia.password;
  if (!lengkap) return { ok: false, pesan: 'Konfigurasi belum lengkap (Base URL, path, user ID, password) — menunggu PKS Dukcapil' };
  return { ok: true, pesan: 'Konfigurasi lengkap. Uji koneksi sebenarnya dilakukan saat verifikasi NIK pertama (butuh NIK nyata).' };
});

const router = Router();
router.use(requireAuth);
router.use(wajahRouter);
router.use(identitasRouter);

router.post('/verifikasi', requirePermission('pasien.ubah', 'pendaftaran.tambah'), validate({ body: z.object({ pasien_id: zx.id('Pasien wajib dipilih') }) }), async (req, res) => {
  const pasienId = req.body.pasien_id;
  await assertAksesPasien(req.user, pasienId, { req, sumber: 'Verifikasi NIK Dukcapil' });
  const p = await queryOne('SELECT id, nik, nama, tanggal_lahir, jenis_kelamin FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!p) throw NotFound('Pasien');
  if (!/^\d{16}$/.test(String(p.nik ?? ''))) throw BadRequest('Pasien belum memiliki NIK 16 digit');
  const cfg = await requireIntegrasi(KODE);
  const base = String(cfg.konfigurasi.base_url ?? '').replace(/\/+$/, '');
  const path = String(cfg.konfigurasi.path ?? '');
  if (!base || !path) throw new AppError(503, 'INTEGRASI_BELUM_LENGKAP', 'Base URL & path Dukcapil belum diisi — menunggu PKS');
  // HMAC berkunci (bukan SHA-256 polos): NIK hanya ±10^10 kemungkinan sehingga hash polos mudah dibalik.
  const nikHash = crypto.createHmac('sha256', `dukcapil:${env.APP_KEY}`).update(String(p.nik)).digest('hex');
  const started = Date.now();
  let hasil;
  try {
    const r = await fetch(gabungUrl(base, path, 'Dukcapil'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bentukPermintaan(p.nik, cfg)),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error', // anti SSRF: jangan ikuti pengalihan
    });
    const json = await r.json().catch(() => null);
    hasil = r.ok ? bandingkan(json, p) : { hasil: 'GAGAL', rincian: {}, pesan: `HTTP ${r.status}` };
    // Log TANPA NIK/data balikan — hanya hasil.
    await logIntegrasi({ kode: KODE, method: 'POST', endpoint: path, statusHttp: r.status, pesan: hasil.hasil, durasiMs: Date.now() - started, request: { nik_hash: nikHash.slice(0, 12) }, response: { hasil: hasil.hasil, rincian: hasil.rincian }, penggunaId: req.user.id });
  } catch (err) {
    hasil = { hasil: 'GAGAL', rincian: {}, pesan: err.message };
    await logIntegrasi({ kode: KODE, method: 'POST', endpoint: path, statusHttp: 0, pesan: err.message, durasiMs: Date.now() - started, penggunaId: req.user.id });
  }
  await query('INSERT INTO dukcapil_verifikasi (pasien_id, nik_hash, hasil, rincian, pengguna_id) VALUES (?, ?, ?, ?, ?)', [pasienId, nikHash, hasil.hasil, JSON.stringify(hasil.rincian), req.user.id]);
  await audit(req, { aksi: 'VERIFY', entitas: 'dukcapil', entitasId: pasienId, data: { hasil: hasil.hasil } });
  return ok(res, hasil);
});

router.get('/riwayat/:pasienId', requirePermission('pasien.lihat'), async (req, res) => {
  const pid = paramId(req, 'pasienId');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Riwayat verifikasi Dukcapil' });
  return ok(res, await query('SELECT d.id, d.hasil, d.rincian, d.created_at, u.nama AS pengguna_nama FROM dukcapil_verifikasi d LEFT JOIN pengguna u ON u.id = d.pengguna_id WHERE d.pasien_id = ? ORDER BY d.id DESC LIMIT 20', [pid]));
});

export default { prefix: '/dukcapil', router };
