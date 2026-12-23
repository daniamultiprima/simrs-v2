/**
 * LAPORAN — query agregasi.
 *
 * Semua laporan mengembalikan bentuk yang SAMA agar frontend & ekspor CSV generik:
 *   { judul, periode: { dari, sampai, hari }, columns: [{ key, label, type }], rows: [...], summary?: {...}, chart?: {...} }
 *   type kolom: 'text' | 'number' | 'money' | 'percent' | 'date'
 *
 * Kinerja: filter tanggal selalu memakai bentuk "kolom >= awal AND kolom < akhir+1"
 * agar indeks bisa dipakai (bukan DATE(kolom) = ...), dan rentang dibatasi ≤ 366 hari.
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { parseRange, rp } from '../billing/billing.service.js';
import { REPORTS_TAMBAHAN } from './laporan-tambahan.service.js';
import { REPORTS_KASIR } from './laporan-kasir.service.js';
import { REPORTS_OBAT_D1 } from './laporan-obat-d1.service.js';
import { hariEfektif } from '../pelaporan/rl.service.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';

const NAMA_NAKES = `TRIM(CONCAT_WS(' ', NULLIF(n.gelar_depan,''), CONCAT(n.nama, IF(n.gelar_belakang IS NULL OR n.gelar_belakang = '', '', CONCAT(', ', n.gelar_belakang)))))`;
const RANGE = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;
const JENIS = ['RJ', 'IGD', 'RI'];
// NULL-safe & sama dengan pelaporan RL (rl.service.js): keadaan pulang eksplisit
// "Meninggal < 48 jam" / "≥ 48 jam" mengalahkan selisih jam (waktu_mulai bisa terlambat dicatat).
const MENINGGAL = "(COALESCE(k.cara_pulang, '') = 'MENINGGAL' OR COALESCE(k.keadaan_pulang, '') LIKE 'MENINGGAL%')";
const MATI48 = `(${MENINGGAL} AND (COALESCE(k.keadaan_pulang, '') = 'MENINGGAL_LEBIH_48' OR (COALESCE(k.keadaan_pulang, '') NOT LIKE 'MENINGGAL_KURANG%' AND COALESCE(TIMESTAMPDIFF(HOUR, COALESCE(k.waktu_mulai, k.waktu_daftar), k.waktu_selesai), 0) >= 48)))`;

function jenisFilter(q, alias = 'k') {
  if (!q.jenis) return { sql: '', params: [] };
  if (!JENIS.includes(String(q.jenis))) throw BadRequest('Jenis kunjungan tidak valid');
  return { sql: ` AND ${alias}.jenis = ?`, params: [String(q.jenis)] };
}

// -----------------------------------------------------------------------------
// 1. KUNJUNGAN
// -----------------------------------------------------------------------------
const GROUPS = {
  tanggal: { expr: 'DATE(k.waktu_daftar)', label: 'Tanggal', type: 'date' },
  unit: { expr: 'u.nama', label: 'Unit / Poli', type: 'text' },
  penjamin: { expr: 'pj.nama', label: 'Penjamin', type: 'text' },
  jenis: { expr: 'k.jenis', label: 'Jenis', type: 'text' },
  dokter: { expr: `COALESCE(${NAMA_NAKES}, '(tanpa dokter)')`, label: 'Dokter', type: 'text' },
};

export async function kunjungan(q) {
  const periode = parseRange(q.dari, q.sampai);
  const g = GROUPS[q.group ?? 'tanggal'];
  if (!g) throw BadRequest('Pengelompokan tidak valid');
  const jf = jenisFilter(q);
  const rows = await query(
    `SELECT ${g.expr} AS grup,
            COUNT(*) AS total,
            SUM(k.is_pasien_baru = 1) AS baru,
            SUM(k.is_pasien_baru = 0) AS lama,
            SUM(p.jenis_kelamin = 'L') AS laki,
            SUM(p.jenis_kelamin = 'P') AS perempuan
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
       JOIN penjamin pj ON pj.id = k.penjamin_id
       LEFT JOIN nakes n ON n.id = k.dokter_id
      WHERE ${RANGE('k.waktu_daftar')} AND k.status <> 'BATAL'${jf.sql}
      GROUP BY grup ORDER BY ${q.group === 'tanggal' || !q.group ? 'grup ASC' : 'total DESC'}`,
    [periode.dari, periode.sampai, ...jf.params],
  );
  const sum = (k) => rows.reduce((a, r) => a + Number(r[k]), 0);
  return {
    judul: `Laporan Kunjungan per ${g.label}`,
    periode,
    columns: [
      { key: 'grup', label: g.label, type: g.type },
      { key: 'total', label: 'Total', type: 'number' },
      { key: 'baru', label: 'Baru', type: 'number' },
      { key: 'lama', label: 'Lama', type: 'number' },
      { key: 'laki', label: 'L', type: 'number' },
      { key: 'perempuan', label: 'P', type: 'number' },
    ],
    rows: rows.map((r) => ({ ...r, total: Number(r.total), baru: Number(r.baru), lama: Number(r.lama), laki: Number(r.laki), perempuan: Number(r.perempuan) })),
    summary: { total: sum('total'), baru: sum('baru'), lama: sum('lama'), laki: sum('laki'), perempuan: sum('perempuan') },
    chart: { type: q.group === 'tanggal' || !q.group ? 'line' : 'bar', x: 'grup', y: 'total' },
  };
}

// -----------------------------------------------------------------------------
// 2. MORBIDITAS (format RL 4: kelompok umur, L/P, jumlah mati)
// -----------------------------------------------------------------------------
// Umur dihitung pada saat kunjungan (bukan hari ini).
const UMUR_HARI = 'TIMESTAMPDIFF(DAY, p.tanggal_lahir, k.waktu_daftar)';
const UMUR_TAHUN = 'TIMESTAMPDIFF(YEAR, p.tanggal_lahir, k.waktu_daftar)';
const KELOMPOK_UMUR = [
  ['u_0_28h', '0–28 hr', `${UMUR_HARI} <= 28`],
  ['u_28h_1t', '28 hr–<1 th', `${UMUR_HARI} > 28 AND ${UMUR_TAHUN} < 1`],
  ['u_1_4', '1–4 th', `${UMUR_TAHUN} BETWEEN 1 AND 4`],
  ['u_5_14', '5–14 th', `${UMUR_TAHUN} BETWEEN 5 AND 14`],
  ['u_15_24', '15–24 th', `${UMUR_TAHUN} BETWEEN 15 AND 24`],
  ['u_25_44', '25–44 th', `${UMUR_TAHUN} BETWEEN 25 AND 44`],
  ['u_45_64', '45–64 th', `${UMUR_TAHUN} BETWEEN 45 AND 64`],
  ['u_65', '≥ 65 th', `${UMUR_TAHUN} >= 65`],
];

export async function morbiditas(q) {
  const periode = parseRange(q.dari, q.sampai);
  const limit = Math.min(100, Math.max(1, Number(q.limit) || 10));
  const jf = jenisFilter(q);
  const rows = await query(
    `SELECT d.icd10_kode AS kode, i.nama,
            ${KELOMPOK_UMUR.map(([key, , cond]) => `SUM(${cond}) AS ${key}`).join(',\n            ')},
            SUM(p.jenis_kelamin = 'L') AS laki,
            SUM(p.jenis_kelamin = 'P') AS perempuan,
            SUM(d.kasus = 'BARU') AS kasus_baru,
            COUNT(*) AS total,
            SUM(${MENINGGAL}) AS mati
       FROM diagnosa d
       JOIN kunjungan k ON k.id = d.kunjungan_id
       JOIN pasien p ON p.id = k.pasien_id
       JOIN icd10 i ON i.kode = d.icd10_kode
      WHERE d.tipe = 'PRIMER' AND ${RANGE('k.waktu_daftar')} AND k.status <> 'BATAL'${jf.sql}
      GROUP BY d.icd10_kode, i.nama
      ORDER BY total DESC
      LIMIT ?`,
    [periode.dari, periode.sampai, ...jf.params, limit],
  );
  const numeric = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'kode' || k === 'nama' ? v : Number(v)]));
  return {
    judul: `${limit} Besar Penyakit${q.jenis ? ` (${q.jenis})` : ''}`,
    periode,
    columns: [
      { key: 'kode', label: 'ICD-10', type: 'text' },
      { key: 'nama', label: 'Diagnosis', type: 'text' },
      ...KELOMPOK_UMUR.map(([key, label]) => ({ key, label, type: 'number' })),
      { key: 'laki', label: 'L', type: 'number' },
      { key: 'perempuan', label: 'P', type: 'number' },
      { key: 'kasus_baru', label: 'Kasus baru', type: 'number' },
      { key: 'total', label: 'Jumlah', type: 'number' },
      { key: 'mati', label: 'Mati', type: 'number' },
    ],
    rows: rows.map(numeric),
    chart: { type: 'hbar', x: 'nama', y: 'total' },
  };
}

// -----------------------------------------------------------------------------
// 3. KEMATIAN
// -----------------------------------------------------------------------------
export async function kematian(q) {
  const periode = parseRange(q.dari, q.sampai);
  const rows = await query(
    `SELECT k.no_registrasi, p.no_rm, p.nama, p.jenis_kelamin, ${UMUR_TAHUN} AS umur, k.jenis, u.nama AS unit,
            k.waktu_daftar, k.waktu_selesai, k.keadaan_pulang,
            TIMESTAMPDIFF(HOUR, COALESCE(k.waktu_mulai, k.waktu_daftar), k.waktu_selesai) AS jam_dirawat,
            (SELECT CONCAT(d.icd10_kode, ' ', i.nama) FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode
              WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' LIMIT 1) AS diagnosa
       FROM kunjungan k
       JOIN pasien p ON p.id = k.pasien_id
       JOIN unit u ON u.id = k.unit_id
      WHERE k.status = 'SELESAI' AND ${MENINGGAL}
        AND k.jenis IN ('RJ','IGD','RI') AND ${RANGE('k.waktu_selesai')}
      ORDER BY k.waktu_selesai`,
    [periode.dari, periode.sampai],
  );
  // Keadaan pulang eksplisit (Meninggal < / ≥ 48 jam) mengalahkan selisih jam — sama dengan NDR & RL 3.2.
  const kurang48 = rows.filter((r) => r.keadaan_pulang !== 'MENINGGAL_LEBIH_48' && (String(r.keadaan_pulang ?? '').startsWith('MENINGGAL_KURANG') || Number(r.jam_dirawat ?? 0) < 48)).length;
  return {
    judul: 'Laporan Kematian Pasien',
    periode,
    columns: [
      { key: 'waktu_selesai', label: 'Waktu meninggal', type: 'date' },
      { key: 'no_rm', label: 'No. RM', type: 'text' },
      { key: 'nama', label: 'Nama', type: 'text' },
      { key: 'jenis_kelamin', label: 'JK', type: 'text' },
      { key: 'umur', label: 'Umur (th)', type: 'number' },
      { key: 'unit', label: 'Unit', type: 'text' },
      { key: 'jam_dirawat', label: 'Lama (jam)', type: 'number' },
      { key: 'diagnosa', label: 'Diagnosis utama', type: 'text' },
    ],
    rows,
    summary: { total: rows.length, kurang_48_jam: kurang48, lebih_48_jam: rows.length - kurang48 },
  };
}

// -----------------------------------------------------------------------------
// 4. INDIKATOR RAWAT INAP (Barber-Johnson)
// -----------------------------------------------------------------------------
/**
 * Rumus (Depkes RI):
 *   A  = jumlah tempat tidur tersedia (aktif) di unit RAWAT_INAP & ICU
 *   t  = jumlah hari dalam periode
 *   HP = hari perawatan = total hari pasien dirawat yang jatuh di dalam periode
 *        (sensus harian; pasien masuk & keluar di hari yang sama dihitung 1 hari)
 *   D  = pasien keluar (hidup + mati) dalam periode
 *   LD = total lama dirawat pasien yang keluar (hari, minimal 1)
 *
 *   BOR  = HP / (A × t) × 100%          (ideal 60–85%)
 *   ALOS = LD / D                        (ideal 6–9 hari)
 *   TOI  = (A × t − HP) / D              (ideal 1–3 hari)
 *   BTO  = D / A                         (ideal 40–50 kali/tahun)
 *   NDR  = mati ≥ 48 jam / D × 1000 ‰    (ideal < 25 ‰)
 *   GDR  = semua mati / D × 1000 ‰       (ideal < 45 ‰)
 */
export async function indikatorRI(q) {
  const periode = parseRange(q.dari, q.sampai);
  const unitSql = q.unit_id ? ' AND km.unit_id = ?' : '';
  const unitParams = q.unit_id ? [Number(q.unit_id)] : [];

  const [bed, hp, keluar] = await Promise.all([
    queryOne(
      `SELECT COUNT(*) AS a FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
        WHERE tt.aktif = 1 AND km.aktif = 1 AND u.jenis IN (${SQL_JENIS_RAWAT})${unitSql}`,
      unitParams,
    ),
    // Hari perawatan (sensus harian): tiap segmen bed dihitung per malam yang jatuh di
    // periode (hari keluar/pindah tidak dihitung; segmen yang masih dirawat dihitung s.d.
    // hari ini, bukan hari-hari periode yang belum terjadi). Pasien yang SELURUH rawat
    // inapnya masuk & keluar di hari yang sama dihitung 1 hari — per kunjungan, bukan per
    // segmen, agar pindah kamar di hari masuk tidak dihitung ganda.
    queryOne(
      `SELECT COALESCE(SUM(IF(x.hp = 0 AND x.sehari = 1, 1, x.hp)), 0) AS hp
         FROM (SELECT kb.kunjungan_id,
                      SUM(GREATEST(0, DATEDIFF(
                        IF(kb.keluar_at IS NULL, LEAST(DATE_ADD(?, INTERVAL 1 DAY), DATE_ADD(CURDATE(), INTERVAL 1 DAY)), LEAST(DATE(kb.keluar_at), DATE_ADD(?, INTERVAL 1 DAY))),
                        GREATEST(DATE(kb.masuk_at), ?)))) AS hp,
                      (SELECT COUNT(b.keluar_at) = COUNT(*) AND DATE(MIN(b.masuk_at)) = DATE(MAX(b.keluar_at))
                         FROM kunjungan_bed b WHERE b.kunjungan_id = kb.kunjungan_id) AS sehari
                 FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
                 JOIN kunjungan k ON k.id = kb.kunjungan_id
                WHERE k.status <> 'BATAL' AND kb.masuk_at < DATE_ADD(?, INTERVAL 1 DAY) AND (kb.keluar_at IS NULL OR kb.keluar_at >= ?)${unitSql}
                GROUP BY kb.kunjungan_id) x`,
      [periode.sampai, periode.sampai, periode.dari, periode.sampai, periode.dari, ...unitParams],
    ),
    queryOne(
      `SELECT COUNT(*) AS d,
              COALESCE(SUM(GREATEST(1, DATEDIFF(k.waktu_selesai, COALESCE(k.waktu_mulai, k.waktu_daftar)))), 0) AS ld,
              SUM(${MENINGGAL}) AS mati,
              SUM(${MATI48}) AS mati48
         FROM kunjungan k
        WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND ${RANGE('k.waktu_selesai')}${q.unit_id ? ' AND k.unit_id = ?' : ''}`,
      [periode.dari, periode.sampai, ...unitParams],
    ),
  ]);

  const A = Number(bed.a);
  // Periode berjalan: HP hanya s.d. hari ini → t juga hanya hari yang sudah lewat (sama dengan RL 3.1).
  const t = hariEfektif(periode);
  const HP = Number(hp.hp);
  const D = Number(keluar.d);
  const LD = Number(keluar.ld);
  const mati = Number(keluar.mati ?? 0);
  const mati48 = Number(keluar.mati48 ?? 0);
  const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

  const indikator = [
    { key: 'BOR', nama: 'Bed Occupancy Rate', nilai: A && t ? r2((HP / (A * t)) * 100) : null, satuan: '%', ideal: '60–85' },
    { key: 'ALOS', nama: 'Average Length of Stay', nilai: D ? r2(LD / D) : null, satuan: 'hari', ideal: '6–9' },
    { key: 'TOI', nama: 'Turn Over Interval', nilai: D ? r2((A * t - HP) / D) : null, satuan: 'hari', ideal: '1–3' },
    { key: 'BTO', nama: 'Bed Turn Over', nilai: A ? r2(D / A) : null, satuan: 'kali', ideal: '40–50 / tahun' },
    { key: 'NDR', nama: 'Net Death Rate', nilai: D ? r2((mati48 / D) * 1000) : null, satuan: '‰', ideal: '< 25' },
    { key: 'GDR', nama: 'Gross Death Rate', nilai: D ? r2((mati / D) * 1000) : null, satuan: '‰', ideal: '< 45' },
  ];
  return {
    judul: 'Indikator Pelayanan Rawat Inap',
    periode,
    columns: [
      { key: 'key', label: 'Indikator', type: 'text' },
      { key: 'nama', label: 'Keterangan', type: 'text' },
      { key: 'nilai', label: 'Nilai', type: 'number' },
      { key: 'satuan', label: 'Satuan', type: 'text' },
      { key: 'ideal', label: 'Nilai ideal', type: 'text' },
    ],
    rows: indikator,
    summary: { tempat_tidur: A, hari_periode: t, hari_perawatan: HP, pasien_keluar: D, lama_dirawat: LD, mati, mati_48_jam: mati48 },
  };
}

// -----------------------------------------------------------------------------
// 5. PENDAPATAN
// -----------------------------------------------------------------------------
const PENDAPATAN_GROUP = {
  sumber: { expr: 'ti.sumber', label: 'Sumber' },
  unit: { expr: "COALESCE(u.nama, '(tanpa unit)')", label: 'Unit' },
  penjamin: { expr: 'pj.nama', label: 'Penjamin' },
  tanggal: { expr: 'DATE(ti.waktu)', label: 'Tanggal' },
};

export async function pendapatan(q) {
  const periode = parseRange(q.dari, q.sampai);
  const g = PENDAPATAN_GROUP[q.group ?? 'sumber'];
  if (!g) throw BadRequest('Pengelompokan tidak valid');
  const [rows, kas] = await Promise.all([
    query(
      `SELECT ${g.expr} AS grup, COUNT(*) AS jumlah_item, ROUND(SUM(ti.subtotal)) AS bruto
         FROM tagihan_item ti
         JOIN tagihan t ON t.id = ti.tagihan_id
         JOIN penjamin pj ON pj.id = t.penjamin_id
         LEFT JOIN unit u ON u.id = ti.unit_id
        WHERE ti.deleted_at IS NULL AND t.status <> 'BATAL' AND ${RANGE('ti.waktu')}
        GROUP BY grup ORDER BY ${q.group === 'tanggal' ? 'grup ASC' : 'bruto DESC'}`,
      [periode.dari, periode.sampai],
    ),
    query(
      `SELECT metode, COUNT(*) AS transaksi, ROUND(SUM(jumlah)) AS jumlah
         FROM pembayaran WHERE dibatalkan_at IS NULL AND ${RANGE('waktu')}
        GROUP BY metode ORDER BY jumlah DESC`,
      [periode.dari, periode.sampai],
    ),
  ]);
  const bruto = rows.reduce((a, r) => a + rp(r.bruto), 0);
  const kasMasuk = kas.reduce((a, r) => a + rp(r.jumlah), 0);
  return {
    judul: `Laporan Pendapatan per ${g.label}`,
    periode,
    columns: [
      { key: 'grup', label: g.label, type: q.group === 'tanggal' ? 'date' : 'text' },
      { key: 'jumlah_item', label: 'Item', type: 'number' },
      { key: 'bruto', label: 'Pendapatan bruto', type: 'money' },
      { key: 'persen', label: '%', type: 'percent' },
    ],
    rows: rows.map((r) => ({ grup: r.grup, jumlah_item: Number(r.jumlah_item), bruto: rp(r.bruto), persen: bruto ? Math.round((rp(r.bruto) / bruto) * 1000) / 10 : 0 })),
    summary: { bruto, kas_masuk: kasMasuk, penerimaan_per_metode: kas.map((k) => ({ metode: k.metode, transaksi: Number(k.transaksi), jumlah: rp(k.jumlah) })) },
    chart: { type: q.group === 'tanggal' ? 'line' : 'hbar', x: 'grup', y: 'bruto' },
  };
}

// -----------------------------------------------------------------------------
// 6. PEMAKAIAN OBAT
// -----------------------------------------------------------------------------
export async function obat(q) {
  const periode = parseRange(q.dari, q.sampai);
  const unitSql = q.unit_id ? ' AND m.unit_id = ?' : '';
  const rows = await query(
    `SELECT b.kode, b.nama, b.satuan, u.nama AS depo, ROUND(SUM(-m.qty), 2) AS qty, ROUND(SUM(-m.qty) * b.harga_jual) AS nilai
       FROM stok_mutasi m
       JOIN barang b ON b.id = m.barang_id
       JOIN unit u ON u.id = m.unit_id
      WHERE ((m.jenis = 'KELUAR' AND m.ref_tipe IN ('RESEP_ITEM', 'RESEP', 'BMHP')) OR (m.jenis = 'RETUR' AND m.ref_tipe IN ('RESEP_ITEM', 'BMHP_RETUR')))
        AND ${RANGE('m.created_at')}${unitSql}
      GROUP BY b.id, b.kode, b.nama, b.satuan, b.harga_jual, u.nama
      HAVING qty <> 0
      ORDER BY qty DESC
      LIMIT 1000`,
    [periode.dari, periode.sampai, ...(q.unit_id ? [Number(q.unit_id)] : [])],
  );
  return {
    judul: 'Laporan Pemakaian Obat',
    periode,
    columns: [
      { key: 'kode', label: 'Kode', type: 'text' },
      { key: 'nama', label: 'Nama obat / BMHP', type: 'text' },
      { key: 'satuan', label: 'Satuan', type: 'text' },
      { key: 'depo', label: 'Depo', type: 'text' },
      { key: 'qty', label: 'Jumlah keluar (neto retur)', type: 'number' },
      { key: 'nilai', label: 'Nilai (harga jual saat ini)', type: 'money' },
    ],
    rows: rows.map((r) => ({ ...r, qty: Number(r.qty), nilai: rp(r.nilai) })),
    summary: { jenis_item: rows.length, total_nilai: rows.reduce((a, r) => a + rp(r.nilai), 0) },
  };
}

// -----------------------------------------------------------------------------
// 7. PASIEN BARU
// -----------------------------------------------------------------------------
export async function pasienBaru(q) {
  const periode = parseRange(q.dari, q.sampai);
  const rows = await query(
    `SELECT p.created_at AS tanggal, p.no_rm, p.nama, p.jenis_kelamin, p.tanggal_lahir, p.alamat, p.no_hp
       FROM pasien p WHERE p.deleted_at IS NULL AND ${RANGE('p.created_at')}
      ORDER BY p.created_at LIMIT 5000`,
    [periode.dari, periode.sampai],
  );
  return {
    judul: 'Laporan Pasien Baru',
    periode,
    columns: [
      { key: 'tanggal', label: 'Tanggal daftar', type: 'date' },
      { key: 'no_rm', label: 'No. RM', type: 'text' },
      { key: 'nama', label: 'Nama', type: 'text' },
      { key: 'jenis_kelamin', label: 'JK', type: 'text' },
      { key: 'tanggal_lahir', label: 'Tgl. lahir', type: 'date' },
      { key: 'alamat', label: 'Alamat', type: 'text' },
      { key: 'no_hp', label: 'No. HP', type: 'text' },
    ],
    rows,
    summary: { total: rows.length, laki: rows.filter((r) => r.jenis_kelamin === 'L').length, perempuan: rows.filter((r) => r.jenis_kelamin === 'P').length },
  };
}

// -----------------------------------------------------------------------------
// 8. WAKTU TUNGGU (dari jejak TaskID)
// -----------------------------------------------------------------------------
export async function waktuTunggu(q) {
  const periode = parseRange(q.dari, q.sampai);
  // Pivot task 1..7 per kunjungan, lalu rata-rata selisih (menit) per unit.
  const rows = await query(
    `SELECT u.nama AS unit, COUNT(*) AS kunjungan,
            ROUND(AVG(TIMESTAMPDIFF(SECOND, w.t1, w.t2)) / 60, 1) AS tunggu_admisi,
            ROUND(AVG(TIMESTAMPDIFF(SECOND, w.t2, w.t3)) / 60, 1) AS layan_admisi,
            ROUND(AVG(TIMESTAMPDIFF(SECOND, w.t3, w.t4)) / 60, 1) AS tunggu_poli,
            ROUND(AVG(TIMESTAMPDIFF(SECOND, w.t4, w.t5)) / 60, 1) AS layan_poli,
            ROUND(AVG(TIMESTAMPDIFF(SECOND, w.t5, w.t6)) / 60, 1) AS tunggu_farmasi,
            ROUND(AVG(TIMESTAMPDIFF(SECOND, w.t6, w.t7)) / 60, 1) AS layan_farmasi,
            ROUND(AVG(TIMESTAMPDIFF(SECOND, COALESCE(w.t1, w.t3), COALESCE(w.t7, w.t5))) / 60, 1) AS total
       FROM (
         SELECT kw.kunjungan_id,
                MAX(CASE WHEN kw.task_id = 1 THEN kw.waktu END) AS t1,
                MAX(CASE WHEN kw.task_id = 2 THEN kw.waktu END) AS t2,
                MAX(CASE WHEN kw.task_id = 3 THEN kw.waktu END) AS t3,
                MAX(CASE WHEN kw.task_id = 4 THEN kw.waktu END) AS t4,
                MAX(CASE WHEN kw.task_id = 5 THEN kw.waktu END) AS t5,
                MAX(CASE WHEN kw.task_id = 6 THEN kw.waktu END) AS t6,
                MAX(CASE WHEN kw.task_id = 7 THEN kw.waktu END) AS t7
           FROM kunjungan_waktu kw
           JOIN kunjungan k2 ON k2.id = kw.kunjungan_id
          WHERE k2.jenis = 'RJ' AND k2.status <> 'BATAL' AND ${RANGE('k2.waktu_daftar')}
          GROUP BY kw.kunjungan_id
       ) w
       JOIN kunjungan k ON k.id = w.kunjungan_id
       JOIN unit u ON u.id = k.unit_id
      GROUP BY u.nama ORDER BY kunjungan DESC`,
    [periode.dari, periode.sampai],
  );
  const num = (v) => (v === null ? null : Number(v));
  return {
    judul: 'Laporan Waktu Tunggu Rawat Jalan (menit)',
    periode,
    columns: [
      { key: 'unit', label: 'Poli', type: 'text' },
      { key: 'kunjungan', label: 'Kunjungan', type: 'number' },
      { key: 'tunggu_admisi', label: 'Tunggu admisi', type: 'number' },
      { key: 'layan_admisi', label: 'Layan admisi', type: 'number' },
      { key: 'tunggu_poli', label: 'Tunggu poli', type: 'number' },
      { key: 'layan_poli', label: 'Layan poli', type: 'number' },
      { key: 'tunggu_farmasi', label: 'Tunggu farmasi', type: 'number' },
      { key: 'layan_farmasi', label: 'Layan farmasi', type: 'number' },
      { key: 'total', label: 'Total', type: 'number' },
    ],
    rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'unit' ? v : num(v)]))),
  };
}

export const REPORTS = {
  // Laporan tambahan (pengganti laporan PHP v1) — lihat laporan-tambahan.service.js
  ...REPORTS_TAMBAHAN,
  // Laporan kasir (kategori 'kasir') — lihat laporan-kasir.service.js & laporan.akses.js
  ...REPORTS_KASIR,
  // Waktu tunggu obat racikan/non-racikan & kekosongan obat (N2-25, N2-26) — laporan-obat-d1.service.js
  ...REPORTS_OBAT_D1,
  kunjungan,
  morbiditas,
  kematian,
  'indikator-ri': indikatorRI,
  pendapatan,
  obat,
  'pasien-baru': pasienBaru,
  'waktu-tunggu': waktuTunggu,
};
