/**
 * TAGIHAN KOLEKTIF (INVOICE) KE PENJAMIN — asuransi / perusahaan.
 *
 * Alur: DRAFT (dikumpulkan dari tagihan pasien yang sudah FINAL/LUNAS & punya
 * bagian ditanggung) → DIKIRIM (jatuh tempo = tanggal kirim + termin kontrak)
 * → SEBAGIAN / DIBAYAR.  DRAFT/DIKIRIM tanpa pembayaran boleh DIBATALKAN —
 * tagihan pasiennya kembali bisa ditagihkan di invoice lain.
 *
 * Event (setelah commit) untuk modul akuntansi:
 *   piutang.invoice        { invoiceId, penjaminId, total }        (saat invoice dibuat)
 *   piutang.invoice.bayar  { invoiceId, penjaminId, jumlah, tanggal, pembayaranId, rekeningId }
 *                          → akuntansi/posting-invoice.js: Dr Kas/Bank (rekening) / Cr Piutang penjamin
 *
 * Satu penerimaan tidak boleh tercatat dua kali (menu Invoice vs Akuntansi → Piutang → Penerimaan):
 *   - bayar() menolak bila ada penerimaan piutang atas tagihan invoice ini yang belum ditautkan
 *     (kecuali dikonfirmasi bukan duplikat) atau bila melebihi sisa piutang penjamin;
 *   - tautkanPenerimaan() menautkan penerimaan piutang lama ke invoice (tanpa jurnal baru);
 *   - catatDariPenerimaanPiutang() dipanggil menu Piutang → Penerimaan: otomatis membuat baris
 *     pembayaran invoice bersumber PENERIMAAN_PIUTANG.
 *   piutang.invoice.batal  { invoiceId, penjaminId, total }
 *
 * Multi-penjamin (COB): satu tagihan pasien dapat ditagihkan ke beberapa penjamin — nominal per
 * penjamin diambil dari tagihan_porsi_penjamin; invoice_penjamin_item unik per (tagihan, penjamin) dan
 * semua penautan piutang memakai pasangan (tagihan, penjamin invoice).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { AppError, BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { likeParam, pageMeta, parsePaging } from '../../core/http.js';
import { formatDate } from '../../utils/date.js';
import { formatRupiah } from '../../core/standar/uang.js';
import { reverseJurnal } from '../akuntansi/jurnal.service.js';

const rp = (n) => Math.round(Number(n ?? 0));

export async function list(q) {
  const paging = parsePaging(q, { defaultSort: 'i.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (q.penjamin_id) {
    where.push('i.penjamin_id = ?');
    params.push(Number(q.penjamin_id));
  }
  if (q.status) {
    where.push('i.status = ?');
    params.push(String(q.status));
  }
  if (paging.search) {
    where.push('(i.no_invoice LIKE ? OR pj.nama LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(
      `SELECT i.*, pj.nama AS penjamin_nama, k.no_kontrak,
              (SELECT COUNT(*) FROM invoice_penjamin_item it WHERE it.invoice_id = i.id) AS jumlah_tagihan
         FROM invoice_penjamin i JOIN penjamin pj ON pj.id = i.penjamin_id LEFT JOIN kontrak_penjamin k ON k.id = i.kontrak_id
         ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM invoice_penjamin i JOIN penjamin pj ON pj.id = i.penjamin_id ${w}`, params),
  ]);
  return { rows, meta: pageMeta(paging, count.total) };
}

export async function detail(id, conn) {
  const inv = await queryOne(
    `SELECT i.*, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, k.no_kontrak, k.nama AS kontrak_nama, k.termin_hari
       FROM invoice_penjamin i JOIN penjamin pj ON pj.id = i.penjamin_id LEFT JOIN kontrak_penjamin k ON k.id = i.kontrak_id
      WHERE i.id = ?`,
    [id],
    conn,
  );
  if (!inv) throw NotFound('Invoice');
  const [items, bayar] = await Promise.all([
    query(
      `SELECT it.id, it.tagihan_id, it.nominal, t.no_tagihan, t.total, t.diskon, t.ditanggung,
              -- Tagihan alat bantu (tanpa kunjungan): nomor klaim, tanggal resep & No. kartu JKN.
              COALESCE(k.no_registrasi, ab.no_klaim) AS no_registrasi, k.jenis, COALESCE(k.waktu_daftar, ab.tanggal_resep) AS waktu_daftar,
              p.no_rm, p.nama AS pasien_nama, COALESCE(kp.no_peserta, ab.no_kartu) AS no_peserta
         FROM invoice_penjamin_item it
         JOIN tagihan t ON t.id = it.tagihan_id
         LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
         LEFT JOIN alat_bantu_klaim ab ON ab.tagihan_id = t.id
         LEFT JOIN pasien p ON p.id = COALESCE(k.pasien_id, ab.pasien_id)
         LEFT JOIN tagihan_kontrak tk ON tk.tagihan_id = t.id
         LEFT JOIN kontrak_peserta kp ON kp.id = tk.peserta_id
        WHERE it.invoice_id = ? ORDER BY COALESCE(k.waktu_daftar, ab.tanggal_resep), it.id`,
      [id],
      conn,
    ),
    query(
      `SELECT b.*, u.nama AS dicatat_oleh, rk.nama AS rekening_nama, rk.kode AS rekening_kode, j.no_jurnal, j.status AS jurnal_status
         FROM invoice_penjamin_bayar b LEFT JOIN pengguna u ON u.id = b.created_by
         LEFT JOIN rekening_kas rk ON rk.id = b.rekening_id LEFT JOIN jurnal j ON j.id = b.jurnal_id
        WHERE b.invoice_id = ? ORDER BY b.tanggal, b.id`,
      [id],
      conn,
    ),
  ]);
  return { ...inv, total: rp(inv.total), dibayar: rp(inv.dibayar), penyelesaian: rp(inv.penyelesaian ?? 0), sisa: sisaInvoice(inv), items, pembayaran: bayar };
}

/**
 * Tagihan FINAL/LUNAS dengan bagian untuk penjamin ini yang belum masuk invoice penjamin ini:
 *  - satu penjamin  : tagihan.penjamin_id = penjamin & tidak punya porsi multi-penjamin → nominal = ditanggung;
 *  - multi-penjamin : porsi penjamin ini (tagihan_porsi_penjamin) > 0 → nominal = porsi.
 * Tagihan alat bantu kesehatan (tanpa kunjungan) ikut — pasien dari alat_bantu_klaim.
 */
const SQL_KANDIDAT = `
  FROM tagihan t
  LEFT JOIN tagihan_porsi_penjamin tp ON tp.tagihan_id = t.id AND tp.penjamin_id = ?
  LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
  LEFT JOIN alat_bantu_klaim ab ON ab.tagihan_id = t.id
  LEFT JOIN pasien p ON p.id = COALESCE(k.pasien_id, ab.pasien_id)
 WHERE t.status IN ('FINAL','LUNAS')
   AND (k.id IS NOT NULL OR ab.id IS NOT NULL)
   AND ((tp.id IS NOT NULL AND tp.nominal > 0)
        OR (tp.id IS NULL AND t.penjamin_id = ? AND t.ditanggung > 0
            AND NOT EXISTS (SELECT 1 FROM tagihan_porsi_penjamin x WHERE x.tagihan_id = t.id)))
   AND t.difinalkan_at >= ? AND t.difinalkan_at < DATE_ADD(?, INTERVAL 1 DAY)
   AND NOT EXISTS (SELECT 1 FROM invoice_penjamin_item it WHERE it.tagihan_id = t.id AND it.penjamin_id = ?)`;
const paramKandidat = (penjaminId, dari, sampai) => [penjaminId, penjaminId, dari, sampai, penjaminId];

/** Pratinjau tagihan yang bisa ditagihkan (belum masuk invoice). */
export async function kandidat({ penjamin_id, dari, sampai }) {
  if (!penjamin_id || !dari || !sampai) throw BadRequest('Penjamin & periode wajib diisi');
  return query(
    `SELECT t.id AS tagihan_id, t.no_tagihan, COALESCE(tp.nominal, t.ditanggung) AS ditanggung, (tp.id IS NOT NULL) AS multi_penjamin,
            t.status, t.difinalkan_at, k.no_registrasi, ab.no_klaim AS no_klaim_alat_bantu, p.no_rm, p.nama AS pasien_nama
     ${SQL_KANDIDAT}
      ORDER BY t.difinalkan_at LIMIT 2000`,
    paramKandidat(Number(penjamin_id), dari, sampai),
  );
}

/** Buat invoice DRAFT dari semua tagihan yang memenuhi syarat dalam periode. */
export async function generate({ penjamin_id, dari, sampai, kontrak_id, catatan }, userId) {
  const result = await transaction(async (conn) => {
    const pj = await queryOne("SELECT id, jenis FROM penjamin WHERE id = ? AND deleted_at IS NULL", [penjamin_id], conn);
    if (!pj) throw NotFound('Penjamin');
    if (pj.jenis === 'UMUM' || pj.jenis === 'BPJS') throw BadRequest('Invoice kolektif hanya untuk asuransi / perusahaan / jaminan lain (BPJS lewat modul Klaim JKN)');
    // Kontrak menentukan termin jatuh tempo saat invoice dikirim: harus milik penjamin yang sama;
    // bila tidak dipilih → kontrak penjamin yang berlaku pada akhir periode (bila ada).
    if (kontrak_id) {
      const k = await queryOne('SELECT id FROM kontrak_penjamin WHERE id = ? AND penjamin_id = ? AND deleted_at IS NULL', [kontrak_id, penjamin_id], conn);
      if (!k) throw BadRequest('Kontrak tidak ditemukan untuk penjamin ini');
    } else {
      const k = await queryOne(
        `SELECT id FROM kontrak_penjamin WHERE penjamin_id = ? AND deleted_at IS NULL AND ? BETWEEN berlaku_mulai AND berlaku_sampai
          ORDER BY aktif DESC, berlaku_mulai DESC LIMIT 1`,
        [penjamin_id, sampai],
        conn,
      );
      kontrak_id = k?.id ?? null;
    }
    // Kunci baris tagihan kandidat agar tidak masuk dua invoice bersamaan.
    const rows = await query(
      `SELECT t.id, COALESCE(tp.nominal, t.ditanggung) AS ditanggung ${SQL_KANDIDAT} FOR UPDATE OF t`,
      paramKandidat(Number(penjamin_id), dari, sampai),
      conn,
    );
    if (!rows.length) throw Conflict('Tidak ada tagihan yang bisa ditagihkan pada periode ini');
    const total = rows.reduce((a, r) => a + rp(r.ditanggung), 0);
    const no = await nextDailyNo(conn, 'IVP');
    const r = await query(
      'INSERT INTO invoice_penjamin (no_invoice, penjamin_id, kontrak_id, periode_dari, periode_sampai, total, catatan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [no, penjamin_id, kontrak_id ?? null, dari, sampai, total, catatan ?? null, userId],
      conn,
    );
    for (const row of rows) {
      await query('INSERT INTO invoice_penjamin_item (invoice_id, tagihan_id, penjamin_id, nominal) VALUES (?, ?, ?, ?)', [r.insertId, row.id, Number(penjamin_id), rp(row.ditanggung)], conn);
    }
    onCommit(conn, () => emitEvent('piutang.invoice', { invoiceId: r.insertId, penjaminId: Number(penjamin_id), total }));
    return { id: r.insertId, no_invoice: no, total, jumlah: rows.length };
  });
  return result;
}

/** Sisa tertagih invoice: total − dibayar − penyelesaian (potongan / penghapusan piutang di Akuntansi). */
const sisaInvoice = (inv, dibayar = rp(inv.dibayar)) => rp(inv.total) - dibayar - rp(inv.penyelesaian ?? 0);
/** Status invoice terkirim dari pembayaran + penyelesaian (dibandingkan dalam sen agar bebas galat pecahan). */
function statusTerkirim(total, dibayar, penyelesaian) {
  const sen = (x) => Math.round(Number(x || 0) * 100);
  if (sen(dibayar) + sen(penyelesaian) >= sen(total)) return 'DIBAYAR';
  return sen(dibayar) + sen(penyelesaian) > 0 ? 'SEBAGIAN' : 'DIKIRIM';
}

/**
 * Hitung ulang invoice_penjamin.penyelesaian (Σ penghapusan piutang POSTED atas piutang penjamin dalam invoice) dan
 * statusnya — dipanggil setiap kali penghapusan piutang diposting / dibatalkan (akuntansi/piutang-hapus.js).
 * Invoice DRAFT tetap DRAFT; invoice BATAL dilewati.
 */
export async function sinkronPenyelesaianInvoice(conn, piutangIds) {
  if (!piutangIds?.length) return [];
  const daftar = await query(
    `SELECT DISTINCT it.invoice_id FROM piutang p
       JOIN invoice_penjamin_item it ON it.tagihan_id = p.tagihan_id AND it.penjamin_id = p.penjamin_id
       JOIN invoice_penjamin i ON i.id = it.invoice_id
      WHERE p.id IN (?) AND p.porsi = 'PENJAMIN' AND i.status <> 'BATAL'
      ORDER BY it.invoice_id`,
    [piutangIds],
    conn,
  );
  const out = [];
  for (const { invoice_id: invId } of daftar) {
    const inv = await lock(conn, invId);
    const s = await queryOne(
      `SELECT COALESCE(SUM(h.jumlah), 0) AS j FROM piutang_penghapusan h
         JOIN piutang p ON p.id = h.piutang_id
         JOIN invoice_penjamin_item it ON it.tagihan_id = p.tagihan_id AND it.penjamin_id = p.penjamin_id
        WHERE it.invoice_id = ? AND p.porsi = 'PENJAMIN' AND h.status = 'POSTED'`,
      [invId],
      conn,
    );
    const penyelesaian = rp(s.j);
    const status = inv.status === 'DRAFT' ? 'DRAFT' : statusTerkirim(inv.total, inv.dibayar, penyelesaian);
    await query('UPDATE invoice_penjamin SET penyelesaian = ?, status = ? WHERE id = ?', [penyelesaian, status, invId], conn);
    out.push({ invoice_id: invId, no_invoice: inv.no_invoice, penyelesaian, status });
  }
  return out;
}

async function lock(conn, id) {
  const inv = await queryOne('SELECT * FROM invoice_penjamin WHERE id = ? FOR UPDATE', [id], conn);
  if (!inv) throw NotFound('Invoice');
  return inv;
}

/** Tandai invoice dikirim → jatuh tempo dihitung dari termin kontrak (default 30 hari). */
export async function kirim(id) {
  await transaction(async (conn) => {
    const inv = await lock(conn, id);
    if (inv.status !== 'DRAFT') throw Conflict(`Invoice berstatus ${inv.status}`);
    const k = inv.kontrak_id ? await queryOne('SELECT termin_hari FROM kontrak_penjamin WHERE id = ?', [inv.kontrak_id], conn) : null;
    await query(
      // Piutang yang sudah dipotong/dihapus sebelum dikirim → status langsung mengikuti penyelesaian.
      'UPDATE invoice_penjamin SET status = ?, dikirim_at = NOW(), jatuh_tempo = DATE_ADD(CURDATE(), INTERVAL ? DAY) WHERE id = ?',
      [statusTerkirim(inv.total, inv.dibayar, inv.penyelesaian), k?.termin_hari ?? 30, id],
      conn,
    );
  });
}

/** Catat pembayaran dari penjamin (boleh bertahap). */
export async function bayar(id, { tanggal, jumlah, referensi, rekening_id: rekeningId, konfirmasi_bukan_duplikat: konfirmasi }, userId) {
  return transaction(async (conn) => {
    const inv = await lock(conn, id);
    if (inv.status === 'DIBAYAR') throw Conflict(`Invoice ${inv.no_invoice} sudah lunas`);
    if (inv.status === 'BATAL') throw Conflict(`Invoice ${inv.no_invoice} sudah dibatalkan`);
    if (!['DIKIRIM', 'SEBAGIAN'].includes(inv.status)) throw Conflict('Invoice harus berstatus DIKIRIM sebelum dicatat pembayarannya');
    // Tanggal terima di masa depan → jurnal masuk periode yang belum terjadi (dan lolos dari
    // tutup buku bulan berjalan). Tanggal sebelum invoice dikirim juga mustahil.
    const hariIni = formatDate();
    if (tanggal && tanggal > hariIni) throw ValidationError({ tanggal: 'Tanggal terima tidak boleh melebihi hari ini' });
    if (tanggal && inv.dikirim_at && tanggal < String(inv.dikirim_at).slice(0, 10)) {
      throw ValidationError({ tanggal: `Tanggal terima tidak boleh sebelum invoice dikirim (${String(inv.dikirim_at).slice(0, 10)})` });
    }
    const j = rp(jumlah);
    const sisa = sisaInvoice(inv);
    if (j <= 0) throw BadRequest('Jumlah harus lebih dari 0');
    if (j > sisa) throw BadRequest(`Pembayaran melebihi sisa invoice (sisa ${formatRupiah(sisa)})`);
    // Rekening penerima wajib → jurnal Dr Kas/Bank (akuntansi/posting-invoice.js).
    if (!rekeningId) throw ValidationError({ rekening_id: 'Rekening penerima wajib dipilih' });
    await rekeningAktif(conn, rekeningId);
    // Cegah penerimaan dobel: sudah dicatat di Akuntansi → Piutang → Penerimaan tetapi belum ditautkan.
    const terkait = await penerimaanTerkait(id, conn);
    if (terkait.length && !konfirmasi) {
      throw new AppError(
        409,
        'PENERIMAAN_BELUM_TERTAUT',
        `Sudah ada ${terkait.length} penerimaan piutang (${terkait.map((t) => t.no_jurnal).join(', ')}) untuk tagihan dalam invoice ini yang belum ditautkan. Tautkan penerimaan tersebut, atau konfirmasi bahwa pembayaran ini berbeda.`,
        { penerimaan: terkait },
      );
    }
    const sisaPiutang = await sisaPiutangInvoice(conn, id);
    if (sisaPiutang !== null && j > sisaPiutang) {
      throw new AppError(
        409,
        'MELEBIHI_SISA_PIUTANG',
        `Pembayaran melebihi sisa piutang penjamin di akuntansi (sisa ${formatRupiah(Math.max(0, sisaPiutang))}). Kemungkinan penerimaan ini sudah dicatat — periksa Akuntansi → Piutang.`,
        { sisa_piutang: Math.max(0, sisaPiutang) },
      );
    }
    const tgl = tanggal ?? formatDate();
    const r = await query(
      "INSERT INTO invoice_penjamin_bayar (invoice_id, tanggal, jumlah, referensi, rekening_id, sumber, created_by) VALUES (?, ?, ?, ?, ?, 'INVOICE', ?)",
      [id, tgl, j, referensi ?? null, rekeningId, userId],
      conn,
    );
    const dibayar = rp(inv.dibayar) + j;
    const status = statusTerkirim(inv.total, dibayar, inv.penyelesaian);
    await query('UPDATE invoice_penjamin SET dibayar = ?, status = ? WHERE id = ?', [dibayar, status, id], conn);
    onCommit(conn, () => emitEvent('piutang.invoice.bayar', { invoiceId: id, penjaminId: inv.penjamin_id, jumlah: j, tanggal: tgl, pembayaranId: r.insertId, rekeningId: Number(rekeningId) }));
    return { id: r.insertId, status, dibayar, sisa: sisaInvoice(inv, dibayar) };
  });
}

/**
 * Penerimaan di menu Akuntansi → Piutang → Penerimaan atas tagihan-tagihan invoice ini yang
 * BELUM tertaut ke pembayaran invoice — dikelompokkan per jurnal penerimaan.
 */
export async function penerimaanTerkait(id, conn) {
  return query(
    `SELECT pp.jurnal_id, j.no_jurnal, MIN(pp.tanggal) AS tanggal, MAX(pp.referensi) AS referensi, SUM(pp.jumlah) AS jumlah, COUNT(*) AS jumlah_tagihan
       FROM piutang_pembayaran pp
       JOIN piutang p ON p.id = pp.piutang_id AND p.porsi = 'PENJAMIN'
       JOIN invoice_penjamin_item it ON it.tagihan_id = p.tagihan_id AND it.penjamin_id = p.penjamin_id AND it.invoice_id = ?
       LEFT JOIN jurnal j ON j.id = pp.jurnal_id
      WHERE pp.batal = 0 AND pp.invoice_bayar_id IS NULL AND pp.pembayaran_id IS NULL AND pp.jurnal_id IS NOT NULL
      GROUP BY pp.jurnal_id, j.no_jurnal ORDER BY MIN(pp.tanggal)`,
    [id],
    conn,
  );
}

/** Sisa piutang penjamin tagihan invoice dikurangi pembayaran invoice yang belum dijurnal. null = piutang belum terbentuk. */
async function sisaPiutangInvoice(conn, id) {
  const p = await queryOne(
    `SELECT COUNT(*) AS n, COALESCE(SUM(IF(p.status = 'TERBUKA', p.sisa, 0)), 0) AS sisa
       FROM piutang p JOIN invoice_penjamin_item it ON it.tagihan_id = p.tagihan_id AND it.penjamin_id = p.penjamin_id AND it.invoice_id = ?
      WHERE p.porsi = 'PENJAMIN' AND p.status <> 'BATAL'`,
    [id],
    conn,
  );
  if (!Number(p.n)) return null;
  const tunda = await queryOne(
    "SELECT COALESCE(SUM(jumlah), 0) AS j FROM invoice_penjamin_bayar WHERE invoice_id = ? AND sumber = 'INVOICE' AND jurnal_id IS NULL AND dibatalkan_at IS NULL",
    [id],
    conn,
  );
  return rp(p.sisa) - rp(tunda.j);
}

async function rekeningAktif(conn, rekeningId) {
  const rek = await queryOne('SELECT id, kode, nama, akun_id FROM rekening_kas WHERE id = ? AND aktif = 1', [rekeningId], conn);
  if (!rek) throw ValidationError({ rekening_id: 'Rekening penerima tidak ditemukan / tidak aktif' });
  return rek;
}

/** Rekening kas/bank aktif untuk pilihan form pembayaran invoice. */
export async function daftarRekening() {
  return query("SELECT id AS value, CONCAT(nama, IF(no_rekening IS NULL, '', CONCAT(' — ', no_rekening))) AS label, id, kode, nama, jenis FROM rekening_kas WHERE aktif = 1 ORDER BY jenis DESC, kode");
}

/** Tambahkan pembayaran bersumber penerimaan piutang ke invoice (dalam transaksi pemanggil). */
async function tambahBayarTertaut(conn, inv, { tanggal, jumlah, referensi, rekeningId, jurnalId }, userId) {
  if (inv.status === 'DRAFT') {
    throw Conflict(`Tagihan ini sudah masuk invoice ${inv.no_invoice} (DRAFT). Kirim invoice terlebih dahulu, lalu catat pembayaran melalui menu Tagihan ke Penjamin.`);
  }
  if (!['DIKIRIM', 'SEBAGIAN'].includes(inv.status)) {
    throw Conflict(`Invoice ${inv.no_invoice} sudah berstatus ${inv.status} — penerimaan ini kemungkinan sudah tercatat (cegah penerimaan ganda).`);
  }
  const j = rp(jumlah);
  const sisa = sisaInvoice(inv);
  if (j > sisa) throw Conflict(`Penerimaan ${formatRupiah(j)} melebihi sisa invoice ${inv.no_invoice} (${formatRupiah(sisa)}) — kemungkinan sudah dicatat di menu invoice.`);
  const r = await query(
    "INSERT INTO invoice_penjamin_bayar (invoice_id, tanggal, jumlah, referensi, rekening_id, sumber, jurnal_id, created_by) VALUES (?, ?, ?, ?, ?, 'PENERIMAAN_PIUTANG', ?, ?)",
    [inv.id, tanggal, j, referensi ?? null, rekeningId ?? null, jurnalId, userId],
    conn,
  );
  const dibayar = rp(inv.dibayar) + j;
  const status = statusTerkirim(inv.total, dibayar, inv.penyelesaian);
  await query('UPDATE invoice_penjamin SET dibayar = ?, status = ? WHERE id = ?', [dibayar, status, inv.id], conn);
  inv.dibayar = dibayar;
  inv.status = status;
  return r.insertId;
}

/**
 * Tautkan penerimaan piutang (jurnal di menu Piutang → Penerimaan) ke invoice ini.
 *  - tanpa bayar_id: dibuat baris pembayaran invoice baru (dibayar invoice bertambah).
 *  - dengan bayar_id: baris pembayaran invoice lama yang belum dijurnal dinyatakan SAMA dengan
 *    penerimaan tersebut (nominal harus sama) → tidak dijurnal ulang.
 */
export async function tautkanPenerimaan(id, { jurnal_id: jurnalId, bayar_id: bayarId }, userId) {
  return transaction(async (conn) => {
    const inv = await lock(conn, id);
    const rows = await query(
      `SELECT pp.* FROM piutang_pembayaran pp
         JOIN piutang p ON p.id = pp.piutang_id AND p.porsi = 'PENJAMIN'
         JOIN invoice_penjamin_item it ON it.tagihan_id = p.tagihan_id AND it.penjamin_id = p.penjamin_id AND it.invoice_id = ?
        WHERE pp.jurnal_id = ? AND pp.batal = 0 AND pp.invoice_bayar_id IS NULL AND pp.pembayaran_id IS NULL FOR UPDATE`,
      [id, jurnalId],
      conn,
    );
    if (!rows.length) throw NotFound('Penerimaan piutang yang belum tertaut untuk invoice ini');
    const jumlah = rows.reduce((a, r) => a + Number(r.jumlah), 0);
    let invoiceBayarId;
    if (bayarId) {
      const b = await queryOne('SELECT * FROM invoice_penjamin_bayar WHERE id = ? AND invoice_id = ? FOR UPDATE', [bayarId, id], conn);
      if (!b) throw NotFound('Pembayaran invoice');
      if (b.dibatalkan_at) throw Conflict('Pembayaran invoice ini sudah dibatalkan');
      if (b.jurnal_id) throw Conflict('Pembayaran invoice ini sudah memiliki jurnal');
      if (rp(b.jumlah) !== rp(jumlah)) throw Conflict(`Nominal berbeda: pembayaran invoice ${rp(b.jumlah)} vs penerimaan piutang ${rp(jumlah)}`);
      await query('UPDATE invoice_penjamin_bayar SET jurnal_id = ? WHERE id = ?', [jurnalId, b.id], conn);
      invoiceBayarId = b.id;
    } else {
      const rek = await queryOne(
        'SELECT rk.id FROM jurnal_detail d JOIN rekening_kas rk ON rk.akun_id = d.akun_id WHERE d.jurnal_id = ? AND d.debit > 0 LIMIT 1',
        [jurnalId],
        conn,
      );
      invoiceBayarId = await tambahBayarTertaut(conn, inv, { tanggal: rows[0].tanggal, jumlah, referensi: rows[0].referensi, rekeningId: rek?.id ?? null, jurnalId }, userId);
    }
    await query('UPDATE piutang_pembayaran SET invoice_bayar_id = ? WHERE id IN (?)', [invoiceBayarId, rows.map((r) => r.id)], conn);
    return { invoice_bayar_id: invoiceBayarId, jumlah: rp(jumlah) };
  });
}

/**
 * Dipanggil DI DALAM transaksi Akuntansi → Piutang → Penerimaan setelah kartu piutang dicatat:
 * penerimaan atas tagihan yang tergabung di invoice otomatis dicatat sebagai pembayaran invoice
 * (sumber PENERIMAAN_PIUTANG, tanpa jurnal baru) → tidak bisa dicatat lagi di menu invoice.
 * @param {Array<{ ppId:number, piutangId:number, jumlah:number }>} alokasi
 */
export async function catatDariPenerimaanPiutang(conn, { jurnalId, tanggal, referensi, rekeningId, alokasi }, userId) {
  if (!alokasi.length) return [];
  const rows = await query(
    `SELECT p.id AS piutang_id, it.invoice_id FROM piutang p
       JOIN invoice_penjamin_item it ON it.tagihan_id = p.tagihan_id AND it.penjamin_id = p.penjamin_id
      WHERE p.id IN (?) AND p.porsi = 'PENJAMIN'`,
    [alokasi.map((a) => a.piutangId)],
    conn,
  );
  const invoiceDari = new Map(rows.map((r) => [r.piutang_id, r.invoice_id]));
  const perInvoice = new Map();
  for (const a of alokasi) {
    const invId = invoiceDari.get(a.piutangId);
    if (!invId) continue;
    if (!perInvoice.has(invId)) perInvoice.set(invId, []);
    perInvoice.get(invId).push(a);
  }
  const out = [];
  for (const invId of [...perInvoice.keys()].sort((x, y) => x - y)) {
    const inv = await lock(conn, invId);
    const list = perInvoice.get(invId);
    const jumlah = list.reduce((s, a) => s + Number(a.jumlah), 0);
    const bayarId = await tambahBayarTertaut(conn, inv, { tanggal, jumlah, referensi, rekeningId, jurnalId }, userId);
    await query('UPDATE piutang_pembayaran SET invoice_bayar_id = ? WHERE id IN (?)', [bayarId, list.map((a) => a.ppId)], conn);
    out.push({ invoice_id: invId, no_invoice: inv.no_invoice, invoice_bayar_id: bayarId, jumlah: rp(jumlah) });
  }
  return out;
}

/**
 * BATALKAN satu pembayaran invoice (salah catat nominal / rekening / invoice).
 *  - sumber INVOICE            : jurnal Dr Kas / Cr Piutang dibalik (tanggal hari ini, periode lama tetap
 *                                utuh) dan kartu piutang penjamin dipulihkan. Bila jurnal belum terbentuk
 *                                (posting tertunda/gagal) cukup ditandai batal — posting akan melewatinya.
 *  - sumber PENERIMAAN_PIUTANG : hanya melepas tautan (uangnya memang diterima, jurnal penerimaan tetap);
 *                                penerimaan kembali tampil sebagai "belum ditautkan".
 * dibayar & status invoice dihitung ulang dari pembayaran yang tidak dibatalkan.
 */
export async function batalBayar(id, bayarId, alasan, userId) {
  return transaction(async (conn) => {
    const inv = await lock(conn, id);
    if (inv.status === 'BATAL') throw Conflict(`Invoice ${inv.no_invoice} sudah dibatalkan`);
    const b = await queryOne('SELECT * FROM invoice_penjamin_bayar WHERE id = ? AND invoice_id = ? FOR UPDATE', [bayarId, id], conn);
    if (!b) throw NotFound('Pembayaran invoice');
    if (b.dibatalkan_at) throw Conflict('Pembayaran ini sudah dibatalkan');
    const ket = String(alasan).slice(0, 255);
    const j = b.jurnal_id ? await queryOne('SELECT id, status, sumber FROM jurnal WHERE id = ? FOR UPDATE', [b.jurnal_id], conn) : null;
    // Pembayaran invoice yang "dicocokkan" dengan penerimaan piutang memakai jurnal penerimaan itu →
    // diperlakukan sebagai tautan (jurnal penerimaan tidak dibalik dari sini).
    const milikInvoice = b.sumber === 'INVOICE' && (!j || j.sumber === 'INVOICE_BAYAR');
    if (milikInvoice) {
      if (j?.status === 'POSTED') await reverseJurnal(conn, j.id, { alasan: `Pembayaran invoice ${inv.no_invoice} dibatalkan: ${ket}`, userId });
      const pp = await query('SELECT * FROM piutang_pembayaran WHERE invoice_bayar_id = ? AND batal = 0 AND pembayaran_id IS NULL FOR UPDATE', [b.id], conn);
      for (const r of pp.filter((x) => !b.jurnal_id || x.jurnal_id === b.jurnal_id)) {
        await query('UPDATE piutang_pembayaran SET batal = 1 WHERE id = ?', [r.id], conn);
        await query("UPDATE piutang SET terbayar = terbayar - ?, status = IF(nominal <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?", [r.jumlah, r.piutang_id], conn);
      }
      // Posting tertunda yang gagal untuk baris ini tidak perlu diulang lagi.
      await query("UPDATE akuntansi_posting_gagal SET selesai = 1 WHERE sumber = 'INVOICE_BAYAR' AND ref_tipe = 'invoice_penjamin_bayar' AND ref_id = ?", [b.id], conn);
    } else {
      await query('UPDATE piutang_pembayaran SET invoice_bayar_id = NULL WHERE invoice_bayar_id = ? AND batal = 0', [b.id], conn);
    }
    await query('UPDATE invoice_penjamin_bayar SET dibatalkan_at = NOW(), dibatalkan_oleh = ?, alasan_batal = ? WHERE id = ?', [userId, ket, b.id], conn);
    const s = await queryOne('SELECT COALESCE(SUM(jumlah), 0) AS j FROM invoice_penjamin_bayar WHERE invoice_id = ? AND dibatalkan_at IS NULL', [id], conn);
    const dibayar = rp(s.j);
    const status = statusTerkirim(inv.total, dibayar, inv.penyelesaian);
    await query('UPDATE invoice_penjamin SET dibayar = ?, status = ? WHERE id = ?', [dibayar, status, id], conn);
    return { id: b.id, sumber: b.sumber, jumlah: rp(b.jumlah), dibayar, status };
  });
}

/** Batalkan invoice yang belum dibayar; tagihan pasien kembali bisa ditagihkan. */
export async function batal(id) {
  await transaction(async (conn) => {
    const inv = await lock(conn, id);
    if (!['DRAFT', 'DIKIRIM'].includes(inv.status) || rp(inv.dibayar) > 0) throw Conflict('Hanya invoice yang belum dibayar yang dapat dibatalkan');
    if (rp(inv.penyelesaian ?? 0) > 0) throw Conflict('Piutang tagihan dalam invoice ini sudah dipotong / dihapus di Akuntansi → Piutang — batalkan penghapusannya terlebih dahulu');
    await query('DELETE FROM invoice_penjamin_item WHERE invoice_id = ?', [id], conn);
    await query("UPDATE invoice_penjamin SET status = 'BATAL' WHERE id = ?", [id], conn);
    onCommit(conn, () => emitEvent('piutang.invoice.batal', { invoiceId: id, penjaminId: inv.penjamin_id, total: rp(inv.total) }));
  });
}

// =============================================================================
// OBAT KRONIS JKN (porsi 23 hari untuk Apotek Online)
// =============================================================================
export async function daftarKronis({ dari, sampai, status }) {
  const where = ['ri.kronis = 1', 'ri.qty_kronis > 0', "r.status = 'DISERAHKAN'"];
  const params = [];
  if (dari && sampai) {
    where.push('r.waktu_serah >= ? AND r.waktu_serah < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(dari, sampai);
  }
  if (status) {
    where.push('ri.kronis_status = ?');
    params.push(String(status));
  }
  return query(
    `SELECT ri.id, ri.qty, ri.qty_kronis, ri.qty_diberikan, ri.signa, ri.harga, ri.kronis_status, r.no_resep, r.waktu_serah,
            b.kode AS barang_kode, b.nama AS barang_nama, b.kekuatan, b.satuan, b.kfa_kode,
            p.no_rm, p.nama AS pasien_nama, p.no_bpjs, k.no_sep, k.no_registrasi
       FROM resep_item ri
       JOIN resep r ON r.id = ri.resep_id
       JOIN barang b ON b.id = ri.barang_id
       LEFT JOIN kunjungan k ON k.id = r.kunjungan_id
       LEFT JOIN pasien p ON p.id = k.pasien_id
      WHERE ${where.join(' AND ')} ORDER BY r.waktu_serah DESC LIMIT 2000`,
    params,
  );
}

export async function setStatusKronis(ids, status) {
  if (!['BELUM', 'DIAJUKAN', 'DIKLAIM'].includes(status)) throw BadRequest('Status tidak valid');
  const r = await query('UPDATE resep_item SET kronis_status = ? WHERE id IN (?) AND kronis = 1', [status, ids]);
  return r.affectedRows;
}
