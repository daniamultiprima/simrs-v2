/**
 * PERHITUNGAN SALDO & LAPORAN KEUANGAN (SAK EP).
 *
 * Konvensi tanda:
 *  - "net" akun = debit − kredit (dalam SEN). Akun bersaldo normal kredit tampil
 *    positif bila net negatif, jadi `saldo = normal === 'D' ? net : −net`.
 *  - Saldo dihitung dari jurnal EFEKTIF (POSTED & DIBATALKAN; pembaliknya ikut menetralkan).
 *
 * Laba tahun berjalan TIDAK disimpan per transaksi — dihitung dari akun pendapatan
 * & beban. Jurnal PENUTUP (tutup tahun) memindahkan saldo P&L ke Saldo Laba.
 */
import { query } from '../../db/pool.js';
import { formatDate } from '../../utils/date.js';
import { EFEKTIF } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { denganCacheJurnal } from './cache-saldo.js';

/** Semua akun (cache per request cukup: tabel kecil). */
export async function daftarAkun() {
  return query('SELECT id, kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header, aktif FROM akun ORDER BY kode');
}

/**
 * Mutasi per akun dalam rentang (inklusif). dari/sampai boleh null (tanpa batas).
 * @param {{ dari?:string|null, sampai?:string|null, tanpaPenutup?:boolean, unitId?:number }} o
 * @returns {Promise<Map<number, { d:number, k:number }>>} dalam SEN
 */
export async function mutasiAkun({ dari = null, sampai = null, tanpaPenutup = false, unitId = null } = {}) {
  const where = [`j.status IN ${EFEKTIF}`];
  const params = [];
  if (dari) {
    where.push('j.tanggal >= ?');
    params.push(dari);
  }
  if (sampai) {
    where.push('j.tanggal <= ?');
    params.push(sampai);
  }
  if (tanpaPenutup) where.push("j.jenis <> 'PENUTUP'");
  if (unitId) {
    where.push('d.unit_id = ?');
    params.push(unitId);
  }
  const sql = `SELECT d.akun_id, SUM(d.debit) AS d, SUM(d.kredit) AS k FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE ${where.join(' AND ')} GROUP BY d.akun_id`;
  // PERFORMA: agregat seluruh riwayat jurnal di-cache selama data jurnal tidak berubah (cache-saldo.js).
  const rows = await denganCacheJurnal(`mutasi:${sql}:${JSON.stringify(params)}`, () => query(sql, params));
  return new Map(rows.map((r) => [r.akun_id, { d: toSen(r.d), k: toSen(r.k) }]));
}

const net = (m) => (m ? m.d - m.k : 0);
const saldoNormal = (akun, m) => (akun.saldo_normal === 'D' ? net(m) : -net(m));
export const hariSebelum = (tgl) => {
  const d = new Date(`${tgl}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return formatDate(d);
};
const awalTahun = (tgl) => `${tgl.slice(0, 4)}-01-01`;

/** Bangun pohon (header berisi total anak) dari saldo akun detail. */
function pohon(akunList, nilaiById, filter) {
  const list = akunList.filter(filter);
  const byId = new Map(list.map((a) => [a.id, { ...a, nilai: 0, anak: [] }]));
  for (const a of list) if (!a.is_header) byId.get(a.id).nilai = nilaiById.get(a.id) ?? 0;
  // Jumlahkan dari daun ke akar (urut level menurun).
  const sorted = [...byId.values()].sort((x, y) => y.level - x.level);
  for (const n of sorted) {
    const p = n.induk_id ? byId.get(n.induk_id) : null;
    if (p) {
      p.anak.unshift(n);
      p.nilai += n.nilai;
    }
  }
  const roots = [...byId.values()].filter((n) => !n.induk_id || !byId.has(n.induk_id)).sort((a, b) => a.kode.localeCompare(b.kode));
  const sortRec = (n) => {
    n.anak.sort((a, b) => a.kode.localeCompare(b.kode));
    n.anak.forEach(sortRec);
  };
  roots.forEach(sortRec);
  return roots;
}

/** Ratakan pohon untuk tabel: [{ kode, nama, level, is_header, nilai }] (rupiah), lewati akun bernilai 0 bila diminta. */
function flatten(nodes, { sembunyikanNol = true } = {}) {
  const out = [];
  const walk = (n, depth) => {
    if (sembunyikanNol && n.nilai === 0 && !n.anak.some((c) => c.nilai !== 0)) return;
    out.push({ id: n.id, kode: n.kode, nama: n.nama, depth, is_header: Boolean(n.is_header), nilai: fromSen(n.nilai) });
    n.anak.forEach((c) => walk(c, depth + 1));
  };
  nodes.forEach((n) => walk(n, 0));
  return out;
}

// ---------------------------------------------------------------------------
// NERACA SALDO
// ---------------------------------------------------------------------------
export async function neracaSaldo(dari, sampai) {
  const [akun, awal, mutasi] = await Promise.all([daftarAkun(), mutasiAkun({ sampai: hariSebelum(dari) }), mutasiAkun({ dari, sampai })]);
  let tD = 0;
  let tK = 0;
  const rows = [];
  for (const a of akun) {
    if (a.is_header) continue;
    const s0 = net(awal.get(a.id));
    const m = mutasi.get(a.id) ?? { d: 0, k: 0 };
    const s1 = s0 + m.d - m.k;
    if (!s0 && !m.d && !m.k) continue;
    tD += m.d;
    tK += m.k;
    rows.push({
      akun_id: a.id, kode: a.kode, nama: a.nama, tipe: a.tipe, saldo_normal: a.saldo_normal,
      awal_debit: fromSen(Math.max(s0, 0)), awal_kredit: fromSen(Math.max(-s0, 0)),
      mutasi_debit: fromSen(m.d), mutasi_kredit: fromSen(m.k),
      akhir_debit: fromSen(Math.max(s1, 0)), akhir_kredit: fromSen(Math.max(-s1, 0)),
    });
  }
  const sum = (k) => fromSen(rows.reduce((a, r) => a + toSen(r[k]), 0));
  return {
    dari, sampai, rows,
    total: { awal_debit: sum('awal_debit'), awal_kredit: sum('awal_kredit'), mutasi_debit: fromSen(tD), mutasi_kredit: fromSen(tK), akhir_debit: sum('akhir_debit'), akhir_kredit: sum('akhir_kredit') },
    seimbang: tD === tK && sum('akhir_debit') === sum('akhir_kredit'),
  };
}

// ---------------------------------------------------------------------------
// BUKU BESAR
// ---------------------------------------------------------------------------
export async function bukuBesar(akunId, dari, sampai) {
  const [akun] = await query('SELECT * FROM akun WHERE id = ?', [akunId]);
  if (!akun) return null;
  const sqlAwal = `SELECT COALESCE(SUM(d.debit),0) AS d, COALESCE(SUM(d.kredit),0) AS k FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE d.akun_id = ? AND j.status IN ${EFEKTIF} AND j.tanggal < ?`;
  // PERFORMA: saldo awal = seluruh riwayat sebelum `dari` → di-cache selama jurnal tidak berubah.
  const awal = await denganCacheJurnal(`bukubesar-awal:${akunId}:${dari}`, () => query(sqlAwal, [akunId, dari]));
  const rows = await query(
    `SELECT j.id AS jurnal_id, j.no_jurnal, j.tanggal, j.jenis, j.sumber, j.keterangan AS jurnal_ket, j.status,
            d.debit, d.kredit, d.keterangan, un.nama AS unit_nama
       FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id LEFT JOIN unit un ON un.id = d.unit_id
      WHERE d.akun_id = ? AND j.status IN ${EFEKTIF} AND j.tanggal BETWEEN ? AND ?
      ORDER BY j.tanggal, j.id, d.urutan LIMIT 5000`,
    [akunId, dari, sampai],
  );
  const sign = akun.saldo_normal === 'D' ? 1 : -1;
  let saldo = sign * (toSen(awal[0].d) - toSen(awal[0].k));
  const saldoAwal = saldo;
  let tD = 0;
  let tK = 0;
  const baris = rows.map((r) => {
    const d = toSen(r.debit);
    const k = toSen(r.kredit);
    tD += d;
    tK += k;
    saldo += sign * (d - k);
    return { ...r, saldo: fromSen(saldo) };
  });
  return { akun, dari, sampai, saldo_awal: fromSen(saldoAwal), total_debit: fromSen(tD), total_kredit: fromSen(tK), saldo_akhir: fromSen(saldo), baris, terpotong: rows.length >= 5000 };
}

// ---------------------------------------------------------------------------
// LABA RUGI (periode) — tanpa jurnal penutup
// ---------------------------------------------------------------------------
async function labaRugiData(dari, sampai, akun, unitId = null) {
  const m = await mutasiAkun({ dari, sampai, tanpaPenutup: true, unitId });
  const nilai = new Map();
  for (const a of akun) if (!a.is_header && (a.tipe === 'PENDAPATAN' || a.tipe === 'BEBAN')) nilai.set(a.id, a.tipe === 'PENDAPATAN' ? -net(m.get(a.id)) : net(m.get(a.id)));
  // PKL = mutasi akun ekuitas kategori PKL (kredit positif)
  let pkl = 0;
  for (const a of akun) if (!a.is_header && a.kategori === 'PKL') pkl += -net(m.get(a.id));
  return { nilai, pkl };
}

/** Kelompokkan akun laba rugi. format 'sifat' (per jenis beban) atau 'fungsi'. */
function susunLabaRugi(akun, nilai, pkl, format) {
  const pick = (fn) => akun.filter((a) => !a.is_header && fn(a));
  const total = (list) => list.reduce((s, a) => s + (nilai.get(a.id) ?? 0), 0);
  const baris = (list) => list.map((a) => ({ kode: a.kode, nama: a.nama, nilai: fromSen(nilai.get(a.id) ?? 0) })).filter((r) => r.nilai !== 0);
  const isPajak = (a) => a.kode.startsWith('5-9');

  const pendapatanUsaha = pick((a) => a.kategori === 'PENDAPATAN_USAHA');
  const pendapatanLain = pick((a) => a.kategori === 'PENDAPATAN_LAIN');
  const pajak = pick((a) => a.tipe === 'BEBAN' && isPajak(a));
  const tPU = total(pendapatanUsaha);
  const tPL = total(pendapatanLain);
  const tPajak = total(pajak);

  const sections = [{ judul: 'Pendapatan Usaha', baris: baris(pendapatanUsaha), total: fromSen(tPU) }];
  let labaUsaha;
  let tBL;
  if (format === 'fungsi') {
    const pokok = pick((a) => a.tipe === 'BEBAN' && !isPajak(a) && (a.fungsi_beban === 'POKOK_PELAYANAN' || (!a.fungsi_beban && a.kategori === 'BEBAN_POKOK')));
    const adm = pick((a) => a.tipe === 'BEBAN' && !isPajak(a) && (a.fungsi_beban === 'ADMINISTRASI_UMUM' || (!a.fungsi_beban && a.kategori === 'BEBAN_USAHA')));
    const lain = pick((a) => a.tipe === 'BEBAN' && !isPajak(a) && !pokok.includes(a) && !adm.includes(a));
    const tPokok = total(pokok);
    const tAdm = total(adm);
    tBL = total(lain);
    sections.push({ judul: 'Beban Pokok Pelayanan', baris: baris(pokok), total: fromSen(tPokok) });
    sections.push({ judul: 'LABA KOTOR', subtotal: true, total: fromSen(tPU - tPokok) });
    sections.push({ judul: 'Beban Administrasi dan Umum', baris: baris(adm), total: fromSen(tAdm) });
    labaUsaha = tPU - tPokok - tAdm;
    sections.push({ judul: 'LABA USAHA', subtotal: true, total: fromSen(labaUsaha) });
    sections.push({ judul: 'Pendapatan Lain-lain', baris: baris(pendapatanLain), total: fromSen(tPL) });
    sections.push({ judul: 'Beban Lain-lain', baris: baris(lain), total: fromSen(tBL) });
  } else {
    const bPokok = pick((a) => a.kategori === 'BEBAN_POKOK' && !isPajak(a));
    const bUsaha = pick((a) => a.kategori === 'BEBAN_USAHA' && !isPajak(a));
    const bLain = pick((a) => a.kategori === 'BEBAN_LAIN' && !isPajak(a));
    const tBP = total(bPokok);
    const tBU = total(bUsaha);
    tBL = total(bLain);
    sections.push({ judul: 'Beban Pokok Pelayanan', baris: baris(bPokok), total: fromSen(tBP) });
    sections.push({ judul: 'Beban Usaha', baris: baris(bUsaha), total: fromSen(tBU) });
    labaUsaha = tPU - tBP - tBU;
    sections.push({ judul: 'LABA USAHA', subtotal: true, total: fromSen(labaUsaha) });
    sections.push({ judul: 'Pendapatan Lain-lain', baris: baris(pendapatanLain), total: fromSen(tPL) });
    sections.push({ judul: 'Beban Lain-lain', baris: baris(bLain), total: fromSen(tBL) });
  }
  const lsp = labaUsaha + tPL - tBL;
  sections.push({ judul: 'LABA SEBELUM PAJAK', subtotal: true, total: fromSen(lsp) });
  sections.push({ judul: 'Beban Pajak Penghasilan', baris: baris(pajak), total: fromSen(tPajak) });
  const lb = lsp - tPajak;
  sections.push({ judul: 'LABA BERSIH TAHUN/PERIODE BERJALAN', subtotal: true, utama: true, total: fromSen(lb) });
  sections.push({ judul: 'Penghasilan Komprehensif Lain', total: fromSen(pkl) });
  sections.push({ judul: 'TOTAL PENGHASILAN KOMPREHENSIF', subtotal: true, utama: true, total: fromSen(lb + pkl) });
  return { sections, laba_bersih: fromSen(lb), labaSen: lb };
}

/** Laba rugi periode; `unitId` → hanya baris jurnal yang diberi pusat biaya/pendapatan unit itu. */
export async function labaRugi(dari, sampai, format = 'sifat', unitId = null) {
  const akun = await daftarAkun();
  const { nilai, pkl } = await labaRugiData(dari, sampai, akun, unitId);
  const r = susunLabaRugi(akun, nilai, unitId ? 0 : pkl, format);
  return { dari, sampai, format, unit_id: unitId, sections: r.sections, laba_bersih: r.laba_bersih };
}

/**
 * LABA RUGI PER UNIT (matriks). Kolom mengikuti format "sifat": pendapatan usaha, beban pokok, beban usaha,
 * pendapatan lain, beban lain (termasuk pajak penghasilan). Baris jurnal tanpa unit dikumpulkan di "(tanpa unit)".
 * `alokasi` = true → beban "(tanpa unit)" (overhead) dibagi ke unit sebanding pendapatan usahanya
 * (metode sisa terbesar dalam sen → total tetap persis sama dengan laba rugi entitas).
 */
export async function labaRugiPerUnit(dari, sampai, { alokasi = false } = {}) {
  const rows = await query(
    `SELECT d.unit_id, a.tipe, a.kategori, a.kode, SUM(d.debit) AS d, SUM(d.kredit) AS k
       FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id
      WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND j.tanggal BETWEEN ? AND ? AND a.tipe IN ('PENDAPATAN','BEBAN')
      GROUP BY d.unit_id, a.tipe, a.kategori, a.kode`,
    [dari, sampai],
  );
  const unitIds = [...new Set(rows.map((r) => r.unit_id).filter(Boolean))];
  const nama = new Map(unitIds.length ? (await query('SELECT id, nama FROM unit WHERE id IN (?)', [unitIds])).map((u) => [u.id, u.nama]) : []);
  const kosong = () => ({ pu: 0, bp: 0, bu: 0, pl: 0, bl: 0 });
  const map = new Map();
  for (const r of rows) {
    const key = r.unit_id ?? 0;
    if (!map.has(key)) map.set(key, kosong());
    const g = map.get(key);
    const n = toSen(r.d) - toSen(r.k); // beban: D−K; pendapatan: −(D−K)
    if (r.tipe === 'PENDAPATAN') { if (r.kategori === 'PENDAPATAN_LAIN') g.pl -= n; else g.pu -= n; }
    else if (r.kode.startsWith('5-9') || r.kategori === 'BEBAN_LAIN') g.bl += n;
    else if (r.kategori === 'BEBAN_POKOK') g.bp += n;
    else g.bu += n;
  }
  const tanpa = map.get(0) ?? kosong();
  const units = [...map.entries()].filter(([k]) => k !== 0);
  // Alokasi overhead: beban usaha + beban lain tanpa unit, sebanding pendapatan usaha positif tiap unit.
  const alok = new Map();
  const overhead = tanpa.bu + tanpa.bl;
  const dasar = units.reduce((s, [, g]) => s + Math.max(0, g.pu), 0);
  if (alokasi && overhead !== 0 && dasar > 0) {
    let sisa = overhead;
    const bagian = units.map(([k, g]) => {
      const exact = (overhead * Math.max(0, g.pu)) / dasar;
      const lantai = Math.trunc(exact);
      sisa -= lantai;
      return { k, lantai, frac: Math.abs(exact - lantai) };
    });
    bagian.sort((a, b) => b.frac - a.frac);
    const langkah = Math.sign(sisa);
    for (let i = 0; sisa !== 0 && bagian.length; i = (i + 1) % bagian.length) { bagian[i].lantai += langkah; sisa -= langkah; }
    for (const b of bagian) alok.set(b.k, b.lantai);
  }
  const baris = (k, g, label) => {
    const laba = g.pu - g.bp - g.bu + g.pl - g.bl;
    const a = k === 0 ? (alok.size ? -overhead : 0) : (alok.get(k) ?? 0);
    return {
      unit_id: k || null,
      nama: label,
      pendapatan_usaha: fromSen(g.pu),
      beban_pokok: fromSen(g.bp),
      laba_kotor: fromSen(g.pu - g.bp),
      beban_usaha: fromSen(g.bu),
      pendapatan_lain: fromSen(g.pl),
      beban_lain: fromSen(g.bl),
      laba: fromSen(laba),
      margin: g.pu ? Math.round((laba / g.pu) * 1000) / 10 : null,
      alokasi_overhead: fromSen(a),
      laba_setelah_alokasi: fromSen(laba - a),
      _laba: laba,
    };
  };
  const list = units.map(([k, g]) => baris(k, g, nama.get(k) ?? `Unit #${k}`)).sort((a, b) => b._laba - a._laba);
  if (map.has(0)) list.push(baris(0, tanpa, '(tanpa unit)'));
  const tot = [...map.values()].reduce((t, g) => ({ pu: t.pu + g.pu, bp: t.bp + g.bp, bu: t.bu + g.bu, pl: t.pl + g.pl, bl: t.bl + g.bl }), kosong());
  const totalRow = baris(-1, tot, 'TOTAL');
  totalRow.alokasi_overhead = 0;
  totalRow.laba_setelah_alokasi = totalRow.laba;
  const strip = ({ _laba, ...r }) => r;
  const tanpaPL = Math.abs(tanpa.pu) + Math.abs(tanpa.bp) + Math.abs(tanpa.bu) + Math.abs(tanpa.pl) + Math.abs(tanpa.bl);
  const totalAbs = [...map.values()].reduce((s, g) => s + Math.abs(g.pu) + Math.abs(g.bp) + Math.abs(g.bu) + Math.abs(g.pl) + Math.abs(g.bl), 0);
  return {
    dari, sampai, alokasi: alok.size > 0,
    rows: list.map(strip),
    total: { ...strip(totalRow), unit_id: null },
    persen_tanpa_unit: totalAbs ? Math.round((tanpaPL / totalAbs) * 1000) / 10 : 0,
  };
}

/** Laba bersih (sen) periode — dipakai laporan lain. */
export async function labaBersihSen(dari, sampai) {
  const akun = await daftarAkun();
  const { nilai } = await labaRugiData(dari, sampai, akun);
  let s = 0;
  for (const a of akun) if (nilai.has(a.id)) s += a.tipe === 'PENDAPATAN' ? nilai.get(a.id) : -nilai.get(a.id);
  return s;
}

// ---------------------------------------------------------------------------
// LAPORAN POSISI KEUANGAN (per tanggal)
// ---------------------------------------------------------------------------
export async function posisiKeuangan(per) {
  const akun = await daftarAkun();
  const all = await mutasiAkun({ sampai: per });
  const tahunIni = await mutasiAkun({ dari: awalTahun(per), sampai: per });
  // Nilai disajikan: aset = net (D−K, kontra otomatis negatif); liabilitas & ekuitas = −net.
  const nilai = new Map();
  for (const a of akun) {
    if (a.is_header) continue;
    if (a.tipe === 'ASET') nilai.set(a.id, net(all.get(a.id)));
    else if (a.tipe === 'LIABILITAS' || a.tipe === 'EKUITAS') nilai.set(a.id, -net(all.get(a.id)));
  }
  // Laba (rugi) yang belum ditutup: tahun berjalan & tahun-tahun lalu.
  let plSemua = 0;
  let plTahunIni = 0;
  for (const a of akun) {
    if (a.is_header || (a.tipe !== 'PENDAPATAN' && a.tipe !== 'BEBAN')) continue;
    plSemua += -net(all.get(a.id));
    plTahunIni += -net(tahunIni.get(a.id));
  }
  const akunLabaBerjalan = akun.find((a) => a.arus_kas === 'LABA' && !a.is_header);
  const akunSaldoLaba = akun.find((a) => a.kode === '3-2001') ?? akun.find((a) => a.tipe === 'EKUITAS' && /saldo laba/i.test(a.nama) && !a.is_header);
  // Bila salah satu akun tidak ada di COA, laba ditampung di akun lain agar neraca tetap seimbang.
  const tampungBerjalan = akunLabaBerjalan ?? akunSaldoLaba;
  const tampungLalu = akunSaldoLaba ?? akunLabaBerjalan;
  if (tampungBerjalan) nilai.set(tampungBerjalan.id, (nilai.get(tampungBerjalan.id) ?? 0) + plTahunIni);
  if (tampungLalu) nilai.set(tampungLalu.id, (nilai.get(tampungLalu.id) ?? 0) + (plSemua - plTahunIni));

  const tree = (tipe) => pohon(akun, nilai, (a) => a.tipe === tipe);
  const aset = tree('ASET');
  const liab = tree('LIABILITAS');
  const ekuitas = tree('EKUITAS');
  const sum = (nodes) => nodes.reduce((s, n) => s + n.nilai, 0);
  const tA = sum(aset);
  const tL = sum(liab);
  const tE = sum(ekuitas);
  return {
    per,
    aset: flatten(aset),
    liabilitas: flatten(liab),
    ekuitas: flatten(ekuitas),
    total_aset: fromSen(tA),
    total_liabilitas: fromSen(tL),
    total_ekuitas: fromSen(tE),
    total_liabilitas_ekuitas: fromSen(tL + tE),
    laba_tahun_berjalan: fromSen(plTahunIni),
    seimbang: tA === tL + tE,
  };
}

// ---------------------------------------------------------------------------
// LAPORAN PERUBAHAN EKUITAS
// ---------------------------------------------------------------------------
export async function perubahanEkuitas(dari, sampai) {
  const akun = await daftarAkun();
  const awal = await posisiKeuangan(hariSebelum(dari));
  const akhir = await posisiKeuangan(sampai);
  const laba = await labaBersihSen(dari, sampai);
  const mut = await mutasiAkun({ dari, sampai, tanpaPenutup: true });
  const kolom = { modal: 0, saldo_laba: 0, pkl: 0 };
  const kolomAkun = (a) => (a.kategori === 'PKL' ? 'pkl' : a.arus_kas === 'LABA' || /laba/i.test(a.nama) ? 'saldo_laba' : 'modal');
  const sumKolom = (pos) => {
    const out = { ...kolom };
    for (const r of pos.ekuitas) {
      if (r.is_header) continue;
      const a = akun.find((x) => x.id === r.id);
      out[kolomAkun(a)] += toSen(r.nilai);
    }
    return out;
  };
  const sAwal = sumKolom(awal);
  const sAkhir = sumKolom(akhir);
  const mutasiLain = { ...kolom };
  for (const a of akun) {
    if (a.is_header || a.tipe !== 'EKUITAS') continue;
    const k = kolomAkun(a);
    if (k === 'pkl') continue; // PKL disajikan sebagai baris tersendiri
    mutasiLain[k] += -net(mut.get(a.id));
  }
  const pkl = sAkhir.pkl - sAwal.pkl;
  const conv = (o) => ({ modal: fromSen(o.modal), saldo_laba: fromSen(o.saldo_laba), pkl: fromSen(o.pkl), total: fromSen(o.modal + o.saldo_laba + o.pkl) });
  return {
    dari, sampai,
    baris: [
      { uraian: `Saldo per ${hariSebelum(dari)}`, ...conv(sAwal) },
      { uraian: 'Laba bersih periode berjalan', ...conv({ modal: 0, saldo_laba: laba, pkl: 0 }) },
      { uraian: 'Penghasilan komprehensif lain', ...conv({ modal: 0, saldo_laba: 0, pkl }) },
      { uraian: 'Setoran modal / pembagian laba / mutasi lain', ...conv({ modal: mutasiLain.modal, saldo_laba: mutasiLain.saldo_laba, pkl: 0 }) },
      { uraian: `Saldo per ${sampai}`, ...conv(sAkhir), akhir: true },
    ],
    cocok: sAwal.modal + mutasiLain.modal === sAkhir.modal && sAwal.saldo_laba + laba + mutasiLain.saldo_laba === sAkhir.saldo_laba,
  };
}

// ---------------------------------------------------------------------------
// LAPORAN ARUS KAS — METODE TIDAK LANGSUNG
// ---------------------------------------------------------------------------
export async function arusKas(dari, sampai) {
  const akun = await daftarAkun();
  const mut = await mutasiAkun({ dari, sampai, tanpaPenutup: true });
  const awal = await mutasiAkun({ sampai: hariSebelum(dari) });
  const akhir = await mutasiAkun({ sampai });
  const laba = await labaBersihSen(dari, sampai);

  const groups = { NONKAS: [], OPERASI: [], INVESTASI: [], PENDANAAN: [] };
  let kasAwal = 0;
  let kasAkhir = 0;
  for (const a of akun) {
    if (a.is_header) continue;
    if (a.arus_kas === 'KAS') {
      kasAwal += net(awal.get(a.id));
      kasAkhir += net(akhir.get(a.id));
      continue;
    }
    if (a.tipe === 'PENDAPATAN' || a.tipe === 'BEBAN') continue;
    const delta = net(mut.get(a.id)); // kenaikan saldo debit
    if (!delta) continue;
    // Efek ke kas: kenaikan aset (debit) = kas keluar; kenaikan liabilitas/ekuitas (kredit) = kas masuk.
    const efek = -delta;
    // Akun "laba tahun berjalan" normalnya tidak dijurnal langsung; bila ada, dianggap pendanaan.
    const g = a.arus_kas === 'LABA' ? 'PENDANAAN' : groups[a.arus_kas] ? a.arus_kas : 'OPERASI';
    const label = a.tipe === 'ASET' ? (delta > 0 ? `Kenaikan ${a.nama}` : `Penurunan ${a.nama}`) : delta < 0 ? `Kenaikan ${a.nama}` : `Penurunan ${a.nama}`;
    groups[g].push({ kode: a.kode, uraian: a.arus_kas === 'NONKAS' ? a.nama : label, nilai: fromSen(efek), sen: efek });
  }
  const tot = (list) => list.reduce((s, r) => s + r.sen, 0);
  const strip = (list) => list.map(({ sen, ...r }) => (void sen, r));
  const operasi = laba + tot(groups.NONKAS) + tot(groups.OPERASI);
  const investasi = tot(groups.INVESTASI);
  const pendanaan = tot(groups.PENDANAAN);
  const kenaikan = operasi + investasi + pendanaan;
  return {
    dari, sampai,
    laba_bersih: fromSen(laba),
    penyesuaian_nonkas: strip(groups.NONKAS),
    perubahan_modal_kerja: strip(groups.OPERASI),
    kas_operasi: fromSen(operasi),
    investasi: strip(groups.INVESTASI),
    kas_investasi: fromSen(investasi),
    pendanaan: strip(groups.PENDANAAN),
    kas_pendanaan: fromSen(pendanaan),
    kenaikan_kas: fromSen(kenaikan),
    kas_awal: fromSen(kasAwal),
    kas_akhir: fromSen(kasAkhir),
    cocok: kasAwal + kenaikan === kasAkhir,
  };
}

// ---------------------------------------------------------------------------
// PENDAPATAN per unit / penjamin
// ---------------------------------------------------------------------------
export async function pendapatanPer(dari, sampai, per = 'unit') {
  const col = per === 'penjamin' ? 'd.penjamin_id' : 'd.unit_id';
  const join = per === 'penjamin' ? 'LEFT JOIN penjamin x ON x.id = d.penjamin_id' : 'LEFT JOIN unit x ON x.id = d.unit_id';
  const rows = await query(
    `SELECT ${col} AS ref_id, COALESCE(x.nama, '(tanpa ${per})') AS nama, a.kode, a.nama AS akun_nama,
            SUM(d.kredit) - SUM(d.debit) AS nilai
       FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id JOIN akun a ON a.id = d.akun_id ${join}
      WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'PENUTUP' AND a.tipe = 'PENDAPATAN' AND j.tanggal BETWEEN ? AND ?
      GROUP BY ${col}, x.nama, a.kode, a.nama ORDER BY nama, a.kode`,
    [dari, sampai],
  );
  const map = new Map();
  for (const r of rows) {
    const key = r.ref_id ?? 0;
    if (!map.has(key)) map.set(key, { ref_id: r.ref_id, nama: r.nama, total: 0, rincian: [] });
    const g = map.get(key);
    g.total += toSen(r.nilai);
    g.rincian.push({ kode: r.kode, akun: r.akun_nama, nilai: Number(r.nilai) });
  }
  const list = [...map.values()].map((g) => ({ ...g, total: fromSen(g.total) })).sort((a, b) => b.total - a.total);
  return { dari, sampai, per, rows: list, total: fromSen(list.reduce((s, g) => s + toSen(g.total), 0)) };
}
