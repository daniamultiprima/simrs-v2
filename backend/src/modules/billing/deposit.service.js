/**
 * DEPOSIT / UANG MUKA PASIEN (terutama rawat inap).
 *
 * Buku besar per pasien (tabel deposit_pasien):
 *   TERIMA  (SAH)                 kasir menerima uang muka  → Dr Kas/Bank / Cr Uang muka pasien
 *   PAKAI   (SAH)                 dipakai membayar tagihan  → pembayaran metode DEPOSIT
 *                                 (jurnal pembayaran: Dr Uang muka / Cr Piutang pasien)
 *   REFUND  (MENUNGGU → SAH)      pengembalian sisa deposit, WAJIB disetujui petugas lain
 *                                 (izin kasir.deposit_setuju)  → Dr Uang muka / Cr Kas/Bank
 *           (MENUNGGU → DITOLAK / BATAL)
 *
 *   saldo = Σ TERIMA sah − Σ PAKAI sah − Σ REFUND (sah + menunggu)
 *   (refund yang menunggu persetujuan sudah MENCADANGKAN saldo → tidak bisa dipakai dua kali)
 *
 * Konkurensi: setiap perubahan saldo mengunci baris pasien (SELECT … FOR UPDATE) sehingga dua
 * kasir yang memakai/mengembalikan deposit yang sama bersamaan tidak membuat saldo negatif.
 * Jurnal dibuat setelah commit (event deposit.*, lihat akuntansi/posting-deposit.js).
 */
import { emitEvent, onCommit } from '../../core/events.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { emitTo } from '../../realtime/socket.js';
import { capShift, capShiftPengaju } from './shift.service.js';

const rp = (n) => Math.round(Number(n ?? 0));

/**
 * Saldo deposit pasien (rupiah bulat).
 * `kunci` = locking read (FOR UPDATE): WAJIB saat saldo dipakai memutuskan pemakaian/pengembalian.
 * Pada REPEATABLE READ, SELECT biasa membaca snapshot awal transaksi → dua kasir bersamaan bisa
 * sama-sama melihat saldo lama (saldo menjadi minus). Locking read selalu membaca versi terbaru.
 */
export async function saldoDeposit(pasienId, conn, { kunci = false } = {}) {
  const r = await queryOne(
    `SELECT COALESCE(SUM(CASE WHEN jenis = 'TERIMA' AND status = 'SAH' THEN jumlah END), 0) AS terima,
            COALESCE(SUM(CASE WHEN jenis = 'PAKAI' AND status = 'SAH' THEN jumlah END), 0) AS pakai,
            COALESCE(SUM(CASE WHEN jenis = 'REFUND' AND status = 'SAH' THEN jumlah END), 0) AS refund,
            COALESCE(SUM(CASE WHEN jenis = 'REFUND' AND status = 'MENUNGGU' THEN jumlah END), 0) AS menunggu
       FROM deposit_pasien WHERE pasien_id = ?${kunci ? ' FOR UPDATE' : ''}`,
    [pasienId],
    conn,
  );
  const terima = rp(r.terima);
  const pakai = rp(r.pakai);
  const refund = rp(r.refund);
  const menunggu = rp(r.menunggu);
  return { terima, pakai, refund, menunggu_refund: menunggu, saldo: terima - pakai - refund - menunggu };
}

async function kunciPasien(conn, pasienId) {
  const p = await queryOne('SELECT id, no_rm, nama FROM pasien WHERE id = ? FOR UPDATE', [pasienId], conn);
  if (!p) throw NotFound('Pasien');
  return p;
}

function kabari(pasienId) {
  emitTo('kasir:all', 'deposit:update', { pasien_id: pasienId });
  emitTo('kasir:all', 'tagihan:update', { pasien_id: pasienId });
}

const SELECT = `
  SELECT d.*, p.no_rm, p.nama AS pasien_nama, k.no_registrasi, k.jenis AS kunjungan_jenis, t.no_tagihan,
         u1.nama AS dibuat_nama, u2.nama AS disetujui_nama
    FROM deposit_pasien d
    JOIN pasien p ON p.id = d.pasien_id
    LEFT JOIN kunjungan k ON k.id = d.kunjungan_id
    LEFT JOIN tagihan t ON t.id = d.tagihan_id
    JOIN pengguna u1 ON u1.id = d.dibuat_oleh
    LEFT JOIN pengguna u2 ON u2.id = d.disetujui_oleh`;

export async function getDeposit(id) {
  const d = await queryOne(`${SELECT} WHERE d.id = ?`, [id]);
  if (!d) throw NotFound('Transaksi deposit');
  return { ...d, saldo: (await saldoDeposit(d.pasien_id)).saldo };
}

/** Saldo + riwayat deposit pasien. */
export async function depositPasien(pasienId) {
  const p = await queryOne('SELECT id, no_rm, nama FROM pasien WHERE id = ?', [pasienId]);
  if (!p) throw NotFound('Pasien');
  const [saldo, transaksi] = await Promise.all([saldoDeposit(pasienId), query(`${SELECT} WHERE d.pasien_id = ? ORDER BY d.waktu DESC, d.id DESC LIMIT 200`, [pasienId])]);
  return { pasien: p, ...saldo, transaksi };
}

/** Daftar transaksi deposit (filter status/jenis/tanggal/cari). */
export async function listDeposit(q = {}) {
  const where = [];
  const params = [];
  if (q.status) {
    where.push('d.status = ?');
    params.push(String(q.status).toUpperCase());
  }
  if (q.jenis) {
    where.push('d.jenis = ?');
    params.push(String(q.jenis).toUpperCase());
  }
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (q.tanggal && re.test(q.tanggal)) {
    where.push('d.waktu >= ? AND d.waktu < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(q.tanggal, re.test(q.tanggal_akhir ?? '') ? q.tanggal_akhir : q.tanggal);
  }
  if (q.q) {
    where.push('(d.no_transaksi = ? OR p.no_rm = ? OR p.nama LIKE ?)');
    params.push(String(q.q), String(q.q), `%${String(q.q).replace(/[%_\\]/g, (c) => `\\${c}`).toUpperCase()}%`);
  }
  return query(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY d.waktu DESC, d.id DESC LIMIT 300`, params);
}

/** Terima deposit. */
export async function terimaDeposit({ pasien_id: pasienId, kunjungan_id: kunjunganId, metode, jumlah, referensi, keterangan }, userId) {
  const nominal = rp(jumlah);
  if (nominal <= 0) throw BadRequest('Jumlah deposit harus lebih dari 0');
  if (metode !== 'TUNAI' && !referensi) throw BadRequest('No. referensi wajib diisi untuk deposit non-tunai');
  const id = await transaction(async (conn) => {
    await kunciPasien(conn, pasienId);
    if (kunjunganId) {
      const k = await queryOne('SELECT id, pasien_id, status FROM kunjungan WHERE id = ?', [kunjunganId], conn);
      if (!k || Number(k.pasien_id) !== Number(pasienId)) throw BadRequest('Kunjungan tidak sesuai dengan pasien');
      if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
    }
    const shiftId = await capShift(conn, userId, metode);
    const no = await nextDailyNo(conn, 'DP');
    const r = await query(
      `INSERT INTO deposit_pasien (no_transaksi, pasien_id, kunjungan_id, jenis, status, metode, jumlah, referensi, keterangan, dibuat_oleh, waktu, shift_id)
       VALUES (?, ?, ?, 'TERIMA', 'SAH', ?, ?, ?, ?, ?, ?, ?)`,
      [no, pasienId, kunjunganId ?? null, metode, nominal, referensi ?? null, keterangan ?? null, userId, formatDateTime(), shiftId],
      conn,
    );
    onCommit(conn, () => emitEvent('deposit.terima', { depositId: r.insertId }));
    return r.insertId;
  });
  kabari(pasienId);
  return getDeposit(id);
}

/** Ajukan pengembalian (refund) sisa deposit → menunggu persetujuan. */
export async function ajukanRefund({ pasien_id: pasienId, metode, jumlah, referensi, alasan }, userId) {
  const nominal = rp(jumlah);
  if (nominal <= 0) throw BadRequest('Jumlah pengembalian harus lebih dari 0');
  const id = await transaction(async (conn) => {
    await kunciPasien(conn, pasienId);
    const s = await saldoDeposit(pasienId, conn, { kunci: true });
    if (nominal > s.saldo) throw BadRequest(`Jumlah pengembalian melebihi saldo deposit (Rp ${s.saldo.toLocaleString('id-ID')})`);
    const no = await nextDailyNo(conn, 'DPR');
    const r = await query(
      `INSERT INTO deposit_pasien (no_transaksi, pasien_id, jenis, status, metode, jumlah, referensi, keterangan, dibuat_oleh, waktu)
       VALUES (?, ?, 'REFUND', 'MENUNGGU', ?, ?, ?, ?, ?, ?)`,
      [no, pasienId, metode, nominal, referensi ?? null, alasan, userId, formatDateTime()],
      conn,
    );
    return r.insertId;
  });
  kabari(pasienId);
  return getDeposit(id);
}

/** Setujui / tolak refund. Penyetuju ≠ pengaju (kecuali Super Admin). */
export async function putuskanRefund(id, { setuju, alasan, referensi }, user) {
  const pasienId = await transaction(async (conn) => {
    const d0 = await queryOne('SELECT pasien_id FROM deposit_pasien WHERE id = ?', [id], conn);
    if (!d0) throw NotFound('Transaksi deposit');
    await kunciPasien(conn, d0.pasien_id);
    const d = await queryOne('SELECT * FROM deposit_pasien WHERE id = ? FOR UPDATE', [id], conn);
    if (d.jenis !== 'REFUND') throw Conflict('Hanya pengembalian deposit yang memerlukan persetujuan');
    if (d.status !== 'MENUNGGU') throw Conflict(`Pengembalian sudah diputuskan (${d.status})`);
    if (Number(d.dibuat_oleh) === Number(user.id) && !user.izin.includes('*')) {
      throw Forbidden('Pengembalian deposit harus disetujui petugas lain (bukan pengaju)');
    }
    if (setuju) {
      if (d.metode !== 'TUNAI' && !(referensi ?? d.referensi)) throw BadRequest('No. referensi transfer wajib diisi sebelum menyetujui');
      // Uang refund keluar dari laci shift kasir pengaju (cadangan: shift penyetuju).
      const shiftId = await capShiftPengaju(conn, d.dibuat_oleh, user.id, d.metode);
      await query("UPDATE deposit_pasien SET status = 'SAH', disetujui_oleh = ?, disetujui_at = ?, referensi = COALESCE(?, referensi), shift_id = ? WHERE id = ?", [user.id, formatDateTime(), referensi ?? null, shiftId, id], conn);
      onCommit(conn, () => emitEvent('deposit.refund', { depositId: id }));
    } else {
      await query("UPDATE deposit_pasien SET status = 'DITOLAK', disetujui_oleh = ?, disetujui_at = ?, alasan_tolak = ? WHERE id = ?", [user.id, formatDateTime(), alasan, id], conn);
    }
    return d.pasien_id;
  });
  kabari(pasienId);
  return getDeposit(id);
}

/**
 * Batalkan transaksi deposit:
 *  - TERIMA (salah input): hari yang sama (kecuali Super Admin) & saldo masih cukup → jurnal dibalik.
 *  - REFUND yang masih MENUNGGU: ditarik pengaju / kasir.
 */
export async function batalDeposit(id, alasan, user) {
  const pasienId = await transaction(async (conn) => {
    const d0 = await queryOne('SELECT pasien_id FROM deposit_pasien WHERE id = ?', [id], conn);
    if (!d0) throw NotFound('Transaksi deposit');
    await kunciPasien(conn, d0.pasien_id);
    const d = await queryOne('SELECT * FROM deposit_pasien WHERE id = ? FOR UPDATE', [id], conn);
    if (d.jenis === 'PAKAI') throw Conflict('Pemakaian deposit dibatalkan lewat pembatalan pembayaran di kasir');
    if (d.jenis === 'REFUND') {
      if (d.status !== 'MENUNGGU') throw Conflict('Pengembalian yang sudah diputuskan tidak bisa dibatalkan');
    } else {
      if (d.status !== 'SAH') throw Conflict(`Transaksi berstatus ${d.status}`);
      const isSuper = user.izin.includes('*');
      if (!isSuper && String(d.waktu).slice(0, 10) !== formatDate()) throw Forbidden('Deposit hari sebelumnya hanya bisa dibatalkan oleh Super Admin');
      const s = await saldoDeposit(d.pasien_id, conn, { kunci: true });
      if (s.saldo < rp(d.jumlah)) throw Conflict(`Deposit sudah terpakai/dicadangkan (saldo Rp ${s.saldo.toLocaleString('id-ID')}). Batalkan pemakaian/pengembalian terlebih dahulu.`);
      onCommit(conn, () => emitEvent('deposit.batal', { depositId: id }));
    }
    // Deposit diterima yang dibatalkan → uangnya dikembalikan dari laci shift pembatal (cadangan: shift penerima).
    const batalShiftId = d.jenis === 'TERIMA' ? await capShift(conn, user.id, d.metode, { cadangan: [d.shift_id] }) : null;
    await query("UPDATE deposit_pasien SET status = 'BATAL', dibatalkan_at = NOW(), alasan_batal = ?, batal_shift_id = ? WHERE id = ?", [alasan.slice(0, 255), batalShiftId, id], conn);
    return d.pasien_id;
  });
  kabari(pasienId);
  return getDeposit(id);
}

/**
 * Pakai deposit untuk membayar tagihan — dipanggil dari billing.bayarDalamTransaksi (metode DEPOSIT)
 * di DALAM transaksi pembayaran (baris tagihan sudah terkunci).
 */
export async function pakaiDeposit(conn, { tagihanId, pembayaranId, jumlah, kasirId, waktu }) {
  const t = await queryOne(
    `SELECT t.id, t.kunjungan_id, COALESCE(k.pasien_id, r.pasien_id) AS pasien_id
       FROM tagihan t LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN resep r ON r.id = t.resep_id WHERE t.id = ?`,
    [tagihanId],
    conn,
  );
  if (!t?.pasien_id) throw BadRequest('Tagihan ini tidak terhubung ke pasien terdaftar — deposit tidak dapat dipakai');
  await kunciPasien(conn, t.pasien_id);
  const s = await saldoDeposit(t.pasien_id, conn, { kunci: true });
  if (rp(jumlah) > s.saldo) throw BadRequest(`Saldo deposit tidak cukup (Rp ${s.saldo.toLocaleString('id-ID')})`);
  const no = await nextDailyNo(conn, 'DPP');
  await query(
    `INSERT INTO deposit_pasien (no_transaksi, pasien_id, kunjungan_id, jenis, status, jumlah, tagihan_id, pembayaran_id, dibuat_oleh, waktu)
     VALUES (?, ?, ?, 'PAKAI', 'SAH', ?, ?, ?, ?, ?)`,
    [no, t.pasien_id, t.kunjungan_id ?? null, rp(jumlah), tagihanId, pembayaranId, kasirId, waktu],
    conn,
  );
  onCommit(conn, () => kabari(t.pasien_id));
  return { no_transaksi: no };
}

/** Pembayaran metode DEPOSIT dibatalkan → baris PAKAI dibatalkan (saldo pulih). */
export async function batalPakaiDeposit(conn, pembayaranId, alasan) {
  const d = await queryOne("SELECT id, pasien_id FROM deposit_pasien WHERE pembayaran_id = ? AND jenis = 'PAKAI' FOR UPDATE", [pembayaranId], conn);
  if (!d) return;
  await query("UPDATE deposit_pasien SET status = 'BATAL', dibatalkan_at = NOW(), alasan_batal = ? WHERE id = ?", [`Pembayaran dibatalkan: ${alasan}`.slice(0, 255), d.id], conn);
  onCommit(conn, () => kabari(d.pasien_id));
}

/** Ringkasan deposit untuk rekap kasir (tanggal & kasir opsional). */
export async function rekapDeposit({ tanggal, kasirId }) {
  const where = ["d.jenis IN ('TERIMA','REFUND')", "d.status IN ('SAH','BATAL')", "(CASE WHEN d.jenis = 'REFUND' THEN d.disetujui_at ELSE d.waktu END) >= ?", "(CASE WHEN d.jenis = 'REFUND' THEN d.disetujui_at ELSE d.waktu END) < DATE_ADD(?, INTERVAL 1 DAY)"];
  const params = [tanggal, tanggal];
  if (kasirId) {
    where.push('d.dibuat_oleh = ?');
    params.push(Number(kasirId));
  }
  const rows = await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY d.waktu`, params);
  const sah = rows.filter((r) => r.status === 'SAH');
  const sum = (jenis) => sah.filter((r) => r.jenis === jenis).reduce((a, r) => a + rp(r.jumlah), 0);
  const pakai = await queryOne(
    `SELECT COALESCE(SUM(b.jumlah), 0) AS n FROM pembayaran b WHERE b.metode = 'DEPOSIT' AND b.dibatalkan_at IS NULL
      AND b.waktu >= ? AND b.waktu < DATE_ADD(?, INTERVAL 1 DAY)${kasirId ? ' AND b.kasir_id = ?' : ''}`,
    kasirId ? [tanggal, tanggal, Number(kasirId)] : [tanggal, tanggal],
  );
  return { terima: sum('TERIMA'), refund: sum('REFUND'), pakai: rp(pakai.n), transaksi: rows };
}
