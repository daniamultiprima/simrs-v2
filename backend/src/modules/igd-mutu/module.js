/**
 * IGD — WAKTU TIBA, RESPONSE TIME, LOS & BOARDING — /api/v1/igd   (P2-05, migrasi 641)
 *
 *   GET   /igd/kunjungan/:kid/waktu          titik waktu & durasi satu kunjungan IGD
 *   PATCH /igd/kunjungan/:kid/waktu          koreksi waktu tiba / kontak dokter / keputusan rawat { …, alasan }
 *   POST  /igd/kunjungan/:kid/dokter-tiba    dokter mulai memeriksa (sekarang, akun dokter yang login)
 *   POST  /igd/kunjungan/:kid/keputusan-rawat { waktu?, catatan? }   keputusan rawat inap (awal boarding)
 *   GET   /igd/kinerja?dari=&sampai=&unit_id=&ambang_dokter=5&ambang_los_jam=6&ambang_boarding_jam=2
 *
 * Waktu tiba diisi otomatis saat pendaftaran IGD (bawaan = waktu daftar, atau `waktu_tiba` yang
 * dicatat petugas triase/satpam — boleh lebih awal dari registrasi).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { paramKunjungan, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { notifyRme } from '../rme/rme.common.js';
import { SELECT_IGD, hitungDurasi, kinerja } from './igd.service.js';

const router = Router();
router.use(requireAuth);
router.param('kid', paramKunjungan());

const lihat = requirePermission('igd.lihat', 'mutu.lihat');
const layani = requirePermission('igd.layani');

async function getIgd(kid, conn) {
  const r = await queryOne(`${SELECT_IGD} WHERE k.id = ?`, [kid], conn);
  if (!r) throw NotFound('Kunjungan');
  return r;
}

/** Kunjungan IGD yang masih boleh dicatat waktunya (aktif atau selesai ≤ 48 jam). */
async function igdBolehUbah(kid, conn) {
  const k = await queryOne('SELECT * FROM kunjungan WHERE id = ? FOR UPDATE', [kid], conn);
  if (!k) throw NotFound('Kunjungan');
  if (k.jenis !== 'IGD') throw Conflict('Hanya untuk kunjungan Gawat Darurat');
  if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
  if (k.status === 'SELESAI' && k.waktu_selesai && Date.now() - new Date(String(k.waktu_selesai).replace(' ', 'T')).getTime() > 48 * 3_600_000) {
    throw Conflict('Kunjungan sudah selesai lebih dari 48 jam dan terkunci');
  }
  return k;
}

/** Urutan kronologis: tiba ≤ triase/dokter/keputusan ≤ keluar; tiba tidak lebih dari 24 jam sebelum daftar. */
function cekKronologi(k, triaseAt) {
  const e = {};
  const t = k.waktu_tiba;
  if (t) {
    const selisihDaftar = new Date(String(k.waktu_daftar).replace(' ', 'T')).getTime() - new Date(String(t).replace(' ', 'T')).getTime();
    if (selisihDaftar > 24 * 3_600_000) e.waktu_tiba = 'Waktu tiba lebih dari 24 jam sebelum pendaftaran';
    if (triaseAt && String(triaseAt) < String(t)) e.waktu_tiba = 'Waktu tiba setelah triase pertama';
    if (k.waktu_dokter_at && String(k.waktu_dokter_at) < String(t)) e.waktu_dokter_at = 'Kontak dokter sebelum pasien tiba';
    if (k.keputusan_rawat_at && String(k.keputusan_rawat_at) < String(t)) e.keputusan_rawat_at = 'Keputusan rawat sebelum pasien tiba';
  }
  if (k.waktu_selesai) {
    for (const c of ['waktu_tiba', 'waktu_dokter_at', 'keputusan_rawat_at']) if (k[c] && String(k[c]) > String(k.waktu_selesai)) e[c] = 'Melewati waktu keluar IGD';
  }
  if (Object.keys(e).length) throw ValidationError(e);
}

router.get('/kunjungan/:kid/waktu', lihat, async (req, res) => {
  const r = await getIgd(paramId(req, 'kid'));
  ok(res, { ...r, ...hitungDurasi(r) });
});

const waktuSchema = z.object({
  waktu_tiba: zx.datetimeLalu().optional(),
  waktu_dokter_at: zx.datetimeLalu().optional(),
  dokter_pertama_id: zx.optId(),
  keputusan_rawat_at: z.preprocess((v) => (v === '' ? null : v), zx.datetimeLalu().nullable().optional()),
  alasan: zx.optStr(255),
});

router.patch('/kunjungan/:kid/waktu', layani, validate({ body: waktuSchema }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const b = req.body;
  const sebelum = await transaction(async (conn) => {
    const k = await igdBolehUbah(kid, conn);
    const cols = ['waktu_tiba', 'waktu_dokter_at', 'dokter_pertama_id', 'keputusan_rawat_at'].filter((c) => b[c] !== undefined);
    if (!cols.length) throw ValidationError({ _: 'Tidak ada perubahan' });
    // Mengubah waktu yang sudah tercatat (dasar indikator mutu) wajib beralasan → jejak audit.
    const ubahLama = cols.filter((c) => c !== 'dokter_pertama_id' && k[c] && String(k[c]) !== String(b[c]));
    if (ubahLama.length && !b.alasan) throw ValidationError({ alasan: 'Alasan wajib diisi untuk mengoreksi waktu yang sudah tercatat' });
    if (b.dokter_pertama_id && !(await queryOne("SELECT id FROM nakes WHERE id = ? AND profesi LIKE 'DOKTER%'", [b.dokter_pertama_id], conn))) {
      throw ValidationError({ dokter_pertama_id: 'Pilih dokter' });
    }
    const triase = await queryOne('SELECT MIN(waktu) AS w FROM triase WHERE kunjungan_id = ?', [kid], conn);
    cekKronologi({ ...k, ...Object.fromEntries(cols.map((c) => [c, b[c]])) }, triase?.w);
    await query(`UPDATE kunjungan SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => b[c]), kid], conn);
    return Object.fromEntries(cols.map((c) => [c, k[c]]));
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: kid, data: { igd_waktu: true, sebelum, sesudah: b } });
  const r = await getIgd(kid);
  notifyRme({ id: kid, unit_id: r.unit_id }, 'igd');
  ok(res, { ...r, ...hitungDurasi(r) });
});

router.post('/kunjungan/:kid/dokter-tiba', layani, async (req, res) => {
  const kid = paramId(req, 'kid');
  if (!req.user.nakesId) throw ValidationError({ _: 'Akun Anda belum ditautkan ke data dokter — gunakan koreksi waktu dan pilih dokter' });
  await transaction(async (conn) => {
    const k = await igdBolehUbah(kid, conn);
    const dok = await queryOne("SELECT id FROM nakes WHERE id = ? AND profesi LIKE 'DOKTER%'", [req.user.nakesId], conn);
    if (!dok) throw Conflict('Hanya dokter yang dapat mencatat kontak pertama dokter');
    if (k.waktu_dokter_at) throw Conflict('Kontak pertama dokter sudah tercatat');
    await query('UPDATE kunjungan SET waktu_dokter_at = ?, dokter_pertama_id = ? WHERE id = ?', [formatDateTime(), dok.id, kid], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: kid, data: { igd_dokter_tiba: true } });
  const r = await getIgd(kid);
  notifyRme({ id: kid, unit_id: r.unit_id }, 'igd');
  ok(res, { ...r, ...hitungDurasi(r) });
});

router.post('/kunjungan/:kid/keputusan-rawat', layani, validate({ body: z.object({ waktu: zx.datetimeLalu().optional(), catatan: zx.optStr(255) }) }), async (req, res) => {
  const kid = paramId(req, 'kid');
  const w = req.body.waktu ?? formatDateTime();
  await transaction(async (conn) => {
    const k = await igdBolehUbah(kid, conn);
    if (k.keputusan_rawat_at) throw Conflict('Keputusan rawat inap sudah tercatat — gunakan koreksi waktu bila perlu');
    if (k.status === 'SELESAI') throw Conflict('Pasien sudah keluar IGD');
    const triase = await queryOne('SELECT MIN(waktu) AS w FROM triase WHERE kunjungan_id = ?', [kid], conn);
    cekKronologi({ ...k, keputusan_rawat_at: w }, triase?.w);
    await query('UPDATE kunjungan SET keputusan_rawat_at = ? WHERE id = ?', [w, kid], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: kid, data: { igd_keputusan_rawat: w, catatan: req.body.catatan } });
  const r = await getIgd(kid);
  notifyRme({ id: kid, unit_id: r.unit_id }, 'igd');
  ok(res, { ...r, ...hitungDurasi(r) });
});

router.get(
  '/kinerja',
  lihat,
  validate({
    query: z
      .object({
        dari: zx.optDate(),
        sampai: zx.optDate(),
        unit_id: zx.optId(),
        ambang_dokter: zx.numOr(5, z.number().int().min(1).max(120)),
        ambang_los_jam: zx.numOr(6, z.number().min(1).max(72)),
        ambang_boarding_jam: zx.numOr(2, z.number().min(0.5).max(72)),
      })
      .refine((v) => !v.dari || !v.sampai || v.sampai >= v.dari, 'Tanggal akhir sebelum tanggal awal')
      .refine((v) => !v.dari || !v.sampai || (new Date(v.sampai) - new Date(v.dari)) / 86_400_000 <= 92, 'Rentang maksimal 92 hari'),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const sampai = q.sampai ?? formatDate();
    const dari = q.dari ?? formatDate(new Date(new Date(`${sampai}T00:00:00`).getTime() - 29 * 86_400_000));
    // Pengguna terbatas unit hanya melihat unit kerjanya.
    const milik = isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null;
    const unitIds = q.unit_id ? (milik && !milik.includes(Number(q.unit_id)) ? [] : [Number(q.unit_id)]) : milik;
    const data = await kinerja({ dari, sampai, unitIds, ambangDokter: q.ambang_dokter, ambangLosJam: q.ambang_los_jam, ambangBoardingJam: q.ambang_boarding_jam });
    // Pasien rahasia: nama disamarkan di daftar.
    const bolehRahasia = req.user.izin.includes('*') || req.user.izin.includes('akses.rahasia');
    data.daftar = data.daftar.map((r) => (r.is_rahasia && !bolehRahasia ? { ...r, pasien_nama: 'Pasien (rahasia)', no_rm: null } : r));
    ok(res, data);
  },
);

export default { prefix: '/igd', router };
