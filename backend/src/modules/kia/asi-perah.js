/**
 * ASI PERAH — label, penyimpanan, pemberian dengan pencocokan bayi–ibu (N3-14, migrasi 748).
 * Dipasang di router /kia (kia/module.js → pasangRuteAsi).
 *
 *   GET  /kia/asi/aturan                       batas simpan per kondisi (CDC 2024, dapat diubah)
 *   PUT  /kia/asi/aturan                       ubah batas simpan (asi.kelola)
 *   GET  /kia/asi/bayi/:pasienId               bayi + pasangan ibu + saran ibu (data kelahiran) + kantong + pemberian
 *   POST /kia/asi/pasangan                     tetapkan ibu bayi (data kelahiran / verifikasi manual)
 *   GET  /kia/asi/kantong?status=&bayi_pasien_id=&q=   daftar (status PERLU_DIMUSNAHKAN = tersimpan & kedaluwarsa)
 *   POST /kia/asi/kantong                      catat ASI perah baru → nomor label (barcode)
 *   GET  /kia/asi/kantong/:id                  detail + riwayat + log pindai (juga sumber cetak label)
 *   POST /kia/asi/kantong/:id/simpan           pindah kondisi / lokasi simpan (kedaluwarsa dihitung ulang)
 *   POST /kia/asi/kantong/:id/buang            pemusnahan (kedaluwarsa, terkontaminasi, …)
 *   POST /kia/asi/beri                         pindai gelang bayi + label ASI → pemberian
 *
 * Aturan pencocokan: label ASI harus milik pasangan ibu–bayi yang sama dengan bayi yang gelangnya
 * dipindai. ASI DONOR TIDAK didukung (PP 33/2012 Ps. 11: donor ASI butuh permintaan ibu kandung/keluarga,
 * identitas & kondisi kesehatan donor diketahui, persetujuan tertulis) — sistem menolak ASI milik ibu
 * lain. Setiap pindai (lolos/gagal) tercatat di asi_pindai_log.
 */
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { maskPribadi } from '../../core/mask.js';
import { formatDateTime } from '../../utils/date.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { KONDISI, KONDISI_AWAL, LABEL_KONDISI, kedaluwarsaAwal, hitungPindah, periksaPemberian } from './asi.rules.js';

const LIHAT = requirePermission('asi.lihat', 'asi.catat', 'asi.kelola');
const CATAT = requirePermission('asi.catat');
const KELOLA = requirePermission('asi.kelola');

const STATUS_AKTIF_KUNJUNGAN = "('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI')";
const RUTE = ['DOT', 'CANGKIR', 'SENDOK', 'SONDE', 'LAINNYA'];
const ALASAN_BUANG = ['KEDALUWARSA', 'TERKONTAMINASI', 'RUSAK', 'TIDAK_DIPERLUKAN', 'LAINNYA'];
const normKode = (s) => String(s ?? '').replace(/\s+/g, '').toUpperCase();

async function aturanMap(conn) {
  const rows = await query('SELECT kondisi, label, batas_jam, dihitung_dari, suhu_keterangan, sumber FROM asi_aturan_simpan', [], conn);
  return Object.fromEntries(rows.map((r) => [r.kondisi, { ...r, batas_jam: Number(r.batas_jam) }]));
}

/** Kunjungan aktif terbaru bayi — wajib ada untuk mencatat/memberi ASI. */
async function kunjunganAktifBayi(conn, bayiId) {
  return queryOne(`SELECT id, no_registrasi, unit_id FROM kunjungan WHERE pasien_id = ? AND status IN ${STATUS_AKTIF_KUNJUNGAN} ORDER BY waktu_daftar DESC LIMIT 1`, [bayiId], conn);
}

const SELECT_KANTONG = `
  SELECT a.*, pb.no_rm AS bayi_no_rm, pb.nama AS bayi_nama, pb.tanggal_lahir AS bayi_tanggal_lahir, pb.jenis_kelamin AS bayi_jenis_kelamin,
         pi.no_rm AS ibu_no_rm, pi.nama AS ibu_nama, u.nama AS unit_nama, ap.sumber AS pasangan_sumber,
         (a.status = 'TERSIMPAN' AND a.kedaluwarsa_at < NOW()) AS kedaluwarsa
    FROM asi_kantong a
    JOIN asi_pasangan ap ON ap.id = a.pasangan_id
    JOIN pasien pb ON pb.id = a.bayi_pasien_id
    JOIN pasien pi ON pi.id = a.ibu_pasien_id
    LEFT JOIN kunjungan k ON k.id = a.kunjungan_id
    LEFT JOIN unit u ON u.id = k.unit_id`;

async function kantongDenganAkses(req, id, conn) {
  const a = await queryOne(`${SELECT_KANTONG} WHERE a.id = ?`, [id], conn);
  if (!a) throw NotFound('Kantong ASI');
  await assertAksesPasien(req.user, a.bayi_pasien_id, { req, sumber: 'ASI perah' });
  return a;
}

async function catatPindai({ kantongId, bayiId, scanGelang, scanLabel, hasil, alasan, petugasId }) {
  await query(
    'INSERT INTO asi_pindai_log (kantong_id, bayi_pasien_id, scan_gelang, scan_label, hasil, alasan, petugas_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [kantongId ?? null, bayiId ?? null, scanGelang?.slice(0, 64) ?? null, scanLabel?.slice(0, 64) ?? null, hasil, alasan?.slice(0, 255) ?? null, petugasId],
  );
}

const waktuOpsional = () => z.preprocess((v) => (v === '' || v == null ? undefined : v), zx.datetimeLalu().optional());

export function pasangRuteAsi(router) {
  // ===========================================================================
  // ATURAN BATAS SIMPAN
  // ===========================================================================
  router.get('/asi/aturan', LIHAT, async (_req, res) => ok(res, Object.values(await aturanMap())));

  const aturanSchema = z.object({
    items: z
      .array(z.object({
        kondisi: z.enum(KONDISI),
        batas_jam: zx.num(z.number().positive('Harus lebih dari 0').max(8784, 'Maksimal 8784 jam (1 tahun)')),
        suhu_keterangan: zx.optStr(60),
        sumber: zx.optStr(255),
      }))
      .min(1)
      .max(KONDISI.length)
      .refine((a) => new Set(a.map((x) => x.kondisi)).size === a.length, 'Kondisi tidak boleh ganda'),
  });
  router.put('/asi/aturan', KELOLA, validate({ body: aturanSchema }), async (req, res) => {
    await transaction(async (conn) => {
      for (const it of req.body.items) {
        await query('UPDATE asi_aturan_simpan SET batas_jam = ?, suhu_keterangan = ?, sumber = ?, updated_by = ? WHERE kondisi = ?', [it.batas_jam, it.suhu_keterangan ?? null, it.sumber ?? null, req.user.id, it.kondisi], conn);
      }
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'asi_aturan_simpan', data: req.body.items });
    return ok(res, Object.values(await aturanMap()));
  });

  // ===========================================================================
  // BAYI & PASANGAN IBU
  // ===========================================================================
  router.get('/asi/bayi/:pasienId', LIHAT, async (req, res) => {
    const id = paramId(req, 'pasienId');
    await assertAksesPasien(req.user, id, { req, sumber: 'ASI perah' });
    const bayi = await queryOne('SELECT id, no_rm, nama, tanggal_lahir, jenis_kelamin, ibu_pasien_id FROM pasien WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!bayi) throw NotFound('Pasien');
    const [pasangan, saranIbu, kunjungan, kantong, pemberian] = await Promise.all([
      queryOne('SELECT ap.*, p.no_rm AS ibu_no_rm, p.nama AS ibu_nama FROM asi_pasangan ap JOIN pasien p ON p.id = ap.ibu_pasien_id WHERE ap.bayi_pasien_id = ?', [id]),
      bayi.ibu_pasien_id ? queryOne('SELECT id, no_rm, nama FROM pasien WHERE id = ?', [bayi.ibu_pasien_id]) : null,
      kunjunganAktifBayi(undefined, id),
      query(`${SELECT_KANTONG} WHERE a.bayi_pasien_id = ? ORDER BY a.status = 'TERSIMPAN' DESC, a.kedaluwarsa_at, a.id DESC LIMIT 200`, [id]),
      query(
        `SELECT r.*, a.no_label, u.nama AS petugas_nama FROM asi_kantong_riwayat r JOIN asi_kantong a ON a.id = r.kantong_id LEFT JOIN pengguna u ON u.id = r.petugas_id
          WHERE a.bayi_pasien_id = ? AND r.aksi = 'BERI' ORDER BY r.waktu DESC LIMIT 100`,
        [id],
      ),
    ]);
    return ok(res, maskPribadi({ bayi, pasangan, saran_ibu: saranIbu, kunjungan_aktif: kunjungan, kantong, pemberian }, req.user));
  });

  const pasanganSchema = z.object({
    bayi_pasien_id: zx.id('Bayi wajib dipilih'),
    ibu_pasien_id: zx.id('Ibu wajib dipilih'),
    dasar_verifikasi: zx.optStr(255),
  });
  router.post('/asi/pasangan', CATAT, validate({ body: pasanganSchema }), async (req, res) => {
    const b = req.body;
    if (b.bayi_pasien_id === b.ibu_pasien_id) throw BadRequest('Bayi dan ibu tidak boleh pasien yang sama');
    await assertAksesPasien(req.user, b.bayi_pasien_id, { req, aksi: 'TULIS', sumber: 'ASI perah — pasangan ibu' });
    const out = await transaction(async (conn) => {
      const bayi = await queryOne('SELECT id, ibu_pasien_id FROM pasien WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [b.bayi_pasien_id], conn);
      if (!bayi) throw NotFound('Bayi');
      const ibu = await queryOne('SELECT id, jenis_kelamin FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.ibu_pasien_id], conn);
      if (!ibu) throw NotFound('Ibu');
      if (ibu.jenis_kelamin !== 'P') throw BadRequest('Pasien ibu harus berjenis kelamin perempuan');
      let sumber;
      if (bayi.ibu_pasien_id) {
        if (Number(bayi.ibu_pasien_id) !== b.ibu_pasien_id) throw Conflict('Data kelahiran mencatat ibu yang berbeda untuk bayi ini — periksa identitas ibu');
        sumber = 'DATA_KELAHIRAN';
      } else {
        if (!b.dasar_verifikasi || b.dasar_verifikasi.length < 5) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { dasar_verifikasi: 'Bayi tidak lahir di RS ini — isi dasar verifikasi hubungan ibu–bayi (mis. buku KIA / surat keterangan lahir no. …)' });
        }
        sumber = 'VERIFIKASI_MANUAL';
      }
      const lama = await queryOne('SELECT id, ibu_pasien_id FROM asi_pasangan WHERE bayi_pasien_id = ? FOR UPDATE', [b.bayi_pasien_id], conn);
      if (lama) {
        if (Number(lama.ibu_pasien_id) !== b.ibu_pasien_id) {
          const n = await queryOne('SELECT COUNT(*) AS n FROM asi_kantong WHERE pasangan_id = ?', [lama.id], conn);
          if (Number(n.n)) throw Conflict('Bayi ini sudah dipasangkan dengan ibu lain dan sudah memiliki kantong ASI — pasangan tidak dapat diganti');
        }
        await query('UPDATE asi_pasangan SET ibu_pasien_id = ?, sumber = ?, dasar_verifikasi = ?, aktif = 1 WHERE id = ?', [b.ibu_pasien_id, sumber, sumber === 'VERIFIKASI_MANUAL' ? b.dasar_verifikasi : null, lama.id], conn);
        return { id: lama.id, sumber };
      }
      const r = await query(
        'INSERT INTO asi_pasangan (bayi_pasien_id, ibu_pasien_id, sumber, dasar_verifikasi, created_by) VALUES (?, ?, ?, ?, ?)',
        [b.bayi_pasien_id, b.ibu_pasien_id, sumber, sumber === 'VERIFIKASI_MANUAL' ? b.dasar_verifikasi : null, req.user.id],
        conn,
      );
      return { id: r.insertId, sumber };
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'asi_pasangan', entitasId: out.id, data: { ...b, sumber: out.sumber } });
    return created(res, await queryOne('SELECT * FROM asi_pasangan WHERE id = ?', [out.id]));
  });

  // ===========================================================================
  // KANTONG ASI
  // ===========================================================================
  router.get(
    '/asi/kantong',
    LIHAT,
    validate({ query: z.object({ status: z.enum(['TERSIMPAN', 'HABIS', 'DIBUANG', 'PERLU_DIMUSNAHKAN']).optional(), bayi_pasien_id: zx.optId(), q: z.string().trim().max(60).optional() }) }),
    async (req, res) => {
      const q = req.validQuery;
      const where = ['1=1'];
      const params = [];
      if (q.status === 'PERLU_DIMUSNAHKAN') where.push("a.status = 'TERSIMPAN' AND a.kedaluwarsa_at < NOW()");
      else if (q.status) {
        where.push('a.status = ?');
        params.push(q.status);
      }
      if (q.bayi_pasien_id) {
        await assertAksesPasien(req.user, q.bayi_pasien_id, { req, sumber: 'ASI perah' });
        where.push('a.bayi_pasien_id = ?');
        params.push(q.bayi_pasien_id);
      } else {
        // Daftar bersama tidak memuat pasien rahasia (dibuka per bayi dengan aturan break-the-glass).
        where.push('pb.is_rahasia = 0');
      }
      if (q.q) {
        where.push('(a.no_label LIKE ? OR pb.nama LIKE ? OR pb.no_rm LIKE ? OR pi.nama LIKE ?)');
        params.push(...Array(4).fill(likeParam(q.q)));
      }
      if (isUnitRestricted(req.user)) {
        where.push('k.unit_id IN (?)');
        params.push(req.user.unitIds.map(Number));
      }
      const rows = await query(`${SELECT_KANTONG} WHERE ${where.join(' AND ')} ORDER BY a.status = 'TERSIMPAN' DESC, a.kedaluwarsa_at, a.id DESC LIMIT 300`, params);
      return ok(res, maskPribadi(rows, req.user));
    },
  );

  const kantongSchema = z.object({
    bayi_pasien_id: zx.id('Bayi wajib dipilih'),
    waktu_perah: zx.datetimeLalu('Waktu perah wajib diisi'),
    volume_ml: zx.num(z.number().int('Harus bilangan bulat').min(1, 'Minimal 1 mL').max(1000, 'Maksimal 1000 mL')),
    kondisi: z.enum(KONDISI_AWAL, { error: 'Kondisi simpan wajib dipilih' }),
    lokasi_simpan: zx.optStr(100),
    suhu_c: zx.optNum(z.number().min(-40, 'Suhu tidak wajar').max(40, 'Suhu tidak wajar')),
    catatan: zx.optStr(255),
  });
  router.post('/asi/kantong', CATAT, validate({ body: kantongSchema }), async (req, res) => {
    const b = req.body;
    const out = await transaction(async (conn) => {
      const pasangan = await queryOne('SELECT * FROM asi_pasangan WHERE bayi_pasien_id = ? AND aktif = 1', [b.bayi_pasien_id], conn);
      if (!pasangan) throw Conflict('Tetapkan dulu ibu dari bayi ini (pasangan ibu–bayi) sebelum mencatat ASI perah');
      const kj = await kunjunganAktifBayi(conn, b.bayi_pasien_id);
      if (!kj) throw Conflict('Bayi tidak memiliki kunjungan aktif');
      await kunjunganAkses(req, kj.id, 'TULIS', conn);
      const exp = kedaluwarsaAwal({ kondisi: b.kondisi, waktuPerah: b.waktu_perah, aturan: await aturanMap(conn) });
      if (!exp.ok) throw BadRequest(exp.pesan);
      if (exp.kedaluwarsa.getTime() <= Date.now()) throw Conflict(`ASI yang diperah ${b.waktu_perah} sudah melewati batas simpan ${LABEL_KONDISI[b.kondisi]} — tidak dapat dicatat`);
      const noLabel = await nextDailyNo(conn, 'ASI');
      const kedaluwarsa = formatDateTime(exp.kedaluwarsa);
      const r = await query(
        `INSERT INTO asi_kantong (no_label, pasangan_id, bayi_pasien_id, ibu_pasien_id, kunjungan_id, waktu_perah, volume_ml, sisa_ml, kondisi, lokasi_simpan, suhu_c, pernah_beku, kedaluwarsa_at, catatan, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [noLabel, pasangan.id, b.bayi_pasien_id, pasangan.ibu_pasien_id, kj.id, b.waktu_perah, b.volume_ml, b.volume_ml, b.kondisi, b.lokasi_simpan ?? null, b.suhu_c ?? null, b.kondisi === 'FREEZER' ? 1 : 0, kedaluwarsa, b.catatan ?? null, req.user.id],
        conn,
      );
      await query(
        "INSERT INTO asi_kantong_riwayat (kantong_id, aksi, waktu, kondisi, lokasi_simpan, suhu_c, volume_ml, kedaluwarsa_at, kunjungan_id, catatan, petugas_id) VALUES (?, 'PERAH', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [r.insertId, b.waktu_perah, b.kondisi, b.lokasi_simpan ?? null, b.suhu_c ?? null, b.volume_ml, kedaluwarsa, kj.id, b.catatan ?? null, req.user.id],
        conn,
      );
      return { id: r.insertId, no_label: noLabel };
    });
    await audit(req, { aksi: 'CREATE', entitas: 'asi_kantong', entitasId: out.id, data: { ...b, no_label: out.no_label } });
    return created(res, maskPribadi(await queryOne(`${SELECT_KANTONG} WHERE a.id = ?`, [out.id]), req.user));
  });

  router.get('/asi/kantong/:id', LIHAT, async (req, res) => {
    const a = await kantongDenganAkses(req, paramId(req));
    const [riwayat, pindai] = await Promise.all([
      query('SELECT r.*, u.nama AS petugas_nama FROM asi_kantong_riwayat r LEFT JOIN pengguna u ON u.id = r.petugas_id WHERE r.kantong_id = ? ORDER BY r.waktu, r.id', [a.id]),
      query('SELECT l.id, l.hasil, l.alasan, l.created_at, u.nama AS petugas_nama FROM asi_pindai_log l LEFT JOIN pengguna u ON u.id = l.petugas_id WHERE l.kantong_id = ? ORDER BY l.id DESC LIMIT 50', [a.id]),
    ]);
    return ok(res, maskPribadi({ ...a, riwayat, pindai }, req.user));
  });

  const simpanSchema = z.object({
    kondisi: z.enum(KONDISI, { error: 'Kondisi simpan wajib dipilih' }),
    lokasi_simpan: zx.optStr(100),
    suhu_c: zx.optNum(z.number().min(-40, 'Suhu tidak wajar').max(40, 'Suhu tidak wajar')),
    waktu: waktuOpsional(),
    catatan: zx.optStr(255),
  });
  router.post('/asi/kantong/:id/simpan', CATAT, validate({ body: simpanSchema }), async (req, res) => {
    const id = paramId(req);
    await kantongDenganAkses(req, id);
    const b = req.body;
    const waktu = b.waktu ?? formatDateTime();
    const hasil = await transaction(async (conn) => {
      const a = await queryOne('SELECT * FROM asi_kantong WHERE id = ? FOR UPDATE', [id], conn);
      if (a.status !== 'TERSIMPAN') throw Conflict(`ASI berstatus ${a.status}`);
      if (new Date(waktu.replace(' ', 'T')) < new Date(String(a.waktu_perah).replace(' ', 'T'))) throw BadRequest('Waktu simpan tidak boleh sebelum waktu perah');
      const h = hitungPindah({ dari: a.kondisi, ke: b.kondisi, waktu, waktuPerah: a.waktu_perah, kedaluwarsaLama: a.kedaluwarsa_at, pernahBeku: Boolean(a.pernah_beku), aturan: await aturanMap(conn) });
      if (!h.ok) throw Conflict(h.pesan);
      const kedaluwarsa = formatDateTime(h.kedaluwarsa);
      await query(
        'UPDATE asi_kantong SET kondisi = ?, lokasi_simpan = COALESCE(?, lokasi_simpan), suhu_c = ?, pernah_beku = ?, waktu_cair = COALESCE(waktu_cair, ?), kedaluwarsa_at = ? WHERE id = ?',
        [b.kondisi, b.lokasi_simpan ?? null, b.suhu_c ?? null, h.pernahBeku ? 1 : 0, h.waktuCair ? formatDateTime(h.waktuCair) : null, kedaluwarsa, id],
        conn,
      );
      await query(
        "INSERT INTO asi_kantong_riwayat (kantong_id, aksi, waktu, kondisi, lokasi_simpan, suhu_c, kedaluwarsa_at, catatan, petugas_id) VALUES (?, 'SIMPAN', ?, ?, ?, ?, ?, ?, ?)",
        [id, waktu, b.kondisi, b.lokasi_simpan ?? a.lokasi_simpan ?? null, b.suhu_c ?? null, kedaluwarsa, b.catatan ?? null, req.user.id],
        conn,
      );
      return { dari: a.kondisi, ke: b.kondisi, kedaluwarsa };
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'asi_kantong', entitasId: id, data: { simpan: hasil, lokasi_simpan: b.lokasi_simpan, suhu_c: b.suhu_c } });
    return ok(res, maskPribadi(await queryOne(`${SELECT_KANTONG} WHERE a.id = ?`, [id]), req.user));
  });

  const buangSchema = z.object({ alasan: z.enum(ALASAN_BUANG, { error: 'Alasan pemusnahan wajib dipilih' }), catatan: zx.optStr(255) })
    .refine((d) => d.alasan !== 'LAINNYA' || (d.catatan && d.catatan.length >= 3), { path: ['catatan'], message: 'Jelaskan alasan pemusnahan' });
  router.post('/asi/kantong/:id/buang', CATAT, validate({ body: buangSchema }), async (req, res) => {
    const id = paramId(req);
    await kantongDenganAkses(req, id);
    const b = req.body;
    await transaction(async (conn) => {
      const a = await queryOne('SELECT id, status, sisa_ml, kedaluwarsa_at FROM asi_kantong WHERE id = ? FOR UPDATE', [id], conn);
      if (a.status !== 'TERSIMPAN') throw Conflict(`ASI berstatus ${a.status} — tidak dapat dimusnahkan`);
      if (b.alasan === 'KEDALUWARSA' && new Date(String(a.kedaluwarsa_at).replace(' ', 'T')) > new Date()) throw Conflict('ASI belum kedaluwarsa — pilih alasan pemusnahan yang sesuai');
      await query("UPDATE asi_kantong SET status = 'DIBUANG', buang_alasan = ?, buang_catatan = ?, dibuang_at = NOW(), dibuang_by = ? WHERE id = ?", [b.alasan, b.catatan ?? null, req.user.id, id], conn);
      await query(
        "INSERT INTO asi_kantong_riwayat (kantong_id, aksi, waktu, volume_ml, catatan, petugas_id) VALUES (?, 'BUANG', NOW(), ?, ?, ?)",
        [id, a.sisa_ml, `Dimusnahkan: ${b.alasan}${b.catatan ? ` — ${b.catatan}` : ''}`.slice(0, 255), req.user.id],
        conn,
      );
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'asi_kantong', entitasId: id, data: { status: 'DIBUANG', ...b } });
    return ok(res, maskPribadi(await queryOne(`${SELECT_KANTONG} WHERE a.id = ?`, [id]), req.user));
  });

  // ===========================================================================
  // PEMBERIAN (pindai gelang bayi + label ASI)
  // ===========================================================================
  const beriSchema = z.object({
    bayi_pasien_id: zx.id('Bayi wajib dipilih'),
    scan_gelang: zx.str(64, 'Pindai gelang bayi'),
    scan_label: zx.str(64, 'Pindai label ASI'),
    volume_ml: zx.num(z.number().int('Harus bilangan bulat').min(1, 'Minimal 1 mL').max(1000)),
    rute: z.enum(RUTE).default('DOT'),
    dihangatkan: zx.bool().default(false),
    waktu: waktuOpsional(),
    catatan: zx.optStr(255),
  });
  router.post('/asi/beri', CATAT, validate({ body: beriSchema }), async (req, res) => {
    const b = req.body;
    const waktu = b.waktu ?? formatDateTime();
    const bayi = await queryOne('SELECT id, no_rm, nama FROM pasien WHERE id = ? AND deleted_at IS NULL', [b.bayi_pasien_id]);
    if (!bayi) throw NotFound('Bayi');
    const kj = await kunjunganAktifBayi(undefined, bayi.id);
    if (!kj) throw Conflict('Bayi tidak memiliki kunjungan aktif');
    await kunjunganAkses(req, kj.id, 'TULIS');
    const label = await queryOne('SELECT id FROM asi_kantong WHERE no_label = ?', [normKode(b.scan_label)]);
    if (!label) {
      await catatPindai({ kantongId: null, bayiId: bayi.id, scanGelang: b.scan_gelang, scanLabel: b.scan_label, hasil: 'GAGAL', alasan: 'Label ASI tidak dikenal', petugasId: req.user.id });
      throw NotFound('Label ASI');
    }
    const hasil = await transaction(async (conn) => {
      const a = await queryOne('SELECT * FROM asi_kantong WHERE id = ? FOR UPDATE', [label.id], conn);
      const cek = periksaPemberian({ scanGelang: b.scan_gelang, bayi, kunjunganBayi: kj, kantong: a, volume: b.volume_ml, waktu });
      if (!cek.ok) return { ok: false, pesan: cek.pesan };
      if (new Date(waktu.replace(' ', 'T')) < new Date(String(a.waktu_perah).replace(' ', 'T'))) return { ok: false, pesan: 'Waktu pemberian sebelum waktu perah' };
      const sisa = a.sisa_ml - b.volume_ml;
      // ASI yang sudah dihangatkan tidak disimpan kembali: sisa dibuang (CDC 2024: sisa minum dibuang ≤ 2 jam).
      const buangSisa = b.dihangatkan && sisa > 0;
      const status = sisa === 0 || buangSisa ? 'HABIS' : 'TERSIMPAN';
      await query(
        'UPDATE asi_kantong SET sisa_ml = ?, status = ?, buang_alasan = ?, buang_catatan = ? WHERE id = ?',
        [buangSisa ? 0 : sisa, status, buangSisa ? 'SISA_DIHANGATKAN' : a.buang_alasan, buangSisa ? `${sisa} mL sisa ASI yang sudah dihangatkan dibuang` : a.buang_catatan, a.id],
        conn,
      );
      await query(
        "INSERT INTO asi_kantong_riwayat (kantong_id, aksi, waktu, kondisi, volume_ml, kunjungan_id, rute, catatan, petugas_id) VALUES (?, 'BERI', ?, ?, ?, ?, ?, ?, ?)",
        [a.id, waktu, a.kondisi, b.volume_ml, kj.id, b.rute, [b.dihangatkan ? 'Dihangatkan' : null, b.catatan].filter(Boolean).join(' · ').slice(0, 255) || null, req.user.id],
        conn,
      );
      if (buangSisa) {
        await query("INSERT INTO asi_kantong_riwayat (kantong_id, aksi, waktu, volume_ml, catatan, petugas_id) VALUES (?, 'BUANG', ?, ?, 'Sisa ASI yang sudah dihangatkan dibuang', ?)", [a.id, waktu, sisa, req.user.id], conn);
      }
      return { ok: true, id: a.id, sisa: buangSisa ? 0 : sisa, status };
    });
    await catatPindai({ kantongId: label.id, bayiId: bayi.id, scanGelang: b.scan_gelang, scanLabel: b.scan_label, hasil: hasil.ok ? 'LOLOS' : 'GAGAL', alasan: hasil.ok ? null : hasil.pesan, petugasId: req.user.id });
    if (!hasil.ok) {
      await audit(req, { aksi: 'VERIFY', entitas: 'asi_kantong', entitasId: label.id, data: { beri: 'GAGAL', alasan: hasil.pesan, bayi_pasien_id: bayi.id } });
      throw new AppError(409, 'VERIFIKASI_GAGAL', `ASI TIDAK BOLEH diberikan: ${hasil.pesan}`);
    }
    await audit(req, { aksi: 'CREATE', entitas: 'asi_pemberian', entitasId: hasil.id, data: { bayi_pasien_id: bayi.id, volume_ml: b.volume_ml, rute: b.rute, dihangatkan: b.dihangatkan, sisa_ml: hasil.sisa, status: hasil.status } });
    return ok(res, maskPribadi(await queryOne(`${SELECT_KANTONG} WHERE a.id = ?`, [hasil.id]), req.user));
  });
}
