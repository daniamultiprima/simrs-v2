/**
 * JURNAL OTOMATIS PERGERAKAN STOK — mendengar event `stok.mutasi` { mutasiIds }
 * (dikirim farmasi/stok.service setiap transaksi yang menulis kartu stok, setelah commit).
 *
 *  Kategori (dari jenis + ref_tipe kartu stok)    Jurnal (nilai = qty × harga beli batch)
 *  BMHP_PASIEN    KELUAR ref BMHP / RETUR BMHP_RETUR   Dr HPP.<jenis>                / Cr PERSEDIAAN.<jenis>  (retur: dibalik)
 *  PEMAKAIAN_UNIT KELUAR ref PEMAKAIAN                  Dr STOK.BEBAN_PEMAKAIAN (unit) / Cr PERSEDIAAN.<jenis>
 *  PEMUSNAHAN     RUSAK_EXPIRED                         Dr STOK.BEBAN_RUSAK           / Cr PERSEDIAAN.<jenis>
 *  OPNAME         PENYESUAIAN ref OPNAME   kurang:      Dr STOK.SELISIH_KURANG        / Cr PERSEDIAAN.<jenis>
 *                                          lebih:       Dr PERSEDIAAN.<jenis>         / Cr STOK.SELISIH_LEBIH
 *  TRANSFER       TRANSFER_KELUAR / TRANSFER_MASUK      Dr PERSEDIAAN (tujuan) / Cr PERSEDIAAN (asal)
 *                                                       — DILEWATI bila akun asal = tujuan (tanpa efek laba rugi)
 *
 * Sifat (sama dengan posting.js):
 *  - IDEMPOTEN: satu jurnal per (kategori, id mutasi terkecil); setiap baris kartu stok yang sudah
 *    diproses ditandai di `akuntansi_stok_jurnal` → posting ulang tidak pernah dobel.
 *  - Jurnal selalu SEIMBANG (dicek createJurnal); transfer dinilai dengan harga batch asal untuk
 *    kedua sisi sehingga debit = kredit.
 *  - Gagal (mis. pemetaan belum diatur) → akuntansi_posting_gagal, bisa diposting ulang dari UI.
 *  - Mutasi lain (resep → HPP_RESEP, penerimaan → PENERIMAAN_*, retur pemasok) dijurnal modul lain.
 */
import { query } from '../../db/pool.js';
import { AppError } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { createJurnal, cr, dr, resolveAkun } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { runPosting } from './posting.js';

export const KATEGORI_STOK = ['BMHP_PASIEN', 'PEMAKAIAN_UNIT', 'PEMUSNAHAN', 'OPNAME', 'TRANSFER'];

const LABEL = {
  BMHP_PASIEN: 'HPP pemakaian BMHP/alkes pasien',
  PEMAKAIAN_UNIT: 'Beban pemakaian barang unit',
  PEMUSNAHAN: 'Pemusnahan persediaan rusak/kedaluwarsa',
  OPNAME: 'Selisih stock opname',
  TRANSFER: 'Transfer persediaan antar depo/gudang',
};

/** Kategori jurnal satu baris kartu stok (null = tidak dijurnal di sini). Fungsi murni. */
export function kategoriMutasi(m) {
  const ref = String(m.ref_tipe ?? '').toUpperCase();
  if (m.jenis === 'KELUAR' && ref === 'BMHP') return 'BMHP_PASIEN';
  if (m.jenis === 'RETUR' && ref === 'BMHP_RETUR') return 'BMHP_PASIEN';
  if (m.jenis === 'KELUAR' && ref === 'PEMAKAIAN') return 'PEMAKAIAN_UNIT';
  if (m.jenis === 'RUSAK_EXPIRED') return 'PEMUSNAHAN';
  if (m.jenis === 'PENYESUAIAN' && ref === 'OPNAME') return 'OPNAME';
  if (m.jenis === 'TRANSFER_KELUAR' || m.jenis === 'TRANSFER_MASUK') return 'TRANSFER';
  return null;
}

/** Kunci persediaan per jenis barang (LINEN → non-medis). */
const kunciPersediaan = (jenis) => [`PERSEDIAAN.${jenis}`, ...(['OBAT', 'BMHP', 'ALKES'].includes(jenis) ? ['PERSEDIAAN.OBAT'] : []), 'PERSEDIAAN.NON_MEDIS'];

/**
 * Nilai bertanda (sen) per baris: qty × harga beli batch. Transfer: baris MASUK dinilai dengan
 * harga baris KELUAR pasangannya (barang + batch sama) agar kedua sisi tepat sama.
 * Fungsi murni — diuji langsung.
 * @param {Array<{id:number, jenis:string, barang_id:number, no_batch:string, qty:number, harga:number}>} rows
 * @returns {Map<number, number>} id → nilai (sen, bertanda sesuai qty)
 */
export function nilaiBaris(rows, kategori) {
  const out = new Map();
  if (kategori !== 'TRANSFER') {
    for (const r of rows) out.set(r.id, Math.round(Number(r.qty) * Number(r.harga) * 100));
    return out;
  }
  const kelompok = new Map();
  for (const r of rows) {
    const k = `${r.barang_id}|${r.no_batch}`;
    if (!kelompok.has(k)) kelompok.set(k, { keluar: [], masuk: [] });
    kelompok.get(k)[Number(r.qty) < 0 ? 'keluar' : 'masuk'].push(r);
  }
  for (const [k, g] of kelompok) {
    const nilaiKeluar = g.keluar.reduce((a, r) => a + Math.round(-Number(r.qty) * Number(r.harga) * 100), 0);
    const qtyKeluar = g.keluar.reduce((a, r) => a - Number(r.qty), 0);
    const qtyMasuk = g.masuk.reduce((a, r) => a + Number(r.qty), 0);
    if (Math.round(qtyKeluar * 100) !== Math.round(qtyMasuk * 100)) {
      throw new AppError(422, 'TRANSFER_TIDAK_LENGKAP', `Transfer barang/batch ${k}: jumlah keluar (${qtyKeluar}) ≠ masuk (${qtyMasuk})`);
    }
    for (const r of g.keluar) out.set(r.id, -Math.round(-Number(r.qty) * Number(r.harga) * 100));
    // Bagi nilai keluar ke baris masuk sebanding qty; sisa pembulatan ke baris terakhir.
    let sisa = nilaiKeluar;
    g.masuk.forEach((r, i) => {
      const v = i === g.masuk.length - 1 ? sisa : Math.round((nilaiKeluar * Number(r.qty)) / qtyMasuk);
      out.set(r.id, v);
      sisa -= v;
    });
  }
  return out;
}

/** Ambil baris kartu stok + harga beli batch yang BELUM dijurnal (penanda aktif). */
async function barisBelumDijurnal(conn, ids) {
  if (!ids.length) return [];
  return query(
    `SELECT m.id, m.barang_id, m.unit_id, m.no_batch, m.jenis, m.qty, m.ref_tipe, m.ref_id, m.keterangan, m.created_at,
            b.jenis AS barang_jenis, b.nama AS barang_nama,
            COALESCE(NULLIF(s.harga_beli, 0), b.harga_beli, 0) AS harga
       FROM stok_mutasi m
       JOIN barang b ON b.id = m.barang_id
       LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
      WHERE m.id IN (?)
        AND NOT EXISTS (SELECT 1 FROM akuntansi_stok_jurnal x LEFT JOIN jurnal j ON j.id = x.jurnal_id
                         WHERE x.mutasi_id = m.id AND (x.jurnal_id IS NULL OR j.status IN ('DRAFT','DIAJUKAN','POSTED')))
      ORDER BY m.id`,
    [ids],
    conn,
  );
}

/** Susun baris jurnal (sen) untuk satu kategori. */
async function susunBaris(conn, kategori, rows, nilai) {
  const lines = [];
  for (const r of rows) {
    const v = nilai.get(r.id) ?? 0; // bertanda: negatif = stok keluar
    if (!v) continue;
    const unitId = r.unit_id;
    const persediaan = await resolveAkun(conn, kunciPersediaan(r.barang_jenis), unitId);
    const rp = fromSen(Math.abs(v));
    const ket = r.barang_nama ? String(r.barang_nama).slice(0, 120) : undefined;
    switch (kategori) {
      case 'BMHP_PASIEN': {
        // Keluar (v<0): Dr HPP / Cr Persediaan. Retur (v>0): kebalikannya.
        const hpp = await resolveAkun(conn, [`HPP.${r.barang_jenis}`, 'HPP.BMHP', 'HPP.OBAT'], unitId);
        lines.push(dr(hpp, fromSen(-v), { unitId }), cr(persediaan, fromSen(-v), { unitId }));
        break;
      }
      case 'PEMAKAIAN_UNIT': {
        const beban = await resolveAkun(conn, [`STOK.BEBAN_PEMAKAIAN.${r.barang_jenis}`, 'STOK.BEBAN_PEMAKAIAN'], unitId);
        lines.push(dr(beban, fromSen(-v), { unitId, keterangan: ket }), cr(persediaan, fromSen(-v), { unitId }));
        break;
      }
      case 'PEMUSNAHAN': {
        const beban = await resolveAkun(conn, [`STOK.BEBAN_RUSAK.${r.barang_jenis}`, 'STOK.BEBAN_RUSAK'], unitId);
        lines.push(dr(beban, fromSen(-v), { unitId, keterangan: ket }), cr(persediaan, fromSen(-v), { unitId }));
        break;
      }
      case 'OPNAME': {
        if (v < 0) {
          const beban = await resolveAkun(conn, ['STOK.SELISIH_KURANG'], unitId);
          lines.push(dr(beban, rp, { unitId, keterangan: ket }), cr(persediaan, rp, { unitId }));
        } else {
          const lebih = await resolveAkun(conn, ['STOK.SELISIH_LEBIH'], unitId);
          lines.push(dr(persediaan, rp, { unitId }), cr(lebih, rp, { unitId, keterangan: ket }));
        }
        break;
      }
      case 'TRANSFER':
        lines.push(dr(persediaan, fromSen(v), { unitId }));
        break;
      default:
        break;
    }
  }
  return lines;
}

/** Transfer tanpa efek akuntansi: saldo bersih per akun (abaikan unit) semuanya nol. */
function transferNetral(lines) {
  const net = new Map();
  for (const l of lines) net.set(l.akunId, (net.get(l.akunId) ?? 0) + l.debit - l.kredit);
  return [...net.values()].every((v) => v === 0);
}

async function tandai(conn, rows, nilai, kategori, jurnalId) {
  if (!rows.length) return;
  await query(
    `INSERT INTO akuntansi_stok_jurnal (mutasi_id, kategori, jurnal_id, nilai) VALUES ?
     ON DUPLICATE KEY UPDATE kategori = VALUES(kategori), jurnal_id = VALUES(jurnal_id), nilai = VALUES(nilai)`,
    [rows.map((r) => [r.id, kategori, jurnalId, fromSen(nilai.get(r.id) ?? 0)])],
    conn,
  );
}

/** Posting satu kategori untuk sekumpulan id mutasi. */
async function postKategori(kategori, ids, payload) {
  const kunci = Math.min(...ids);
  return runPosting(`STOK_${kategori}`, 'stok_mutasi', kunci, async (conn) => {
    // Kunci baris kartu stok yang diproses (urut id) → dua posting bersamaan tidak dobel.
    await query('SELECT id FROM stok_mutasi WHERE id IN (?) ORDER BY id FOR UPDATE', [ids], conn);
    const rows = (await barisBelumDijurnal(conn, ids)).filter((r) => kategoriMutasi(r) === kategori);
    if (!rows.length) return 'SKIP';
    const nilai = nilaiBaris(rows, kategori);
    const lines = await susunBaris(conn, kategori, rows, nilai);
    const total = lines.reduce((a, l) => a + l.debit, 0);
    if (!total || (kategori === 'TRANSFER' && transferNetral(lines))) {
      await tandai(conn, rows, nilai, kategori, null);
      return 'KOSONG';
    }
    const contoh = rows[0];
    const ref = contoh.keterangan ? ` — ${String(contoh.keterangan).slice(0, 120)}` : '';
    const j = await createJurnal(conn, {
      tanggal: String(contoh.created_at ?? formatDate()).slice(0, 10),
      jenis: 'OTOMATIS',
      sumber: `STOK_${kategori}`,
      refTipe: 'stok_mutasi',
      refId: kunci,
      keterangan: `${LABEL[kategori]}${ref}${rows.length > 1 ? ` (${rows.length} baris kartu stok)` : ''}`,
      lines,
      fallbackPeriodeBuka: true,
    });
    await tandai(conn, rows, nilai, kategori, j.id);
    return 'POSTED';
  }, payload);
}

/**
 * Posting jurnal untuk baris kartu stok tertentu (payload event `stok.mutasi`).
 * @returns {Promise<Record<string,string>>} hasil per kategori
 */
export async function postStokMutasi(payload) {
  const ids = [...new Set((payload?.mutasiIds ?? []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!ids.length) return {};
  const rows = await query('SELECT id, jenis, ref_tipe FROM stok_mutasi WHERE id IN (?)', [ids]);
  const perKategori = new Map();
  for (const r of rows) {
    const k = kategoriMutasi(r);
    if (!k) continue;
    if (!perKategori.has(k)) perKategori.set(k, []);
    perKategori.get(k).push(r.id);
  }
  const hasil = {};
  for (const [k, list] of perKategori) hasil[k] = await postKategori(k, list, { mutasiIds: list });
  return hasil;
}

/** Kondisi SQL kategori stok yang dijurnal modul ini. */
const KATEGORI_SQL = `((m.jenis = 'KELUAR' AND m.ref_tipe IN ('BMHP','PEMAKAIAN')) OR (m.jenis = 'RETUR' AND m.ref_tipe = 'BMHP_RETUR')
   OR m.jenis = 'RUSAK_EXPIRED' OR (m.jenis = 'PENYESUAIAN' AND m.ref_tipe = 'OPNAME') OR m.jenis IN ('TRANSFER_KELUAR','TRANSFER_MASUK'))`;

/** Mutasi stok dalam rentang tanggal yang belum dijurnal (ringkasan per tanggal & kategori). */
export async function stokBelumDijurnal(dari, sampai, conn) {
  const rows = await query(
    `SELECT m.id, m.jenis, m.ref_tipe, DATE(m.created_at) AS tanggal, m.created_by
       FROM stok_mutasi m
      WHERE m.created_at >= ? AND m.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND ${KATEGORI_SQL}
        AND NOT EXISTS (SELECT 1 FROM akuntansi_stok_jurnal x LEFT JOIN jurnal j ON j.id = x.jurnal_id
                         WHERE x.mutasi_id = m.id AND (x.jurnal_id IS NULL OR j.status IN ('DRAFT','DIAJUKAN','POSTED')))
      ORDER BY m.id LIMIT 5000`,
    [dari, sampai],
    conn,
  );
  const grup = new Map();
  for (const r of rows) {
    const k = kategoriMutasi(r);
    // Transfer harus diposting berpasangan (keluar + masuk) → dikelompokkan per tanggal & pembuat.
    const key = `${r.tanggal}|${k}|${k === 'TRANSFER' ? r.created_by ?? '' : ''}`;
    if (!grup.has(key)) grup.set(key, { tanggal: r.tanggal, kategori: k, ids: [] });
    grup.get(key).ids.push(r.id);
  }
  return [...grup.values()];
}

/** Posting ulang semua mutasi stok yang belum dijurnal dalam rentang tanggal. */
export async function postingUlangStok(dari, sampai) {
  const hasil = { POSTED: 0, SKIP: 0, GAGAL: 0, KOSONG: 0 };
  for (const g of await stokBelumDijurnal(dari, sampai)) {
    const h = await postKategori(g.kategori, g.ids, { mutasiIds: g.ids });
    hasil[h ?? 'POSTED'] = (hasil[h ?? 'POSTED'] ?? 0) + 1;
  }
  return hasil;
}
