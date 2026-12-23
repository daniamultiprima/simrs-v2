/**
 * JURNAL OTOMATIS PEMBAYARAN INVOICE PENJAMIN — event `piutang.invoice.bayar`
 * { invoiceId, penjaminId, jumlah, tanggal, pembayaranId, rekeningId }.
 *
 *   Dr Kas/Bank (rekening penerima yang dipilih)  /  Cr Piutang penjamin
 *
 * Nominal dialokasikan ke piutang PENJAMIN tagihan-tagihan dalam invoice (urut tanggal,
 * FIFO) dan dicatat di kartu piutang (piutang_pembayaran.invoice_bayar_id) → layar
 * Piutang & umur piutang langsung berkurang.
 *
 * Tidak pernah dobel:
 *  - Idempoten per baris pembayaran invoice (sumber INVOICE_BAYAR + id).
 *  - Baris bersumber PENERIMAAN_PIUTANG (tautan penerimaan di menu Piutang) sudah punya
 *    jurnal → dilewati.
 *  - Sisa piutang lebih kecil dari pembayaran (mis. sudah dicatat lewat Piutang → Penerimaan
 *    tetapi belum ditautkan) → GAGAL dengan pesan jelas (akuntansi_posting_gagal); petugas
 *    menautkan penerimaan tersebut dari layar invoice.
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { createJurnal, cr, dr, resolveAkun } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { postTagihanFinal, runPosting } from './posting.js';

/** Piutang PENJAMIN tagihan-tagihan dalam invoice, urut alokasi (tanggal, id). */
export async function piutangInvoice(conn, invoiceId, { kunci = false } = {}) {
  return query(
    `SELECT p.* FROM piutang p JOIN invoice_penjamin_item it ON it.tagihan_id = p.tagihan_id AND it.penjamin_id = p.penjamin_id -- multi-penjamin: hanya porsi penjamin invoice ini
      WHERE it.invoice_id = ? AND p.porsi = 'PENJAMIN' AND p.status <> 'BATAL'
      ORDER BY p.tanggal, p.id${kunci ? ' FOR UPDATE' : ''}`,
    [invoiceId],
    conn,
  );
}

/** Alokasi FIFO jumlah (sen) ke daftar piutang (sisa sen). Fungsi murni. */
export function alokasiFifo(piutang, jumlahSen) {
  let sisa = jumlahSen;
  const out = [];
  for (const p of piutang) {
    if (sisa <= 0) break;
    const s = toSen(p.sisa);
    if (s <= 0) continue;
    const ambil = Math.min(s, sisa);
    out.push({ piutang: p, sen: ambil });
    sisa -= ambil;
  }
  return { alokasi: out, kurang: sisa };
}

export async function postInvoiceBayar(bayarId) {
  const id = Number(bayarId);
  if (!Number.isSafeInteger(id) || id <= 0) return 'KOSONG';
  // Jurnal pendapatan tagihan harus sudah ada (piutang penjamin terbentuk) sebelum dilunasi.
  const tagihan = await query(
    'SELECT it.tagihan_id FROM invoice_penjamin_bayar b JOIN invoice_penjamin_item it ON it.invoice_id = b.invoice_id WHERE b.id = ?',
    [id],
  );
  for (const t of tagihan) await postTagihanFinal(t.tagihan_id);

  return runPosting('INVOICE_BAYAR', 'invoice_penjamin_bayar', id, async (conn) => {
    const b = await queryOne(
      `SELECT b.*, i.no_invoice, i.penjamin_id, pj.nama AS penjamin_nama
         FROM invoice_penjamin_bayar b JOIN invoice_penjamin i ON i.id = b.invoice_id JOIN penjamin pj ON pj.id = i.penjamin_id
        WHERE b.id = ? FOR UPDATE`,
      [id],
      conn,
    );
    if (!b) throw new AppError(404, 'NOT_FOUND', `Pembayaran invoice #${id} tidak ditemukan`);
    if (b.sumber !== 'INVOICE' || b.jurnal_id) return 'SKIP';
    if (b.dibatalkan_at) return 'KOSONG'; // dibatalkan sebelum sempat dijurnal (Invoice → Batalkan pembayaran)

    const kasAkun = b.rekening_id
      ? (await queryOne('SELECT akun_id FROM rekening_kas WHERE id = ?', [b.rekening_id], conn))?.akun_id
      : await resolveAkun(conn, ['KAS.INVOICE_PENJAMIN', 'KAS.TRANSFER']); // data lama tanpa rekening
    if (!kasAkun) throw new AppError(422, 'REKENING_TIDAK_ADA', `Rekening penerima pembayaran invoice ${b.no_invoice} tidak ditemukan`);

    const piutang = await piutangInvoice(conn, b.invoice_id, { kunci: true });
    if (!piutang.length) throw new AppError(409, 'PIUTANG_BELUM_ADA', `Invoice ${b.no_invoice}: piutang penjamin belum terbentuk (jurnal tagihan belum ada)`);
    const jumlah = toSen(b.jumlah);
    const { alokasi, kurang } = alokasiFifo(piutang.filter((p) => p.status === 'TERBUKA'), jumlah);
    if (kurang > 0) {
      const sisa = piutang.reduce((a, p) => a + Math.max(0, toSen(p.sisa)), 0);
      throw new AppError(
        409,
        'PIUTANG_KURANG',
        `Invoice ${b.no_invoice}: pembayaran ${fromSen(jumlah).toLocaleString('id-ID')} melebihi sisa piutang penjamin ${fromSen(sisa).toLocaleString('id-ID')}. ` +
          'Kemungkinan penerimaan ini sudah dicatat di Akuntansi → Piutang → Penerimaan — tautkan penerimaan tersebut dari layar invoice.',
      );
    }
    const lines = [dr(kasAkun, fromSen(jumlah), { penjaminId: b.penjamin_id })];
    for (const a of alokasi) lines.push(cr(a.piutang.akun_id, fromSen(a.sen), { penjaminId: a.piutang.penjamin_id }));
    const j = await createJurnal(conn, {
      tanggal: String(b.tanggal).slice(0, 10),
      jenis: 'OTOMATIS',
      sumber: 'INVOICE_BAYAR',
      refTipe: 'invoice_penjamin_bayar',
      refId: id,
      keterangan: `Pembayaran invoice ${b.no_invoice} — ${b.penjamin_nama}${b.referensi ? ` (ref ${b.referensi})` : ''}`,
      lines,
      fallbackPeriodeBuka: true,
    });
    for (const a of alokasi) {
      await query(
        'INSERT INTO piutang_pembayaran (piutang_id, tanggal, jumlah, invoice_bayar_id, jurnal_id, referensi) VALUES (?, ?, ?, ?, ?, ?)',
        [a.piutang.id, j.tanggal, fromSen(a.sen), id, j.id, (b.referensi ?? b.no_invoice).slice(0, 80)],
        conn,
      );
      await query("UPDATE piutang SET terbayar = terbayar + ?, status = IF(nominal <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?", [fromSen(a.sen), a.piutang.id], conn);
    }
    await query('UPDATE invoice_penjamin_bayar SET jurnal_id = ? WHERE id = ?', [j.id, id], conn);
    return 'POSTED';
  }, { bayarId: id });
}

/** Pembayaran invoice (sumber INVOICE) yang belum dijurnal dalam rentang tanggal. */
export async function invoiceBayarBelumDijurnal(dari, sampai) {
  return query(
    `SELECT b.id, i.no_invoice AS nomor, b.tanggal, b.jumlah AS nilai FROM invoice_penjamin_bayar b JOIN invoice_penjamin i ON i.id = b.invoice_id
      WHERE b.sumber = 'INVOICE' AND b.jurnal_id IS NULL AND b.dibatalkan_at IS NULL AND b.tanggal BETWEEN ? AND ? LIMIT 500`,
    [dari, sampai],
  );
}
