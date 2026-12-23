/**
 * Daftar endpoint baca yang paling sering dipakai (untuk bench.mjs).
 * ID contoh (kunjungan RI aktif terlama, tagihan, resep, order, pasien) diambil dari DB uji
 * (DB_PORT / DB_NAME) agar endpoint detail memuat data bervolume realistis.
 */
process.env.TZ = 'Asia/Jakarta';
import mysql from 'mysql2/promise';

const c = await mysql.createConnection({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306), user: process.env.DB_USER ?? 'root', password: process.env.DB_PASSWORD ?? '', database: process.env.DB_NAME, dateStrings: true });
const one = async (sql) => (await c.query(sql))[0][0] ?? {};
const p = (n) => String(n).padStart(2, '0');
const d = new Date();
const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
const bulanLalu = new Date(d.getFullYear(), d.getMonth() - 1, 1);
const awalBulanLalu = `${bulanLalu.getFullYear()}-${p(bulanLalu.getMonth() + 1)}-01`;
const akhirBulanLalu = (() => {
  const x = new Date(d.getFullYear(), d.getMonth(), 0);
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
})();
const awalTahun = `${d.getFullYear()}-01-01`;

const ri = await one("SELECT id, pasien_id FROM kunjungan WHERE jenis = 'RI' AND status = 'DILAYANI' ORDER BY id LIMIT 1");
const rj = await one(`SELECT k.id, k.pasien_id, k.unit_id, k.dokter_id FROM kunjungan k WHERE k.jenis = 'RJ' AND k.status = 'SELESAI' AND k.waktu_daftar >= '${today}' ORDER BY k.id LIMIT 1`);
const pasienSering = await one(`SELECT pasien_id AS id FROM kunjungan WHERE id BETWEEN ${Number(rj.id) - 50000} AND ${Number(rj.id)} GROUP BY pasien_id ORDER BY COUNT(*) DESC LIMIT 1`);
const pas = await one(`SELECT id, no_rm, nik, no_bpjs, nama FROM pasien WHERE id = ${pasienSering.id}`);
const tagRi = await one(`SELECT id FROM tagihan WHERE kunjungan_id = ${ri.id}`);
const tagFinal = await one("SELECT id FROM tagihan WHERE status = 'FINAL' ORDER BY id DESC LIMIT 1");
const resep = await one(`SELECT id, depo_id FROM resep WHERE waktu_resep >= '${today}' ORDER BY id LIMIT 1`);
const order = await one(`SELECT o.id FROM order_penunjang o JOIN order_penunjang_item i ON i.order_id = o.id WHERE o.jenis = 'LAB' AND o.status = 'SELESAI' ORDER BY o.id DESC LIMIT 1`);
const poli = await one("SELECT id FROM unit WHERE jenis = 'POLI' ORDER BY id LIMIT 1");
const igd = await one("SELECT id FROM unit WHERE jenis = 'IGD' LIMIT 1");
const lab = await one("SELECT id FROM unit WHERE jenis = 'LAB' LIMIT 1");
const depo = await one("SELECT id FROM unit WHERE jenis = 'FARMASI' ORDER BY id LIMIT 1");
const akunKas = await one("SELECT id FROM akun WHERE kode = '1-1101'");
await c.end();

const namaDepan = pas.nama.split(' ')[0];
const namaBelakang = pas.nama.split(' ')[1] ?? pas.nama;

export const IDS = { ri, rj, pas, tagRi, tagFinal, resep, order, poli, igd, lab, depo, akunKas, today };

export default [
  // ---- Pencarian pasien ----
  { label: 'pasien.cari.nama', path: `/pasien?q=${encodeURIComponent(namaDepan)}` },
  { label: 'pasien.cari.nama2', path: `/pasien?q=${encodeURIComponent(`${namaDepan} ${namaBelakang}`)}` },
  { label: 'pasien.cari.potongan', path: `/pasien?q=${encodeURIComponent(namaBelakang.slice(1, 5))}` },
  { label: 'pasien.cari.rm', path: `/pasien?q=${pas.no_rm}` },
  { label: 'pasien.cari.rm-sebagian', path: `/pasien?q=${String(Number(pas.no_rm)).slice(-4)}` },
  { label: 'pasien.cari.nik', path: `/pasien?q=${pas.nik}` },
  { label: 'pasien.cari.bpjs', path: `/pasien?q=${pas.no_bpjs ?? '0001234567890'}` },
  { label: 'pasien.list.default', path: '/pasien' },
  { label: 'pasien.list.hal-500', path: '/pasien?page=500' },
  { label: 'pasien.options', path: `/pasien/options?q=${encodeURIComponent(namaDepan)}` },
  { label: 'pasien.detail', path: `/pasien/${pas.id}` },
  { label: 'pasien.riwayat', path: `/pasien/${pas.id}/riwayat` },
  // ---- Pendaftaran & antrean ----
  { label: 'kunjungan.list.hari-ini', path: `/kunjungan?tanggal=${today}` },
  { label: 'kunjungan.list.cari-nama', path: `/kunjungan?tanggal=${today}&q=${encodeURIComponent(namaDepan)}` },
  { label: 'kunjungan.ringkasan', path: '/kunjungan/ringkasan-hari-ini' },
  { label: 'kunjungan.detail', path: `/kunjungan/${ri.id}` },
  { label: 'antrean.hari-ini', path: `/antrean?tanggal=${today}&jenis=POLI` },
  { label: 'antrean.poli', path: `/antrean?tanggal=${today}&jenis=POLI&unit_id=${poli.id}` },
  // ---- Worklist ----
  { label: 'worklist.rj', path: `/kunjungan?jenis=RJ&unit_id=${poli.id}&tanggal=${today}&limit=100` },
  { label: 'worklist.igd.aktif', path: '/kunjungan?jenis=IGD&aktif=1&limit=100' },
  { label: 'worklist.ri.aktif', path: '/kunjungan?jenis=RI&aktif=1&limit=100' },
  { label: 'rawat-inap.pasien', path: '/rawat-inap/pasien' },
  { label: 'rawat-inap.bed-board', path: '/rawat-inap/bed-board' },
  // ---- RME workspace ----
  { label: 'rme.timeline', path: `/rme/kunjungan/${ri.id}/timeline` },
  { label: 'rme.cppt', path: `/rme/kunjungan/${ri.id}/cppt` },
  { label: 'rme.ttv', path: `/rme/kunjungan/${ri.id}/ttv` },
  { label: 'rme.diagnosa', path: `/rme/kunjungan/${ri.id}/diagnosa` },
  { label: 'rme.tindakan', path: `/rme/kunjungan/${ri.id}/tindakan` },
  { label: 'rme.resume', path: `/rme/kunjungan/${ri.id}/resume` },
  { label: 'rme.cppt-belum-verifikasi', path: '/rme/cppt/belum-verifikasi' },
  { label: 'farmasi.kunjungan', path: `/farmasi/kunjungan/${ri.id}` },
  { label: 'penunjang.kunjungan', path: `/penunjang/kunjungan/${ri.id}` },
  // ---- Farmasi ----
  { label: 'farmasi.worklist.aktif', path: `/farmasi/resep?depo_id=${depo.id}&status=DIKIRIM,DITELAAH,DISIAPKAN` },
  { label: 'farmasi.worklist.selesai', path: `/farmasi/resep?depo_id=${depo.id}&status=DISERAHKAN&tanggal=${today}` },
  { label: 'farmasi.worklist.cari', path: `/farmasi/resep?depo_id=${depo.id}&status=DISERAHKAN&tanggal=${today}&q=${encodeURIComponent(namaDepan)}` },
  { label: 'farmasi.resep.detail', path: `/farmasi/resep/${resep.id}` },
  { label: 'farmasi.stok', path: `/farmasi/stok?depo_id=${depo.id}` },
  { label: 'farmasi.stok.kartu', path: `/farmasi/stok/kartu?depo_id=${depo.id}&barang_id=1&dari=${awalBulanLalu}&sampai=${today}` },
  // ---- Penunjang ----
  { label: 'penunjang.worklist.baru', path: `/penunjang/order?jenis=LAB&status=DIMINTA` },
  { label: 'penunjang.worklist.proses', path: `/penunjang/order?jenis=LAB&status=DITERIMA,SAMPEL_DIAMBIL,DIPROSES` },
  { label: 'penunjang.worklist.selesai', path: `/penunjang/order?jenis=LAB&status=SELESAI&tanggal=${today}` },
  { label: 'penunjang.order.detail', path: `/penunjang/order/${order.id}` },
  // ---- Kasir ----
  { label: 'kasir.final', path: '/billing/tagihan?status=FINAL' },
  { label: 'kasir.lunas.hari-ini', path: `/billing/tagihan?status=LUNAS&tanggal=${today}&tanggal_akhir=${today}` },
  { label: 'kasir.cari', path: `/billing/tagihan?status=FINAL&q=${encodeURIComponent(namaDepan)}` },
  { label: 'kasir.tagihan.detail', path: `/billing/tagihan/${tagRi.id}` },
  { label: 'kasir.tagihan.kunjungan', path: `/billing/kunjungan/${ri.id}` },
  { label: 'kasir.rekap', path: `/billing/rekap-kasir?tanggal=${today}` },
  // ---- Laporan ----
  { label: 'laporan.kunjungan.bulan', path: `/laporan/kunjungan?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}&group=tanggal` },
  { label: 'laporan.kunjungan.unit', path: `/laporan/kunjungan?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}&group=unit` },
  { label: 'laporan.morbiditas', path: `/laporan/morbiditas?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'laporan.kematian', path: `/laporan/kematian?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'laporan.indikator-ri', path: `/laporan/indikator-ri?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'laporan.pendapatan', path: `/laporan/pendapatan?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}&group=sumber` },
  { label: 'laporan.obat', path: `/laporan/obat?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'laporan.pasien-baru', path: `/laporan/pasien-baru?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'laporan.waktu-tunggu', path: `/laporan/waktu-tunggu?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'rl.3.1', path: `/pelaporan/rl/RL3.1?tahun=${d.getFullYear()}` },
  { label: 'rl.3.2', path: `/pelaporan/rl/RL3.2?tahun=${d.getFullYear()}` },
  { label: 'rl.3.5', path: `/pelaporan/rl/RL3.5?tahun=${d.getFullYear()}` },
  { label: 'rl.4.1', path: `/pelaporan/rl/RL4.1?tahun=${d.getFullYear()}` },
  { label: 'rl.5.1', path: `/pelaporan/rl/RL5.1?tahun=${d.getFullYear()}` },
  { label: 'rl.3.19', path: `/pelaporan/rl/RL3.19?tahun=${d.getFullYear()}` },
  // ---- Akuntansi ----
  { label: 'akt.neraca-saldo', path: `/akuntansi/laporan/neraca-saldo?dari=${awalTahun}&sampai=${today}` },
  { label: 'akt.buku-besar.kas', path: `/akuntansi/laporan/buku-besar?akun_id=${akunKas.id}&dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'akt.laba-rugi', path: `/akuntansi/laporan/laba-rugi?dari=${awalTahun}&sampai=${today}` },
  { label: 'akt.posisi-keuangan', path: `/akuntansi/laporan/posisi-keuangan?per=${today}` },
  { label: 'akt.jurnal.list', path: `/akuntansi/jurnal?dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
  { label: 'akt.ringkasan', path: '/akuntansi/ringkasan' },
  // ---- Dashboard, audit, lookup, master ----
  { label: 'dashboard', path: '/dashboard/ringkasan' },
  { label: 'audit.list', path: '/audit' },
  { label: 'audit.entitas', path: '/audit/entitas' },
  { label: 'audit.filter-entitas', path: `/audit?entitas=kunjungan&entitas_id=${ri.id}&dari=${awalBulanLalu}&sampai=${today}` },
  { label: 'lookup.wilayah.cari', path: '/lookup/wilayah/cari?q=sukajadi' },
  { label: 'lookup.wilayah.anak', path: '/lookup/wilayah?induk=32' },
  { label: 'lookup.icd10', path: '/lookup/icd10?q=infeksi' },
  { label: 'lookup.icd10.kode', path: '/lookup/icd10?q=J18' },
  { label: 'lookup.icd9', path: '/lookup/icd9?q=89' },
  { label: 'lookup.referensi', path: '/lookup/referensi/AGAMA' },
  { label: 'master.unit.options', path: '/master/unit/options' },
  { label: 'master.nakes.options', path: '/master/nakes/options' },
  { label: 'master.layanan', path: '/master/layanan' },
  { label: 'master.barang', path: '/master/barang' },
  { label: 'master.penjamin.options', path: '/master/penjamin/options' },
  { label: 'master.icd10.list', path: '/master/icd/icd10?q=paru' },
  { label: 'auth.me', path: '/auth/me' },
  { label: 'pengaturan', path: '/pengaturan' },
  { label: 'satusehat.antrian', path: '/satusehat/antrian' },
  { label: 'satusehat.ringkasan', path: '/satusehat/ringkasan' },
  { label: 'ekspor.daftar', path: '/ekspor' },
  { label: 'ekspor.kunjungan.csv', path: `/ekspor/kunjungan?format=csv&dari=${awalBulanLalu}&sampai=${akhirBulanLalu}` },
];
