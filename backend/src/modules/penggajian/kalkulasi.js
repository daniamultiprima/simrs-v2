/**
 * KALKULASI PENGGAJIAN — fungsi MURNI (tanpa database) agar mudah diuji.
 *
 * Dasar hukum (verifikasi berkala oleh bagian SDM/keuangan):
 *  - PPh 21: PP 58/2023 & PMK 168/2023
 *      · Januari–November: PPh = penghasilan bruto bulan itu × tarif efektif (TER) kategori A/B/C
 *      · Masa pajak terakhir (Desember / bulan berhenti bekerja): PPh setahun dihitung ulang
 *        dengan tarif Pasal 17 UU PPh (jo. UU HPP), dikurangi PPh yang sudah dipotong.
 *      · Sejak 2024 NIK berfungsi sebagai NPWP, sehingga tidak ada lagi tarif lebih tinggi
 *        20% bagi pegawai "tanpa NPWP" selama NIK tercatat.
 *  - BPJS Kesehatan: 5% upah (4% pemberi kerja, 1% pegawai), dengan batas atas upah.
 *  - BPJS Ketenagakerjaan: JHT 5,7% (3,7% + 2%), JP 3% (2% + 1%, batas upah JP),
 *    JKK 0,24–1,74% & JKM 0,3% ditanggung pemberi kerja.
 *  - Lembur: PP 35/2021 — upah sejam = 1/173 upah sebulan.
 *
 * Pembulatan: iuran BPJS dibulatkan ke rupiah terdekat; PPh dibulatkan ke bawah (rupiah penuh).
 */

const round = (n) => Math.round(Number(n) || 0);
const floor = (n) => Math.floor(Number(n) || 0);

/**
 * Cari tarif TER untuk penghasilan bruto sebulan.
 * @param {{kategori:string,batas_bawah:number,batas_atas:number|null,tarif_persen:number}[]} tabel
 */
export function tarifTER(tabel, kategori, bruto) {
  const b = Number(bruto);
  const row = tabel.find((r) => r.kategori === kategori && b >= Number(r.batas_bawah) && (r.batas_atas == null || b <= Number(r.batas_atas)));
  // Nilai di antara dua batas (mis. 5.400.000,005) → pakai baris pertama yang batas bawahnya ≤ bruto.
  if (row) return Number(row.tarif_persen);
  const cand = tabel.filter((r) => r.kategori === kategori && b >= Number(r.batas_bawah)).sort((x, y) => Number(y.batas_bawah) - Number(x.batas_bawah))[0];
  return cand ? Number(cand.tarif_persen) : 0;
}

/** PPh 21 bulanan dengan TER. */
export function pph21TER(tabel, kategori, bruto) {
  const tarif = tarifTER(tabel, kategori, bruto);
  return { tarif, pph: floor((Number(bruto) * tarif) / 100) };
}

/** Lapisan tarif Pasal 17 (UU HPP). */
export const LAPISAN_PASAL17 = [
  { sampai: 60_000_000, tarif: 5 },
  { sampai: 250_000_000, tarif: 15 },
  { sampai: 500_000_000, tarif: 25 },
  { sampai: 5_000_000_000, tarif: 30 },
  { sampai: Infinity, tarif: 35 },
];

/** PPh terutang setahun atas PKP (Pasal 17). */
export function pasal17(pkp) {
  let sisa = Math.max(0, Number(pkp));
  let bawah = 0;
  let pajak = 0;
  for (const l of LAPISAN_PASAL17) {
    if (sisa <= 0) break;
    const lebar = l.sampai - bawah;
    const kena = Math.min(sisa, lebar);
    pajak += (kena * l.tarif) / 100;
    sisa -= kena;
    bawah = l.sampai;
  }
  return floor(pajak);
}

/**
 * Hitung ulang PPh 21 setahun pada masa pajak terakhir.
 * @param {{ brutoSetahun:number, iuranPensiunSetahun:number, jumlahBulan:number, ptkp:number,
 *           pphSudahDipotong:number, biayaJabatanPersen:number, biayaJabatanMaksBulan:number }} a
 */
export function pph21MasaTerakhir(a) {
  const biayaJabatan = Math.min(floor((a.brutoSetahun * a.biayaJabatanPersen) / 100), a.biayaJabatanMaksBulan * a.jumlahBulan);
  const neto = a.brutoSetahun - biayaJabatan - a.iuranPensiunSetahun;
  // PKP dibulatkan ke bawah dalam ribuan rupiah penuh.
  const pkp = Math.max(0, Math.floor((neto - a.ptkp) / 1000) * 1000);
  const pphSetahun = pasal17(pkp);
  return {
    biayaJabatan,
    neto,
    pkp,
    pphSetahun,
    pphSudahDipotong: a.pphSudahDipotong,
    // Negatif = kelebihan potong yang wajib dikembalikan ke pegawai.
    pphMasaIni: pphSetahun - a.pphSudahDipotong,
  };
}

/**
 * Iuran BPJS Kesehatan & Ketenagakerjaan.
 * @param {number} upah upah dasar (gaji pokok + tunjangan tetap)
 * @param {Record<string, number>} p parameter (kunci gaji_parameter)
 * @param {{ kes?:boolean, tk?:boolean, jp?:boolean }} ikut
 */
export function iuranBpjs(upah, p, ikut = {}) {
  const u = Math.max(0, Number(upah));
  const kes = ikut.kes !== false;
  const tk = ikut.tk !== false;
  const jp = tk && ikut.jp !== false;
  const dasarKes = Math.min(u, p.BPJS_KES_BATAS_UPAH);
  const dasarJp = Math.min(u, p.JP_BATAS_UPAH);
  return {
    bpjs_kes_perusahaan: kes ? round((dasarKes * p.BPJS_KES_PERUSAHAAN) / 100) : 0,
    bpjs_kes_pegawai: kes ? round((dasarKes * p.BPJS_KES_PEGAWAI) / 100) : 0,
    jht_perusahaan: tk ? round((u * p.JHT_PERUSAHAAN) / 100) : 0,
    jht_pegawai: tk ? round((u * p.JHT_PEGAWAI) / 100) : 0,
    jp_perusahaan: jp ? round((dasarJp * p.JP_PERUSAHAAN) / 100) : 0,
    jp_pegawai: jp ? round((dasarJp * p.JP_PEGAWAI) / 100) : 0,
    jkk: tk ? round((u * p.JKK_PERSEN) / 100) : 0,
    jkm: tk ? round((u * p.JKM_PERSEN) / 100) : 0,
  };
}

/**
 * Upah lembur (PP 35/2021 Pasal 31).
 *  Hari kerja : jam ke-1 × 1,5; jam berikutnya × 2.
 *  Hari libur, pola 6 hari kerja: jam 1–7 × 2; jam 8 × 3; jam 9–11 × 4.
 *  Hari libur, pola 5 hari kerja: jam 1–8 × 2; jam 9 × 3; jam 10–12 × 4.
 * Menit dihitung proporsional per jam.
 * @returns {{ upahSejam:number, jamSetara:number, upah:number }}
 */
export function upahLembur({ upahSebulan, menit, jenisHari, hariKerjaSeminggu = 6, pembagi = 173 }) {
  const upahSejam = Number(upahSebulan) / pembagi;
  const jam = Math.max(0, Number(menit)) / 60;
  const tiers =
    jenisHari === 'KERJA'
      ? [{ n: 1, x: 1.5 }, { n: Infinity, x: 2 }]
      : Number(hariKerjaSeminggu) === 5
        ? [{ n: 8, x: 2 }, { n: 1, x: 3 }, { n: Infinity, x: 4 }]
        : [{ n: 7, x: 2 }, { n: 1, x: 3 }, { n: Infinity, x: 4 }];
  let sisa = jam;
  let setara = 0;
  for (const t of tiers) {
    if (sisa <= 0) break;
    const ambil = Math.min(sisa, t.n);
    setara += ambil * t.x;
    sisa -= ambil;
  }
  return { upahSejam: round(upahSejam), jamSetara: Math.round(setara * 100) / 100, upah: round(upahSejam * setara) };
}

/**
 * Rakit satu slip gaji dari daftar item pendapatan/potongan.
 * @param {{ items: {kode:string,nama:string,jenis:'PENDAPATAN'|'POTONGAN',kena_pajak:boolean,dasar_bpjs?:boolean,nominal:number,is_manual?:boolean}[],
 *           param: Record<string,number>, ter: any[], kategori: string, ikut: {kes:boolean,tk:boolean,jp:boolean},
 *           masaTerakhir?: { brutoSebelumnya:number, iuranSebelumnya:number, pphSebelumnya:number, jumlahBulan:number, ptkp:number } }} a
 */
export function hitungSlip(a) {
  const pendapatan = a.items.filter((i) => i.jenis === 'PENDAPATAN');
  const potonganManual = a.items.filter((i) => i.jenis === 'POTONGAN');
  const total_pendapatan = pendapatan.reduce((s, i) => s + round(i.nominal), 0);
  const upah_bpjs = pendapatan.filter((i) => i.dasar_bpjs).reduce((s, i) => s + round(i.nominal), 0);
  const kenaPajak = pendapatan.filter((i) => i.kena_pajak).reduce((s, i) => s + round(i.nominal), 0);

  const bpjs = iuranBpjs(upah_bpjs, a.param, a.ikut);
  // Premi yang dibayar pemberi kerja (BPJS Kes, JKK, JKM) termasuk penghasilan bruto
  // untuk PPh 21; JHT & JP bagian pemberi kerja tidak termasuk.
  const bruto_pajak = kenaPajak + bpjs.bpjs_kes_perusahaan + bpjs.jkk + bpjs.jkm;

  let pph21;
  let tarif_ter = 0;
  let metode_pph = 'TER';
  let detail = null;
  if (a.masaTerakhir) {
    metode_pph = 'PASAL17';
    const r = pph21MasaTerakhir({
      brutoSetahun: a.masaTerakhir.brutoSebelumnya + bruto_pajak,
      iuranPensiunSetahun: a.masaTerakhir.iuranSebelumnya + bpjs.jht_pegawai + bpjs.jp_pegawai,
      jumlahBulan: a.masaTerakhir.jumlahBulan,
      ptkp: a.masaTerakhir.ptkp,
      pphSudahDipotong: a.masaTerakhir.pphSebelumnya,
      biayaJabatanPersen: a.param.BIAYA_JABATAN_PERSEN,
      biayaJabatanMaksBulan: a.param.BIAYA_JABATAN_MAKS_BULAN,
    });
    pph21 = r.pphMasaIni;
    detail = { metode: 'Pasal 17 (masa pajak terakhir)', bruto_setahun: a.masaTerakhir.brutoSebelumnya + bruto_pajak, ptkp: a.masaTerakhir.ptkp, ...r };
  } else {
    const r = pph21TER(a.ter, a.kategori, bruto_pajak);
    pph21 = r.pph;
    tarif_ter = r.tarif;
    detail = { metode: `TER kategori ${a.kategori}`, bruto: bruto_pajak, tarif_persen: r.tarif };
  }

  const potonganSistem = [
    { kode: 'BPJS_KES', nama: 'Iuran BPJS Kesehatan (1%)', nominal: bpjs.bpjs_kes_pegawai },
    { kode: 'JHT', nama: 'Iuran JHT BPJS Ketenagakerjaan (2%)', nominal: bpjs.jht_pegawai },
    { kode: 'JP', nama: 'Iuran Jaminan Pensiun (1%)', nominal: bpjs.jp_pegawai },
    { kode: 'PPH21', nama: pph21 < 0 ? 'PPh 21 (pengembalian kelebihan)' : 'PPh Pasal 21', nominal: pph21 },
  ].filter((x) => x.nominal !== 0);

  const total_potongan = potonganSistem.reduce((s, x) => s + x.nominal, 0) + potonganManual.reduce((s, i) => s + round(i.nominal), 0);
  return {
    total_pendapatan,
    upah_bpjs,
    ...bpjs,
    bruto_pajak,
    tarif_ter,
    metode_pph,
    pph21,
    total_potongan,
    neto: total_pendapatan - total_potongan,
    potonganSistem,
    detail,
  };
}
