/**
 * MANAJER PELAYANAN PASIEN (MPP) — /api/v1/mpp   (backlog P1-08, STARKES)
 *
 *   GET  /mpp/konstanta                           butir skrining, asesmen, masalah, discharge planning
 *   GET  /mpp/worklist?status=&unit_id=&q=&saya=1  pasien rawat inap aktif + status MPP + LOS vs estimasi + saran skrining
 *   GET  /mpp/kunjungan/:kid                      kasus (Formulir A) + catatan (Formulir B) + ringkasan kunjungan & rencana pulang
 *   PUT  /mpp/kunjungan/:kid/skrining             { kriteria[], catatan }       → ASESMEN | TIDAK_PERLU
 *   PUT  /mpp/kunjungan/:kid/asesmen              { asesmen{}, masalah[], masalah_catatan } → PERENCANAAN
 *   PUT  /mpp/kunjungan/:kid/rencana              { rencana, tujuan, estimasi_los_hari, estimasi_pulang, rencana_pulang[] } → MONITORING
 *   POST /mpp/kunjungan/:kid/ambil                MPP penanggung jawab = pengguna ini
 *   POST /mpp/kunjungan/:kid/catatan              { waktu, jenis, isi }        (Formulir B)
 *   DELETE /mpp/catatan/:id                       hanya penulis, ≤ 24 jam (koreksi salah input; isi lama di audit)
 *   POST /mpp/kunjungan/:kid/terminasi            { alasan, kepuasan, catatan }
 *
 * Integrasi: estimasi LOS/tanggal pulang disalin ke ri_rencana_pulang (bed management, sumber MPP);
 * formulir RENCANA_PULANG (asesmen dinamis) terakhir ditampilkan sebagai ringkasan discharge planning;
 * biaya berjalan vs estimasi klaim JKN tersedia di /kontrak/monitoring-jkn/:kid.
 * Akses per kunjungan lewat kunjunganAkses (pembatasan unit, pasien rahasia, log akses RM).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { isUnitRestricted, paramKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { hitungMalam } from '../rawat-inap/rawat-inap.service.js';
import { samarkanRahasia, simpanEstimasi } from '../bed/bed.service.js';
import {
  ALASAN_TERMINASI, ASESMEN_MPP, JENIS_CATATAN_MPP, MASALAH_MPP, RENCANA_PULANG_MPP, SKRINING_MPP, STATUS_MPP, saranSkrining, statusSetelah,
} from './mpp.konstanta.js';

const router = Router();
router.use(requireAuth);
router.param('kid', paramKunjungan());
const lihat = requirePermission('mpp.lihat', 'mpp.tulis');
const tulis = requirePermission('mpp.tulis');

const KODE = (list) => list.map((x) => x.kode);
const parseJson = (v, def) => (v == null ? def : typeof v === 'string' ? JSON.parse(v) : v);
const AKTIF_RI = "('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')";

router.get('/konstanta', lihat, (_req, res) =>
  ok(res, { skrining: SKRINING_MPP, asesmen: ASESMEN_MPP, masalah: MASALAH_MPP, rencana_pulang: RENCANA_PULANG_MPP, jenis_catatan: JENIS_CATATAN_MPP, alasan_terminasi: ALASAN_TERMINASI, status: STATUS_MPP }),
);

// ---- Worklist --------------------------------------------------------------------------------
router.get(
  '/worklist',
  lihat,
  validate({ query: z.object({ status: z.enum(['BELUM', ...Object.keys(STATUS_MPP)]).optional(), unit_id: zx.optId(), q: z.string().trim().max(60).optional(), saya: zx.bool().optional() }) }),
  async (req, res) => {
    const { status, unit_id: unitId, q, saya } = req.validQuery;
    const where = [`((k.jenis = 'RI' AND k.status IN ${AKTIF_RI}) OR (mk.id IS NOT NULL AND mk.status NOT IN ('TERMINASI','TIDAK_PERLU') AND k.jenis = 'RI'))`];
    const params = [];
    if (unitId) {
      where.push('k.unit_id = ?');
      params.push(unitId);
    }
    if (status === 'BELUM') where.push('mk.id IS NULL');
    else if (status) {
      where.push('mk.status = ?');
      params.push(status);
    }
    if (saya) {
      where.push('mk.mpp_pengguna_id = ?');
      params.push(req.user.id);
    }
    if (q) {
      where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR k.no_registrasi LIKE ?)');
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      params.push(like, like, like);
    }
    if (isUnitRestricted(req.user)) {
      where.push('k.unit_id IN (?)');
      params.push(req.user.unitIds.map(Number));
    }
    const rows = await query(
      `SELECT k.id AS kunjungan_id, k.no_registrasi, k.status AS kunjungan_status, k.waktu_mulai, k.waktu_daftar, k.waktu_selesai, k.unit_id, u.nama AS unit_nama,
              p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.is_rahasia,
              TIMESTAMPDIFF(YEAR, p.tanggal_lahir, CURDATE()) AS umur_tahun,
              pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, TRIM(CONCAT_WS(' ', d.gelar_depan, d.nama, d.gelar_belakang)) AS dokter_nama,
              CONCAT(km.nama, ' — ', tt.kode) AS bed_nama,
              mk.id AS kasus_id, mk.status AS mpp_status, mk.mpp_nama, mk.mpp_pengguna_id, mk.skrining_skor, mk.estimasi_los_hari, mk.estimasi_pulang AS mpp_estimasi_pulang,
              mk.updated_at AS mpp_diperbarui, rp.estimasi_pulang, rp.order_pulang_at,
              (SELECT MAX(c.waktu) FROM mpp_catatan c WHERE c.kasus_id = mk.id) AS catatan_terakhir,
              EXISTS (SELECT 1 FROM kunjungan kp WHERE kp.pasien_id = k.pasien_id AND kp.jenis = 'RI' AND kp.id <> k.id AND kp.status = 'SELESAI'
                       AND kp.waktu_selesai BETWEEN COALESCE(k.waktu_mulai, k.waktu_daftar) - INTERVAL 30 DAY AND COALESCE(k.waktu_mulai, k.waktu_daftar)) AS readmisi_30
         FROM kunjungan k
         JOIN pasien p ON p.id = k.pasien_id
         JOIN unit u ON u.id = k.unit_id
         JOIN penjamin pj ON pj.id = k.penjamin_id
         LEFT JOIN nakes d ON d.id = k.dokter_id
         LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
         LEFT JOIN kamar km ON km.id = tt.kamar_id
         LEFT JOIN mpp_kasus mk ON mk.kunjungan_id = k.id
         LEFT JOIN ri_rencana_pulang rp ON rp.kunjungan_id = k.id
        WHERE ${where.join(' AND ')}
        ORDER BY FIELD(COALESCE(mk.status, 'BELUM'), 'BELUM', 'SKRINING', 'ASESMEN', 'PERENCANAAN', 'MONITORING', 'TIDAK_PERLU', 'TERMINASI'), k.waktu_mulai
        LIMIT 500`,
      params,
    );
    const hariIni = formatDate();
    return ok(
      res,
      rows.map((r) => {
        const masuk = r.waktu_mulai ?? r.waktu_daftar;
        const los = Math.max(1, hitungMalam(masuk, r.waktu_selesai ?? new Date()));
        const estimasi = r.estimasi_pulang ?? r.mpp_estimasi_pulang;
        return samarkanRahasia(
          {
            ...r,
            readmisi_30: Boolean(Number(r.readmisi_30)),
            umur_tahun: Number(r.umur_tahun),
            los_hari: los,
            estimasi_pulang: estimasi,
            lewat_estimasi: Boolean((estimasi && String(estimasi).slice(0, 10) < hariIni) || (r.estimasi_los_hari && los > Number(r.estimasi_los_hari))),
            saran_skrining: r.kasus_id ? [] : saranSkrining({ umur_tahun: Number(r.umur_tahun), readmisi_30: Number(r.readmisi_30), los_hari: los, estimasi_los: r.estimasi_los_hari }),
          },
          req.user,
        );
      }),
    );
  },
);

// ---- Detail kasus ------------------------------------------------------------------------------
async function muatKasus(kid, conn) {
  const mk = await queryOne('SELECT * FROM mpp_kasus WHERE kunjungan_id = ?', [kid], conn);
  if (!mk) return null;
  return {
    ...mk,
    skrining: parseJson(mk.skrining, []),
    asesmen: parseJson(mk.asesmen, {}),
    masalah: parseJson(mk.masalah, []),
    rencana_pulang: parseJson(mk.rencana_pulang, []),
    perlu_mpp: Boolean(mk.perlu_mpp),
  };
}

router.get('/kunjungan/:kid', lihat, async (req, res) => {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'BACA');
  if (k.jenis !== 'RI') throw ValidationError({ kunjungan_id: 'MPP untuk pasien rawat inap' });
  const kasus = await muatKasus(kid);
  const [catatan, info, rencanaPulangForm] = await Promise.all([
    kasus ? query('SELECT * FROM mpp_catatan WHERE kasus_id = ? ORDER BY waktu DESC, id DESC', [kasus.id]) : [],
    queryOne(
      `SELECT k.id, k.no_registrasi, k.status, k.waktu_mulai, k.waktu_daftar, k.waktu_selesai, k.keluhan_utama, k.cara_pulang,
              u.nama AS unit_nama, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, kl.nama AS kelas_nama,
              TRIM(CONCAT_WS(' ', d.gelar_depan, d.nama, d.gelar_belakang)) AS dokter_nama, CONCAT(km.nama, ' — ', tt.kode) AS bed_nama,
              p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alamat, TIMESTAMPDIFF(YEAR, p.tanggal_lahir, CURDATE()) AS umur_tahun,
              rp.estimasi_pulang, rp.estimasi_sumber, rp.order_pulang_at, rp.keluar_ruang_at,
              (SELECT GROUP_CONCAT(CONCAT(dg.icd10_kode, ' ', COALESCE(ic.nama, '')) ORDER BY dg.tipe = 'PRIMER' DESC, dg.id SEPARATOR '; ')
                 FROM diagnosa dg LEFT JOIN icd10 ic ON ic.kode = dg.icd10_kode WHERE dg.kunjungan_id = k.id) AS diagnosis,
              (SELECT tg.total FROM tagihan tg WHERE tg.kunjungan_id = k.id) AS biaya_berjalan,
              EXISTS (SELECT 1 FROM kunjungan kp WHERE kp.pasien_id = k.pasien_id AND kp.jenis = 'RI' AND kp.id <> k.id AND kp.status = 'SELESAI'
                       AND kp.waktu_selesai BETWEEN COALESCE(k.waktu_mulai, k.waktu_daftar) - INTERVAL 30 DAY AND COALESCE(k.waktu_mulai, k.waktu_daftar)) AS readmisi_30
         FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id JOIN penjamin pj ON pj.id = k.penjamin_id
         LEFT JOIN kelas kl ON kl.id = k.kelas_id LEFT JOIN nakes d ON d.id = k.dokter_id
         LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id
         LEFT JOIN ri_rencana_pulang rp ON rp.kunjungan_id = k.id
        WHERE k.id = ?`,
      [kid],
    ),
    queryOne(
      `SELECT a.id, a.waktu, a.data FROM asesmen a JOIN form_template ft ON ft.id = a.template_id
        WHERE a.kunjungan_id = ? AND ft.kode = 'RENCANA_PULANG' AND a.deleted_at IS NULL ORDER BY a.waktu DESC LIMIT 1`,
      [kid],
    ),
  ]);
  const masuk = info?.waktu_mulai ?? info?.waktu_daftar;
  const los = masuk ? Math.max(1, hitungMalam(masuk, info.waktu_selesai ?? new Date())) : null;
  return ok(res, {
    kasus,
    catatan,
    kunjungan: info ? { ...info, los_hari: los, readmisi_30: Boolean(Number(info.readmisi_30)) } : null,
    form_rencana_pulang: rencanaPulangForm ? { ...rencanaPulangForm, data: parseJson(rencanaPulangForm.data, {}) } : null,
    saran_skrining: info ? saranSkrining({ umur_tahun: Number(info.umur_tahun), readmisi_30: Number(info.readmisi_30), los_hari: los, estimasi_los: kasus?.estimasi_los_hari }) : [],
  });
});

/** Kunjungan RI yang boleh ditulis + kasus terkunci (dibuat bila belum ada). */
async function siapkanKasus(req, conn, { buat = false } = {}) {
  const kid = paramId(req, 'kid');
  const k = await kunjunganAkses(req, kid, 'TULIS', conn);
  if (k.jenis !== 'RI') throw ValidationError({ kunjungan_id: 'MPP untuk pasien rawat inap' });
  let mk = await queryOne('SELECT * FROM mpp_kasus WHERE kunjungan_id = ? FOR UPDATE', [kid], conn);
  if (!mk && buat) {
    await query('INSERT INTO mpp_kasus (kunjungan_id, pasien_id, mpp_pengguna_id, mpp_nama, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?)', [kid, k.pasien_id, req.user.id, req.user.nama ?? null, req.user.id, req.user.id], conn);
    mk = await queryOne('SELECT * FROM mpp_kasus WHERE kunjungan_id = ? FOR UPDATE', [kid], conn);
  }
  if (!mk) throw Conflict('Skrining MPP belum dilakukan');
  if (mk.status === 'TERMINASI') throw Conflict('Kasus MPP sudah diterminasi');
  return { k, mk: { ...mk, perlu_mpp: Boolean(mk.perlu_mpp), asesmen: parseJson(mk.asesmen, null), rencana: mk.rencana } };
}

const kodeArray = (list, maks) => z.array(z.enum(KODE(list))).max(maks).transform((a) => [...new Set(a)]);

router.put('/kunjungan/:kid/skrining', tulis, validate({ body: z.object({ kriteria: kodeArray(SKRINING_MPP, 30), catatan: zx.optStr(500) }) }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const { k, mk } = await siapkanKasus(req, conn, { buat: true });
    const perlu = b.kriteria.length > 0;
    const status = statusSetelah('skrining', { ...mk, perlu_mpp: perlu });
    await query(
      'UPDATE mpp_kasus SET skrining = ?, skrining_skor = ?, skrining_catatan = ?, skrining_at = ?, perlu_mpp = ?, status = ?, updated_by = ? WHERE id = ?',
      [JSON.stringify(b.kriteria), b.kriteria.length, b.catatan ?? null, formatDateTime(), perlu ? 1 : 0, status, req.user.id, mk.id],
      conn,
    );
    return { id: mk.id, kid: k.id, status };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'mpp_skrining', entitasId: out.id, data: { kunjungan_id: out.kid, ...b, status: out.status } });
  return ok(res, await muatKasus(out.kid));
});

const asesmenSchema = z.object({
  asesmen: z.partialRecord(z.enum(KODE(ASESMEN_MPP)), z.string().trim().max(1000)).refine((a) => Object.values(a).some((v) => v), 'Isi minimal satu aspek asesmen'),
  masalah: kodeArray(MASALAH_MPP, 20),
  masalah_catatan: zx.optStr(1000),
});
router.put('/kunjungan/:kid/asesmen', tulis, validate({ body: asesmenSchema }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const { k, mk } = await siapkanKasus(req, conn);
    if (!mk.perlu_mpp) throw Conflict('Hasil skrining: pasien tidak memerlukan MPP');
    const status = statusSetelah('asesmen', mk);
    const isi = Object.fromEntries(Object.entries(b.asesmen).filter(([, v]) => v));
    await query('UPDATE mpp_kasus SET asesmen = ?, asesmen_at = ?, masalah = ?, masalah_catatan = ?, status = ?, updated_by = ? WHERE id = ?', [
      JSON.stringify(isi), formatDateTime(), JSON.stringify(b.masalah), b.masalah_catatan ?? null, status, req.user.id, mk.id,
    ], conn);
    return { id: mk.id, kid: k.id };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'mpp_asesmen', entitasId: out.id, data: { kunjungan_id: out.kid, masalah: b.masalah } });
  return ok(res, await muatKasus(out.kid));
});

const rencanaSchema = z
  .object({
    rencana: zx.str(5000, 'Perencanaan manajemen pelayanan wajib diisi'),
    tujuan: zx.optStr(1000),
    estimasi_los_hari: zx.optNum(z.number().int('Bilangan bulat').min(1, 'Minimal 1 hari').max(365, 'Maksimal 365 hari')),
    estimasi_pulang: zx.optDate(),
    rencana_pulang: kodeArray(RENCANA_PULANG_MPP, 20).default([]),
  });
router.put('/kunjungan/:kid/rencana', tulis, validate({ body: rencanaSchema }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const { k, mk } = await siapkanKasus(req, conn);
    if (!mk.perlu_mpp) throw Conflict('Hasil skrining: pasien tidak memerlukan MPP');
    if (!mk.asesmen) throw Conflict('Lengkapi asesmen MPP terlebih dahulu');
    const masuk = String(k.waktu_mulai ?? k.waktu_daftar).slice(0, 10);
    // Estimasi pulang diturunkan dari LOS bila hanya LOS yang diisi (dan sebaliknya).
    let estimasi = b.estimasi_pulang ?? null;
    let los = b.estimasi_los_hari ?? null;
    if (!estimasi && los) {
      const d = new Date(`${masuk}T12:00:00`);
      d.setDate(d.getDate() + los);
      estimasi = formatDate(d);
    } else if (estimasi && !los) los = Math.max(1, hitungMalam(`${masuk} 12:00:00`, `${estimasi} 12:00:00`));
    if (estimasi && estimasi < masuk) throw ValidationError({ estimasi_pulang: 'Estimasi pulang sebelum tanggal masuk' });
    await query('UPDATE mpp_kasus SET rencana = ?, tujuan = ?, estimasi_los_hari = ?, estimasi_pulang = ?, rencana_pulang = ?, status = ?, updated_by = ? WHERE id = ?', [
      b.rencana, b.tujuan ?? null, los, estimasi, JSON.stringify(b.rencana_pulang), statusSetelah('rencana', mk), req.user.id, mk.id,
    ], conn);
    // Satu sumber estimasi pulang untuk papan okupansi & rencana pulang (bed management).
    if (estimasi && k.status !== 'SELESAI') await simpanEstimasi(k.id, { estimasi_pulang: estimasi, sumber: 'MPP' }, req.user, conn);
    return { id: mk.id, kid: k.id };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'mpp_rencana', entitasId: out.id, data: { kunjungan_id: out.kid, ...b } });
  return ok(res, await muatKasus(out.kid));
});

router.post('/kunjungan/:kid/ambil', tulis, async (req, res) => {
  const out = await transaction(async (conn) => {
    const { k, mk } = await siapkanKasus(req, conn, { buat: true });
    await query('UPDATE mpp_kasus SET mpp_pengguna_id = ?, mpp_nama = ?, updated_by = ? WHERE id = ?', [req.user.id, req.user.nama ?? null, req.user.id, mk.id], conn);
    return { id: mk.id, kid: k.id };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'mpp_kasus', entitasId: out.id, data: { ambil: req.user.id } });
  return ok(res, await muatKasus(out.kid));
});

const catatanSchema = z.object({
  waktu: z.preprocess((v) => (v === '' || v == null ? undefined : v), zx.datetimeLalu().optional()),
  jenis: z.enum(Object.keys(JENIS_CATATAN_MPP), { error: 'Jenis catatan wajib dipilih' }),
  isi: zx.str(5000, 'Isi catatan wajib diisi'),
});
router.post('/kunjungan/:kid/catatan', tulis, validate({ body: catatanSchema }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const { mk } = await siapkanKasus(req, conn);
    if (!mk.perlu_mpp) throw Conflict('Hasil skrining: pasien tidak memerlukan MPP');
    const r = await query('INSERT INTO mpp_catatan (kasus_id, waktu, jenis, isi, petugas_id, petugas_nama) VALUES (?, ?, ?, ?, ?, ?)', [
      mk.id, b.waktu ?? formatDateTime(), b.jenis, b.isi, req.user.id, req.user.nama ?? null,
    ], conn);
    await query('UPDATE mpp_kasus SET updated_by = ? WHERE id = ?', [req.user.id, mk.id], conn);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'mpp_catatan', entitasId: out, data: b });
  return created(res, await queryOne('SELECT * FROM mpp_catatan WHERE id = ?', [out]));
});

router.delete('/catatan/:id', tulis, async (req, res) => {
  const id = paramId(req);
  const c = await queryOne('SELECT c.*, mk.kunjungan_id FROM mpp_catatan c JOIN mpp_kasus mk ON mk.id = c.kasus_id WHERE c.id = ?', [id]);
  if (!c) throw NotFound('Catatan MPP');
  await kunjunganAkses(req, c.kunjungan_id, 'TULIS');
  if (Number(c.petugas_id) !== Number(req.user.id)) throw Forbidden('Hanya penulis yang dapat menghapus catatan');
  if (Date.now() - new Date(String(c.created_at).replace(' ', 'T')).getTime() > 24 * 3_600_000) throw Conflict('Catatan lebih dari 24 jam tidak dapat dihapus — tambahkan catatan koreksi');
  await query('DELETE FROM mpp_catatan WHERE id = ?', [id]);
  await audit(req, { aksi: 'DELETE', entitas: 'mpp_catatan', entitasId: id, data: { data_lama: c } });
  return ok(res, { id });
});

const terminasiSchema = z.object({
  alasan: z.enum(Object.keys(ALASAN_TERMINASI), { error: 'Alasan terminasi wajib dipilih' }),
  kepuasan: z.preprocess((v) => (v === '' ? null : v), z.enum(['PUAS', 'TIDAK_PUAS', 'ABSTAIN']).nullable().optional()),
  catatan: zx.optStr(1000),
});
router.post('/kunjungan/:kid/terminasi', tulis, validate({ body: terminasiSchema }), async (req, res) => {
  const b = req.body;
  const out = await transaction(async (conn) => {
    const { k, mk } = await siapkanKasus(req, conn);
    await query("UPDATE mpp_kasus SET status = 'TERMINASI', terminasi_at = ?, terminasi_alasan = ?, terminasi_kepuasan = ?, terminasi_catatan = ?, updated_by = ? WHERE id = ?", [
      formatDateTime(), b.alasan, b.kepuasan ?? null, b.catatan ?? null, req.user.id, mk.id,
    ], conn);
    return { id: mk.id, kid: k.id };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'mpp_terminasi', entitasId: out.id, data: { kunjungan_id: out.kid, ...b } });
  return ok(res, await muatKasus(out.kid));
});

export default { prefix: '/mpp', router };
