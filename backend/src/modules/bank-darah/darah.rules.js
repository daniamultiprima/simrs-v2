/**
 * ATURAN KLINIS BANK DARAH (fungsi murni — tanpa database, diuji di tests/bank-darah.test.js).
 *
 * Mengacu Permenkes 91/2015 (Standar Pelayanan Transfusi Darah) & praktik umum BDRS:
 *
 *  1. Kecocokan ABO/Rh antara golongan PASIEN (resipien) dan KANTONG (donor):
 *     - Sel darah merah (PRC/WE): sel donor tidak boleh membawa antigen yang
 *       antibodinya dimiliki pasien → O menerima O; A menerima A/O; B menerima B/O;
 *       AB menerima semua.
 *     - Darah lengkap (WB): mengandung sel + plasma → WAJIB golongan ABO identik.
 *     - Plasma (FFP): kebalikan sel darah merah → plasma AB untuk semua; O hanya untuk O.
 *     - Rhesus: pasien Rh(−) WAJIB menerima sel darah merah/WB Rh(−).
 *     - Trombosit & kriopresipitat: diutamakan plasma-kompatibel; bila tidak, boleh
 *       diberikan dengan PERINGATAN (keputusan DPJP), Rh(+) ke pasien Rh(−) → pertimbangkan anti-D.
 *  2. Interpretasi uji silang serasi (crossmatch) mayor/minor/autokontrol.
 *  3. Saran kantong FEFO (first expired, first out) yang cocok & belum kedaluwarsa.
 */

export const GOLONGAN = ['A', 'B', 'AB', 'O'];
export const RHESUS = ['+', '-'];

/** Golongan donor SEL DARAH MERAH yang boleh diterima resipien. */
const SEL_OK = { O: ['O'], A: ['A', 'O'], B: ['B', 'O'], AB: ['AB', 'A', 'B', 'O'] };
/** Golongan donor PLASMA yang boleh diterima resipien. */
const PLASMA_OK = { O: ['O', 'A', 'B', 'AB'], A: ['A', 'AB'], B: ['B', 'AB'], AB: ['AB'] };

/**
 * Cek kecocokan kantong untuk pasien.
 * @param {'WHOLE_BLOOD'|'SEL_DARAH_MERAH'|'PLASMA'|'TROMBOSIT'|'KRIOPRESIPITAT'} jenis jenis komponen
 * @param {{golongan:string, rhesus:string}} pasien  hasil periksa golongan BDRS
 * @param {{golongan:string, rhesus:string}} kantong
 * @returns {{ ok:boolean, identik:boolean, alasan:string|null, peringatan:string[] }}
 */
export function cekKompatibel(jenis, pasien, kantong) {
  const peringatan = [];
  if (!GOLONGAN.includes(pasien?.golongan) || !RHESUS.includes(pasien?.rhesus)) {
    return { ok: false, identik: false, alasan: 'Golongan darah & rhesus pasien belum diperiksa', peringatan };
  }
  if (!GOLONGAN.includes(kantong?.golongan) || !RHESUS.includes(kantong?.rhesus)) {
    return { ok: false, identik: false, alasan: 'Golongan darah kantong tidak valid', peringatan };
  }
  const identik = pasien.golongan === kantong.golongan && pasien.rhesus === kantong.rhesus;
  const tolak = (alasan) => ({ ok: false, identik, alasan, peringatan });
  const rhTidakCocok = pasien.rhesus === '-' && kantong.rhesus === '+';

  switch (jenis) {
    case 'WHOLE_BLOOD':
      if (pasien.golongan !== kantong.golongan) return tolak(`Darah lengkap wajib golongan ABO identik (pasien ${pasien.golongan}, kantong ${kantong.golongan})`);
      if (rhTidakCocok) return tolak('Pasien Rh(−) tidak boleh menerima darah Rh(+)');
      break;
    case 'SEL_DARAH_MERAH':
      if (!SEL_OK[pasien.golongan].includes(kantong.golongan)) return tolak(`Sel darah merah golongan ${kantong.golongan} tidak cocok untuk pasien golongan ${pasien.golongan}`);
      if (rhTidakCocok) return tolak('Pasien Rh(−) tidak boleh menerima sel darah merah Rh(+)');
      break;
    case 'PLASMA':
      if (!PLASMA_OK[pasien.golongan].includes(kantong.golongan)) return tolak(`Plasma golongan ${kantong.golongan} tidak cocok untuk pasien golongan ${pasien.golongan}`);
      break;
    case 'TROMBOSIT':
    case 'KRIOPRESIPITAT':
      if (!PLASMA_OK[pasien.golongan].includes(kantong.golongan)) peringatan.push(`Plasma kantong (${kantong.golongan}) tidak kompatibel dengan pasien (${pasien.golongan}) — berikan hanya bila tidak ada alternatif`);
      if (jenis === 'TROMBOSIT' && rhTidakCocok) peringatan.push('Trombosit Rh(+) untuk pasien Rh(−) — pertimbangkan imunoglobulin anti-D (terutama perempuan usia subur)');
      break;
    default:
      return tolak('Jenis komponen tidak dikenal');
  }
  return { ok: true, identik, alasan: null, peringatan };
}

/**
 * Interpretasi uji silang serasi.
 *   Mayor (+)                       → INKOMPATIBEL (antibodi pasien vs sel donor) — jangan diberikan
 *   Mayor (−) Minor (−) AK (−)      → KOMPATIBEL
 *   Mayor (−) Minor (+) AK (−)      → INKOMPATIBEL (antibodi pada plasma donor) — ganti kantong
 *   Mayor (−) AK (+)                → BERSYARAT (autoantibodi pasien) — boleh dikeluarkan atas persetujuan DPJP
 * @param {'NEGATIF'|'POSITIF'} mayor
 * @param {'NEGATIF'|'POSITIF'} minor
 * @param {'NEGATIF'|'POSITIF'} autokontrol
 */
export function hasilCrossmatch(mayor, minor, autokontrol) {
  if (mayor === 'POSITIF') return 'INKOMPATIBEL';
  if (autokontrol === 'POSITIF') return 'BERSYARAT';
  if (minor === 'POSITIF') return 'INKOMPATIBEL';
  return 'KOMPATIBEL';
}

/**
 * Saran kantong untuk sebuah permintaan: hanya yang TERSEDIA, belum kedaluwarsa
 * (tgl_kedaluwarsa ≥ hariIni), dan lolos aturan kecocokan; diurutkan FEFO
 * (kedaluwarsa paling awal dulu), lalu golongan identik, lalu nomor terkecil.
 * @param {Array<{id:number, golongan:string, rhesus:string, tgl_kedaluwarsa:string, status:string}>} kantong
 * @param {{golongan:string, rhesus:string}} pasien
 * @param {string} jenis jenis komponen
 * @param {string} hariIni YYYY-MM-DD
 */
export function saranFefo(kantong, pasien, jenis, hariIni) {
  return kantong
    .filter((k) => k.status === 'TERSEDIA' && String(k.tgl_kedaluwarsa).slice(0, 10) >= hariIni)
    .map((k) => ({ ...k, cek: cekKompatibel(jenis, pasien, k) }))
    .filter((k) => k.cek.ok)
    .sort((a, b) => {
      const ea = String(a.tgl_kedaluwarsa).slice(0, 10);
      const eb = String(b.tgl_kedaluwarsa).slice(0, 10);
      if (ea !== eb) return ea < eb ? -1 : 1;
      if (a.cek.identik !== b.cek.identik) return a.cek.identik ? -1 : 1;
      return a.id - b.id;
    })
    .map(({ cek, ...k }) => ({ ...k, identik: cek.identik, peringatan: cek.peringatan }));
}

/**
 * Status permintaan dihitung dari jumlah kantong yang dicadangkan & diserahkan.
 * @param {{status:string, jumlah_kantong:number, golongan_pasien:string|null}} p
 * @param {{ diserahkan:number, dicadangkan:number }} n
 */
export function hitungStatusPermintaan(p, n) {
  if (p.status === 'BATAL') return 'BATAL';
  if (n.diserahkan >= p.jumlah_kantong) return 'SELESAI';
  if (n.diserahkan + n.dicadangkan >= p.jumlah_kantong) return 'SIAP';
  if (p.golongan_pasien || n.diserahkan || n.dicadangkan) return 'DIPROSES';
  return 'DIMINTA';
}
