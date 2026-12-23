/**
 * PERHITUNGAN KONTRAK PENJAMIN — fungsi MURNI (tanpa database) agar mudah diuji.
 *
 * Urutan perhitungan per tagihan:
 *   1. Item yang DIKECUALIKAN kontrak (layanan/obat/kategori) → seluruhnya bagian pasien.
 *   2. Item KAMAR melebihi tarif hak kelas → selisihnya bagian pasien (naik kelas).
 *   3. Diskon per kategori (sumber item tagihan): PERSEN atau NOMINAL (sekali per kategori).
 *      Aturan khusus kategori menggantikan aturan "SEMUA".
 *   4. Sisa yang dijamin dibatasi PLAFON (per kunjungan & sisa plafon tahunan peserta).
 *      Kelebihan plafon → bagian pasien.
 *   5. Risk sharing peserta asuransi (POJK 36/2025, bila diaktifkan di kontrak): % dari klaim
 *      (setelah plafon), maks. per klaim RJ/RI → bagian pasien.
 *
 * Invarian (selalu benar, diuji): diskon + ditanggung + bagian_pasien === total.
 * Semua angka dibulatkan ke rupiah utuh.
 */

const rp = (n) => Math.round(Number(n ?? 0));

/**
 * @param {Array<{ id:number, sumber:string, subtotal:number, qty:number, harga:number,
 *                 layanan_id?:number|null, barang_id?:number|null, deskripsi?:string }>} items
 * @param {{ diskon?: Array<{sumber:string, tipe:'PERSEN'|'NOMINAL', nilai:number}>,
 *           eksklusi?: Array<{jenis:'LAYANAN'|'BARANG'|'SUMBER', layanan_id?:number|null, barang_id?:number|null, sumber?:string|null}>,
 *           plafonKunjungan?: number|null, sisaPlafonTahunan?: number|null,
 *           tarifHakKamar?: number|null }} k
 */
export function hitungKontrak(items, k = {}) {
  const diskonRules = k.diskon ?? [];
  const eksklusi = k.eksklusi ?? [];

  const isExcluded = (it) =>
    eksklusi.some(
      (e) =>
        (e.jenis === 'LAYANAN' && e.layanan_id && Number(e.layanan_id) === Number(it.layanan_id)) ||
        (e.jenis === 'BARANG' && e.barang_id && Number(e.barang_id) === Number(it.barang_id)) ||
        (e.jenis === 'SUMBER' && e.sumber && e.sumber === it.sumber),
    );

  let total = 0;
  let pasienEksklusi = 0;
  let selisihKelas = 0;
  const daftarEksklusi = [];
  /** @type {Record<string, number>} jumlah yang dijamin (sebelum diskon) per kategori */
  const dijaminPerSumber = {};

  for (const it of items) {
    const gross = rp(it.subtotal ?? Number(it.qty) * Number(it.harga));
    total += gross;
    if (isExcluded(it)) {
      pasienEksklusi += gross;
      daftarEksklusi.push({ id: it.id, deskripsi: it.deskripsi ?? null, nominal: gross });
      continue;
    }
    let dijamin = gross;
    // Naik kelas: tarif kamar di atas hak kelas → selisih dibayar pasien.
    if (it.sumber === 'KAMAR' && k.tarifHakKamar != null && Number(it.harga) > Number(k.tarifHakKamar)) {
      const lebih = rp((Number(it.harga) - Number(k.tarifHakKamar)) * Number(it.qty));
      selisihKelas += Math.min(lebih, gross);
      dijamin = gross - Math.min(lebih, gross);
    }
    dijaminPerSumber[it.sumber] = (dijaminPerSumber[it.sumber] ?? 0) + dijamin;
  }

  // Diskon per kategori.
  const ruleFor = (sumber) => diskonRules.find((r) => r.sumber === sumber) ?? diskonRules.find((r) => r.sumber === 'SEMUA') ?? null;
  let diskon = 0;
  const perSumber = [];
  for (const [sumber, nilai] of Object.entries(dijaminPerSumber)) {
    const rule = ruleFor(sumber);
    let d = 0;
    if (rule) d = rule.tipe === 'PERSEN' ? rp((nilai * Math.min(100, Number(rule.nilai))) / 100) : Math.min(rp(rule.nilai), nilai);
    d = Math.max(0, Math.min(d, nilai));
    diskon += d;
    perSumber.push({ sumber, dijamin: nilai, diskon: d, setelah_diskon: nilai - d, aturan: rule ? `${rule.tipe === 'PERSEN' ? `${Number(rule.nilai)}%` : `Rp ${rp(rule.nilai)}`}` : null });
  }

  const dijaminSetelahDiskon = Object.values(dijaminPerSumber).reduce((a, b) => a + b, 0) - diskon;

  // Plafon: per kunjungan & sisa tahunan (ambil yang paling kecil).
  const batas = [k.plafonKunjungan, k.sisaPlafonTahunan].filter((v) => v !== null && v !== undefined).map((v) => Math.max(0, rp(v)));
  const limit = batas.length ? Math.min(...batas) : Infinity;
  const dijaminPlafon = Math.min(dijaminSetelahDiskon, limit);
  const kelebihanPlafon = dijaminSetelahDiskon - dijaminPlafon;

  // Risk sharing peserta asuransi (POJK 36/2025): porsi % dari klaim (setelah plafon), dibatasi
  // maksimum per klaim RJ/RI → dialihkan dari bagian ditanggung ke bagian pasien.
  const riskSharing = hitungRiskSharing(dijaminPlafon, k.riskSharing ?? null);
  const ditanggung = dijaminPlafon - riskSharing;

  const bagianPasien = pasienEksklusi + selisihKelas + kelebihanPlafon + riskSharing;
  return {
    total,
    diskon,
    ditanggung,
    bagian_pasien: bagianPasien,
    rincian: {
      per_sumber: perSumber,
      eksklusi: daftarEksklusi,
      pasien_eksklusi: pasienEksklusi,
      selisih_kelas: selisihKelas,
      kelebihan_plafon: kelebihanPlafon,
      plafon: { kunjungan: k.plafonKunjungan ?? null, sisa_tahunan: k.sisaPlafonTahunan ?? null, berlaku: Number.isFinite(limit) ? limit : null },
      risk_sharing: k.riskSharing
        ? { persen: Number(k.riskSharing.persen), maks: k.riskSharing.maks == null ? null : rp(k.riskSharing.maks), jenis: k.riskSharing.jenis ?? null, dasar: dijaminPlafon, nominal: riskSharing }
        : null,
    },
  };
}

/**
 * Porsi risiko peserta (POJK 36/2025) untuk satu klaim: MIN(round(klaim × persen%), maks).
 * @param {number} klaim nilai yang akan dibayar asuransi
 * @param {{ persen:number, maks:number|null }|null} cfg null = tidak berlaku
 */
export function hitungRiskSharing(klaim, cfg) {
  const k = Math.max(0, rp(klaim));
  if (!cfg || !k) return 0;
  let rs = rp((k * Math.min(100, Math.max(0, Number(cfg.persen) || 0))) / 100);
  if (cfg.maks != null) rs = Math.min(rs, Math.max(0, rp(cfg.maks)));
  return Math.min(rs, k);
}

/**
 * Konfigurasi risk sharing yang berlaku untuk satu kunjungan (null = tidak berlaku).
 * Tingkat/produk peserta dapat menimpa persen & batas (NULL = ikut kontrak).
 * @param {object} kontrak baris kontrak_penjamin
 * @param {object|null} tingkat baris kontrak_tingkat
 * @param {{ jenisKunjungan:'RJ'|'IGD'|'RI'|string, tanggal:string }} kunjungan
 */
export function konfigRiskSharing(kontrak, tingkat, { jenisKunjungan, tanggal }) {
  if (!kontrak || !Number(kontrak.rs_aktif)) return null;
  const mulai = String(kontrak.rs_berlaku_mulai ?? '').slice(0, 10);
  if (mulai && String(tanggal).slice(0, 10) < mulai) return null;
  const ri = jenisKunjungan === 'RI';
  const persen = tingkat?.rs_persen != null ? Number(tingkat.rs_persen) : Number(kontrak.rs_persen);
  const maksT = ri ? tingkat?.rs_maks_ri : tingkat?.rs_maks_rj;
  const maksK = ri ? kontrak.rs_maks_ri : kontrak.rs_maks_rj;
  const maks = maksT != null ? Number(maksT) : maksK != null ? Number(maksK) : null;
  if (!(persen > 0)) return null;
  return { persen, maks, jenis: ri ? 'RI' : 'RJ' };
}

// ---------------------------------------------------------------------------
// OBAT KRONIS JKN: resep 30 hari = 7 hari paket INA-CBG + 23 hari Apotek Online.
// ---------------------------------------------------------------------------
export const HARI_KRONIS = { total: 30, inacbg: 7 };

/** Bagi jumlah resep kronis menjadi porsi tagihan kunjungan (7 hari) & porsi klaim kronis (23 hari). */
export function bagiKronis(qty) {
  const q = Number(qty);
  if (!(q > 0)) return { qtyTagih: 0, qtyKronis: 0 };
  // Dibulatkan ke atas agar paket 7 hari tidak kekurangan obat.
  const qtyTagih = Math.min(q, Math.ceil((q * HARI_KRONIS.inacbg) / HARI_KRONIS.total));
  return { qtyTagih, qtyKronis: Math.round((q - qtyTagih) * 100) / 100 };
}

/**
 * Jumlah yang ditagihkan ke kunjungan saat penyerahan, bila item kronis.
 * Porsi kronis diskalakan bila jumlah diberikan berbeda dari jumlah diresepkan.
 */
export function qtyDitagih(item, qtyDiberikan) {
  const given = Number(qtyDiberikan);
  if (!item?.kronis || !(Number(item.qty_kronis) > 0) || !(Number(item.qty) > 0)) return given;
  const porsiKronis = Math.round(((Number(item.qty_kronis) * given) / Number(item.qty)) * 100) / 100;
  return Math.max(0, Math.round((given - porsiKronis) * 100) / 100);
}

// ---------------------------------------------------------------------------
// MONITORING BIAYA JKN
// ---------------------------------------------------------------------------
/**
 * Ambang peringatan biaya berjalan pasien JKN (% dari estimasi tarif INA-CBG). Informasi KENDALI
 * BIAYA RS — bukan batas layanan: RS dilarang menarik biaya dari peserta atas layanan sesuai haknya
 * (Perpres 82/2018 Ps. 68) dan layanan yang dibutuhkan secara medis tidak boleh ditolak.
 */
export const AMBANG_JKN = [75, 90, 100];

/** Level peringatan biaya berjalan vs estimasi tarif klaim (+ ambang tertinggi yang terlampaui). */
export function levelBiaya(biaya, estimasi) {
  const b = rp(biaya);
  const e = rp(estimasi);
  if (!(e > 0)) return { persen: null, level: 'TIDAK_ADA_ESTIMASI', ambang: null };
  const persen = Math.round((b / e) * 1000) / 10;
  const ambang = [...AMBANG_JKN].reverse().find((a) => persen >= a) ?? null;
  return { persen, level: persen >= 100 ? 'MELEWATI' : persen >= AMBANG_JKN[0] ? 'WASPADA' : 'AMAN', ambang };
}
