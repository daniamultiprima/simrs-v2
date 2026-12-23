/**
 * JURNAL — daftar, jurnal manual + persetujuan berjenjang, pembatalan, posting ulang.
 *
 *   GET    /akuntansi/jurnal                    daftar (filter tanggal, status, jenis, sumber, akun, q)
 *   GET    /akuntansi/jurnal/persetujuan        kotak masuk persetujuan (DIAJUKAN, bukan milik sendiri)
 *   GET    /akuntansi/jurnal/:id                detail + baris
 *   POST   /akuntansi/jurnal                    buat jurnal manual (DRAFT, atau langsung ajukan)
 *   PATCH  /akuntansi/jurnal/:id                ubah DRAFT / DITOLAK (hanya pembuat)
 *   DELETE /akuntansi/jurnal/:id                hapus DRAFT (hanya pembuat)
 *   POST   /akuntansi/jurnal/:id/ajukan         DRAFT/DITOLAK → DIAJUKAN
 *   POST   /akuntansi/jurnal/:id/setujui        DIAJUKAN → POSTED (pemisahan tugas: bukan pembuat)
 *   POST   /akuntansi/jurnal/:id/tolak          DIAJUKAN → DITOLAK { catatan }
 *   POST   /akuntansi/jurnal/:id/batal          POSTED → DIBATALKAN + jurnal pembalik { alasan }
 *   GET    /akuntansi/posting/belum             sumber transaksi yang belum terjurnal
 *   POST   /akuntansi/posting/ulang             posting ulang { dari, sampai }
 *   GET    /akuntansi/posting/gagal             daftar posting otomatis yang gagal
 *   POST   /akuntansi/posting/gagal/:id/ulang   ulangi satu posting gagal
 */
import { formatDate } from '../../utils/date.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { AppError, BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { assertCanApprove } from '../../core/hierarki.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { assertPeriodeBuka, createJurnal, insertDetails, reverseJurnal, compactLines, getLines } from './jurnal.service.js';
import { periksaAnggaran } from '../anggaran/anggaran.service.js';
import { toSen, fromSen } from './money.js';
import { belumDijurnal, postingUlang, ulangGagal } from './posting.js';
import { pulihkanPenghapusanJurnal } from './piutang-hapus.js';
import { buatJurnalBalik, tglStr } from './jurnal-berulang.js';
import { tandaiGiroJurnalBatal } from './giro.core.js';

export const jurnalRouter = Router();

/** Tanggal kalender nyata "YYYY-MM-DD" (2026-13-45 / 2026-02-30 ditolak). */
const tanggalSah = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const tanggalRange = (q) => {
  const today = formatDate();
  // Kosong → bawaan (awal bulan berjalan s.d. hari ini); diisi tapi tidak sah → 422, jangan diam-diam diganti.
  const salah = {};
  for (const k of ['dari', 'sampai']) if (q[k] != null && q[k] !== '' && !tanggalSah(String(q[k]))) salah[k] = 'Tanggal tidak valid';
  if (Object.keys(salah).length) throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal tidak valid', salah);
  const dari = q.dari ? String(q.dari) : `${today.slice(0, 7)}-01`;
  const sampai = q.sampai ? String(q.sampai) : today;
  if (sampai < dari) throw BadRequest('Tanggal akhir tidak boleh sebelum tanggal awal');
  if ((Date.parse(sampai) - Date.parse(dari)) / 86_400_000 > 1100) throw BadRequest('Rentang tanggal maksimal 3 tahun');
  return { dari, sampai };
};
export { tanggalRange, tanggalSah };

// ---- Daftar ---------------------------------------------------------------
jurnalRouter.get('/jurnal', requirePermission('akuntansi.lihat', 'akuntansi.jurnal'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'j.tanggal', no: 'j.no_jurnal', total: 'j.total' }, defaultSort: 'j.tanggal', defaultDir: 'DESC' });
  const { dari, sampai } = tanggalRange(req.query);
  const where = ['j.tanggal BETWEEN ? AND ?'];
  const params = [dari, sampai];
  for (const [p, col] of [['status', 'j.status'], ['jenis', 'j.jenis'], ['sumber', 'j.sumber']]) {
    if (req.query[p]) {
      where.push(`${col} = ?`);
      params.push(String(req.query[p]));
    }
  }
  if (req.query.akun_id) {
    where.push('EXISTS (SELECT 1 FROM jurnal_detail d WHERE d.jurnal_id = j.id AND d.akun_id = ?)');
    params.push(Number(req.query.akun_id));
  }
  if (paging.search) {
    where.push('(j.no_jurnal LIKE ? OR j.keterangan LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT j.id, j.no_jurnal, j.tanggal, j.jenis, j.sumber, j.ref_tipe, j.ref_id, j.keterangan, j.total, j.status,
              u.nama AS dibuat_nama, s.nama AS disetujui_nama
         FROM jurnal j LEFT JOIN pengguna u ON u.id = j.dibuat_oleh LEFT JOIN pengguna s ON s.id = j.disetujui_oleh
         ${w} ${paging.orderSql}, j.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM jurnal j ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});

jurnalRouter.get('/jurnal/persetujuan', requirePermission('akuntansi.setujui'), async (req, res) => {
  const rows = await query(
    `SELECT j.id, j.no_jurnal, j.tanggal, j.keterangan, j.total, j.diajukan_at, j.dibuat_oleh, u.nama AS dibuat_nama
       FROM jurnal j LEFT JOIN pengguna u ON u.id = j.dibuat_oleh
      WHERE j.status = 'DIAJUKAN' AND j.dibuat_oleh <> ? ORDER BY j.diajukan_at LIMIT 200`,
    [req.user.id],
  );
  return ok(res, rows);
});

async function detailJurnal(id) {
  const j = await queryOne(
    `SELECT j.*, u.nama AS dibuat_nama, s.nama AS disetujui_nama, b.nama AS dibatalkan_nama,
            ja.no_jurnal AS asal_no, (SELECT jp.id FROM jurnal jp WHERE jp.jurnal_asal_id = j.id LIMIT 1) AS pembalik_id,
            jb.no_jurnal AS balik_no, jb.status AS balik_status,
            (SELECT jo.no_jurnal FROM jurnal jo WHERE jo.jurnal_balik_id = j.id LIMIT 1) AS dibalik_dari_no
       FROM jurnal j LEFT JOIN pengguna u ON u.id = j.dibuat_oleh LEFT JOIN pengguna s ON s.id = j.disetujui_oleh
       LEFT JOIN pengguna b ON b.id = j.dibatalkan_oleh LEFT JOIN jurnal ja ON ja.id = j.jurnal_asal_id
       LEFT JOIN jurnal jb ON jb.id = j.jurnal_balik_id
      WHERE j.id = ?`,
    [id],
  );
  if (!j) throw NotFound('Jurnal');
  j.baris = await query(
    `SELECT d.*, a.kode AS akun_kode, a.nama AS akun_nama, un.nama AS unit_nama, pj.nama AS penjamin_nama
       FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id LEFT JOIN unit un ON un.id = d.unit_id LEFT JOIN penjamin pj ON pj.id = d.penjamin_id
      WHERE d.jurnal_id = ? ORDER BY d.urutan`,
    [id],
  );
  return j;
}

jurnalRouter.get('/jurnal/:id', requirePermission('akuntansi.lihat', 'akuntansi.jurnal'), async (req, res) => ok(res, await detailJurnal(paramId(req))));

// ---- Jurnal manual ----------------------------------------------------------
const barisSchema = z.object({
  akun_id: zx.id('Akun wajib dipilih'),
  unit_id: zx.optId(),
  debit: zx.numOr(0, z.number().min(0).max(999_999_999_999)), // sisi yang tidak diisi = 0
  kredit: zx.numOr(0, z.number().min(0).max(999_999_999_999)),
  keterangan: zx.optStr(255),
});
const jurnalSchema = z.object({
  tanggal: zx.date(),
  jenis: z.enum(['UMUM', 'PENYESUAIAN', 'SALDO_AWAL']).default('UMUM'),
  keterangan: zx.str(255, 'Keterangan wajib diisi'),
  baris: z.array(barisSchema).min(2, 'Minimal 2 baris').max(200),
  ajukan: zx.bool().default(false),
  // Jurnal kebalikan otomatis (akrual): dibuat pada tanggal ini setelah jurnal POSTED (jurnal-berulang.js).
  balik_tanggal: zx.optDate(),
}).superRefine((b, ctx) => {
  if (!b.balik_tanggal) return;
  if (b.jenis === 'SALDO_AWAL') ctx.addIssue({ code: 'custom', path: ['balik_tanggal'], message: 'Jurnal saldo awal tidak dibalik otomatis' });
  else if (b.balik_tanggal <= b.tanggal) ctx.addIssue({ code: 'custom', path: ['balik_tanggal'], message: 'Tanggal balik harus sesudah tanggal jurnal' });
});

/** Ubah baris form → baris sen + validasi seimbang (pesan jelas untuk form). */
function toLines(baris) {
  const lines = baris.map((b) => ({ akunId: b.akun_id, unitId: b.unit_id ?? null, debit: toSen(b.debit), kredit: toSen(b.kredit), keterangan: b.keterangan ?? null }));
  for (const [i, l] of lines.entries()) {
    if (l.debit > 0 && l.kredit > 0) throw BadRequest(`Baris ${i + 1}: isi debit ATAU kredit, bukan keduanya`);
  }
  const d = lines.reduce((a, l) => a + l.debit, 0);
  const k = lines.reduce((a, l) => a + l.kredit, 0);
  if (d !== k) throw BadRequest(`Jurnal belum seimbang: selisih ${fromSen(Math.abs(d - k)).toLocaleString('id-ID')}`);
  if (d === 0) throw BadRequest('Nilai jurnal masih nol');
  return lines;
}

jurnalRouter.post('/jurnal', requirePermission('akuntansi.jurnal'), validate({ body: jurnalSchema }), async (req, res) => {
  const b = req.body;
  const lines = toLines(b.baris);
  const j = await transaction(async (conn) => {
    await assertPeriodeBuka(conn, b.tanggal);
    const j = await createJurnal(conn, { tanggal: b.tanggal, jenis: b.jenis, sumber: 'MANUAL', keterangan: b.keterangan, lines, status: b.ajukan ? 'DIAJUKAN' : 'DRAFT', userId: req.user.id });
    if (b.balik_tanggal) await query('UPDATE jurnal SET balik_tanggal = ? WHERE id = ?', [b.balik_tanggal, j.id], conn);
    return j;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'jurnal', entitasId: j.id, data: { no: j.no_jurnal, keterangan: b.keterangan } });
  return created(res, await detailJurnal(j.id));
});

async function lockOwnEditable(conn, id, user) {
  const j = await queryOne('SELECT * FROM jurnal WHERE id = ? FOR UPDATE', [id], conn);
  if (!j) throw NotFound('Jurnal');
  // Jurnal hasil impor Accurate (accurate.js) diperlakukan seperti jurnal manual: bisa diperbaiki / dihapus pembuatnya.
  if (!['MANUAL', 'IMPOR_ACCURATE'].includes(j.sumber)) throw Forbidden('Jurnal otomatis tidak bisa diubah — batalkan lalu posting ulang');
  if (!['DRAFT', 'DITOLAK'].includes(j.status)) throw Conflict(`Jurnal berstatus ${j.status} tidak bisa diubah`);
  if (j.dibuat_oleh !== user.id) throw Forbidden('Hanya pembuat jurnal yang dapat mengubahnya');
  return j;
}

jurnalRouter.patch('/jurnal/:id', requirePermission('akuntansi.jurnal'), validate({ body: jurnalSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const lines = compactLines(toLines(b.baris));
  await transaction(async (conn) => {
    await lockOwnEditable(conn, id, req.user);
    await assertPeriodeBuka(conn, b.tanggal);
    const total = lines.reduce((a, l) => a + l.debit, 0);
    await query(
      "UPDATE jurnal SET tanggal = ?, jenis = ?, keterangan = ?, total = ?, status = ?, diajukan_at = IF(? = 'DIAJUKAN', NOW(), NULL), catatan_review = NULL, balik_tanggal = ? WHERE id = ?",
      [b.tanggal, b.jenis, b.keterangan, fromSen(total), b.ajukan ? 'DIAJUKAN' : 'DRAFT', b.ajukan ? 'DIAJUKAN' : 'DRAFT', b.balik_tanggal ?? null, id],
      conn,
    );
    await query('DELETE FROM jurnal_detail WHERE jurnal_id = ?', [id], conn);
    // Validasi akun dilakukan ulang lewat createJurnal? Tidak — cukup cek detail & aktif di sini.
    const akun = await query('SELECT id, kode, is_header, aktif FROM akun WHERE id IN (?)', [[...new Set(lines.map((l) => l.akunId))]], conn);
    for (const a of akun) if (a.is_header || !a.aktif) throw BadRequest(`Akun ${a.kode} tidak bisa dijurnal (header / nonaktif)`);
    if (akun.length !== new Set(lines.map((l) => l.akunId)).size) throw BadRequest('Ada akun yang tidak ditemukan');
    await insertDetails(conn, id, lines);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jurnal', entitasId: id, data: { keterangan: b.keterangan } });
  return ok(res, await detailJurnal(id));
});

jurnalRouter.delete('/jurnal/:id', requirePermission('akuntansi.jurnal'), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const j = await lockOwnEditable(conn, id, req.user);
    if (j.status !== 'DRAFT') throw Conflict('Hanya DRAFT yang bisa dihapus');
    await query('DELETE FROM jurnal WHERE id = ?', [id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'jurnal', entitasId: id });
  return ok(res, { id });
});

jurnalRouter.post('/jurnal/:id/ajukan', requirePermission('akuntansi.jurnal'), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const j = await lockOwnEditable(conn, id, req.user);
    await assertPeriodeBuka(conn, j.tanggal);
    await query("UPDATE jurnal SET status = 'DIAJUKAN', diajukan_at = NOW() WHERE id = ?", [id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jurnal', entitasId: id, data: { status: 'DIAJUKAN' } });
  return ok(res, await detailJurnal(id));
});

jurnalRouter.post('/jurnal/:id/setujui', requirePermission('akuntansi.setujui'), async (req, res) => {
  const id = paramId(req);
  const peringatanAnggaran = await transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jurnal WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jurnal');
    if (j.status !== 'DIAJUKAN') throw Conflict(`Jurnal berstatus ${j.status}, bukan DIAJUKAN`);
    // Pemisahan tugas: pembuat tidak boleh menyetujui jurnalnya sendiri.
    await assertCanApprove(req.user, j.dibuat_oleh, 'akuntansi.setujui');
    await assertPeriodeBuka(conn, j.tanggal);
    const sum = await queryOne('SELECT SUM(debit) AS d, SUM(kredit) AS k FROM jurnal_detail WHERE jurnal_id = ?', [id], conn);
    if (toSen(sum.d) !== toSen(sum.k) || !toSen(sum.d)) throw Conflict('Jurnal tidak seimbang');
    // Paket F2 (N3-20): peringatan/blokir anggaran saat jurnal manual diposting.
    const pa = await periksaAnggaran(conn, { tanggal: String(j.tanggal), lines: await getLines(conn, id) });
    await query("UPDATE jurnal SET status = 'POSTED', disetujui_oleh = ?, disetujui_at = NOW(), catatan_review = ? WHERE id = ?", [req.user.id, String(req.body?.catatan ?? '').slice(0, 255) || null, id], conn);
    // Balik otomatis yang tanggalnya sudah lewat/hari ini → langsung dibuat (selebihnya oleh pekerja harian).
    if (j.balik_tanggal && tglStr(j.balik_tanggal) <= formatDate()) {
      await buatJurnalBalik(conn, await queryOne('SELECT * FROM jurnal WHERE id = ? FOR UPDATE', [id], conn));
    }
    return pa;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jurnal', entitasId: id, data: { status: 'POSTED' } });
  return ok(res, { ...(await detailJurnal(id)), peringatan_anggaran: peringatanAnggaran });
});

jurnalRouter.post('/jurnal/:id/tolak', requirePermission('akuntansi.setujui'), validate({ body: z.object({ catatan: zx.str(255, 'Alasan penolakan wajib diisi') }) }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const j = await queryOne('SELECT * FROM jurnal WHERE id = ? FOR UPDATE', [id], conn);
    if (!j) throw NotFound('Jurnal');
    if (j.status !== 'DIAJUKAN') throw Conflict('Hanya jurnal DIAJUKAN yang bisa ditolak');
    await assertCanApprove(req.user, j.dibuat_oleh, 'akuntansi.setujui');
    await query("UPDATE jurnal SET status = 'DITOLAK', catatan_review = ? WHERE id = ?", [req.body.catatan, id], conn);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jurnal', entitasId: id, data: { status: 'DITOLAK', catatan: req.body.catatan } });
  return ok(res, await detailJurnal(id));
});

/**
 * Jurnal yang punya BUKU PEMBANTU (kartu utang, register aset, deposit, kartu piutang penerimaan)
 * — membalik jurnalnya saja membuat buku besar ≠ buku pembantu (mis. utang tetap "lunas" tetapi
 * akun utang terbuka lagi) dan posting ulang tidak memulihkannya.
 *  - PENERIMAAN_PIUTANG: kartu piutang ikut dipulihkan (baris pembayaran ditandai batal).
 *  - Sumber lain di bawah: ditolak, arahkan ke menu asalnya / jurnal koreksi.
 */
const BATAL_DARI_MENU_ASAL = {
  PENERIMAAN_KLAIM: 'penerimaan klaim BPJS (Akuntansi → Penerimaan Klaim BPJS → Batalkan)',
  SELISIH_FAKTUR: 'verifikasi faktur pemasok (Akuntansi → Verifikasi Faktur Pemasok → Batalkan verifikasi)',
  BAYAR_HUTANG: 'pembayaran utang (kartu utang pemasok → riwayat pembayaran → Batalkan)',
  UANG_MUKA_PEMASOK: 'uang muka pemasok (Utang Pemasok → Uang muka)',
  PAKAI_UANG_MUKA: 'pemakaian uang muka pemasok (Utang Pemasok → Uang muka → mutasi)',
  KEMBALI_UANG_MUKA: 'pengembalian uang muka pemasok (Utang Pemasok → Uang muka → mutasi)',
  HUTANG_MANUAL: 'pencatatan utang manual (kartu utang pemasok)',
  ASET_PEROLEHAN: 'perolehan aset tetap (register aset)',
  ASET_PELEPASAN: 'pelepasan aset tetap (register aset)',
  DEPOSIT_TERIMA: 'penerimaan deposit pasien (saldo deposit)',
  DEPOSIT_REFUND: 'pengembalian deposit pasien (saldo deposit)',
};
async function siapkanBatalBukuPembantu(conn, id, { userId = null, alasan = 'Jurnal dibatalkan' } = {}) {
  const j = await queryOne('SELECT id, sumber, status FROM jurnal WHERE id = ? FOR UPDATE', [id], conn);
  if (!j || j.status !== 'POSTED') return; // pesan baku dari reverseJurnal
  if (BATAL_DARI_MENU_ASAL[j.sumber]) {
    throw Conflict(`Jurnal ini adalah ${BATAL_DARI_MENU_ASAL[j.sumber]}. Membalik jurnalnya saja membuat buku besar tidak cocok dengan buku pembantu — koreksi melalui menu asalnya atau dengan transaksi/jurnal penyesuaian.`);
  }
  if (j.sumber === 'PENERIMAAN_PIUTANG') {
    const rows = await query('SELECT id, piutang_id, jumlah FROM piutang_pembayaran WHERE jurnal_id = ? AND batal = 0 FOR UPDATE', [id], conn);
    for (const r of rows) {
      await query('UPDATE piutang_pembayaran SET batal = 1 WHERE id = ?', [r.id], conn);
      await query("UPDATE piutang SET terbayar = terbayar - ?, status = IF(nominal <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?", [r.jumlah, r.piutang_id], conn);
    }
    // Penerimaan dari pencairan giro/cek → register giro ikut BATAL.
    await tandaiGiroJurnalBatal(conn, id, alasan, userId);
  }
  // Penghapusan / potongan piutang (jurnal penghapusan sendiri atau potongan di jurnal penerimaan) → kartu piutang
  // & invoice penjamin dipulihkan.
  if (j.sumber === 'PENERIMAAN_PIUTANG' || j.sumber === 'PENGHAPUSAN_PIUTANG') await pulihkanPenghapusanJurnal(conn, id, userId, alasan);
}

jurnalRouter.post('/jurnal/:id/batal', requirePermission('akuntansi.setujui'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan pembatalan wajib diisi'), tanggal: zx.optDate() }) }), async (req, res) => {
  const id = paramId(req);
  const rev = await transaction(async (conn) => {
    // Jurnal pembayaran / penerimaan yang tercatat di invoice penjamin: membalik jurnal saja membuat
    // invoice & kartu piutang tetap "dibayar" sementara buku besar terbuka lagi (tidak sinkron, dan
    // posting ulang tidak memulihkannya). Pembatalan wajib lewat layar Invoice Penjamin.
    const tautInvoice = await queryOne(
      `SELECT i.no_invoice FROM invoice_penjamin_bayar b JOIN invoice_penjamin i ON i.id = b.invoice_id
        WHERE b.jurnal_id = ? AND b.dibatalkan_at IS NULL LIMIT 1`,
      [id],
      conn,
    );
    if (tautInvoice) {
      throw Conflict(`Jurnal ini adalah pembayaran invoice penjamin ${tautInvoice.no_invoice}. Batalkan dari Penjamin → Invoice → Riwayat pembayaran agar invoice & kartu piutang ikut dipulihkan.`);
    }
    await siapkanBatalBukuPembantu(conn, id, { userId: req.user.id, alasan: req.body.alasan });
    const r = await reverseJurnal(conn, id, { alasan: req.body.alasan, userId: req.user.id, tanggal: req.body.tanggal ?? undefined });
    // Jurnal asal punya jurnal balik otomatis yang sudah POSTED → ikut dibalik agar efek bersihnya nol.
    const asal = await queryOne('SELECT jurnal_balik_id, no_jurnal FROM jurnal WHERE id = ?', [id], conn);
    if (asal?.jurnal_balik_id) {
      const jb = await queryOne('SELECT id, status FROM jurnal WHERE id = ? FOR UPDATE', [asal.jurnal_balik_id], conn);
      if (jb?.status === 'POSTED') await reverseJurnal(conn, jb.id, { alasan: `Ikut batal jurnal asal ${asal.no_jurnal}: ${req.body.alasan}`, userId: req.user.id, tanggal: req.body.tanggal ?? undefined });
    }
    return r;
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'jurnal', entitasId: id, data: { status: 'DIBATALKAN', pembalik: rev.no_jurnal, alasan: req.body.alasan } });
  return ok(res, await detailJurnal(id));
});

// ---- Posting ulang ------------------------------------------------------------
jurnalRouter.get('/posting/belum', requirePermission('akuntansi.jurnal', 'akuntansi.tutup_buku'), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.query);
  return ok(res, await belumDijurnal(dari, sampai));
});

jurnalRouter.post('/posting/ulang', requirePermission('akuntansi.jurnal', 'akuntansi.tutup_buku'), async (req, res) => {
  const { dari, sampai } = tanggalRange(req.body ?? {});
  const hasil = await postingUlang(dari, sampai);
  await audit(req, { aksi: 'UPDATE', entitas: 'posting_ulang', data: { dari, sampai, hasil } });
  return ok(res, hasil);
});

jurnalRouter.get('/posting/gagal', requirePermission('akuntansi.jurnal', 'akuntansi.tutup_buku'), async (req, res) => {
  const rows = await query(`SELECT * FROM akuntansi_posting_gagal WHERE selesai = ? ORDER BY updated_at DESC LIMIT 300`, [req.query.selesai === 'true' ? 1 : 0]);
  return ok(res, rows);
});

jurnalRouter.post('/posting/gagal/:id/ulang', requirePermission('akuntansi.jurnal', 'akuntansi.tutup_buku'), async (req, res) => {
  const row = await queryOne('SELECT * FROM akuntansi_posting_gagal WHERE id = ?', [paramId(req)]);
  if (!row) throw NotFound('Entri');
  const hasil = await ulangGagal(row);
  return ok(res, { hasil });
});
