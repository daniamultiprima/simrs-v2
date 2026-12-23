/**
 * PERIODE & TUTUP BUKU.
 *
 *   GET  /akuntansi/periode?tahun=2026               status 12 bulan + jumlah jurnal belum posting
 *   POST /akuntansi/periode/:tahun/:bulan/tutup      kunci periode bulanan
 *   POST /akuntansi/periode/:tahun/:bulan/buka       buka kembali (jika tahunnya belum ditutup)
 *   GET  /akuntansi/tutup-tahun/:tahun/pratinjau     jurnal penutup yang akan dibuat
 *   POST /akuntansi/tutup-tahun/:tahun               buat jurnal penutup & kunci 12 bulan
 *   POST /akuntansi/tutup-tahun/:tahun/batal         batalkan tutup tahun (hapus jurnal penutup, buka Desember)
 *
 * Tutup tahun: saldo semua akun PENDAPATAN & BEBAN tahun itu dinolkan dan
 * selisihnya (laba/rugi bersih) dipindahkan ke akun Saldo Laba (EKUITAS.SALDO_LABA).
 */
import { Router } from 'express';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BadRequest, Conflict } from '../../core/errors.js';
import { requirePermission } from '../../middlewares/auth.js';
import { EFEKTIF, createJurnal, resolveAkun } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';

export const periodeRouter = Router();

/**
 * Penanda TUTUP TAHUN. Tahun tanpa saldo pendapatan/beban (mis. tahun pertama yang hanya berisi
 * jurnal saldo awal) tidak menghasilkan jurnal penutup — sebelumnya tahun itu lalu tampak "belum
 * ditutup" (tombol batal tak muncul, bulan bisa dibuka satu per satu, tutup ulang tanpa batas).
 * Kini setiap tutup tahun mencatat penanda di akuntansi_pengaturan (kunci tutup_tahun_<tahun>).
 * @returns {Promise<{ id:number|null, no_jurnal:string }|null>}
 */
export async function penutupTahun(tahun, conn) {
  const j = await queryOne("SELECT id, no_jurnal FROM jurnal WHERE jenis = 'PENUTUP' AND sumber = 'TUTUP_TAHUN' AND ref_id = ? AND status = 'POSTED'", [tahun], conn);
  if (j) return j;
  const m = await queryOne('SELECT kunci FROM akuntansi_pengaturan WHERE kunci = ?', [`tutup_tahun_${tahun}`], conn);
  return m ? { id: null, no_jurnal: 'tanpa jurnal penutup — saldo laba rugi nol' } : null;
}

const parseTB = (req) => {
  const tahun = Number(req.params.tahun);
  const bulan = req.params.bulan === undefined ? null : Number(req.params.bulan);
  if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) throw BadRequest('Tahun tidak valid');
  if (bulan !== null && (!Number.isInteger(bulan) || bulan < 1 || bulan > 12)) throw BadRequest('Bulan tidak valid');
  return { tahun, bulan };
};

periodeRouter.get('/periode', requirePermission('akuntansi.lihat', 'akuntansi.tutup_buku'), async (req, res) => {
  const tahun = Number(req.query.tahun) || new Date().getFullYear();
  const rows = await query('SELECT * FROM periode_akuntansi WHERE tahun = ?', [tahun]);
  const pending = await query(
    `SELECT MONTH(tanggal) AS bulan, SUM(status IN ('DRAFT','DIAJUKAN')) AS belum_posting, SUM(status IN ${EFEKTIF}) AS posted
       FROM jurnal WHERE YEAR(tanggal) = ? GROUP BY MONTH(tanggal)`,
    [tahun],
  );
  const penutup = await penutupTahun(tahun);
  const gagal = await queryOne('SELECT COUNT(*) AS n FROM akuntansi_posting_gagal WHERE selesai = 0');
  const bulan = Array.from({ length: 12 }, (_, i) => {
    const r = rows.find((x) => x.bulan === i + 1);
    const p = pending.find((x) => Number(x.bulan) === i + 1);
    return { bulan: i + 1, status: r?.status ?? 'BUKA', ditutup_at: r?.ditutup_at ?? null, belum_posting: Number(p?.belum_posting ?? 0), posted: Number(p?.posted ?? 0) };
  });
  return ok(res, { tahun, bulan, jurnal_penutup: penutup, posting_gagal: gagal.n });
});

async function setStatus(conn, tahun, bulan, status, userId) {
  await query(
    `INSERT INTO periode_akuntansi (tahun, bulan, status, ditutup_at, ditutup_by) VALUES (?, ?, ?, IF(? = 'TUTUP', NOW(), NULL), ?)
     ON DUPLICATE KEY UPDATE status = VALUES(status), ditutup_at = VALUES(ditutup_at), ditutup_by = VALUES(ditutup_by)`,
    [tahun, bulan, status, status, status === 'TUTUP' ? userId : null],
    conn,
  );
}

periodeRouter.post('/periode/:tahun/:bulan/tutup', requirePermission('akuntansi.tutup_buku'), async (req, res) => {
  const { tahun, bulan } = parseTB(req);
  await transaction(async (conn) => {
    const pend = await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE YEAR(tanggal) = ? AND MONTH(tanggal) = ? AND status IN ('DRAFT','DIAJUKAN')", [tahun, bulan], conn);
    if (pend.n > 0 && req.body?.paksa !== true) throw Conflict(`Masih ada ${pend.n} jurnal DRAFT/DIAJUKAN di periode ini. Selesaikan atau tutup paksa.`);
    await setStatus(conn, tahun, bulan, 'TUTUP', req.user.id);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'periode_akuntansi', entitasId: `${tahun}-${bulan}`, data: { status: 'TUTUP' } });
  return ok(res, { tahun, bulan, status: 'TUTUP' });
});

periodeRouter.post('/periode/:tahun/:bulan/buka', requirePermission('akuntansi.tutup_buku'), async (req, res) => {
  const { tahun, bulan } = parseTB(req);
  const penutup = await penutupTahun(tahun);
  if (penutup) throw Conflict(`Tahun ${tahun} sudah ditutup. Batalkan tutup tahun lebih dulu.`);
  await transaction((conn) => setStatus(conn, tahun, bulan, 'BUKA', req.user.id));
  await audit(req, { aksi: 'UPDATE', entitas: 'periode_akuntansi', entitasId: `${tahun}-${bulan}`, data: { status: 'BUKA' } });
  return ok(res, { tahun, bulan, status: 'BUKA' });
});

/** Saldo P&L tahun (tanpa jurnal penutup) per akun → baris penutup. */
async function susunPenutup(conn, tahun) {
  const rows = await query(
    `SELECT a.id, a.kode, a.nama, a.tipe, SUM(d.debit) AS d, SUM(d.kredit) AS k
       FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
      WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND a.tipe IN ('PENDAPATAN','BEBAN') AND j.tanggal BETWEEN ? AND ?
      GROUP BY a.id, a.kode, a.nama, a.tipe HAVING SUM(d.debit) <> SUM(d.kredit) ORDER BY a.kode`,
    [`${tahun}-01-01`, `${tahun}-12-31`],
    conn,
  );
  const lines = [];
  let laba = 0; // kredit − debit P&L = laba
  for (const r of rows) {
    const n = toSen(r.d) - toSen(r.k);
    laba += -n;
    // Nolkan: saldo debit dikredit, saldo kredit didebit.
    lines.push(n > 0 ? { akunId: r.id, debit: 0, kredit: n } : { akunId: r.id, debit: -n, kredit: 0 });
  }
  const saldoLaba = await resolveAkun(conn, ['EKUITAS.SALDO_LABA']);
  if (laba > 0) lines.push({ akunId: saldoLaba, debit: 0, kredit: laba, keterangan: 'Laba bersih tahun berjalan' });
  else if (laba < 0) lines.push({ akunId: saldoLaba, debit: -laba, kredit: 0, keterangan: 'Rugi bersih tahun berjalan' });
  return { rows: rows.map((r) => ({ kode: r.kode, nama: r.nama, saldo: fromSen(r.tipe === 'PENDAPATAN' ? toSen(r.k) - toSen(r.d) : toSen(r.d) - toSen(r.k)) })), lines, laba };
}

periodeRouter.get('/tutup-tahun/:tahun/pratinjau', requirePermission('akuntansi.tutup_buku'), async (req, res) => {
  const { tahun } = parseTB(req);
  const s = await transaction((conn) => susunPenutup(conn, tahun));
  const pend = await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE YEAR(tanggal) = ? AND status IN ('DRAFT','DIAJUKAN')", [tahun]);
  return ok(res, { tahun, akun: s.rows, laba_bersih: fromSen(s.laba), jurnal_belum_posting: pend.n });
});

periodeRouter.post('/tutup-tahun/:tahun', requirePermission('akuntansi.tutup_buku'), async (req, res) => {
  const { tahun } = parseTB(req);
  const hasil = await transaction(async (conn) => {
    const pend = await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE YEAR(tanggal) = ? AND status IN ('DRAFT','DIAJUKAN')", [tahun], conn);
    if (pend.n > 0) throw Conflict(`Masih ada ${pend.n} jurnal DRAFT/DIAJUKAN di tahun ${tahun}`);
    // Kirim ganda / tab lain: sebelumnya createJurnal melempar SudahDijurnal → 500.
    if (await penutupTahun(tahun, conn)) throw Conflict(`Tahun ${tahun} sudah ditutup`);
    // Desember harus terbuka saat jurnal penutup dibuat.
    await setStatus(conn, tahun, 12, 'BUKA', req.user.id);
    const s = await susunPenutup(conn, tahun);
    let jurnal = null;
    if (s.lines.length) {
      jurnal = await createJurnal(conn, {
        tanggal: `${tahun}-12-31`,
        jenis: 'PENUTUP',
        sumber: 'TUTUP_TAHUN',
        refTipe: 'tahun',
        refId: tahun,
        keterangan: `Jurnal penutup tahun buku ${tahun}`,
        lines: s.lines,
        userId: req.user.id,
      });
    }
    for (let b = 1; b <= 12; b++) await setStatus(conn, tahun, b, 'TUTUP', req.user.id);
    await query(
      'INSERT INTO akuntansi_pengaturan (kunci, nilai, updated_by) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)',
      [`tutup_tahun_${tahun}`, JSON.stringify({ jurnal_id: jurnal?.id ?? null, laba_bersih: fromSen(s.laba) }), req.user.id],
      conn,
    );
    return { jurnal, laba_bersih: fromSen(s.laba) };
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'tutup_tahun', entitasId: tahun, data: hasil });
  return ok(res, hasil);
});

periodeRouter.post('/tutup-tahun/:tahun/batal', requirePermission('akuntansi.tutup_buku'), async (req, res) => {
  const { tahun } = parseTB(req);
  const alasan = String(req.body?.alasan ?? '').trim();
  if (alasan.length < 5) throw BadRequest('Alasan pembatalan tutup tahun wajib diisi (min. 5 karakter)');
  await transaction(async (conn) => {
    const j = await queryOne("SELECT * FROM jurnal WHERE jenis = 'PENUTUP' AND sumber = 'TUTUP_TAHUN' AND ref_id = ? AND status = 'POSTED' FOR UPDATE", [tahun], conn);
    if (!j && !(await penutupTahun(tahun, conn))) throw Conflict(`Tahun ${tahun} belum ditutup`);
    const next = await penutupTahun(tahun + 1, conn);
    if (next) throw Conflict(`Tahun ${tahun + 1} sudah ditutup; batalkan tahun tersebut dahulu`);
    // Jurnal penutup ditandai DIBATALKAN dan barisnya dihapus agar saldo P&L kembali.
    // (Tanpa jurnal pembalik: penutup adalah reklasifikasi internal, bukan transaksi.)
    if (j) {
      await query('DELETE FROM jurnal_detail WHERE jurnal_id = ?', [j.id], conn);
      await query("UPDATE jurnal SET status = 'DIBATALKAN', dibatalkan_oleh = ?, dibatalkan_at = NOW(), alasan_batal = ?, total = 0 WHERE id = ?", [req.user.id, alasan, j.id], conn);
    }
    await query('DELETE FROM akuntansi_pengaturan WHERE kunci = ?', [`tutup_tahun_${tahun}`], conn);
    await setStatus(conn, tahun, 12, 'BUKA', req.user.id);
  });
  await audit(req, { aksi: 'UPDATE', entitas: 'tutup_tahun', entitasId: tahun, data: { batal: true, alasan } });
  return ok(res, { tahun, status: 'DIBUKA' });
});
