/**
 * AKSES LAPORAN PER PERAN (least privilege).
 *
 * Setiap laporan di katalog REPORTS punya satu KATEGORI; pembacanya wajib memiliki
 * izin `laporan.<kategori>` (selain `laporan.lihat` untuk membuka modul Laporan):
 *
 *   kasir        rekap penerimaan kasir / pembayaran            (Kasir, Keuangan, Manajemen)
 *   keuangan     pendapatan & nilai rupiah                       (Keuangan, Manajemen)
 *   klinis       morbiditas, kematian, pasien pulang, register RM (Rekam Medis, Koder, Kepala Unit, Mutu)
 *   operasional  kunjungan, indikator RI, obat, penunjang, waktu tunggu, dll.
 *
 * Laporan OPERASIONAL/KLINIS yang memuat kolom rupiah (type 'money') tetap bisa dibuka
 * tanpa izin keuangan, tetapi kolom & ringkasan nilai rupiahnya DIHAPUS di server.
 * Laporan baru yang belum dipetakan dianggap 'keuangan' (paling ketat) sampai dipetakan.
 */
import { hasPermission } from '../../config/permissions.js';

export const KATEGORI_LAPORAN = {
  // kasir
  pembayaran: 'kasir',
  // keuangan
  pendapatan: 'keuangan',
  // klinis
  morbiditas: 'klinis',
  kematian: 'klinis',
  'pasien-pulang-ri': 'klinis',
  'no-rm': 'klinis',
  // operasional
  kunjungan: 'operasional',
  'indikator-ri': 'operasional',
  obat: 'operasional',
  'pasien-baru': 'operasional',
  'waktu-tunggu': 'operasional',
  'waktu-tunggu-obat': 'operasional',
  'kekosongan-obat': 'operasional',
  penunjang: 'operasional',
  'obat-retur': 'operasional',
  'obat-expired-rusak': 'operasional',
  'rekap-dokter': 'operasional',
  'kamar-detail': 'operasional',
  'kunjungan-wilayah': 'operasional',
};

export const kategoriLaporan = (nama) => (Object.hasOwn(KATEGORI_LAPORAN, nama) ? KATEGORI_LAPORAN[nama] : 'keuangan');

export const bolehLaporan = (user, nama) => hasPermission(user?.izin, `laporan.${kategoriLaporan(nama)}`);

/** Izin melihat nilai rupiah di laporan non-keuangan. */
export const bolehNilaiUang = (user) => hasPermission(user?.izin, 'laporan.keuangan');

const KUNCI_UANG = /(nilai|pendapatan|jasa|bruto|biaya|tarif|rupiah|kas_masuk|penerimaan)/i;

/** Hapus kolom/nilai rupiah dari laporan (untuk pembaca tanpa laporan.keuangan). */
export function tanpaNilaiUang(report) {
  const uang = new Set((report.columns ?? []).filter((c) => c.type === 'money').map((c) => c.key));
  if (!uang.size && !report.summary) return report;
  const out = { ...report, columns: (report.columns ?? []).filter((c) => !uang.has(c.key)) };
  if (Array.isArray(report.rows)) out.rows = report.rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !uang.has(k))));
  if (report.summary && typeof report.summary === 'object') {
    out.summary = Object.fromEntries(Object.entries(report.summary).filter(([k]) => !uang.has(k) && !KUNCI_UANG.test(k)));
  }
  if (report.chart && uang.has(report.chart.y)) delete out.chart;
  out.nilai_disembunyikan = uang.size > 0;
  return out;
}
