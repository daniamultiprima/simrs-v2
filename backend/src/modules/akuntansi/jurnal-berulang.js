/**
 * JURNAL BERULANG & JURNAL BALIK OTOMATIS (migrasi 826).
 *
 *   GET    /akuntansi/jurnal-berulang                 daftar templat (?status)
 *   GET    /akuntansi/jurnal-berulang/:id             detail + baris + riwayat jalan
 *   POST   /akuntansi/jurnal-berulang                 buat (DRAFT / langsung ajukan)
 *   PATCH  /akuntansi/jurnal-berulang/:id             ubah (DRAFT/DITOLAK/NONAKTIF) → wajib disetujui ulang
 *   DELETE /akuntansi/jurnal-berulang/:id             hapus (belum pernah jalan & tidak AKTIF)
 *   POST   /akuntansi/jurnal-berulang/:id/ajukan|setujui|tolak|nonaktif|jalankan
 *
 * Aturan:
 *  - Templat baru/diubah wajib disetujui pengguna LAIN (akuntansi.setujui) → AKTIF. Jurnal yang dibuat langsung
 *    POSTED atas nama penyetuju templat, kecuali `perlu_persetujuan` (dibuat DIAJUKAN).
 *  - Satu tanggal jadwal = satu baris jurnal_berulang_jalan (UNIQUE) → tidak pernah ganda walau pekerja jalan
 *    bersamaan. Tertinggal (server mati) → dikejar maks. 12 jadwal per putaran, hanya s.d. hari ini.
 *  - Periode tanggal jadwal sudah TUTUP / akun dinonaktifkan → jadwal TIDAK dilewati diam-diam: galat dicatat di
 *    templat dan dicoba lagi tiap putaran sampai diperbaiki (ubah tanggal berikut / buka periode).
 *  - Balik otomatis: jurnal POSTED dengan balik_tanggal ≤ hari ini dan jurnal_balik_id kosong → dibuatkan jurnal
 *    kebalikan (BALIK_OTOMATIS). Jurnal asal tetap POSTED. Jurnal asal dibatalkan → jurnal baliknya ikut dibalik
 *    (jurnal.routes.js) sehingga efek bersih nol.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { formatDate } from '../../utils/date.js';
import { SudahDijurnal, createJurnal, getLines } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';

export const jurnalBerulangRouter = Router();

const MAKS_KEJAR = 12;
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

// ---------------------------------------------------------------------------
// Jadwal (tanggal "YYYY-MM-DD", aritmetika UTC agar bebas zona waktu)
// ---------------------------------------------------------------------------
export const tglStr = (d) => (d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10));
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const akhirBulan = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const tambahBulan = (y, m, n) => { const t = y * 12 + (m - 1) + n; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; };
const hariDalamBulan = (y, m, hariKe) => (hariKe <= 0 ? akhirBulan(y, m) : Math.min(hariKe, akhirBulan(y, m)));
const STEP = { BULANAN: 1, TRIWULANAN: 3, TAHUNAN: 12 };
const tambahHari = (s, n) => { const { y, m, d } = parse(s); const x = new Date(Date.UTC(y, m - 1, d + n)); return iso(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()); };
const isoWeekday = (s) => { const { y, m, d } = parse(s); return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1; };

/** Jadwal pertama ≥ `mulai`. Bulanan/triwulanan/tahunan berpatokan pada bulan `mulai`. */
export function jadwalPertama(t, mulai) {
  if (t.frekuensi === 'MINGGUAN') return tambahHari(mulai, (Number(t.hari_ke) - isoWeekday(mulai) + 7) % 7);
  const { y, m } = parse(mulai);
  const kandidat = iso(y, m, hariDalamBulan(y, m, Number(t.hari_ke)));
  if (kandidat >= mulai) return kandidat;
  const n = tambahBulan(y, m, STEP[t.frekuensi]);
  return iso(n.y, n.m, hariDalamBulan(n.y, n.m, Number(t.hari_ke)));
}

/** Jadwal sesudah `tgl` (tgl adalah jadwal sah sebelumnya). */
export function jadwalBerikut(t, tgl) {
  if (t.frekuensi === 'MINGGUAN') return tambahHari(tgl, 7);
  const { y, m } = parse(tgl);
  const n = tambahBulan(y, m, STEP[t.frekuensi]);
  return iso(n.y, n.m, hariDalamBulan(n.y, n.m, Number(t.hari_ke)));
}

/** Tanggal 1 bulan berikutnya (balik otomatis akrual). */
export function awalBulanBerikut(tgl) {
  const { y, m } = parse(tgl);
  const n = tambahBulan(y, m, 1);
  return iso(n.y, n.m, 1);
}

export function isiKeterangan(teks, tanggal) {
  const { y, m, d } = parse(tanggal);
  return teks
    .replaceAll('{bulan}', `${BULAN[m - 1]} ${y}`)
    .replaceAll('{periode}', `${String(m).padStart(2, '0')}/${y}`)
    .replaceAll('{tanggal}', `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`)
    .slice(0, 255);
}

// ---------------------------------------------------------------------------
// Balik otomatis
// ---------------------------------------------------------------------------
/** Buat jurnal kebalikan untuk satu jurnal POSTED yang terkunci (FOR UPDATE). */
export async function buatJurnalBalik(conn, j) {
  if (j.status !== 'POSTED' || !j.balik_tanggal || j.jurnal_balik_id) return null;
  const lines = (await getLines(conn, j.id)).map((l) => ({ ...l, debit: l.kredit, kredit: l.debit }));
  let balik;
  try {
    balik = await createJurnal(conn, {
      tanggal: tglStr(j.balik_tanggal),
      jenis: ['UMUM', 'PENYESUAIAN'].includes(j.jenis) ? j.jenis : 'PENYESUAIAN',
      sumber: 'BALIK_OTOMATIS',
      refTipe: 'jurnal',
      refId: j.id,
      keterangan: `Balik otomatis ${j.no_jurnal}: ${j.keterangan}`,
      userId: j.dibuat_oleh,
      approverId: j.disetujui_oleh ?? j.dibuat_oleh,
      lines,
      fallbackPeriodeBuka: true,
    });
  } catch (err) {
    if (!(err instanceof SudahDijurnal)) throw err;
    balik = { id: err.jurnalId ?? err.id };
  }
  await query('UPDATE jurnal SET jurnal_balik_id = ? WHERE id = ?', [balik.id, j.id], conn);
  return balik;
}

/** Proses semua balik otomatis yang jatuh tempo (masing-masing transaksi sendiri). */
export async function prosesBalikOtomatis(hariIni = formatDate()) {
  const due = await query("SELECT id FROM jurnal WHERE status = 'POSTED' AND balik_tanggal IS NOT NULL AND balik_tanggal <= ? AND jurnal_balik_id IS NULL ORDER BY balik_tanggal, id LIMIT 500", [hariIni]);
  const hasil = { dibuat: 0, gagal: [] };
  for (const { id } of due) {
    try {
      await transaction(async (conn) => {
        const j = await queryOne('SELECT * FROM jurnal WHERE id = ? FOR UPDATE', [id], conn);
        if (await buatJurnalBalik(conn, j)) hasil.dibuat += 1;
      });
    } catch (err) {
      hasil.gagal.push({ id, pesan: err.message });
    }
  }
  return hasil;
}

// ---------------------------------------------------------------------------
// Jurnal berulang
// ---------------------------------------------------------------------------
async function barisTemplat(conn, id) {
  return query('SELECT akun_id, unit_id, debit, kredit, keterangan FROM jurnal_berulang_baris WHERE berulang_id = ? ORDER BY urutan, id', [id], conn);
}

/**
 * Jalankan jadwal jatuh tempo SATU templat. Tiap jadwal satu transaksi: gagal → galat dicatat, berhenti
 * (jadwal tidak dilewati). @returns {{ dibuat: string[], galat: string|null }}
 */
export async function jalankanTemplat(id, hariIni = formatDate()) {
  const dibuat = [];
  for (let i = 0; i < MAKS_KEJAR; i++) {
    let galat = null;
    let lanjut = false;
    try {
      lanjut = await transaction(async (conn) => {
        const t = await queryOne('SELECT * FROM jurnal_berulang WHERE id = ? FOR UPDATE', [id], conn);
        if (!t || t.status !== 'AKTIF' || !t.berikut) return false;
        const tgl = tglStr(t.berikut);
        if (tgl > hariIni) return false;
        if (t.berakhir && tgl > tglStr(t.berakhir)) {
          await query("UPDATE jurnal_berulang SET status = 'SELESAI', galat_terakhir = NULL WHERE id = ?", [id], conn);
          return false;
        }
        const jalan = await query('INSERT IGNORE INTO jurnal_berulang_jalan (berulang_id, tanggal) VALUES (?, ?)', [id, tgl], conn);
        if (jalan.affectedRows) {
          const lines = (await barisTemplat(conn, id)).map((b) => ({ akunId: Number(b.akun_id), unitId: b.unit_id, debit: toSen(b.debit), kredit: toSen(b.kredit), keterangan: b.keterangan }));
          const j = await createJurnal(conn, {
            tanggal: tgl,
            jenis: t.jenis,
            sumber: 'JURNAL_BERULANG',
            refTipe: 'jurnal_berulang_jalan',
            refId: jalan.insertId,
            keterangan: isiKeterangan(t.keterangan, tgl),
            status: t.perlu_persetujuan ? 'DIAJUKAN' : 'POSTED',
            userId: t.dibuat_oleh,
            approverId: t.disetujui_oleh,
            lines,
          });
          await query('UPDATE jurnal_berulang_jalan SET jurnal_id = ? WHERE id = ?', [j.id, jalan.insertId], conn);
          if (t.balik_otomatis) await query('UPDATE jurnal SET balik_tanggal = ? WHERE id = ?', [awalBulanBerikut(tgl), j.id], conn);
          dibuat.push(j.no_jurnal);
        }
        const next = jadwalBerikut(t, tgl);
        const selesai = t.berakhir && next > tglStr(t.berakhir);
        await query(`UPDATE jurnal_berulang SET berikut = ?, jalan_terakhir = NOW(), galat_terakhir = NULL${selesai ? ", status = 'SELESAI'" : ''} WHERE id = ?`, [next, id], conn);
        return !selesai;
      });
    } catch (err) {
      galat = err.message;
    }
    if (galat) {
      await query('UPDATE jurnal_berulang SET galat_terakhir = ?, jalan_terakhir = NOW() WHERE id = ?', [String(galat).slice(0, 500), id]);
      return { dibuat, galat };
    }
    if (!lanjut) break;
  }
  return { dibuat, galat: null };
}

/** Putaran pekerja: jurnal berulang lalu balik otomatis (jurnal berulang bisa langsung perlu dibalik). */
export async function pekerjaJurnalOtomatis(hariIni = formatDate()) {
  const due = await query("SELECT id FROM jurnal_berulang WHERE status = 'AKTIF' AND berikut IS NOT NULL AND berikut <= ? ORDER BY berikut, id", [hariIni]);
  const berulang = [];
  for (const { id } of due) berulang.push({ id, ...(await jalankanTemplat(id, hariIni)) });
  const balik = await prosesBalikOtomatis(hariIni);
  return { berulang, balik };
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
const barisSchema = z.object({
  akun_id: zx.id('Akun wajib dipilih'),
  unit_id: zx.optId(),
  debit: zx.numOr(0, z.number().min(0).max(999_999_999_999)),
  kredit: zx.numOr(0, z.number().min(0).max(999_999_999_999)),
  keterangan: zx.optStr(255),
});
const templatSchema = z.object({
  nama: zx.str(150, 'Nama templat wajib diisi'),
  jenis: z.enum(['UMUM', 'PENYESUAIAN']).default('UMUM'),
  keterangan: zx.str(255, 'Keterangan wajib diisi'),
  frekuensi: z.enum(['MINGGUAN', 'BULANAN', 'TRIWULANAN', 'TAHUNAN']),
  hari_ke: zx.num(z.number().int().min(0).max(28)),
  mulai: zx.date(),
  berakhir: zx.optDate(),
  balik_otomatis: zx.bool().default(false),
  perlu_persetujuan: zx.bool().default(false),
  baris: z.array(barisSchema).min(2, 'Minimal 2 baris').max(100),
  ajukan: zx.bool().default(false),
}).superRefine((b, ctx) => {
  if (b.frekuensi === 'MINGGUAN' && !(b.hari_ke >= 1 && b.hari_ke <= 7)) ctx.addIssue({ code: 'custom', path: ['hari_ke'], message: 'Mingguan: pilih hari Senin–Minggu' });
  if (b.berakhir && b.berakhir < b.mulai) ctx.addIssue({ code: 'custom', path: ['berakhir'], message: 'Tanggal berakhir sebelum tanggal mulai' });
  if (b.balik_otomatis && b.frekuensi === 'MINGGUAN') ctx.addIssue({ code: 'custom', path: ['balik_otomatis'], message: 'Balik otomatis (awal bulan berikutnya) hanya untuk jadwal bulanan/triwulanan/tahunan' });
});

/** Validasi baris: sisi tunggal, seimbang, akun rinci & aktif. Kembalikan baris rupiah siap simpan + total. */
async function periksaBaris(conn, baris) {
  let d = 0;
  let k = 0;
  for (const [i, b] of baris.entries()) {
    const ds = toSen(b.debit);
    const ks = toSen(b.kredit);
    if (ds > 0 && ks > 0) throw BadRequest(`Baris ${i + 1}: isi debit ATAU kredit, bukan keduanya`);
    if (!ds && !ks) throw BadRequest(`Baris ${i + 1}: nilai masih nol`);
    d += ds;
    k += ks;
  }
  if (d !== k) throw BadRequest(`Templat belum seimbang: selisih ${fromSen(Math.abs(d - k)).toLocaleString('id-ID')}`);
  const ids = [...new Set(baris.map((b) => b.akun_id))];
  const akun = await query('SELECT id, kode, is_header, aktif FROM akun WHERE id IN (?)', [ids], conn);
  if (akun.length !== ids.length) throw ValidationError({ baris: 'Ada akun yang tidak ditemukan' });
  for (const a of akun) if (a.is_header || !a.aktif) throw ValidationError({ baris: `Akun ${a.kode} tidak bisa dijurnal (induk / nonaktif)` });
  return fromSen(d);
}

async function simpanBaris(conn, id, baris) {
  await query('DELETE FROM jurnal_berulang_baris WHERE berulang_id = ?', [id], conn);
  await query('INSERT INTO jurnal_berulang_baris (berulang_id, urutan, akun_id, unit_id, debit, kredit, keterangan) VALUES ?', [baris.map((b, i) => [id, i + 1, b.akun_id, b.unit_id ?? null, b.debit || 0, b.kredit || 0, b.keterangan ?? null])], conn);
}

async function detail(id) {
  const t = await queryOne(
    `SELECT t.*, u.nama AS dibuat_nama, s.nama AS disetujui_nama FROM jurnal_berulang t
       LEFT JOIN pengguna u ON u.id = t.dibuat_oleh LEFT JOIN pengguna s ON s.id = t.disetujui_oleh WHERE t.id = ?`,
    [id],
  );
  if (!t) throw NotFound('Templat jurnal berulang');
  t.baris = await query(
    `SELECT b.*, a.kode AS akun_kode, a.nama AS akun_nama, un.nama AS unit_nama FROM jurnal_berulang_baris b
       JOIN akun a ON a.id = b.akun_id LEFT JOIN unit un ON un.id = b.unit_id WHERE b.berulang_id = ? ORDER BY b.urutan, b.id`,
    [id],
  );
  t.jalan = await query(
    `SELECT r.tanggal, r.jurnal_id, j.no_jurnal, j.status, j.total FROM jurnal_berulang_jalan r LEFT JOIN jurnal j ON j.id = r.jurnal_id
      WHERE r.berulang_id = ? ORDER BY r.tanggal DESC LIMIT 60`,
    [id],
  );
  return t;
}

jurnalBerulangRouter.get('/jurnal-berulang', requirePermission('akuntansi.lihat', 'akuntansi.jurnal', 'akuntansi.setujui'), async (req, res) => {
  const pg = parsePaging(req.query);
  const where = [];
  const params = [];
  if (req.query.status) { where.push('t.status = ?'); params.push(String(req.query.status)); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await query(
    `SELECT t.id, t.nama, t.jenis, t.keterangan, t.frekuensi, t.hari_ke, t.mulai, t.berakhir, t.berikut, t.balik_otomatis, t.perlu_persetujuan,
            t.total, t.status, t.dibuat_oleh, t.galat_terakhir, t.jalan_terakhir, u.nama AS dibuat_nama,
            (SELECT COUNT(*) FROM jurnal_berulang_jalan r WHERE r.berulang_id = t.id) AS jumlah_jalan
       FROM jurnal_berulang t LEFT JOIN pengguna u ON u.id = t.dibuat_oleh ${w}
      ORDER BY FIELD(t.status, 'DIAJUKAN', 'AKTIF', 'DRAFT', 'DITOLAK', 'NONAKTIF', 'SELESAI'), t.nama LIMIT ? OFFSET ?`,
    [...params, pg.limit, pg.offset],
  );
  const total = await queryOne(`SELECT COUNT(*) AS n FROM jurnal_berulang t ${w}`, params);
  return ok(res, rows, pageMeta(pg, Number(total.n)));
});

jurnalBerulangRouter.get('/jurnal-berulang/:id', requirePermission('akuntansi.lihat', 'akuntansi.jurnal', 'akuntansi.setujui'), async (req, res) => ok(res, await detail(paramId(req))));

jurnalBerulangRouter.post('/jurnal-berulang', requirePermission('akuntansi.jurnal'), validate({ body: templatSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (conn) => {
    const total = await periksaBaris(conn, b.baris);
    const r = await query(
      `INSERT INTO jurnal_berulang (nama, jenis, keterangan, frekuensi, hari_ke, mulai, berakhir, balik_otomatis, perlu_persetujuan, total, status, dibuat_oleh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.nama, b.jenis, b.keterangan, b.frekuensi, b.hari_ke, b.mulai, b.berakhir ?? null, b.balik_otomatis ? 1 : 0, b.perlu_persetujuan ? 1 : 0, total, b.ajukan ? 'DIAJUKAN' : 'DRAFT', req.user.id],
      conn,
    );
    await simpanBaris(conn, r.insertId, b.baris);
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'jurnal_berulang', entitasId: id, data: { nama: b.nama, frekuensi: b.frekuensi } });
  return created(res, await detail(id));
});

jurnalBerulangRouter.patch('/jurnal-berulang/:id', requirePermission('akuntansi.jurnal'), validate({ body: templatSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const t = await queryOne('SELECT * FROM jurnal_berulang WHERE id = ? FOR UPDATE', [id], conn);
    if (!t) throw NotFound('Templat jurnal berulang');
    if (!['DRAFT', 'DITOLAK', 'NONAKTIF', 'DIAJUKAN'].includes(t.status)) throw Conflict(`Templat berstatus ${t.status} — nonaktifkan dulu sebelum diubah`);
    const total = await periksaBaris(conn, b.baris);
    // Pengubah menjadi "pengaju" baru → pemisahan tugas berlaku terhadapnya. Jadwal dihitung ulang saat disetujui.
    await query(
      `UPDATE jurnal_berulang SET nama = ?, jenis = ?, keterangan = ?, frekuensi = ?, hari_ke = ?, mulai = ?, berakhir = ?, balik_otomatis = ?, perlu_persetujuan = ?,
              total = ?, status = ?, dibuat_oleh = ?, disetujui_oleh = NULL, disetujui_at = NULL, catatan_review = NULL, berikut = NULL WHERE id = ?`,
      [b.nama, b.jenis, b.keterangan, b.frekuensi, b.hari_ke, b.mulai, b.berakhir ?? null, b.balik_otomatis ? 1 : 0, b.perlu_persetujuan ? 1 : 0, total, b.ajukan ? 'DIAJUKAN' : 'DRAFT', req.user.id, id],
      conn,
    );
    await simpanBaris(conn, id, b.baris);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jurnal_berulang', entitasId: id, data: { nama: b.nama } });
  return ok(res, await detail(id));
});

jurnalBerulangRouter.delete('/jurnal-berulang/:id', requirePermission('akuntansi.jurnal'), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const t = await queryOne('SELECT status FROM jurnal_berulang WHERE id = ? FOR UPDATE', [id], conn);
    if (!t) throw NotFound('Templat jurnal berulang');
    if (t.status === 'AKTIF') throw Conflict('Nonaktifkan templat dulu');
    const n = await queryOne('SELECT COUNT(*) AS n FROM jurnal_berulang_jalan WHERE berulang_id = ?', [id], conn);
    if (Number(n.n)) throw Conflict('Templat sudah pernah membuat jurnal — nonaktifkan saja agar riwayatnya tetap ada');
    await query('DELETE FROM jurnal_berulang WHERE id = ?', [id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'jurnal_berulang', entitasId: id });
  return ok(res, { id });
});

const ubahStatus = (aksi, fn, izin) =>
  jurnalBerulangRouter.post(`/jurnal-berulang/:id/${aksi}`, requirePermission(...izin), async (req, res) => {
    const id = paramId(req);
    const hasil = await transaction(async (conn) => {
      const t = await queryOne('SELECT * FROM jurnal_berulang WHERE id = ? FOR UPDATE', [id], conn);
      if (!t) throw NotFound('Templat jurnal berulang');
      return fn(conn, t, req);
    });
    let jalan = null;
    if (aksi === 'setujui' || aksi === 'jalankan') jalan = await jalankanTemplat(id);
    await audit(req, { aksi: 'UPDATE', entitas: 'jurnal_berulang', entitasId: id, data: { aksi, ...(hasil ?? {}), dibuat: jalan?.dibuat } });
    return ok(res, { ...(await detail(id)), hasil_jalan: jalan });
  });

ubahStatus('ajukan', async (conn, t) => {
  if (!['DRAFT', 'DITOLAK'].includes(t.status)) throw Conflict(`Templat berstatus ${t.status}`);
  await query("UPDATE jurnal_berulang SET status = 'DIAJUKAN' WHERE id = ?", [t.id], conn);
}, ['akuntansi.jurnal']);

ubahStatus('setujui', async (conn, t, req) => {
  if (!['DIAJUKAN', 'NONAKTIF'].includes(t.status)) throw Conflict(`Templat berstatus ${t.status}, bukan DIAJUKAN/NONAKTIF`);
  if (Number(t.dibuat_oleh) === Number(req.user.id)) throw Forbidden('Templat harus disetujui pengguna lain (bukan pembuat/pengubahnya)');
  // NONAKTIF → aktif kembali: lanjutkan dari jadwal tertunda (berikut) bila ada; selain itu dari tanggal mulai.
  const berikut = t.status === 'NONAKTIF' && t.berikut ? tglStr(t.berikut) : jadwalPertama(t, tglStr(t.mulai));
  if (t.berakhir && berikut > tglStr(t.berakhir)) throw Conflict(`Jadwal pertama (${berikut}) sudah melewati tanggal berakhir`);
  await query("UPDATE jurnal_berulang SET status = 'AKTIF', berikut = ?, disetujui_oleh = ?, disetujui_at = NOW(), catatan_review = ?, galat_terakhir = NULL WHERE id = ?", [berikut, req.user.id, String(req.body?.catatan ?? '').slice(0, 255) || null, t.id], conn);
  return { berikut };
}, ['akuntansi.setujui']);

ubahStatus('tolak', async (conn, t, req) => {
  if (t.status !== 'DIAJUKAN') throw Conflict(`Templat berstatus ${t.status}`);
  const catatan = String(req.body?.catatan ?? '').trim();
  if (catatan.length < 3) throw ValidationError({ catatan: 'Alasan penolakan wajib diisi' });
  await query("UPDATE jurnal_berulang SET status = 'DITOLAK', catatan_review = ? WHERE id = ?", [catatan.slice(0, 255), t.id], conn);
}, ['akuntansi.setujui']);

ubahStatus('nonaktif', async (conn, t, req) => {
  if (t.status !== 'AKTIF') throw Conflict(`Templat berstatus ${t.status}`);
  if (!hasPermission(req.user.izin, 'akuntansi.setujui') && Number(t.dibuat_oleh) !== Number(req.user.id)) throw Forbidden('Hanya pembuat templat atau penyetuju akuntansi');
  await query("UPDATE jurnal_berulang SET status = 'NONAKTIF' WHERE id = ?", [t.id], conn);
}, ['akuntansi.jurnal', 'akuntansi.setujui']);

ubahStatus('jalankan', async (_conn, t) => {
  if (t.status !== 'AKTIF') throw Conflict(`Templat berstatus ${t.status}`);
}, ['akuntansi.jurnal', 'akuntansi.setujui']);
