/**
 * CICILAN PIUTANG PASIEN — fungsi murni (tanpa DB): susun jadwal angsuran, validasi jadwal manual,
 * alokasi pembayaran ke angsuran, dan pengelompokan umur (aging). Diuji di tests/cicilan-f1.test.js.
 * Semua nominal dalam RUPIAH BULAT (sama dengan kasir: billing.service.js rp()).
 */

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Tambah n bulan dengan penyesuaian akhir bulan (31 Jan + 1 bulan → 28/29 Feb). */
export function tambahBulan(tanggal, n) {
  const d = parse(tanggal);
  const hari = d.getDate();
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const akhir = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  t.setDate(Math.min(hari, akhir));
  return fmt(t);
}

export function tambahHari(tanggal, n) {
  const d = parse(tanggal);
  d.setDate(d.getDate() + n);
  return fmt(d);
}

export const INTERVAL = { BULANAN: 'BULANAN', DUA_MINGGUAN: 'DUA_MINGGUAN', MINGGUAN: 'MINGGUAN' };

/**
 * Jadwal otomatis: nominal dibagi rata (rupiah bulat), sisa pembagian ditambahkan ke angsuran pertama.
 * @param {{ total:number, jumlah:number, mulai:string, interval?:keyof INTERVAL }} p
 * @returns {{ ke:number, jatuh_tempo:string, nominal:number }[]}
 */
export function susunJadwal({ total, jumlah, mulai, interval = 'BULANAN' }) {
  const t = Math.round(Number(total));
  const n = Number(jumlah);
  if (!(t > 0)) throw new Error('Total harus lebih dari 0');
  if (!Number.isInteger(n) || n < 1 || n > 36) throw new Error('Jumlah angsuran 1–36');
  if (t < n) throw new Error('Total terlalu kecil untuk jumlah angsuran ini');
  const dasar = Math.floor(t / n);
  const sisa = t - dasar * n;
  const out = [];
  for (let i = 0; i < n; i++) {
    const jatuh = interval === 'MINGGUAN' ? tambahHari(mulai, 7 * i) : interval === 'DUA_MINGGUAN' ? tambahHari(mulai, 14 * i) : tambahBulan(mulai, i);
    out.push({ ke: i + 1, jatuh_tempo: jatuh, nominal: dasar + (i === 0 ? sisa : 0) });
  }
  return out;
}

/**
 * Validasi jadwal manual. @returns {string|null} pesan galat
 * @param {{ jatuh_tempo:string, nominal:number }[]} jadwal
 */
export function cekJadwal(jadwal, total, hariIni, { maksTahun = 3 } = {}) {
  if (!Array.isArray(jadwal) || !jadwal.length) return 'Jadwal angsuran kosong';
  if (jadwal.length > 36) return 'Maksimal 36 angsuran';
  const batas = tambahBulan(hariIni, maksTahun * 12);
  let jumlah = 0;
  let sebelum = null;
  for (const [i, a] of jadwal.entries()) {
    const nominal = Number(a.nominal);
    if (!Number.isInteger(nominal) || nominal <= 0) return `Angsuran ke-${i + 1}: nominal harus rupiah bulat > 0`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.jatuh_tempo))) return `Angsuran ke-${i + 1}: tanggal jatuh tempo tidak valid`;
    if (a.jatuh_tempo < hariIni) return `Angsuran ke-${i + 1}: jatuh tempo tidak boleh sebelum hari ini`;
    if (a.jatuh_tempo > batas) return `Angsuran ke-${i + 1}: jatuh tempo maksimal ${maksTahun} tahun dari hari ini`;
    if (sebelum && a.jatuh_tempo <= sebelum) return `Angsuran ke-${i + 1}: jatuh tempo harus setelah angsuran sebelumnya`;
    sebelum = a.jatuh_tempo;
    jumlah += nominal;
  }
  if (jumlah !== Math.round(Number(total))) return `Jumlah angsuran (${jumlah.toLocaleString('id-ID')}) harus sama dengan sisa tagihan (${Math.round(Number(total)).toLocaleString('id-ID')})`;
  return null;
}

/**
 * Alokasikan total pembayaran (setelah rencana dibuat) ke angsuran berurutan.
 * @param {{ ke:number, nominal:number }[]} angsuran
 * @returns {{ ke:number, terbayar:number, status:'BELUM'|'SEBAGIAN'|'LUNAS' }[]}
 */
export function alokasi(angsuran, totalBayar) {
  let sisa = Math.max(0, Math.round(Number(totalBayar) || 0));
  return [...angsuran]
    .sort((a, b) => a.ke - b.ke)
    .map((a) => {
      const nominal = Math.round(Number(a.nominal));
      const bayar = Math.min(nominal, sisa);
      sisa -= bayar;
      return { ke: a.ke, terbayar: bayar, status: bayar >= nominal ? 'LUNAS' : bayar > 0 ? 'SEBAGIAN' : 'BELUM' };
    });
}

export const BUCKET_UMUR = [
  { key: 'belum', label: 'Belum jatuh tempo' },
  { key: '1_30', label: 'Lewat 1–30 hari' },
  { key: '31_60', label: 'Lewat 31–60 hari' },
  { key: '61_90', label: 'Lewat 61–90 hari' },
  { key: 'gt_90', label: 'Lewat > 90 hari' },
];

/** Kelompok umur berdasarkan hari lewat jatuh tempo (≤ 0 = belum). */
export function bucketLewat(hariLewat) {
  const h = Number(hariLewat);
  if (h <= 0) return 'belum';
  if (h <= 30) return '1_30';
  if (h <= 60) return '31_60';
  if (h <= 90) return '61_90';
  return 'gt_90';
}
