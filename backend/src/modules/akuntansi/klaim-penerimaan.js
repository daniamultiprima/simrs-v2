/**
 * PENERIMAAN KLAIM BPJS — cicilan per klaim, uang muka klaim (UMK), denda keterlambatan (migrasi 829).
 *
 *   GET  /akuntansi/klaim-penerimaan                 daftar bukti (jenis, status, dari, sampai, q) + saldo UMK
 *   GET  /akuntansi/klaim-penerimaan/kandidat        klaim LAYAK yang belum lunas (q, ba_id) — sisa per klaim
 *   GET  /akuntansi/klaim-penerimaan/ba-options      BA kelengkapan berkas + estimasi & denda diterima (q)
 *   GET  /akuntansi/klaim-penerimaan/:id             detail: rincian klaim, denda, potongan / pemakaian UMK
 *   POST /akuntansi/klaim-penerimaan                 catat penerimaan (PELUNASAN / UANG_MUKA) — satu jurnal
 *   POST /akuntansi/klaim-penerimaan/:id/batal       batalkan (jurnal dibalik, kartu piutang & status klaim pulih)
 *
 * Jurnal PELUNASAN (sumber PENERIMAAN_KLAIM):
 *   Dr kas-bank (uang masuk) · Dr Uang Muka Klaim BPJS (UMK dipotongkan, FIFO) · Dr Selisih Klaim (kurang bayar)
 *   Cr piutang klaim (per akun piutang) · Cr Pendapatan denda klaim · Cr Selisih Klaim (lebih bayar)
 * Aturan:
 *   - hanya klaim LAYAK; total cicilan ≤ nominal disetujui (atau tarif klaim); tanggal ≥ tanggal verifikasi;
 *   - cicilan (bukan pelunasan akhir) harus < sisa piutang; pelunasan akhir (ditandai, atau cicilan mencapai
 *     nominal disetujui) menghapus sisa piutang ke SELISIH_KLAIM, piutang LUNAS, status klaim → DIBAYAR
 *     (event klaim.status → posting KLAIM_DIBAYAR melewati klaim ini, lihat posting.js);
 *   - uang masuk = Σ cicilan + Σ denda − potongan UMK (dicocokkan dengan nominal transfer yang diketik).
 * Pembatalan hanya untuk penerimaan TERAKHIR tiap klaim (cicilan sesudahnya dihitung dari sisa yang ada) dan UMK
 * yang belum dipotongkan.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { nextDailyNo } from '../../core/numbering.js';
import { formatDate } from '../../utils/date.js';
import { assertPeriodeBuka, createJurnal, cr, dr, resolveAkun, reverseJurnal } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { postTagihanFinal } from './posting.js';
import { ubahStatus } from '../klaim/klaim.service.js';
import { daftarBa } from '../klaim/denda.js';

export const klaimPenerimaanRouter = Router();

const rupiah = (sen) => `Rp ${fromSen(sen).toLocaleString('id-ID')}`;
const tgl = (v) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v ?? '').slice(0, 10));
const tanggalDari = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00`);
/** Baris kunci klaim untuk pesan galat. */
const namaKlaim = (k) => (k.no_sep ? `SEP ${k.no_sep}` : `klaim #${k.id}`);

/** Piutang porsi penjamin (BPJS) sebuah tagihan — sama dengan posting KLAIM_* (posting.js). */
async function piutangKlaim(conn, tagihanId, { kunci = false } = {}) {
  return queryOne(
    `SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN'
      ORDER BY penjamin_id <=> (SELECT penjamin_id FROM tagihan WHERE id = ?) DESC, id LIMIT 1${kunci ? ' FOR UPDATE' : ''}`,
    [tagihanId, tagihanId],
    conn,
  );
}

/** Σ cicilan aktif per klaim (sen). */
async function cicilanPerKlaim(conn, klaimIds) {
  if (!klaimIds.length) return new Map();
  const rows = await query('SELECT klaim_id, SUM(jumlah) AS n FROM klaim_penerimaan_rinci WHERE klaim_id IN (?) AND batal = 0 GROUP BY klaim_id', [klaimIds], conn);
  return new Map(rows.map((r) => [Number(r.klaim_id), toSen(r.n)]));
}

/** Isi denda diterima BA dari penerimaan aktif (BA tanpa penerimaan aktif → dikosongkan). */
async function sinkronDendaBa(conn, baId) {
  const r = await queryOne(
    `SELECT SUM(kd.jumlah) AS jumlah, MAX(p.tanggal) AS tanggal FROM klaim_penerimaan_denda kd JOIN klaim_penerimaan p ON p.id = kd.penerimaan_id
      WHERE kd.ba_id = ? AND kd.batal = 0`,
    [baId],
    conn,
  );
  await query('UPDATE klaim_ba SET denda_diterima = ?, tgl_denda_diterima = ? WHERE id = ?', [r.jumlah ?? null, r.tanggal ?? null, baId], conn);
}

/**
 * Pastikan piutang klaim sudah terbentuk (jurnal tagihan final) — di LUAR transaksi penerimaan, karena
 * postTagihanFinal membuka transaksinya sendiri.
 */
async function siapkanPiutang(klaimIds) {
  if (!klaimIds.length) return;
  const rows = await query(
    `SELECT kl.id, t.id AS tagihan_id,
            (SELECT COUNT(*) FROM piutang p WHERE p.tagihan_id = t.id AND p.porsi = 'PENJAMIN') AS ada
       FROM klaim kl JOIN tagihan t ON t.kunjungan_id = kl.kunjungan_id WHERE kl.id IN (?)`,
    [klaimIds],
  );
  for (const r of rows) if (!Number(r.ada)) await postTagihanFinal(r.tagihan_id);
}

/**
 * Catat penerimaan klaim BPJS (dalam transaksi).
 * @param {object} b body tervalidasi
 */
export async function catatPenerimaanKlaim(conn, b, userId) {
  const hariIni = formatDate();
  if (b.tanggal > hariIni) throw BadRequest('Tanggal penerimaan tidak boleh melebihi hari ini');
  await assertPeriodeBuka(conn, b.tanggal);
  const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [b.rekening_id], conn);
  if (!rek) throw NotFound('Rekening');
  const nominal = toSen(b.nominal);

  if (b.jenis === 'UANG_MUKA') {
    if (b.items?.length || b.denda?.length || toSen(b.potong_uang_muka ?? 0)) throw BadRequest('Uang muka klaim tidak memuat rincian klaim, denda, atau potongan');
    if (nominal <= 0) throw BadRequest('Nominal uang muka harus > 0');
    const no = await nextDailyNo(conn, 'UMK', tanggalDari(b.tanggal));
    const ins = await query(
      `INSERT INTO klaim_penerimaan (no_bukti, jenis, tanggal, rekening_id, nominal, referensi, keterangan, created_by) VALUES (?, 'UANG_MUKA', ?, ?, ?, ?, ?, ?)`,
      [no, b.tanggal, rek.id, fromSen(nominal), b.referensi ?? null, b.keterangan ?? null, userId],
      conn,
    );
    const akunUmk = await resolveAkun(conn, ['UANG_MUKA.KLAIM_BPJS']);
    const j = await createJurnal(conn, {
      tanggal: b.tanggal,
      jenis: 'UMUM',
      sumber: 'PENERIMAAN_KLAIM',
      refTipe: 'klaim_penerimaan',
      refId: ins.insertId,
      keterangan: b.keterangan || `Uang muka klaim BPJS ${no}${b.referensi ? ` ref ${b.referensi}` : ''}`,
      lines: [dr(rek.akun_id, fromSen(nominal)), cr(akunUmk, fromSen(nominal))],
      userId,
    });
    await query('UPDATE klaim_penerimaan SET jurnal_id = ? WHERE id = ?', [j.id, ins.insertId], conn);
    return { id: ins.insertId, no_bukti: no, jurnal: j, nominal: fromSen(nominal) };
  }

  // ---- PELUNASAN / cicilan -------------------------------------------------------------------------
  const items = b.items ?? [];
  const denda = b.denda ?? [];
  if (!items.length && !denda.length) throw BadRequest('Isi minimal satu klaim atau denda');
  const klaimIds = items.map((i) => Number(i.klaim_id));
  if (new Set(klaimIds).size !== klaimIds.length) throw BadRequest('Satu klaim hanya boleh muncul sekali dalam satu penerimaan');

  const klaims = klaimIds.length
    ? await query(
        `SELECT kl.*, t.id AS tagihan_id FROM klaim kl LEFT JOIN tagihan t ON t.kunjungan_id = kl.kunjungan_id WHERE kl.id IN (?) ORDER BY kl.id FOR UPDATE`,
        [klaimIds],
        conn,
      )
    : [];
  const sudah = await cicilanPerKlaim(conn, klaimIds);
  const rencana = [];
  for (const it of items) {
    const k = klaims.find((x) => Number(x.id) === Number(it.klaim_id));
    if (!k) throw NotFound(`Klaim #${it.klaim_id}`);
    if (k.status !== 'LAYAK') throw Conflict(`${namaKlaim(k)} berstatus ${k.status} — hanya klaim LAYAK (hasil verifikasi) yang dibayar BPJS`);
    if (k.tgl_verifikasi && b.tanggal < tgl(k.tgl_verifikasi)) throw BadRequest(`${namaKlaim(k)}: tanggal penerimaan sebelum tanggal verifikasi (${tgl(k.tgl_verifikasi)})`);
    if (!k.tagihan_id) throw Conflict(`${namaKlaim(k)}: tagihan kunjungan tidak ditemukan`);
    const pt = await piutangKlaim(conn, k.tagihan_id, { kunci: true });
    if (!pt) throw Conflict(`${namaKlaim(k)}: piutang BPJS belum terbentuk (tagihan belum final / jurnal tagihan gagal — cek Posting Gagal)`);
    if (pt.status !== 'TERBUKA') throw Conflict(`${namaKlaim(k)}: piutang sudah ${pt.status}`);
    const batasRaw = k.nominal_disetujui ?? k.tarif_klaim;
    if (batasRaw == null) throw Conflict(`${namaKlaim(k)}: nominal disetujui / tarif klaim belum ada`);
    const batas = toSen(batasRaw);
    const jml = toSen(it.jumlah);
    const lalu = sudah.get(Number(k.id)) ?? 0;
    if (lalu + jml > batas) {
      throw Conflict(`${namaKlaim(k)}: total dibayar ${rupiah(lalu + jml)} melebihi nominal disetujui ${rupiah(batas)}${lalu ? ` (sudah dicicil ${rupiah(lalu)})` : ''}`);
    }
    const sisaPiutang = toSen(pt.nominal) - toSen(pt.terbayar) - toSen(pt.dihapus);
    const lunas = Boolean(it.lunas) || lalu + jml === batas;
    if (!lunas && jml >= sisaPiutang) {
      throw Conflict(`${namaKlaim(k)}: cicilan ${rupiah(jml)} menghabiskan sisa piutang ${rupiah(sisaPiutang)} — tandai sebagai pelunasan akhir`);
    }
    rencana.push({ k, pt, jml, lalu, lunas, sisaPiutang, selisih: lunas ? sisaPiutang - jml : 0 });
  }

  const bas = [];
  for (const d of denda) {
    if (d.ba_id == null) continue;
    const ba = await queryOne('SELECT * FROM klaim_ba WHERE id = ? FOR UPDATE', [d.ba_id], conn);
    if (!ba) throw NotFound(`Berita acara #${d.ba_id}`);
    if (b.tanggal < tgl(ba.tgl_ba)) throw BadRequest(`Denda BA ${ba.no_ba}: tanggal penerimaan sebelum tanggal BA`);
    bas.push(ba);
  }
  const baIds = denda.filter((d) => d.ba_id != null).map((d) => Number(d.ba_id));
  if (new Set(baIds).size !== baIds.length) throw BadRequest('Satu BA hanya boleh muncul sekali dalam satu penerimaan');

  const totalKlaim = rencana.reduce((a, r) => a + r.jml, 0);
  const totalDenda = denda.reduce((a, d) => a + toSen(d.jumlah), 0);
  const potong = toSen(b.potong_uang_muka ?? 0);
  if (potong < 0) throw BadRequest('Potongan uang muka tidak boleh negatif');
  if (potong > totalKlaim) throw BadRequest(`Potongan uang muka ${rupiah(potong)} melebihi total klaim yang dibayar ${rupiah(totalKlaim)}`);
  const masuk = totalKlaim + totalDenda - potong;
  if (masuk !== nominal) {
    throw BadRequest(`Nominal transfer ${rupiah(nominal)} tidak sama dengan Σ klaim ${rupiah(totalKlaim)} + denda ${rupiah(totalDenda)}${potong ? ` − potongan uang muka ${rupiah(potong)}` : ''} = ${rupiah(masuk)}`);
  }

  const no = await nextDailyNo(conn, 'PKB', tanggalDari(b.tanggal));
  const ins = await query(
    `INSERT INTO klaim_penerimaan (no_bukti, jenis, tanggal, rekening_id, nominal, total_klaim, total_denda, potong_uang_muka, referensi, keterangan, created_by)
     VALUES (?, 'PELUNASAN', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [no, b.tanggal, rek.id, fromSen(nominal), fromSen(totalKlaim), fromSen(totalDenda), fromSen(potong), b.referensi ?? null, b.keterangan ?? null, userId],
    conn,
  );
  const penerimaanId = ins.insertId;

  // Potongan UMK: FIFO atas UMK yang diterima s.d. tanggal penerimaan ini.
  const umkPakai = [];
  if (potong) {
    const umk = await query(
      `SELECT * FROM klaim_penerimaan WHERE jenis = 'UANG_MUKA' AND status = 'AKTIF' AND nominal > terpakai AND tanggal <= ? ORDER BY tanggal, id FOR UPDATE`,
      [b.tanggal],
      conn,
    );
    const ada = umk.reduce((a, u) => a + toSen(u.nominal) - toSen(u.terpakai), 0);
    if (ada < potong) throw Conflict(`Saldo uang muka klaim per ${b.tanggal} hanya ${rupiah(ada)} — potongan ${rupiah(potong)} tidak bisa diperhitungkan`);
    let sisa = potong;
    for (const u of umk) {
      if (!sisa) break;
      const pakai = Math.min(sisa, toSen(u.nominal) - toSen(u.terpakai));
      await query('INSERT INTO klaim_penerimaan_umk (penerimaan_id, uang_muka_id, jumlah) VALUES (?, ?, ?)', [penerimaanId, u.id, fromSen(pakai)], conn);
      await query('UPDATE klaim_penerimaan SET terpakai = terpakai + ? WHERE id = ?', [fromSen(pakai), u.id], conn);
      umkPakai.push({ no_bukti: u.no_bukti, jumlah: fromSen(pakai) });
      sisa -= pakai;
    }
  }

  // Susun jurnal: kredit piutang dikelompokkan per akun & penjamin; selisih klaim per arah.
  const lines = [];
  if (nominal) lines.push(dr(rek.akun_id, fromSen(nominal)));
  if (potong) lines.push(dr(await resolveAkun(conn, ['UANG_MUKA.KLAIM_BPJS']), fromSen(potong), { keterangan: `Potongan uang muka klaim (${umkPakai.map((u) => u.no_bukti).join(', ')})` }));
  const kredit = new Map();
  let selisihKurang = 0;
  let selisihLebih = 0;
  const penjaminSelisih = rencana[0]?.pt.penjamin_id ?? null;
  for (const r of rencana) {
    const keluar = r.lunas ? r.sisaPiutang : r.jml;
    const key = `${r.pt.akun_id}:${r.pt.penjamin_id ?? ''}`;
    const g = kredit.get(key) ?? { akun: r.pt.akun_id, penjamin: r.pt.penjamin_id, sen: 0 };
    g.sen += keluar;
    kredit.set(key, g);
    if (r.selisih > 0) selisihKurang += r.selisih;
    if (r.selisih < 0) selisihLebih -= r.selisih;
  }
  if (selisihKurang || selisihLebih) {
    const akunSelisih = await resolveAkun(conn, ['SELISIH_KLAIM']);
    if (selisihKurang) lines.push(dr(akunSelisih, fromSen(selisihKurang), { penjaminId: penjaminSelisih, keterangan: 'Selisih tarif RS vs klaim dibayar (pelunasan akhir)' }));
    if (selisihLebih) lines.push(cr(akunSelisih, fromSen(selisihLebih), { penjaminId: penjaminSelisih, keterangan: 'Klaim dibayar melebihi tarif RS (pelunasan akhir)' }));
  }
  for (const g of kredit.values()) lines.push(cr(g.akun, fromSen(g.sen), { penjaminId: g.penjamin }));
  if (totalDenda) {
    const noBa = bas.map((x) => x.no_ba).join(', ');
    lines.push(cr(await resolveAkun(conn, ['PENDAPATAN.DENDA_KLAIM', 'PENDAPATAN.LAINNYA']), fromSen(totalDenda), { keterangan: `Denda keterlambatan klaim BPJS${noBa ? ` (BA ${noBa})` : ''}` }));
  }
  const nLunas = rencana.filter((r) => r.lunas).length;
  const j = await createJurnal(conn, {
    tanggal: b.tanggal,
    jenis: 'UMUM',
    sumber: 'PENERIMAAN_KLAIM',
    refTipe: 'klaim_penerimaan',
    refId: penerimaanId,
    keterangan:
      b.keterangan ||
      `Penerimaan klaim BPJS ${no}${b.referensi ? ` ref ${b.referensi}` : ''} — ${rencana.length} klaim${nLunas ? ` (${nLunas} lunas)` : ''}${totalDenda ? ` + denda ${rupiah(totalDenda)}` : ''}`,
    lines,
    userId,
  });
  await query('UPDATE klaim_penerimaan SET jurnal_id = ? WHERE id = ?', [j.id, penerimaanId], conn);

  for (const r of rencana) {
    const kePiutang = r.lunas ? Math.min(r.jml, r.sisaPiutang) : r.jml;
    const hapus = r.lunas ? Math.max(0, r.sisaPiutang - r.jml) : 0;
    const pp = await query(
      'INSERT INTO piutang_pembayaran (piutang_id, tanggal, jumlah, jurnal_id, referensi) VALUES (?, ?, ?, ?, ?)',
      [r.pt.id, b.tanggal, fromSen(kePiutang), j.id, `${no} ${namaKlaim(r.k)}`.slice(0, 80)],
      conn,
    );
    await query(
      `INSERT INTO klaim_penerimaan_rinci (penerimaan_id, klaim_id, piutang_id, akun_id, jumlah, lunas, selisih, piutang_pembayaran_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [penerimaanId, r.k.id, r.pt.id, r.pt.akun_id, fromSen(r.jml), r.lunas ? 1 : 0, fromSen(r.selisih), pp.insertId],
      conn,
    );
    if (r.lunas) {
      await query(
        `UPDATE piutang SET terbayar = terbayar + ?, dihapus = dihapus + ?, status = 'LUNAS', status_klaim = 'DIBAYAR', klaim_ref = ? WHERE id = ?`,
        [fromSen(kePiutang), fromSen(hapus), String(r.k.id), r.pt.id],
        conn,
      );
      await ubahStatus(conn, r.k, 'DIBAYAR', {
        catatan: `Lunas lewat penerimaan ${no}: total dibayar ${rupiah(r.lalu + r.jml)}${r.lalu ? ` (${rupiah(r.lalu)} cicilan sebelumnya)` : ''}`,
        userId,
        extra: { tgl_bayar: b.tanggal, nominal_dibayar: fromSen(r.lalu + r.jml) },
      });
    } else {
      await query('UPDATE piutang SET terbayar = terbayar + ? WHERE id = ?', [fromSen(kePiutang), r.pt.id], conn);
      await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [r.k.id, r.k.status, r.k.status, `Cicilan ${rupiah(r.jml)} diterima (${no}); total ${rupiah(r.lalu + r.jml)}`, userId], conn);
    }
  }
  for (const d of denda) {
    await query('INSERT INTO klaim_penerimaan_denda (penerimaan_id, ba_id, jumlah) VALUES (?, ?, ?)', [penerimaanId, d.ba_id ?? null, d.jumlah], conn);
  }
  for (const ba of bas) await sinkronDendaBa(conn, ba.id);

  return {
    id: penerimaanId,
    no_bukti: no,
    jurnal: j,
    nominal: fromSen(nominal),
    total_klaim: fromSen(totalKlaim),
    total_denda: fromSen(totalDenda),
    potong_uang_muka: fromSen(potong),
    lunas: nLunas,
    cicilan: rencana.length - nLunas,
    uang_muka: umkPakai,
  };
}

/** Batalkan penerimaan klaim (dalam transaksi). */
export async function batalPenerimaanKlaim(conn, id, { alasan, userId }) {
  const p = await queryOne('SELECT * FROM klaim_penerimaan WHERE id = ? FOR UPDATE', [id], conn);
  if (!p) throw NotFound('Penerimaan klaim');
  if (p.status !== 'AKTIF') throw Conflict(`Penerimaan ${p.no_bukti} sudah dibatalkan`);
  if (p.jenis === 'UANG_MUKA' && toSen(p.terpakai) > 0) {
    const pakai = await query(
      `SELECT DISTINCT x.no_bukti FROM klaim_penerimaan_umk u JOIN klaim_penerimaan x ON x.id = u.penerimaan_id WHERE u.uang_muka_id = ? AND u.batal = 0`,
      [id],
      conn,
    );
    throw Conflict(`Uang muka ${p.no_bukti} sudah dipotongkan pada ${pakai.map((x) => x.no_bukti).join(', ')} — batalkan penerimaan itu dahulu`);
  }

  const rinci = await query('SELECT * FROM klaim_penerimaan_rinci WHERE penerimaan_id = ? AND batal = 0 FOR UPDATE', [id], conn);
  for (const r of rinci) {
    const lanjut = await queryOne(
      `SELECT x.no_bukti FROM klaim_penerimaan_rinci rr JOIN klaim_penerimaan x ON x.id = rr.penerimaan_id
        WHERE rr.klaim_id = ? AND rr.batal = 0 AND rr.id > ? LIMIT 1`,
      [r.klaim_id, r.id],
      conn,
    );
    if (lanjut) throw Conflict(`Klaim #${r.klaim_id} sudah menerima cicilan berikutnya (${lanjut.no_bukti}) — batalkan penerimaan itu dahulu`);
  }

  // Balik jurnal lebih dulu (cek periode terbuka dsb. di reverseJurnal).
  const rev = p.jurnal_id ? await reverseJurnal(conn, p.jurnal_id, { alasan: `Batal penerimaan klaim ${p.no_bukti}: ${alasan}`, userId }) : null;

  for (const r of rinci) {
    const pt = await queryOne('SELECT * FROM piutang WHERE id = ? FOR UPDATE', [r.piutang_id], conn);
    // Akun piutang berubah (reklasifikasi) setelah penerimaan → pembalik jurnal mendebit akun lama, kartu piutang
    // menunjuk akun baru: buku besar & buku pembantu tidak cocok lagi.
    if (Number(pt.akun_id) !== Number(r.akun_id)) throw Conflict(`Piutang #${pt.id} sudah direklasifikasi ke akun lain setelah penerimaan — koreksi dengan jurnal penyesuaian`);
    const pp = r.piutang_pembayaran_id ? await queryOne('SELECT * FROM piutang_pembayaran WHERE id = ? FOR UPDATE', [r.piutang_pembayaran_id], conn) : null;
    const kePiutang = pp ? toSen(pp.jumlah) : toSen(r.jumlah);
    if (pp) await query('UPDATE piutang_pembayaran SET batal = 1 WHERE id = ?', [pp.id], conn);
    if (r.lunas) {
      const hapus = Math.max(0, toSen(r.selisih));
      await query(`UPDATE piutang SET terbayar = terbayar - ?, dihapus = dihapus - ?, status = 'TERBUKA', status_klaim = 'DIAJUKAN' WHERE id = ?`, [fromSen(kePiutang), fromSen(hapus), pt.id], conn);
      const k = await queryOne('SELECT * FROM klaim WHERE id = ? FOR UPDATE', [r.klaim_id], conn);
      if (k.status !== 'DIBAYAR') throw Conflict(`Klaim #${k.id} berstatus ${k.status}, bukan DIBAYAR — tidak bisa dipulihkan otomatis`);
      // Pemulihan khusus (transisi biasa DIBAYAR tidak bisa mundur): kembali ke LAYAK tanpa event — jurnal sudah dibalik.
      const sebelum = await cicilanPerKlaim(conn, [k.id]);
      const sisaCicil = (sebelum.get(Number(k.id)) ?? 0) - toSen(r.jumlah);
      await query('UPDATE klaim SET status = ?, tgl_bayar = NULL, nominal_dibayar = NULL WHERE id = ?', ['LAYAK', k.id], conn);
      await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) VALUES (?, ?, ?, ?, ?)', [k.id, 'DIBAYAR', 'LAYAK', `Pelunasan ${p.no_bukti} dibatalkan: ${alasan}${sisaCicil > 0 ? ` (cicilan tersisa ${rupiah(sisaCicil)})` : ''}`, userId], conn);
    } else {
      await query(`UPDATE piutang SET terbayar = terbayar - ?, status = 'TERBUKA' WHERE id = ?`, [fromSen(kePiutang), pt.id], conn);
      await query('INSERT INTO klaim_riwayat (klaim_id, dari_status, ke_status, catatan, pengguna_id) SELECT id, status, status, ?, ? FROM klaim WHERE id = ?', [`Cicilan ${rupiah(toSen(r.jumlah))} (${p.no_bukti}) dibatalkan: ${alasan}`, userId, r.klaim_id], conn);
    }
    await query('UPDATE klaim_penerimaan_rinci SET batal = 1 WHERE id = ?', [r.id], conn);
  }

  const umk = await query('SELECT * FROM klaim_penerimaan_umk WHERE penerimaan_id = ? AND batal = 0 FOR UPDATE', [id], conn);
  for (const u of umk) {
    await query('UPDATE klaim_penerimaan SET terpakai = terpakai - ? WHERE id = ?', [u.jumlah, u.uang_muka_id], conn);
    await query('UPDATE klaim_penerimaan_umk SET batal = 1 WHERE id = ?', [u.id], conn);
  }
  const dn = await query('SELECT * FROM klaim_penerimaan_denda WHERE penerimaan_id = ? AND batal = 0 FOR UPDATE', [id], conn);
  await query('UPDATE klaim_penerimaan_denda SET batal = 1 WHERE penerimaan_id = ?', [id], conn);
  for (const baId of new Set(dn.filter((d) => d.ba_id != null).map((d) => Number(d.ba_id)))) await sinkronDendaBa(conn, baId);

  await query(`UPDATE klaim_penerimaan SET status = 'BATAL', batal_at = NOW(), batal_oleh = ?, alasan_batal = ? WHERE id = ?`, [userId, alasan, id], conn);
  return { id, no_bukti: p.no_bukti, jurnal_pembalik: rev, klaim: rinci.length };
}

// ---- Routes ------------------------------------------------------------------------------------------
const LIHAT = ['piutang.lihat', 'akuntansi.lihat'];

klaimPenerimaanRouter.get('/klaim-penerimaan', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'p.tanggal', nominal: 'p.nominal' }, defaultSort: 'p.tanggal', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const jenis = String(req.query.jenis ?? '');
  if (['PELUNASAN', 'UANG_MUKA'].includes(jenis)) {
    where.push('p.jenis = ?');
    params.push(jenis);
  }
  const status = String(req.query.status ?? 'AKTIF');
  if (status !== 'SEMUA') {
    where.push('p.status = ?');
    params.push(status === 'BATAL' ? 'BATAL' : 'AKTIF');
  }
  if (req.query.dari) {
    where.push('p.tanggal >= ?');
    params.push(String(req.query.dari).slice(0, 10));
  }
  if (req.query.sampai) {
    where.push('p.tanggal <= ?');
    params.push(String(req.query.sampai).slice(0, 10));
  }
  if (paging.search) {
    where.push(`(p.no_bukti LIKE ? OR p.referensi LIKE ? OR p.keterangan LIKE ?
      OR EXISTS (SELECT 1 FROM klaim_penerimaan_rinci r JOIN klaim kl ON kl.id = r.klaim_id WHERE r.penerimaan_id = p.id AND kl.no_sep LIKE ?))`);
    const l = likeParam(paging.search);
    params.push(l, l, l, l);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, umk] = await Promise.all([
    query(
      `SELECT p.*, r.nama AS rekening_nama, j.no_jurnal,
              (SELECT COUNT(*) FROM klaim_penerimaan_rinci x WHERE x.penerimaan_id = p.id) AS jumlah_klaim,
              (SELECT COUNT(*) FROM klaim_penerimaan_rinci x WHERE x.penerimaan_id = p.id AND x.lunas = 1) AS jumlah_lunas
         FROM klaim_penerimaan p JOIN rekening_kas r ON r.id = p.rekening_id LEFT JOIN jurnal j ON j.id = p.jurnal_id
         ${w} ${paging.orderSql}, p.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM klaim_penerimaan p ${w}`, params),
    queryOne(`SELECT COALESCE(SUM(sisa_uang_muka), 0) AS sisa FROM klaim_penerimaan WHERE jenis = 'UANG_MUKA' AND status = 'AKTIF'`),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), saldo_uang_muka: Number(umk.sisa) });
});

/** Klaim LAYAK yang belum lunas — sumber pilihan form penerimaan. */
klaimPenerimaanRouter.get('/klaim-penerimaan/kandidat', requirePermission(...LIHAT), async (req, res) => {
  const where = ["kl.status = 'LAYAK'"];
  const params = [];
  const q = String(req.query.q ?? '').trim();
  if (q) {
    where.push('(kl.no_sep LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR k.no_registrasi LIKE ?)');
    const l = likeParam(q);
    params.push(l, l, l, l);
  }
  if (req.query.ba_id) {
    where.push('kl.ba_id = ?');
    params.push(Number(req.query.ba_id));
  }
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  const rows = await query(
    `SELECT kl.id AS klaim_id, kl.kunjungan_id, kl.no_sep, kl.tgl_verifikasi, kl.tarif_klaim, kl.nominal_disetujui, kl.ba_id, b.no_ba,
            k.no_registrasi, k.jenis, k.waktu_selesai, p.nama AS pasien_nama, p.no_rm,
            COALESCE((SELECT SUM(r.jumlah) FROM klaim_penerimaan_rinci r WHERE r.klaim_id = kl.id AND r.batal = 0), 0) AS sudah_dibayar,
            pt.id AS piutang_id, pt.nominal AS piutang_nominal, (pt.nominal - pt.terbayar - pt.dihapus) AS sisa_piutang, pt.status AS piutang_status
       FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN klaim_ba b ON b.id = kl.ba_id
       LEFT JOIN tagihan t ON t.kunjungan_id = kl.kunjungan_id
       LEFT JOIN piutang pt ON pt.id = (SELECT x.id FROM piutang x WHERE x.tagihan_id = t.id AND x.porsi = 'PENJAMIN' ORDER BY x.penjamin_id <=> t.penjamin_id DESC, x.id LIMIT 1)
      WHERE ${where.join(' AND ')}
      ORDER BY kl.tgl_verifikasi, kl.id LIMIT ?`,
    [...params, limit],
  );
  const data = rows.map((r) => {
    const batas = Number(r.nominal_disetujui ?? r.tarif_klaim ?? 0);
    return { ...r, batas, sisa_bayar: Math.round((batas - Number(r.sudah_dibayar)) * 100) / 100 };
  });
  return ok(res, data);
});

klaimPenerimaanRouter.get('/klaim-penerimaan/ba-options', requirePermission(...LIHAT), async (req, res) => {
  const r = await daftarBa({ q: req.query.q ? String(req.query.q) : undefined });
  const rows = r.rows.slice(0, 50);
  const ids = rows.map((b) => b.id);
  const buku = ids.length ? await query('SELECT ba_id, SUM(jumlah) AS n FROM klaim_penerimaan_denda WHERE ba_id IN (?) AND batal = 0 GROUP BY ba_id', [ids]) : [];
  const m = new Map(buku.map((x) => [Number(x.ba_id), Number(x.n)]));
  return ok(
    res,
    rows.map((b) => ({
      id: b.id,
      no_ba: b.no_ba,
      tgl_ba: b.tgl_ba,
      jenis_rawat: b.jenis_rawat,
      periode: b.periode,
      jatuh_tempo: b.jatuh_tempo,
      estimasi_denda: b.estimasi_denda,
      denda_diterima: b.denda_diterima,
      denda_dibukukan: m.get(Number(b.id)) ?? 0,
    })),
  );
});

klaimPenerimaanRouter.get('/klaim-penerimaan/:id', requirePermission(...LIHAT), async (req, res) => {
  const id = paramId(req);
  const p = await queryOne(
    `SELECT p.*, r.nama AS rekening_nama, a.kode AS rekening_akun_kode, j.no_jurnal, j.status AS jurnal_status, u.nama AS dibuat_nama, ub.nama AS batal_nama
       FROM klaim_penerimaan p JOIN rekening_kas r ON r.id = p.rekening_id JOIN akun a ON a.id = r.akun_id
       LEFT JOIN jurnal j ON j.id = p.jurnal_id LEFT JOIN pengguna u ON u.id = p.created_by LEFT JOIN pengguna ub ON ub.id = p.batal_oleh
      WHERE p.id = ?`,
    [id],
  );
  if (!p) throw NotFound('Penerimaan klaim');
  const [rinci, denda, umk, pemakaian] = await Promise.all([
    query(
      `SELECT r.*, kl.no_sep, kl.status AS klaim_status, kl.nominal_disetujui, kl.tarif_klaim, k.no_registrasi, k.jenis, pa.nama AS pasien_nama, pa.no_rm, ak.kode AS akun_kode
         FROM klaim_penerimaan_rinci r JOIN klaim kl ON kl.id = r.klaim_id JOIN kunjungan k ON k.id = kl.kunjungan_id JOIN pasien pa ON pa.id = k.pasien_id
         JOIN akun ak ON ak.id = r.akun_id
        WHERE r.penerimaan_id = ? ORDER BY r.id`,
      [id],
    ),
    query('SELECT d.*, b.no_ba, b.tgl_ba FROM klaim_penerimaan_denda d LEFT JOIN klaim_ba b ON b.id = d.ba_id WHERE d.penerimaan_id = ? ORDER BY d.id', [id]),
    query('SELECT u.*, x.no_bukti, x.tanggal FROM klaim_penerimaan_umk u JOIN klaim_penerimaan x ON x.id = u.uang_muka_id WHERE u.penerimaan_id = ? ORDER BY u.id', [id]),
    query('SELECT u.*, x.no_bukti, x.tanggal FROM klaim_penerimaan_umk u JOIN klaim_penerimaan x ON x.id = u.penerimaan_id WHERE u.uang_muka_id = ? ORDER BY u.id', [id]),
  ]);
  // Bisa dibatalkan? (penerimaan terakhir tiap klaim, UMK belum terpakai)
  let hambatan = null;
  if (p.status === 'AKTIF') {
    if (p.jenis === 'UANG_MUKA' && toSen(p.terpakai) > 0) hambatan = 'Uang muka sudah dipotongkan pada penerimaan lain';
    for (const r of rinci.filter((x) => !x.batal)) {
      const lanjut = await queryOne(
        'SELECT x.no_bukti FROM klaim_penerimaan_rinci rr JOIN klaim_penerimaan x ON x.id = rr.penerimaan_id WHERE rr.klaim_id = ? AND rr.batal = 0 AND rr.id > ? LIMIT 1',
        [r.klaim_id, r.id],
      );
      if (lanjut) {
        hambatan = `Ada cicilan berikutnya untuk ${r.no_sep ?? `klaim #${r.klaim_id}`} (${lanjut.no_bukti})`;
        break;
      }
    }
  }
  return ok(res, { ...p, rinci, denda, uang_muka: umk, pemakaian, hambatan_batal: hambatan });
});

const penerimaanSchema = z
  .object({
    jenis: z.enum(['PELUNASAN', 'UANG_MUKA']),
    tanggal: zx.date(),
    rekening_id: zx.id('Rekening wajib dipilih'),
    nominal: zx.num(z.number().min(0, 'Nominal tidak boleh negatif').max(999_999_999_999)),
    referensi: zx.optStr(80),
    keterangan: zx.optStr(255),
    items: z
      .array(z.object({ klaim_id: zx.id(), jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(999_999_999_999)), lunas: zx.bool().optional() }).strict())
      .max(1000)
      .optional(),
    denda: z.array(z.object({ ba_id: zx.optId(), jumlah: zx.num(z.number().positive('Denda harus > 0').max(999_999_999_999)) }).strict()).max(100).optional(),
    potong_uang_muka: zx.optNum(z.number().min(0).max(999_999_999_999)),
  })
  .strict();

klaimPenerimaanRouter.post('/klaim-penerimaan', requirePermission('piutang.kelola'), validate({ body: penerimaanSchema }), async (req, res) => {
  const b = req.body;
  await siapkanPiutang((b.items ?? []).map((i) => Number(i.klaim_id)));
  const hasil = await transaction((conn) => catatPenerimaanKlaim(conn, b, req.user.id));
  await audit(req, { aksi: 'CREATE', entitas: 'klaim_penerimaan', entitasId: hasil.id, data: { jenis: b.jenis, nominal: b.nominal, klaim: b.items?.length ?? 0 } });
  return created(res, hasil);
});

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict();

klaimPenerimaanRouter.post('/klaim-penerimaan/:id/batal', requirePermission('akuntansi.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction((conn) => batalPenerimaanKlaim(conn, id, { alasan: req.body.alasan, userId: req.user.id }));
  await audit(req, { aksi: 'DELETE', entitas: 'klaim_penerimaan', entitasId: id, data: req.body });
  return ok(res, hasil);
});
