/**
 * IMPOR PESANAN e-KATALOG v6 / INAPROC → PURCHASE ORDER LOGISTIK (N3-19, migrasi 753).
 *
 * Dasar: Perpres 16/2018 jo. 12/2021 (e-purchasing katalog elektronik), Kepka LKPP 177/2024 (Katalog v6).
 * Tidak ada API INAPROC untuk SIMRS → petugas mengunduh rincian pesanan (paket) dari aplikasi Katalog
 * Elektronik lalu mengunggahnya di sini (CSV/XLSX).
 *
 * ASUMSI FORMAT (spesifikasi ekspor pesanan e-Katalog TIDAK dipublikasikan LKPP):
 *  - Satu baris = satu produk dalam satu paket; kolom dikenali lewat PROFIL PEMETAAN (alias judul kolom,
 *    tidak peka huruf besar/spasi/tanda baca). Profil bawaan berisi tebakan nama kolom umum:
 *    nomor paket, tanggal, nama penyedia, ID/kode produk, nama produk, kuantitas, satuan, harga satuan,
 *    ongkos kirim, total. Baris judul dicari otomatis pada 20 baris pertama.
 *  - Harga satuan katalog dianggap SUDAH TERMASUK PPN (opsi `harga_termasuk_ppn`, bawaan ya) → harga PO
 *    (DPP) = harga ÷ (1 + PPN%). Bila tidak, harga dipakai apa adanya sebagai DPP.
 *  - Ongkos kirim bersifat per paket; bila tercantum di beberapa baris paket yang sama diambil nilai
 *    terbesar (tidak dijumlah, agar tidak ganda). Ongkir TIDAK menjadi baris PO (bukan barang) — dicatat
 *    di catatan PO & riwayat paket.
 *  - Kolom "total" hanya dipakai sebagai pemeriksaan silang (peringatan bila ≠ qty × harga).
 *
 * Aturan:
 *  - Produk katalog dipetakan ke barang SIMRS (kode produk [+ penyedia]) dengan FAKTOR konversi satuan:
 *    qty barang = qty katalog × faktor; harga barang = harga DPP ÷ faktor.
 *  - Penyedia katalog dipetakan ke pemasok SIMRS.
 *  - Satu paket → satu PO DRAFT (lewat pengadaan.buatPO). Paket dengan baris bergalat/belum terpetakan
 *    TIDAK dibuat sebagian. Barang yang sama dalam satu paket digabung bila harga sama; harga berbeda → galat.
 *  - Nomor paket yang sudah menjadi PO (selain PO BATAL) tidak bisa diimpor lagi (409).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { decodeText, looksLikeFormula, parseCsv, readTable } from '../../core/spreadsheet.js';
import { normalisasiSel } from '../impor/impor.normalisasi.js';
import { buatPO } from './pengadaan.service.js';
import { PPN_DIIZINKAN, assertGudang, hitungTotal, r2 } from './logistik.common.js';

export const MAKS_BARIS = 3000;
export const MAKS_ITEM_PO = 200;
const BARIS_PRATINJAU = 500;

/** Kolom yang dikenali dari berkas pesanan. */
export const KOLOM_INAPROC = [
  { key: 'no_paket', label: 'Nomor paket / pesanan', wajib: true },
  { key: 'tanggal', label: 'Tanggal paket', wajib: false },
  { key: 'penyedia', label: 'Nama penyedia', wajib: true },
  { key: 'kode_produk', label: 'ID / kode produk katalog', wajib: true },
  { key: 'nama_produk', label: 'Nama produk', wajib: false },
  { key: 'qty', label: 'Kuantitas', wajib: true },
  { key: 'satuan', label: 'Satuan', wajib: false },
  { key: 'harga_satuan', label: 'Harga satuan', wajib: true },
  { key: 'ongkir', label: 'Ongkos kirim', wajib: false },
  { key: 'total', label: 'Total harga baris', wajib: false },
];
export const KUNCI_KOLOM = KOLOM_INAPROC.map((k) => k.key);

/** Kunci pencocokan nama penyedia: huruf kecil, tanpa tanda baca, spasi tunggal ("PT. Maju-Jaya " → "pt maju jaya"). */
export const kunciPenyedia = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 150);

/** Kunci judul kolom: tanpa spasi/tanda baca ("No. Paket" = "nopaket"). */
const kunciJudul = (s) =>
  String(s ?? '')
    .replace(/^﻿/, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

const RE_NO_PAKET = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,79}$/;

/** Ambil & normalisasi profil (kolom JSON → objek). */
export async function getProfil(id, conn) {
  const p = await queryOne('SELECT * FROM inaproc_profil WHERE id = ?', [id], conn);
  if (!p) throw NotFound('Profil pemetaan');
  const kolom = typeof p.kolom === 'string' ? JSON.parse(p.kolom) : p.kolom;
  return { ...p, kolom: kolom ?? {} };
}

// =============================================================================
// Membaca berkas
// =============================================================================
/**
 * Cari baris judul (20 baris pertama) & indeks kolom tiap field.
 * @returns {{ headerIdx:number, peta:Record<string, number> } }
 */
export function cariJudul(rows, kolomProfil) {
  const alias = Object.fromEntries(KUNCI_KOLOM.map((k) => [k, new Set((kolomProfil[k] ?? []).map(kunciJudul).filter(Boolean))]));
  let terbaik = { headerIdx: -1, peta: {}, cocok: -1 };
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const r = rows[i] ?? [];
    const peta = {};
    r.forEach((sel, ci) => {
      const kj = kunciJudul(sel);
      if (!kj) return;
      for (const k of KUNCI_KOLOM) if (peta[k] === undefined && alias[k].has(kj)) peta[k] = ci;
    });
    const wajibOk = KOLOM_INAPROC.filter((k) => k.wajib).every((k) => peta[k.key] !== undefined);
    if (wajibOk) return { headerIdx: i, peta };
    const n = Object.keys(peta).length;
    if (n > terbaik.cocok) terbaik = { headerIdx: i, peta, cocok: n };
  }
  const kurang = KOLOM_INAPROC.filter((k) => k.wajib && terbaik.peta[k.key] === undefined).map((k) => k.label);
  throw new AppError(422, 'KOLOM_TIDAK_DITEMUKAN', `Kolom wajib tidak ditemukan di berkas: ${kurang.join(', ')}. Periksa judul kolom berkas atau sesuaikan profil pemetaan kolom.`, {
    kolom_kurang: kurang,
  });
}

/** Normalisasi satu sel angka (format Indonesia/Excel) → number | { galat }. */
function angka(raw, format, teks) {
  const n = normalisasiSel(raw, 'angka', format === 'xlsx' && teks ? 'xlsx-teks' : format);
  if (n.galat) return { galat: n.galat };
  if (n.v === undefined) return { v: null };
  return { v: Number(n.v) };
}

/**
 * Urai berkas pesanan → baris terstruktur.
 * @returns {{ format:string, baris_header:number, kolom:Record<string,string|null>, baris:object[] }}
 */
export function uraiBerkas(buf, namaBerkas, kolomProfil) {
  let tabel;
  try {
    tabel = readTable(buf, namaBerkas, { maxRows: MAKS_BARIS + 25 });
  } catch (e) {
    throw BadRequest(`Berkas tidak dapat dibaca: ${e.message}`);
  }
  let rows = tabel.rows;
  let judulCocok;
  try {
    judulCocok = cariJudul(rows, kolomProfil);
  } catch (e) {
    // CSV dengan baris judul laporan di atas tabel ("Daftar Pesanan ...") membuat tebakan pemisah dari
    // baris pertama keliru → coba pemisah lain sebelum menyerah.
    if (tabel.format !== 'csv') throw e;
    const { text } = decodeText(buf);
    for (const sep of [';', ',', '\t', '|'].filter((s) => s !== tabel.delimiter)) {
      try {
        const alt = parseCsv(text, sep);
        judulCocok = cariJudul(alt, kolomProfil);
        rows = alt;
        tabel = { ...tabel, delimiter: sep };
        break;
      } catch {
        /* coba pemisah berikutnya */
      }
    }
    if (!judulCocok) throw e;
  }
  if (rows.length > MAKS_BARIS + 25) throw BadRequest(`Maksimal ${MAKS_BARIS} baris produk per berkas`);
  const { headerIdx, peta } = judulCocok;
  const selTeks = rows.selTeks ?? new Set();
  const judul = rows[headerIdx];
  const kolom = Object.fromEntries(KUNCI_KOLOM.map((k) => [k, peta[k] === undefined ? null : String(judul[peta[k]] ?? '')]));
  const baris = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] ?? [];
    const ambil = (k) => (peta[k] === undefined ? '' : String(r[peta[k]] ?? '').replace(/^﻿/, '').trim());
    const isi = KUNCI_KOLOM.map(ambil);
    if (isi.every((v) => v === '')) continue;
    if (baris.length >= MAKS_BARIS) throw BadRequest(`Maksimal ${MAKS_BARIS} baris produk per berkas`);
    const galat = [];
    const peringatan = [];
    const teks = (k) => peta[k] !== undefined && selTeks.has(`${i}:${peta[k]}`);
    for (const k of KUNCI_KOLOM) if (looksLikeFormula(ambil(k))) galat.push(`Kolom ${k}: nilai diawali karakter rumus (= + - @) — ditolak demi keamanan`);
    const b = {
      baris: i + 1,
      no_paket: ambil('no_paket').replace(/^'/, ''),
      penyedia: ambil('penyedia').slice(0, 200),
      kode_produk: ambil('kode_produk').replace(/^'/, '').slice(0, 80),
      nama_produk: ambil('nama_produk').slice(0, 255) || null,
      satuan: ambil('satuan').slice(0, 30) || null,
      tanggal: null,
      qty: null,
      harga_satuan: null,
      ongkir: 0,
      total: null,
    };
    if (!b.no_paket) galat.push('Nomor paket kosong');
    else if (!RE_NO_PAKET.test(b.no_paket)) galat.push('Nomor paket hanya boleh huruf, angka, titik, garis miring, minus, garis bawah (maks 80)');
    if (!b.penyedia) galat.push('Nama penyedia kosong');
    if (!b.kode_produk) galat.push('ID/kode produk kosong');
    const q = angka(ambil('qty'), tabel.format, teks('qty'));
    if (q.galat) galat.push(`Kuantitas: ${q.galat}`);
    else if (q.v === null || !(q.v > 0)) galat.push('Kuantitas harus lebih dari 0');
    else b.qty = q.v;
    const h = angka(ambil('harga_satuan'), tabel.format, teks('harga_satuan'));
    if (h.galat) galat.push(`Harga satuan: ${h.galat}`);
    else if (h.v === null || h.v < 0) galat.push('Harga satuan wajib diisi (≥ 0)');
    else b.harga_satuan = h.v;
    const o = angka(ambil('ongkir'), tabel.format, teks('ongkir'));
    if (o.galat) galat.push(`Ongkos kirim: ${o.galat}`);
    else if (o.v !== null && o.v < 0) galat.push('Ongkos kirim tidak boleh negatif');
    else b.ongkir = o.v ?? 0;
    const t = angka(ambil('total'), tabel.format, teks('total'));
    if (t.galat) peringatan.push(`Total: ${t.galat}`);
    else if (t.v !== null) {
      b.total = t.v;
      if (b.qty !== null && b.harga_satuan !== null && Math.abs(r2(b.qty * b.harga_satuan) - t.v) > 1) {
        peringatan.push(`Total di berkas (${t.v}) ≠ kuantitas × harga (${r2(b.qty * b.harga_satuan)})`);
      }
    }
    const tg = ambil('tanggal');
    if (tg) {
      const d = normalisasiSel(tg.replace(/\s.*$/, ''), 'tanggal', tabel.format);
      if (d.galat) peringatan.push(`Tanggal: ${d.galat}`);
      else b.tanggal = d.v;
    }
    b.galat = galat;
    b.peringatan = peringatan;
    baris.push(b);
  }
  if (!baris.length) throw BadRequest('Berkas tidak berisi baris produk di bawah baris judul');
  return { format: tabel.format, baris_header: headerIdx + 1, kolom, baris };
}

// =============================================================================
// Pemetaan & pengelompokan per paket
// =============================================================================
/**
 * Petakan baris ke barang/pemasok & kelompokkan per paket.
 * @param {object[]} baris hasil uraiBerkas
 * @param {{ ppn_persen:number, harga_termasuk_ppn:boolean }} opsi
 */
export async function susunPaket(baris, { ppn_persen, harga_termasuk_ppn }, conn) {
  const kunciSet = [...new Set(baris.map((b) => kunciPenyedia(b.penyedia)).filter(Boolean))];
  const kodeSet = [...new Set(baris.map((b) => b.kode_produk).filter(Boolean))];
  const [petaPenyedia, petaProduk] = await Promise.all([
    kunciSet.length
      ? query(
          `SELECT pp.penyedia_kunci, pp.pemasok_id, ps.nama AS pemasok_nama, ps.aktif AS pemasok_aktif, ps.deleted_at AS pemasok_hapus
             FROM inaproc_peta_penyedia pp JOIN pemasok ps ON ps.id = pp.pemasok_id WHERE pp.penyedia_kunci IN (?)`,
          [kunciSet],
          conn,
        )
      : [],
    kodeSet.length
      ? query(
          `SELECT m.kode_produk, m.penyedia_kunci, m.barang_id, m.faktor, b.kode AS barang_kode, b.nama AS barang_nama, b.satuan AS barang_satuan,
                  b.aktif AS barang_aktif, b.deleted_at AS barang_hapus
             FROM inaproc_peta_produk m JOIN barang b ON b.id = m.barang_id WHERE m.kode_produk IN (?)`,
          [kodeSet],
          conn,
        )
      : [],
  ]);
  const penyediaMap = new Map(petaPenyedia.map((p) => [p.penyedia_kunci, p]));
  const produkMap = new Map(petaProduk.map((p) => [`${p.kode_produk}|${p.penyedia_kunci}`, p]));
  const pembagiPpn = harga_termasuk_ppn ? 1 + Number(ppn_persen) / 100 : 1;

  const paketMap = new Map();
  for (const b of baris) {
    const kp = kunciPenyedia(b.penyedia);
    const m = produkMap.get(`${b.kode_produk}|${kp}`) ?? produkMap.get(`${b.kode_produk}|`) ?? null;
    b.barang = m ? { id: m.barang_id, kode: m.barang_kode, nama: m.barang_nama, satuan: m.barang_satuan, faktor: Number(m.faktor) } : null;
    if (!b.galat.length) {
      if (!m) b.galat.push('Produk belum dipetakan ke barang SIMRS');
      else if (m.barang_hapus || !Number(m.barang_aktif)) b.galat.push(`Barang ${m.barang_nama} sudah tidak aktif — ubah pemetaan produk`);
      else {
        const faktor = Number(m.faktor);
        const qtyBarang = b.qty * faktor;
        if (Math.abs(qtyBarang - r2(qtyBarang)) > 1e-6) b.galat.push(`Kuantitas setelah konversi (${qtyBarang}) melebihi 2 desimal — periksa faktor konversi`);
        b.qty_barang = r2(qtyBarang);
        b.harga_barang = r2(b.harga_satuan / pembagiPpn / faktor);
        if (b.qty_barang <= 0) b.galat.push('Kuantitas setelah konversi = 0');
      }
    }
    b.status = b.galat.length ? (b.galat.length === 1 && b.galat[0] === 'Produk belum dipetakan ke barang SIMRS' ? 'BELUM_TERPETAKAN' : 'GALAT') : 'TERPETAKAN';

    const no = b.no_paket || '(tanpa nomor)';
    if (!paketMap.has(no)) paketMap.set(no, { no_paket: no, baris: [], penyedia: new Set(), tanggal: null, ongkir: 0, total_katalog: 0 });
    const p = paketMap.get(no);
    p.baris.push(b);
    if (b.penyedia) p.penyedia.add(b.penyedia);
    if (!p.tanggal && b.tanggal) p.tanggal = b.tanggal;
    p.ongkir = Math.max(p.ongkir, Number(b.ongkir ?? 0));
    if (b.qty !== null && b.harga_satuan !== null) p.total_katalog = r2(p.total_katalog + r2(b.qty * b.harga_satuan));
  }

  const nomor = [...paketMap.keys()].filter((n) => RE_NO_PAKET.test(n));
  const sudah = nomor.length
    ? await query(
        `SELECT ip.no_paket, ip.po_id, ip.created_at, po.no_po, po.status AS po_status,
                ip.po_id IS NULL AND ip.created_at < NOW() - INTERVAL 10 MINUTE AS klaim_basi
           FROM inaproc_paket ip LEFT JOIN logistik_po po ON po.id = ip.po_id WHERE ip.no_paket IN (?)`,
        [nomor],
        conn,
      )
    : [];
  const sudahMap = new Map(sudah.map((s) => [s.no_paket, s]));

  const paket = [];
  for (const p of paketMap.values()) {
    const galat = [];
    const penyediaList = [...p.penyedia];
    if (penyediaList.length > 1) galat.push(`Satu paket berisi lebih dari satu penyedia: ${penyediaList.join(', ')}`);
    const penyedia = penyediaList[0] ?? null;
    const pm = penyedia ? penyediaMap.get(kunciPenyedia(penyedia)) : null;
    if (penyedia && !pm) galat.push(`Penyedia "${penyedia}" belum dipetakan ke pemasok SIMRS`);
    else if (pm && (pm.pemasok_hapus || !Number(pm.pemasok_aktif))) galat.push(`Pemasok ${pm.pemasok_nama} tidak aktif — ubah pemetaan penyedia`);
    const barisGalat = p.baris.filter((b) => b.galat.length);
    if (barisGalat.length) galat.push(`${barisGalat.length} baris bergalat / belum terpetakan (baris ${barisGalat.slice(0, 10).map((b) => b.baris).join(', ')}${barisGalat.length > 10 ? ', …' : ''})`);

    // Gabungkan barang yang sama (harga sama) — harga berbeda tidak bisa satu baris PO.
    const items = new Map();
    for (const b of p.baris) {
      if (b.galat.length) continue;
      const it = items.get(b.barang.id);
      if (!it) items.set(b.barang.id, { barang_id: b.barang.id, kode: b.barang.kode, nama: b.barang.nama, satuan: b.barang.satuan, qty: b.qty_barang, harga: b.harga_barang, baris: [b.baris] });
      else if (it.harga !== b.harga_barang) {
        galat.push(`Barang ${b.barang.nama} muncul dengan harga berbeda (Rp ${it.harga} pada baris ${it.baris[0]} vs Rp ${b.harga_barang} pada baris ${b.baris}) — samakan harga atau pecah paket`);
      } else {
        it.qty = r2(it.qty + b.qty_barang);
        it.baris.push(b.baris);
      }
    }
    const itemList = [...items.values()];
    if (itemList.length > MAKS_ITEM_PO) galat.push(`Paket berisi ${itemList.length} barang (maks ${MAKS_ITEM_PO} per PO)`);
    const perkiraan = hitungTotal(itemList.map((i) => ({ qty: i.qty, hargaNet: i.harga })), ppn_persen);

    const s = sudahMap.get(p.no_paket);
    const sudahDiimpor = s && ((s.po_id && s.po_status !== 'BATAL') || (!s.po_id && !Number(s.klaim_basi)));
    let status = galat.length ? 'GALAT' : 'SIAP';
    if (sudahDiimpor) status = 'SUDAH_DIIMPOR';
    paket.push({
      no_paket: p.no_paket,
      penyedia,
      pemasok: pm ? { id: pm.pemasok_id, nama: pm.pemasok_nama } : null,
      tanggal: p.tanggal,
      jumlah_baris: p.baris.length,
      total_katalog: p.total_katalog,
      ongkir: p.ongkir,
      items: itemList,
      perkiraan_po: perkiraan,
      status,
      galat: sudahDiimpor ? [s.po_id ? `Paket sudah diimpor menjadi ${s.no_po}` : 'Paket sedang diproses petugas lain', ...galat] : galat,
      sudah: sudahDiimpor ? { po_id: s.po_id, no_po: s.no_po, po_status: s.po_status } : null,
    });
  }
  return paket;
}

/** Pratinjau berkas (tanpa menyimpan). */
export async function periksa({ buffer, namaBerkas, profilId, ppn_persen, harga_termasuk_ppn }) {
  if (!PPN_DIIZINKAN.includes(Number(ppn_persen))) throw BadRequest(`Tarif PPN harus salah satu dari ${PPN_DIIZINKAN.join(', ')}%`);
  const profil = await getProfil(profilId);
  const hasil = uraiBerkas(buffer, namaBerkas, profil.kolom);
  const paket = await susunPaket(hasil.baris, { ppn_persen: Number(ppn_persen), harga_termasuk_ppn });
  const ringkas = (b) => ({
    baris: b.baris, no_paket: b.no_paket, penyedia: b.penyedia, kode_produk: b.kode_produk, nama_produk: b.nama_produk, satuan: b.satuan,
    qty: b.qty, harga_satuan: b.harga_satuan, barang: b.barang, qty_barang: b.qty_barang ?? null, harga_barang: b.harga_barang ?? null,
    status: b.status, galat: b.galat, peringatan: b.peringatan,
  });
  // Baris bermasalah diprioritaskan di pratinjau (dibatasi agar respons tidak membengkak).
  const urut = [...hasil.baris].sort((a, b) => Number(a.status === 'TERPETAKAN') - Number(b.status === 'TERPETAKAN') || a.baris - b.baris);
  return {
    nama_berkas: namaBerkas,
    format: hasil.format,
    baris_header: hasil.baris_header,
    kolom: hasil.kolom,
    profil: { id: profil.id, nama: profil.nama },
    ppn_persen: Number(ppn_persen),
    harga_termasuk_ppn,
    total_baris: hasil.baris.length,
    terpetakan: hasil.baris.filter((b) => b.status === 'TERPETAKAN').length,
    belum_terpetakan: hasil.baris.filter((b) => b.status === 'BELUM_TERPETAKAN').length,
    bergalat: hasil.baris.filter((b) => b.status === 'GALAT').length,
    paket,
    baris: urut.slice(0, BARIS_PRATINJAU).map(ringkas),
    baris_terpotong: urut.length > BARIS_PRATINJAU,
  };
}

// =============================================================================
// Proses → PO
// =============================================================================
/**
 * Klaim nomor paket (UNIQUE) sebelum membuat PO agar dua proses bersamaan tidak membuat PO ganda.
 * Klaim lama yang PO-nya BATAL, atau klaim tanpa PO > 10 menit (proses terhenti), boleh diambil alih.
 * @returns {Promise<{ ok:true, id:number } | { ok:false, pesan:string }>}
 */
async function klaimPaket(p, imporId, userId) {
  return transaction(async (conn) => {
    const ada = await queryOne(
      `SELECT ip.id, ip.po_id, po.no_po, po.status AS po_status, ip.po_id IS NULL AND ip.created_at < NOW() - INTERVAL 10 MINUTE AS basi
         FROM inaproc_paket ip LEFT JOIN logistik_po po ON po.id = ip.po_id WHERE ip.no_paket = ? FOR UPDATE`,
      [p.no_paket],
      conn,
    );
    if (ada) {
      const bisaAmbil = (ada.po_id && ada.po_status === 'BATAL') || (!ada.po_id && Number(ada.basi));
      if (!bisaAmbil) return { ok: false, pesan: ada.po_id ? `Paket sudah diimpor menjadi ${ada.no_po}` : 'Paket sedang diproses petugas lain' };
      await query('DELETE FROM inaproc_paket WHERE id = ?', [ada.id], conn);
    }
    try {
      const r = await query(
        `INSERT INTO inaproc_paket (no_paket, impor_id, po_id, penyedia_nama, tanggal_paket, jumlah_baris, total_katalog, ongkir, created_by)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
        [p.no_paket, imporId, p.penyedia, p.tanggal, p.jumlah_baris, p.total_katalog, p.ongkir, userId],
        conn,
      );
      return { ok: true, id: r.insertId };
    } catch (e) {
      if (e?.code === 'ER_DUP_ENTRY') return { ok: false, pesan: 'Paket sedang diproses petugas lain' };
      throw e;
    }
  });
}

const rp = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n ?? 0));

/**
 * Proses berkas: buat PO DRAFT untuk paket terpilih.
 * Semua paket terpilih WAJIB berstatus SIAP (422 bila bergalat, 409 bila sudah diimpor) —
 * tidak ada PO yang dibuat bila pemeriksaan awal gagal.
 */
export async function proses({ buffer, namaBerkas, profilId, gudang_id, ppn_persen, harga_termasuk_ppn, paket: pilihan, tanggal_kirim }, user) {
  await assertGudang(gudang_id);
  const cek = await periksa({ buffer, namaBerkas, profilId, ppn_persen, harga_termasuk_ppn });
  const byNo = new Map(cek.paket.map((p) => [p.no_paket, p]));
  const tidakAda = pilihan.filter((n) => !byNo.has(n));
  if (tidakAda.length) throw new AppError(422, 'PAKET_TIDAK_ADA', `Paket tidak ditemukan di berkas: ${tidakAda.join(', ')}`);
  const dipilih = pilihan.map((n) => byNo.get(n));
  const sudah = dipilih.filter((p) => p.status === 'SUDAH_DIIMPOR');
  if (sudah.length) throw new AppError(409, 'PAKET_SUDAH_DIIMPOR', `Paket sudah pernah diimpor: ${sudah.map((p) => `${p.no_paket}${p.sudah?.no_po ? ` (${p.sudah.no_po})` : ''}`).join(', ')}`, { paket: sudah.map((p) => p.no_paket) });
  const galat = dipilih.filter((p) => p.status !== 'SIAP');
  if (galat.length) {
    throw new AppError(422, 'PAKET_BELUM_SIAP', `Paket belum siap dibuat PO: ${galat.map((p) => p.no_paket).join(', ')}. Lengkapi pemetaan / perbaiki berkas.`, Object.fromEntries(galat.map((p) => [p.no_paket, p.galat.join('; ')])));
  }

  const imp = await query(
    'INSERT INTO inaproc_impor (nama_berkas, profil_id, gudang_id, ppn_persen, harga_termasuk_ppn, jumlah_paket, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [namaBerkas.slice(0, 255), profilId, gudang_id, ppn_persen, harga_termasuk_ppn ? 1 : 0, dipilih.length, user.id],
  );
  const imporId = imp.insertId;
  const hasil = [];
  for (const p of dipilih) {
    const klaim = await klaimPaket(p, imporId, user.id);
    if (!klaim.ok) {
      hasil.push({ no_paket: p.no_paket, status: 'GAGAL', pesan: klaim.pesan });
      continue;
    }
    try {
      const catatan = [
        `Impor e-Katalog paket ${p.no_paket}`,
        p.penyedia ? `penyedia ${p.penyedia}` : null,
        p.tanggal ? `tgl ${p.tanggal}` : null,
        harga_termasuk_ppn ? `harga katalog termasuk PPN ${ppn_persen}%` : null,
        p.ongkir > 0 ? `ongkir Rp ${rp(p.ongkir)} tidak termasuk PO` : null,
      ].filter(Boolean).join(' · ').slice(0, 500);
      const po = await buatPO(
        { pemasok_id: p.pemasok.id, gudang_id, ppn_persen, tanggal_kirim: tanggal_kirim ?? null, catatan, items: p.items.map((i) => ({ barang_id: i.barang_id, qty: i.qty, harga: i.harga, diskon_persen: 0 })) },
        user,
      );
      await query('UPDATE inaproc_paket SET po_id = ? WHERE id = ?', [po.id, klaim.id]);
      hasil.push({ no_paket: p.no_paket, status: 'BERHASIL', po_id: po.id, no_po: po.no_po, total_katalog: p.total_katalog, total_po: p.perkiraan_po.total });
    } catch (e) {
      await query('DELETE FROM inaproc_paket WHERE id = ? AND po_id IS NULL', [klaim.id]).catch(() => {});
      hasil.push({ no_paket: p.no_paket, status: 'GAGAL', pesan: e?.message ?? 'Gagal membuat PO' });
    }
  }
  const berhasil = hasil.filter((h) => h.status === 'BERHASIL').length;
  await query('UPDATE inaproc_impor SET berhasil = ?, gagal = ?, hasil = ? WHERE id = ?', [berhasil, hasil.length - berhasil, JSON.stringify(hasil), imporId]);
  return { impor_id: imporId, nama_berkas: namaBerkas, jumlah_paket: dipilih.length, berhasil, gagal: hasil.length - berhasil, hasil };
}

/** Periksa duplikat pemetaan produk sebelum simpan (pesan 409 yang jelas). */
export async function assertProdukUnik(kodeProduk, penyediaKunci, kecualiId = 0) {
  const d = await queryOne('SELECT id FROM inaproc_peta_produk WHERE kode_produk = ? AND penyedia_kunci = ? AND id <> ?', [kodeProduk, penyediaKunci, kecualiId]);
  if (d) throw Conflict(`Pemetaan produk ${kodeProduk}${penyediaKunci ? ` untuk penyedia "${penyediaKunci}"` : ' (semua penyedia)'} sudah ada — ubah pemetaan tersebut`);
}
