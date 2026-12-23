/**
 * JURNAL OTOMATIS DEPOSIT / UANG MUKA PASIEN (billing/deposit.service.js).
 *
 *   deposit.terima  → Dr Kas/Bank (KAS.<metode>)         / Cr Uang muka pasien (UANG_MUKA.PASIEN)
 *   deposit.refund  → Dr Uang muka pasien                 / Cr Kas/Bank (KAS.<metode>)  [setelah disetujui]
 *   deposit.batal   → jurnal pembalik penerimaan deposit
 *   (pemakaian deposit = pembayaran kasir metode DEPOSIT → posting.js postPembayaran:
 *    Dr KAS.DEPOSIT (= akun uang muka) / Cr Piutang pasien)
 *
 * Idempoten per transaksi (sumber DEPOSIT_TERIMA / DEPOSIT_REFUND + id); kegagalan (mis. pemetaan
 * belum diatur) tercatat di akuntansi_posting_gagal dan bisa diulang dari menu Jurnal.
 */
import { queryOne } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { createJurnal, cr, dr, findActive, resolveAkun, reverseJurnal } from './jurnal.service.js';
import { runPosting } from './posting.js';

async function ambil(conn, id) {
  const d = await queryOne(
    `SELECT d.*, p.no_rm, p.nama AS pasien_nama FROM deposit_pasien d JOIN pasien p ON p.id = d.pasien_id WHERE d.id = ?`,
    [id],
    conn,
  );
  if (!d) throw new AppError(404, 'NOT_FOUND', `Transaksi deposit #${id} tidak ditemukan`);
  return d;
}

const kasAkun = (conn, metode) => resolveAkun(conn, [`KAS.${metode}`, 'KAS.TUNAI']);

export async function postDepositTerima(id) {
  return runPosting('DEPOSIT_TERIMA', 'deposit_pasien', id, async (conn) => {
    const d = await ambil(conn, id);
    if (d.jenis !== 'TERIMA') return 'KOSONG';
    if (d.status !== 'SAH') return 'KOSONG'; // dibatalkan sebelum sempat dijurnal
    const uangMuka = await resolveAkun(conn, ['UANG_MUKA.PASIEN']);
    await createJurnal(conn, {
      tanggal: String(d.waktu).slice(0, 10),
      jenis: 'OTOMATIS',
      sumber: 'DEPOSIT_TERIMA',
      refTipe: 'deposit_pasien',
      refId: id,
      keterangan: `Deposit ${d.metode} ${d.no_transaksi} — ${d.pasien_nama} (RM ${d.no_rm})`,
      lines: [dr(await kasAkun(conn, d.metode), d.jumlah), cr(uangMuka, d.jumlah, { keterangan: d.no_transaksi })],
      fallbackPeriodeBuka: true,
    });
    return 'POSTED';
  });
}

export async function postDepositRefund(id) {
  return runPosting('DEPOSIT_REFUND', 'deposit_pasien', id, async (conn) => {
    const d = await ambil(conn, id);
    if (d.jenis !== 'REFUND' || d.status !== 'SAH') return 'KOSONG';
    const uangMuka = await resolveAkun(conn, ['UANG_MUKA.PASIEN']);
    await createJurnal(conn, {
      tanggal: String(d.disetujui_at ?? d.waktu).slice(0, 10),
      jenis: 'OTOMATIS',
      sumber: 'DEPOSIT_REFUND',
      refTipe: 'deposit_pasien',
      refId: id,
      keterangan: `Pengembalian deposit ${d.metode} ${d.no_transaksi} — ${d.pasien_nama} (RM ${d.no_rm})`,
      lines: [dr(uangMuka, d.jumlah, { keterangan: d.no_transaksi }), cr(await kasAkun(conn, d.metode), d.jumlah)],
      fallbackPeriodeBuka: true,
    });
    return 'POSTED';
  });
}

export async function postDepositBatal(id) {
  return runPosting('DEPOSIT_BATAL', 'deposit_pasien', id, async (conn) => {
    const j = await findActive(conn, 'DEPOSIT_TERIMA', 'deposit_pasien', id);
    if (!j) return 'KOSONG'; // belum pernah dijurnal
    await reverseJurnal(conn, j.id, { alasan: 'Penerimaan deposit dibatalkan' });
    return 'POSTED';
  });
}

/** Posting ulang dari daftar gagal. */
export function postDepositUlang(sumber, id) {
  if (sumber === 'DEPOSIT_TERIMA') return postDepositTerima(id);
  if (sumber === 'DEPOSIT_REFUND') return postDepositRefund(id);
  if (sumber === 'DEPOSIT_BATAL') return postDepositBatal(id);
  return 'KOSONG';
}
