/**
 * CLINICAL PATHWAY — /api/v1/pathway  (data INM 10: kepatuhan terhadap alur klinis)
 *
 * Master:
 *   GET    /                      daftar pathway (q, aktif)
 *   GET    /:id                   detail + aktivitas per hari
 *   POST   /    PATCH /:id        (pathway.kelola)
 *   PUT    /:id/aktivitas         ganti daftar aktivitas (versi naik bila sudah dipakai)
 * Pasien:
 *   GET    /saran?kunjungan_id=   pathway yang cocok dengan diagnosis primer
 *   GET    /kunjungan/:kid        pathway aktif + checklist + kepatuhan
 *   POST   /kunjungan/:kid        { pathway_id, mulai_tanggal? } terapkan ke pasien RI
 *   PUT    /pasien/:ppid/checklist { aktivitas_id, status YA|TIDAK|NA, varian_alasan }
 *   POST   /pasien/:ppid/status    { status SELESAI|KELUAR_PATHWAY, alasan_keluar }
 * Laporan:
 *   GET    /laporan?dari=&sampai= kepatuhan per pathway, LOS aktual vs target, varian terbanyak
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { emitTo } from '../../realtime/socket.js';
import { formatDate } from '../../utils/date.js';
import { kunjunganAkses } from '../klinis-common/akses.js';

const router = Router();
router.use(requireAuth);

const KATEGORI = ['ASESMEN', 'PENUNJANG', 'TINDAKAN', 'OBAT', 'DIET', 'EDUKASI', 'MOBILISASI', 'OUTCOME', 'LAINNYA'];
const tgl = (v, def) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : def);

/** Hitung kepatuhan: YA / (YA + TIDAK) untuk aktivitas wajib (NA tidak dihitung). */
export function hitungKepatuhan(checklist) {
  const wajib = checklist.filter((c) => c.wajib);
  const ya = wajib.filter((c) => c.status === 'YA').length;
  const tidak = wajib.filter((c) => c.status === 'TIDAK').length;
  return { ya, tidak, belum: wajib.filter((c) => !c.status).length, persen: ya + tidak ? Math.round((ya / (ya + tidak)) * 1000) / 10 : null };
}

// ---- Master ---------------------------------------------------------------------------
router.get('/', requirePermission('pathway.kelola', 'rme.lihat'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const rows = await query(
    `SELECT p.*, p.id AS value, CONCAT(p.kode, ' — ', p.nama) AS label, i.nama AS icd10_nama, (SELECT COUNT(*) FROM pathway_aktivitas a WHERE a.pathway_id = p.id AND a.aktif = 1) AS jumlah_aktivitas,
            (SELECT COUNT(*) FROM pathway_pasien pp WHERE pp.pathway_id = p.id) AS jumlah_pasien
       FROM pathway p LEFT JOIN icd10 i ON i.kode = p.icd10_kode
      WHERE 1=1 ${q ? 'AND (p.nama LIKE ? OR p.kode LIKE ? OR p.icd10_kode LIKE ?)' : ''} ${req.query.aktif === 'true' ? 'AND p.aktif = 1' : ''}
      ORDER BY p.nama LIMIT 200`,
    q ? [likeParam(q), likeParam(q), `${q.replace(/[\\%_]/g, '\\$&')}%`] : [],
  );
  return ok(res, rows);
});

async function detail(id) {
  const p = await queryOne('SELECT p.*, i.nama AS icd10_nama FROM pathway p LEFT JOIN icd10 i ON i.kode = p.icd10_kode WHERE p.id = ?', [id]);
  if (!p) throw NotFound('Clinical pathway');
  p.aktivitas = await query('SELECT * FROM pathway_aktivitas WHERE pathway_id = ? AND aktif = 1 ORDER BY hari_ke, urutan, id', [id]);
  return p;
}
router.get('/saran', requirePermission('rme.lihat'), async (req, res) => {
  const k = await kunjunganAkses(req, Number(req.query.kunjungan_id), 'BACA');
  const rows = await query(
    `SELECT DISTINCT p.id, p.kode, p.nama, p.icd10_kode, p.los_target_hari FROM diagnosa d JOIN pathway p ON p.aktif = 1 AND p.icd10_kode IS NOT NULL
      AND (d.icd10_kode = p.icd10_kode OR d.icd10_kode LIKE CONCAT(p.icd10_kode, '.%')) WHERE d.kunjungan_id = ? ORDER BY p.nama`,
    [k.id],
  );
  return ok(res, rows);
});
router.get('/:id', requirePermission('pathway.kelola', 'rme.lihat'), async (req, res) => ok(res, await detail(paramId(req))));

const pathwaySchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_.-]{2,30}$/, 'Kode 2–30 karakter (huruf besar, angka, _ . -)'),
  nama: zx.str(150),
  icd10_kode: zx.optStr(10),
  los_target_hari: zx.num(z.number().int().min(1).max(60)),
  aktif: zx.bool().default(true),
});

router.post('/', requirePermission('pathway.kelola'), validate({ body: pathwaySchema }), async (req, res) => {
  const b = req.body;
  if (b.icd10_kode && !(await queryOne('SELECT kode FROM icd10 WHERE kode = ?', [b.icd10_kode]))) throw ValidationError({ icd10_kode: 'Kode ICD-10 tidak dikenal' });
  const r = await query('INSERT INTO pathway (kode, nama, icd10_kode, los_target_hari, aktif) VALUES (?, ?, ?, ?, ?)', [b.kode, b.nama, b.icd10_kode ?? null, b.los_target_hari, b.aktif ? 1 : 0]);
  await audit(req, { aksi: 'CREATE', entitas: 'pathway', entitasId: r.insertId, data: b });
  return created(res, await detail(r.insertId));
});

router.patch('/:id', requirePermission('pathway.kelola'), validate({ body: partialUpdate(pathwaySchema) }), async (req, res) => {
  const id = paramId(req);
  await detail(id);
  const b = req.body;
  if (b.icd10_kode && !(await queryOne('SELECT kode FROM icd10 WHERE kode = ?', [b.icd10_kode]))) throw ValidationError({ icd10_kode: 'Kode ICD-10 tidak dikenal' });
  const e = Object.entries(b).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v]);
  if (e.length) await query(`UPDATE pathway SET ${e.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...e.map(([, v]) => v), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'pathway', entitasId: id, data: b });
  return ok(res, await detail(id));
});

const aktivitasSchema = z.object({
  aktivitas: z
    .array(z.object({ id: zx.optId(), hari_ke: zx.num(z.number().int().min(1).max(60)), kategori: z.enum(KATEGORI), uraian: zx.str(255), wajib: zx.bool().default(true), urutan: zx.numOr(0, z.number().int()) }))
    .min(1, 'Minimal satu aktivitas')
    .max(300),
});

router.put('/:id/aktivitas', requirePermission('pathway.kelola'), validate({ body: aktivitasSchema }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const p = await queryOne('SELECT * FROM pathway WHERE id = ? FOR UPDATE', [id], conn);
    if (!p) throw NotFound('Clinical pathway');
    const lama = await query('SELECT id FROM pathway_aktivitas WHERE pathway_id = ? AND aktif = 1', [id], conn);
    const dipertahankan = new Set(req.body.aktivitas.filter((a) => a.id).map((a) => a.id));
    // Aktivitas lama yang dihapus → nonaktif (checklist pasien yang sudah ada tetap utuh).
    const hapus = lama.map((r) => r.id).filter((x) => !dipertahankan.has(x));
    if (hapus.length) await query('UPDATE pathway_aktivitas SET aktif = 0 WHERE id IN (?)', [hapus], conn);
    for (const a of req.body.aktivitas) {
      if (a.id && lama.some((r) => r.id === a.id)) {
        await query('UPDATE pathway_aktivitas SET hari_ke = ?, kategori = ?, uraian = ?, wajib = ?, urutan = ? WHERE id = ? AND pathway_id = ?', [a.hari_ke, a.kategori, a.uraian, a.wajib ? 1 : 0, a.urutan, a.id, id], conn);
      } else {
        await query('INSERT INTO pathway_aktivitas (pathway_id, hari_ke, kategori, uraian, wajib, urutan) VALUES (?, ?, ?, ?, ?, ?)', [id, a.hari_ke, a.kategori, a.uraian, a.wajib ? 1 : 0, a.urutan], conn);
      }
    }
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM pathway_pasien WHERE pathway_id = ?', [id], conn);
    if (Number(n) > 0) await query('UPDATE pathway SET versi = versi + 1 WHERE id = ?', [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'pathway_aktivitas', entitasId: id, data: { jumlah: req.body.aktivitas.length } });
  return ok(res, await detail(id));
});

// ---- Per pasien -----------------------------------------------------------------------
async function pathwayPasien(kid) {
  const list = await query(
    `SELECT pp.*, p.kode, p.nama, p.icd10_kode, p.los_target_hari, k.waktu_selesai AS kunjungan_selesai
       FROM pathway_pasien pp JOIN pathway p ON p.id = pp.pathway_id JOIN kunjungan k ON k.id = pp.kunjungan_id
      WHERE pp.kunjungan_id = ? ORDER BY pp.status = 'AKTIF' DESC, pp.id DESC`,
    [kid],
  );
  for (const pp of list) {
    const akt = await query(
      `SELECT a.*, c.status, c.varian_alasan, c.updated_at AS dicatat_at FROM pathway_aktivitas a
         LEFT JOIN pathway_checklist c ON c.aktivitas_id = a.id AND c.pathway_pasien_id = ?
        WHERE a.pathway_id = ? AND (a.aktif = 1 OR c.id IS NOT NULL) ORDER BY a.hari_ke, a.urutan, a.id`,
      [pp.id, pp.pathway_id],
    );
    const mulai = new Date(`${String(pp.mulai_tanggal).slice(0, 10)}T00:00:00`);
    // Pasien sudah pulang → hari rawat berhenti di tanggal pulang (bukan terus bertambah,
    // yang membuat aktivitas hari berikutnya ikut dihitung "belum" pada kepatuhan).
    const acuan = pp.kunjungan_selesai ? new Date(String(pp.kunjungan_selesai).replace(' ', 'T')).getTime() : Date.now();
    pp.hari_ke_sekarang = Math.max(1, Math.floor((acuan - mulai.getTime()) / 86_400_000) + 1);
    delete pp.kunjungan_selesai;
    pp.aktivitas = akt.map((a) => ({ ...a, wajib: Boolean(a.wajib) }));
    pp.kepatuhan = hitungKepatuhan(pp.aktivitas.filter((a) => a.hari_ke <= pp.hari_ke_sekarang));
  }
  return list;
}

router.get('/kunjungan/:kid', requirePermission('rme.lihat', 'pathway.kelola'), async (req, res) => {
  const k = await kunjunganAkses(req, paramId(req, 'kid'), 'BACA');
  return ok(res, await pathwayPasien(k.id));
});

router.post(
  '/kunjungan/:kid',
  requirePermission('rme.tulis', 'pathway.kelola'),
  validate({ body: z.object({ pathway_id: zx.id('Pilih pathway'), mulai_tanggal: zx.optDate() }) }),
  async (req, res) => {
    const k = await kunjunganAkses(req, paramId(req, 'kid'), 'TULIS');
    if (k.jenis !== 'RI') throw Conflict('Clinical pathway diterapkan untuk pasien rawat inap');
    const p = await queryOne('SELECT id FROM pathway WHERE id = ? AND aktif = 1', [req.body.pathway_id]);
    if (!p) throw NotFound('Clinical pathway');
    const mulai = req.body.mulai_tanggal ?? String(k.waktu_mulai ?? k.waktu_daftar).slice(0, 10);
    try {
      await query('INSERT INTO pathway_pasien (kunjungan_id, pathway_id, mulai_tanggal, created_by) VALUES (?, ?, ?, ?)', [k.id, p.id, mulai, req.user.id]);
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw Conflict('Pathway ini sudah diterapkan pada kunjungan ini');
      throw e;
    }
    emitTo(`kunjungan:${k.id}`, 'rme:update', { kunjunganId: k.id, tipe: 'pathway' });
    await audit(req, { aksi: 'CREATE', entitas: 'pathway_pasien', entitasId: k.id, data: req.body });
    return created(res, await pathwayPasien(k.id));
  },
);

async function ambilPP(req, ppid, aksi) {
  const pp = await queryOne('SELECT * FROM pathway_pasien WHERE id = ?', [ppid]);
  if (!pp) throw NotFound('Pathway pasien');
  const k = await kunjunganAkses(req, pp.kunjungan_id, aksi);
  return { pp, k };
}

router.put(
  '/pasien/:ppid/checklist',
  requirePermission('rme.tulis', 'pathway.kelola'),
  validate({ body: z.object({ aktivitas_id: zx.id(), status: z.enum(['YA', 'TIDAK', 'NA']), varian_alasan: zx.optStr(255), petugas_id: zx.optId() }) }),
  async (req, res) => {
    const { pp, k } = await ambilPP(req, paramId(req, 'ppid'), 'TULIS');
    if (pp.status !== 'AKTIF') throw Conflict('Pathway pasien sudah tidak aktif');
    const b = req.body;
    if (b.status === 'TIDAK' && !(b.varian_alasan && b.varian_alasan.length >= 3)) throw ValidationError({ varian_alasan: 'Aktivitas tidak dilakukan = VARIAN, alasan wajib diisi' });
    const akt = await queryOne('SELECT id FROM pathway_aktivitas WHERE id = ? AND pathway_id = ?', [b.aktivitas_id, pp.pathway_id]);
    if (!akt) throw NotFound('Aktivitas pathway');
    const petugas = req.user.nakesId ?? b.petugas_id ?? null;
    await query(
      `INSERT INTO pathway_checklist (pathway_pasien_id, aktivitas_id, status, varian_alasan, petugas_id, updated_by) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), varian_alasan = VALUES(varian_alasan), petugas_id = VALUES(petugas_id), updated_by = VALUES(updated_by)`,
      [pp.id, b.aktivitas_id, b.status, b.status === 'TIDAK' ? b.varian_alasan : b.varian_alasan ?? null, petugas, req.user.id],
    );
    emitTo(`kunjungan:${k.id}`, 'rme:update', { kunjunganId: k.id, tipe: 'pathway' });
    await audit(req, { aksi: 'UPDATE', entitas: 'pathway_checklist', entitasId: pp.id, data: { aktivitas_id: b.aktivitas_id, status: b.status, varian_alasan: b.varian_alasan ?? null } });
    return ok(res, await pathwayPasien(k.id));
  },
);

router.post(
  '/pasien/:ppid/status',
  requirePermission('rme.tulis', 'pathway.kelola'),
  validate({ body: z.object({ status: z.enum(['SELESAI', 'KELUAR_PATHWAY']), alasan_keluar: zx.optStr(255) }) }),
  async (req, res) => {
    const { pp, k } = await ambilPP(req, paramId(req, 'ppid'), 'TULIS');
    if (pp.status !== 'AKTIF') throw Conflict('Pathway pasien sudah tidak aktif');
    if (req.body.status === 'KELUAR_PATHWAY' && !req.body.alasan_keluar) throw ValidationError({ alasan_keluar: 'Alasan keluar dari pathway wajib diisi' });
    await query('UPDATE pathway_pasien SET status = ?, alasan_keluar = ? WHERE id = ?', [req.body.status, req.body.alasan_keluar ?? null, pp.id]);
    emitTo(`kunjungan:${k.id}`, 'rme:update', { kunjunganId: k.id, tipe: 'pathway' });
    await audit(req, { aksi: 'UPDATE', entitas: 'pathway_pasien', entitasId: pp.id, data: req.body });
    return ok(res, await pathwayPasien(k.id));
  },
);

// ---- Laporan (INM 10) -------------------------------------------------------------------
router.get('/laporan/kepatuhan', requirePermission('pathway.kelola', 'mutu.lihat', 'laporan.klinis'), async (req, res) => {
  const dari = tgl(req.query.dari, formatDate(new Date(Date.now() - 30 * 86_400_000)));
  const sampai = tgl(req.query.sampai, formatDate());
  if (dari > sampai) throw ValidationError({ dari: 'Tanggal awal melewati tanggal akhir' });
  const rows = await query(
    // LOS dihitung per pasien di subquery: rata-rata langsung di atas JOIN checklist
    // membuat pasien dengan checklist lebih banyak berbobot lebih besar.
    `SELECT p.id, p.kode, p.nama, p.los_target_hari, COUNT(*) AS pasien,
            SUM(x.ya) AS ya, SUM(x.tidak) AS tidak, AVG(x.los) AS los_rata
       FROM (SELECT pp.id, pp.pathway_id,
                    DATEDIFF(COALESCE(k.waktu_selesai, NOW()), COALESCE(k.waktu_mulai, k.waktu_daftar)) AS los,
                    (SELECT COUNT(*) FROM pathway_checklist c JOIN pathway_aktivitas a ON a.id = c.aktivitas_id
                      WHERE c.pathway_pasien_id = pp.id AND a.wajib = 1 AND c.status = 'YA') AS ya,
                    (SELECT COUNT(*) FROM pathway_checklist c JOIN pathway_aktivitas a ON a.id = c.aktivitas_id
                      WHERE c.pathway_pasien_id = pp.id AND a.wajib = 1 AND c.status = 'TIDAK') AS tidak
               FROM pathway_pasien pp JOIN kunjungan k ON k.id = pp.kunjungan_id
              WHERE pp.mulai_tanggal BETWEEN ? AND ?) x
       JOIN pathway p ON p.id = x.pathway_id
      GROUP BY p.id ORDER BY p.nama`,
    [dari, sampai],
  );
  const varian = await query(
    `SELECT a.uraian, c.varian_alasan, COUNT(*) AS jumlah FROM pathway_checklist c JOIN pathway_aktivitas a ON a.id = c.aktivitas_id
       JOIN pathway_pasien pp ON pp.id = c.pathway_pasien_id
      WHERE c.status = 'TIDAK' AND pp.mulai_tanggal BETWEEN ? AND ? GROUP BY a.uraian, c.varian_alasan ORDER BY jumlah DESC LIMIT 20`,
    [dari, sampai],
  );
  const items = rows.map((r) => {
    const ya = Number(r.ya ?? 0);
    const tidak = Number(r.tidak ?? 0);
    return { ...r, pasien: Number(r.pasien), ya, tidak, kepatuhan: ya + tidak ? Math.round((ya / (ya + tidak)) * 1000) / 10 : null, los_rata: r.los_rata == null ? null : Math.round(Number(r.los_rata) * 10) / 10 };
  });
  const totYa = items.reduce((s, r) => s + r.ya, 0);
  const totTidak = items.reduce((s, r) => s + r.tidak, 0);
  return ok(res, { dari, sampai, items, varian, kepatuhan_total: totYa + totTidak ? Math.round((totYa / (totYa + totTidak)) * 1000) / 10 : null });
});


export default { prefix: '/pathway', router };
