/**
 * LIMBAH B3 — aturan murni (tanpa DB, mudah diuji).
 *
 * Batas waktu penyimpanan limbah B3 oleh penghasil (Permen LHK 6/2021 tentang Tata Cara &
 * Persyaratan Pengelolaan Limbah B3):
 *   - timbulan ≥ 50 kg/hari                     → paling lama 90 hari
 *   - timbulan < 50 kg/hari, kategori bahaya 1  → paling lama 180 hari
 *   - kategori bahaya 2                          → paling lama 365 hari
 *   - limbah infeksius (A337-1)                  → 2 hari pada suhu > 0 °C, 90 hari pada suhu ≤ 0 °C
 * Nilai bawaan per jenis disimpan di master (limbah_jenis) agar dapat disesuaikan dengan rincian
 * teknis / persetujuan lingkungan RS; aturan 50 kg/hari diterapkan otomatis untuk kategori 1.
 */

export const KARAKTERISTIK = ['MUDAH_MELEDAK', 'MUDAH_MENYALA', 'REAKTIF', 'INFEKSIUS', 'KOROSIF', 'BERACUN'];
export const PERAN_PIHAK = ['PENGANGKUT', 'PENGUMPUL', 'PENGOLAH', 'PEMANFAAT', 'PENIMBUN'];
export const CARA_KELUAR = ['DISERAHKAN', 'DIOLAH_SENDIRI', 'DIMANFAATKAN_SENDIRI', 'DITIMBUN_SENDIRI'];
/** Ambang timbulan harian (kg) yang memperpendek batas simpan kategori 1 menjadi 90 hari. */
export const AMBANG_KG_HARIAN = 50;
/** Izin/kontrak pihak ketiga dianggap "segera berakhir" bila sisa ≤ N hari. */
export const AMBANG_IZIN_HARI = 60;

const toDate = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00`);
/** Selisih hari kalender b − a (YYYY-MM-DD). */
export const hariAntara = (a, b) => Math.round((toDate(b) - toDate(a)) / 86_400_000);

/** "BERACUN,KOROSIF" / ['BERACUN'] → array kode karakteristik. */
export const daftarSet = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);

/**
 * Batas lama simpan efektif (hari) satu jenis limbah di satu TPS.
 * @param {{ kategori_bahaya:number, karakteristik:string|string[], batas_simpan_hari:number, batas_simpan_dingin_hari?:number|null }} jenis
 * @param {{ berpendingin?:boolean|number, rataHarianKg?:number }} ctx
 * @returns {{ hari:number, dasar:string }}
 */
export function batasSimpanEfektif(jenis, { berpendingin = false, rataHarianKg = 0 } = {}) {
  const infeksius = daftarSet(jenis.karakteristik).includes('INFEKSIUS');
  if (infeksius && Number(berpendingin) && jenis.batas_simpan_dingin_hari) {
    return { hari: Number(jenis.batas_simpan_dingin_hari), dasar: 'Infeksius, disimpan pada suhu ≤ 0 °C' };
  }
  let hari = Number(jenis.batas_simpan_hari);
  let dasar = infeksius ? 'Infeksius, disimpan pada suhu > 0 °C' : `Kategori ${jenis.kategori_bahaya}`;
  if (!infeksius && Number(jenis.kategori_bahaya) === 1 && rataHarianKg >= AMBANG_KG_HARIAN && hari > 90) {
    hari = 90;
    dasar = `Kategori 1, timbulan ≥ ${AMBANG_KG_HARIAN} kg/hari`;
  }
  return { hari, dasar };
}

/**
 * Tanggal timbulan TERTUA yang masih tersimpan (FIFO: limbah yang keluar adalah yang paling lama).
 * @param {{ tanggal:string, berat_kg:number }[]} masukTerbaruDulu  timbulan diurutkan TERBARU → terlama
 * @param {number} stokKg  sisa di TPS (Σ masuk − Σ keluar)
 * @returns {string|null}
 */
export function tanggalTertua(masukTerbaruDulu, stokKg) {
  if (!(stokKg > 0.0005)) return null;
  let kumulatif = 0;
  let tgl = null;
  for (const m of masukTerbaruDulu) {
    kumulatif += Number(m.berat_kg);
    tgl = String(m.tanggal).slice(0, 10);
    if (kumulatif + 0.0005 >= stokKg) break;
  }
  return tgl;
}

/**
 * Status lama simpan: LEWAT bila umur > batas; SEGERA bila sisa ≤ 20% batas (min. 1 hari).
 * @returns {'AMAN'|'SEGERA'|'LEWAT'}
 */
export function statusSimpan(umurHari, batasHari) {
  if (umurHari == null) return 'AMAN';
  if (umurHari > batasHari) return 'LEWAT';
  const ambang = Math.max(1, Math.floor(batasHari * 0.2));
  return batasHari - umurHari <= ambang ? 'SEGERA' : 'AMAN';
}

/** Status masa berlaku izin/kontrak pada `hariIni`. */
export function statusIzin(berlakuSampai, hariIni, ambang = AMBANG_IZIN_HARI) {
  if (!berlakuSampai) return { status: 'TIDAK_ADA', sisa_hari: null };
  const sisa = hariAntara(hariIni, berlakuSampai);
  if (sisa < 0) return { status: 'KEDALUWARSA', sisa_hari: sisa };
  if (sisa <= ambang) return { status: 'SEGERA', sisa_hari: sisa };
  return { status: 'BERLAKU', sisa_hari: sisa };
}

/** Apakah kode limbah tercakup izin pihak ketiga (kosong = tidak dibatasi). */
export function izinMencakup(kodeLimbahIzin, kode) {
  const daftar = String(kodeLimbahIzin ?? '')
    .split(/[,;\s]+/)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
  return !daftar.length || daftar.includes(String(kode).toUpperCase());
}

/**
 * Periode laporan: "2026-S1" (Jan–Jun), "2026-S2" (Jul–Des), atau "YYYY-MM-DD_YYYY-MM-DD".
 * @returns {{ dari:string, sampai:string, label:string }}
 */
export function periodeLaporan(kode) {
  const s = String(kode ?? '').trim();
  let m = /^(\d{4})-S([12])$/.exec(s);
  if (m) {
    const th = Number(m[1]);
    return m[2] === '1'
      ? { dari: `${th}-01-01`, sampai: `${th}-06-30`, label: `Semester I ${th}` }
      : { dari: `${th}-07-01`, sampai: `${th}-12-31`, label: `Semester II ${th}` };
  }
  m = /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(s);
  if (m && m[1] <= m[2]) return { dari: m[1], sampai: m[2], label: `${m[1]} s.d. ${m[2]}` };
  return null;
}

/**
 * Saldo minimum suatu TPS×jenis pada/ sesudah tanggal `sejak` bila ditambah `delta` mulai `sejak`.
 * Dipakai untuk memastikan pembatalan timbulan / pengeluaran tidak membuat saldo negatif di
 * tanggal mana pun (neraca periode lalu tetap konsisten).
 * @param {{ tanggal:string, kg:number }[]} mutasi  +masuk / −keluar (semua tanggal)
 * @param {string} sejak YYYY-MM-DD
 * @param {number} delta perubahan yang diuji (negatif = mengurangi)
 */
export function saldoMinimalSejak(mutasi, sejak, delta) {
  const urut = [...mutasi].sort((a, b) => (a.tanggal < b.tanggal ? -1 : a.tanggal > b.tanggal ? 1 : 0));
  let saldo = 0;
  let i = 0;
  // saldo s.d. sebelum `sejak`, lalu perubahan yang diuji. Yang dinilai saldo AKHIR HARI (urutan
  // mutasi dalam satu hari tidak diketahui), mulai hari `sejak`.
  for (; i < urut.length && urut[i].tanggal < sejak; i++) saldo += urut[i].kg;
  saldo += delta;
  let min = i >= urut.length || urut[i].tanggal > sejak ? saldo : Infinity;
  while (i < urut.length) {
    const tgl = urut[i].tanggal;
    for (; i < urut.length && urut[i].tanggal === tgl; i++) saldo += urut[i].kg;
    min = Math.min(min, saldo);
  }
  return Math.round(min * 1000) / 1000;
}

/** Bulatkan kg ke 3 desimal (sesuai DECIMAL(12,3)). */
export const kg = (n) => Math.round(Number(n || 0) * 1000) / 1000;
