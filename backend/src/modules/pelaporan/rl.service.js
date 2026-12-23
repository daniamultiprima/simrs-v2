/**
 * PELAPORAN RL — SIRS Online REVISI 6.3 (berlaku untuk data mulai Januari 2025),
 * disusun langsung dari data pelayanan.
 *
 * Rujukan format: "Petunjuk Teknis Pelaporan SIRS Revisi 6.3" (Sesditjen Yankes,
 * 15-11-2024) & SE Dirjen Yankes HK.02.02/D/45788/2024 — lihat docs/SATUSEHAT.md.
 *   RL 1.x & RL 2 dilaporkan via RS Online / ASPAK / SISDMK; RL 3, 4, 5 via
 *   https://sirs6.kemkes.go.id/v3 (bulanan paling lambat tgl 10; tahunan 31 Maret).
 *   Kemenkes TIDAK menyediakan API unggah RL — keluaran di sini (layar & CSV)
 *   disusun mengikuti urutan kolom formulir SIRS 6.3 untuk diinput / disalin.
 *
 * Bentuk keluaran setiap laporan:
 *   { kode, judul, periode: {dari, sampai, hari, label}, tables: [{ judul, columns, rows }], catatan: [] }
 *   columns[].type: 'text' | 'number' | 'percent'
 *
 * Catatan metodologi (tertulis juga di `catatan` laporan):
 *  - Hari perawatan (HP) dihitung dari segmen penempatan bed (kunjungan_bed) yang
 *    beririsan dengan periode (sensus harian; hari keluar/pindah tidak dihitung); seluruh rawat
 *    inap masuk & keluar di hari yang sama = 1 hari; pasien yang masih dirawat s.d. hari ini.
 *  - Lama dirawat (LD) = tanggal keluar − tanggal masuk (min. 1 hari).
 *  - BOR = HP/(TT×hari)×100 · ALOS = LD/D · TOI = (TT×hari−HP)/D · BTO = D/TT ·
 *    NDR = mati ≥48 jam/D×1000 · GDR = seluruh mati/D×1000 (D = keluar hidup + mati).
 *  - Kelompok umur 25 kelas SIRS 6.3. Jam lahir tidak tercatat, sehingga bayi
 *    < 1 hari dimasukkan ke kelompok "1–23 jam" (kolom "< 1 jam" bernilai 0).
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { SQL_JENIS_RAWAT } from '../rawat-inap/jenis-unit.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { labelKelasJkn } from '../pengaturan/klasifikasi.rules.js';
import { formatDate } from '../../utils/date.js';
import { RL_KEGIATAN, GENERIK_SQL } from './rl3-kegiatan.service.js';

const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const pad = (n) => String(n).padStart(2, '0');

/** Periode bulanan (tahun+bulan) atau tahunan (tahun saja). */
export function periodeRL(tahun, bulan) {
  const t = Number(tahun);
  if (!Number.isInteger(t) || t < 2000 || t > 2100) throw BadRequest('Tahun tidak valid');
  if (bulan === undefined || bulan === null || bulan === '') {
    return { dari: `${t}-01-01`, sampai: `${t}-12-31`, hari: (t % 4 === 0 && t % 100 !== 0) || t % 400 === 0 ? 366 : 365, label: `Tahun ${t}`, tahun: t, bulan: null };
  }
  const b = Number(bulan);
  if (!Number.isInteger(b) || b < 1 || b > 12) throw BadRequest('Bulan tidak valid');
  const hari = new Date(t, b, 0).getDate();
  return { dari: `${t}-${pad(b)}-01`, sampai: `${t}-${pad(b)}-${pad(hari)}`, hari, label: `${BULAN[b - 1]} ${t}`, tahun: t, bulan: b };
}

const RANGE = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;
const n = (v) => Number(v ?? 0);
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
// NULL-safe: cara/keadaan pulang kosong dianggap "hidup" (bukan NULL yang hilang dari SUM).
const MENINGGAL = "(COALESCE(k.cara_pulang, '') = 'MENINGGAL' OR COALESCE(k.keadaan_pulang, '') LIKE 'MENINGGAL%')";
const MATI48 = `(${MENINGGAL} AND (COALESCE(k.keadaan_pulang, '') = 'MENINGGAL_LEBIH_48' OR (COALESCE(k.keadaan_pulang, '') NOT LIKE 'MENINGGAL_KURANG%' AND COALESCE(TIMESTAMPDIFF(HOUR, COALESCE(k.waktu_mulai, k.waktu_daftar), k.waktu_selesai), 0) >= 48)))`;

// ---- Kelompok umur RL --------------------------------------------------------
export const KELOMPOK_UMUR = [
  { key: 'u_lt1j', label: '< 1 jam' },
  { key: 'u_1_23j', label: '1–23 jam' },
  { key: 'u_1_7h', label: '1–7 hr' },
  { key: 'u_8_28h', label: '8–28 hr' },
  { key: 'u_29h_3b', label: '29 hr–<3 bl' },
  { key: 'u_3_6b', label: '3–<6 bl' },
  { key: 'u_6_11b', label: '6–11 bl' },
  { key: 'u_1_4', label: '1–4 th' },
  { key: 'u_5_9', label: '5–9 th' },
  { key: 'u_10_14', label: '10–14 th' },
  { key: 'u_15_19', label: '15–19 th' },
  { key: 'u_20_24', label: '20–24 th' },
  { key: 'u_25_29', label: '25–29 th' },
  { key: 'u_30_34', label: '30–34 th' },
  { key: 'u_35_39', label: '35–39 th' },
  { key: 'u_40_44', label: '40–44 th' },
  { key: 'u_45_49', label: '45–49 th' },
  { key: 'u_50_54', label: '50–54 th' },
  { key: 'u_55_59', label: '55–59 th' },
  { key: 'u_60_64', label: '60–64 th' },
  { key: 'u_65_69', label: '65–69 th' },
  { key: 'u_70_74', label: '70–74 th' },
  { key: 'u_75_79', label: '75–79 th' },
  { key: 'u_80_84', label: '80–84 th' },
  { key: 'u_85', label: '≥ 85 th' },
];

/** Ekspresi SQL → kunci kelompok umur (pada waktu `col`). */
function umurCase(col) {
  const d = `TIMESTAMPDIFF(DAY, p.tanggal_lahir, ${col})`;
  const m = `TIMESTAMPDIFF(MONTH, p.tanggal_lahir, ${col})`;
  const y = `TIMESTAMPDIFF(YEAR, p.tanggal_lahir, ${col})`;
  const yrs = [[1, 4], [5, 9], [10, 14], [15, 19], [20, 24], [25, 29], [30, 34], [35, 39], [40, 44], [45, 49], [50, 54], [55, 59], [60, 64], [65, 69], [70, 74], [75, 79], [80, 84]];
  return `CASE
    WHEN ${d} < 1 THEN 'u_1_23j' WHEN ${d} <= 7 THEN 'u_1_7h' WHEN ${d} <= 28 THEN 'u_8_28h'
    WHEN ${m} < 3 THEN 'u_29h_3b' WHEN ${m} < 6 THEN 'u_3_6b' WHEN ${y} < 1 THEN 'u_6_11b'
    ${yrs.map(([a, b]) => `WHEN ${y} <= ${b} THEN 'u_${a}_${b}'`).join(' ')}
    ELSE 'u_85' END`;
}

const umurColumns = () => KELOMPOK_UMUR.flatMap((g) => [
  { key: `${g.key}_L`, label: `${g.label} L`, type: 'number' },
  { key: `${g.key}_P`, label: `${g.label} P`, type: 'number' },
]);

/** Pivot baris (kode, umur, jk, jumlah [, mati]) menjadi satu baris per ICD. */
function pivotMorbiditas(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.kode)) {
      const base = { kode: r.kode, nama: r.nama, jumlah_L: 0, jumlah_P: 0, total: 0, keluar_hidup: 0, mati: 0, mati_L: 0, mati_P: 0, kunjungan_L: 0, kunjungan_P: 0, kunjungan: 0 };
      for (const g of KELOMPOK_UMUR) base[`${g.key}_L`] = base[`${g.key}_P`] = 0;
      by.set(r.kode, base);
    }
    const x = by.get(r.kode);
    const jml = n(r.jumlah);
    x[`${r.umur}_${r.jk}`] += jml;
    x[`jumlah_${r.jk}`] += jml;
    x.total += jml;
    x.mati += n(r.mati);
    x[`mati_${r.jk}`] += n(r.mati);
    x.keluar_hidup += jml - n(r.mati);
  }
  return [...by.values()].sort((a, b) => b.total - a.total || a.kode.localeCompare(b.kode));
}

// =============================================================================
// RL 1 — DATA DASAR
// =============================================================================
async function rl1(p) {
  const s = await getAllSettings();
  const [tt, sdm] = await Promise.all([
    query(
      `SELECT u.nama AS ruang, kl.nama AS kelas, COUNT(tt.id) AS jumlah_tt, COUNT(DISTINCT km.id) AS jumlah_kamar
         FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id JOIN kelas kl ON kl.id = km.kelas_id
        WHERE tt.aktif = 1 AND km.aktif = 1 AND u.aktif = 1 GROUP BY u.id, u.nama, kl.id, kl.nama ORDER BY u.nama, kl.urutan`,
    ),
    query("SELECT profesi, SUM(jenis_kelamin = 'L') AS l, SUM(jenis_kelamin = 'P') AS p, COUNT(*) AS total FROM nakes WHERE aktif = 1 AND deleted_at IS NULL GROUP BY profesi ORDER BY total DESC"),
  ]);
  const rs = s.rumah_sakit;
  // N2-19: klasifikasi model baru (Permenkes 6/2026, SE 7066/2026) — modules/pengaturan/klasifikasi.rules.js.
  const kl = s.klasifikasi_rs;
  const kemampuan = await query("SELECT tingkat, COUNT(*) AS n FROM kompetensi_layanan WHERE aktif = 1 AND (berlaku_sampai IS NULL OR berlaku_sampai >= CURDATE()) GROUP BY tingkat");
  const teksKemampuan = ['PARIPURNA', 'UTAMA', 'MADYA', 'DASAR'].map((t) => [t, n(kemampuan.find((x) => x.tingkat === t)?.n)]).filter(([, v]) => v).map(([t, v]) => `${t[0]}${t.slice(1).toLowerCase()}: ${v} kelompok`).join(', ');
  const ident = [
    ['Nama rumah sakit', rs.nama], ['Kode RS (Kemenkes)', rs.kode_rs], ['Kode PPK BPJS', rs.kode_ppk_bpjs],
    ['Jenis RS', `${kl.jenis_rs === 'KHUSUS' ? 'Khusus' : 'Umum'}${kl.kekhususan ? ` (${kl.kekhususan})` : ''}`],
    ['Kemampuan pelayanan (per kelompok pelayanan)', teksKemampuan],
    ['Kelas RS untuk tarif JKN (keterangan kelas, SE 7066/2026)', kl.kelas_jkn ? `${labelKelasJkn(kl.kelas_jkn)}${kl.kelas_jkn_no_keterangan ? ` — ${kl.kelas_jkn_no_keterangan}` : ''}` : rs.kelas],
    ['Pelayanan unggulan', kl.layanan_unggulan.map((u) => u.nama).join(', ')],
    ['Penyelenggara', [{ PEMERINTAH_PUSAT: 'Pemerintah Pusat', PEMERINTAH_DAERAH: 'Pemerintah Daerah', MASYARAKAT: 'Masyarakat' }[kl.penyelenggara], kl.penanaman_modal, rs.pemilik].filter(Boolean).join(' · ')],
    ['Direktur', rs.direktur],
    ['Alamat', [rs.alamat, rs.kota, rs.provinsi, rs.kode_pos].filter(Boolean).join(', ')], ['Telepon', rs.telepon], ['Email', rs.email],
    ['No. izin operasional', rs.no_izin_operasional],
  ].map(([item, nilai]) => ({ item, nilai: nilai || '-' }));
  const totalTT = tt.reduce((a, r) => a + n(r.jumlah_tt), 0);
  return {
    kode: 'RL1',
    judul: 'RL 1 — Data Dasar Rumah Sakit (RL 1.1 Profil · RL 1.3 Tempat Tidur)',
    periode: p,
    tables: [
      { judul: 'Identitas', columns: [{ key: 'item', label: 'Item', type: 'text' }, { key: 'nilai', label: 'Isi', type: 'text' }], rows: ident },
      {
        judul: `Tempat tidur per ruang & kelas (total ${totalTT})`,
        columns: [
          { key: 'ruang', label: 'Ruang', type: 'text' },
          { key: 'kelas', label: 'Kelas', type: 'text' },
          { key: 'jumlah_kamar', label: 'Kamar', type: 'number' },
          { key: 'jumlah_tt', label: 'Tempat tidur', type: 'number' },
        ],
        rows: tt.map((r) => ({ ...r, jumlah_tt: n(r.jumlah_tt), jumlah_kamar: n(r.jumlah_kamar) })),
      },
      {
        judul: 'Tenaga kesehatan aktif per profesi',
        columns: [{ key: 'profesi', label: 'Profesi', type: 'text' }, { key: 'l', label: 'L', type: 'number' }, { key: 'p', label: 'P', type: 'number' }, { key: 'total', label: 'Total', type: 'number' }],
        rows: sdm.map((r) => ({ profesi: r.profesi, l: n(r.l), p: n(r.p), total: n(r.total) })),
      },
    ],
    catatan: ['SIRS 6.3: RL 1.1–1.3 dilaporkan & diperbarui lewat RS Online (RL 1.3 minimal 2× sehari — otomatis lewat modul SIRANAP); RL 1.4 via ASPAK; RL 2 (ketenagaan) via SISDMK.'],
  };
}

// =============================================================================
// RL 3.1 INDIKATOR PELAYANAN & RL 3.2 RAWAT INAP
// =============================================================================
/** Unit ruang tempat pasien terakhir dirawat (berdasarkan segmen bed terakhir). */
const UNIT_TERAKHIR = `COALESCE((SELECT km.unit_id FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
                         WHERE kb.kunjungan_id = k.id ORDER BY kb.masuk_at DESC, kb.id DESC LIMIT 1), k.unit_id)`;

/** BOR, ALOS, TOI, BTO (+ NDR & GDR bila jumlah mati diberikan). */
export function indikatorRuang({ A, t, HP, D, LD, mati, mati48 }) {
  const out = {
    bor: A && t ? r2((HP / (A * t)) * 100) : null,
    alos: D ? r2(LD / D) : null,
    toi: D ? r2((A * t - HP) / D) : null,
    bto: A ? r2(D / A) : null,
  };
  if (mati !== undefined) {
    out.ndr = D ? r2((n(mati48) / D) * 1000) : null;
    out.gdr = D ? r2((n(mati) / D) * 1000) : null;
  }
  return out;
}

/** Selisih hari kalender (tanggal b − tanggal a) dari string "YYYY-MM-DD[ HH:mm:ss]". */
const tgl = (s) => String(s).slice(0, 10);
const hariAntara = (a, b) => Math.round((Date.parse(`${tgl(b)}T00:00:00Z`) - Date.parse(`${tgl(a)}T00:00:00Z`)) / 86_400_000);
const tambahHari = (s, d) => new Date(Date.parse(`${tgl(s)}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

/**
 * Hari perawatan per segmen bed (sensus harian) dalam periode `p`.
 *  - Satu hari dihitung untuk setiap malam pasien berada di bed: hari masuk dihitung,
 *    hari keluar/pindah tidak (hari pindah masuk ke ruang tujuan).
 *  - Segmen yang masih berjalan dihitung s.d. `hariIni` (inklusif) — hari periode yang
 *    belum terjadi tidak boleh ikut (BOR bulan berjalan tidak boleh menggelembung).
 *  - Pasien yang SELURUH rawat inapnya masuk & keluar di hari yang sama = 1 hari,
 *    dicatat pada segmen terakhirnya (per kunjungan, bukan per segmen → pindah kamar
 *    di hari masuk tidak dihitung ganda; pasien lama yang keluar di hari pertama periode = 0).
 * @param {{ id:number, kunjungan_id:number, masuk_at:string, keluar_at:string|null }[]} segs  semua segmen yang beririsan dengan periode
 * @returns {Map<number, number>} id segmen → hari perawatan
 */
export function hariPerawatanSegmen(segs, p, hariIni) {
  const akhirEx = tambahHari(p.sampai, 1);
  const besok = tambahHari(hariIni, 1);
  const batasBerjalan = besok < akhirEx ? besok : akhirEx;
  const out = new Map();
  const perKunjungan = new Map();
  for (const s of segs) {
    const mulai = tgl(s.masuk_at) > p.dari ? tgl(s.masuk_at) : p.dari;
    const selesai = s.keluar_at ? (tgl(s.keluar_at) < akhirEx ? tgl(s.keluar_at) : akhirEx) : batasBerjalan;
    out.set(s.id, Math.max(0, hariAntara(mulai, selesai)));
    if (!perKunjungan.has(s.kunjungan_id)) perKunjungan.set(s.kunjungan_id, []);
    perKunjungan.get(s.kunjungan_id).push(s);
  }
  for (const list of perKunjungan.values()) {
    if (list.some((s) => !s.keluar_at) || list.some((s) => out.get(s.id) > 0)) continue;
    const awal = list.reduce((m, s) => (tgl(s.masuk_at) < m ? tgl(s.masuk_at) : m), tgl(list[0].masuk_at));
    const akhir = list.reduce((m, s) => (tgl(s.keluar_at) > m ? tgl(s.keluar_at) : m), tgl(list[0].keluar_at));
    if (awal !== akhir || akhir < p.dari || akhir > p.sampai) continue;
    const terakhir = list.reduce((m, s) => (s.masuk_at > m.masuk_at || (s.masuk_at === m.masuk_at && s.id > m.id) ? s : m));
    out.set(terakhir.id, 1);
  }
  return out;
}

/** Kolom rincian hari perawatan per kelas (RL 3.2). */
const KELAS_HP = [
  ['hp_vvip', 'HP VVIP'], ['hp_vip', 'HP VIP'], ['hp_1', 'HP Kelas I'], ['hp_2', 'HP Kelas II'], ['hp_3', 'HP Kelas III'], ['hp_khusus', 'HP Khusus'],
];
function kunciKelas(kl) {
  const s = `${kl.kode ?? ''} ${kl.nama ?? ''}`.toUpperCase();
  if (/VVIP|SUITE|SUPER\s*VIP/.test(s)) return 'hp_vvip';
  if (/\bVIP\b/.test(s)) return 'hp_vip';
  const b = String(kl.kode_bpjs ?? '');
  if (b === '1' || /KELAS\s*(I|1)\b/.test(s)) return 'hp_1';
  if (b === '2' || /KELAS\s*(II|2)\b/.test(s)) return 'hp_2';
  if (b === '3' || /KELAS\s*(III|3)\b/.test(s)) return 'hp_3';
  return 'hp_khusus'; // ICU/HCU/isolasi/KRIS & kelas lain
}

/** Kelompok jenis pelayanan RL 3.1 (juknis SIRS 6.3): Non Intensif, ICU, NICU, PICU, Intensif lainnya (HCU, ICCU/ICVCU, RICU). */
export function kelompokRl31(jenisUnit) {
  if (jenisUnit === 'ICU') return 'ICU';
  if (jenisUnit === 'NICU') return 'NICU';
  if (jenisUnit === 'PICU') return 'PICU';
  if (jenisUnit === 'HCU' || jenisUnit === 'ICCU') return 'Intensif lainnya';
  return 'Non Intensif';
}

/**
 * Baris "Rata-rata" RL 3.1 menurut juknis SIRS 6.3: Σ nilai indikator yang terisi ÷ jumlah indikator
 * yang terisi (rerata antar-jenis pelayanan, BUKAN dihitung ulang dari total).
 */
export function rerataTerisi(rows, kunci = ['bor', 'alos', 'bto', 'toi', 'ndr', 'gdr']) {
  return Object.fromEntries(kunci.map((k) => {
    const isi = rows.map((r) => r[k]).filter((v) => v != null && Number.isFinite(Number(v)));
    return [k, isi.length ? r2(isi.reduce((a, v) => a + Number(v), 0) / isi.length) : null];
  }));
}

/** Data dasar rawat inap per ruang (dipakai RL 3.1 & RL 3.2). */
async function dataRawatInap(p) {
  const akhirEx = tambahHari(p.sampai, 1); // batas eksklusif
  const [units, tt, segs, keluar] = await Promise.all([
    query(`SELECT id, nama, jenis FROM unit WHERE jenis IN (${SQL_JENIS_RAWAT}) AND deleted_at IS NULL ORDER BY nama`),
    query('SELECT km.unit_id, COUNT(tt.id) AS a FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id WHERE tt.aktif = 1 AND km.aktif = 1 GROUP BY km.unit_id'),
    query(
      `SELECT kb.id, kb.kunjungan_id, kb.masuk_at, kb.keluar_at, km.unit_id, kl.kode AS kelas_kode, kl.nama AS kelas_nama, kl.kode_bpjs,
              (SELECT km2.unit_id FROM kunjungan_bed kb2 JOIN tempat_tidur t2 ON t2.id = kb2.tempat_tidur_id JOIN kamar km2 ON km2.id = t2.kamar_id
                WHERE kb2.kunjungan_id = kb.kunjungan_id AND (kb2.masuk_at < kb.masuk_at OR (kb2.masuk_at = kb.masuk_at AND kb2.id < kb.id))
                ORDER BY kb2.masuk_at DESC, kb2.id DESC LIMIT 1) AS unit_sebelum,
              (SELECT km3.unit_id FROM kunjungan_bed kb3 JOIN tempat_tidur t3 ON t3.id = kb3.tempat_tidur_id JOIN kamar km3 ON km3.id = t3.kamar_id
                WHERE kb3.kunjungan_id = kb.kunjungan_id AND (kb3.masuk_at > kb.masuk_at OR (kb3.masuk_at = kb.masuk_at AND kb3.id > kb.id))
                ORDER BY kb3.masuk_at, kb3.id LIMIT 1) AS unit_sesudah
         FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id JOIN kelas kl ON kl.id = kb.kelas_id
         JOIN kunjungan k ON k.id = kb.kunjungan_id
        WHERE k.status <> 'BATAL' AND kb.masuk_at < ? AND (kb.keluar_at IS NULL OR kb.keluar_at >= ?)
        ORDER BY kb.kunjungan_id, kb.masuk_at, kb.id`,
      [akhirEx, p.dari],
    ),
    // Per kunjungan dulu (derived table), baru dijumlah per ruang — aman untuk ONLY_FULL_GROUP_BY.
    query(
      `SELECT x.unit_id, COUNT(*) AS d, SUM(NOT x.mati) AS hidup,
              SUM(x.mati AND NOT x.mati48 AND x.jk = 'L') AS mati_l_kurang48, SUM(x.mati48 AND x.jk = 'L') AS mati_l_lebih48,
              SUM(x.mati AND NOT x.mati48 AND x.jk = 'P') AS mati_p_kurang48, SUM(x.mati48 AND x.jk = 'P') AS mati_p_lebih48,
              SUM(x.ld) AS ld
         FROM (SELECT ${UNIT_TERAKHIR} AS unit_id, ${MENINGGAL} AS mati, ${MATI48} AS mati48, ps.jenis_kelamin AS jk,
                      GREATEST(1, DATEDIFF(DATE(k.waktu_selesai), DATE(COALESCE(k.waktu_mulai, k.waktu_daftar)))) AS ld
                 FROM kunjungan k JOIN pasien ps ON ps.id = k.pasien_id
                WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND ${RANGE('k.waktu_selesai')}) x
        GROUP BY x.unit_id`,
      [p.dari, p.sampai],
    ),
  ]);
  const mTT = new Map(tt.map((r) => [r.unit_id, n(r.a)]));
  const mKeluar = new Map(keluar.map((r) => [r.unit_id, r]));
  const acc = new Map(units.map((u) => [u.id, { awal: 0, masuk: 0, pindahan: 0, dipindahkan: 0, akhir: 0, hp: 0, ...Object.fromEntries(KELAS_HP.map(([k]) => [k, 0])) }]));
  const hpSegmen = hariPerawatanSegmen(segs, p, formatDate());
  for (const s of segs) {
    const a = acc.get(s.unit_id);
    if (!a) continue;
    const masukDalam = tgl(s.masuk_at) >= p.dari && tgl(s.masuk_at) <= p.sampai;
    const keluarDalam = s.keluar_at && tgl(s.keluar_at) >= p.dari && tgl(s.keluar_at) <= p.sampai;
    if (s.masuk_at < p.dari) a.awal++;
    if (masukDalam && !s.unit_sebelum) a.masuk++;
    if (masukDalam && s.unit_sebelum && s.unit_sebelum !== s.unit_id) a.pindahan++;
    if (keluarDalam && s.unit_sesudah && s.unit_sesudah !== s.unit_id) a.dipindahkan++;
    if (!s.keluar_at || tgl(s.keluar_at) >= akhirEx) a.akhir++;
    const hp = hpSegmen.get(s.id) ?? 0;
    a.hp += hp;
    a[kunciKelas({ kode: s.kelas_kode, nama: s.kelas_nama, kode_bpjs: s.kode_bpjs })] += hp;
  }
  return units.map((u) => {
    const a = acc.get(u.id);
    const kel = mKeluar.get(u.id) ?? {};
    const mati = n(kel.mati_l_kurang48) + n(kel.mati_l_lebih48) + n(kel.mati_p_kurang48) + n(kel.mati_p_lebih48);
    return {
      ruang: u.nama,
      jenis_unit: u.jenis,
      tt: mTT.get(u.id) ?? 0,
      pasien_awal: a.awal,
      masuk: a.masuk,
      pindahan: a.pindahan,
      dipindahkan: a.dipindahkan,
      keluar_hidup: n(kel.hidup),
      mati_l_kurang48: n(kel.mati_l_kurang48),
      mati_l_lebih48: n(kel.mati_l_lebih48),
      mati_p_kurang48: n(kel.mati_p_kurang48),
      mati_p_lebih48: n(kel.mati_p_lebih48),
      mati,
      mati48: n(kel.mati_l_lebih48) + n(kel.mati_p_lebih48),
      lama_dirawat: n(kel.ld),
      pasien_akhir: a.akhir,
      hari_perawatan: a.hp,
      ...Object.fromEntries(KELAS_HP.map(([k]) => [k, a[k]])),
    };
  });
}

const sumBy = (rows, k) => rows.reduce((a, r) => a + n(r[k]), 0);

/**
 * Jumlah hari periode yang sudah berjalan s.d. `hariIni` (inklusif). Dipakai sebagai `t`
 * pada BOR/TOI agar sebanding dengan HP yang hanya dihitung s.d. hari ini (periode berjalan).
 */
export function hariEfektif(p, hariIni = formatDate()) {
  if (hariIni >= p.sampai) return p.hari;
  if (hariIni < p.dari) return 0;
  return hariAntara(p.dari, hariIni) + 1;
}

async function rl31(p) {
  const data = await dataRawatInap(p);
  const t = hariEfektif(p);
  const rows = data.map((r) => {
    const D = r.keluar_hidup + r.mati;
    return { ruang: r.ruang, tt: r.tt, ...indikatorRuang({ A: r.tt, t, HP: r.hari_perawatan, D, LD: r.lama_dirawat, mati: r.mati, mati48: r.mati48 }) };
  });
  const T = { A: sumBy(data, 'tt'), HP: sumBy(data, 'hari_perawatan'), LD: sumBy(data, 'lama_dirawat'), D: sumBy(data, 'keluar_hidup') + sumBy(data, 'mati') };
  rows.push({ ruang: 'TOTAL RS (agregat)', tt: T.A, ...indikatorRuang({ ...T, t, mati: sumBy(data, 'mati'), mati48: sumBy(data, 'mati48') }) });
  // Format isian SIRS: per jenis pelayanan (Non Intensif, ICU, NICU, PICU, Intensif lainnya) + Rata-rata.
  const kelompok = ['Non Intensif', 'ICU', 'NICU', 'PICU', 'Intensif lainnya'].map((nama) => {
    const g = data.filter((r) => kelompokRl31(r.jenis_unit) === nama);
    if (!g.length) return { jenis: nama, tt: 0, bor: null, alos: null, bto: null, toi: null, ndr: null, gdr: null };
    const D = sumBy(g, 'keluar_hidup') + sumBy(g, 'mati');
    return { jenis: nama, tt: sumBy(g, 'tt'), ...indikatorRuang({ A: sumBy(g, 'tt'), t, HP: sumBy(g, 'hari_perawatan'), D, LD: sumBy(g, 'lama_dirawat'), mati: sumBy(g, 'mati'), mati48: sumBy(g, 'mati48') }) };
  });
  const terisi = kelompok.filter((r) => r.tt > 0);
  kelompok.push({ jenis: 'Rata-rata', tt: sumBy(terisi, 'tt'), ...rerataTerisi(terisi) });
  const berjalan = t < p.hari ? [`PERIODE BERJALAN: BOR & TOI dihitung untuk ${t} dari ${p.hari} hari (s.d. hari ini). Laporkan setelah periode berakhir.`] : [];
  return {
    kode: 'RL3.1',
    judul: 'RL 3.1 — Indikator Pelayanan Rawat Inap',
    periode: p,
    tables: [
      {
        judul: 'Isian SIRS — per jenis pelayanan',
        columns: [
          { key: 'jenis', label: 'Jenis pelayanan', type: 'text' },
          { key: 'tt', label: 'TT', type: 'number' },
          { key: 'bor', label: 'BOR (%)', type: 'percent' },
          { key: 'alos', label: 'ALOS (hari)', type: 'number' },
          { key: 'bto', label: 'BTO (kali)', type: 'number' },
          { key: 'toi', label: 'TOI (hari)', type: 'number' },
          { key: 'ndr', label: 'NDR (‰)', type: 'number' },
          { key: 'gdr', label: 'GDR (‰)', type: 'number' },
        ],
        rows: kelompok,
      },
      {
        judul: 'Indikator per ruang rawat',
        columns: [
          { key: 'ruang', label: 'Ruang / jenis pelayanan', type: 'text' },
          { key: 'tt', label: 'TT', type: 'number' },
          { key: 'bor', label: 'BOR (%)', type: 'percent' },
          { key: 'alos', label: 'ALOS (hari)', type: 'number' },
          { key: 'bto', label: 'BTO (kali)', type: 'number' },
          { key: 'toi', label: 'TOI (hari)', type: 'number' },
          { key: 'ndr', label: 'NDR (‰)', type: 'number' },
          { key: 'gdr', label: 'GDR (‰)', type: 'number' },
        ],
        rows,
      },
    ],
    catatan: [
      'SIRS 6.3: RL 3.1 dihitung otomatis dari RL 3.2 (baris Non Intensif, ICU, NICU, PICU, Intensif lainnya & Rata-rata). Jenis pelayanan mengikuti jenis unit (ICU/NICU/PICU; HCU & ICCU = Intensif lainnya; selebihnya Non Intensif).',
      'Baris "Rata-rata" = Σ nilai indikator yang terisi ÷ jumlah indikator yang terisi (juknis); baris "TOTAL RS (agregat)" di tabel per ruang dihitung ulang dari total HP/LD/D sebagai pembanding.',
      'BOR = HP/(TT × hari) × 100; ALOS = LD/D; TOI = (TT × hari − HP)/D; BTO = D/TT; NDR = mati ≥ 48 jam/D × 1000; GDR = mati/D × 1000; D = keluar hidup + mati.',
      ...berjalan,
    ],
  };
}

async function rl32(p) {
  const rows = await dataRawatInap(p);
  const keys = ['tt', 'pasien_awal', 'masuk', 'pindahan', 'dipindahkan', 'keluar_hidup', 'mati_l_kurang48', 'mati_l_lebih48', 'mati_p_kurang48', 'mati_p_lebih48', 'lama_dirawat', 'pasien_akhir', 'hari_perawatan', ...KELAS_HP.map(([k]) => k)];
  rows.push({ ruang: 'TOTAL', ...Object.fromEntries(keys.map((k) => [k, sumBy(rows, k)])) });
  return {
    kode: 'RL3.2',
    judul: 'RL 3.2 — Rawat Inap',
    periode: p,
    tables: [
      {
        judul: 'Per ruang rawat (petakan ke jenis pelayanan SIRS saat input)',
        columns: [
          { key: 'ruang', label: 'Ruang / jenis pelayanan', type: 'text' },
          { key: 'pasien_awal', label: 'Pasien awal bulan', type: 'number' },
          { key: 'masuk', label: 'Pasien masuk', type: 'number' },
          { key: 'pindahan', label: 'Pasien pindahan', type: 'number' },
          { key: 'dipindahkan', label: 'Pasien dipindahkan', type: 'number' },
          { key: 'keluar_hidup', label: 'Keluar hidup', type: 'number' },
          { key: 'mati_l_kurang48', label: 'Mati L < 48 jam', type: 'number' },
          { key: 'mati_l_lebih48', label: 'Mati L ≥ 48 jam', type: 'number' },
          { key: 'mati_p_kurang48', label: 'Mati P < 48 jam', type: 'number' },
          { key: 'mati_p_lebih48', label: 'Mati P ≥ 48 jam', type: 'number' },
          { key: 'lama_dirawat', label: 'Jumlah lama dirawat', type: 'number' },
          { key: 'pasien_akhir', label: 'Pasien akhir bulan', type: 'number' },
          { key: 'hari_perawatan', label: 'Jumlah hari perawatan', type: 'number' },
          ...KELAS_HP.map(([key, label]) => ({ key, label, type: 'number' })),
          { key: 'tt', label: 'Alokasi TT awal bulan', type: 'number' },
        ],
        rows,
      },
    ],
    catatan: [
      'Masuk = penempatan pertama kunjungan; pindahan/dipindahkan = perpindahan antar-ruang. Pasien keluar dihitung di ruang terakhir dirawat.',
      'Lama dirawat = tgl keluar − tgl masuk (min. 1); hari perawatan = sensus harian per segmen bed (hari keluar/pindah tidak dihitung, masuk-keluar hari yang sama = 1; pasien yang masih dirawat dihitung s.d. hari ini). HP Khusus = ICU/HCU/isolasi/KRIS & kelas lain.',
    ],
  };
}

// =============================================================================
// RL 3.3 — RAWAT DARURAT
// =============================================================================
/**
 * Kategori RL 3.3 untuk satu kunjungan IGD (fungsi murni, diuji di test).
 * Juknis SIRS 6.3 (Formulir RL 3.3, butir 11–17): satu pasien dihitung sekali per masuk IGD sesuai
 * kondisi/diagnosis utama; kekerasan didahulukan (contoh juknis: ibu hamil korban kekerasan →
 * "kekerasan terhadap perempuan"); DOA yang tidak dapat dipilah → Non bedah lainnya.
 * @param {{ icd?:string|null, icd_lain?:string|null, mekanisme?:string|null, umur_bulan?:number, jk?:string, doa?:boolean }} r
 * @returns {string} kunci baris: kll_darat|kll_air|kll_udara|bedah_lain|kek_perempuan|kek_anak|kek_lain|non_bedah_lain|kebidanan|psikiatrik|bayi|anak|geriatri
 */
export function kategoriRl33(r) {
  const icd = String(r.icd ?? '').toUpperCase();
  const semua = [icd, ...String(r.icd_lain ?? '').toUpperCase().split(',')].map((s) => s.trim()).filter(Boolean);
  const mek = String(r.mekanisme ?? '').toLowerCase();
  const umurBln = Number(r.umur_bulan ?? 0);
  // Kekerasan: ICD-10 X85–Y09 (penyerangan), T74 (penganiayaan) + kata kunci mekanisme cedera.
  const kekerasan = semua.some((c) => /^(X8[5-9]|X9\d|Y0\d|T74)/.test(c)) || /kekerasan|aniaya|kdrt|dipukul|perkosa|pelecehan seksual|dikeroyok|ditusuk|dibacok/.test(mek);
  if (kekerasan) {
    if (umurBln < 18 * 12) return 'kek_anak';
    if (r.jk === 'P') return 'kek_perempuan';
    return 'kek_lain';
  }
  if (r.doa && !icd) return 'non_bedah_lain';
  if (icd.startsWith('O')) return 'kebidanan';
  if (icd.startsWith('F')) return 'psikiatrik';
  if (umurBln < 12) return 'bayi';
  if (umurBln < 18 * 12) return 'anak';
  if (umurBln >= 60 * 12) return 'geriatri';
  // Kecelakaan transportasi: ICD-10 V01–V89 darat, V90–V94 perairan, V95–V97 udara + mekanisme cedera.
  const kodeV = semua.find((c) => /^V\d\d/.test(c));
  if (kodeV) {
    const n2 = Number(kodeV.slice(1, 3));
    if (n2 >= 95 && n2 <= 97) return 'kll_udara';
    if (n2 >= 90 && n2 <= 94) return 'kll_air';
    if (n2 <= 89) return 'kll_darat';
  }
  if (/pesawat|helikopter|kecelakaan udara/.test(mek)) return 'kll_udara';
  if (/kapal|perahu|speedboat|feri|kecelakaan (laut|perairan|air)/.test(mek)) return 'kll_air';
  if (/\bkll\b|lalu ?lintas|tabrak|motor|mobil|sepeda|truk|\bbus\b|angkot/.test(mek)) return 'kll_darat';
  if (/^[ST]/.test(icd) || mek.trim()) return 'bedah_lain';
  return 'non_bedah_lain';
}

async function rl33(p) {
  const raw = await query(
    `SELECT k.id, k.cara_masuk, k.cara_pulang, k.keadaan_pulang, k.status, ps.jenis_kelamin AS jk,
            TIMESTAMPDIFF(MONTH, ps.tanggal_lahir, k.waktu_daftar) AS umur_bulan,
            (SELECT d.icd10_kode FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' ORDER BY d.id LIMIT 1) AS icd,
            (SELECT GROUP_CONCAT(d.icd10_kode) FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe <> 'PRIMER') AS icd_lain,
            (SELECT t.level FROM triase t WHERE t.kunjungan_id = k.id ORDER BY t.waktu DESC, t.id DESC LIMIT 1) AS level,
            (SELECT JSON_UNQUOTE(JSON_EXTRACT(t.data, '$.mekanisme_cedera')) FROM triase t
              WHERE t.kunjungan_id = k.id AND JSON_EXTRACT(t.data, '$.mekanisme_cedera') IS NOT NULL ORDER BY t.waktu DESC, t.id DESC LIMIT 1) AS mekanisme,
            -- DOA (Death on Arrival) dicatat di triase (data.doa = true) — RME → tab Triase.
            EXISTS (SELECT 1 FROM triase t WHERE t.kunjungan_id = k.id AND JSON_UNQUOTE(JSON_EXTRACT(t.data, '$.doa')) IN ('true', '1')) AS doa,
            ${MENINGGAL} AS mati
       FROM kunjungan k JOIN pasien ps ON ps.id = k.pasien_id
      WHERE k.jenis = 'IGD' AND k.status <> 'BATAL' AND ${RANGE('k.waktu_daftar')}`,
    [p.dari, p.sampai],
  );
  // Baris formulir RL 3.3 SIRS 6.3 (induk = penjumlahan anak, butir 11–13 juknis).
  const ANAK_BEDAH = [['kll_darat', '1.1 Kecelakaan lalu lintas darat'], ['kll_air', '1.2 Kecelakaan lalu lintas perairan'], ['kll_udara', '1.3 Kecelakaan lalu lintas udara'], ['bedah_lain', '1.4 Bedah lainnya (non kecelakaan)']];
  const ANAK_NON_BEDAH = [['kek_perempuan', '2.1 Kekerasan terhadap perempuan (≥ 18 tahun)'], ['kek_anak', '2.2 Kekerasan terhadap anak (< 18 tahun)'], ['kek_lain', '2.3 Kekerasan lainnya'], ['non_bedah_lain', '2.4 Non bedah lainnya']];
  const TUNGGAL = [['kebidanan', '3 Kebidanan'], ['psikiatrik', '4 Psikiatrik'], ['bayi', '5 Bayi (0–11 bulan)'], ['anak', '6 Anak (1–17 tahun)'], ['geriatri', '7 Geriatri (≥ 60 tahun)']];
  const kosong = () => ({ rujukan: 0, non_rujukan: 0, dirawat: 0, dirujuk: 0, pulang: 0, mati_l: 0, mati_p: 0, doa_l: 0, doa_p: 0, luka_l: 0, luka_p: 0, false_emergency: 0 });
  const kunci = [...ANAK_BEDAH, ...ANAK_NON_BEDAH, ...TUNGGAL].map(([k]) => k);
  const acc = Object.fromEntries(kunci.map((k) => [k, kosong()]));
  const BEDAH = new Set(ANAK_BEDAH.map(([k]) => k));
  for (const r of raw) {
    const doa = Boolean(n(r.doa));
    const k = kategoriRl33({ ...r, doa });
    const a = acc[k];
    const jk = r.jk === 'P' ? 'p' : 'l';
    // Rujukan: dari fasyankes, kepolisian, atau lembaga hukum (butir 4).
    if (['RUJUKAN_FKTP', 'RUJUKAN_FKRTL', 'DIANTAR_POLISI'].includes(r.cara_masuk)) a.rujukan++;
    else a.non_rujukan++;
    // Total pasien = dirawat + dirujuk + pulang + mati di IGD + DOA (butir 6): DOA tidak dihitung lagi sebagai mati di IGD.
    if (doa) a[`doa_${jk}`]++;
    else if (n(r.mati)) a[`mati_${jk}`]++;
    else if (r.cara_pulang === 'DIRAWAT') a.dirawat++;
    else if (r.cara_pulang === 'DIRUJUK') a.dirujuk++;
    else a.pulang++;
    if (!doa && (/^[ST]/.test(String(r.icd ?? '').toUpperCase()) || BEDAH.has(k))) a[`luka_${jk}`]++;
    // False emergency hanya pada jenis pelayanan selain bedah (butir 10); triase level 5 = tidak gawat.
    if (n(r.level) === 5 && !BEDAH.has(k)) a.false_emergency++;
  }
  const keys = Object.keys(kosong());
  const jumlah = (list) => Object.fromEntries(keys.map((x) => [x, list.reduce((s, [k]) => s + acc[k][x], 0)]));
  const induk = [
    { jenis: '1 Bedah di IGD', ...jumlah(ANAK_BEDAH) },
    { jenis: '2 Non bedah', ...jumlah(ANAK_NON_BEDAH) },
    ...TUNGGAL.map(([k, label]) => ({ jenis: label, ...acc[k] })),
  ];
  const rows = [
    induk[0],
    ...ANAK_BEDAH.map(([k, label]) => ({ jenis: label, ...acc[k] })),
    induk[1],
    ...ANAK_NON_BEDAH.map(([k, label]) => ({ jenis: label, ...acc[k] })),
    ...induk.slice(2),
    { jenis: '99 TOTAL', ...Object.fromEntries(keys.map((k) => [k, sumBy(induk, k)])) },
  ];
  return {
    kode: 'RL3.3',
    judul: 'RL 3.3 — Rawat Darurat',
    periode: p,
    tables: [
      {
        judul: 'Per jenis pelayanan rawat darurat',
        columns: [
          { key: 'jenis', label: 'Jenis pelayanan', type: 'text' },
          { key: 'rujukan', label: 'Total pasien rujukan', type: 'number' },
          { key: 'non_rujukan', label: 'Total pasien non rujukan', type: 'number' },
          { key: 'dirawat', label: 'Tindak lanjut: dirawat', type: 'number' },
          { key: 'dirujuk', label: 'Tindak lanjut: dirujuk', type: 'number' },
          { key: 'pulang', label: 'Tindak lanjut: pulang', type: 'number' },
          { key: 'mati_l', label: 'Mati di IGD L', type: 'number' },
          { key: 'mati_p', label: 'Mati di IGD P', type: 'number' },
          { key: 'doa_l', label: 'DOA L', type: 'number' },
          { key: 'doa_p', label: 'DOA P', type: 'number' },
          { key: 'luka_l', label: 'Luka-luka L', type: 'number' },
          { key: 'luka_p', label: 'Luka-luka P', type: 'number' },
          { key: 'false_emergency', label: 'False emergency', type: 'number' },
        ],
        rows,
      },
    ],
    catatan: [
      'Satu baris per pasien per masuk IGD. Urutan pengelompokan: kekerasan (ICD X85–Y09/T74 atau mekanisme cedera) → Kebidanan (ICD O) → Psikiatrik (ICD F) → Bayi → Anak → Geriatri → Bedah (ICD S/T, kode V kecelakaan transportasi, atau mekanisme cedera terisi) → Non bedah lainnya.',
      'Kecelakaan darat/perairan/udara dari kode ICD-10 V01–V89 / V90–V94 / V95–V97 (diagnosis sekunder) atau teks mekanisme cedera triase — periksa ulang sebelum input bila mekanisme ditulis tidak baku.',
      'Rujukan = rujukan FKTP/FKRTL & diantar polisi (juknis butir 4). Total pasien = dirawat + dirujuk + pulang + mati di IGD + DOA. DOA (meninggal dalam perjalanan ke RS) dari triase "Meninggal saat tiba"; tidak dihitung lagi sebagai mati di IGD/luka-luka. False emergency = triase level 5, hanya pada jenis pelayanan selain bedah.',
    ],
  };
}

// =============================================================================
// RL 3.4 PENGUNJUNG · RL 3.5 KUNJUNGAN
// =============================================================================
async function rl34(p) {
  const r = await queryOne(
    `SELECT COUNT(DISTINCT IF(k.is_pasien_baru = 1, k.pasien_id, NULL)) AS baru, COUNT(DISTINCT IF(k.is_pasien_baru = 1, NULL, k.pasien_id)) AS lama
       FROM kunjungan k WHERE k.status <> 'BATAL' AND ${RANGE('k.waktu_daftar')}`,
    [p.dari, p.sampai],
  );
  // Juknis SIRS 6.3 RL 3.4 butir 3–4: pengunjung baru (No. RM baru) yang datang lagi pada bulan yang
  // sama dihitung juga 1 pengunjung lama; kunjungan berikutnya tidak dihitung lagi.
  const baru = n(r?.baru);
  const lama = n(r?.lama);
  const total = baru + lama;
  return {
    kode: 'RL3.4',
    judul: 'RL 3.4 — Pengunjung',
    periode: p,
    tables: [
      {
        judul: 'Pengunjung rumah sakit',
        columns: [{ key: 'jenis', label: 'Jenis pengunjung', type: 'text' }, { key: 'jumlah', label: 'Jumlah', type: 'number' }],
        rows: [{ jenis: '1 Pengunjung baru', jumlah: baru }, { jenis: '2 Pengunjung lama', jumlah: lama }, { jenis: '99 TOTAL', jumlah: total }],
      },
    ],
    catatan: ['Pengunjung baru = pertama kali datang & mendapat No. RM; pengunjung lama = datang kedua kali dst. (pasien yang sama dihitung sekali per bulan). Pengunjung baru yang datang lagi pada bulan yang sama juga dihitung 1 pengunjung lama (contoh juknis SIRS 6.3).'],
  };
}

const normKota = (s) => String(s ?? '').toUpperCase().replace(/^(KOTA ADMINISTRASI|KOTA|KABUPATEN|KAB\.?)\s+/, '').trim();

/** Peta kode wilayah → nama induk 2 tingkat di atasnya (kelurahan → kab/kota), cache 1 jam. */
let petaKab = null;
async function petaKabupaten() {
  if (petaKab && petaKab.exp > Date.now()) return petaKab.map;
  const rows = await query('SELECT w4.kode, w2.nama FROM wilayah w4 JOIN wilayah w3 ON w3.kode = w4.induk_kode JOIN wilayah w2 ON w2.kode = w3.induk_kode');
  petaKab = { exp: Date.now() + 3_600_000, map: new Map(rows.map((r) => [r.kode, r.nama])) };
  return petaKab.map;
}

async function rl35(p) {
  const s = await getAllSettings();
  const kotaRs = normKota(s.rumah_sakit?.kota);
  // PERFORMA: nama kab/kota per kode wilayah diambil dari peta di memori (sekali per jam), bukan
  // subquery 3 join wilayah untuk SETIAP kunjungan (±300 rb baris per tahun).
  const [rows0, kabDari] = await Promise.all([
    query(
      // Juknis SIRS 6.3 RL 3.5: kunjungan rawat jalan (poliklinik), IGD, MCU & day care.
      `SELECT u.nama AS poli, k.jenis, k.pasien_id, DATE(k.waktu_daftar) AS tgl, ps.jenis_kelamin AS jk, ps.kelurahan_kode
         FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN pasien ps ON ps.id = k.pasien_id
        WHERE k.jenis IN ('RJ','IGD') AND k.status <> 'BATAL' AND ${RANGE('k.waktu_daftar')}`,
      [p.dari, p.sampai],
    ),
    petaKabupaten(),
  ]);
  const raw = rows0.map((r) => ({ ...r, kab: r.kelurahan_kode ? (kabDari.get(r.kelurahan_kode) ?? null) : null }));
  const by = new Map();
  const unik = new Map(); // pasien+tanggal → kolom (dihitung sekali pada TOTAL)
  const kol = (r) => `${!kotaRs || !r.kab || normKota(r.kab) === kotaRs ? 'dalam' : 'luar'}_${r.jk === 'P' ? 'p' : 'l'}`;
  for (const r of raw) {
    if (!by.has(r.poli)) by.set(r.poli, { poli: r.poli, dalam_l: 0, dalam_p: 0, luar_l: 0, luar_p: 0, total: 0 });
    const x = by.get(r.poli);
    x[kol(r)]++;
    x.total++;
    unik.set(`${r.pasien_id}|${r.tgl}`, kol(r));
  }
  const rows = [...by.values()].sort((a, b) => b.total - a.total);
  const tot = { poli: '99 TOTAL (pasien unik per hari)', dalam_l: 0, dalam_p: 0, luar_l: 0, luar_p: 0, total: unik.size };
  for (const c of unik.values()) tot[c]++;
  rows.push(tot);
  // Rata-rata hari poliklinik buka = Σ hari buka tiap poliklinik ÷ jumlah poliklinik (juknis butir 9; IGD tidak dihitung).
  const hariPerPoli = new Map();
  for (const r of raw.filter((x) => x.jenis === 'RJ')) {
    if (!hariPerPoli.has(r.poli)) hariPerPoli.set(r.poli, new Set());
    hariPerPoli.get(r.poli).add(String(r.tgl));
  }
  const hariBuka = hariPerPoli.size ? r2([...hariPerPoli.values()].reduce((a, x) => a + x.size, 0) / hariPerPoli.size) : 0;
  rows.push({ poli: '66 Rata-rata hari poliklinik buka', total: hariBuka });
  rows.push({ poli: '77 Rata-rata kunjungan per hari', total: hariBuka ? r2(unik.size / hariBuka) : 0 });
  return {
    kode: 'RL3.5',
    judul: 'RL 3.5 — Kunjungan Rawat Jalan',
    periode: p,
    tables: [
      {
        judul: 'Per poliklinik / jenis kegiatan',
        columns: [
          { key: 'poli', label: 'Jenis kegiatan / poliklinik', type: 'text' },
          { key: 'dalam_l', label: 'Dalam kab/kota L', type: 'number' },
          { key: 'dalam_p', label: 'Dalam kab/kota P', type: 'number' },
          { key: 'luar_l', label: 'Luar kab/kota L', type: 'number' },
          { key: 'luar_p', label: 'Luar kab/kota P', type: 'number' },
          { key: 'total', label: 'Total', type: 'number' },
        ],
        rows,
      },
    ],
    catatan: [
      `Dalam/luar kab/kota dibandingkan dengan kota RS di Pengaturan (${s.rumah_sakit?.kota || 'belum diisi'}); pasien tanpa alamat wilayah dihitung "dalam".`,
      'Pasien yang berkunjung ke beberapa poli/IGD pada hari yang sama dihitung satu kali pada baris TOTAL. Kunjungan IGD & MCU ikut dihitung (juknis SIRS 6.3).',
      'Rata-rata hari poliklinik buka = jumlah hari buka seluruh poliklinik ÷ jumlah poliklinik; rata-rata kunjungan per hari = total kunjungan ÷ rata-rata hari buka.',
    ],
  };
}

// =============================================================================
// RL 3.8 LABORATORIUM · RL 3.9 RADIOLOGI
// =============================================================================
async function rl38(p) {
  const rows = await query(
    `SELECT lp.nama AS pemeriksaan, l.nama AS kelompok,
            SUM(ps.jenis_kelamin = 'L') AS jumlah_l, SUM(ps.jenis_kelamin = 'P') AS jumlah_p,
            AVG(IF(ps.jenis_kelamin = 'L' AND h.nilai REGEXP '^-?[0-9]+([.,][0-9]+)?$', CAST(REPLACE(h.nilai, ',', '.') AS DECIMAL(14,4)), NULL)) AS rata_l,
            AVG(IF(ps.jenis_kelamin = 'P' AND h.nilai REGEXP '^-?[0-9]+([.,][0-9]+)?$', CAST(REPLACE(h.nilai, ',', '.') AS DECIMAL(14,4)), NULL)) AS rata_p
       FROM hasil_lab h JOIN lab_parameter lp ON lp.id = h.parameter_id
       JOIN order_penunjang_item it ON it.id = h.order_item_id JOIN order_penunjang o ON o.id = it.order_id
       JOIN layanan l ON l.id = it.layanan_id JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien ps ON ps.id = k.pasien_id
      WHERE o.status = 'SELESAI' AND o.jenis = 'LAB' AND ${RANGE('o.waktu_selesai')}
      GROUP BY lp.id, lp.nama, l.nama ORDER BY l.nama, lp.nama`,
    [p.dari, p.sampai],
  );
  const out = rows.map((r) => ({ kelompok: r.kelompok, pemeriksaan: r.pemeriksaan, jumlah_l: n(r.jumlah_l), jumlah_p: n(r.jumlah_p), rata_l: r.rata_l == null ? null : r2(Number(r.rata_l)), rata_p: r.rata_p == null ? null : r2(Number(r.rata_p)) }));
  out.push({ kelompok: '', pemeriksaan: 'TOTAL', jumlah_l: sumBy(out, 'jumlah_l'), jumlah_p: sumBy(out, 'jumlah_p'), rata_l: null, rata_p: null });
  return {
    kode: 'RL3.8',
    judul: 'RL 3.8 — Laboratorium',
    periode: p,
    tables: [
      {
        judul: 'Per jenis pemeriksaan (parameter)',
        columns: [
          { key: 'kelompok', label: 'Kelompok / panel', type: 'text' },
          { key: 'pemeriksaan', label: 'Pemeriksaan', type: 'text' },
          { key: 'jumlah_l', label: 'Jumlah pemeriksaan L', type: 'number' },
          { key: 'jumlah_p', label: 'Jumlah pemeriksaan P', type: 'number' },
          { key: 'rata_l', label: 'Nilai rata-rata L', type: 'number' },
          { key: 'rata_p', label: 'Nilai rata-rata P', type: 'number' },
        ],
        rows: out,
      },
    ],
    catatan: ['Dari hasil yang sudah divalidasi. Nilai rata-rata hanya untuk hasil numerik. Petakan parameter ke daftar pemeriksaan SIRS (Patologi Klinik, Mikrobiologi, Parasitologi, PA) saat input.'],
  };
}

async function rl39(p) {
  const rows = await query(
    `SELECT l.nama AS pemeriksaan, COUNT(*) AS jumlah
       FROM order_penunjang_item it JOIN order_penunjang o ON o.id = it.order_id JOIN layanan l ON l.id = it.layanan_id
      WHERE o.status = 'SELESAI' AND o.jenis = 'RADIOLOGI' AND it.status <> 'BATAL' AND ${RANGE('o.waktu_selesai')}
      GROUP BY l.id, l.nama ORDER BY jumlah DESC`,
    [p.dari, p.sampai],
  );
  const out = rows.map((r) => ({ pemeriksaan: r.pemeriksaan, jumlah: n(r.jumlah) }));
  out.push({ pemeriksaan: '99 TOTAL', jumlah: sumBy(out, 'jumlah') });
  return {
    kode: 'RL3.9',
    judul: 'RL 3.9 — Radiologi',
    periode: p,
    tables: [{ judul: 'Per jenis pemeriksaan', columns: [{ key: 'pemeriksaan', label: 'Jenis kegiatan', type: 'text' }, { key: 'jumlah', label: 'Jumlah', type: 'number' }], rows: out }],
    catatan: ['Kelompokkan ke baris SIRS (Radiodiagnostik 1.1–1.9, Radioterapi 2.x, Kedokteran Nuklir 3.x, Imaging 4.1 USG / 4.2 MRI / 4.3 lain) saat input.'],
  };
}

// =============================================================================
// RL 3.10 — RUJUKAN
// =============================================================================
async function rl310(p) {
  const [masuk, rujukan] = await Promise.all([
    query(
      `SELECT u.nama AS layanan, SUM(k.cara_masuk = 'RUJUKAN_FKTP') AS dari_puskesmas, SUM(k.cara_masuk = 'RUJUKAN_FKRTL') AS dari_rs
         FROM kunjungan k JOIN unit u ON u.id = k.unit_id
        WHERE k.status <> 'BATAL' AND k.cara_masuk IN ('RUJUKAN_FKTP','RUJUKAN_FKRTL') AND ${RANGE('k.waktu_daftar')} GROUP BY u.id, u.nama`,
      [p.dari, p.sampai],
    ),
    query(
      `SELECT COALESCE(u.nama, r.poli_tujuan, 'Lainnya') AS layanan, r.arah, r.jenis, r.faskes_tipe, COALESCE(k.cara_masuk, '') AS cara_masuk, COUNT(*) AS n
         FROM rujukan r LEFT JOIN kunjungan k ON k.id = r.kunjungan_id LEFT JOIN unit u ON u.id = k.unit_id
        WHERE r.deleted_at IS NULL AND r.status <> 'BATAL' AND ${RANGE('r.tanggal_rujukan')}
        GROUP BY layanan, r.arah, r.jenis, r.faskes_tipe, cara_masuk`,
      [p.dari, p.sampai],
    ),
  ]);
  const KOL = ['dari_puskesmas', 'dari_rs', 'dari_lain', 'masuk_total', 'kembali_puskesmas', 'kembali_rs', 'kembali_lain', 'kembali_total', 'keluar_rujukan', 'keluar_sendiri', 'keluar_total', 'diterima_kembali'];
  const by = new Map();
  const row = (l) => {
    if (!by.has(l)) by.set(l, { layanan: l, ...Object.fromEntries(KOL.map((k) => [k, 0])) });
    return by.get(l);
  };
  for (const m of masuk) {
    const x = row(m.layanan);
    x.dari_puskesmas += n(m.dari_puskesmas);
    x.dari_rs += n(m.dari_rs);
  }
  for (const r of rujukan) {
    const x = row(r.layanan);
    const c = n(r.n);
    if (r.arah === 'MASUK' && r.jenis === 'RUJUKAN' && r.faskes_tipe === 'LAINNYA') x.dari_lain += c;
    if (r.arah === 'KELUAR' && r.jenis === 'RUJUK_BALIK') x[r.faskes_tipe === 'FKTP' ? 'kembali_puskesmas' : r.faskes_tipe === 'FKRTL' ? 'kembali_rs' : 'kembali_lain'] += c;
    if (r.arah === 'KELUAR' && r.jenis === 'RUJUKAN') x[['RUJUKAN_FKTP', 'RUJUKAN_FKRTL'].includes(r.cara_masuk) ? 'keluar_rujukan' : 'keluar_sendiri'] += c;
    if (r.arah === 'MASUK' && r.jenis === 'RUJUK_BALIK') x.diterima_kembali += c;
  }
  const rows = [...by.values()].map((x) => ({
    ...x,
    masuk_total: x.dari_puskesmas + x.dari_rs + x.dari_lain,
    kembali_total: x.kembali_puskesmas + x.kembali_rs + x.kembali_lain,
    keluar_total: x.keluar_rujukan + x.keluar_sendiri,
  }));
  rows.push({ layanan: '99 TOTAL', ...Object.fromEntries(KOL.map((k) => [k, sumBy(rows, k)])) });
  const L = {
    dari_puskesmas: 'Masuk: diterima dari Puskesmas', dari_rs: 'Masuk: diterima dari RS lain', dari_lain: 'Masuk: dari faskes lain', masuk_total: 'Masuk: total',
    kembali_puskesmas: 'Dikembalikan ke Puskesmas', kembali_rs: 'Dikembalikan ke RS asal', kembali_lain: 'Dikembalikan ke faskes lain', kembali_total: 'Dikembalikan: total',
    keluar_rujukan: 'Dirujuk keluar: pasien rujukan', keluar_sendiri: 'Dirujuk keluar: datang sendiri', keluar_total: 'Dirujuk keluar: total', diterima_kembali: 'Diterima kembali',
  };
  return {
    kode: 'RL3.10',
    judul: 'RL 3.10 — Rujukan',
    periode: p,
    tables: [{ judul: 'Per jenis spesialisasi / layanan', columns: [{ key: 'layanan', label: 'Jenis spesialisasi', type: 'text' }, ...KOL.map((key) => ({ key, label: L[key], type: 'number' }))], rows }],
    catatan: ['Rujukan masuk dari data pendaftaran (cara masuk); rujuk balik & rujukan keluar dari menu Rujukan. Rujukan berbasis kompetensi: Permenkes 16/2024.'],
  };
}

// =============================================================================
// RL 3.18 FARMASI – RESEP · RL 3.19 CARA BAYAR
// =============================================================================
// Generik: isian Master Obat (barang.is_generik); kosong → tebakan nama dagang diawali nama generik.
const GENERIK = GENERIK_SQL;

async function rl318(p) {
  const raw = await query(
    `SELECT ${GENERIK} AS generik, b.is_fornas AS fornas, k.jenis, COUNT(*) AS r
       FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id JOIN kunjungan k ON k.id = r.kunjungan_id
      WHERE r.status = 'DISERAHKAN' AND ${RANGE('r.waktu_serah')} GROUP BY generik, fornas, k.jenis`,
    [p.dari, p.sampai],
  );
  const BARIS = [
    [1, 1, '1 Obat generik (Formularium Nasional)'],
    [1, 0, '2 Obat generik non Formularium Nasional'],
    [0, 1, '3 Obat non generik Formularium Nasional'],
    [0, 0, '4 Obat non generik non Formularium Nasional'],
  ];
  const rows = BARIS.map(([g, f, label]) => {
    const x = { golongan: label, rj: 0, igd: 0, ri: 0 };
    for (const r of raw.filter((y) => n(y.generik) === g && n(y.fornas) === f)) x[{ RJ: 'rj', IGD: 'igd', RI: 'ri' }[r.jenis] ?? 'rj'] += n(r.r);
    return x;
  });
  rows.push({ golongan: '99 TOTAL', rj: sumBy(rows, 'rj'), igd: sumBy(rows, 'igd'), ri: sumBy(rows, 'ri') });
  return {
    kode: 'RL3.18',
    judul: 'RL 3.18 — Farmasi: Resep',
    periode: p,
    tables: [{ judul: 'Jumlah R/ per golongan obat', columns: [{ key: 'golongan', label: 'Golongan obat', type: 'text' }, { key: 'rj', label: 'Rawat jalan', type: 'number' }, { key: 'igd', label: 'IGD', type: 'number' }, { key: 'ri', label: 'Rawat inap', type: 'number' }], rows }],
    catatan: ['Setiap R/ dihitung 1 resep (juknis SIRS 6.3). Obat "generik" = nama dagang diawali nama generik pada master obat; periksa master bila tidak sesuai. Laporan tahunan.'],
  };
}

async function rl319(p) {
  // Juknis SIRS 6.3 RL 3.19: RI = pasien keluar & lama dirawat; "jumlah pasien rawat jalan" = pasien
  // laboratorium + radiologi + lain-lain, dengan pasien poliklinik & IGD yang TIDAK lanjut rawat inap
  // masuk kolom lain-lain. Pasien penunjang = kunjungan langsung ke unit lab/radiologi (APS).
  const raw = await query(
    `SELECT pj.jenis AS penjamin,
            SUM(k.jenis = 'RI' AND k.status = 'SELESAI' AND ${RANGE('k.waktu_selesai')}) AS ri_keluar,
            SUM(IF(k.jenis = 'RI' AND k.status = 'SELESAI' AND ${RANGE('k.waktu_selesai')}, GREATEST(1, DATEDIFF(DATE(k.waktu_selesai), DATE(COALESCE(k.waktu_mulai, k.waktu_daftar)))), 0)) AS ri_ld,
            SUM(k.jenis <> 'RI' AND ${RANGE('k.waktu_daftar')} AND u.jenis = 'LAB') AS lab,
            SUM(k.jenis <> 'RI' AND ${RANGE('k.waktu_daftar')} AND u.jenis = 'RADIOLOGI') AS rad,
            SUM(k.jenis <> 'RI' AND ${RANGE('k.waktu_daftar')} AND u.jenis NOT IN ('LAB','RADIOLOGI')
                AND NOT (k.jenis = 'IGD' AND COALESCE(k.cara_pulang, '') = 'DIRAWAT')) AS lain
       FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id JOIN unit u ON u.id = k.unit_id
      WHERE k.status <> 'BATAL' AND (${RANGE('k.waktu_daftar')} OR (k.jenis = 'RI' AND ${RANGE('k.waktu_selesai')}))
      GROUP BY pj.jenis`,
    [p.dari, p.sampai, p.dari, p.sampai, p.dari, p.sampai, p.dari, p.sampai, p.dari, p.sampai, p.dari, p.sampai, p.dari, p.sampai],
  );
  const BARIS = [
    ['UMUM', '1 Membayar sendiri'],
    ['BPJS', '2.1 Asuransi pemerintah — JKN'],
    ['PEMERINTAH', '2.3 Asuransi pemerintah lainnya / Jamkesda'],
    ['JAMINAN_LAIN', '2.3 Asuransi pemerintah lainnya (Jasa Raharja, BPJS TK, dll.)'],
    ['ASURANSI', '2.4 Asuransi swasta'],
    ['PERUSAHAAN', '2.4 Asuransi swasta (kontrak perusahaan)'],
  ];
  const rows = BARIS.map(([kode, label]) => {
    const list = raw.filter((r) => r.penjamin === kode);
    return {
      cara_bayar: label,
      ri_keluar: list.reduce((a, r) => a + n(r.ri_keluar), 0),
      ri_ld: list.reduce((a, r) => a + n(r.ri_ld), 0),
      lab: list.reduce((a, r) => a + n(r.lab), 0),
      rad: list.reduce((a, r) => a + n(r.rad), 0),
      lain: list.reduce((a, r) => a + n(r.lain), 0),
    };
  }).map((r) => ({ ...r, rj: r.lab + r.rad + r.lain }));
  rows.push({ cara_bayar: '99 TOTAL', ...Object.fromEntries(['ri_keluar', 'ri_ld', 'rj', 'lab', 'rad', 'lain'].map((k) => [k, sumBy(rows, k)])) });
  return {
    kode: 'RL3.19',
    judul: 'RL 3.19 — Cara Bayar',
    periode: p,
    tables: [
      {
        judul: 'Per cara pembayaran',
        columns: [
          { key: 'cara_bayar', label: 'Cara pembayaran', type: 'text' },
          { key: 'ri_keluar', label: 'RI: jumlah pasien keluar', type: 'number' },
          { key: 'ri_ld', label: 'RI: jumlah lama dirawat', type: 'number' },
          { key: 'rj', label: 'Jumlah pasien rawat jalan', type: 'number' },
          { key: 'lab', label: 'Laboratorium', type: 'number' },
          { key: 'rad', label: 'Radiologi', type: 'number' },
          { key: 'lain', label: 'Lain-lain', type: 'number' },
        ],
        rows,
      },
    ],
    catatan: ['Penjamin dipetakan dari jenis penjamin di master (UMUM, BPJS, PEMERINTAH, ASURANSI, PERUSAHAAN). Keringanan & gratis (SKTM/Kartu Sehat) diisi manual. Laporan tahunan.', 'Jumlah pasien rawat jalan = laboratorium + radiologi + lain-lain (juknis SIRS 6.3): lab/radiologi = kunjungan langsung ke unit penunjang; lain-lain = pasien poliklinik & IGD yang tidak lanjut rawat inap.'],
  };
}

// =============================================================================
// RL 4 — MORBIDITAS RAWAT INAP · RL 5 — MORBIDITAS RAWAT JALAN
// =============================================================================
async function morbiditas(p, { jenis, kasusBaru = false }) {
  const isRI = jenis === 'RI';
  const waktuCol = isRI ? 'k.waktu_selesai' : 'k.waktu_daftar';
  const jenisSql = isRI ? "k.jenis = 'RI' AND k.status = 'SELESAI'" : "k.jenis IN ('RJ','IGD') AND k.status <> 'BATAL'";
  return query(
    `SELECT d.icd10_kode AS kode, i.nama, ${umurCase(waktuCol)} AS umur, p.jenis_kelamin AS jk, COUNT(*) AS jumlah,
            SUM(${MENINGGAL}) AS mati
       FROM diagnosa d JOIN kunjungan k ON k.id = d.kunjungan_id JOIN pasien p ON p.id = k.pasien_id JOIN icd10 i ON i.kode = d.icd10_kode
      WHERE d.tipe = 'PRIMER' AND ${jenisSql}${kasusBaru ? " AND d.kasus = 'BARU'" : ''} AND ${RANGE(waktuCol)}
      GROUP BY d.icd10_kode, i.nama, umur, p.jenis_kelamin`,
    [p.dari, p.sampai],
  );
}

const MORB_COLS = (extra) => [
  { key: 'kode', label: 'Kode ICD-10', type: 'text' },
  { key: 'nama', label: 'Diagnosis', type: 'text' },
  ...umurColumns(),
  ...extra,
];

async function rl41(p) {
  const rows = pivotMorbiditas(await morbiditas(p, { jenis: 'RI' }));
  return {
    kode: 'RL4.1',
    judul: 'RL 4.1 — Morbiditas Pasien Rawat Inap',
    periode: p,
    tables: [{
      judul: 'Pasien keluar (hidup & mati) per diagnosis utama, kelompok umur & jenis kelamin',
      columns: MORB_COLS([
        { key: 'jumlah_L', label: 'Keluar hidup+mati L', type: 'number' },
        { key: 'jumlah_P', label: 'Keluar hidup+mati P', type: 'number' },
        { key: 'total', label: 'Keluar hidup+mati total', type: 'number' },
        { key: 'mati_L', label: 'Keluar mati L', type: 'number' },
        { key: 'mati_P', label: 'Keluar mati P', type: 'number' },
        { key: 'mati', label: 'Keluar mati total', type: 'number' },
      ]),
      rows,
    }],
    catatan: [
      'Satu baris per kode ICD-10 diagnosis utama pasien keluar pada periode. Validasi SIRS: kode R00–R99 & Z23–Z27 tidak diterima untuk rawat inap; kode spesifik jenis kelamin/umur (O, P, Z38) diperiksa sistem SIRS.',
      'Jam lahir tidak tercatat → bayi < 1 hari masuk kolom "1–23 jam".',
    ],
  };
}

/** Kelompok 3 karakter ICD-10 untuk 10 besar (RL 4.2/4.3/5.2/5.3), mengecualikan O80, O82, R, V, W, X, Y, Z. */
export function top10(rows, { by }) {
  const g = new Map();
  for (const r of rows) {
    const k3 = String(r.kode).slice(0, 3).toUpperCase();
    if (/^[RVWXYZ]/.test(k3) || k3 === 'O80' || k3 === 'O82') continue;
    if (!g.has(k3)) g.set(k3, { kode: k3, nama: r.nama, jumlah_L: 0, jumlah_P: 0, total: 0, mati_L: 0, mati_P: 0, mati: 0, kunjungan_L: 0, kunjungan_P: 0, kunjungan: 0 });
    const x = g.get(k3);
    if (String(r.kode).toUpperCase() === k3) x.nama = r.nama; // pakai nama kategori 3 karakter bila ada
    for (const f of ['jumlah_L', 'jumlah_P', 'total', 'mati_L', 'mati_P', 'mati', 'kunjungan_L', 'kunjungan_P', 'kunjungan']) x[f] += n(r[f]);
  }
  return [...g.values()]
    .filter((x) => x[by] > 0)
    .sort((a, b) => b[by] - a[by] || a.kode.localeCompare(b.kode))
    .slice(0, 10)
    .map((x, i) => ({ no: i + 1, ...x }));
}

const COLS_RI_TOP = [
  { key: 'no', label: 'No', type: 'number' },
  { key: 'kode', label: 'Kode ICD-10 (3 karakter)', type: 'text' },
  { key: 'nama', label: 'Diagnosis', type: 'text' },
  { key: 'jumlah_L', label: 'Hidup+mati L', type: 'number' },
  { key: 'jumlah_P', label: 'Hidup+mati P', type: 'number' },
  { key: 'total', label: 'Hidup+mati total', type: 'number' },
  { key: 'mati_L', label: 'Mati L', type: 'number' },
  { key: 'mati_P', label: 'Mati P', type: 'number' },
  { key: 'mati', label: 'Mati total', type: 'number' },
];
const CATATAN_TOP = 'Dikelompokkan per 3 karakter ICD-10; O80, O82 serta kode R, V, W, X, Y, Z tidak diikutkan (juknis SIRS 6.3).';

async function rl42(p) {
  const rows = top10(pivotMorbiditas(await morbiditas(p, { jenis: 'RI' })), { by: 'total' });
  return { kode: 'RL4.2', judul: 'RL 4.2 — 10 Besar Penyakit Rawat Inap', periode: p, tables: [{ judul: '10 besar diagnosis utama pasien keluar (hidup + mati)', columns: COLS_RI_TOP, rows }], catatan: [CATATAN_TOP] };
}

async function rl43(p) {
  const rows = top10(pivotMorbiditas(await morbiditas(p, { jenis: 'RI' })), { by: 'mati' });
  return { kode: 'RL4.3', judul: 'RL 4.3 — 10 Besar Penyebab Kematian Rawat Inap', periode: p, tables: [{ judul: '10 besar diagnosis utama pasien meninggal', columns: COLS_RI_TOP, rows }], catatan: [CATATAN_TOP] };
}

/** RL 5.1: kasus baru per umur & JK + jumlah kunjungan (semua kasus) per JK. */
async function morbiditasRJ(p) {
  const [baru, semua] = await Promise.all([morbiditas(p, { jenis: 'RJ', kasusBaru: true }), morbiditas(p, { jenis: 'RJ' })]);
  const rows = pivotMorbiditas(baru);
  const by = new Map(rows.map((r) => [r.kode, r]));
  for (const r of semua) {
    if (!by.has(r.kode)) {
      const base = { kode: r.kode, nama: r.nama, jumlah_L: 0, jumlah_P: 0, total: 0, keluar_hidup: 0, mati: 0, mati_L: 0, mati_P: 0, kunjungan_L: 0, kunjungan_P: 0, kunjungan: 0 };
      for (const g of KELOMPOK_UMUR) base[`${g.key}_L`] = base[`${g.key}_P`] = 0;
      by.set(r.kode, base);
      rows.push(base);
    }
    const x = by.get(r.kode);
    x[`kunjungan_${r.jk}`] += n(r.jumlah);
    x.kunjungan += n(r.jumlah);
  }
  return rows.sort((a, b) => b.total - a.total || b.kunjungan - a.kunjungan || a.kode.localeCompare(b.kode));
}

async function rl51(p) {
  const rows = await morbiditasRJ(p);
  return {
    kode: 'RL5.1',
    judul: 'RL 5.1 — Morbiditas Pasien Rawat Jalan',
    periode: p,
    tables: [{
      judul: 'Kasus baru per diagnosis utama, kelompok umur & jenis kelamin + jumlah kunjungan (RJ + IGD)',
      columns: MORB_COLS([
        { key: 'jumlah_L', label: 'Kasus baru L', type: 'number' },
        { key: 'jumlah_P', label: 'Kasus baru P', type: 'number' },
        { key: 'total', label: 'Kasus baru total', type: 'number' },
        { key: 'kunjungan_L', label: 'Kunjungan L', type: 'number' },
        { key: 'kunjungan_P', label: 'Kunjungan P', type: 'number' },
        { key: 'kunjungan', label: 'Kunjungan total', type: 'number' },
      ]),
      rows,
    }],
    catatan: [
      'Kelompok umur hanya untuk kasus baru (diagnosis pertama kali ditegakkan); jumlah kunjungan = seluruh kunjungan dengan diagnosis utama tsb (≥ kasus baru).',
      'Validasi SIRS: kode O60–O92 & Z38 tidak diterima untuk rawat jalan.',
    ],
  };
}

const COLS_RJ_TOP = [
  { key: 'no', label: 'No', type: 'number' },
  { key: 'kode', label: 'Kode ICD-10 (3 karakter)', type: 'text' },
  { key: 'nama', label: 'Diagnosis', type: 'text' },
  { key: 'jumlah_L', label: 'Kasus baru L', type: 'number' },
  { key: 'jumlah_P', label: 'Kasus baru P', type: 'number' },
  { key: 'total', label: 'Kasus baru total', type: 'number' },
  { key: 'kunjungan_L', label: 'Kunjungan L', type: 'number' },
  { key: 'kunjungan_P', label: 'Kunjungan P', type: 'number' },
  { key: 'kunjungan', label: 'Kunjungan total', type: 'number' },
];

async function rl52(p) {
  const rows = top10(await morbiditasRJ(p), { by: 'total' });
  return { kode: 'RL5.2', judul: 'RL 5.2 — 10 Besar Kasus Baru Rawat Jalan', periode: p, tables: [{ judul: '10 besar diagnosis menurut kasus baru', columns: COLS_RJ_TOP, rows }], catatan: [CATATAN_TOP] };
}

async function rl53(p) {
  const rows = top10(await morbiditasRJ(p), { by: 'kunjungan' });
  return { kode: 'RL5.3', judul: 'RL 5.3 — 10 Besar Kunjungan Rawat Jalan', periode: p, tables: [{ judul: '10 besar diagnosis menurut jumlah kunjungan', columns: COLS_RJ_TOP, rows }], catatan: [CATATAN_TOP] };
}

/** Katalog laporan RL (SIRS 6.3). RL 3.6, 3.7, 3.11–3.17 disusun di rl3-kegiatan.service.js. */
export const RL = {
  RL1: { judul: 'RL 1 — Data Dasar (Profil & Tempat Tidur)', fn: rl1, kelompok: 'RL 1 Data Dasar (via RS Online)' },
  'RL3.1': { judul: 'RL 3.1 — Indikator Pelayanan', fn: rl31, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.2': { judul: 'RL 3.2 — Rawat Inap', fn: rl32, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.3': { judul: 'RL 3.3 — Rawat Darurat', fn: rl33, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.4': { judul: 'RL 3.4 — Pengunjung', fn: rl34, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.5': { judul: 'RL 3.5 — Kunjungan Rawat Jalan', fn: rl35, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.6': RL_KEGIATAN['RL3.6'],
  'RL3.7': RL_KEGIATAN['RL3.7'],
  'RL3.8': { judul: 'RL 3.8 — Laboratorium', fn: rl38, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.9': { judul: 'RL 3.9 — Radiologi', fn: rl39, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.10': { judul: 'RL 3.10 — Rujukan', fn: rl310, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.11': RL_KEGIATAN['RL3.11'],
  'RL3.12': RL_KEGIATAN['RL3.12'],
  'RL3.13': RL_KEGIATAN['RL3.13'],
  'RL3.14': RL_KEGIATAN['RL3.14'],
  'RL3.15': RL_KEGIATAN['RL3.15'],
  'RL3.16': RL_KEGIATAN['RL3.16'],
  'RL3.17': RL_KEGIATAN['RL3.17'],
  'RL3.18': { judul: 'RL 3.18 — Farmasi: Resep (tahunan)', fn: rl318, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.19': { judul: 'RL 3.19 — Cara Bayar (tahunan)', fn: rl319, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL4.1': { judul: 'RL 4.1 — Morbiditas Rawat Inap', fn: rl41, kelompok: 'RL 4 Morbiditas Rawat Inap' },
  'RL4.2': { judul: 'RL 4.2 — 10 Besar Penyakit Rawat Inap', fn: rl42, kelompok: 'RL 4 Morbiditas Rawat Inap' },
  'RL4.3': { judul: 'RL 4.3 — 10 Besar Penyebab Kematian', fn: rl43, kelompok: 'RL 4 Morbiditas Rawat Inap' },
  'RL5.1': { judul: 'RL 5.1 — Morbiditas Rawat Jalan', fn: rl51, kelompok: 'RL 5 Morbiditas Rawat Jalan' },
  'RL5.2': { judul: 'RL 5.2 — 10 Besar Kasus Baru Rawat Jalan', fn: rl52, kelompok: 'RL 5 Morbiditas Rawat Jalan' },
  'RL5.3': { judul: 'RL 5.3 — 10 Besar Kunjungan Rawat Jalan', fn: rl53, kelompok: 'RL 5 Morbiditas Rawat Jalan' },
};

export async function buildRL(kode, { tahun, bulan }) {
  const def = Object.hasOwn(RL, kode) ? RL[kode] : null;
  if (!def) throw BadRequest('Kode laporan RL tidak dikenal');
  return def.fn(periodeRL(tahun, bulan));
}

/** Untuk pemeriksaan cepat di test. */
export async function countKunjungan(p) {
  return queryOne(`SELECT COUNT(*) AS n FROM kunjungan k WHERE k.status <> 'BATAL' AND ${RANGE('k.waktu_daftar')}`, [p.dari, p.sampai]);
}

/** Ekspresi SQL bersama untuk data mart Dashboard Direksi (modules/bi) — rumus identik dengan RL. */
export { MENINGGAL, MATI48, UNIT_TERAKHIR };
