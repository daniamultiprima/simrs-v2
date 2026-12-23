/**
 * POS SAP & PEMETAAN BAWAAN AKUN SAK EP → SAP (PP 71/2010, PSAP 02/03/09/12; PMK 220/2016).
 *
 * Fungsi MURNI (tanpa DB) — diuji langsung. Pemetaan bawaan dipakai untuk akun yang belum punya
 * baris eksplisit di `sap_pemetaan`; RS meninjau & mengubahnya di layar Pemetaan SAP.
 *
 * Tiga sudut pandang per akun SAK:
 *  - lra    : pos LRA bagi ARUS KAS yang melawan akun ini (basis kas). Mis. kas diterima melawan
 *             Piutang Pasien = Pendapatan Jasa Layanan; kas keluar melawan Utang Usaha = Belanja
 *             Barang & Jasa; kas keluar melawan Aset Tetap = Belanja Modal. null = tidak masuk LRA
 *             (akun non-kas murni, mis. akumulasi penyusutan).
 *  - lo     : pos LO untuk akun pendapatan/beban (akrual).
 *  - neraca : pos Neraca untuk akun aset/kewajiban/ekuitas.
 * Akun kas & setara kas (arus_kas = KAS) adalah "kas BLU/BLUD": tidak punya pos LRA (sumber arus).
 */

/** Kelompok pos per laporan (urutan penyajian). */
export const KELOMPOK = {
  LRA: ['PENDAPATAN', 'BELANJA_OPERASI', 'BELANJA_MODAL', 'PEMBIAYAAN', 'NON_ANGGARAN'],
  LO: ['PENDAPATAN_LO', 'BEBAN', 'NONOP', 'LUAR_BIASA'],
  NERACA: ['ASET_LANCAR', 'INVESTASI', 'ASET_TETAP', 'ASET_LAINNYA', 'KEWAJIBAN_PENDEK', 'KEWAJIBAN_PANJANG', 'EKUITAS'],
};

export const LABEL_KELOMPOK = {
  PENDAPATAN: 'Pendapatan',
  BELANJA_OPERASI: 'Belanja Operasi',
  BELANJA_MODAL: 'Belanja Modal',
  PEMBIAYAAN: 'Pembiayaan',
  NON_ANGGARAN: 'Non-Anggaran (Transitoris)',
  PENDAPATAN_LO: 'Pendapatan-LO',
  BEBAN: 'Beban',
  NONOP: 'Kegiatan Non Operasional',
  LUAR_BIASA: 'Pos Luar Biasa',
  ASET_LANCAR: 'Aset Lancar',
  INVESTASI: 'Investasi Jangka Panjang',
  ASET_TETAP: 'Aset Tetap',
  ASET_LAINNYA: 'Aset Lainnya',
  KEWAJIBAN_PENDEK: 'Kewajiban Jangka Pendek',
  KEWAJIBAN_PANJANG: 'Kewajiban Jangka Panjang',
  EKUITAS: 'Ekuitas',
};

/** Kelompok neraca yang sah per tipe akun SAK (validasi pemetaan). */
export const NERACA_PER_TIPE = {
  ASET: ['ASET_LANCAR', 'INVESTASI', 'ASET_TETAP', 'ASET_LAINNYA'],
  LIABILITAS: ['KEWAJIBAN_PENDEK', 'KEWAJIBAN_PANJANG'],
  EKUITAS: ['EKUITAS'],
};
/** Kelompok LO yang sah per tipe akun SAK. */
export const LO_PER_TIPE = {
  PENDAPATAN: ['PENDAPATAN_LO', 'NONOP', 'LUAR_BIASA'],
  BEBAN: ['BEBAN', 'NONOP', 'LUAR_BIASA'],
};

const has = (re, a) => re.test(a.nama ?? '');
const awal = (a, ...p) => p.some((x) => String(a.kode ?? '').startsWith(x));

/**
 * Pemetaan bawaan satu akun → { lra, lo, neraca } (kode pos internal / null).
 * Aturan memakai kode bagan akun standar RS (coa.default.js) lebih dulu, lalu kategori/nama
 * untuk akun buatan RS.
 * @param {{ kode:string, nama:string, tipe:string, kategori:string, arus_kas:string, saldo_normal:'D'|'K' }} a
 */
export function pemetaanBawaan(a) {
  const out = { lra: null, lo: null, neraca: null };
  if (a.tipe === 'ASET') {
    const kontra = a.saldo_normal === 'K';
    if (a.arus_kas === 'KAS') out.neraca = 'N.AL.KAS';
    else if (a.kategori === 'ASET_LANCAR') {
      if (kontra) out.neraca = 'N.AL.PENYISIHAN';
      else if (awal(a, '1-12') || has(/piutang/i, a)) [out.neraca, out.lra] = ['N.AL.PIUTANG', 'LRA.PDP.JASA'];
      else if (awal(a, '1-13') || has(/persediaan/i, a)) [out.neraca, out.lra] = ['N.AL.PERSEDIAAN', 'LRA.BLJ.BARANG_JASA'];
      else if (awal(a, '1-1403') || has(/pajak dibayar/i, a)) [out.neraca, out.lra] = ['N.AL.DIMUKA', 'LRA.NONANGGARAN'];
      else if (awal(a, '1-14') || has(/uang muka|dibayar di ?muka/i, a)) [out.neraca, out.lra] = ['N.AL.DIMUKA', 'LRA.BLJ.BARANG_JASA'];
      else [out.neraca, out.lra] = ['N.AL.LAIN', 'LRA.NONANGGARAN'];
    } else {
      if (has(/akumulasi amortisasi/i, a)) out.neraca = 'N.ALN.AKUM_AMORTISASI';
      else if (kontra || has(/akumulasi penyusutan/i, a)) out.neraca = 'N.AT.AKUMULASI';
      else if (has(/investasi/i, a)) [out.neraca, out.lra] = ['N.INV.PANJANG', 'LRA.PEMB.LAIN'];
      else if (has(/tanah/i, a)) [out.neraca, out.lra] = ['N.AT.TANAH', 'LRA.BLJ.MODAL_TANAH'];
      else if (has(/konstruksi/i, a)) [out.neraca, out.lra] = ['N.AT.KDP', 'LRA.BLJ.MODAL_GEDUNG'];
      else if (has(/gedung|bangunan/i, a)) [out.neraca, out.lra] = ['N.AT.GEDUNG', 'LRA.BLJ.MODAL_GEDUNG'];
      else if (has(/jalan|irigasi|jaringan/i, a)) [out.neraca, out.lra] = ['N.AT.JIJ', 'LRA.BLJ.MODAL_JIJ'];
      else if (awal(a, '1-23') || has(/tak ?berwujud|perangkat lunak|lisensi|software/i, a)) [out.neraca, out.lra] = ['N.ALN.ATB', 'LRA.BLJ.MODAL_AL'];
      else if (has(/alat|peralatan|mesin|kendaraan|inventaris/i, a)) [out.neraca, out.lra] = ['N.AT.PERALATAN', 'LRA.BLJ.MODAL_PERALATAN'];
      else if (awal(a, '1-21')) [out.neraca, out.lra] = ['N.AT.LAINNYA', 'LRA.BLJ.MODAL_ATL'];
      else [out.neraca, out.lra] = ['N.ALN.LAIN', 'LRA.NONANGGARAN'];
    }
    return out;
  }
  if (a.tipe === 'LIABILITAS') {
    if (a.kategori === 'LIABILITAS_PANJANG') {
      if (has(/imbalan kerja|pesangon|pensiun/i, a)) [out.neraca, out.lra] = ['N.KJPJ.LAIN', 'LRA.BLJ.PEGAWAI'];
      else if (has(/pinjaman|bank|kredit|obligasi/i, a)) [out.neraca, out.lra] = ['N.KJPJ.PINJAMAN', 'LRA.PEMB.PINJAMAN'];
      else [out.neraca, out.lra] = ['N.KJPJ.LAIN', 'LRA.PEMB.LAIN'];
      return out;
    }
    if (awal(a, '2-1401') || awal(a, '2-15') || has(/pph ?21|iuran bpjs/i, a)) [out.neraca, out.lra] = ['N.KJP.PFK', 'LRA.BLJ.PEGAWAI'];
    else if (awal(a, '2-1402', '2-1404') || has(/pph ?23|ppn/i, a)) [out.neraca, out.lra] = ['N.KJP.PFK', 'LRA.BLJ.BARANG_JASA'];
    else if (awal(a, '2-14') || has(/pajak|pph/i, a)) [out.neraca, out.lra] = ['N.KJP.PFK', 'LRA.NONANGGARAN'];
    else if (awal(a, '2-11') || has(/utang usaha|pemasok|supplier/i, a)) [out.neraca, out.lra] = ['N.KJP.UTANG_USAHA', 'LRA.BLJ.BARANG_JASA'];
    else if (awal(a, '2-12', '2-13') || has(/gaji|tunjangan|jasa pelayanan|honor/i, a)) [out.neraca, out.lra] = ['N.KJP.BEBAN', 'LRA.BLJ.PEGAWAI'];
    else if (awal(a, '2-16') || has(/diterima di ?muka|uang muka|deposit/i, a)) [out.neraca, out.lra] = ['N.KJP.PDDM', 'LRA.PDP.JASA'];
    else if (has(/pinjaman|bank/i, a)) [out.neraca, out.lra] = ['N.KJP.LAIN', 'LRA.PEMB.PINJAMAN'];
    else [out.neraca, out.lra] = ['N.KJP.LAIN', 'LRA.NONANGGARAN'];
    return out;
  }
  if (a.tipe === 'EKUITAS') {
    out.neraca = 'N.EKUITAS';
    // Setoran modal pemilik (APBN/APBD bagi BLU/BLUD) yang diterima tunai.
    if (a.kategori === 'EKUITAS' && has(/modal|penyertaan/i, a)) out.lra = 'LRA.PDP.APBN_APBD';
    return out;
  }
  if (a.tipe === 'PENDAPATAN') {
    if (has(/laba pelepasan|penjualan aset|pelepasan aset/i, a)) [out.lo, out.lra] = ['LO.NONOP.SURPLUS', 'LRA.PDP.LAIN'];
    else if (has(/hibah/i, a)) [out.lo, out.lra] = ['LO.PDP.HIBAH', 'LRA.PDP.HIBAH'];
    else if (has(/apbn|apbd/i, a)) [out.lo, out.lra] = ['LO.PDP.APBN_APBD', 'LRA.PDP.APBN_APBD'];
    else if (has(/kerja ?sama/i, a)) [out.lo, out.lra] = ['LO.PDP.LAIN', 'LRA.PDP.KERJASAMA'];
    else if (a.kategori === 'PENDAPATAN_USAHA') [out.lo, out.lra] = ['LO.PDP.JASA', 'LRA.PDP.JASA'];
    else if (has(/selisih lebih persediaan/i, a)) out.lo = 'LO.PDP.LAIN';
    else [out.lo, out.lra] = ['LO.PDP.LAIN', 'LRA.PDP.LAIN'];
    return out;
  }
  if (a.tipe === 'BEBAN') {
    if (has(/rugi pelepasan|kerugian pelepasan/i, a)) out.lo = 'LO.NONOP.DEFISIT';
    else if (has(/penyusutan|amortisasi/i, a)) out.lo = 'LO.BBN.PENYUSUTAN';
    else if (has(/kerugian kredit|penyisihan|cadangan/i, a)) out.lo = 'LO.BBN.PENYISIHAN';
    else if (has(/persediaan rusak|kedaluwarsa|selisih kurang/i, a)) out.lo = 'LO.BBN.LAIN';
    else if (has(/bunga/i, a)) [out.lo, out.lra] = ['LO.BBN.BUNGA', 'LRA.BLJ.BUNGA'];
    else if (has(/gaji|tunjangan|iuran bpjs|lembur|insentif|jasa pelayanan|honor|remunerasi|pegawai/i, a)) [out.lo, out.lra] = ['LO.BBN.PEGAWAI', 'LRA.BLJ.PEGAWAI'];
    else if (has(/harga pokok|bahan makanan|pemakaian bmhp|pemakaian barang|persediaan/i, a)) [out.lo, out.lra] = ['LO.BBN.PERSEDIAAN', 'LRA.BLJ.BARANG_JASA'];
    else if (has(/pemeliharaan|kalibrasi|perbaikan/i, a)) [out.lo, out.lra] = ['LO.BBN.PEMELIHARAAN', 'LRA.BLJ.BARANG_JASA'];
    else if (has(/perjalanan/i, a)) [out.lo, out.lra] = ['LO.BBN.PERJALANAN', 'LRA.BLJ.BARANG_JASA'];
    else if (awal(a, '5-9') || has(/pajak penghasilan/i, a)) [out.lo, out.lra] = ['LO.BBN.LAIN', 'LRA.BLJ.LAIN'];
    else if (a.kategori === 'BEBAN_LAIN' && !has(/administrasi bank/i, a)) [out.lo, out.lra] = ['LO.BBN.LAIN', 'LRA.BLJ.LAIN'];
    else [out.lo, out.lra] = ['LO.BBN.JASA', 'LRA.BLJ.BARANG_JASA'];
    return out;
  }
  return out;
}

/**
 * Aktivitas LAK (metode langsung, PSAP 03) dari kelompok pos LRA + arah arus.
 * Pembiayaan & non-anggaran dipisahkan; belanja modal = investasi.
 */
export function aktivitasLak(kelompokLra) {
  if (kelompokLra === 'BELANJA_MODAL') return 'INVESTASI';
  if (kelompokLra === 'PEMBIAYAAN') return 'PENDANAAN';
  if (kelompokLra === 'NON_ANGGARAN' || !kelompokLra) return 'TRANSITORIS';
  return 'OPERASI';
}

/**
 * Bagi `total` (sen, bertanda) ke bagian-bagian berbobot (sen ≥ 0) dengan metode sisa terbesar
 * sehingga jumlah hasil TEPAT = total. Fungsi murni.
 * @param {number} total
 * @param {number[]} bobot
 * @returns {number[]}
 */
export function bagiProporsional(total, bobot) {
  const sumW = bobot.reduce((a, b) => a + b, 0);
  if (!bobot.length) return [];
  if (sumW <= 0) {
    const out = bobot.map(() => 0);
    out[0] = total;
    return out;
  }
  const tanda = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const mentah = bobot.map((w) => (abs * w) / sumW);
  const dasar = mentah.map((x) => Math.floor(x));
  let sisa = abs - dasar.reduce((a, b) => a + b, 0);
  const urut = mentah.map((x, i) => [x - Math.floor(x), i]).sort((p, q) => q[0] - p[0] || p[1] - q[1]);
  for (let k = 0; sisa > 0 && k < urut.length; k++, sisa--) dasar[urut[k][1]] += 1;
  return dasar.map((x) => x * tanda);
}

/**
 * Alokasi arus kas satu jurnal ke akun lawan (fungsi murni).
 * @param {Array<{ akun_id:number, net:number, kas:boolean }>} baris  net = debit − kredit (sen) per akun dalam jurnal
 * @returns {Array<{ akun_id:number, kas:number }>} kas masuk (+) / keluar (−) per akun lawan; Σ = Δkas jurnal
 *
 * Δkas = Σ net akun kas. Bila Δkas > 0 (kas masuk) dibagi ke baris lawan yang berposisi KREDIT
 * (net < 0) secara proporsional; bila Δkas < 0 ke baris lawan berposisi DEBIT. Pasangan non-kas di
 * dalam jurnal yang sama (mis. diskon vs piutang) tidak memengaruhi arus kas. Transfer antar-kas
 * (Δkas = 0) tidak menghasilkan arus.
 */
export function alokasiKasJurnal(baris) {
  const dKas = baris.filter((b) => b.kas).reduce((a, b) => a + b.net, 0);
  if (!dKas) return [];
  const lawan = baris.filter((b) => !b.kas && (dKas > 0 ? b.net < 0 : b.net > 0));
  if (!lawan.length) {
    // Jurnal kas tidak seimbang dengan lawan berarah sama (tidak mungkin pada jurnal seimbang) —
    // jatuhkan ke akun non-kas mana pun agar total tetap utuh.
    const apa = baris.find((b) => !b.kas);
    return apa ? [{ akun_id: apa.akun_id, kas: dKas }] : [];
  }
  const bagian = bagiProporsional(dKas, lawan.map((b) => Math.abs(b.net)));
  return lawan.map((b, i) => ({ akun_id: b.akun_id, kas: bagian[i] })).filter((x) => x.kas !== 0);
}
