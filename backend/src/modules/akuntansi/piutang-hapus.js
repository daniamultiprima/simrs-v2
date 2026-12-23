/**
 * PENGHAPUSAN / PENYELESAIAN PIUTANG — mengurangi sisa piutang tanpa uang masuk (migrasi 823).
 *
 *   SELISIH_PENJAMIN (dibebankan POTONGAN): penjamin non-BPJS membayar kurang dari tagihan dan selisihnya disepakati
 *                                           tidak ditagih lagi → Dr POTONGAN.PENJAMIN (kontra pendapatan) / Cr Piutang
 *   HAPUS_BUKU (CADANGAN)                 : piutang tak tertagih dibebankan ke cadangan CKPN yang sudah dibentuk
 *                                           → Dr CKPN.CADANGAN / Cr Piutang (saldo cadangan harus cukup)
 *   HAPUS_BUKU (BEBAN)                    : langsung beban → Dr CKPN.BEBAN / Cr Piutang
 *
 * Kontrol:
 *  - jumlah ≤ batas (Pengaturan → Piutang) → langsung POSTED; di atas batas → DIAJUKAN, disetujui pengguna LAIN
 *    berizin akuntansi.setujui (maker–checker). Pengajuan yang menunggu mengurangi sisa yang boleh diajukan lagi.
 *  - porsi PASIEN tagihan kasir → lewat Kasir; piutang klaim BPJS → lewat modul Klaim (selisih klaim) — ditolak.
 *  - kartu piutang: piutang.dihapus; invoice penjamin: invoice_penjamin.penyelesaian (sinkronPenyelesaianInvoice).
 *  - pembatalan: jurnal dibalik (periode tutup → periode buka) & kartu piutang/invoice dipulihkan. Membatalkan
 *    jurnal dari menu Jurnal juga memulihkan (pulihkanPenghapusanJurnal dipanggil jurnal.routes.js).
 *
 * Potongan yang dicatat BERSAMA penerimaan (Piutang → Penerimaan, kolom potongan) memakai fungsi yang sama
 * (catatPotonganPenerimaan) dengan jurnal penerimaan sebagai jurnal_id.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { EFEKTIF, assertPeriodeBuka, createJurnal, cr, dr, resolveAkun, reverseJurnal } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { getPengaturanAkt } from './coa.js';
import { sinkronPenyelesaianInvoice } from '../kontrak/invoice.service.js';

export const piutangHapusRouter = Router();

/** Kolom DATE bisa berupa string (dateStrings) atau Date. */
const tglStr = (v) => (typeof v === 'string' ? v.slice(0, 10) : formatDate(v));

export const JENIS_HAPUS = ['SELISIH_PENJAMIN', 'HAPUS_BUKU'];
const AKUN_DEBIT = { POTONGAN: ['POTONGAN.PENJAMIN'], CADANGAN: ['CKPN.CADANGAN'], BEBAN: ['CKPN.BEBAN'] };

/** Kunci & validasi piutang yang akan dikurangi. */
async function kunciPiutang(conn, piutangId) {
  const p = await queryOne(
    `SELECT p.*, pj.jenis AS penjamin_jenis, pj.nama AS penjamin_nama FROM piutang p LEFT JOIN penjamin pj ON pj.id = p.penjamin_id
      WHERE p.id = ? FOR UPDATE`,
    [piutangId],
    conn,
  );
  if (!p) throw NotFound('Piutang');
  if (p.status !== 'TERBUKA') throw Conflict(`Piutang #${p.id} tidak terbuka (status ${p.status})`);
  if (p.porsi === 'PASIEN' && p.tagihan_id) throw Conflict(`Piutang #${p.id} adalah porsi pasien tagihan kasir — selesaikan melalui menu Kasir`);
  if (p.status_klaim || p.penjamin_jenis === 'BPJS') throw Conflict(`Piutang #${p.id} adalah piutang klaim BPJS — selisih klaim dicatat otomatis oleh modul Klaim`);
  return p;
}

/** Jumlah pengajuan penghapusan yang masih menunggu (sen) — dicadangkan dari sisa. */
async function menungguSen(conn, piutangId, kecualiId = 0) {
  const r = await queryOne("SELECT COALESCE(SUM(jumlah), 0) AS j FROM piutang_penghapusan WHERE piutang_id = ? AND status = 'DIAJUKAN' AND id <> ?", [piutangId, kecualiId], conn);
  return toSen(r.j);
}

function validasiJenis(p, jenis, dibebankan) {
  if (jenis === 'SELISIH_PENJAMIN') {
    if (p.porsi !== 'PENJAMIN' || !p.penjamin_id) throw ValidationError({ jenis: 'Selisih penjamin hanya untuk piutang porsi penjamin' });
    if (dibebankan !== 'POTONGAN') throw ValidationError({ dibebankan: 'Selisih penjamin dibebankan ke potongan pendapatan' });
  } else if (!['CADANGAN', 'BEBAN'].includes(dibebankan)) {
    throw ValidationError({ dibebankan: 'Hapus buku dibebankan ke cadangan kerugian kredit atau langsung ke beban' });
  }
}

/** Saldo cadangan CKPN (kredit − debit, sen) jurnal efektif s.d. tanggal. */
async function saldoCadanganSen(conn, tanggal) {
  const akun = await resolveAkun(conn, ['CKPN.CADANGAN']);
  const s = await queryOne(
    `SELECT COALESCE(SUM(d.kredit) - SUM(d.debit), 0) AS saldo FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE d.akun_id = ? AND j.status IN ${EFEKTIF} AND j.tanggal <= ?`,
    [akun, tanggal],
    conn,
  );
  return toSen(s.saldo);
}

/** Terapkan ke kartu piutang & invoice (dalam transaksi). */
async function terapkanKePiutang(conn, piutangId, jumlah, arah = 1) {
  await query(
    "UPDATE piutang SET dihapus = dihapus + ?, status = IF(nominal <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?",
    [arah * Number(jumlah), piutangId],
    conn,
  );
  return sinkronPenyelesaianInvoice(conn, [piutangId]);
}

/** Posting satu penghapusan (status → POSTED) dengan jurnal sendiri. */
async function postingPenghapusan(conn, row, p, { userId, approverId }) {
  await assertPeriodeBuka(conn, tglStr(row.tanggal));
  const sisa = toSen(p.nominal) - toSen(p.terbayar) - toSen(p.dihapus);
  const jml = toSen(row.jumlah);
  if (jml > sisa - (await menungguSen(conn, p.id, row.id))) throw Conflict(`Jumlah melebihi sisa piutang yang belum dicadangkan pengajuan lain (sisa Rp ${fromSen(sisa).toLocaleString('id-ID')})`);
  if (row.dibebankan === 'CADANGAN') {
    const cad = await saldoCadanganSen(conn, tglStr(row.tanggal));
    if (cad < jml) {
      throw Conflict(`Saldo cadangan kerugian kredit (Rp ${fromSen(Math.max(0, cad)).toLocaleString('id-ID')}) tidak cukup — bentuk CKPN terlebih dahulu atau bebankan langsung ke beban`);
    }
  }
  const akunDebit = await resolveAkun(conn, AKUN_DEBIT[row.dibebankan]);
  const label = row.jenis === 'SELISIH_PENJAMIN' ? 'Potongan bayar penjamin' : 'Penghapusan piutang tak tertagih';
  const j = await createJurnal(conn, {
    tanggal: tglStr(row.tanggal),
    jenis: 'PENYESUAIAN',
    sumber: 'PENGHAPUSAN_PIUTANG',
    refTipe: 'piutang_penghapusan',
    refId: row.id,
    keterangan: `${label} ${row.no_bukti}${p.penjamin_nama ? ` — ${p.penjamin_nama}` : ''}: ${row.alasan}`.slice(0, 255),
    lines: [dr(akunDebit, fromSen(jml), { penjaminId: p.penjamin_id }), cr(p.akun_id, fromSen(jml), { penjaminId: p.penjamin_id })],
    userId,
    approverId,
  });
  await query(
    "UPDATE piutang_penghapusan SET status = 'POSTED', jurnal_id = ?, disetujui_oleh = ?, disetujui_at = NOW() WHERE id = ?",
    [j.id, approverId, row.id],
    conn,
  );
  const invoice = await terapkanKePiutang(conn, p.id, fromSen(jml));
  return { jurnal: j, invoice };
}

/** Batas tanpa persetujuan (sen); 0 = semua wajib persetujuan. */
async function batasSen(conn) {
  const set = await getPengaturanAkt('piutang', conn);
  return toSen(Number(set.batas_hapus_tanpa_persetujuan ?? 0));
}

export async function ajukanPenghapusan(b, user) {
  return transaction(async (conn) => {
    const hariIni = formatDate();
    if (b.tanggal > hariIni) throw ValidationError({ tanggal: 'Tanggal tidak boleh melebihi hari ini' });
    await assertPeriodeBuka(conn, b.tanggal);
    const p = await kunciPiutang(conn, b.piutang_id);
    validasiJenis(p, b.jenis, b.dibebankan);
    const jml = toSen(b.jumlah);
    const sisa = toSen(p.nominal) - toSen(p.terbayar) - toSen(p.dihapus);
    const tersedia = sisa - (await menungguSen(conn, p.id));
    if (jml > tersedia) throw Conflict(`Jumlah melebihi sisa piutang (sisa Rp ${fromSen(Math.max(0, tersedia)).toLocaleString('id-ID')}${tersedia !== sisa ? ', sebagian sudah diajukan' : ''})`);
    const batas = await batasSen(conn);
    const no = await nextDailyNo(conn, 'PHP');
    const r = await query(
      `INSERT INTO piutang_penghapusan (no_bukti, piutang_id, tanggal, jumlah, jenis, dibebankan, alasan, referensi, status, diajukan_oleh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DIAJUKAN', ?)`,
      [no, p.id, b.tanggal, fromSen(jml), b.jenis, b.dibebankan, b.alasan, b.referensi ?? null, user.id],
      conn,
    );
    const row = await queryOne('SELECT * FROM piutang_penghapusan WHERE id = ?', [r.insertId], conn);
    let hasil = { jurnal: null, invoice: [] };
    const langsung = batas > 0 && jml <= batas;
    if (langsung) hasil = await postingPenghapusan(conn, row, p, { userId: user.id, approverId: user.id });
    return { id: row.id, no_bukti: no, status: langsung ? 'POSTED' : 'DIAJUKAN', perlu_persetujuan: !langsung, batas: fromSen(batas), ...hasil };
  });
}

export async function setujuiPenghapusan(id, catatan, user) {
  return transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM piutang_penghapusan WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Penghapusan piutang');
    if (row.status !== 'DIAJUKAN') throw Conflict(`Penghapusan ${row.no_bukti} berstatus ${row.status}`);
    if (Number(row.diajukan_oleh) === Number(user.id)) throw Forbidden('Penghapusan piutang harus disetujui oleh pengguna lain (bukan pengaju)');
    const p = await kunciPiutang(conn, row.piutang_id);
    validasiJenis(p, row.jenis, row.dibebankan);
    if (catatan) await query('UPDATE piutang_penghapusan SET catatan_review = ? WHERE id = ?', [catatan, id], conn);
    const hasil = await postingPenghapusan(conn, row, p, { userId: row.diajukan_oleh, approverId: user.id });
    return { id: row.id, no_bukti: row.no_bukti, status: 'POSTED', ...hasil };
  });
}

export async function tolakPenghapusan(id, catatan, user) {
  return transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM piutang_penghapusan WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Penghapusan piutang');
    if (row.status !== 'DIAJUKAN') throw Conflict(`Penghapusan ${row.no_bukti} berstatus ${row.status}`);
    await query("UPDATE piutang_penghapusan SET status = 'DITOLAK', catatan_review = ?, disetujui_oleh = ?, disetujui_at = NOW() WHERE id = ?", [catatan, user.id, id], conn);
    return { id: row.id, no_bukti: row.no_bukti, status: 'DITOLAK' };
  });
}

/**
 * Batalkan: DIAJUKAN → DIBATALKAN (pengaju / penyetuju); POSTED → jurnal dibalik & kartu dipulihkan (penyetuju).
 * Potongan yang menjadi bagian jurnal penerimaan dibatalkan dengan membatalkan jurnal penerimaan tersebut.
 */
export async function batalPenghapusan(id, alasan, user) {
  return transaction(async (conn) => {
    const row = await queryOne('SELECT * FROM piutang_penghapusan WHERE id = ? FOR UPDATE', [id], conn);
    if (!row) throw NotFound('Penghapusan piutang');
    const penyetuju = hasPermission(user.izin, 'akuntansi.setujui');
    if (row.status === 'DIAJUKAN') {
      if (Number(row.diajukan_oleh) !== Number(user.id) && !penyetuju) throw Forbidden('Hanya pengaju atau penyetuju yang dapat membatalkan pengajuan');
      await query("UPDATE piutang_penghapusan SET status = 'DIBATALKAN', dibatalkan_oleh = ?, dibatalkan_at = NOW(), alasan_batal = ? WHERE id = ?", [user.id, alasan, id], conn);
      return { id: row.id, no_bukti: row.no_bukti, status: 'DIBATALKAN', jurnal_pembalik: null };
    }
    if (row.status !== 'POSTED') throw Conflict(`Penghapusan ${row.no_bukti} berstatus ${row.status}`);
    if (!penyetuju) throw Forbidden('Membatalkan penghapusan yang sudah diposting memerlukan izin persetujuan akuntansi');
    const j = row.jurnal_id ? await queryOne('SELECT id, no_jurnal, sumber, status FROM jurnal WHERE id = ? FOR UPDATE', [row.jurnal_id], conn) : null;
    if (j && j.sumber !== 'PENGHAPUSAN_PIUTANG') {
      throw Conflict(`Potongan ini dicatat bersama penerimaan ${j.no_jurnal} — batalkan jurnal penerimaan tersebut (Akuntansi → Jurnal) agar penerimaan & potongan pulih bersama`);
    }
    // Kunci piutang lebih dulu (urutan kunci sama dengan posting) lalu balik jurnal.
    await queryOne('SELECT id FROM piutang WHERE id = ? FOR UPDATE', [row.piutang_id], conn);
    let rev = null;
    if (j?.status === 'POSTED') rev = await reverseJurnal(conn, j.id, { alasan: `Penghapusan piutang ${row.no_bukti} dibatalkan: ${alasan}`.slice(0, 255), userId: user.id });
    await query("UPDATE piutang_penghapusan SET status = 'DIBATALKAN', dibatalkan_oleh = ?, dibatalkan_at = NOW(), alasan_batal = ? WHERE id = ?", [user.id, alasan, id], conn);
    await terapkanKePiutang(conn, row.piutang_id, row.jumlah, -1);
    return { id: row.id, no_bukti: row.no_bukti, status: 'DIBATALKAN', jurnal_pembalik: rev?.no_jurnal ?? null };
  });
}

/**
 * Dipanggil saat sebuah jurnal dibatalkan dari menu Jurnal (jurnal.routes.js → siapkanBatalBukuPembantu): setiap
 * penghapusan POSTED yang memakai jurnal itu (jurnal penghapusan sendiri ATAU jurnal penerimaan berpotongan)
 * dipulihkan ke kartu piutang & invoice.
 */
export async function pulihkanPenghapusanJurnal(conn, jurnalId, userId, alasan = 'Jurnal dibatalkan') {
  const rows = await query("SELECT * FROM piutang_penghapusan WHERE jurnal_id = ? AND status = 'POSTED' FOR UPDATE", [jurnalId], conn);
  for (const r of rows) {
    await query("UPDATE piutang_penghapusan SET status = 'DIBATALKAN', dibatalkan_oleh = ?, dibatalkan_at = NOW(), alasan_batal = ? WHERE id = ?", [userId ?? null, String(alasan).slice(0, 255), r.id], conn);
    await terapkanKePiutang(conn, r.piutang_id, r.jumlah, -1);
  }
  return rows.length;
}

/**
 * Potongan penjamin yang dicatat bersama penerimaan piutang (dalam transaksi penerimaan; piutang sudah dikunci).
 * Validasi saja; baris penghapusan dicatat setelah jurnal penerimaan terbentuk (catatPotonganPenerimaan).
 */
export async function validasiPotonganPenerimaan(conn, p, potonganSen) {
  if (!potonganSen) return;
  if (p.porsi !== 'PENJAMIN' || !p.penjamin_id) throw ValidationError({ alokasi: `Potongan hanya untuk piutang porsi penjamin (piutang #${p.id})` });
  const batas = await batasSen(conn);
  if (!(batas > 0 && potonganSen <= batas)) {
    throw Conflict(`Potongan piutang #${p.id} (Rp ${fromSen(potonganSen).toLocaleString('id-ID')}) melebihi batas tanpa persetujuan (Rp ${fromSen(batas).toLocaleString('id-ID')}) — ajukan melalui Piutang → Penghapusan`);
  }
  const tunggu = await menungguSen(conn, p.id);
  if (tunggu) throw Conflict(`Piutang #${p.id} masih punya pengajuan penghapusan yang menunggu persetujuan — selesaikan dulu`);
}

export async function catatPotonganPenerimaan(conn, { piutang, potonganSen, tanggal, jurnalId, referensi, keterangan }, userId) {
  const no = await nextDailyNo(conn, 'PHP');
  await query(
    `INSERT INTO piutang_penghapusan (no_bukti, piutang_id, tanggal, jumlah, jenis, dibebankan, alasan, referensi, status, jurnal_id, diajukan_oleh, disetujui_oleh, disetujui_at)
     VALUES (?, ?, ?, ?, 'SELISIH_PENJAMIN', 'POTONGAN', ?, ?, 'POSTED', ?, ?, ?, NOW())`,
    [no, piutang.id, tanggal, fromSen(potonganSen), (keterangan || 'Potongan saat penerimaan piutang').slice(0, 255), referensi ?? null, jurnalId, userId, userId],
    conn,
  );
  // Kartu piutang saja; invoice disinkronkan pemanggil setelah pembayaran invoice tertaut (sinkronPenyelesaianInvoice).
  await query("UPDATE piutang SET dihapus = dihapus + ?, status = IF(nominal <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?", [fromSen(potonganSen), piutang.id], conn);
  return no;
}

/** Akun debit potongan penjamin (untuk baris jurnal penerimaan). */
export const akunPotonganPenjamin = (conn) => resolveAkun(conn, AKUN_DEBIT.POTONGAN);

// ---------------------------------------------------------------------------
// Rute
// ---------------------------------------------------------------------------
const SELECT_DAFTAR = `
  SELECT h.*, p.porsi, p.nominal AS piutang_nominal, p.sisa AS piutang_sisa, p.status AS piutang_status, t.no_tagihan,
         ps.nama AS pasien_nama, ps.no_rm, pj.nama AS penjamin_nama, j.no_jurnal, j.status AS jurnal_status, j.sumber AS jurnal_sumber,
         ua.nama AS diajukan_nama, us.nama AS disetujui_nama, ub.nama AS dibatalkan_nama
    FROM piutang_penghapusan h
    JOIN piutang p ON p.id = h.piutang_id
    LEFT JOIN tagihan t ON t.id = p.tagihan_id
    LEFT JOIN pasien ps ON ps.id = p.pasien_id
    LEFT JOIN penjamin pj ON pj.id = p.penjamin_id
    LEFT JOIN jurnal j ON j.id = h.jurnal_id
    LEFT JOIN pengguna ua ON ua.id = h.diajukan_oleh
    LEFT JOIN pengguna us ON us.id = h.disetujui_oleh
    LEFT JOIN pengguna ub ON ub.id = h.dibatalkan_oleh`;

piutangHapusRouter.get('/piutang/penghapusan', requirePermission('piutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const pg = parsePaging(req.query);
  const { limit, offset } = pg;
  const where = [];
  const params = [];
  if (req.query.status) {
    where.push('h.status = ?');
    params.push(String(req.query.status));
  }
  if (req.query.piutang_id) {
    where.push('h.piutang_id = ?');
    params.push(Number(req.query.piutang_id));
  }
  if (req.query.q) {
    where.push('(h.no_bukti LIKE ? OR t.no_tagihan LIKE ? OR ps.nama LIKE ? OR pj.nama LIKE ? OR h.alasan LIKE ?)');
    const q = likeParam(req.query.q);
    params.push(q, q, q, q, q);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, total, menunggu] = await Promise.all([
    query(`${SELECT_DAFTAR} ${w} ORDER BY h.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    queryOne(
      `SELECT COUNT(*) AS n FROM piutang_penghapusan h JOIN piutang p ON p.id = h.piutang_id LEFT JOIN tagihan t ON t.id = p.tagihan_id
         LEFT JOIN pasien ps ON ps.id = p.pasien_id LEFT JOIN penjamin pj ON pj.id = p.penjamin_id ${w}`,
      params,
    ),
    queryOne("SELECT COUNT(*) AS n, COALESCE(SUM(jumlah), 0) AS j FROM piutang_penghapusan WHERE status = 'DIAJUKAN'"),
  ]);
  const set = await getPengaturanAkt('piutang');
  return ok(res, rows, { ...pageMeta(pg, Number(total.n)), menunggu: { jumlah: Number(menunggu.n), nominal: Number(menunggu.j) }, batas: Number(set.batas_hapus_tanpa_persetujuan ?? 0) });
});

piutangHapusRouter.get('/piutang/penghapusan/:id', requirePermission('piutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const row = await queryOne(`${SELECT_DAFTAR} WHERE h.id = ?`, [paramId(req)]);
  if (!row) throw NotFound('Penghapusan piutang');
  return ok(res, row);
});

const ajukanSchema = z.object({
  piutang_id: zx.id('Piutang wajib dipilih'),
  tanggal: zx.date(),
  jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(999_999_999_999)),
  jenis: z.enum(JENIS_HAPUS),
  dibebankan: z.enum(['POTONGAN', 'CADANGAN', 'BEBAN']),
  alasan: zx.str(255, 'Alasan wajib diisi'),
  referensi: zx.optStr(80),
});

piutangHapusRouter.post('/piutang/penghapusan', requirePermission('piutang.hapus'), validate({ body: ajukanSchema }), async (req, res) => {
  const r = await ajukanPenghapusan(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'piutang_penghapusan', entitasId: r.id, data: { piutang_id: req.body.piutang_id, jumlah: req.body.jumlah, jenis: req.body.jenis, status: r.status } });
  return created(res, r);
});

const catatanSchema = z.object({ catatan: zx.optStr(255) });
piutangHapusRouter.post('/piutang/penghapusan/:id/setujui', requirePermission('akuntansi.setujui'), validate({ body: catatanSchema }), async (req, res) => {
  const r = await setujuiPenghapusan(paramId(req), req.body.catatan ?? null, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'piutang_penghapusan', entitasId: r.id, data: { status: 'POSTED', jurnal: r.jurnal?.no_jurnal } });
  return ok(res, r);
});

piutangHapusRouter.post('/piutang/penghapusan/:id/tolak', requirePermission('akuntansi.setujui'), validate({ body: z.object({ catatan: zx.str(255, 'Alasan penolakan wajib diisi') }) }), async (req, res) => {
  const r = await tolakPenghapusan(paramId(req), req.body.catatan, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'piutang_penghapusan', entitasId: r.id, data: { status: 'DITOLAK', catatan: req.body.catatan } });
  return ok(res, r);
});

piutangHapusRouter.post('/piutang/penghapusan/:id/batal', requirePermission('piutang.hapus', 'akuntansi.setujui'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan pembatalan wajib diisi') }) }), async (req, res) => {
  const r = await batalPenghapusan(paramId(req), req.body.alasan, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'piutang_penghapusan', entitasId: r.id, data: { status: 'DIBATALKAN', alasan: req.body.alasan, pembalik: r.jurnal_pembalik } });
  return ok(res, r);
});
