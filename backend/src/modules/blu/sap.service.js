/**
 * LAPORAN KEUANGAN BASIS SAP (PP 71/2010) DITURUNKAN DARI JURNAL SAK EP — N1-14.
 *
 *  LO      : mutasi akun pendapatan/beban (tanpa jurnal penutup) → pos LO. Surplus/defisit-LO =
 *            laba bersih SAK (diuji sama persis).
 *  Neraca  : saldo akun aset/kewajiban/ekuitas → pos Neraca; seluruh saldo pendapatan/beban yang
 *            belum ditutup masuk Ekuitas (SAP akrual: satu pos ekuitas). Total = posisi keuangan SAK.
 *  LPE     : ekuitas awal + surplus/defisit-LO + koreksi/mutasi ekuitas langsung = ekuitas akhir.
 *  LRA     : BASIS KAS. Setiap jurnal yang menyentuh akun kas dialokasikan ke akun lawannya
 *            (sap.pos.js alokasiKasJurnal), lalu ke pos LRA akun lawan. Pendapatan = kas masuk
 *            neto; belanja = kas keluar neto; pembiayaan & non-anggaran disajikan bruto (masuk/keluar).
 *            Anggaran = anggaran DISETUJUI (modul anggaran) dipetakan lewat pos LRA akun barisnya.
 *  LAK     : metode langsung dari alokasi kas yang sama (operasi/investasi/pendanaan/transitoris).
 *  LP-SAL  : SAL awal (= kas & setara kas awal) + SiLPA/SiKPA + non-anggaran neto = SAL akhir.
 * ASUMSI: SAL disamakan dengan saldo kas & setara kas BLU/BLUD (akun berklasifikasi KAS) — dana
 * titipan/transitoris tidak dipisahkan rekeningnya, maka disajikan sebagai baris "lain-lain".
 */
import { query } from '../../db/pool.js';
import { EFEKTIF } from '../akuntansi/jurnal.service.js';
import { mutasiAkun, labaBersihSen, posisiKeuangan, hariSebelum } from '../akuntansi/laporan.service.js';
import { denganCacheJurnal } from '../akuntansi/cache-saldo.js';
import { toSen, fromSen } from '../akuntansi/money.js';
import { anggaranAktif } from '../anggaran/anggaran.service.js';
import { KELOMPOK, LABEL_KELOMPOK, aktivitasLak, alokasiKasJurnal } from './sap.pos.js';
import { petaEfektif } from './sap.peta.js';

const net = (m) => (m ? m.d - m.k : 0);
const pct = (a, b) => (b ? Math.round((a / b) * 10000) / 100 : null);

/** Susun baris pos per kelompok (urut pos), sertakan rincian akun. Nilai dalam sen. */
function susunKelompok(posList, laporan, nilaiPos, rincianPos) {
  const out = [];
  for (const k of KELOMPOK[laporan]) {
    const pos = posList.filter((p) => p.laporan === laporan && p.kelompok === k);
    const baris = pos
      .map((p) => ({ pos_id: p.id, kode: p.kode, kode_resmi: p.kode_resmi, nama: p.nama, nilai: nilaiPos.get(p.id) ?? 0, rincian: (rincianPos.get(p.id) ?? []).filter((r) => r.nilai !== 0) }))
      .filter((b) => b.nilai !== 0 || b.rincian.length);
    out.push({ kelompok: k, judul: LABEL_KELOMPOK[k], baris, total: baris.reduce((s, b) => s + b.nilai, 0) });
  }
  return out;
}
const keRupiah = (sections) =>
  sections.map((s) => ({ ...s, total: fromSen(s.total), baris: s.baris.map((b) => ({ ...b, nilai: fromSen(b.nilai), rincian: b.rincian.map((r) => ({ ...r, nilai: fromSen(r.nilai) })) })) }));

function tambah(map, key, v) {
  map.set(key, (map.get(key) ?? 0) + v);
}

// ---------------------------------------------------------------------------
// LAPORAN OPERASIONAL
// ---------------------------------------------------------------------------
export async function laporanOperasional(dari, sampai, ctx) {
  const P = ctx ?? (await petaEfektif());
  const m = await mutasiAkun({ dari, sampai, tanpaPenutup: true });
  const nilai = new Map(); // pos_id → sen (pendapatan & nonop: k−d; beban: d−k)
  const rinci = new Map();
  let surplus = 0;
  const belumPeta = [];
  for (const a of P.akun) {
    if (a.is_header || (a.tipe !== 'PENDAPATAN' && a.tipe !== 'BEBAN')) continue;
    const kd = -net(m.get(a.id)); // kredit − debit
    if (!kd) continue;
    surplus += kd;
    const pos = P.peta.get(a.id)?.lo;
    if (!pos) {
      belumPeta.push({ kode: a.kode, nama: a.nama, nilai: fromSen(kd) });
      continue;
    }
    const v = pos.kelompok === 'BEBAN' ? -kd : kd;
    tambah(nilai, pos.id, v);
    if (!rinci.has(pos.id)) rinci.set(pos.id, []);
    rinci.get(pos.id).push({ kode: a.kode, nama: a.nama, nilai: v });
  }
  const sec = susunKelompok(P.pos, 'LO', nilai, rinci);
  const g = (k) => sec.find((s) => s.kelompok === k).total;
  const operasional = g('PENDAPATAN_LO') - g('BEBAN');
  const sebelumLuarBiasa = operasional + g('NONOP');
  const surplusLo = sebelumLuarBiasa + g('LUAR_BIASA');
  const labaSak = await labaBersihSen(dari, sampai);
  return {
    dari, sampai,
    sections: keRupiah(sec),
    surplus_operasional: fromSen(operasional),
    surplus_sebelum_luar_biasa: fromSen(sebelumLuarBiasa),
    surplus_lo: fromSen(surplusLo),
    laba_sak: fromSen(labaSak),
    belum_dipetakan: belumPeta,
    // Akun tanpa pos LO membuat surplus-LO ≠ laba SAK; bila semua terpetakan harus sama persis.
    cocok: surplusLo === labaSak && surplus === labaSak,
  };
}

// ---------------------------------------------------------------------------
// NERACA
// ---------------------------------------------------------------------------
export async function neraca(per, ctx) {
  const P = ctx ?? (await petaEfektif());
  const m = await mutasiAkun({ sampai: per });
  const nilai = new Map();
  const rinci = new Map();
  let surplusBelumDitutup = 0;
  const belumPeta = [];
  for (const a of P.akun) {
    if (a.is_header) continue;
    const n = net(m.get(a.id));
    if (a.tipe === 'PENDAPATAN' || a.tipe === 'BEBAN') {
      surplusBelumDitutup += -n;
      continue;
    }
    if (!n) continue;
    const v = a.tipe === 'ASET' ? n : -n;
    const pos = P.peta.get(a.id)?.neraca;
    if (!pos) {
      belumPeta.push({ kode: a.kode, nama: a.nama, tipe: a.tipe, nilai: fromSen(v) });
      continue;
    }
    // Akun aset yang dipetakan ke pos kewajiban (atau sebaliknya) disajikan dengan tanda pos.
    const asetPos = ['ASET_LANCAR', 'INVESTASI', 'ASET_TETAP', 'ASET_LAINNYA'].includes(pos.kelompok);
    const vPos = asetPos ? n : -n;
    tambah(nilai, pos.id, vPos);
    if (!rinci.has(pos.id)) rinci.set(pos.id, []);
    rinci.get(pos.id).push({ kode: a.kode, nama: a.nama, nilai: vPos });
  }
  const ekuitas = P.posByKode.get('N.EKUITAS') ?? P.pos.find((p) => p.laporan === 'NERACA' && p.kelompok === 'EKUITAS');
  if (ekuitas && surplusBelumDitutup) {
    tambah(nilai, ekuitas.id, surplusBelumDitutup);
    if (!rinci.has(ekuitas.id)) rinci.set(ekuitas.id, []);
    rinci.get(ekuitas.id).push({ kode: '', nama: 'Surplus/defisit-LO belum ditutup', nilai: surplusBelumDitutup });
  }
  const sec = susunKelompok(P.pos, 'NERACA', nilai, rinci);
  const g = (k) => sec.find((s) => s.kelompok === k).total;
  const totalAset = g('ASET_LANCAR') + g('INVESTASI') + g('ASET_TETAP') + g('ASET_LAINNYA');
  const totalKewajiban = g('KEWAJIBAN_PENDEK') + g('KEWAJIBAN_PANJANG');
  const totalEkuitas = g('EKUITAS');
  const sak = await posisiKeuangan(per);
  return {
    per,
    sections: keRupiah(sec),
    total_aset: fromSen(totalAset),
    total_kewajiban: fromSen(totalKewajiban),
    total_ekuitas: fromSen(totalEkuitas),
    total_kewajiban_ekuitas: fromSen(totalKewajiban + totalEkuitas),
    seimbang: totalAset === totalKewajiban + totalEkuitas,
    belum_dipetakan: belumPeta,
    sak: { total_aset: sak.total_aset, total_liabilitas: sak.total_liabilitas, total_ekuitas: sak.total_ekuitas },
    cocok_sak: toSen(sak.total_aset) === totalAset && toSen(sak.total_liabilitas) + toSen(sak.total_ekuitas) === totalKewajiban + totalEkuitas,
  };
}

// ---------------------------------------------------------------------------
// LAPORAN PERUBAHAN EKUITAS
// ---------------------------------------------------------------------------
export async function perubahanEkuitas(dari, sampai, ctx) {
  const P = ctx ?? (await petaEfektif());
  const [awal, akhir, lo, mut] = await Promise.all([neraca(hariSebelum(dari), P), neraca(sampai, P), laporanOperasional(dari, sampai, P), mutasiAkun({ dari, sampai, tanpaPenutup: true })]);
  let koreksi = 0;
  let pkl = 0;
  for (const a of P.akun) {
    if (a.is_header || a.tipe !== 'EKUITAS') continue;
    const v = -net(mut.get(a.id));
    if (a.kategori === 'PKL') pkl += v;
    else koreksi += v;
  }
  const eAwal = toSen(awal.total_ekuitas);
  const surplus = toSen(lo.surplus_lo);
  const eHitung = eAwal + surplus + koreksi + pkl;
  return {
    dari, sampai,
    baris: [
      { uraian: `Ekuitas awal (per ${hariSebelum(dari)})`, nilai: fromSen(eAwal) },
      { uraian: 'Surplus/defisit-LO', nilai: fromSen(surplus) },
      { uraian: 'Koreksi & mutasi ekuitas langsung (setoran modal, koreksi kesalahan, dll.)', nilai: fromSen(koreksi) },
      { uraian: 'Penghasilan komprehensif lain / selisih revaluasi', nilai: fromSen(pkl) },
      { uraian: `Ekuitas akhir (per ${sampai})`, nilai: fromSen(eHitung), akhir: true },
    ],
    ekuitas_akhir_neraca: akhir.total_ekuitas,
    cocok: eHitung === toSen(akhir.total_ekuitas),
  };
}

// ---------------------------------------------------------------------------
// MESIN ARUS KAS (LRA, LAK, LP-SAL, SP3B)
// ---------------------------------------------------------------------------
/**
 * Arus kas per akun lawan dalam periode.
 * @returns {Promise<{ perAkun: Map<number,{ masuk:number, keluar:number }>, kasAwal:number, kasAkhir:number, akunKas:any[] }>} sen
 */
export async function arusKasPerAkun(dari, sampai, ctx) {
  const P = ctx ?? (await petaEfektif());
  const akunKas = P.akun.filter((a) => !a.is_header && a.tipe === 'ASET' && a.arus_kas === 'KAS');
  const kasIds = new Set(akunKas.map((a) => a.id));
  const perAkun = new Map();
  const [awal, akhir] = await Promise.all([mutasiAkun({ sampai: hariSebelum(dari) }), mutasiAkun({ sampai })]);
  let kasAwal = akunKas.reduce((s, a) => s + net(awal.get(a.id)), 0);
  const kasAkhir = akunKas.reduce((s, a) => s + net(akhir.get(a.id)), 0);
  if (!kasIds.size) return { perAkun, kasAwal, kasAkhir, akunKas };
  // Jurnal SALDO_AWAL (pembukaan saldo) bukan arus kas — kas yang dibukanya menjadi bagian kas awal.
  const [sa] = await query(
    `SELECT COALESCE(SUM(d.debit),0) - COALESCE(SUM(d.kredit),0) AS n FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE j.status IN ${EFEKTIF} AND j.jenis = 'SALDO_AWAL' AND j.tanggal BETWEEN ? AND ? AND d.akun_id IN (?)`,
    [dari, sampai, [...kasIds]],
  );
  kasAwal += toSen(sa.n);
  const sql = `SELECT d.jurnal_id, d.akun_id, SUM(d.debit) AS d, SUM(d.kredit) AS k
       FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE j.status IN ${EFEKTIF} AND j.jenis <> 'SALDO_AWAL' AND j.tanggal BETWEEN ? AND ?
        AND EXISTS (SELECT 1 FROM jurnal_detail dk WHERE dk.jurnal_id = j.id AND dk.akun_id IN (?))
      GROUP BY d.jurnal_id, d.akun_id ORDER BY d.jurnal_id`;
  const params = [dari, sampai, [...kasIds].sort((x, y) => x - y)];
  const rows = await denganCacheJurnal(`sap-kas:${JSON.stringify(params)}`, () => query(sql, params));
  let i = 0;
  while (i < rows.length) {
    const jid = rows[i].jurnal_id;
    const baris = [];
    for (; i < rows.length && rows[i].jurnal_id === jid; i++) baris.push({ akun_id: rows[i].akun_id, net: toSen(rows[i].d) - toSen(rows[i].k), kas: kasIds.has(rows[i].akun_id) });
    for (const x of alokasiKasJurnal(baris)) {
      const cur = perAkun.get(x.akun_id) ?? { masuk: 0, keluar: 0 };
      if (x.kas > 0) cur.masuk += x.kas;
      else cur.keluar += -x.kas;
      perAkun.set(x.akun_id, cur);
    }
  }
  return { perAkun, kasAwal, kasAkhir, akunKas };
}

/**
 * Realisasi kas per pos LRA (sen). Pendapatan: masuk − keluar; belanja: keluar − masuk;
 * pembiayaan & non-anggaran: masuk & keluar terpisah. Akun lawan tanpa pos → non-anggaran (ditandai).
 */
async function realisasiLra(dari, sampai, P) {
  const kas = await arusKasPerAkun(dari, sampai, P);
  const perPos = new Map(); // pos_id → { masuk, keluar, rincian: [] }
  const tanpaPos = [];
  const nonAnggaran = P.posByKode.get('LRA.NONANGGARAN');
  const akunById = new Map(P.akun.map((a) => [a.id, a]));
  for (const [akunId, v] of kas.perAkun) {
    const a = akunById.get(akunId);
    let pos = P.peta.get(akunId)?.lra ?? null;
    if (!pos) {
      tanpaPos.push({ kode: a?.kode, nama: a?.nama, masuk: fromSen(v.masuk), keluar: fromSen(v.keluar) });
      pos = nonAnggaran;
    }
    if (!pos) continue;
    const cur = perPos.get(pos.id) ?? { masuk: 0, keluar: 0, rincian: [] };
    cur.masuk += v.masuk;
    cur.keluar += v.keluar;
    cur.rincian.push({ kode: a?.kode, nama: a?.nama, masuk: v.masuk, keluar: v.keluar });
    perPos.set(pos.id, cur);
  }
  return { kas, perPos, tanpaPos };
}

/**
 * LAPORAN REALISASI ANGGARAN (basis kas) + anggaran DISETUJUI tahun `sampai`.
 */
export async function laporanRealisasiAnggaran(dari, sampai, ctx) {
  const P = ctx ?? (await petaEfektif());
  const { kas, perPos, tanpaPos } = await realisasiLra(dari, sampai, P);
  const tahun = Number(sampai.slice(0, 4));
  const ang = await anggaranAktif(tahun);
  const anggaranPos = new Map();
  const anggaranLuarLra = [];
  if (ang) {
    for (const b of ang.baris) {
      const pos = P.peta.get(b.akun_id)?.lra;
      if (!pos || pos.kelompok === 'NON_ANGGARAN') anggaranLuarLra.push({ akun_kode: b.akun_kode, akun_nama: b.akun_nama, unit_nama: b.unit_nama, nilai: b.total });
      else tambah(anggaranPos, pos.id, toSen(b.total));
    }
  }
  const sections = [];
  const totals = {};
  for (const k of KELOMPOK.LRA) {
    const pos = P.pos.filter((p) => p.laporan === 'LRA' && p.kelompok === k);
    const baris = [];
    for (const p of pos) {
      const r = perPos.get(p.id) ?? { masuk: 0, keluar: 0, rincian: [] };
      const anggaran = anggaranPos.get(p.id) ?? 0;
      const rinc = r.rincian.map((x) => ({ kode: x.kode, nama: x.nama, masuk: fromSen(x.masuk), keluar: fromSen(x.keluar) }));
      if (k === 'PEMBIAYAAN' || k === 'NON_ANGGARAN') {
        if (!r.masuk && !r.keluar && !anggaran) continue;
        baris.push({ pos_id: p.id, kode: p.kode, kode_resmi: p.kode_resmi, nama: p.nama, anggaran: fromSen(anggaran), masuk: fromSen(r.masuk), keluar: fromSen(r.keluar), realisasi: fromSen(r.masuk - r.keluar), persen: null, rincian: rinc, _r: r.masuk - r.keluar, _a: anggaran, _m: r.masuk, _k: r.keluar });
      } else {
        const real = k === 'PENDAPATAN' ? r.masuk - r.keluar : r.keluar - r.masuk;
        if (!real && !anggaran && !r.rincian.length) continue;
        baris.push({ pos_id: p.id, kode: p.kode, kode_resmi: p.kode_resmi, nama: p.nama, anggaran: fromSen(anggaran), realisasi: fromSen(real), persen: pct(real, anggaran), sisa: fromSen(anggaran - real), rincian: rinc, _r: real, _a: anggaran });
      }
    }
    const tR = baris.reduce((s, b) => s + b._r, 0);
    const tA = baris.reduce((s, b) => s + b._a, 0);
    const tM = baris.reduce((s, b) => s + (b._m ?? 0), 0);
    const tK = baris.reduce((s, b) => s + (b._k ?? 0), 0);
    totals[k] = { r: tR, a: tA, m: tM, k: tK };
    sections.push({ kelompok: k, judul: LABEL_KELOMPOK[k], baris: baris.map(({ _r, _a, _m, _k, ...b }) => (void _r, void _a, void _m, void _k, b)), total_anggaran: fromSen(tA), total_realisasi: fromSen(tR), persen: pct(tR, tA), total_masuk: fromSen(tM), total_keluar: fromSen(tK) });
  }
  const belanjaR = totals.BELANJA_OPERASI.r + totals.BELANJA_MODAL.r;
  const belanjaA = totals.BELANJA_OPERASI.a + totals.BELANJA_MODAL.a;
  const surplus = totals.PENDAPATAN.r - belanjaR;
  const pembNeto = totals.PEMBIAYAAN.r;
  const silpa = surplus + pembNeto;
  const nonAng = totals.NON_ANGGARAN.r;
  const deltaKas = kas.kasAkhir - kas.kasAwal;
  return {
    dari, sampai, tahun_anggaran: tahun,
    anggaran: ang ? { id: ang.id, versi: ang.versi, jenis: ang.jenis, nama: ang.nama } : null,
    sections,
    total_pendapatan: { anggaran: fromSen(totals.PENDAPATAN.a), realisasi: fromSen(totals.PENDAPATAN.r), persen: pct(totals.PENDAPATAN.r, totals.PENDAPATAN.a) },
    total_belanja: { anggaran: fromSen(belanjaA), realisasi: fromSen(belanjaR), persen: pct(belanjaR, belanjaA) },
    surplus_defisit: { anggaran: fromSen(totals.PENDAPATAN.a - belanjaA), realisasi: fromSen(surplus) },
    pembiayaan: { penerimaan: fromSen(totals.PEMBIAYAAN.m), pengeluaran: fromSen(totals.PEMBIAYAAN.k), neto: fromSen(pembNeto) },
    silpa: fromSen(silpa),
    non_anggaran: { masuk: fromSen(totals.NON_ANGGARAN.m), keluar: fromSen(totals.NON_ANGGARAN.k), neto: fromSen(nonAng) },
    kas_awal: fromSen(kas.kasAwal),
    kas_akhir: fromSen(kas.kasAkhir),
    akun_lawan_tanpa_pos: tanpaPos,
    anggaran_di_luar_lra: anggaranLuarLra,
    // SiLPA + non-anggaran neto = kenaikan kas buku besar (diuji).
    cocok: silpa + nonAng === deltaKas,
  };
}

// ---------------------------------------------------------------------------
// LAPORAN ARUS KAS (metode langsung)
// ---------------------------------------------------------------------------
export async function laporanArusKas(dari, sampai, ctx) {
  const P = ctx ?? (await petaEfektif());
  const { kas, perPos } = await realisasiLra(dari, sampai, P);
  const grup = { OPERASI: [], INVESTASI: [], PENDANAAN: [], TRANSITORIS: [] };
  const posById = P.posById;
  for (const [posId, r] of perPos) {
    const p = posById.get(posId);
    const akt = aktivitasLak(p.kelompok);
    if (p.kelompok === 'PEMBIAYAAN' || p.kelompok === 'NON_ANGGARAN') {
      if (r.masuk) grup[akt].push({ uraian: `Penerimaan ${p.nama}`, kode_resmi: p.kode_resmi, nilai: r.masuk });
      if (r.keluar) grup[akt].push({ uraian: `Pengeluaran ${p.nama}`, kode_resmi: p.kode_resmi, nilai: -r.keluar });
    } else if (p.kelompok === 'PENDAPATAN') {
      if (r.masuk - r.keluar) grup[akt].push({ uraian: `Penerimaan ${p.nama}`, kode_resmi: p.kode_resmi, nilai: r.masuk - r.keluar });
    } else if (r.masuk - r.keluar) {
      grup[akt].push({ uraian: `${r.masuk > r.keluar ? 'Penerimaan kembali' : 'Pembayaran'} ${p.nama}`, kode_resmi: p.kode_resmi, nilai: r.masuk - r.keluar });
    }
  }
  const total = (g) => grup[g].reduce((s, x) => s + x.nilai, 0);
  const out = {};
  for (const g of Object.keys(grup)) {
    grup[g].sort((a, b) => (b.nilai > 0) - (a.nilai > 0) || Math.abs(b.nilai) - Math.abs(a.nilai));
    out[g] = { baris: grup[g].map((x) => ({ ...x, nilai: fromSen(x.nilai) })), total: fromSen(total(g)) };
  }
  const kenaikan = Object.keys(grup).reduce((s, g) => s + total(g), 0);
  return {
    dari, sampai, aktivitas: out,
    kenaikan_kas: fromSen(kenaikan), kas_awal: fromSen(kas.kasAwal), kas_akhir: fromSen(kas.kasAkhir),
    cocok: kas.kasAwal + kenaikan === kas.kasAkhir,
  };
}

// ---------------------------------------------------------------------------
// LAPORAN PERUBAHAN SAL
// ---------------------------------------------------------------------------
export async function perubahanSal(dari, sampai, ctx) {
  const P = ctx ?? (await petaEfektif());
  const lra = await laporanRealisasiAnggaran(dari, sampai, P);
  const salAwal = toSen(lra.kas_awal);
  const silpa = toSen(lra.silpa);
  const lain = toSen(lra.non_anggaran.neto);
  const salAkhir = salAwal + silpa + lain;
  return {
    dari, sampai,
    baris: [
      { uraian: 'Saldo Anggaran Lebih awal', nilai: fromSen(salAwal) },
      { uraian: 'Penggunaan SAL sebagai penerimaan pembiayaan tahun berjalan', nilai: 0 },
      { uraian: 'Subtotal', nilai: fromSen(salAwal), subtotal: true },
      { uraian: silpa >= 0 ? 'Sisa Lebih Pembiayaan Anggaran (SiLPA)' : 'Sisa Kurang Pembiayaan Anggaran (SiKPA)', nilai: fromSen(silpa) },
      { uraian: 'Subtotal', nilai: fromSen(salAwal + silpa), subtotal: true },
      { uraian: 'Koreksi kesalahan pembukuan tahun sebelumnya', nilai: 0 },
      { uraian: 'Lain-lain (penerimaan/pengeluaran non-anggaran neto)', nilai: fromSen(lain) },
      { uraian: 'Saldo Anggaran Lebih akhir', nilai: fromSen(salAkhir), akhir: true },
    ],
    kas_akhir: lra.kas_akhir,
    cocok: salAkhir === toSen(lra.kas_akhir),
  };
}

/** Semua laporan sekaligus (CaLK & paket cetak). */
export async function paketLaporan(dari, sampai) {
  const P = await petaEfektif();
  const [lra, lo, nrc, lpe, lak, sal] = await Promise.all([
    laporanRealisasiAnggaran(dari, sampai, P), laporanOperasional(dari, sampai, P), neraca(sampai, P),
    perubahanEkuitas(dari, sampai, P), laporanArusKas(dari, sampai, P), perubahanSal(dari, sampai, P),
  ]);
  return { lra, lo, neraca: nrc, lpe, lak, sal };
}

// ---------------------------------------------------------------------------
// SP3B — ringkasan pengesahan pendapatan, belanja & pembiayaan per periode
// ---------------------------------------------------------------------------
export async function hitungSp3b(dari, sampai) {
  const P = await petaEfektif();
  const { kas, perPos } = await realisasiLra(dari, sampai, P);
  const rows = [];
  const tot = { PENDAPATAN: 0, BELANJA: 0, PEMB: 0, NON: 0 };
  for (const k of KELOMPOK.LRA) {
    for (const p of P.pos.filter((x) => x.laporan === 'LRA' && x.kelompok === k)) {
      const r = perPos.get(p.id);
      if (!r || (!r.masuk && !r.keluar)) continue;
      const base = { kelompok: k, kode: p.kode, kode_resmi: p.kode_resmi, nama: p.nama, rincian: r.rincian.map((x) => ({ kode: x.kode, nama: x.nama, masuk: fromSen(x.masuk), keluar: fromSen(x.keluar) })) };
      if (k === 'PENDAPATAN') {
        tot.PENDAPATAN += r.masuk - r.keluar;
        rows.push({ ...base, jumlah: fromSen(r.masuk - r.keluar) });
      } else if (k === 'BELANJA_OPERASI' || k === 'BELANJA_MODAL') {
        tot.BELANJA += r.keluar - r.masuk;
        rows.push({ ...base, jumlah: fromSen(r.keluar - r.masuk) });
      } else {
        if (k === 'PEMBIAYAAN') tot.PEMB += r.masuk - r.keluar;
        else tot.NON += r.masuk - r.keluar;
        rows.push({ ...base, masuk: fromSen(r.masuk), keluar: fromSen(r.keluar), jumlah: fromSen(r.masuk - r.keluar) });
      }
    }
  }
  const tanpaKode = rows.filter((r) => r.kelompok !== 'NON_ANGGARAN' && !r.kode_resmi).map((r) => r.nama);
  return {
    dari, sampai, rows,
    saldo_awal: fromSen(kas.kasAwal),
    total_pendapatan: fromSen(tot.PENDAPATAN),
    total_belanja: fromSen(tot.BELANJA),
    pembiayaan_neto: fromSen(tot.PEMB),
    non_anggaran_neto: fromSen(tot.NON),
    saldo_akhir: fromSen(kas.kasAkhir),
    tanpa_kode_resmi: tanpaKode,
    cocok: kas.kasAwal + tot.PENDAPATAN - tot.BELANJA + tot.PEMB + tot.NON === kas.kasAkhir,
  };
}
