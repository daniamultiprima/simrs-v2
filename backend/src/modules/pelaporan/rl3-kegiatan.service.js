/**
 * PENYUSUN LAPORAN RL 3.6, 3.7, 3.11–3.17 (SIRS revisi 6.3) dari data SIMRS.
 * Definisi baris & agregasi murni: ./rl3-kegiatan.js. Didaftarkan di katalog RL (rl.service.js).
 *
 * Sumber data:
 *   RL 3.6  ← kia_kebidanan (form "KIA & KB" di RME) + kunjungan (hidup/mati, dirujuk)
 *   RL 3.7  ← kia_neonatal + kunjungan + umur pasien
 *   RL 3.11 / 3.13 / 3.14 / 3.15 ← tindakan × layanan.rl_baris (pemetaan di Master Layanan)
 *   RL 3.15 ← juga kunjungan berdiagnosis utama ICD-10 F00–F99 tanpa tindakan terpetakan
 *   RL 3.12 ← jadwal_operasi SELESAI + laporan_operasi.golongan_operasi / spesialisasi_rl
 *   RL 3.16 ← kia_kb
 *   RL 3.17 ← master obat (barang OBAT aktif) + stok akhir periode
 */
import { query } from '../../db/pool.js';
import {
  BARIS_RL36, BARIS_RL37, BARIS_RL311, BARIS_RL314, KOLOM_RUJUKAN, KOLOM_KB, KATEGORI_RL314,
  barisKebidanan, barisNeonatal, agregatRujukan, agregatJumlah, agregatRehab, agregatJiwa, agregatPembedahan, agregatKB, agregatObat,
} from './rl3-kegiatan.js';

const RANGE = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;
const MENINGGAL = "(COALESCE(k.cara_pulang, '') = 'MENINGGAL' OR COALESCE(k.keadaan_pulang, '') LIKE 'MENINGGAL%')";
const n = (v) => Number(v ?? 0);
const json = (v) => {
  if (Array.isArray(v)) return v;
  try {
    const x = JSON.parse(v ?? '[]');
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
};
const NO_COL = { key: 'no', label: 'No.', type: 'text' };

/**
 * Pemetaan baris RL untuk layanan: kolom layanan.rl_baris; bila kosong dipakai bawaan
 * (kategori ENDOSKOPI/HEMODIALISA → RL 3.14; layanan KFR-* modul Rehab Medik → baris "Lain-lain" RL 3.13).
 */
const RL_BARIS_SQL = `COALESCE(l.rl_baris, CASE
    ${Object.entries(KATEGORI_RL314).map(([kat, no]) => `WHEN l.kategori = '${kat}' THEN 'RL3.14:${no}'`).join(' ')}
    WHEN l.kode = 'KFR-FT' THEN 'RL3.13:2.7' WHEN l.kode = 'KFR-OT' THEN 'RL3.13:3.10'
    WHEN l.kode = 'KFR-TW' THEN 'RL3.13:4.5' WHEN l.kode = 'KFR-OP' THEN 'RL3.13:7.3'
    ELSE NULL END)`;

const CATATAN_PEMETAAN = 'Baris diambil dari pemetaan "Baris RL" pada Master → Layanan & Tindakan; tindakan dengan layanan yang belum dipetakan tidak terhitung.';

// =============================================================================
// RL 3.6 — KEBIDANAN
// =============================================================================
async function rl36(p) {
  const raw = await query(
    `SELECT kb.pasien_id, kb.asal_rujukan, kb.kegiatan, kb.sebab_kematian, ${MENINGGAL} AS mati, (k.cara_pulang = 'DIRUJUK') AS dirujuk
       FROM kia_kebidanan kb JOIN kunjungan k ON k.id = kb.kunjungan_id
      WHERE k.status <> 'BATAL' AND kb.tanggal BETWEEN ? AND ?`,
    [p.dari, p.sampai],
  );
  const entri = raw.map((r) => ({
    pasien_id: r.pasien_id,
    asal: r.asal_rujukan,
    dirujuk: Boolean(n(r.dirujuk)),
    baris: barisKebidanan({ kegiatan: json(r.kegiatan), mati: Boolean(n(r.mati)), sebab_kematian: r.sebab_kematian }),
  }));
  return {
    kode: 'RL3.6',
    judul: 'RL 3.6 — Rekapitulasi Kegiatan Pelayanan Kebidanan',
    periode: p,
    tables: [{
      judul: `Jenis kegiatan × asal rujukan (${raw.length} catatan kebidanan)`,
      columns: [NO_COL, { key: 'kegiatan', label: 'Jenis Kegiatan', type: 'text' }, ...KOLOM_RUJUKAN.map((k) => ({ ...k, type: 'number' }))],
      rows: agregatRujukan(BARIS_RL36, entri),
    }],
    catatan: [
      'Sumber: form "KIA & KB → Kebidanan" di rekam medis (satu catatan per kunjungan). Formulir menghitung KEGIATAN, bukan pasien; Buku KIA dihitung sekali per ibu.',
      'Hidup/mati = keadaan pasien saat keluar RS (cara/keadaan pulang kunjungan); dirujuk = cara pulang "Dirujuk". Kematian ibu hanya dihitung pada komplikasi penyebab utama.',
      'Asal rujukan bawaan dari cara masuk pendaftaran (FKTP → Puskesmas, RS lain → Rumah Sakit, diantar polisi → non medis) dan dapat dikoreksi di form.',
    ],
  };
}

// =============================================================================
// RL 3.7 — NEONATAL, BAYI, DAN BALITA
// =============================================================================
async function rl37(p) {
  const raw = await query(
    `SELECT nn.pasien_id, nn.asal_rujukan, nn.status_lahir, nn.usia_gestasi_minggu, nn.berat_lahir_gram, nn.kegiatan, nn.sebab_kematian,
            k.jenis AS jenis_kunjungan, ${MENINGGAL} AS mati, (k.cara_pulang = 'DIRUJUK') AS dirujuk,
            TIMESTAMPDIFF(DAY, ps.tanggal_lahir, nn.tanggal) AS umur_hari, TIMESTAMPDIFF(MONTH, ps.tanggal_lahir, nn.tanggal) AS umur_bulan,
            TIMESTAMPDIFF(DAY, ps.tanggal_lahir, COALESCE(k.waktu_selesai, nn.tanggal)) AS umur_hari_keluar
       FROM kia_neonatal nn JOIN kunjungan k ON k.id = nn.kunjungan_id JOIN pasien ps ON ps.id = k.pasien_id
      WHERE k.status <> 'BATAL' AND nn.tanggal BETWEEN ? AND ?`,
    [p.dari, p.sampai],
  );
  let takTerpetakan = 0;
  let bukanBalita = 0;
  const entri = raw.map((r) => {
    // Status keluar kunjungan hanya berlaku untuk bayi bila pasien kunjungan memang balita (bukan kunjungan ibu).
    const pasienBalita = r.umur_bulan !== null && n(r.umur_bulan) < 60;
    const { baris, peringatan } = barisNeonatal({
      status_lahir: r.status_lahir,
      usia_gestasi_minggu: r.usia_gestasi_minggu,
      berat_lahir_gram: r.berat_lahir_gram,
      kegiatan: json(r.kegiatan),
      sebab_kematian: r.sebab_kematian,
      meninggal: pasienBalita && Boolean(n(r.mati)),
      umur_hari_meninggal: r.umur_hari_keluar === null ? null : n(r.umur_hari_keluar),
      umur_hari: r.umur_hari === null ? null : n(r.umur_hari),
      umur_bulan: r.umur_bulan === null ? null : n(r.umur_bulan),
      jenis_kunjungan: r.jenis_kunjungan,
    });
    if (peringatan.includes('lahir_tak_terpetakan')) takTerpetakan++;
    if (peringatan.includes('gizi_buruk_bukan_balita')) bukanBalita++;
    return { pasien_id: r.pasien_id, asal: r.asal_rujukan, dirujuk: pasienBalita && Boolean(n(r.dirujuk)), baris };
  });
  const catatan = [
    'Sumber: form "KIA & KB → Neonatal / Bayi / Balita" di rekam medis (satu catatan per bayi/balita per kunjungan). Kelompok berat lahir × usia gestasi (baris 1), kelompok umur (8), gizi buruk (9 & 17) dan BBLR (4.3) dihitung otomatis.',
    'Kematian neonatal (baris 3) & kolom mati diambil dari kunjungan bayi yang pulang meninggal (umur saat keluar ≤ 28 hari untuk baris 3). Lahir mati hanya di kolom mati. Kematian hanya dihitung pada komplikasi penyebab utama.',
    'Juknis mencetak nomor "10.7" untuk Skrining Gangguan Penglihatan; di sini ditulis 11.7 sesuai urutan kelompoknya.',
  ];
  if (takTerpetakan) catatan.push(`PERHATIAN: ${takTerpetakan} kelahiran hidup tidak masuk baris 1 (usia gestasi/berat lahir kosong atau kombinasi di luar baris formulir, mis. prematur ≥ 2500 g).`);
  if (bukanBalita) catatan.push(`PERHATIAN: ${bukanBalita} catatan gizi buruk pada pasien ≥ 60 bulan tidak dihitung.`);
  return {
    kode: 'RL3.7',
    judul: 'RL 3.7 — Rekapitulasi Kegiatan Pelayanan Neonatal, Bayi, dan Balita',
    periode: p,
    tables: [{
      judul: `Jenis kegiatan × asal rujukan (${raw.length} catatan)`,
      columns: [NO_COL, { key: 'kegiatan', label: 'Jenis Kegiatan', type: 'text' }, ...KOLOM_RUJUKAN.map((k) => ({ ...k, type: 'number' }))],
      rows: agregatRujukan(BARIS_RL37, entri),
    }],
    catatan,
  };
}

// =============================================================================
// RL 3.11 / 3.13 / 3.14 / 3.15 — dari tindakan terpetakan
// =============================================================================
async function tindakanRL(p, form, { perKunjungan = false } = {}) {
  const waktu = perKunjungan ? 'k.waktu_daftar' : 't.waktu';
  return query(
    `SELECT x.rl_baris, x.kunjungan_id, x.jk, x.umur_tahun, x.qty, x.nilai
       FROM (SELECT ${RL_BARIS_SQL} AS rl_baris, t.kunjungan_id, ps.jenis_kelamin AS jk, TIMESTAMPDIFF(YEAR, ps.tanggal_lahir, t.waktu) AS umur_tahun,
                    t.qty, t.qty * t.tarif AS nilai
               FROM tindakan t JOIN layanan l ON l.id = t.layanan_id JOIN kunjungan k ON k.id = t.kunjungan_id JOIN pasien ps ON ps.id = k.pasien_id
              WHERE t.deleted_at IS NULL AND k.status <> 'BATAL' AND ${RANGE(waktu)}) x
      WHERE x.rl_baris LIKE ?`,
    [p.dari, p.sampai, `${form}:%`],
  );
}
const noDari = (kode) => String(kode).split(':')[1];

async function rl311(p) {
  const raw = await tindakanRL(p, 'RL3.11');
  const rows = agregatJumlah(BARIS_RL311, raw.map((r) => ({ no: noDari(r.rl_baris), jumlah: Math.round(n(r.qty)) })));
  return {
    kode: 'RL3.11',
    judul: 'RL 3.11 — Rekapitulasi Kegiatan Pelayanan Gigi dan Mulut',
    periode: p,
    tables: [{ judul: 'Jumlah kegiatan per jenis', columns: [NO_COL, { key: 'kegiatan', label: 'Jenis Kegiatan', type: 'text' }, { key: 'jumlah', label: 'Jumlah', type: 'number' }], rows }],
    catatan: [CATATAN_PEMETAAN, 'Termasuk tindakan dari odontogram yang memilih layanan bertarif. Laporan tahunan.'],
  };
}

async function rl313(p) {
  const raw = await tindakanRL(p, 'RL3.13');
  const rows = agregatRehab(raw.map((r) => ({ no: noDari(r.rl_baris), jumlah: Math.round(n(r.qty)), umur_tahun: r.umur_tahun === null ? null : n(r.umur_tahun) })));
  return {
    kode: 'RL3.13',
    judul: 'RL 3.13 — Rekapitulasi Kegiatan Pelayanan Rehabilitasi Medik',
    periode: p,
    tables: [{ judul: 'Jumlah tindakan per jenis', columns: [NO_COL, { key: 'kegiatan', label: 'Jenis Tindakan', type: 'text' }, { key: 'jumlah', label: 'Jumlah', type: 'number' }], rows }],
    catatan: [
      CATATAN_PEMETAAN,
      'Layanan sesi Rehab Medik (KFR-FT/OT/TW/OP) yang belum dipetakan masuk baris "Lain-lain" kelompoknya. Fisioterapi/Okupasiterapi/Terapi Wicara Anak = tindakan terpetakan langsung + seluruh tindakan kelompoknya pada pasien < 18 tahun (juknis butir 5, 7, 9).',
      'Baris kelompok (1–7) adalah judul; TOTAL = jumlah tindakan (tanpa penghitungan ganda baris anak). Laporan tahunan.',
    ],
  };
}

async function rl314(p) {
  const raw = await tindakanRL(p, 'RL3.14');
  const rows = agregatJumlah(BARIS_RL314, raw.map((r) => ({ no: noDari(r.rl_baris), jumlah: Math.round(n(r.qty)) })));
  return {
    kode: 'RL3.14',
    judul: 'RL 3.14 — Rekapitulasi Kegiatan Pelayanan Khusus',
    periode: p,
    tables: [{ judul: 'Jumlah kegiatan per jenis', columns: [NO_COL, { key: 'kegiatan', label: 'Jenis Kegiatan', type: 'text' }, { key: 'jumlah', label: 'Jumlah', type: 'number' }], rows }],
    catatan: [CATATAN_PEMETAAN, 'Layanan berkategori Endoskopi / Hemodialisa yang belum dipetakan otomatis masuk baris 4 / 5. Kegiatan yang sama di beberapa unit dijumlahkan (juknis butir 2).'],
  };
}

async function rl315(p) {
  const [raw, fallback] = await Promise.all([
    tindakanRL(p, 'RL3.15', { perKunjungan: true }),
    query(
      `SELECT k.id AS kunjungan_id, ps.jenis_kelamin AS jk FROM kunjungan k JOIN pasien ps ON ps.id = k.pasien_id
        WHERE k.status <> 'BATAL' AND ${RANGE('k.waktu_daftar')}
          AND EXISTS (SELECT 1 FROM diagnosa d WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' AND d.icd10_kode LIKE 'F%')`,
      [p.dari, p.sampai],
    ),
  ]);
  const rows = agregatJiwa(raw.map((r) => ({ kunjungan_id: r.kunjungan_id, jk: r.jk, no: noDari(r.rl_baris), nilai: n(r.nilai) })), fallback);
  return {
    kode: 'RL3.15',
    judul: 'RL 3.15 — Rekapitulasi Kegiatan Pelayanan Kesehatan Jiwa',
    periode: p,
    tables: [{
      judul: 'Jumlah kunjungan per jenis kegiatan (terapi utama)',
      columns: [NO_COL, { key: 'kegiatan', label: 'Jenis Kegiatan', type: 'text' }, { key: 'l', label: 'Laki-laki', type: 'number' }, { key: 'p', label: 'Perempuan', type: 'number' }, { key: 'jumlah', label: 'Jumlah', type: 'number' }],
      rows,
    }],
    catatan: [
      CATATAN_PEMETAAN,
      'Satu kunjungan dicatat sekali pada terapi utama (tindakan terapi bernilai terbesar; bila hanya pemeriksaan → baris 1). Kunjungan berdiagnosis utama ICD-10 F00–F99 tanpa tindakan terpetakan dihitung sebagai Pemeriksaan Psikiatri.',
      'Terapi okupasi & terapi wicara untuk pasien jiwa dilaporkan di RL 3.13 (juknis butir 6). Laporan tahunan.',
    ],
  };
}

// =============================================================================
// RL 3.12 — PEMBEDAHAN
// =============================================================================
async function rl312(p) {
  const raw = await query(
    `SELECT lo.golongan_operasi AS golongan, lo.spesialisasi_rl AS spesialisasi
       FROM jadwal_operasi j LEFT JOIN laporan_operasi lo ON lo.jadwal_id = j.id
      WHERE j.status = 'SELESAI' AND ${RANGE('COALESCE(j.selesai_at, j.tanggal_operasi)')}`,
    [p.dari, p.sampai],
  );
  const { rows, tanpaGolongan, tanpaSpesialisasi } = agregatPembedahan(raw);
  const catatan = [
    'Sumber: operasi berstatus SELESAI di modul Kamar Operasi; golongan (khusus/besar/sedang/kecil, kebijakan RS — juknis butir 2–3) & spesialisasi diisi pada Laporan Operasi.',
  ];
  if (tanpaGolongan) catatan.push(`PERHATIAN: ${tanpaGolongan} operasi belum diisi golongan operasinya sehingga tidak terhitung.`);
  if (tanpaSpesialisasi) catatan.push(`PERHATIAN: ${tanpaSpesialisasi} operasi tanpa spesialisasi dimasukkan ke baris "Lain-lain".`);
  return {
    kode: 'RL3.12',
    judul: 'RL 3.12 — Rekapitulasi Kegiatan Pelayanan Pembedahan',
    periode: p,
    tables: [{
      judul: 'Jumlah tindakan pembedahan per spesialisasi & golongan',
      columns: [NO_COL, { key: 'spesialisasi', label: 'Spesialisasi', type: 'text' }, { key: 'khusus', label: 'Khusus', type: 'number' }, { key: 'besar', label: 'Besar', type: 'number' },
        { key: 'sedang', label: 'Sedang', type: 'number' }, { key: 'kecil', label: 'Kecil', type: 'number' }, { key: 'total', label: 'Total', type: 'number' }],
      rows,
    }],
    catatan,
  };
}

// =============================================================================
// RL 3.16 — KELUARGA BERENCANA
// =============================================================================
async function rl316(p) {
  const raw = await query(
    `SELECT kb.metode, kb.pelayanan, kb.komplikasi, kb.kegagalan, kb.efek_samping, kb.drop_out
       FROM kia_kb kb JOIN kunjungan k ON k.id = kb.kunjungan_id
      WHERE k.status <> 'BATAL' AND kb.tanggal BETWEEN ? AND ?`,
    [p.dari, p.sampai],
  );
  return {
    kode: 'RL3.16',
    judul: 'RL 3.16 — Rekapitulasi Kegiatan Pelayanan Keluarga Berencana',
    periode: p,
    tables: [{
      judul: 'Jumlah kegiatan KB per metode',
      columns: [NO_COL, { key: 'metode', label: 'Jenis Pelayanan Keluarga Berencana', type: 'text' }, ...KOLOM_KB.map((k) => ({ ...k, type: 'number' }))],
      rows: agregatKB(raw),
    }],
    catatan: ['Sumber: form "KIA & KB → Pelayanan KB" di rekam medis. Total pelayanan = pasca persalinan + pasca keguguran + interval. Laporan tahunan.'],
  };
}

// =============================================================================
// RL 3.17 — FARMASI: PENGADAAN OBAT
// =============================================================================
export const GENERIK_SQL = "COALESCE(b.is_generik, (b.nama_generik IS NOT NULL AND b.nama_generik <> '' AND b.nama LIKE CONCAT(b.nama_generik, '%')))";

async function rl317(p) {
  const hariIni = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const lampau = p.sampai < hariIni;
  const items = await query(
    `SELECT b.id, ${GENERIK_SQL} AS generik, b.is_fornas AS fornas,
            ${lampau ? '0' : 'EXISTS (SELECT 1 FROM stok s WHERE s.barang_id = b.id AND s.qty > 0)'} AS tersedia
       FROM barang b
      WHERE b.jenis = 'OBAT' AND b.aktif = 1 AND b.deleted_at IS NULL AND b.created_at < DATE_ADD(?, INTERVAL 1 DAY)`,
    [p.sampai],
  );
  if (lampau) {
    // Stok akhir periode: saldo mutasi terakhir per barang/depo/batch sampai tanggal akhir.
    const ada = await query(
      `SELECT DISTINCT m.barang_id FROM stok_mutasi m
         JOIN (SELECT MAX(id) AS id FROM stok_mutasi WHERE created_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY barang_id, unit_id, no_batch) x ON x.id = m.id
        WHERE m.saldo_akhir > 0`,
      [p.sampai],
    );
    const set = new Set(ada.map((r) => Number(r.barang_id)));
    for (const it of items) it.tersedia = set.has(Number(it.id)) ? 1 : 0;
  }
  return {
    kode: 'RL3.17',
    judul: 'RL 3.17 — Rekapitulasi Kegiatan Pelayanan Farmasi RS: Pengadaan Obat',
    periode: p,
    tables: [{
      judul: 'Item obat per golongan',
      columns: [NO_COL, { key: 'golongan', label: 'Golongan Obat', type: 'text' }, { key: 'jumlah_item', label: 'Jumlah Item Obat', type: 'number' }, { key: 'tersedia', label: 'Jumlah Item Obat Yang Tersedia Di Rumah Sakit', type: 'number' }],
      rows: agregatObat(items),
    }],
    catatan: [
      'Jumlah item obat = master obat aktif (jenis OBAT; item = nama/merk + kekuatan + sediaan) sebagai kebutuhan RS. Tersedia = stok > 0 di gudang/depo mana pun pada akhir periode' +
        (lampau ? ' (dihitung dari kartu stok / mutasi terakhir).' : ' (stok saat ini).'),
      'Golongan generik dari isian "Obat generik" di Master Obat; bila kosong ditebak dari nama dagang yang diawali nama generik. Fornas dari tanda Formularium Nasional. Laporan tahunan (isi per akhir tahun).',
    ],
  };
}

/** Entri katalog RL untuk formulir di file ini (digabung ke RL di rl.service.js). */
export const RL_KEGIATAN = {
  'RL3.6': { judul: 'RL 3.6 — Kebidanan', fn: rl36, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.7': { judul: 'RL 3.7 — Neonatal, Bayi, dan Balita', fn: rl37, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.11': { judul: 'RL 3.11 — Gigi dan Mulut (tahunan)', fn: rl311, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.12': { judul: 'RL 3.12 — Pembedahan', fn: rl312, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.13': { judul: 'RL 3.13 — Rehabilitasi Medik (tahunan)', fn: rl313, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.14': { judul: 'RL 3.14 — Pelayanan Khusus', fn: rl314, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.15': { judul: 'RL 3.15 — Kesehatan Jiwa (tahunan)', fn: rl315, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.16': { judul: 'RL 3.16 — Keluarga Berencana (tahunan)', fn: rl316, kelompok: 'RL 3 Kegiatan Pelayanan' },
  'RL3.17': { judul: 'RL 3.17 — Farmasi: Pengadaan Obat (tahunan)', fn: rl317, kelompok: 'RL 3 Kegiatan Pelayanan' },
};
