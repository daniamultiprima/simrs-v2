/**
 * BARANG MILIK NEGARA (BMN) — data penatausahaan aset tetap & ekspor untuk SAKTI / SIMAK-BMN
 * (N3-19, migrasi 753). Untuk RS pemerintah (satker K/L, BLU).
 *
 * Dasar: PMK 181/PMK.06/2016 (penatausahaan BMN: NUP, kondisi, DBR), PMK 29/PMK.06/2010 (penggolongan &
 * kodefikasi BMN), PMK 215/PMK.05/2016 jo. PMK 171/2021 (SAKTI).
 *
 * Sumber data: register aset tetap akuntansi (`aset_tetap`, TIDAK diubah) + tabel BMN milik modul ini:
 *  - bmn_aset          : kode barang BMN, NUP, kondisi (B/RR/RB), lokasi/ruang (DBR), merk/tipe per aset;
 *  - bmn_mutasi        : mutasi yang dicatat manual (saldo awal, pindah ruang, ubah kondisi, koreksi nilai);
 *  - bmn_kode_transaksi: kode transaksi SIMAK-BMN per jenis mutasi (dapat diubah).
 * PEROLEHAN diturunkan dari aset_tetap.tanggal_perolehan (kecuali aset yang punya SALDO_AWAL) dan
 * PENGHAPUSAN dari aset_tetap.tanggal_pelepasan (status DILEPAS).
 *
 * ASUMSI FORMAT (tidak ada API & spesifikasi impor SAKTI/SIMAK-BMN yang terbuka untuk SIMRS):
 *  - Kode barang = 10 digit: golongan(1) bidang(2) kelompok(2) subkelompok(2) sub-subkelompok(3),
 *    golongan 1–8; ditulis bertitik "3.05.01.04.001". Kecocokan golongan dengan kelompok aset
 *    (tanah = 2, peralatan & mesin = 3, gedung = 4, tak berwujud = 8) hanya PERINGATAN.
 *  - NUP 1–999999, unik per kode barang (satu satker).
 *  - Kode transaksi bawaan: 100 saldo awal, 101 perolehan/pembelian, 202 perubahan kondisi, 203 koreksi
 *    nilai, 301 penghapusan; pindah ruang tidak diekspor sebagai transaksi (kode kosong = pembaruan DBR).
 *  - Berkas ekspor CSV (pemisah koma, UTF-8 BOM, tanggal YYYY-MM-DD) / XLSX berisi kolom yang lazim
 *    pada templat unggah aset (kode satker, kode barang, NUP, nama, merk/tipe, tanggal perolehan, nilai,
 *    kondisi, lokasi). Sesuaikan urutan kolom dengan templat aplikasi saat mengunggah.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { looksLikeFormula, readTable } from '../../core/spreadsheet.js';
import { formatDate } from '../../utils/date.js';
import { r2 } from './logistik.common.js';

export const KONDISI = { B: 'Baik', RR: 'Rusak Ringan', RB: 'Rusak Berat' };
export const JENIS_MUTASI_MANUAL = ['SALDO_AWAL', 'PINDAH_LOKASI', 'UBAH_KONDISI', 'KOREKSI_NILAI'];
export const JENIS_TRANSAKSI = ['SALDO_AWAL', 'PEROLEHAN', 'UBAH_KONDISI', 'KOREKSI_NILAI', 'PINDAH_LOKASI', 'PENGHAPUSAN'];

/** Golongan BMN yang lazim per kelompok aset SIMRS (untuk peringatan, bukan penolakan). */
const GOLONGAN_KELOMPOK = { TANAH: ['2'], GEDUNG: ['4'], ALAT_MEDIS: ['3'], ALAT_NON_MEDIS: ['3'], KENDARAAN: ['3'], INVENTARIS: ['3', '6'], TAKBERWUJUD: ['8'] };

/**
 * Normalisasi kode barang BMN → "G.BB.KK.SS.SSS" (null bila format salah).
 * Menerima 10 digit polos atau bertitik/berspasi pada batas segmen.
 */
export function normalKodeBarang(s) {
  const t = String(s ?? '').trim();
  if (!/^\d[.\s]?\d{2}[.\s]?\d{2}[.\s]?\d{2}[.\s]?\d{3}$/.test(t)) return null;
  const d = t.replace(/\D/g, '');
  if (d.length !== 10 || d[0] < '1' || d[0] > '8') return null;
  return `${d[0]}.${d.slice(1, 3)}.${d.slice(3, 5)}.${d.slice(5, 7)}.${d.slice(7)}`;
}

/** Peringatan kecocokan golongan kode barang dengan kelompok aset. */
export function peringatanGolongan(kodeBarang, kelompok) {
  const g = String(kodeBarang ?? '')[0];
  const boleh = GOLONGAN_KELOMPOK[kelompok];
  if (!g || !boleh || boleh.includes(g)) return null;
  return `Golongan ${g} pada kode barang tidak lazim untuk kelompok aset ${kelompok} (lazimnya golongan ${boleh.join('/')})`;
}

const KOLOM_ASET = `a.id AS aset_id, a.kode AS aset_kode, a.nama, a.kelompok, a.tanggal_perolehan, a.harga_perolehan, a.status, a.tanggal_pelepasan,
  a.merk, a.no_seri, a.lokasi AS aset_lokasi, u.nama AS unit_nama,
  b.id AS bmn_id, b.kode_barang, b.nup, b.kondisi, b.kode_lokasi, b.ruang, b.merk_tipe, b.keterangan, b.updated_at AS bmn_updated_at`;
const FROM_ASET = 'aset_tetap a LEFT JOIN bmn_aset b ON b.aset_id = a.id LEFT JOIN unit u ON u.id = a.unit_id';

export async function daftarAset({ q, status, bmn, kelompok, paging }) {
  const where = ['1=1'];
  const params = [];
  if (q) {
    where.push('(a.kode LIKE ? OR a.nama LIKE ? OR b.kode_barang LIKE ? OR a.no_seri LIKE ?)');
    const like = `%${String(q).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(like, like, like, like);
  }
  if (status) {
    where.push('a.status = ?');
    params.push(status);
  }
  if (kelompok) {
    where.push('a.kelompok = ?');
    params.push(kelompok);
  }
  if (bmn === 'ada') where.push('b.id IS NOT NULL');
  if (bmn === 'belum') where.push('b.id IS NULL');
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, c] = await Promise.all([
    query(`SELECT ${KOLOM_ASET} FROM ${FROM_ASET} ${w} ORDER BY b.id IS NULL DESC, a.kode LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total, SUM(b.id IS NULL) AS belum FROM ${FROM_ASET} ${w}`, params),
  ]);
  return { rows, total: Number(c.total), belum: Number(c.belum ?? 0) };
}

async function asetAtau404(asetId, conn, kunci = false) {
  const a = await queryOne(`SELECT * FROM aset_tetap WHERE id = ?${kunci ? ' FOR UPDATE' : ''}`, [asetId], conn);
  if (!a) throw NotFound('Aset tetap');
  return a;
}

/** Detail aset + data BMN + seluruh mutasi (turunan & manual). */
export async function detailAset(asetId) {
  const row = await queryOne(`SELECT ${KOLOM_ASET} FROM ${FROM_ASET} WHERE a.id = ?`, [asetId]);
  if (!row) throw NotFound('Aset tetap');
  const manual = await query(
    `SELECT m.*, u.nama AS dicatat_oleh FROM bmn_mutasi m LEFT JOIN pengguna u ON u.id = m.created_by WHERE m.aset_id = ? ORDER BY m.tanggal, m.id`,
    [asetId],
  );
  const adaSaldoAwal = manual.some((m) => m.jenis === 'SALDO_AWAL');
  const turunan = [];
  if (!adaSaldoAwal) turunan.push({ jenis: 'PEROLEHAN', tanggal: row.tanggal_perolehan, nilai: Number(row.harga_perolehan), turunan: true });
  if (row.status === 'DILEPAS' && row.tanggal_pelepasan) turunan.push({ jenis: 'PENGHAPUSAN', tanggal: row.tanggal_pelepasan, nilai: null, turunan: true });
  const terakhir = manual.length ? manual[manual.length - 1].id : null;
  // Urutan pada tanggal yang sama: perolehan → mutasi manual (urut id) → penghapusan.
  const urut = (m) => (m.jenis === 'PEROLEHAN' ? 0 : m.jenis === 'PENGHAPUSAN' ? 2 : 1);
  const mutasi = [...turunan, ...manual.map((m) => ({ ...m, turunan: false, boleh_hapus: m.id === terakhir }))].sort(
    (x, y) => String(x.tanggal).slice(0, 10).localeCompare(String(y.tanggal).slice(0, 10)) || urut(x) - urut(y) || Number(x.id ?? 0) - Number(y.id ?? 0),
  );
  return { ...row, peringatan: row.kode_barang ? peringatanGolongan(row.kode_barang, row.kelompok) : null, mutasi };
}

/** NUP berikutnya untuk kode barang (maks + 1). */
export async function nupBerikut(kodeBarang, conn) {
  const r = await queryOne('SELECT COALESCE(MAX(nup), 0) + 1 AS n FROM bmn_aset WHERE kode_barang = ?', [kodeBarang], conn);
  return Number(r.n);
}

/**
 * Simpan (tambah/ubah) data BMN satu aset.
 * Kondisi & lokasi yang SUDAH punya riwayat mutasi hanya boleh diubah lewat mutasi (jejak DBR terjaga).
 */
export async function simpanBmn(asetId, b, userId, conn0) {
  const kerja = async (conn) => {
    const aset = await asetAtau404(asetId, conn, true);
    const kode = normalKodeBarang(b.kode_barang);
    if (!kode) throw ValidationError({ kode_barang: 'Kode barang BMN harus 10 digit (golongan 1–8), mis. 3.05.01.04.001' });
    const lama = await queryOne('SELECT * FROM bmn_aset WHERE aset_id = ? FOR UPDATE', [asetId], conn);
    // Kunci baris kode barang yang sama agar NUP otomatis tidak bentrok (gap lock pada indeks uq_bmn_nup).
    await query('SELECT id FROM bmn_aset WHERE kode_barang = ? FOR UPDATE', [kode], conn);
    let nup = b.nup ?? null;
    if (nup == null) nup = lama && lama.kode_barang === kode ? lama.nup : await nupBerikut(kode, conn);
    const dup = await queryOne('SELECT a.kode FROM bmn_aset b JOIN aset_tetap a ON a.id = b.aset_id WHERE b.kode_barang = ? AND b.nup = ? AND b.aset_id <> ?', [kode, nup, asetId], conn);
    if (dup) throw Conflict(`NUP ${nup} untuk kode barang ${kode} sudah dipakai aset ${dup.kode}`);
    const kondisi = b.kondisi ?? lama?.kondisi ?? 'B';
    const kodeLokasi = b.kode_lokasi === undefined ? (lama?.kode_lokasi ?? null) : b.kode_lokasi;
    const ruang = b.ruang === undefined ? (lama?.ruang ?? null) : b.ruang;
    if (lama) {
      const adaMutasi = await queryOne("SELECT id FROM bmn_mutasi WHERE aset_id = ? AND jenis IN ('UBAH_KONDISI','PINDAH_LOKASI') LIMIT 1", [asetId], conn);
      if (adaMutasi && (kondisi !== lama.kondisi || (kodeLokasi ?? null) !== (lama.kode_lokasi ?? null) || (ruang ?? null) !== (lama.ruang ?? null))) {
        throw Conflict('Kondisi / lokasi aset ini sudah punya riwayat mutasi — ubah lewat "Catat mutasi" (ubah kondisi / pindah ruang)');
      }
      await query(
        'UPDATE bmn_aset SET kode_barang = ?, nup = ?, kondisi = ?, kode_lokasi = ?, ruang = ?, merk_tipe = ?, keterangan = ?, updated_by = ? WHERE id = ?',
        [kode, nup, kondisi, kodeLokasi, ruang, b.merk_tipe === undefined ? lama.merk_tipe : b.merk_tipe, b.keterangan === undefined ? lama.keterangan : b.keterangan, userId, lama.id],
        conn,
      );
    } else {
      await query(
        `INSERT INTO bmn_aset (aset_id, kode_barang, nup, kondisi, kode_lokasi, ruang, merk_tipe, keterangan, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [asetId, kode, nup, kondisi, kodeLokasi, ruang, b.merk_tipe ?? ([aset.merk, aset.no_seri].filter(Boolean).join(' / ') || null), b.keterangan ?? null, userId, userId],
        conn,
      );
    }
    return { aset_id: asetId, kode_barang: kode, nup, baru: !lama, peringatan: peringatanGolongan(kode, aset.kelompok) };
  };
  return conn0 ? kerja(conn0) : transaction(kerja);
}

export async function hapusBmn(asetId) {
  return transaction(async (conn) => {
    const b = await queryOne('SELECT id FROM bmn_aset WHERE aset_id = ? FOR UPDATE', [asetId], conn);
    if (!b) throw NotFound('Data BMN aset');
    const m = await queryOne('SELECT COUNT(*) AS n FROM bmn_mutasi WHERE aset_id = ?', [asetId], conn);
    if (Number(m.n)) throw Conflict(`Aset punya ${m.n} catatan mutasi BMN — hapus mutasinya lebih dulu (dari yang terakhir)`);
    await query('DELETE FROM bmn_aset WHERE id = ?', [b.id], conn);
  });
}

// =============================================================================
// Mutasi
// =============================================================================
export async function catatMutasi(b, userId) {
  return transaction(async (conn) => {
    const aset = await asetAtau404(b.aset_id, conn, true);
    const bmn = await queryOne('SELECT * FROM bmn_aset WHERE aset_id = ? FOR UPDATE', [b.aset_id], conn);
    if (!bmn) throw Conflict('Lengkapi data BMN aset (kode barang & NUP) sebelum mencatat mutasi');
    if (b.tanggal > formatDate()) throw ValidationError({ tanggal: 'Tanggal mutasi tidak boleh di masa depan' });
    if (b.tanggal < String(aset.tanggal_perolehan).slice(0, 10) && b.jenis !== 'SALDO_AWAL') throw ValidationError({ tanggal: 'Tanggal mutasi sebelum tanggal perolehan aset' });
    if (aset.status === 'DILEPAS' && aset.tanggal_pelepasan && b.tanggal > String(aset.tanggal_pelepasan).slice(0, 10)) throw ValidationError({ tanggal: 'Aset sudah dilepas/dihapus pada tanggal tersebut' });
    const akhir = await queryOne('SELECT tanggal FROM bmn_mutasi WHERE aset_id = ? ORDER BY tanggal DESC, id DESC LIMIT 1', [b.aset_id], conn);
    if (akhir && b.tanggal < String(akhir.tanggal).slice(0, 10)) throw ValidationError({ tanggal: `Mutasi harus berurutan — tanggal tidak boleh sebelum mutasi terakhir (${String(akhir.tanggal).slice(0, 10)})` });

    const isi = { nilai: null, kondisi_lama: null, kondisi_baru: null, lokasi_lama: null, ruang_lama: null, lokasi_baru: null, ruang_baru: null };
    if (b.jenis === 'SALDO_AWAL') {
      if (akhir) throw Conflict('Saldo awal harus menjadi mutasi pertama aset');
      if (!(Number(b.nilai) > 0)) throw ValidationError({ nilai: 'Nilai saldo awal harus lebih dari 0' });
      isi.nilai = r2(b.nilai);
    } else if (b.jenis === 'KOREKSI_NILAI') {
      if (!Number(b.nilai)) throw ValidationError({ nilai: 'Nilai koreksi (selisih) tidak boleh 0' });
      const koreksi = await queryOne("SELECT COALESCE(SUM(nilai), 0) AS n FROM bmn_mutasi WHERE aset_id = ? AND jenis = 'KOREKSI_NILAI'", [b.aset_id], conn);
      if (Number(aset.harga_perolehan) + Number(koreksi.n) + Number(b.nilai) <= 0) throw ValidationError({ nilai: 'Nilai aset setelah koreksi harus lebih dari 0' });
      isi.nilai = r2(b.nilai);
    } else if (b.jenis === 'UBAH_KONDISI') {
      if (!b.kondisi_baru) throw ValidationError({ kondisi_baru: 'Kondisi baru wajib dipilih' });
      if (b.kondisi_baru === bmn.kondisi) throw ValidationError({ kondisi_baru: `Kondisi aset sudah ${KONDISI[bmn.kondisi]}` });
      isi.kondisi_lama = bmn.kondisi;
      isi.kondisi_baru = b.kondisi_baru;
      await query('UPDATE bmn_aset SET kondisi = ?, updated_by = ? WHERE id = ?', [b.kondisi_baru, userId, bmn.id], conn);
    } else if (b.jenis === 'PINDAH_LOKASI') {
      const lokasi = b.lokasi_baru ?? null;
      const ruang = b.ruang_baru ?? null;
      if (!lokasi && !ruang) throw ValidationError({ ruang_baru: 'Isi kode lokasi atau nama ruang tujuan' });
      if ((lokasi ?? null) === (bmn.kode_lokasi ?? null) && (ruang ?? null) === (bmn.ruang ?? null)) throw ValidationError({ ruang_baru: 'Lokasi tujuan sama dengan lokasi sekarang' });
      isi.lokasi_lama = bmn.kode_lokasi;
      isi.ruang_lama = bmn.ruang;
      isi.lokasi_baru = lokasi;
      isi.ruang_baru = ruang;
      await query('UPDATE bmn_aset SET kode_lokasi = ?, ruang = ?, updated_by = ? WHERE id = ?', [lokasi, ruang, userId, bmn.id], conn);
    }
    const r = await query(
      `INSERT INTO bmn_mutasi (aset_id, jenis, tanggal, nilai, kondisi_lama, kondisi_baru, lokasi_lama, ruang_lama, lokasi_baru, ruang_baru, no_dokumen, keterangan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.aset_id, b.jenis, b.tanggal, isi.nilai, isi.kondisi_lama, isi.kondisi_baru, isi.lokasi_lama, isi.ruang_lama, isi.lokasi_baru, isi.ruang_baru, b.no_dokumen ?? null, b.keterangan ?? null, userId],
      conn,
    );
    return { id: r.insertId };
  });
}

/** Hapus mutasi manual — hanya yang TERAKHIR untuk aset tsb; kondisi/lokasi dikembalikan. */
export async function hapusMutasi(id) {
  return transaction(async (conn) => {
    const m = await queryOne('SELECT * FROM bmn_mutasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!m) throw NotFound('Mutasi BMN');
    const akhir = await queryOne('SELECT id FROM bmn_mutasi WHERE aset_id = ? ORDER BY tanggal DESC, id DESC LIMIT 1 FOR UPDATE', [m.aset_id], conn);
    if (Number(akhir.id) !== Number(m.id)) throw Conflict('Hanya mutasi terakhir aset yang dapat dihapus (hapus berurutan dari yang terbaru)');
    if (m.jenis === 'UBAH_KONDISI') await query('UPDATE bmn_aset SET kondisi = ? WHERE aset_id = ?', [m.kondisi_lama, m.aset_id], conn);
    if (m.jenis === 'PINDAH_LOKASI') await query('UPDATE bmn_aset SET kode_lokasi = ?, ruang = ? WHERE aset_id = ?', [m.lokasi_lama, m.ruang_lama, m.aset_id], conn);
    await query('DELETE FROM bmn_mutasi WHERE id = ?', [id], conn);
    return m;
  });
}

// =============================================================================
// Kode transaksi
// =============================================================================
export async function kodeTransaksi(conn) {
  const rows = await query('SELECT jenis, kode, uraian, updated_at FROM bmn_kode_transaksi ORDER BY FIELD(jenis, ?, ?, ?, ?, ?, ?)', JENIS_TRANSAKSI, conn);
  return rows;
}

// =============================================================================
// Posisi aset & ekspor
// =============================================================================
/** Kondisi & lokasi aset pada tanggal T direkonstruksi dari riwayat mutasi. */
export function keadaanPada(bmn, mutasi, t) {
  const st = { kondisi: bmn.kondisi, kode_lokasi: bmn.kode_lokasi, ruang: bmn.ruang };
  const kondisi = mutasi.filter((m) => m.jenis === 'UBAH_KONDISI');
  const sebelum = kondisi.filter((m) => String(m.tanggal).slice(0, 10) <= t);
  const sesudah = kondisi.filter((m) => String(m.tanggal).slice(0, 10) > t);
  if (sebelum.length) st.kondisi = sebelum[sebelum.length - 1].kondisi_baru;
  else if (sesudah.length) st.kondisi = sesudah[0].kondisi_lama;
  const lok = mutasi.filter((m) => m.jenis === 'PINDAH_LOKASI');
  const lSebelum = lok.filter((m) => String(m.tanggal).slice(0, 10) <= t);
  const lSesudah = lok.filter((m) => String(m.tanggal).slice(0, 10) > t);
  if (lSebelum.length) Object.assign(st, { kode_lokasi: lSebelum[lSebelum.length - 1].lokasi_baru, ruang: lSebelum[lSebelum.length - 1].ruang_baru });
  else if (lSesudah.length) Object.assign(st, { kode_lokasi: lSesudah[0].lokasi_lama, ruang: lSesudah[0].ruang_lama });
  return st;
}

async function mutasiPerAset(asetIds) {
  if (!asetIds.length) return new Map();
  const rows = await query('SELECT * FROM bmn_mutasi WHERE aset_id IN (?) ORDER BY tanggal, id', [asetIds]);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.aset_id)) map.set(r.aset_id, []);
    map.get(r.aset_id).push(r);
  }
  return map;
}

/** Aset yang tercatat (posisi) pada tanggal T: sudah diperoleh dan belum dilepas. */
const SQL_POSISI = "a.tanggal_perolehan <= ? AND (a.status = 'AKTIF' OR a.tanggal_pelepasan IS NULL OR a.tanggal_pelepasan > ?)";

/** Aset posisi tanggal T yang belum punya data BMN. */
export async function kelengkapan(tanggal) {
  return query(
    `SELECT a.id AS aset_id, a.kode AS aset_kode, a.nama, a.kelompok, a.tanggal_perolehan, a.harga_perolehan
       FROM aset_tetap a LEFT JOIN bmn_aset b ON b.aset_id = a.id
      WHERE ${SQL_POSISI} AND b.id IS NULL ORDER BY a.kode LIMIT 1000`,
    [tanggal, tanggal],
  );
}

const tolakTanpaBmn = (rows) => {
  const n = rows.length;
  const contoh = rows.slice(0, 15).map((r) => `${r.aset_kode} ${r.nama}`);
  return new AppError(422, 'BMN_BELUM_LENGKAP', `${n} aset belum punya kode barang BMN & NUP: ${contoh.join('; ')}${n > 15 ? '; …' : ''}. Lengkapi di menu BMN sebelum mengekspor.`, {
    aset: contoh.join('; '),
  });
};

/** Baris daftar aset (posisi tanggal T) untuk ekspor. */
export async function barisEksporAset(tanggal) {
  const kurang = await kelengkapan(tanggal);
  if (kurang.length) throw tolakTanpaBmn(kurang);
  const rows = await query(
    `SELECT a.id AS aset_id, a.kode AS aset_kode, a.nama, a.kelompok, a.tanggal_perolehan, a.harga_perolehan, a.status,
            b.kode_barang, b.nup, b.kondisi, b.kode_lokasi, b.ruang, b.merk_tipe, b.keterangan
       FROM aset_tetap a JOIN bmn_aset b ON b.aset_id = a.id
      WHERE ${SQL_POSISI} ORDER BY b.kode_barang, b.nup`,
    [tanggal, tanggal],
  );
  const mut = await mutasiPerAset(rows.map((r) => r.aset_id));
  return rows.map((r) => {
    const m = mut.get(r.aset_id) ?? [];
    const st = keadaanPada(r, m, tanggal);
    const saldoAwal = m.find((x) => x.jenis === 'SALDO_AWAL');
    const koreksi = m.filter((x) => x.jenis === 'KOREKSI_NILAI' && String(x.tanggal).slice(0, 10) <= tanggal).reduce((s, x) => s + Number(x.nilai), 0);
    const nilai = r2((saldoAwal ? Number(saldoAwal.nilai) : Number(r.harga_perolehan)) + koreksi);
    return { ...r, ...st, nilai };
  });
}

/** Baris transaksi mutasi periode [dari, sampai] untuk ekspor. */
export async function barisEksporMutasi(dari, sampai) {
  const asetRows = await query(
    `SELECT a.id AS aset_id, a.kode AS aset_kode, a.nama, a.tanggal_perolehan, a.harga_perolehan, a.status, a.tanggal_pelepasan,
            b.id AS bmn_id, b.kode_barang, b.nup, b.kondisi, b.kode_lokasi, b.ruang
       FROM aset_tetap a LEFT JOIN bmn_aset b ON b.aset_id = a.id
      WHERE a.tanggal_perolehan BETWEEN ? AND ?
         OR (a.status = 'DILEPAS' AND a.tanggal_pelepasan BETWEEN ? AND ?)
         OR a.id IN (SELECT aset_id FROM bmn_mutasi WHERE tanggal BETWEEN ? AND ?)`,
    [dari, sampai, dari, sampai, dari, sampai],
  );
  const kurang = asetRows.filter((r) => !r.bmn_id);
  if (kurang.length) throw tolakTanpaBmn(kurang);
  const mut = await mutasiPerAset(asetRows.map((r) => r.aset_id));
  const out = [];
  for (const a of asetRows) {
    const m = mut.get(a.aset_id) ?? [];
    const adaSaldoAwal = m.some((x) => x.jenis === 'SALDO_AWAL');
    const tp = String(a.tanggal_perolehan).slice(0, 10);
    const dasar = (t) => {
      const sa = m.find((x) => x.jenis === 'SALDO_AWAL');
      const kor = m.filter((x) => x.jenis === 'KOREKSI_NILAI' && String(x.tanggal).slice(0, 10) <= t).reduce((s, x) => s + Number(x.nilai), 0);
      return r2((sa ? Number(sa.nilai) : Number(a.harga_perolehan)) + kor);
    };
    if (!adaSaldoAwal && tp >= dari && tp <= sampai) {
      const st = keadaanPada(a, m, tp);
      out.push({ ...a, ...st, jenis: 'PEROLEHAN', tanggal: tp, nilai: r2(Number(a.harga_perolehan)), lokasi_asal: null, lokasi_tujuan: null, no_dokumen: null, keterangan: null });
    }
    for (const x of m) {
      const t = String(x.tanggal).slice(0, 10);
      if (t < dari || t > sampai) continue;
      const st = keadaanPada(a, m, t);
      out.push({
        ...a,
        ...st,
        jenis: x.jenis,
        tanggal: t,
        nilai: x.jenis === 'SALDO_AWAL' || x.jenis === 'KOREKSI_NILAI' ? r2(Number(x.nilai)) : null,
        lokasi_asal: x.jenis === 'PINDAH_LOKASI' ? [x.lokasi_lama, x.ruang_lama].filter(Boolean).join(' / ') || null : null,
        lokasi_tujuan: x.jenis === 'PINDAH_LOKASI' ? [x.lokasi_baru, x.ruang_baru].filter(Boolean).join(' / ') || null : null,
        kondisi: x.jenis === 'UBAH_KONDISI' ? x.kondisi_baru : st.kondisi,
        no_dokumen: x.no_dokumen,
        keterangan: x.keterangan,
      });
    }
    const tl = a.tanggal_pelepasan ? String(a.tanggal_pelepasan).slice(0, 10) : null;
    if (a.status === 'DILEPAS' && tl && tl >= dari && tl <= sampai) {
      const st = keadaanPada(a, m, tl);
      out.push({ ...a, ...st, jenis: 'PENGHAPUSAN', tanggal: tl, nilai: -dasar(tl), lokasi_asal: null, lokasi_tujuan: null, no_dokumen: null, keterangan: null });
    }
  }
  const urutJenis = (j) => JENIS_TRANSAKSI.indexOf(j);
  out.sort((x, y) => x.tanggal.localeCompare(y.tanggal) || urutJenis(x.jenis) - urutJenis(y.jenis) || String(x.kode_barang).localeCompare(String(y.kode_barang)) || x.nup - y.nup);
  return out;
}

// =============================================================================
// Impor pemetaan BMN (CSV/XLSX)
// =============================================================================
export const KOLOM_IMPOR = [
  { key: 'kode_aset', label: 'Kode aset SIMRS', wajib: true },
  { key: 'kode_barang', label: 'Kode barang BMN (10 digit)', wajib: true },
  { key: 'nup', label: 'NUP (kosong = otomatis)', wajib: false },
  { key: 'kondisi', label: 'Kondisi (B/RR/RB)', wajib: false },
  { key: 'kode_lokasi', label: 'Kode lokasi / ruang', wajib: false },
  { key: 'ruang', label: 'Nama ruang', wajib: false },
  { key: 'merk_tipe', label: 'Merk / tipe', wajib: false },
  { key: 'keterangan', label: 'Keterangan', wajib: false },
];
const kunciJudul = (s) => String(s ?? '').replace(/^﻿/, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const ALIAS_IMPOR = Object.fromEntries(KOLOM_IMPOR.map((k) => [k.key, new Set([kunciJudul(k.key), kunciJudul(k.label)])]));
ALIAS_IMPOR.kode_aset.add('kodeaset');
ALIAS_IMPOR.kode_barang.add('kodebarang');
ALIAS_IMPOR.kode_barang.add('kodebarangbmn');

/**
 * Impor pemetaan BMN — SEMUA baris divalidasi dulu; satu baris salah → tidak ada yang disimpan (422).
 * `uji` = hanya periksa (tanpa menyimpan).
 */
export async function imporPemetaan(buffer, namaBerkas, { uji }, userId) {
  let tabel;
  try {
    tabel = readTable(buffer, namaBerkas, { maxRows: 5000 });
  } catch (e) {
    throw BadRequest(`Berkas tidak dapat dibaca: ${e.message}`);
  }
  const rows = tabel.rows;
  let headerIdx = -1;
  let peta = {};
  for (let i = 0; i < Math.min(rows.length, 10) && headerIdx < 0; i++) {
    const p = {};
    (rows[i] ?? []).forEach((sel, ci) => {
      const kj = kunciJudul(sel);
      for (const k of Object.keys(ALIAS_IMPOR)) if (p[k] === undefined && ALIAS_IMPOR[k].has(kj)) p[k] = ci;
    });
    if (p.kode_aset !== undefined && p.kode_barang !== undefined) {
      headerIdx = i;
      peta = p;
    }
  }
  if (headerIdx < 0) throw new AppError(422, 'KOLOM_TIDAK_DITEMUKAN', 'Kolom "kode_aset" dan "kode_barang" tidak ditemukan — gunakan templat impor');
  const data = [];
  const galat = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const ambil = (k) => (peta[k] === undefined ? '' : String(r[peta[k]] ?? '').replace(/^﻿/, '').trim());
    if (KOLOM_IMPOR.every((k) => ambil(k.key) === '')) continue;
    if (data.length >= 3000) throw BadRequest('Maksimal 3000 baris per impor');
    const e = [];
    for (const k of KOLOM_IMPOR) if (looksLikeFormula(ambil(k.key))) e.push(`${k.label}: nilai diawali karakter rumus — ditolak`);
    const kodeAset = ambil('kode_aset').replace(/^'/, '');
    const kode = normalKodeBarang(ambil('kode_barang').replace(/^'/, ''));
    if (!kodeAset) e.push('Kode aset kosong');
    if (!kode) e.push('Kode barang BMN harus 10 digit (golongan 1–8)');
    const nupTeks = ambil('nup').replace(/\.0+$/, '');
    let nup = null;
    if (nupTeks) {
      if (!/^\d{1,6}$/.test(nupTeks) || Number(nupTeks) < 1) e.push('NUP harus bilangan 1–999999');
      else nup = Number(nupTeks);
    }
    const kondisiTeks = ambil('kondisi').toUpperCase().replace(/\s+/g, ' ');
    const KONDISI_ALIAS = { B: 'B', BAIK: 'B', RR: 'RR', 'RUSAK RINGAN': 'RR', RB: 'RB', 'RUSAK BERAT': 'RB' };
    const kondisi = kondisiTeks ? KONDISI_ALIAS[kondisiTeks] : null;
    if (kondisiTeks && !kondisi) e.push('Kondisi harus B / RR / RB');
    const panjang = { kode_lokasi: 40, ruang: 120, merk_tipe: 150, keterangan: 255 };
    for (const [k, n] of Object.entries(panjang)) if (ambil(k).length > n) e.push(`${KOLOM_IMPOR.find((x) => x.key === k).label} maksimal ${n} karakter`);
    const baris = i + 1;
    if (e.length) galat.push({ baris, pesan: e.join('; ') });
    data.push({ baris, kode_aset: kodeAset, kode_barang: kode, nup, kondisi, kode_lokasi: ambil('kode_lokasi') || null, ruang: ambil('ruang') || null, merk_tipe: ambil('merk_tipe') || null, keterangan: ambil('keterangan') || null });
  }
  if (!data.length) throw BadRequest('Berkas tidak berisi data di bawah baris judul');

  // Validasi silang: kode aset ada, aset tidak ganda, NUP tidak ganda di berkas.
  const kodeList = [...new Set(data.map((d) => d.kode_aset).filter(Boolean))];
  const aset = kodeList.length ? await query('SELECT id, kode FROM aset_tetap WHERE kode IN (?)', [kodeList]) : [];
  const asetMap = new Map(aset.map((a) => [a.kode, a.id]));
  const seenAset = new Map();
  const seenNup = new Map();
  for (const d of data) {
    if (d.kode_aset && !asetMap.has(d.kode_aset)) galat.push({ baris: d.baris, pesan: `Aset ${d.kode_aset} tidak ditemukan` });
    if (d.kode_aset && seenAset.has(d.kode_aset)) galat.push({ baris: d.baris, pesan: `Aset ${d.kode_aset} muncul dua kali (juga baris ${seenAset.get(d.kode_aset)})` });
    seenAset.set(d.kode_aset, d.baris);
    if (d.kode_barang && d.nup) {
      const k = `${d.kode_barang}#${d.nup}`;
      if (seenNup.has(k)) galat.push({ baris: d.baris, pesan: `Kode barang ${d.kode_barang} NUP ${d.nup} ganda (juga baris ${seenNup.get(k)})` });
      seenNup.set(k, d.baris);
    }
  }
  if (galat.length) {
    galat.sort((a, b) => a.baris - b.baris);
    throw new AppError(422, 'IMPOR_DITOLAK', `${galat.length} galat pada berkas — tidak ada data yang disimpan`, { galat: galat.slice(0, 200) });
  }

  // Simpan dalam satu transaksi (galat basis data, mis. NUP bentrok dengan data lain → semua batal).
  let tambah = 0;
  let ubah = 0;
  const peringatan = [];
  const jalan = async (conn) => {
    for (const d of data) {
      try {
        const r = await simpanBmn(asetMap.get(d.kode_aset), { kode_barang: d.kode_barang, nup: d.nup, kondisi: d.kondisi ?? undefined, kode_lokasi: d.kode_lokasi ?? undefined, ruang: d.ruang ?? undefined, merk_tipe: d.merk_tipe ?? undefined, keterangan: d.keterangan ?? undefined }, userId, conn);
        if (r.baru) tambah += 1;
        else ubah += 1;
        if (r.peringatan) peringatan.push({ baris: d.baris, pesan: r.peringatan });
      } catch (e) {
        throw new AppError(e.status === 409 ? 409 : 422, 'IMPOR_DITOLAK', `Baris ${d.baris}: ${e.message}`, { galat: [{ baris: d.baris, pesan: e.message }] });
      }
    }
    if (uji) throw new UjiSelesai();
  };
  try {
    await transaction(jalan);
  } catch (e) {
    if (!(e instanceof UjiSelesai)) throw e;
  }
  return { nama_berkas: namaBerkas, uji: Boolean(uji), total: data.length, tambah, ubah, peringatan };
}

/** Penanda pembatalan transaksi uji coba (dry-run). */
class UjiSelesai extends Error {}
