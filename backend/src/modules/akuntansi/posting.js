/**
 * JURNAL OTOMATIS — mendengar peristiwa pelayanan & keuangan lalu mencatat jurnal.
 *
 *  Peristiwa             →  Jurnal
 *  tagihan.final         →  Dr Piutang (pasien/penjamin) + Dr Diskon  /  Cr Pendapatan per sumber & unit
 *                           (multi-penjamin: satu Dr Piutang & satu kartu piutang PENJAMIN per penjamin
 *                            dari tagihan_porsi_penjamin — lihat billing/porsi-penjamin.js)
 *  pembayaran.dibuat     →  Dr Kas/Bank (per metode)                  /  Cr Piutang pasien
 *  pembayaran.batal      →  jurnal pembalik pembayaran
 *  resep.diserahkan      →  Dr HPP                                     /  Cr Persediaan  (harga beli batch)
 *  stok.penerimaan       →  Dr Persediaan                              /  Cr Utang pemasok (+ kartu utang)
 *  klaim.status          →  reklasifikasi piutang BPJS (diajukan/pending/dispute) · pelunasan + selisih klaim
 *  logistik.penerimaan   →  Dr Persediaan non-medis                    /  Cr Utang pemasok umum
 *  gaji.diposting        →  Dr Beban gaji + iuran                      /  Cr Utang gaji, PPh 21, BPJS
 *  stok.mutasi           →  pemakaian BMHP/unit, pemusnahan, selisih opname, transfer (posting-stok.js)
 *  piutang.invoice.bayar →  Dr Kas/Bank (rekening dipilih)            /  Cr Piutang penjamin (postInvoiceBayar)
 *  penggantian_obat.dibayar → Dr Beban penggantian obat            /  Cr Kas/Bank (posting-f1.js)
 *
 * Sifat:
 *  - IDEMPOTEN: event yang sama dua kali → tetap satu jurnal (kunci sumber unik).
 *  - Setiap posting dalam transaksinya sendiri; bila gagal (mis. pemetaan akun belum
 *    diatur) dicatat ke `akuntansi_posting_gagal` dan bisa diposting ulang dari UI.
 *  - Tidak pernah menggagalkan proses pelayanan (dipanggil setelah commit).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { createJurnal, cr, dr, findActive, getLines, resolveAkun, reverseJurnal, sameLines, SudahDijurnal } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { getPengaturanAkt } from './coa.js';
import { postStokMutasi, postingUlangStok, stokBelumDijurnal } from './posting-stok.js';
import { invoiceBayarBelumDijurnal, postInvoiceBayar } from './posting-invoice.js';
import { postDepositUlang } from './posting-deposit.js';
import { postBiayaMeterai, postPenggantianObat } from './posting-f1.js';

const tgl = (v) => (v ? String(v).slice(0, 10) : formatDate());
const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + Number(n || 0));
  return formatDate(d);
};

/**
 * Jalankan satu posting dengan pencatatan kegagalan.
 * @returns {Promise<'POSTED'|'SKIP'|'GAGAL'|'KOSONG'>}
 */
export async function runPosting(sumber, refTipe, refId, fn, payload = null) {
  try {
    const hasil = await transaction(fn);
    await query('UPDATE akuntansi_posting_gagal SET selesai = 1 WHERE sumber = ? AND ref_tipe = ? AND ref_id = ?', [sumber, refTipe, refId]);
    return hasil ?? 'POSTED';
  } catch (err) {
    if (err instanceof SudahDijurnal) return 'SKIP';
    const pesan = err instanceof AppError ? err.message : `Kesalahan sistem: ${err.message}`;
    if (!(err instanceof AppError)) console.error(`[akuntansi] posting ${sumber}#${refId} gagal:`, err);
    await query(
      `INSERT INTO akuntansi_posting_gagal (sumber, ref_tipe, ref_id, pesan, payload, selesai) VALUES (?, ?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE pesan = VALUES(pesan), payload = VALUES(payload), selesai = 0`,
      [sumber, refTipe, refId, pesan.slice(0, 500), payload ? JSON.stringify(payload) : null],
    ).catch(() => {});
    return 'GAGAL';
  }
}

// =============================================================================
// TAGIHAN FINAL → pendapatan & piutang
// =============================================================================

/** Akun piutang untuk jenis penjamin. */
const piutangKey = (jenis) => (jenis && jenis !== 'UMUM' ? `PIUTANG.${jenis}` : 'PIUTANG.UMUM');

/** Susun baris jurnal tagihan (dalam sen) tanpa menulis apa pun. */
async function susunJurnalTagihan(conn, tagihanId) {
  const t = await queryOne(
    `SELECT t.*, pj.jenis AS penjamin_jenis, pj.nama AS penjamin_nama, k.jenis AS kunjungan_jenis, COALESCE(k.pasien_id, ab.pasien_id) AS pasien_id,
            k.unit_id AS kunjungan_unit, r.pasien_id AS resep_pasien_id, r.depo_id
       FROM tagihan t JOIN penjamin pj ON pj.id = t.penjamin_id
       LEFT JOIN kunjungan k ON k.id = t.kunjungan_id LEFT JOIN resep r ON r.id = t.resep_id
       LEFT JOIN alat_bantu_klaim ab ON ab.tagihan_id = t.id -- tagihan alat bantu JKN (non-INA-CBG) tanpa kunjungan
      WHERE t.id = ?`,
    [tagihanId],
    conn,
  );
  if (!t) throw new AppError(404, 'NOT_FOUND', `Tagihan #${tagihanId} tidak ditemukan`);
  if (!['FINAL', 'LUNAS'].includes(t.status)) return { t, lines: null };

  const items = await query(
    `SELECT ti.sumber, ti.unit_id, ti.subtotal, l.kategori AS kategori_layanan
       FROM tagihan_item ti
       LEFT JOIN tindakan tn ON ti.ref_tipe = 'tindakan' AND tn.id = ti.ref_id
       LEFT JOIN layanan l ON l.id = COALESCE(tn.layanan_id, ti.layanan_id) -- ti.layanan_id: item manual kasir
      WHERE ti.tagihan_id = ? AND ti.deleted_at IS NULL`,
    [tagihanId],
    conn,
  );
  const jenisK = t.kunjungan_jenis ?? 'BEBAS';
  const lines = [];
  let totalPendapatan = 0;
  for (const it of items) {
    const unitId = it.unit_id ?? t.kunjungan_unit ?? t.depo_id ?? null;
    const keys = [
      it.kategori_layanan ? `PENDAPATAN.${it.sumber}.${it.kategori_layanan}` : null,
      `PENDAPATAN.${it.sumber}.${jenisK}`,
      `PENDAPATAN.${it.sumber}`,
      'PENDAPATAN.LAINNYA',
    ];
    const akun = await resolveAkun(conn, keys, unitId ?? 0);
    lines.push(cr(akun, it.subtotal, { unitId, penjaminId: t.penjamin_id }));
    totalPendapatan += toSen(it.subtotal);
  }
  if (totalPendapatan !== toSen(t.total)) {
    throw new AppError(409, 'TIDAK_KONSISTEN', `Total item (${fromSen(totalPendapatan)}) ≠ total tagihan (${t.total}). Hitung ulang tagihan.`);
  }
  const diskon = toSen(t.diskon);
  const ditanggung = toSen(t.ditanggung);
  if (totalPendapatan - diskon - ditanggung < 0) throw new AppError(409, 'TIDAK_KONSISTEN', 'Diskon + tanggungan melebihi total tagihan');
  // Porsi pasien = nilai yang DITAGIH kasir (billing.hitung: rupiah bulat per komponen), agar
  // piutang pasien tepat lunas oleh pembayaran kasir. Pecahan sen (mis. qty 0,5 × harga ganjil)
  // dicatat sebagai pembulatan pada akun diskon.
  const rpSen = (s) => Math.round(s / 100) * 100;
  const pasien = Math.max(0, rpSen(totalPendapatan) - rpSen(diskon) - rpSen(ditanggung));
  const pembulatan = totalPendapatan - diskon - ditanggung - pasien;
  if (diskon || pembulatan) {
    const akunDiskon = await resolveAkun(conn, ['DISKON']);
    if (diskon) lines.push(dr(akunDiskon, fromSen(diskon), { keterangan: 'Diskon tagihan' }));
    if (pembulatan) lines.push(dr(akunDiskon, fromSen(pembulatan), { keterangan: 'Pembulatan rupiah' }));
  }
  const akunPenjamin = await resolveAkun(conn, [piutangKey(t.penjamin_jenis)]);
  const akunPasien = await resolveAkun(conn, ['PIUTANG.UMUM']);
  // Multi-penjamin: Σ porsi per penjamin HARUS = ditanggung (dijaga billing); tiap penjamin satu baris Dr
  // ke akun piutang jenisnya. Satu penjamin (tanpa porsi): satu baris seperti semula.
  const porsi = await query(
    `SELECT tp.penjamin_id, tp.nominal, pj.jenis, pj.nama FROM tagihan_porsi_penjamin tp JOIN penjamin pj ON pj.id = tp.penjamin_id
      WHERE tp.tagihan_id = ? AND tp.nominal > 0 ORDER BY tp.urutan, tp.id`,
    [tagihanId],
    conn,
  );
  const penjamin = [];
  if (porsi.length) {
    const jumlah = porsi.reduce((a, p) => a + toSen(p.nominal), 0);
    if (jumlah !== ditanggung) {
      throw new AppError(409, 'TIDAK_KONSISTEN', `Jumlah porsi penjamin (${fromSen(jumlah)}) ≠ bagian ditanggung tagihan (${t.ditanggung}). Hitung ulang porsi penjamin di kasir.`);
    }
    for (const p of porsi) {
      const akun = Number(p.penjamin_id) === Number(t.penjamin_id) ? akunPenjamin : await resolveAkun(conn, [piutangKey(p.jenis)]);
      lines.push(dr(akun, fromSen(toSen(p.nominal)), { penjaminId: p.penjamin_id, keterangan: `Ditanggung ${p.nama}` }));
      penjamin.push({ penjaminId: Number(p.penjamin_id), jenis: p.jenis, akunId: akun, sen: toSen(p.nominal) });
    }
  } else if (ditanggung) {
    lines.push(dr(akunPenjamin, fromSen(ditanggung), { penjaminId: t.penjamin_id, keterangan: `Ditanggung ${t.penjamin_nama}` }));
    penjamin.push({ penjaminId: Number(t.penjamin_id), jenis: t.penjamin_jenis, akunId: akunPenjamin, sen: ditanggung });
  }
  if (pasien) lines.push(dr(akunPasien, fromSen(pasien), { keterangan: 'Porsi pasien' }));
  return { t, lines, pasien, ditanggung, akunPasien, akunPenjamin, penjamin };
}

export async function postTagihanFinal(tagihanId) {
  return runPosting('TAGIHAN_FINAL', 'tagihan', tagihanId, async (conn) => {
    await queryOne('SELECT id FROM tagihan WHERE id = ? FOR UPDATE', [tagihanId], conn);
    const s = await susunJurnalTagihan(conn, tagihanId);
    if (!s.lines) return 'KOSONG';
    const { t } = s;
    const ada = await findActive(conn, 'TAGIHAN_FINAL', 'tagihan', tagihanId);
    if (ada) {
      // Tagihan sempat dibuka kembali lalu difinalkan ulang: bila nilainya berubah,
      // balik jurnal lama lalu buat yang baru. Bila sama → idempoten.
      if (sameLines(await getLines(conn, ada.id), s.lines)) return 'SKIP';
      await reverseJurnal(conn, ada.id, { alasan: 'Nilai tagihan berubah (difinalkan ulang / diskon / tanggungan)' });
    }
    if (s.lines.length === 0 || toSen(t.total) === 0) {
      // Tagihan menjadi Rp0 setelah sebelumnya dijurnal → piutang lama ikut dinolkan (BATAL).
      if (ada) {
        await upsertPiutang(conn, { tagihanId, porsi: 'PASIEN', nominal: 0 });
        await upsertPiutangPenjamin(conn, { tagihanId, daftar: [] });
      }
      return 'KOSONG';
    }
    const j = await createJurnal(conn, {
      tanggal: tgl(t.difinalkan_at ?? t.updated_at),
      jenis: 'OTOMATIS',
      sumber: 'TAGIHAN_FINAL',
      refTipe: 'tagihan',
      refId: tagihanId,
      keterangan: `Pendapatan tagihan ${t.no_tagihan}`,
      lines: s.lines,
      fallbackPeriodeBuka: true,
    });
    // Buku pembantu piutang (porsi pasien & porsi penjamin).
    const termin = await getPengaturanAkt('termin', conn);
    const pasienId = t.pasien_id ?? t.resep_pasien_id ?? null;
    await upsertPiutang(conn, { tagihanId, porsi: 'PASIEN', penjaminId: null, pasienId, akunId: s.akunPasien, tanggal: j.tanggal, jatuhTempo: j.tanggal, nominal: fromSen(s.pasien) });
    await upsertPiutangPenjamin(conn, {
      tagihanId,
      daftar: s.penjamin,
      pasienId,
      tanggal: j.tanggal,
      jatuhTempo: addDays(j.tanggal, termin.piutang_penjamin_hari),
    });
    return 'POSTED';
  });
}

/**
 * Kartu piutang porsi PENJAMIN — satu baris per penjamin (multi-penjamin) atau satu baris (satu penjamin).
 * Baris lama dipasangkan per penjamin; satu penjamin tanpa pasangan + tepat satu baris lama → baris lama
 * dipakai ulang (perilaku semula: penjamin tagihan berganti setelah dibuka kembali). Baris lama yang tidak
 * terpakai dinolkan (BATAL bila belum ada pembayaran).
 * @param {{ tagihanId:number, daftar:Array<{penjaminId:number, jenis:string, akunId:number, sen:number}>, pasienId?:number|null, tanggal?:string, jatuhTempo?:string }} p
 */
async function upsertPiutangPenjamin(conn, { tagihanId, daftar, pasienId = null, tanggal, jatuhTempo }) {
  const lama = await query("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN' ORDER BY id FOR UPDATE", [tagihanId], conn);
  const belum = [...lama];
  const pasangan = daftar.map((d) => {
    const i = belum.findIndex((r) => Number(r.penjamin_id) === d.penjaminId);
    return { d, row: i >= 0 ? belum.splice(i, 1)[0] : null };
  });
  if (pasangan.length === 1 && !pasangan[0].row && belum.length === 1) pasangan[0].row = belum.pop();
  for (const r of belum) await upsertPiutang(conn, { tagihanId, porsi: 'PENJAMIN', nominal: 0 }, r);
  for (const { d, row } of pasangan) {
    await upsertPiutang(
      conn,
      {
        tagihanId,
        porsi: 'PENJAMIN',
        penjaminId: d.penjaminId,
        pasienId,
        akunId: d.akunId,
        tanggal,
        jatuhTempo,
        nominal: fromSen(d.sen),
        statusKlaim: d.jenis === 'BPJS' ? 'BELUM_DIAJUKAN' : null,
      },
      row,
    );
  }
}

/** @param {object|null} [adaRow] baris piutang yang sudah dikunci pemanggil (undefined = cari per tagihan & porsi). */
async function upsertPiutang(conn, p, adaRow) {
  const ada = adaRow !== undefined ? adaRow : await queryOne('SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = ? FOR UPDATE', [p.tagihanId, p.porsi], conn);
  if (toSen(p.nominal) === 0) {
    if (ada && toSen(ada.terbayar) === 0) await query("UPDATE piutang SET nominal = 0, status = 'BATAL' WHERE id = ?", [ada.id], conn);
    return;
  }
  if (ada) {
    if (toSen(p.nominal) < toSen(ada.terbayar) + toSen(ada.dihapus)) throw new AppError(409, 'TIDAK_KONSISTEN', 'Nominal piutang baru lebih kecil dari yang sudah dibayar');
    await query(
      `UPDATE piutang SET nominal = ?, akun_id = ?, tanggal = ?, jatuh_tempo = ?, penjamin_id = ?,
              status = IF(? <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?`,
      [p.nominal, p.akunId, p.tanggal, p.jatuhTempo, p.penjaminId, p.nominal, ada.id],
      conn,
    );
    return;
  }
  await query(
    `INSERT INTO piutang (tagihan_id, porsi, penjamin_id, pasien_id, akun_id, tanggal, jatuh_tempo, nominal, status_klaim)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.tagihanId, p.porsi, p.penjaminId, p.pasienId, p.akunId, p.tanggal, p.jatuhTempo, p.nominal, p.statusKlaim ?? null],
    conn,
  );
}

// =============================================================================
// PEMBAYARAN KASIR
// =============================================================================
export async function postPembayaran(pembayaranId) {
  // Pastikan tagihan sudah terjurnal (urutan event bisa tertukar saat posting ulang).
  const b0 = await queryOne('SELECT tagihan_id FROM pembayaran WHERE id = ?', [pembayaranId]);
  if (b0) await postTagihanFinal(b0.tagihan_id);

  return runPosting('PEMBAYARAN', 'pembayaran', pembayaranId, async (conn) => {
    const b = await queryOne(
      `SELECT b.*, t.no_tagihan FROM pembayaran b JOIN tagihan t ON t.id = b.tagihan_id WHERE b.id = ?`,
      [pembayaranId],
      conn,
    );
    if (!b) throw new AppError(404, 'NOT_FOUND', `Pembayaran #${pembayaranId} tidak ditemukan`);
    if (b.dibatalkan_at) return 'KOSONG';
    const piutang = await queryOne("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN' FOR UPDATE", [b.tagihan_id], conn);
    if (!piutang) throw new AppError(409, 'PIUTANG_BELUM_ADA', `Piutang tagihan ${b.no_tagihan} belum terbentuk (jurnal tagihan belum ada)`);
    // GATEWAY (pembayaran online) jatuh ke akun transit non-tunai bila pemetaannya belum diatur.
    const kas = await resolveAkun(conn, [`KAS.${b.metode}`, ...(b.metode === 'GATEWAY' ? ['KAS.QRIS'] : []), 'KAS.TUNAI']);
    const j = await createJurnal(conn, {
      tanggal: tgl(b.waktu),
      jenis: 'OTOMATIS',
      sumber: 'PEMBAYARAN',
      refTipe: 'pembayaran',
      refId: pembayaranId,
      keterangan: `Pembayaran ${b.metode} ${b.no_kwitansi} (${b.no_tagihan})`,
      lines: [dr(kas, b.jumlah), cr(piutang.akun_id, b.jumlah, { keterangan: b.no_kwitansi })],
      fallbackPeriodeBuka: true,
    });
    // Jurnal pembayaran pernah dibatalkan manual (menu Jurnal → Batal) lalu diposting ulang:
    // kartu piutang sudah mencatat pembayaran ini → cukup tautkan ke jurnal baru (jangan dobel).
    const pp = await queryOne('SELECT id FROM piutang_pembayaran WHERE pembayaran_id = ? FOR UPDATE', [pembayaranId], conn);
    if (pp) {
      await query('UPDATE piutang_pembayaran SET jurnal_id = ?, tanggal = ? WHERE id = ?', [j.id, j.tanggal, pp.id], conn);
      return 'POSTED';
    }
    await query(
      'INSERT INTO piutang_pembayaran (piutang_id, tanggal, jumlah, pembayaran_id, jurnal_id, referensi) VALUES (?, ?, ?, ?, ?, ?)',
      [piutang.id, j.tanggal, b.jumlah, pembayaranId, j.id, b.no_kwitansi],
      conn,
    );
    await query("UPDATE piutang SET terbayar = terbayar + ?, status = IF(nominal <= terbayar + dihapus, 'LUNAS', 'TERBUKA') WHERE id = ?", [b.jumlah, piutang.id], conn);
    return 'POSTED';
  });
}

export async function postPembayaranBatal(pembayaranId) {
  return runPosting('PEMBAYARAN_BATAL', 'pembayaran', pembayaranId, async (conn) => {
    const j = await findActive(conn, 'PEMBAYARAN', 'pembayaran', pembayaranId);
    if (j) await reverseJurnal(conn, j.id, { alasan: 'Pembayaran kasir dibatalkan' });
    // Kartu piutang dipulihkan walau jurnalnya sudah dibalik manual lebih dulu.
    const pp = await queryOne('SELECT * FROM piutang_pembayaran WHERE pembayaran_id = ? AND batal = 0 FOR UPDATE', [pembayaranId], conn);
    if (pp) {
      await query('UPDATE piutang_pembayaran SET batal = 1 WHERE id = ?', [pp.id], conn);
      await query("UPDATE piutang SET terbayar = terbayar - ?, status = 'TERBUKA' WHERE id = ?", [pp.jumlah, pp.piutang_id], conn);
    }
    return j || pp ? 'POSTED' : 'KOSONG'; // KOSONG: belum pernah dijurnal
  });
}

// =============================================================================
// HPP OBAT saat diserahkan
// =============================================================================
export async function postHppResep(resepId) {
  return runPosting('HPP_RESEP', 'resep', resepId, async (conn) => {
    const r = await queryOne('SELECT id, no_resep, status, waktu_serah, depo_id FROM resep WHERE id = ?', [resepId], conn);
    if (!r) throw new AppError(404, 'NOT_FOUND', `Resep #${resepId} tidak ditemukan`);
    if (r.status !== 'DISERAHKAN') return 'KOSONG';
    // Biaya = qty keluar × harga beli batch. Retur TIDAK dihitung di sini —
    // setiap retur dijurnal tersendiri oleh postHppRetur() (jurnal pembalik),
    // sehingga urutan posting apa pun tidak menyebabkan HPP terhitung dobel.
    const rows = await query(
      `SELECT b.jenis, SUM(-m.qty * COALESCE(s.harga_beli, b.harga_beli)) AS biaya
         FROM stok_mutasi m
         JOIN resep_item ri ON ri.id = m.ref_id AND ri.resep_id = ?
         JOIN barang b ON b.id = m.barang_id
         LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
        WHERE m.ref_tipe = 'RESEP_ITEM' AND m.jenis = 'KELUAR'
        GROUP BY b.jenis`,
      [resepId],
      conn,
    );
    const lines = [];
    for (const row of rows) {
      const biaya = Math.round(Number(row.biaya) * 100) / 100;
      if (!biaya) continue;
      lines.push(dr(await resolveAkun(conn, [`HPP.${row.jenis}`, 'HPP.OBAT'], r.depo_id), biaya, { unitId: r.depo_id }));
      lines.push(cr(await resolveAkun(conn, [`PERSEDIAAN.${row.jenis}`, 'PERSEDIAAN.OBAT'], r.depo_id), biaya, { unitId: r.depo_id }));
    }
    if (!lines.length) return 'KOSONG';
    await createJurnal(conn, {
      tanggal: tgl(r.waktu_serah),
      jenis: 'OTOMATIS',
      sumber: 'HPP_RESEP',
      refTipe: 'resep',
      refId: resepId,
      keterangan: `HPP resep ${r.no_resep}`,
      lines,
      fallbackPeriodeBuka: true,
    });
    return 'POSTED';
  });
}

// =============================================================================
// RETUR OBAT DARI PASIEN → pembalik HPP: Dr Persediaan / Cr HPP
// Satu jurnal per pemanggilan retur, dikunci ke id mutasi RETUR terbesar saat itu
// (idempoten), mencakup semua mutasi RETUR resep ini yang belum pernah dijurnal.
// =============================================================================
export async function postHppRetur(resepId) {
  const last = await queryOne(
    `SELECT MAX(m.id) AS id FROM stok_mutasi m JOIN resep_item ri ON ri.id = m.ref_id AND ri.resep_id = ?
      WHERE m.ref_tipe = 'RESEP_ITEM' AND m.jenis = 'RETUR'`,
    [resepId],
  );
  if (!last?.id) return 'KOSONG';
  return runPosting('HPP_RETUR', 'stok_mutasi', last.id, async (conn) => {
    const r = await queryOne('SELECT id, no_resep, depo_id FROM resep WHERE id = ?', [resepId], conn);
    if (!r) throw new AppError(404, 'NOT_FOUND', `Resep #${resepId} tidak ditemukan`);
    // Batas bawah = mutasi RETUR terakhir yang SUDAH dijurnal untuk resep ini.
    const done = await queryOne(
      `SELECT MAX(j.ref_id) AS id FROM jurnal j
        WHERE j.sumber = 'HPP_RETUR' AND j.ref_tipe = 'stok_mutasi'
          AND j.ref_id IN (SELECT m.id FROM stok_mutasi m JOIN resep_item ri ON ri.id = m.ref_id AND ri.resep_id = ?
                            WHERE m.ref_tipe = 'RESEP_ITEM' AND m.jenis = 'RETUR')`,
      [resepId],
      conn,
    );
    const rows = await query(
      `SELECT b.jenis, SUM(m.qty * COALESCE(s.harga_beli, b.harga_beli)) AS biaya
         FROM stok_mutasi m
         JOIN resep_item ri ON ri.id = m.ref_id AND ri.resep_id = ?
         JOIN barang b ON b.id = m.barang_id
         LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
        WHERE m.ref_tipe = 'RESEP_ITEM' AND m.jenis = 'RETUR' AND m.id > ? AND m.id <= ?
        GROUP BY b.jenis`,
      [resepId, done?.id ?? 0, last.id],
      conn,
    );
    const lines = [];
    for (const row of rows) {
      const biaya = Math.round(Number(row.biaya) * 100) / 100;
      if (!biaya) continue;
      lines.push(dr(await resolveAkun(conn, [`PERSEDIAAN.${row.jenis}`, 'PERSEDIAAN.OBAT'], r.depo_id), biaya, { unitId: r.depo_id }));
      lines.push(cr(await resolveAkun(conn, [`HPP.${row.jenis}`, 'HPP.OBAT'], r.depo_id), biaya, { unitId: r.depo_id }));
    }
    if (!lines.length) return 'KOSONG';
    await createJurnal(conn, {
      tanggal: tgl(), // hari ini (tanggal retur)
      jenis: 'OTOMATIS',
      sumber: 'HPP_RETUR',
      refTipe: 'stok_mutasi',
      refId: last.id,
      keterangan: `Retur obat resep ${r.no_resep} (pembalik HPP)`,
      lines,
      fallbackPeriodeBuka: true,
    });
    return 'POSTED';
  });
}

// =============================================================================
// PENERIMAAN BARANG FARMASI → persediaan & hutang
// =============================================================================
export async function postPenerimaanFarmasi(penerimaanId) {
  return runPosting('PENERIMAAN_FARMASI', 'penerimaan_barang', penerimaanId, async (conn) => {
    const p = await queryOne('SELECT * FROM penerimaan_barang WHERE id = ?', [penerimaanId], conn);
    if (!p) throw new AppError(404, 'NOT_FOUND', `Penerimaan #${penerimaanId} tidak ditemukan`);
    const rows = await query(
      `SELECT b.jenis, SUM(i.subtotal) AS nilai FROM penerimaan_barang_item i JOIN barang b ON b.id = i.barang_id
        WHERE i.penerimaan_id = ? GROUP BY b.jenis`,
      [penerimaanId],
      conn,
    );
    const total = rows.reduce((a, r) => a + toSen(r.nilai), 0);
    if (!total) return 'KOSONG';
    const hutangAkun = await resolveAkun(conn, ['HUTANG.SUPPLIER'], p.depo_id);
    const lines = [];
    for (const r of rows) lines.push(dr(await resolveAkun(conn, [`PERSEDIAAN.${r.jenis}`, 'PERSEDIAAN.OBAT'], p.depo_id), r.nilai, { unitId: p.depo_id }));
    lines.push(cr(hutangAkun, fromSen(total), { keterangan: p.supplier ?? 'Pemasok' }));
    const j = await createJurnal(conn, {
      tanggal: tgl(p.tanggal),
      jenis: 'OTOMATIS',
      sumber: 'PENERIMAAN_FARMASI',
      refTipe: 'penerimaan_barang',
      refId: penerimaanId,
      keterangan: `Penerimaan ${p.no_penerimaan}${p.no_faktur ? ` faktur ${p.no_faktur}` : ''} — ${p.supplier ?? 'pemasok'}`,
      lines,
      fallbackPeriodeBuka: true,
    });
    await buatHutang(conn, { sumber: 'FARMASI', refTipe: 'penerimaan_barang', refId: penerimaanId, pemasok: p.supplier || 'Pemasok (tanpa nama)', noFaktur: p.no_faktur, tanggal: j.tanggal, nominal: fromSen(total), akunId: hutangAkun });
    return 'POSTED';
  });
}

/** Kartu hutang (idempoten per referensi). */
export async function buatHutang(conn, h) {
  const termin = await getPengaturanAkt('termin', conn);
  const no = await nextDailyNo(conn, 'HT', new Date(`${h.tanggal}T00:00:00`));
  await query(
    `INSERT INTO hutang (no_hutang, sumber, ref_tipe, ref_id, pemasok, no_faktur, tanggal, jatuh_tempo, nominal, akun_id, keterangan)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE nominal = VALUES(nominal), pemasok = VALUES(pemasok)`,
    [no, h.sumber, h.refTipe ?? null, h.refId ?? null, h.pemasok.slice(0, 150), h.noFaktur ?? null, h.tanggal, h.jatuhTempo ?? addDays(h.tanggal, termin.hutang_pemasok_hari), h.nominal, h.akunId, h.keterangan ?? null],
    conn,
  );
}

// =============================================================================
// STATUS KLAIM BPJS (dari modul klaim/BPJS)
// payload: { klaimId, status, nominal?, tagihanId?, kunjunganId?, tanggal? }
// =============================================================================
const KLAIM_AKUN = {
  DIAJUKAN: 'PIUTANG.BPJS.DIAJUKAN',
  TERKIRIM: 'PIUTANG.BPJS.DIAJUKAN',
  FINAL: 'PIUTANG.BPJS.DIAJUKAN',
  LAYAK: 'PIUTANG.BPJS.DIAJUKAN',
  PENDING: 'PIUTANG.BPJS.PENDING',
  DISPUTE: 'PIUTANG.BPJS.DISPUTE',
};
const KLAIM_STATUS_PIUTANG = { DIAJUKAN: 'DIAJUKAN', TERKIRIM: 'DIAJUKAN', FINAL: 'DIAJUKAN', LAYAK: 'DIAJUKAN', PENDING: 'PENDING', DISPUTE: 'DISPUTE' };

async function tableExists(conn, name) {
  const r = await queryOne('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [name], conn);
  return r.n > 0;
}
async function columnsOf(conn, name) {
  return (await query('SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?', [name], conn)).map((r) => r.c ?? r.C ?? r.COLUMN_NAME);
}

/** Temukan tagihan dari payload klaim (langsung, lewat kunjungan, atau tabel klaim modul BPJS). */
async function tagihanDariKlaim(conn, p) {
  if (p.tagihanId) return Number(p.tagihanId);
  let kunjunganId = p.kunjunganId ? Number(p.kunjunganId) : null;
  if (!kunjunganId) {
    for (const tb of ['klaim_jkn', 'klaim']) {
      if (!(await tableExists(conn, tb))) continue;
      const cols = await columnsOf(conn, tb);
      if (cols.includes('tagihan_id')) {
        const r = await queryOne(`SELECT tagihan_id FROM ${tb} WHERE id = ?`, [p.klaimId], conn);
        if (r?.tagihan_id) return r.tagihan_id;
      }
      if (cols.includes('kunjungan_id')) {
        const r = await queryOne(`SELECT kunjungan_id FROM ${tb} WHERE id = ?`, [p.klaimId], conn);
        if (r?.kunjungan_id) kunjunganId = r.kunjungan_id;
      }
      if (kunjunganId) break;
    }
  }
  if (!kunjunganId) return null;
  return (await queryOne('SELECT id FROM tagihan WHERE kunjungan_id = ?', [kunjunganId], conn))?.id ?? null;
}

export async function postKlaimStatus(payload) {
  const status = String(payload?.status ?? '').toUpperCase();
  const klaimId = Number(payload?.klaimId);
  if (!Number.isSafeInteger(klaimId) || !status) return 'KOSONG';
  // Status tanpa efek akuntansi (KODING, SIAP, GROUPED, …) tidak perlu piutang — sebelumnya tiap
  // perubahan status ini dicatat sebagai "posting gagal" bila tagihan belum final (antrean penuh derau).
  if (!KLAIM_AKUN[status] && status !== 'DIBAYAR' && status !== 'TIDAK_LAYAK') return 'KOSONG';

  // Pastikan jurnal tagihan sudah ada (piutang BPJS terbentuk) sebelum diproses.
  const tagihanId0 = await transaction((conn) => tagihanDariKlaim(conn, payload));
  if (tagihanId0) await postTagihanFinal(tagihanId0);

  return runPosting(`KLAIM_${status}`.slice(0, 40), 'klaim', klaimId, async (conn) => {
    if (status === 'DIBAYAR') {
      // Event basi (pelunasan sudah dibatalkan → klaim kembali LAYAK) atau klaim yang dilunasi lewat
      // Penerimaan Klaim BPJS (cicilan; jurnal kas & selisih sudah dibuat di sana) → jangan dijurnal lagi.
      const kl = await queryOne('SELECT status FROM klaim WHERE id = ?', [klaimId], conn);
      if (kl && kl.status !== 'DIBAYAR') return 'SKIP';
      const cicil = await queryOne('SELECT COUNT(*) AS n FROM klaim_penerimaan_rinci WHERE klaim_id = ? AND batal = 0', [klaimId], conn);
      if (Number(cicil.n)) return 'SKIP';
    }
    const tagihanId = tagihanId0 ?? (await tagihanDariKlaim(conn, payload));
    if (!tagihanId) throw new AppError(422, 'KLAIM_TANPA_TAGIHAN', `Klaim #${klaimId}: tagihan terkait tidak ditemukan`);
    // Multi-penjamin: piutang klaim = porsi penjamin utama tagihan (BPJS); satu penjamin → satu-satunya baris.
    const pt = await queryOne(
      "SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN' ORDER BY penjamin_id <=> (SELECT penjamin_id FROM tagihan WHERE id = ?) DESC, id LIMIT 1 FOR UPDATE",
      [tagihanId, tagihanId],
      conn,
    );
    if (!pt) throw new AppError(409, 'PIUTANG_BELUM_ADA', `Klaim #${klaimId}: piutang penjamin belum terbentuk`);
    if (pt.status !== 'TERBUKA') return 'SKIP';
    const sisa = toSen(pt.nominal) - toSen(pt.terbayar) - toSen(pt.dihapus);
    const tanggal = tgl(payload.tanggal);
    const ket = `Klaim JKN #${klaimId} (${status})`;

    if (KLAIM_AKUN[status]) {
      // Reklasifikasi piutang ke akun sesuai status klaim. Idempoten: bila akun sudah sesuai → lewati.
      const target = await resolveAkun(conn, [KLAIM_AKUN[status], 'PIUTANG.BPJS']);
      await query('UPDATE piutang SET status_klaim = ?, klaim_ref = ? WHERE id = ?', [KLAIM_STATUS_PIUTANG[status], String(klaimId), pt.id], conn);
      if (target === pt.akun_id || sisa <= 0) return 'SKIP';
      const n = (await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'KLAIM' AND ref_id = ? AND ref_tipe LIKE ?", [klaimId, `klaim:${status}%`], conn)).n;
      await createJurnal(conn, {
        tanggal,
        jenis: 'OTOMATIS',
        sumber: 'KLAIM',
        refTipe: `klaim:${status}${n ? `#${n + 1}` : ''}`,
        refId: klaimId,
        keterangan: `Reklasifikasi piutang BPJS — ${ket}`,
        lines: [dr(target, fromSen(sisa), { penjaminId: pt.penjamin_id }), cr(pt.akun_id, fromSen(sisa), { penjaminId: pt.penjamin_id })],
        fallbackPeriodeBuka: true,
      });
      await query('UPDATE piutang SET akun_id = ? WHERE id = ?', [target, pt.id], conn);
      return 'POSTED';
    }

    if (status === 'DIBAYAR' || status === 'TIDAK_LAYAK') {
      const dibayar = status === 'DIBAYAR' ? toSen(payload.nominal ?? 0) : 0;
      if (status === 'DIBAYAR' && dibayar <= 0) throw new AppError(422, 'NOMINAL_KOSONG', `Klaim #${klaimId} DIBAYAR tanpa nominal`);
      const selisih = sisa - dibayar; // positif = dibayar kurang dari tagihan RS
      const lines = [cr(pt.akun_id, fromSen(sisa), { penjaminId: pt.penjamin_id })];
      if (dibayar) lines.push(dr(await resolveAkun(conn, ['KAS.KLAIM_BPJS', 'KAS.TRANSFER']), fromSen(dibayar)));
      if (selisih) lines.push(dr(await resolveAkun(conn, ['SELISIH_KLAIM']), fromSen(selisih), { penjaminId: pt.penjamin_id, keterangan: 'Selisih tarif RS vs tarif klaim' }));
      const jb = await createJurnal(conn, {
        tanggal,
        jenis: 'OTOMATIS',
        sumber: 'KLAIM',
        refTipe: `klaim:${status}`,
        refId: klaimId,
        keterangan: status === 'DIBAYAR' ? `Pelunasan ${ket}` : `Klaim tidak layak — ${ket}`,
        lines,
        fallbackPeriodeBuka: true,
      });
      const bayarPiutang = Math.min(dibayar, sisa);
      await query(
        `UPDATE piutang SET terbayar = terbayar + ?, dihapus = dihapus + ?, status = 'LUNAS', status_klaim = ?, klaim_ref = ? WHERE id = ?`,
        [fromSen(bayarPiutang), fromSen(sisa - bayarPiutang), status, String(klaimId), pt.id],
        conn,
      );
      // Kartu piutang: pembayaran BPJS ikut tercatat agar laporan umur piutang per tanggal tidak lagi menghitungnya.
      if (bayarPiutang > 0) {
        await query('INSERT INTO piutang_pembayaran (piutang_id, tanggal, jumlah, jurnal_id, referensi) VALUES (?, ?, ?, ?, ?)', [pt.id, jb.tanggal ?? tanggal, fromSen(bayarPiutang), jb.id, `Klaim JKN #${klaimId}`], conn);
      }
      return 'POSTED';
    }
    return 'KOSONG';
  }, payload);
}

// =============================================================================
// PENERIMAAN LOGISTIK (modul logistik) — dibaca secara defensif
// payload: { penerimaanId, total?, pemasok?, no_faktur?, tanggal?, jenis_persediaan? }
// =============================================================================
/**
 * Baris PERSEDIAAN untuk jurnal logistik. Modul logistik mengirim `rincian: [{ jenis, nilai }]`
 * (nilai per jenis barang, termasuk PPN) agar obat/BMHP/alkes yang dibeli lewat PO masuk ke akun
 * persediaannya masing-masing (sama dengan akun yang dikredit HPP resep), bukan semua ke NON_MEDIS.
 * Tanpa rincian / rincian tidak cocok dengan total → satu baris (perilaku lama).
 */
async function barisPersediaanLogistik(conn, payload, total, unitId, sisi) {
  const rincian = Array.isArray(payload.rincian) ? payload.rincian.filter((r) => r && toSen(r.nilai)) : [];
  if (!rincian.length || rincian.reduce((a, r) => a + toSen(r.nilai), 0) !== toSen(total)) {
    const akun = await resolveAkun(conn, [`PERSEDIAAN.${payload.jenis_persediaan ?? 'NON_MEDIS'}`, 'PERSEDIAAN.NON_MEDIS'], unitId ?? 0);
    return [sisi(akun, fromSen(toSen(total)), { unitId })];
  }
  const out = [];
  for (const r of rincian) out.push(sisi(await resolveAkun(conn, [`PERSEDIAAN.${r.jenis}`, 'PERSEDIAAN.NON_MEDIS'], unitId ?? 0), fromSen(toSen(r.nilai)), { unitId }));
  return out;
}

export async function postPenerimaanLogistik(payload) {
  const id = Number(payload?.penerimaanId);
  if (!Number.isSafeInteger(id)) return 'KOSONG';
  return runPosting('PENERIMAAN_LOGISTIK', 'logistik_penerimaan', id, async (conn) => {
    // Kontrak modul logistik: { penerimaanId, noPenerimaan, pemasokNama, gudangId, tanggal, noFaktur, dpp, ppn, total, jatuh_tempo }.
    // Nilai persediaan = total TERMASUK PPN (PPN masukan jasa kesehatan umumnya tidak dapat dikreditkan).
    let { total, tanggal } = payload;
    let pemasok = payload.pemasokNama ?? payload.pemasok ?? null;
    let noFaktur = payload.noFaktur ?? payload.no_faktur ?? null;
    const unitId = payload.gudangId ?? null;
    if (total == null) {
      for (const tb of ['logistik_penerimaan', 'penerimaan_logistik', 'penerimaan_umum']) {
        if (!(await tableExists(conn, tb))) continue;
        const cols = await columnsOf(conn, tb);
        const totalCol = ['total', 'nilai', 'nominal', 'grand_total'].find((c) => cols.includes(c));
        if (!totalCol) continue;
        const row = await queryOne(`SELECT * FROM ${tb} WHERE id = ?`, [id], conn);
        if (!row) continue;
        total = row[totalCol];
        tanggal = tanggal ?? row.tanggal ?? row.tanggal_terima ?? row.created_at;
        noFaktur = noFaktur ?? row.no_faktur ?? null;
        pemasok = pemasok ?? row.pemasok_nama ?? row.nama_pemasok ?? row.supplier ?? null;
        if (!pemasok && row.pemasok_id && (await tableExists(conn, 'pemasok'))) pemasok = (await queryOne('SELECT nama FROM pemasok WHERE id = ?', [row.pemasok_id], conn))?.nama;
        break;
      }
    }
    if (total == null) throw new AppError(422, 'DATA_TIDAK_ADA', `Penerimaan logistik #${id}: nilai tidak ditemukan`);
    if (!toSen(total)) return 'KOSONG';
    // PPN dikreditkan (pengaturan pembelian.ppn_masukan_dikreditkan saat diterima) → Dr PPN Masukan, persediaan = DPP.
    const ppnMasukan = toSen(payload.ppnMasukan ?? 0);
    const persediaan = await barisPersediaanLogistik(conn, payload, fromSen(toSen(total) - ppnMasukan), unitId, dr);
    if (ppnMasukan) persediaan.push(dr(await resolveAkun(conn, ['PAJAK.PPN_MASUKAN']), fromSen(ppnMasukan), { keterangan: `PPN masukan${noFaktur ? ` faktur ${noFaktur}` : ''}` }));
    const hutangAkun = await resolveAkun(conn, ['HUTANG.SUPPLIER.LOGISTIK', 'HUTANG.SUPPLIER']);
    const j = await createJurnal(conn, {
      tanggal: tgl(tanggal),
      jenis: 'OTOMATIS',
      sumber: 'PENERIMAAN_LOGISTIK',
      refTipe: 'logistik_penerimaan',
      refId: id,
      keterangan: `Penerimaan logistik ${payload.noPenerimaan ?? `#${id}`}${noFaktur ? ` faktur ${noFaktur}` : ''} — ${pemasok ?? 'pemasok'}`,
      lines: [...persediaan, cr(hutangAkun, total, { keterangan: pemasok ?? undefined })],
      fallbackPeriodeBuka: true,
    });
    await buatHutang(conn, { sumber: 'LOGISTIK', refTipe: 'logistik_penerimaan', refId: id, pemasok: pemasok || 'Pemasok (tanpa nama)', noFaktur, tanggal: j.tanggal, jatuhTempo: payload.jatuh_tempo ? tgl(payload.jatuh_tempo) : undefined, nominal: total, akunId: hutangAkun });
    return 'POSTED';
  }, payload);
}

// =============================================================================
// RETUR PEMBELIAN LOGISTIK → nota debit (mengurangi utang & persediaan)
// payload: { returId, noRetur, penerimaanId, pemasokId, gudangId, tanggal, dpp, ppn, total }
// =============================================================================
export async function postReturLogistik(payload) {
  const id = Number(payload?.returId);
  if (!Number.isSafeInteger(id)) return 'KOSONG';
  return runPosting('RETUR_LOGISTIK', 'logistik_retur', id, async (conn) => {
    const total = toSen(payload.total);
    if (!total) return 'KOSONG';
    const unitId = payload.gudangId ?? null;
    const h = payload.penerimaanId ? await queryOne("SELECT * FROM hutang WHERE ref_tipe = 'logistik_penerimaan' AND ref_id = ? FOR UPDATE", [payload.penerimaanId], conn) : null;
    const hutangAkun = h?.akun_id ?? (await resolveAkun(conn, ['HUTANG.SUPPLIER.LOGISTIK', 'HUTANG.SUPPLIER']));
    const ppnMasukan = toSen(payload.ppnMasukan ?? 0);
    const persediaan = await barisPersediaanLogistik(conn, payload, fromSen(total - ppnMasukan), unitId, cr);
    if (ppnMasukan) persediaan.push(cr(await resolveAkun(conn, ['PAJAK.PPN_MASUKAN']), fromSen(ppnMasukan), { keterangan: 'Pengurangan PPN masukan (retur)' }));
    await createJurnal(conn, {
      tanggal: tgl(payload.tanggal),
      jenis: 'OTOMATIS',
      sumber: 'RETUR_LOGISTIK',
      refTipe: 'logistik_retur',
      refId: id,
      keterangan: `Retur pembelian ${payload.noRetur ?? `#${id}`}${h ? ` atas ${h.no_hutang}` : ''}`,
      lines: [dr(hutangAkun, fromSen(total)), ...persediaan],
      fallbackPeriodeBuka: true,
    });
    if (h) {
      // Retur melebihi sisa utang (sudah dibayar) → sisanya menjadi tagihan ke pemasok; dicatat pada keterangan.
      await query(
        `UPDATE hutang SET retur = retur + ?, status = IF(nominal <= terbayar + retur, 'LUNAS', status),
                keterangan = IF(nominal < terbayar + retur, CONCAT(COALESCE(keterangan,''), ' [retur melebihi sisa — tagih ke pemasok]'), keterangan)
          WHERE id = ?`,
        [fromSen(total), h.id],
        conn,
      );
    }
    return 'POSTED';
  }, payload);
}

// =============================================================================
// PENGGAJIAN (modul SDM)
// payload: { periodeId, tanggal?, total_bruto, neto, potongan:{ pph21, bpjs_kes, bpjs_tk, lain },
//            iuran_perusahaan?:{ bpjs_kes, bpjs_tk } }
// =============================================================================
export async function postGaji(payload) {
  const id = Number(payload?.periodeId);
  if (!Number.isSafeInteger(id)) return 'KOSONG';
  return runPosting('GAJI', 'gaji_periode', id, async (conn) => {
    const pot = payload.potongan ?? {};
    const iur = payload.iuran_perusahaan ?? {};
    const bruto = toSen(payload.total_bruto);
    const neto = toSen(payload.neto);
    const sumPot = toSen(pot.pph21) + toSen(pot.bpjs_kes) + toSen(pot.bpjs_tk) + toSen(pot.lain);
    if (!bruto) throw new AppError(422, 'DATA_TIDAK_ADA', `Gaji periode #${id}: total bruto kosong`);
    if (bruto !== neto + sumPot) throw new AppError(422, 'TIDAK_SEIMBANG', `Gaji periode #${id}: bruto (${fromSen(bruto)}) ≠ neto + potongan (${fromSen(neto + sumPot)})`);
    const iurKes = toSen(iur.bpjs_kes);
    const iurTk = toSen(iur.bpjs_tk);
    const L = async (k) => resolveAkun(conn, [k]);
    const lines = [
      dr(await L('GAJI.BEBAN'), fromSen(bruto)),
      dr(await L('GAJI.BEBAN_IURAN'), fromSen(iurKes + iurTk)),
      cr(await L('GAJI.HUTANG'), fromSen(neto)),
      cr(await L('GAJI.PPH21'), pot.pph21 ?? 0),
      cr(await L('GAJI.BPJS_KES'), fromSen(toSen(pot.bpjs_kes) + iurKes)),
      cr(await L('GAJI.BPJS_TK'), fromSen(toSen(pot.bpjs_tk) + iurTk)),
      cr(await L('GAJI.POTONGAN_LAIN'), pot.lain ?? 0),
    ];
    await createJurnal(conn, {
      tanggal: tgl(payload.tanggal),
      jenis: 'OTOMATIS',
      sumber: 'GAJI',
      refTipe: 'gaji_periode',
      refId: id,
      keterangan: `Beban gaji periode #${id}${payload.label ? ` (${payload.label})` : ''}`,
      lines,
      fallbackPeriodeBuka: true,
    });
    return 'POSTED';
  }, payload);
}

// =============================================================================
// POSTING ULANG / REKONSILIASI SUMBER
// =============================================================================

/** Sumber transaksi dalam rentang tanggal yang belum punya jurnal aktif. */
export async function belumDijurnal(dari, sampai) {
  const [tagihan, pembayaran, batal, resep, penerimaan] = await Promise.all([
    query(
      `SELECT t.id, t.no_tagihan AS nomor, DATE(t.difinalkan_at) AS tanggal, t.total AS nilai FROM tagihan t
        WHERE t.status IN ('FINAL','LUNAS') AND t.total > 0 AND DATE(t.difinalkan_at) BETWEEN ? AND ?
          AND NOT EXISTS (SELECT 1 FROM jurnal j WHERE j.sumber = 'TAGIHAN_FINAL' AND j.ref_tipe = 'tagihan' AND j.ref_id = t.id AND j.status = 'POSTED')
        LIMIT 500`,
      [dari, sampai],
    ),
    query(
      `SELECT b.id, b.no_kwitansi AS nomor, DATE(b.waktu) AS tanggal, b.jumlah AS nilai FROM pembayaran b
        WHERE b.dibatalkan_at IS NULL AND DATE(b.waktu) BETWEEN ? AND ?
          AND NOT EXISTS (SELECT 1 FROM jurnal j WHERE j.sumber = 'PEMBAYARAN' AND j.ref_tipe = 'pembayaran' AND j.ref_id = b.id AND j.status = 'POSTED')
        LIMIT 500`,
      [dari, sampai],
    ),
    query(
      `SELECT b.id, b.no_kwitansi AS nomor, DATE(b.dibatalkan_at) AS tanggal, b.jumlah AS nilai FROM pembayaran b
        WHERE b.dibatalkan_at IS NOT NULL AND DATE(b.dibatalkan_at) BETWEEN ? AND ?
          AND EXISTS (SELECT 1 FROM jurnal j WHERE j.sumber = 'PEMBAYARAN' AND j.ref_tipe = 'pembayaran' AND j.ref_id = b.id AND j.status = 'POSTED')
        LIMIT 500`,
      [dari, sampai],
    ),
    query(
      `SELECT r.id, r.no_resep AS nomor, DATE(r.waktu_serah) AS tanggal, NULL AS nilai FROM resep r
        WHERE r.status = 'DISERAHKAN' AND DATE(r.waktu_serah) BETWEEN ? AND ?
          AND NOT EXISTS (SELECT 1 FROM jurnal j WHERE j.sumber = 'HPP_RESEP' AND j.ref_tipe = 'resep' AND j.ref_id = r.id AND j.status = 'POSTED')
        LIMIT 500`,
      [dari, sampai],
    ),
    query(
      `SELECT p.id, p.no_penerimaan AS nomor, p.tanggal, p.total AS nilai FROM penerimaan_barang p
        WHERE p.tanggal BETWEEN ? AND ? AND p.total > 0
          AND NOT EXISTS (SELECT 1 FROM jurnal j WHERE j.sumber = 'PENERIMAAN_FARMASI' AND j.ref_tipe = 'penerimaan_barang' AND j.ref_id = p.id AND j.status = 'POSTED')
        LIMIT 500`,
      [dari, sampai],
    ),
  ]);
  // Kartu stok (pemakaian/pemusnahan/opname/transfer) yang belum dijurnal — ringkas per tanggal & kategori.
  const stok = (await stokBelumDijurnal(dari, sampai)).map((g) => ({ id: Math.min(...g.ids), nomor: `${g.kategori} (${g.ids.length} baris)`, tanggal: g.tanggal, nilai: null }));
  const invoice_bayar = await invoiceBayarBelumDijurnal(dari, sampai);
  // Pengembalian biaya obat JKN (paket F1) yang sudah DIBAYAR kasir tetapi belum dijurnal.
  const penggantian_obat = await query(
    `SELECT k.id, k.bayar_no_bukti AS nomor, DATE(k.bayar_at) AS tanggal, k.nominal_disetujui AS nilai FROM resep_kekosongan k
      WHERE k.penggantian_status = 'DIBAYAR' AND k.nominal_disetujui > 0 AND DATE(k.bayar_at) BETWEEN ? AND ?
        AND NOT EXISTS (SELECT 1 FROM jurnal j WHERE j.sumber = 'PENGGANTIAN_OBAT' AND j.ref_tipe = 'resep_kekosongan' AND j.ref_id = k.id AND j.status = 'POSTED')
      LIMIT 500`,
    [dari, sampai],
  );
  return { tagihan, pembayaran, pembayaran_batal: batal, resep, penerimaan, stok, invoice_bayar, penggantian_obat };
}

/** Posting ulang semua sumber yang belum dijurnal (urutan aman: tagihan → bayar → batal → HPP → penerimaan). */
export async function postingUlang(dari, sampai) {
  const b = await belumDijurnal(dari, sampai);
  const hasil = { POSTED: 0, SKIP: 0, GAGAL: 0, KOSONG: 0 };
  const run = async (list, fn) => {
    for (const row of list) hasil[(await fn(row.id)) ?? 'POSTED'] += 1;
  };
  await run(b.tagihan, postTagihanFinal);
  await run(b.pembayaran, postPembayaran);
  await run(b.pembayaran_batal, postPembayaranBatal);
  await run(b.resep, postHppResep);
  await run(b.penerimaan, postPenerimaanFarmasi);
  await run(b.invoice_bayar, postInvoiceBayar);
  await run(b.penggantian_obat, postPenggantianObat);
  const st = await postingUlangStok(dari, sampai);
  for (const [k, v] of Object.entries(st)) hasil[k] = (hasil[k] ?? 0) + v;
  return hasil;
}

/** Ulangi satu entri gagal berdasarkan sumbernya. */
export async function ulangGagal(row) {
  const p = row.payload ?? {};
  switch (row.sumber) {
    case 'TAGIHAN_FINAL':
      return postTagihanFinal(row.ref_id);
    case 'PEMBAYARAN':
      return postPembayaran(row.ref_id);
    case 'PEMBAYARAN_BATAL':
      return postPembayaranBatal(row.ref_id);
    case 'HPP_RESEP':
      return postHppResep(row.ref_id);
    case 'PENERIMAAN_FARMASI':
      return postPenerimaanFarmasi(row.ref_id);
    case 'PENERIMAAN_LOGISTIK':
      return postPenerimaanLogistik({ ...p, penerimaanId: row.ref_id });
    case 'RETUR_LOGISTIK':
      return postReturLogistik({ ...p, returId: row.ref_id });
    case 'GAJI':
      return postGaji({ ...p, periodeId: row.ref_id });
    default:
      if (row.sumber.startsWith('KLAIM_')) return postKlaimStatus({ ...p, klaimId: row.ref_id, status: row.sumber.slice(6) });
      if (row.sumber.startsWith('STOK_')) return Object.values(await postStokMutasi({ mutasiIds: p.mutasiIds ?? [row.ref_id] }))[0] ?? 'KOSONG';
      if (row.sumber === 'INVOICE_BAYAR') return postInvoiceBayar(row.ref_id);
      if (row.sumber.startsWith('DEPOSIT_')) return postDepositUlang(row.sumber, row.ref_id);
      if (row.sumber === 'PENGGANTIAN_OBAT') return postPenggantianObat(row.ref_id);
      if (row.sumber === 'EMETERAI') return postBiayaMeterai(row.ref_id);
      return 'KOSONG';
  }
}
