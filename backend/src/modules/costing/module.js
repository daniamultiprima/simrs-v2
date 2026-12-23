/**
 * PATIENT-LEVEL COSTING (N3-09) — /api/v1/costing
 *
 *   GET /ringkasan?dari&sampai&per=grup|cmg|dpjp|penjamin|unit|jenis&jenis=&penjamin_jenis=
 *        agregat biaya riil vs tarif RS & klaim INA-CBG/iDRG, rekonsiliasi buku besar, kesiapan iDRG (costing.lihat)
 *   GET /episode?…&page&limit&urut=margin|biaya|tanggal&rugi=1   daftar episode TANPA identitas pasien (costing.rinci)
 *   GET /episode/:kunjunganId?dari&sampai                         rincian satu episode (aturan akses kunjungan + log)
 *   GET /pengaturan · PUT /pengaturan                             akun biaya langsung (HPP) & akun jasa (akuntansi.master)
 * Metode & asumsi: costing.service.js.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, BadRequest } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { toSen, fromSen } from '../akuntansi/money.js';
import * as C from './costing.service.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('costing.lihat', 'costing.rinci');
const RINCI = requirePermission('costing.rinci');
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

function filterDari(q) {
  const h = formatDate();
  const sampai = isDate(q.sampai) ? String(q.sampai) : h;
  const dari = isDate(q.dari) ? String(q.dari) : `${sampai.slice(0, 7)}-01`;
  if (sampai < dari) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal akhir sebelum tanggal awal', { sampai: 'Sebelum tanggal awal' });
  if ((Date.parse(sampai) - Date.parse(dari)) / 86_400_000 > 366) throw new AppError(422, 'VALIDATION_ERROR', 'Rentang maksimal 1 tahun', { dari: 'Maksimal 1 tahun' });
  const jenis = ['RJ', 'IGD', 'RI'].includes(String(q.jenis)) ? String(q.jenis) : null;
  const penjaminJenis = ['UMUM', 'BPJS', 'ASURANSI', 'PERUSAHAAN', 'PEMERINTAH'].includes(String(q.penjamin_jenis)) ? String(q.penjamin_jenis) : null;
  const unitId = Number(q.unit_id) > 0 ? Number(q.unit_id) : null;
  const dokterId = Number(q.dokter_id) > 0 ? Number(q.dokter_id) : null;
  return { dari, sampai, jenis, penjaminJenis, unitId, dokterId };
}

router.get('/ringkasan', LIHAT, async (req, res) => {
  const f = filterDari(req.query);
  const per = ['grup', 'cmg', 'dpjp', 'penjamin', 'unit', 'jenis'].includes(String(req.query.per)) ? String(req.query.per) : 'grup';
  const T = await C.tarifBiaya(f.dari, f.sampai);
  const [episode, hppStok] = await Promise.all([C.hitungEpisode(f, T), C.hppStokPeriode(f.dari, f.sampai)]);
  const sum = (k) => episode.reduce((s, e) => s + (e[k] ?? 0), 0);
  const acuan = sum('_acuan');
  const biaya = sum('_total');
  return ok(res, {
    filter: f, per,
    total: {
      episode: episode.length, biaya: fromSen(biaya), tarif_rs: fromSen(sum('_rs')), pendapatan_acuan: fromSen(acuan), margin: fromSen(acuan - biaya),
      margin_persen: acuan ? Math.round(((acuan - biaya) / acuan) * 10000) / 100 : null, rugi: episode.filter((e) => e._acuan < e._total).length,
      tagihan_tanpa_tarif_biaya: fromSen(episode.reduce((s, e) => s + toSen(e.tagihan_tanpa_tarif_biaya), 0)),
    },
    kelompok: C.agregat(episode, per),
    rekonsiliasi: { ...T.ringkas, hpp_stok: fromSen(hppStok.obat + hppStok.bmhp), hpp_stok_obat: fromSen(hppStok.obat), hpp_stok_bmhp: fromSen(hppStok.bmhp), selisih_hpp: fromSen(toSen(T.ringkas.hpp_buku) - hppStok.obat - hppStok.bmhp), akun: T.akun },
    idrg: C.kesiapanIdrg(episode),
  });
});

router.get('/episode', RINCI, async (req, res) => {
  const f = filterDari(req.query);
  const T = await C.tarifBiaya(f.dari, f.sampai);
  let rows = await C.hitungEpisode(f, T);
  if (req.query.rugi === '1') rows = rows.filter((e) => e._acuan < e._total);
  const urut = String(req.query.urut ?? 'margin');
  if (urut === 'margin') rows.sort((a, b) => a._acuan - a._total - (b._acuan - b._total));
  else if (urut === 'biaya') rows.sort((a, b) => b._total - a._total);
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const page = Math.max(Number(req.query.page) || 1, 1);
  const total = rows.length;
  await audit(req, { aksi: 'READ', entitas: 'costing_episode', data: { ...f, jumlah: total } });
  return ok(res, rows.slice((page - 1) * limit, page * limit).map(C.bersihkan), { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
});

router.get('/episode/:kunjunganId', RINCI, async (req, res) => {
  const id = paramId(req, 'kunjunganId');
  const k = await kunjunganAkses(req, id, 'BACA');
  if (k.status !== 'SELESAI') throw new AppError(409, 'CONFLICT', 'Biaya per episode dihitung untuk kunjungan yang sudah selesai');
  const pulang = String(k.waktu_selesai ?? '').slice(0, 10);
  const q = { ...req.query };
  if (!isDate(q.dari) || !isDate(q.sampai)) {
    q.dari = `${pulang.slice(0, 7)}-01`;
    q.sampai = pulang;
  }
  const f = filterDari(q);
  const T = await C.tarifBiaya(f.dari, f.sampai);
  const [ringkas] = await C.hitungEpisode({ dari: pulang, sampai: pulang }, T).then((rows) => rows.filter((r) => r.kunjungan_id === id));
  if (!ringkas) throw new AppError(404, 'NOT_FOUND', 'Episode tidak ditemukan');
  return ok(res, { periode_tarif: { dari: f.dari, sampai: f.sampai }, episode: C.bersihkan(ringkas), rincian: await C.rincianEpisode(id, T) });
});

// ---- Pengaturan ---------------------------------------------------------------
router.get('/pengaturan', LIHAT, async (_req, res) => {
  const [cfg, efektif] = await Promise.all([C.getPengaturan(), C.akunKhusus()]);
  const ids = [...new Set([...efektif.langsung, ...efektif.jasa])];
  const akun = ids.length ? await query('SELECT id, kode, nama FROM akun WHERE id IN (?)', [ids]) : [];
  return ok(res, { ...cfg, efektif: { ...efektif, akun } });
});

const idList = z.array(z.coerce.number().int().positive()).max(50);
router.put('/pengaturan', requirePermission('akuntansi.master'), validate({ body: z.object({ akun_langsung_ids: idList.default([]), akun_jasa_ids: idList.default([]) }).strict() }), async (req, res) => {
  const ids = [...new Set([...req.body.akun_langsung_ids, ...req.body.akun_jasa_ids])];
  if (ids.length) {
    const rows = await query("SELECT id, kode FROM akun WHERE id IN (?) AND tipe = 'BEBAN' AND is_header = 0", [ids]);
    if (rows.length !== ids.length) throw new AppError(422, 'VALIDATION_ERROR', 'Semua akun harus akun beban rinci', { akun_langsung_ids: 'Hanya akun beban rinci' });
  }
  if (req.body.akun_langsung_ids.some((x) => req.body.akun_jasa_ids.includes(x))) throw BadRequest('Satu akun tidak boleh sekaligus biaya langsung dan jasa');
  await query("INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES ('costing', ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)", [JSON.stringify(req.body), req.user.id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'akuntansi_pengaturan', entitasId: 'costing', data: req.body });
  return ok(res, req.body);
});

export default { prefix: '/costing', router };
