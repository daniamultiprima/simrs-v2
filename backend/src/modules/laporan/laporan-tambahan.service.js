/**
 * LAPORAN TAMBAHAN (pengganti laporan PHP/Excel v1). Bentuk keluaran sama dengan
 * laporan.service.js: { judul, periode, columns, rows, summary? }.
 */
import { query } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { parseRange, rp } from '../billing/billing.service.js';
import { hariEfektif } from '../pelaporan/rl.service.js';

const NAMA_NAKES = (a = 'n') => `TRIM(CONCAT_WS(' ', NULLIF(${a}.gelar_depan,''), CONCAT(${a}.nama, IF(${a}.gelar_belakang IS NULL OR ${a}.gelar_belakang = '', '', CONCAT(', ', ${a}.gelar_belakang)))))`;
const RANGE = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;
const num = (v) => Number(v ?? 0);

// -----------------------------------------------------------------------------
// 1. PEMERIKSAAN PENUNJANG — per pemeriksaan / dokter pengirim / unit asal
// -----------------------------------------------------------------------------
const GROUP_PENUNJANG = {
  pemeriksaan: { expr: 'l.nama', label: 'Pemeriksaan' },
  dokter: { expr: `COALESCE(${NAMA_NAKES('n')}, '(tanpa dokter)')`, label: 'Dokter pengirim' },
  unit: { expr: 'ua.nama', label: 'Unit asal' },
  tanggal: { expr: 'DATE(o.waktu_order)', label: 'Tanggal' },
};
export async function penunjang(q) {
  const periode = parseRange(q.dari, q.sampai);
  const g = GROUP_PENUNJANG[q.group ?? 'pemeriksaan'];
  if (!g) throw BadRequest('Pengelompokan tidak valid');
  const jenis = q.jenis_penunjang && ['LAB', 'RADIOLOGI'].includes(String(q.jenis_penunjang)) ? String(q.jenis_penunjang) : null;
  const rows = await query(
    `SELECT ${g.expr} AS grup, o.jenis,
            COUNT(DISTINCT o.id) AS jumlah_order, COUNT(oi.id) AS jumlah_pemeriksaan,
            -- CITO & selesai dihitung per ORDER (join item membuat satu order muncul berkali-kali).
            COUNT(DISTINCT IF(o.prioritas = 'CITO', o.id, NULL)) AS cito, COUNT(DISTINCT IF(o.status = 'SELESAI', o.id, NULL)) AS selesai,
            COALESCE(SUM(oi.tarif), 0) AS nilai
       FROM order_penunjang o
       JOIN order_penunjang_item oi ON oi.order_id = o.id AND oi.status <> 'BATAL'
       JOIN layanan l ON l.id = oi.layanan_id
       JOIN kunjungan k ON k.id = o.kunjungan_id
       JOIN unit ua ON ua.id = k.unit_id
       LEFT JOIN nakes n ON n.id = o.dokter_pengirim_id
      WHERE o.status <> 'BATAL' AND ${RANGE('o.waktu_order')}${jenis ? ' AND o.jenis = ?' : ''}
      GROUP BY grup, o.jenis ORDER BY jumlah_pemeriksaan DESC LIMIT 1000`,
    [periode.dari, periode.sampai, ...(jenis ? [jenis] : [])],
  );
  return {
    judul: 'Laporan Pemeriksaan Penunjang',
    periode,
    columns: [
      { key: 'grup', label: g.label, type: q.group === 'tanggal' ? 'date' : 'text' },
      { key: 'jenis', label: 'Jenis', type: 'text' },
      { key: 'jumlah_order', label: 'Jumlah order', type: 'number' },
      { key: 'jumlah_pemeriksaan', label: 'Jumlah pemeriksaan', type: 'number' },
      { key: 'cito', label: 'CITO', type: 'number' },
      { key: 'selesai', label: 'Selesai', type: 'number' },
      { key: 'nilai', label: 'Nilai tarif', type: 'money' },
    ],
    rows: rows.map((r) => ({ ...r, jumlah_order: num(r.jumlah_order), jumlah_pemeriksaan: num(r.jumlah_pemeriksaan), cito: num(r.cito), selesai: num(r.selesai), nilai: rp(r.nilai) })),
    summary: { total_pemeriksaan: rows.reduce((a, r) => a + num(r.jumlah_pemeriksaan), 0), total_nilai: rows.reduce((a, r) => a + rp(r.nilai), 0) },
  };
}

// -----------------------------------------------------------------------------
// 2 & 3. OBAT RETUR / OBAT EXPIRED & RUSAK (dari kartu stok)
// -----------------------------------------------------------------------------
async function mutasiObat(q, jenis, judul, labelQty) {
  const periode = parseRange(q.dari, q.sampai);
  const unitSql = q.unit_id ? ' AND m.unit_id = ?' : '';
  const rows = await query(
    `SELECT b.kode, b.nama, b.satuan, u.nama AS depo, m.no_batch, ROUND(SUM(ABS(m.qty)), 2) AS qty,
            ROUND(SUM(ABS(m.qty) * COALESCE(s.harga_beli, b.harga_beli))) AS nilai, MAX(m.created_at) AS terakhir
       FROM stok_mutasi m
       JOIN barang b ON b.id = m.barang_id
       JOIN unit u ON u.id = m.unit_id
       LEFT JOIN stok s ON s.barang_id = m.barang_id AND s.unit_id = m.unit_id AND s.no_batch = m.no_batch
      WHERE m.jenis = ? AND ${RANGE('m.created_at')}${unitSql}
      GROUP BY b.id, b.kode, b.nama, b.satuan, u.nama, m.no_batch
      ORDER BY nilai DESC LIMIT 1000`,
    [jenis, periode.dari, periode.sampai, ...(q.unit_id ? [Number(q.unit_id)] : [])],
  );
  return {
    judul,
    periode,
    columns: [
      { key: 'kode', label: 'Kode', type: 'text' },
      { key: 'nama', label: 'Nama obat / BMHP', type: 'text' },
      { key: 'no_batch', label: 'Batch', type: 'text' },
      { key: 'depo', label: 'Depo / gudang', type: 'text' },
      { key: 'qty', label: labelQty, type: 'number' },
      { key: 'satuan', label: 'Satuan', type: 'text' },
      { key: 'nilai', label: 'Nilai (harga beli)', type: 'money' },
      { key: 'terakhir', label: 'Transaksi terakhir', type: 'date' },
    ],
    rows: rows.map((r) => ({ ...r, qty: num(r.qty), nilai: rp(r.nilai) })),
    summary: { jenis_item: rows.length, total_nilai: rows.reduce((a, r) => a + rp(r.nilai), 0) },
  };
}
export const obatRetur = (q) => mutasiObat(q, 'RETUR', 'Laporan Obat / Alkes Retur', 'Jumlah retur');
export const obatExpiredRusak = (q) => mutasiObat(q, 'RUSAK_EXPIRED', 'Laporan Obat Kedaluwarsa & Rusak', 'Jumlah dibuang');

// -----------------------------------------------------------------------------
// 4. REKAP DOKTER — pasien, tindakan, jasa pelayanan
// -----------------------------------------------------------------------------
export async function rekapDokter(q) {
  const periode = parseRange(q.dari, q.sampai);
  const p = [periode.dari, periode.sampai];
  const [pasien, tindakan] = await Promise.all([
    query(
      `SELECT k.dokter_id, COUNT(*) AS kunjungan, COUNT(DISTINCT k.pasien_id) AS pasien,
              SUM(k.jenis = 'RJ') AS rj, SUM(k.jenis = 'IGD') AS igd, SUM(k.jenis = 'RI') AS ri
         FROM kunjungan k WHERE k.status <> 'BATAL' AND k.dokter_id IS NOT NULL AND ${RANGE('k.waktu_daftar')} GROUP BY k.dokter_id`,
      p,
    ),
    // Jasa pelayanan = qty × komponen jasa_pelayanan tarif yang berlaku saat tindakan.
    query(
      `SELECT t.pelaksana_id AS dokter_id, COUNT(*) AS tindakan, ROUND(SUM(t.qty * t.tarif)) AS nilai_tindakan,
              ROUND(SUM(t.qty * COALESCE((SELECT tl.jasa_pelayanan FROM tarif_layanan tl
                    WHERE tl.layanan_id = t.layanan_id AND tl.berlaku_mulai <= DATE(t.waktu) ORDER BY tl.kelas_id IS NULL, tl.berlaku_mulai DESC LIMIT 1), 0))) AS jasa
         FROM tindakan t JOIN kunjungan k ON k.id = t.kunjungan_id
        WHERE t.deleted_at IS NULL AND k.status <> 'BATAL' AND t.pelaksana_id IS NOT NULL AND ${RANGE('t.waktu')} GROUP BY t.pelaksana_id`,
      p,
    ),
  ]);
  const ids = [...new Set([...pasien.map((r) => r.dokter_id), ...tindakan.map((r) => r.dokter_id)])];
  const nama = ids.length ? await query(`SELECT n.id, ${NAMA_NAKES('n')} AS nama, n.profesi FROM nakes n WHERE n.id IN (?)`, [ids]) : [];
  const rows = ids
    .map((id) => {
      const a = pasien.find((r) => r.dokter_id === id) ?? {};
      const b = tindakan.find((r) => r.dokter_id === id) ?? {};
      const n = nama.find((r) => r.id === id) ?? {};
      return { dokter: n.nama ?? `#${id}`, profesi: n.profesi ?? '', kunjungan: num(a.kunjungan), pasien: num(a.pasien), rj: num(a.rj), igd: num(a.igd), ri: num(a.ri), tindakan: num(b.tindakan), nilai_tindakan: rp(b.nilai_tindakan), jasa: rp(b.jasa) };
    })
    .filter((r) => !q.profesi || r.profesi.startsWith('DOKTER'))
    .sort((x, y) => y.kunjungan - x.kunjungan || y.tindakan - x.tindakan);
  return {
    judul: 'Rekap Dokter & Tenaga Kesehatan',
    periode,
    columns: [
      { key: 'dokter', label: 'Nama', type: 'text' },
      { key: 'kunjungan', label: 'Kunjungan (DPJP)', type: 'number' },
      { key: 'pasien', label: 'Pasien unik', type: 'number' },
      { key: 'rj', label: 'RJ', type: 'number' },
      { key: 'igd', label: 'IGD', type: 'number' },
      { key: 'ri', label: 'RI', type: 'number' },
      { key: 'tindakan', label: 'Tindakan dilakukan', type: 'number' },
      { key: 'nilai_tindakan', label: 'Nilai tindakan', type: 'money' },
      { key: 'jasa', label: 'Jasa pelayanan', type: 'money' },
    ],
    rows,
    summary: { total_jasa: rows.reduce((a, r) => a + r.jasa, 0) },
  };
}

// -----------------------------------------------------------------------------
// 5. KAMAR DETAIL — hari rawat per kamar/kelas (dari segmen penempatan bed)
// -----------------------------------------------------------------------------
export async function kamarDetail(q) {
  const periode = parseRange(q.dari, q.sampai);
  // Hari rawat = irisan segmen [masuk, keluar/now) dengan periode, dihitung per malam.
  const rows = await query(
    `SELECT u.nama AS ruang, km.nama AS kamar, kl.nama AS kelas,
            (SELECT COUNT(*) FROM tempat_tidur tt WHERE tt.kamar_id = km.id AND tt.aktif = 1) AS bed,
            COUNT(DISTINCT kb.kunjungan_id) AS pasien,
            SUM(GREATEST(0, DATEDIFF(LEAST(COALESCE(kb.keluar_at, NOW()), DATE_ADD(?, INTERVAL 1 DAY)), GREATEST(kb.masuk_at, ?)))) AS hari_rawat,
            ROUND(SUM(GREATEST(0, DATEDIFF(LEAST(COALESCE(kb.keluar_at, NOW()), DATE_ADD(?, INTERVAL 1 DAY)), GREATEST(kb.masuk_at, ?))) * kb.tarif_harian)) AS pendapatan
       FROM kunjungan_bed kb
       JOIN kunjungan k ON k.id = kb.kunjungan_id AND k.status <> 'BATAL'
       JOIN tempat_tidur t ON t.id = kb.tempat_tidur_id
       JOIN kamar km ON km.id = t.kamar_id
       JOIN unit u ON u.id = km.unit_id
       JOIN kelas kl ON kl.id = kb.kelas_id
      WHERE kb.masuk_at < DATE_ADD(?, INTERVAL 1 DAY) AND (kb.keluar_at IS NULL OR kb.keluar_at >= ?)${q.unit_id ? ' AND km.unit_id = ?' : ''}
      GROUP BY u.nama, km.id, km.nama, kl.nama ORDER BY u.nama, km.nama`,
    [periode.sampai, periode.dari, periode.sampai, periode.dari, periode.sampai, periode.dari, ...(q.unit_id ? [Number(q.unit_id)] : [])],
  );
  // Hari rawat pasien yang masih dirawat hanya s.d. sekarang → BOR dibagi hari yang sudah berjalan.
  const hari = hariEfektif(periode);
  return {
    judul: 'Laporan Kamar (Detail)',
    periode,
    columns: [
      { key: 'ruang', label: 'Ruang', type: 'text' },
      { key: 'kamar', label: 'Kamar', type: 'text' },
      { key: 'kelas', label: 'Kelas', type: 'text' },
      { key: 'bed', label: 'Jumlah bed', type: 'number' },
      { key: 'pasien', label: 'Pasien', type: 'number' },
      { key: 'hari_rawat', label: 'Hari rawat', type: 'number' },
      { key: 'bor', label: 'BOR', type: 'percent' },
      { key: 'pendapatan', label: 'Pendapatan kamar', type: 'money' },
    ],
    rows: rows.map((r) => {
      const bed = num(r.bed);
      const hr = num(r.hari_rawat);
      return { ...r, bed, pasien: num(r.pasien), hari_rawat: hr, bor: bed > 0 && hari > 0 ? Math.round((hr / (bed * hari)) * 1000) / 10 : null, pendapatan: rp(r.pendapatan) };
    }),
  };
}

// -----------------------------------------------------------------------------
// 6. PASIEN PULANG RAWAT INAP
// -----------------------------------------------------------------------------
export async function pasienPulangRi(q) {
  const periode = parseRange(q.dari, q.sampai);
  const rows = await query(
    `SELECT k.no_registrasi, p.no_rm, p.nama AS pasien, u.nama AS ruang, pj.nama AS penjamin, DATE(COALESCE(k.waktu_mulai, k.waktu_daftar)) AS masuk, DATE(k.waktu_selesai) AS keluar,
            GREATEST(1, DATEDIFF(k.waktu_selesai, COALESCE(k.waktu_mulai, k.waktu_daftar))) AS los,
            COALESCE(rc.nama, k.cara_pulang) AS cara_pulang, COALESCE(rk.nama, k.keadaan_pulang) AS keadaan_pulang,
            (SELECT CONCAT(d.icd10_kode, ' ', i.nama) FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' LIMIT 1) AS diagnosa
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN referensi rc ON rc.kategori = 'CARA_PULANG' AND rc.kode = k.cara_pulang
       LEFT JOIN referensi rk ON rk.kategori = 'KEADAAN_PULANG' AND rk.kode = k.keadaan_pulang
      WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND ${RANGE('k.waktu_selesai')}${q.unit_id ? ' AND k.unit_id = ?' : ''}
      ORDER BY k.waktu_selesai LIMIT 5000`,
    [periode.dari, periode.sampai, ...(q.unit_id ? [Number(q.unit_id)] : [])],
  );
  const perCara = {};
  for (const r of rows) perCara[r.cara_pulang ?? '-'] = (perCara[r.cara_pulang ?? '-'] ?? 0) + 1;
  return {
    judul: 'Laporan Pasien Pulang Rawat Inap',
    periode,
    columns: [
      { key: 'no_registrasi', label: 'No. registrasi', type: 'text' },
      { key: 'no_rm', label: 'No. RM', type: 'text' },
      { key: 'pasien', label: 'Pasien', type: 'text' },
      { key: 'ruang', label: 'Ruang', type: 'text' },
      { key: 'penjamin', label: 'Penjamin', type: 'text' },
      { key: 'masuk', label: 'Masuk', type: 'date' },
      { key: 'keluar', label: 'Keluar', type: 'date' },
      { key: 'los', label: 'LOS (hari)', type: 'number' },
      { key: 'diagnosa', label: 'Diagnosis utama', type: 'text' },
      { key: 'cara_pulang', label: 'Cara pulang', type: 'text' },
      { key: 'keadaan_pulang', label: 'Keadaan', type: 'text' },
    ],
    rows: rows.map((r) => ({ ...r, los: num(r.los) })),
    summary: { jumlah: rows.length, rata_los: rows.length ? Math.round((rows.reduce((a, r) => a + num(r.los), 0) / rows.length) * 10) / 10 : 0, per_cara_pulang: perCara },
  };
}

// -----------------------------------------------------------------------------
// 7. NO. RM TERAKHIR & PERTUMBUHAN PASIEN BARU
// -----------------------------------------------------------------------------
export async function noRm(q) {
  const periode = parseRange(q.dari, q.sampai, { defaultDays: 365 });
  const [rows, last] = await Promise.all([
    query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m') AS bulan, COUNT(*) AS pasien_baru, MIN(no_rm) AS rm_awal, MAX(no_rm) AS rm_akhir
         FROM pasien WHERE deleted_at IS NULL AND ${RANGE('created_at')} GROUP BY bulan ORDER BY bulan`,
      [periode.dari, periode.sampai],
    ),
    query("SELECT n.nilai AS urut, (SELECT MAX(no_rm) FROM pasien WHERE no_rm REGEXP '^[0-9]+$') AS rm_terbesar, (SELECT COUNT(*) FROM pasien WHERE deleted_at IS NULL) AS total FROM nomor_urut n WHERE n.kunci = 'RM'"),
  ]);
  return {
    judul: 'No. RM Terakhir & Pertumbuhan Pasien Baru',
    periode,
    columns: [
      { key: 'bulan', label: 'Bulan', type: 'text' },
      { key: 'pasien_baru', label: 'Pasien baru', type: 'number' },
      { key: 'rm_awal', label: 'No. RM awal', type: 'text' },
      { key: 'rm_akhir', label: 'No. RM akhir', type: 'text' },
    ],
    rows: rows.map((r) => ({ ...r, pasien_baru: num(r.pasien_baru) })),
    summary: { nomor_urut_rm: num(last[0]?.urut), no_rm_terbesar: last[0]?.rm_terbesar ?? null, total_pasien: num(last[0]?.total) },
  };
}

// -----------------------------------------------------------------------------
// 8. KUNJUNGAN PER WILAYAH (kab/kota atau kecamatan, dari kode kelurahan pasien)
// -----------------------------------------------------------------------------
export async function kunjunganWilayah(q) {
  const periode = parseRange(q.dari, q.sampai);
  const level = q.group === 'kecamatan' ? 'kecamatan' : 'kabupaten';
  const expr = level === 'kecamatan' ? "COALESCE(CONCAT(kec.nama, ' — ', kab.nama), '(alamat belum lengkap)')" : "COALESCE(kab.nama, '(alamat belum lengkap)')";
  const jenis = ['RJ', 'IGD', 'RI'].includes(String(q.jenis)) ? String(q.jenis) : null;
  const rows = await query(
    `SELECT ${expr} AS wilayah, COUNT(*) AS kunjungan, COUNT(DISTINCT k.pasien_id) AS pasien,
            SUM(k.jenis = 'RJ') AS rj, SUM(k.jenis = 'IGD') AS igd, SUM(k.jenis = 'RI') AS ri, SUM(k.is_pasien_baru = 1) AS baru
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN wilayah kel ON kel.kode = p.kelurahan_kode
       LEFT JOIN wilayah kec ON kec.kode = kel.induk_kode
       LEFT JOIN wilayah kab ON kab.kode = kec.induk_kode
      WHERE k.status <> 'BATAL' AND ${RANGE('k.waktu_daftar')}${jenis ? ' AND k.jenis = ?' : ''}
      GROUP BY wilayah ORDER BY kunjungan DESC LIMIT 500`,
    [periode.dari, periode.sampai, ...(jenis ? [jenis] : [])],
  );
  return {
    judul: `Kunjungan per Wilayah (${level === 'kecamatan' ? 'kecamatan' : 'kabupaten/kota'})`,
    periode,
    columns: [
      { key: 'wilayah', label: level === 'kecamatan' ? 'Kecamatan' : 'Kabupaten / kota', type: 'text' },
      { key: 'kunjungan', label: 'Kunjungan', type: 'number' },
      { key: 'pasien', label: 'Pasien unik', type: 'number' },
      { key: 'baru', label: 'Pasien baru', type: 'number' },
      { key: 'rj', label: 'RJ', type: 'number' },
      { key: 'igd', label: 'IGD', type: 'number' },
      { key: 'ri', label: 'RI', type: 'number' },
    ],
    rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'wilayah' ? v : num(v)]))),
  };
}

export const REPORTS_TAMBAHAN = {
  penunjang,
  'obat-retur': obatRetur,
  'obat-expired-rusak': obatExpiredRusak,
  'rekap-dokter': rekapDokter,
  'kamar-detail': kamarDetail,
  'pasien-pulang-ri': pasienPulangRi,
  'no-rm': noRm,
  'kunjungan-wilayah': kunjunganWilayah,
};
