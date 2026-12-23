/**
 * REGISTER GIZI BURUK & STUNTING ANAK (PROGNAS Gizi / SIGIZI — P1-16, migrasi 653) — /api/v1/gizi/kasus-anak
 *
 *   GET    /?dari=&sampai=&q=&kategori=&tatalaksana=&keluaran=&pasien_id=&page=&limit=
 *                                  daftar pengukuran/kasus (kategori: GIZI_BURUK | GIZI_KURANG | STUNTING)
 *   GET    /prefill?pasien_id=&tanggal=
 *                                  identitas anak, umur (bulan) pada tanggal ukur, cara ukur yang disarankan,
 *                                  kunjungan terakhir, BB/TB/LiLA terakhir (TTV / asesmen gizi), riwayat register
 *   GET    /:id                     satu pengukuran
 *   POST   /                        catat pengukuran (gizi.kelola) — status & kriteria gizi buruk dihitung server
 *   PATCH  /:id                     ubah (gizi.kelola) — mis. keluaran, tanggal keluar, rujukan tindak lanjut
 *   DELETE /:id  { alasan }         hapus (soft delete, gizi.kelola) — salah input
 *
 * Z-skor diisi dari WHO Anthro / KMS digital; klasifikasi Permenkes 2/2020 di ./gizi-anak.rules.js.
 * KEAMANAN: data register = data rekam medis → akses pasien/kunjungan diperiksa (rahasia + log akses RM),
 * data pribadi tersamar sesuai izin (maskPribadi), semua perubahan tercatat di audit_log.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { maskPribadi } from '../../core/mask.js';
import { formatDate } from '../../utils/date.js';
import { paramDariTabel, assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { EDEMA, KELUARAN, TATALAKSANA, UMUR_MAKS_BULAN, klasifikasiGiziAnak, umurBulan } from './gizi-anak.rules.js';

export const kasusAnakRouter = Router();

const LIHAT = ['gizi.lihat', 'gizi.kelola', 'prognas.lihat', 'prognas.ekspor'];
const KELOLA = 'gizi.kelola';

kasusAnakRouter.param('id', paramDariTabel('gizi_kasus_anak', { pasienCol: 'pasien_id' }));

export const SELECT_KASUS = `
  SELECT g.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.nama_ibu, p.alamat, p.no_hp,
         k.no_registrasi, k.jenis AS kunjungan_jenis, u.nama AS dicatat_nama
    FROM gizi_kasus_anak g
    JOIN pasien p ON p.id = g.pasien_id
    LEFT JOIN kunjungan k ON k.id = g.kunjungan_id
    LEFT JOIN pengguna u ON u.id = g.dicatat_oleh`;

const tgl = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : null);
const zSkor = () => zx.optNum(z.number().min(-10, 'Z-skor minimal −10').max(10, 'Z-skor maksimal +10'));

const baseSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  kunjungan_id: zx.optId(),
  tanggal_ukur: zx.dateLalu('Tanggal ukur wajib diisi'),
  berat_kg: zx.num(z.number().min(0.5, 'Minimal 0,5 kg').max(60, 'Maksimal 60 kg')),
  tinggi_cm: zx.num(z.number().min(30, 'Minimal 30 cm').max(150, 'Maksimal 150 cm')),
  cara_ukur: z.enum(['TERLENTANG', 'BERDIRI'], { error: 'Cara ukur wajib dipilih' }),
  lila_cm: zx.optNum(z.number().min(5, 'Minimal 5 cm').max(30, 'Maksimal 30 cm')),
  edema: z.enum(EDEMA).default('TIDAK'),
  zs_bb_u: zSkor(),
  zs_tb_u: zSkor(),
  zs_bb_tb: zSkor(),
  komplikasi: zx.bool().default(false),
  komplikasi_ket: zx.optStr(255),
  tatalaksana: z.enum(TATALAKSANA, { error: 'Tatalaksana wajib dipilih' }),
  keluaran: z.enum(KELUARAN).default('DALAM_PERAWATAN'),
  tanggal_keluar: zx.optDate(),
  dirujuk_ke: zx.optStr(150),
  catatan: zx.optStr(500),
});

/** Aturan lintas kolom — dijalankan pada data GABUNGAN (baru + lama untuk PATCH). */
function cekLintasKolom(d) {
  const e = {};
  if (d.zs_bb_tb == null && d.zs_tb_u == null) e.zs_bb_tb = 'Isi minimal z-skor BB/TB atau TB/U (dari WHO Anthro)';
  if (d.komplikasi && !d.komplikasi_ket) e.komplikasi_ket = 'Sebutkan komplikasi medisnya';
  if (d.keluaran !== 'DALAM_PERAWATAN' && !d.tanggal_keluar) e.tanggal_keluar = 'Tanggal keluar wajib diisi bila perawatan selesai';
  if (d.keluaran === 'DALAM_PERAWATAN' && d.tanggal_keluar) e.tanggal_keluar = 'Kosongkan tanggal keluar selama masih dalam perawatan';
  if (d.tanggal_keluar && d.tanggal_ukur && String(d.tanggal_keluar) < String(d.tanggal_ukur).slice(0, 10)) e.tanggal_keluar = 'Tanggal keluar sebelum tanggal ukur';
  if (d.tanggal_keluar && String(d.tanggal_keluar) > formatDate()) e.tanggal_keluar = 'Tanggal tidak boleh melebihi hari ini';
  if (d.keluaran === 'DIRUJUK' && !d.dirujuk_ke) e.dirujuk_ke = 'Sebutkan Puskesmas/TFC/RS tujuan rujukan';
  if (Object.keys(e).length) throw ValidationError(e);
}

/** Hitung umur & klasifikasi; validasi pasien & kunjungan. Mengubah `d` di tempat. */
async function lengkapi(d) {
  const p = await queryOne('SELECT id, tanggal_lahir FROM pasien WHERE id = ? AND deleted_at IS NULL', [d.pasien_id]);
  if (!p) throw ValidationError({ pasien_id: 'Pasien tidak ditemukan' });
  if (!p.tanggal_lahir) throw ValidationError({ pasien_id: 'Tanggal lahir pasien belum diisi — lengkapi data pasien dulu' });
  const umur = umurBulan(formatDate(p.tanggal_lahir instanceof Date ? p.tanggal_lahir : new Date(`${String(p.tanggal_lahir).slice(0, 10)}T00:00:00`)), d.tanggal_ukur);
  if (umur === null) throw ValidationError({ tanggal_ukur: 'Tanggal ukur sebelum tanggal lahir pasien' });
  if (umur > UMUR_MAKS_BULAN) throw ValidationError({ pasien_id: `Register hanya untuk anak umur ≤ ${UMUR_MAKS_BULAN} bulan (umur pada tanggal ukur: ${umur} bulan)` });
  if (d.kunjungan_id) {
    const k = await queryOne('SELECT id, pasien_id FROM kunjungan WHERE id = ?', [d.kunjungan_id]);
    if (!k || Number(k.pasien_id) !== Number(d.pasien_id)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien ini' });
  }
  d.umur_bulan = umur;
  const kls = klasifikasiGiziAnak(d);
  d.status_bb_tb = kls.status_bb_tb;
  d.status_tb_u = kls.status_tb_u;
  d.status_bb_u = kls.status_bb_u;
  d.gizi_buruk = kls.gizi_buruk ? 1 : 0;
  d.stunting = kls.stunting ? 1 : 0;
  if (!d.komplikasi) d.komplikasi_ket = null;
  return kls;
}

const KOLOM = ['pasien_id', 'kunjungan_id', 'tanggal_ukur', 'umur_bulan', 'berat_kg', 'tinggi_cm', 'cara_ukur', 'lila_cm', 'edema', 'zs_bb_u', 'zs_tb_u', 'zs_bb_tb',
  'status_bb_tb', 'status_tb_u', 'status_bb_u', 'gizi_buruk', 'stunting', 'komplikasi', 'komplikasi_ket', 'tatalaksana', 'keluaran', 'tanggal_keluar', 'dirujuk_ke', 'catatan'];

/** Baris + kriteria/peringatan klasifikasi (dihitung ulang dari isian tersimpan). */
function denganKlasifikasi(r) {
  if (!r) return r;
  const k = klasifikasiGiziAnak(r);
  return { ...r, kriteria_gizi_buruk: k.kriteria_gizi_buruk, peringatan: k.peringatan };
}

/**
 * Pengukuran pada periode (dipakai daftar & PROGNAS). Filter kategori:
 *   GIZI_BURUK → memenuhi kriteria gizi buruk · GIZI_KURANG → BB/TB −3 s.d. < −2 tanpa kriteria gizi buruk · STUNTING → TB/U < −2
 */
export function filterKasus(f) {
  const where = ['g.deleted_at IS NULL'];
  const params = [];
  if (f.dari) {
    where.push('g.tanggal_ukur >= ?');
    params.push(f.dari);
  }
  if (f.sampai) {
    where.push('g.tanggal_ukur <= ?');
    params.push(f.sampai);
  }
  if (f.kategori === 'GIZI_BURUK') where.push('g.gizi_buruk = 1');
  else if (f.kategori === 'GIZI_KURANG') where.push("g.gizi_buruk = 0 AND g.status_bb_tb = 'GIZI_KURANG'");
  else if (f.kategori === 'STUNTING') where.push('g.stunting = 1');
  if (TATALAKSANA.includes(f.tatalaksana)) {
    where.push('g.tatalaksana = ?');
    params.push(f.tatalaksana);
  }
  if (KELUARAN.includes(f.keluaran)) {
    where.push('g.keluaran = ?');
    params.push(f.keluaran);
  }
  if (Number(f.pasien_id) > 0) {
    where.push('g.pasien_id = ?');
    params.push(Number(f.pasien_id));
  }
  if (f.q) {
    where.push('(p.nama LIKE ? OR p.no_rm LIKE ? OR p.nama_ibu LIKE ?)');
    params.push(likeParam(f.q), likeParam(f.q), likeParam(f.q));
  }
  return { where: where.join(' AND '), params };
}

kasusAnakRouter.get('/', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'g.tanggal_ukur', nama: 'p.nama', umur: 'g.umur_bulan' }, defaultSort: 'g.tanggal_ukur', defaultDir: 'DESC' });
  const dari = tgl(req.query.dari);
  const sampai = tgl(req.query.sampai);
  if (dari && sampai && sampai < dari) throw ValidationError({ sampai: 'Tanggal akhir sebelum tanggal awal' });
  const f = filterKasus({ dari, sampai, kategori: req.query.kategori, tatalaksana: req.query.tatalaksana, keluaran: req.query.keluaran, pasien_id: req.query.pasien_id, q: paging.search });
  const [rows, total] = await Promise.all([
    query(`${SELECT_KASUS} WHERE ${f.where} ${paging.orderSql}, g.id DESC LIMIT ? OFFSET ?`, [...f.params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS n FROM gizi_kasus_anak g JOIN pasien p ON p.id = g.pasien_id WHERE ${f.where}`, f.params),
  ]);
  return ok(res, maskPribadi(rows.map(denganKlasifikasi), req.user), pageMeta(paging, Number(total.n)));
});

kasusAnakRouter.get('/prefill', requirePermission(...LIHAT), async (req, res) => {
  const pid = Number(req.query.pasien_id);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw ValidationError({ pasien_id: 'Pasien wajib dipilih' });
  const tanggal = tgl(req.query.tanggal) ?? formatDate();
  await assertAksesPasien(req.user, pid, { req, sumber: 'Register gizi anak' });
  const p = await queryOne('SELECT id, no_rm, nama, jenis_kelamin, tanggal_lahir, nama_ibu, alamat, no_hp FROM pasien WHERE id = ? AND deleted_at IS NULL', [pid]);
  if (!p) throw NotFound('Pasien');
  const lahir = p.tanggal_lahir ? formatDate(p.tanggal_lahir instanceof Date ? p.tanggal_lahir : new Date(`${String(p.tanggal_lahir).slice(0, 10)}T00:00:00`)) : null;
  const umur = lahir ? umurBulan(lahir, tanggal) : null;
  const [kunjungan, ttv, asesmen, riwayat] = await Promise.all([
    query(
      `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, u.nama AS unit_nama
         FROM kunjungan k JOIN unit u ON u.id = k.unit_id
        WHERE k.pasien_id = ? AND k.status <> 'BATAL' ORDER BY k.waktu_daftar DESC LIMIT 10`,
      [pid],
    ),
    queryOne(
      `SELECT t.waktu, t.berat_badan, t.tinggi_badan FROM tanda_vital t JOIN kunjungan k ON k.id = t.kunjungan_id
        WHERE k.pasien_id = ? AND t.deleted_at IS NULL AND (t.berat_badan IS NOT NULL OR t.tinggi_badan IS NOT NULL) ORDER BY t.waktu DESC LIMIT 1`,
      [pid],
    ),
    queryOne(
      `SELECT g.waktu, g.berat_badan, g.tinggi_badan, g.lila FROM gizi_asesmen g JOIN kunjungan k ON k.id = g.kunjungan_id
        WHERE k.pasien_id = ? AND g.deleted_at IS NULL AND (g.berat_badan IS NOT NULL OR g.tinggi_badan IS NOT NULL OR g.lila IS NOT NULL) ORDER BY g.waktu DESC LIMIT 1`,
      [pid],
    ),
    query(`${SELECT_KASUS} WHERE g.pasien_id = ? AND g.deleted_at IS NULL ORDER BY g.tanggal_ukur DESC, g.id DESC LIMIT 20`, [pid]),
  ]);
  // Pengukuran terbaru dari TTV atau asesmen gizi (mana yang lebih baru).
  const kandidat = [ttv && { sumber: 'TTV', ...ttv, lila: null }, asesmen && { sumber: 'ASESMEN_GIZI', ...asesmen }].filter(Boolean);
  kandidat.sort((a, b) => String(b.waktu).localeCompare(String(a.waktu)));
  return ok(res, {
    pasien: maskPribadi({ ...p, tanggal_lahir: lahir }, req.user),
    tanggal,
    umur_bulan: umur,
    boleh_dicatat: umur !== null && umur <= UMUR_MAKS_BULAN,
    cara_ukur_disarankan: umur === null ? null : umur < 24 ? 'TERLENTANG' : 'BERDIRI',
    kunjungan,
    ukur_terakhir: kandidat[0] ?? null,
    riwayat: maskPribadi(riwayat.map(denganKlasifikasi), req.user),
  });
});

kasusAnakRouter.get('/:id', requirePermission(...LIHAT), async (req, res) => {
  const row = await queryOne(`${SELECT_KASUS} WHERE g.id = ? AND g.deleted_at IS NULL`, [paramId(req)]);
  if (!row) throw NotFound('Data register gizi anak');
  return ok(res, maskPribadi(denganKlasifikasi(row), req.user));
});

kasusAnakRouter.post('/', requirePermission(KELOLA), validate({ body: baseSchema }), async (req, res) => {
  const d = { ...req.body };
  await assertAksesPasien(req.user, d.pasien_id, { req, aksi: 'TULIS', sumber: 'Register gizi anak' });
  cekLintasKolom(d);
  await lengkapi(d);
  const cols = KOLOM.filter((c) => d[c] !== undefined);
  const r = await query(
    `INSERT INTO gizi_kasus_anak (${cols.join(', ')}, dicatat_oleh) VALUES (${cols.map(() => '?').join(', ')}, ?)`,
    [...cols.map((c) => (typeof d[c] === 'boolean' ? (d[c] ? 1 : 0) : (d[c] ?? null))), req.user.id],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'gizi_kasus_anak', entitasId: r.insertId, data: d });
  return created(res, maskPribadi(denganKlasifikasi(await queryOne(`${SELECT_KASUS} WHERE g.id = ?`, [r.insertId])), req.user));
});

kasusAnakRouter.patch('/:id', requirePermission(KELOLA), validate({ body: partialUpdate(baseSchema.omit({ pasien_id: true })) }), async (req, res) => {
  const id = paramId(req);
  const lama = await queryOne('SELECT * FROM gizi_kasus_anak WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!lama) throw NotFound('Data register gizi anak');
  const lamaBersih = { ...lama, tanggal_ukur: lama.tanggal_ukur instanceof Date ? formatDate(lama.tanggal_ukur) : String(lama.tanggal_ukur).slice(0, 10), tanggal_keluar: lama.tanggal_keluar ? (lama.tanggal_keluar instanceof Date ? formatDate(lama.tanggal_keluar) : String(lama.tanggal_keluar).slice(0, 10)) : null };
  const d = { ...lamaBersih, ...Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) };
  for (const k of ['lila_cm', 'zs_bb_u', 'zs_tb_u', 'zs_bb_tb', 'berat_kg', 'tinggi_cm']) d[k] = d[k] === null || d[k] === undefined ? null : Number(d[k]);
  d.komplikasi = Boolean(Number(d.komplikasi));
  cekLintasKolom(d);
  await lengkapi(d);
  const ubah = KOLOM.filter((c) => c !== 'pasien_id');
  await query(`UPDATE gizi_kasus_anak SET ${ubah.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...ubah.map((c) => (typeof d[c] === 'boolean' ? (d[c] ? 1 : 0) : (d[c] ?? null))), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'gizi_kasus_anak', entitasId: id, data: req.body });
  return ok(res, maskPribadi(denganKlasifikasi(await queryOne(`${SELECT_KASUS} WHERE g.id = ?`, [id])), req.user));
});

kasusAnakRouter.delete('/:id', requirePermission(KELOLA), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  const r = await query('UPDATE gizi_kasus_anak SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r.affectedRows) throw NotFound('Data register gizi anak');
  await audit(req, { aksi: 'DELETE', entitas: 'gizi_kasus_anak', entitasId: id, data: { alasan: req.body.alasan } });
  return ok(res, { id });
});
