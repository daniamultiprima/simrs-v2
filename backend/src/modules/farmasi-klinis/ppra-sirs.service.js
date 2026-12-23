/**
 * LAPORAN PPRA FORMAT SIRS "RL 3.19.x" (Juknis SIRS Online Rev.7) + LINE LIST ISOLAT NCC/WHONET (N1-11).
 *
 * PENOMORAN & SUMBER (baca sebelum memakai):
 *  - Di Juknis SIRS 6.3 yang dipakai modul pelaporan v2, "RL 3.19" = CARA BAYAR (pelaporan/rl.service.js).
 *    Laporan di berkas ini memakai kode "PPRA-3.19.x" (judul "RL 3.19.x PPRA — Juknis SIRS Rev.7") agar
 *    tidak bentrok dan jelas sumbernya.
 *  - Naskah resmi Juknis SIRS Rev.7 TIDAK tersedia publik saat dibangun (17-11-2026). Isi formulir
 *    berikut disusun dari sumber sekunder (ringkasan sosialisasi Kemenkes 29-06-2026 & tulisan
 *    legawa.com 29-06-2026 / 16-10-2026) dan pedoman primer Kepdirjen HK.02.02/D/1476/2026:
 *      3.19.1 kegiatan PPRA (SK, program, folder dokumen)        — narasi/tautan, TIDAK dibangkitkan dari data
 *      3.19.2 % pasien rawat inap yang mendapat antibiotik         — triwulan/semester
 *      3.19.3 kuantitas antibiotik DDD/100 hari rawat               — akhir triwulan
 *      3.19.4 kualitas penggunaan antibiotik (Gyssens)              — tahunan (akhir April)
 *      3.19.5 pola kuman · 3.19.6 kepekaan · 3.19.7 MDRO             — tahunan (akhir April)
 *      3.19.8 kepatuhan antibiotik empiris pneumonia/sepsis/ISK RI — agregat num/den, awal triwulan (mulai 1-7-2026)
 *    ASUMSI kolom: tiap formulir disajikan sebagai tabel agregat (numerator, denominator, %) per kelompok
 *    yang disebut sumber (ICU/non-ICU, dewasa/anak, diagnosis). Cocokkan dengan formulir di
 *    sirs6.kemkes.go.id sebelum input; kolom tambahan dapat diabaikan.
 *  - Definisi operasional:
 *      · Populasi 3.19.2 = pasien rawat inap KELUAR (status SELESAI) dalam periode; "mendapat antibiotik" =
 *        ada resep berstatus DISERAHKAN pada kunjungan itu dengan obat ber-kategori AWaRe atau ATC J01.
 *        ICU = pernah menempati tempat tidur di unit ICU/PICU/NICU/HCU/ICCU selama rawat.
 *      · 3.19.3 memakai perhitungan PROGNAS (ppra.service.js#laporanPpra: DDD/100 hari rawat, resep RI
 *        diserahkan pada periode).
 *      · 3.19.5–3.19.7: order MIKRO berstatus SELESAI; tanggal spesimen = waktu sampel (atau waktu order);
 *        isolat pertama per pasien × kategori spesimen × organisme dalam periode (CLSI M39 / pedoman 1476).
 *      · 3.19.8: penilaian kepatuhan diinput Tim PPRA (ppra_kepatuhan_empiris), periode = tanggal mulai terapi.
 */
import crypto from 'node:crypto';
import { query } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { getAllSettings } from '../pengaturan/pengaturan.routes.js';
import { laporanPpra } from './ppra.service.js';
import { GYSSENS } from './farmasi-klinis.rules.js';
import {
  FENOTIPE_MDRO, JENIS_UNIT_ICU, SPESIMEN, deduplikasi, kategoriRuang, kategoriSpesimen, klasifikasiMdro, kombinasiPrioritas, patogenPrioritas, sumberInfeksi,
} from './ppra-sirs.rules.js';

const n = (v) => Number(v ?? 0);
const persen = (num, den) => (den > 0 ? Math.round((num / den) * 10000) / 100 : null);
const COL = (key, label, type = 'text') => ({ key, label, type });
const KATALOG_JUDUL = 'RL 3.19.x PPRA — Juknis SIRS Rev.7';

/** Kode laporan → judul, kelompok periode yang lazim. */
export const LAPORAN_PPRA = {
  'PPRA-3.19.2': { judul: 'RL 3.19.2 — Persentase pasien rawat inap yang mendapat antibiotik', periode: 'TRIWULAN' },
  'PPRA-3.19.3': { judul: 'RL 3.19.3 — Kuantitas penggunaan antibiotik (DDD/100 hari rawat)', periode: 'TRIWULAN' },
  'PPRA-3.19.4': { judul: 'RL 3.19.4 — Kualitas penggunaan antibiotik (metode Gyssens)', periode: 'TAHUN' },
  'PPRA-3.19.5': { judul: 'RL 3.19.5 — Pola kuman', periode: 'TAHUN' },
  'PPRA-3.19.6': { judul: 'RL 3.19.6 — Pola kepekaan kuman terhadap antibiotik', periode: 'TAHUN' },
  'PPRA-3.19.7': { judul: 'RL 3.19.7 — Multidrug-resistant organism (MDRO)', periode: 'TAHUN' },
  'PPRA-3.19.8': { judul: 'RL 3.19.8 — Kepatuhan antibiotik empiris (pneumonia, sepsis, ISK) pasien rawat inap', periode: 'TRIWULAN' },
};

const CATATAN_UMUM = [
  `Penomoran mengikuti Juknis SIRS Online Rev.7 (PPRA). Berbeda dengan "RL 3.19 Cara Bayar" pada Juknis SIRS 6.3 (menu Pelaporan RL).`,
  'Format kolom disusun dari sumber sekunder (naskah Rev.7 belum dipublikasikan). Cocokkan dengan formulir SIRS sebelum input.',
];

// ---------------------------------------------------------------------------- 3.19.2
async function rl3192(p) {
  const rows = await query(
    `SELECT k.id, (TIMESTAMPDIFF(YEAR, ps.tanggal_lahir, COALESCE(k.waktu_mulai, k.waktu_daftar)) < 18) AS anak,
            EXISTS (SELECT 1 FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
                     WHERE kb.kunjungan_id = k.id AND u.jenis IN (?)) AS icu,
            EXISTS (SELECT 1 FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
                     WHERE r.kunjungan_id = k.id AND r.status = 'DISERAHKAN' AND (b.aware IS NOT NULL OR b.atc_kode LIKE 'J01%')) AS ab
       FROM kunjungan k JOIN pasien ps ON ps.id = k.pasien_id
      WHERE k.jenis = 'RI' AND k.status = 'SELESAI' AND k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)`,
    [JENIS_UNIT_ICU, p.dari, p.sampai],
  );
  const baris = (label, f) => {
    const s = rows.filter(f);
    const num = s.filter((r) => n(r.ab)).length;
    return { kelompok: label, denominator: s.length, numerator: num, persen: persen(num, s.length) };
  };
  return {
    tables: [
      {
        judul: 'Pasien rawat inap keluar yang mendapat antibiotik sistemik',
        columns: [COL('kelompok', 'Kelompok'), COL('denominator', 'Jumlah pasien RI keluar (penyebut)', 'number'), COL('numerator', 'Pasien mendapat antibiotik (pembilang)', 'number'), COL('persen', '%', 'percent')],
        rows: [
          baris('Seluruh rawat inap', () => true),
          baris('ICU', (r) => n(r.icu)),
          baris('Non-ICU', (r) => !n(r.icu)),
          baris('Dewasa (≥ 18 th)', (r) => !n(r.anak)),
          baris('Anak (< 18 th)', (r) => n(r.anak)),
        ],
      },
    ],
    catatan: ['Penyebut: pasien RI keluar pada periode. Pembilang: menerima antibiotik (AWaRe/ATC J01) dari resep yang diserahkan. ICU: pernah dirawat di ICU/PICU/NICU/HCU/ICCU.'],
  };
}

// ---------------------------------------------------------------------------- 3.19.3
async function rl3193(p) {
  const l = await laporanPpra({ dari: p.dari, sampai: p.sampai });
  return {
    tables: [
      {
        judul: 'Ringkasan',
        columns: [COL('item', 'Item'), COL('nilai', 'Nilai', 'number')],
        rows: [
          { item: 'Hari rawat (patient-days)', nilai: l.hari_rawat },
          { item: 'Total DDD antibiotik', nilai: l.total_ddd },
          { item: 'DDD per 100 hari rawat', nilai: l.ddd_per_100 },
          { item: '% DDD kelompok Access (target WHO ≥ 60%)', nilai: l.aware.ACCESS.persen },
          { item: '% DDD kelompok Watch', nilai: l.aware.WATCH.persen },
          { item: '% DDD kelompok Reserve', nilai: l.aware.RESERVE.persen },
        ],
      },
      {
        judul: 'Per antibiotik',
        columns: [COL('atc_kode', 'Kode ATC'), COL('nama', 'Antibiotik'), COL('aware', 'AWaRe'), COL('ddd_who', 'DDD WHO'), COL('jumlah_ddd', 'Jumlah DDD', 'number'), COL('ddd_per_100', 'DDD/100 HR', 'number'), COL('pasien', 'Pasien', 'number')],
        rows: l.items,
      },
    ],
    catatan: [
      'Perhitungan PROGNAS (WHO ATC/DDD): resep rawat inap DISERAHKAN pada periode ÷ hari rawat × 100.',
      ...(l.tidak_lengkap.length ? [`${l.tidak_lengkap.length} antibiotik belum lengkap data DDD/AWaRe-nya di master obat: ${l.tidak_lengkap.map((x) => x.nama).join(', ')}.`] : []),
    ],
  };
}

// ---------------------------------------------------------------------------- 3.19.4
async function rl3194(p) {
  const rows = await query('SELECT kategori, COUNT(*) AS n FROM ppra_evaluasi WHERE tanggal BETWEEN ? AND ? GROUP BY kategori', [p.dari, p.sampai]);
  const total = rows.reduce((s, r) => s + n(r.n), 0);
  const map = Object.fromEntries(rows.map((r) => [r.kategori, n(r.n)]));
  return {
    tables: [
      {
        judul: 'Distribusi kategori Gyssens',
        columns: [COL('kategori', 'Kategori'), COL('uraian', 'Uraian'), COL('jumlah', 'Jumlah', 'number'), COL('persen', '%', 'percent')],
        rows: [
          ...Object.entries(GYSSENS).map(([k, uraian]) => ({ kategori: k, uraian: typeof uraian === 'string' ? uraian : (uraian?.label ?? ''), jumlah: map[k] ?? 0, persen: persen(map[k] ?? 0, total) })),
          { kategori: 'TOTAL', uraian: 'Seluruh evaluasi', jumlah: total, persen: total ? 100 : null },
        ],
      },
    ],
    catatan: ['Sumber: evaluasi kualitatif Gyssens oleh Tim PPRA (Farmasi Klinis → PPRA → Evaluasi). Indikator yang tidak dievaluasi bernilai 0 di SIRS.'],
  };
}

// ---------------------------------------------------------------------------- MIKRO (3.19.5–3.19.7 & line list)
/** Isolat & spesimen mikrobiologi selesai pada periode (dengan konteks pasien/kunjungan). */
export async function dataMikro({ dari, sampai }) {
  const spesimen = await query(
    `SELECT hm.id AS hasil_id, oi.id AS order_item_id, hm.spesimen, hm.hasil_kultur, COALESCE(o.waktu_sampel, o.waktu_order) AS waktu_spesimen,
            k.id AS kunjungan_id, k.jenis AS kunjungan_jenis, COALESCE(k.waktu_mulai, k.waktu_daftar) AS waktu_masuk, k.waktu_selesai, k.status AS kunjungan_status,
            k.cara_pulang, k.keadaan_pulang, k.pasien_id, ps.jenis_kelamin, ps.tanggal_lahir,
            COALESCE((SELECT km.unit_id FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
                       WHERE kb.kunjungan_id = k.id AND kb.masuk_at <= COALESCE(o.waktu_sampel, o.waktu_order) ORDER BY kb.masuk_at DESC, kb.id DESC LIMIT 1), k.unit_id) AS unit_id
       FROM order_penunjang o
       JOIN kunjungan k ON k.id = o.kunjungan_id
       JOIN pasien ps ON ps.id = k.pasien_id
       JOIN order_penunjang_item oi ON oi.order_id = o.id AND oi.status <> 'BATAL'
       JOIN hasil_mikro hm ON hm.order_item_id = oi.id
      WHERE o.jenis = 'MIKRO' AND o.status = 'SELESAI'
        AND COALESCE(o.waktu_sampel, o.waktu_order) >= ? AND COALESCE(o.waktu_sampel, o.waktu_order) < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY COALESCE(o.waktu_sampel, o.waktu_order), hm.id`,
    [dari, sampai],
  );
  if (!spesimen.length) return { spesimen: [], isolat: [], antibiotik: [], unit: new Map() };
  const hasilIds = spesimen.map((s) => s.hasil_id);
  const isolat = await query('SELECT id, hasil_mikro_id, organisme, is_esbl, is_mdro, urutan FROM mikro_isolat WHERE hasil_mikro_id IN (?) ORDER BY hasil_mikro_id, urutan, id', [hasilIds]);
  const sens = isolat.length
    ? await query(
        'SELECT s.isolat_id, a.kode, s.interpretasi, s.mic FROM mikro_sensitivitas s JOIN antibiotik a ON a.id = s.antibiotik_id WHERE s.isolat_id IN (?)',
        [isolat.map((i) => i.id)],
      )
    : [];
  const antibiotik = await query('SELECT id, kode, nama, golongan, urutan FROM antibiotik ORDER BY urutan, nama');
  const unitIds = [...new Set(spesimen.map((s) => s.unit_id).filter(Boolean))];
  const units = unitIds.length ? await query('SELECT id, nama, jenis FROM unit WHERE id IN (?)', [unitIds]) : [];
  const perIsolat = new Map();
  for (const s of sens) {
    if (!perIsolat.has(s.isolat_id)) perIsolat.set(s.isolat_id, {});
    perIsolat.get(s.isolat_id)[s.kode] = { int: s.interpretasi, mic: s.mic };
  }
  const perHasil = new Map(spesimen.map((s) => [s.hasil_id, s]));
  return {
    spesimen,
    isolat: isolat.map((i) => ({ ...i, uji: perIsolat.get(i.id) ?? {}, spes: perHasil.get(i.hasil_mikro_id) })),
    antibiotik,
    unit: new Map(units.map((u) => [Number(u.id), u])),
  };
}

/** Isolat pertama per pasien × kategori spesimen × organisme (urut waktu spesimen). */
function isolatPertama(isolat) {
  const dilihat = new Set();
  const out = [];
  for (const i of isolat) {
    const kat = kategoriSpesimen(i.spes.spesimen);
    const key = `${i.spes.pasien_id}|${kat}|${String(i.organisme).trim().toLowerCase()}`;
    if (dilihat.has(key)) continue;
    dilihat.add(key);
    out.push({ ...i, kategori: kat });
  }
  return out;
}

async function rl3195(p) {
  const d = await dataMikro(p);
  const isol = isolatPertama(d.isolat);
  const spesimenPerKat = {};
  for (const s of d.spesimen) {
    const k = kategoriSpesimen(s.spesimen);
    spesimenPerKat[k] ??= { total: 0, tumbuh: 0 };
    spesimenPerKat[k].total++;
    if (s.hasil_kultur === 'TUMBUH') spesimenPerKat[k].tumbuh++;
  }
  const grup = new Map();
  for (const i of isol) {
    const key = `${i.kategori}|${String(i.organisme).trim().toLowerCase()}`;
    if (!grup.has(key)) grup.set(key, { kategori: i.kategori, organisme: String(i.organisme).trim(), jumlah: 0 });
    grup.get(key).jumlah++;
  }
  const rows = [...grup.values()]
    .map((g) => ({ spesimen: SPESIMEN[g.kategori], organisme: g.organisme, prioritas: kombinasiPrioritas(g.organisme, g.kategori) ? 'Ya' : '-', jumlah: g.jumlah, persen: persen(g.jumlah, isol.filter((x) => x.kategori === g.kategori).length) }))
    .sort((a, b) => a.spesimen.localeCompare(b.spesimen) || b.jumlah - a.jumlah);
  return {
    tables: [
      {
        judul: 'Spesimen mikrobiologi',
        columns: [COL('spesimen', 'Jenis spesimen'), COL('total', 'Spesimen diperiksa', 'number'), COL('tumbuh', 'Biakan tumbuh', 'number'), COL('persen', '% positif', 'percent')],
        rows: Object.entries(spesimenPerKat).map(([k, v]) => ({ spesimen: SPESIMEN[k], total: v.total, tumbuh: v.tumbuh, persen: persen(v.tumbuh, v.total) })),
      },
      { judul: 'Pola kuman (isolat pertama per pasien)', columns: [COL('spesimen', 'Jenis spesimen'), COL('organisme', 'Organisme'), COL('prioritas', 'Patogen prioritas'), COL('jumlah', 'Jumlah isolat', 'number'), COL('persen', '% dari isolat spesimen', 'percent')], rows },
    ],
    catatan: ['Isolat pertama per pasien × jenis spesimen × organisme pada periode (CLSI M39; Kepdirjen 1476/2026). Patogen prioritas = Tabel 2 pedoman.'],
  };
}

async function rl3196(p) {
  const d = await dataMikro(p);
  const isol = isolatPertama(d.isolat);
  const grup = new Map();
  for (const i of isol) {
    const org = String(i.organisme).trim();
    for (const [kode, u] of Object.entries(i.uji)) {
      const key = `${org.toLowerCase()}|${kode}`;
      if (!grup.has(key)) grup.set(key, { organisme: org, kode, r: 0, i: 0, s: 0 });
      const g = grup.get(key);
      g[String(u.int).toLowerCase()] += 1;
    }
  }
  const namaAb = new Map(d.antibiotik.map((a) => [a.kode, a.nama]));
  const rows = [...grup.values()]
    .map((g) => {
      const tot = g.r + g.i + g.s;
      return { organisme: g.organisme, antibiotik: `${namaAb.get(g.kode) ?? g.kode} (${g.kode})`, diuji: tot, r: g.r, i: g.i, s: g.s, persen_r: persen(g.r, tot), persen_s: persen(g.s, tot), terbatas: tot < 30 ? 'n < 30' : '' };
    })
    .sort((a, b) => a.organisme.localeCompare(b.organisme) || a.antibiotik.localeCompare(b.antibiotik));
  return {
    tables: [
      {
        judul: 'Kepekaan per organisme × antibiotik (urutan R → I → S)',
        columns: [COL('organisme', 'Organisme'), COL('antibiotik', 'Antibiotik'), COL('diuji', 'Isolat diuji', 'number'), COL('r', 'R', 'number'), COL('i', 'I', 'number'), COL('s', 'S', 'number'), COL('persen_r', '% R', 'percent'), COL('persen_s', '% S', 'percent'), COL('terbatas', 'Keterangan')],
        rows,
      },
    ],
    catatan: ['Proporsi resistansi = R / (S + I + R) × 100 (Kepdirjen 1476/2026 §F.1). Isolat pertama per pasien. Hasil tanpa uji kepekaan tidak dianggap sensitif. n < 30 = data terbatas.'],
  };
}

async function rl3197(p) {
  const d = await dataMikro(p);
  const isol = isolatPertama(d.isolat);
  const hitung = {};
  for (const k of Object.keys(FENOTIPE_MDRO)) hitung[k] = { total: 0, KOM: 0, RS: 0, DAR: 0, URI: 0, LRT: 0, LAIN: 0 };
  let mdroIsolat = 0;
  for (const i of isol) {
    const hasil = Object.fromEntries(Object.entries(i.uji).map(([k, u]) => [k, u.int]));
    const fen = klasifikasiMdro(i.organisme, hasil, { esbl: Boolean(Number(i.is_esbl)), mdro: Boolean(Number(i.is_mdro)) });
    if (fen.length) mdroIsolat++;
    const sumber = sumberInfeksi({ jenisKunjungan: i.spes.kunjungan_jenis, waktuMasuk: i.spes.waktu_masuk, waktuSpesimen: i.spes.waktu_spesimen });
    for (const f of fen) {
      hitung[f].total++;
      hitung[f][sumber]++;
      hitung[f][['DAR', 'URI', 'LRT'].includes(i.kategori) ? i.kategori : 'LAIN']++;
    }
  }
  return {
    tables: [
      {
        judul: 'Isolat MDRO per fenotipe',
        columns: [COL('fenotipe', 'Fenotipe'), COL('total', 'Jumlah isolat', 'number'), COL('kom', 'Komunitas', 'number'), COL('rs', 'Terkait RS (> 48 jam)', 'number'), COL('dar', 'Darah', 'number'), COL('uri', 'Urin', 'number'), COL('lrt', 'Sal. napas bawah', 'number'), COL('lain', 'Lainnya', 'number'), COL('persen', '% dari seluruh isolat', 'percent')],
        rows: Object.entries(FENOTIPE_MDRO).map(([k, label]) => ({ fenotipe: label, total: hitung[k].total, kom: hitung[k].KOM, rs: hitung[k].RS, dar: hitung[k].DAR, uri: hitung[k].URI, lrt: hitung[k].LRT, lain: hitung[k].LAIN, persen: persen(hitung[k].total, isol.length) })),
      },
      { judul: 'Ringkasan', columns: [COL('item', 'Item'), COL('nilai', 'Nilai', 'number')], rows: [{ item: 'Isolat pertama (seluruh organisme)', nilai: isol.length }, { item: 'Isolat dengan ≥ 1 fenotipe MDRO', nilai: mdroIsolat }, { item: '% isolat MDRO', nilai: persen(mdroIsolat, isol.length) }] },
    ],
    catatan: [
      'Fenotipe dari uji kepekaan: CRE/CRAB/CRPA = R terhadap ≥ 1 karbapenem (MEM/IPM/ETP/DOR); MRSA = R oksasilin/sefoksitin; VRE = R vankomisin; ESBL & "MDRO lain" dari penanda laboratorium. Satu isolat dapat memiliki > 1 fenotipe.',
      'Sumber infeksi: spesimen > 48 jam setelah masuk rawat inap = terkait RS.',
    ],
  };
}

// ---------------------------------------------------------------------------- 3.19.8
async function rl3198(p) {
  const rows = await query('SELECT ruang, kelompok_usia, penilaian, patuh FROM ppra_kepatuhan_empiris WHERE tanggal_mulai_terapi BETWEEN ? AND ?', [p.dari, p.sampai]);
  const entri = [];
  for (const r of rows) {
    const pen = typeof r.penilaian === 'string' ? JSON.parse(r.penilaian) : r.penilaian;
    for (const e of pen ?? []) entri.push({ ruang: r.ruang, usia: r.kelompok_usia, dx: e.diagnosis, patuh: Boolean(e.tepat_jenis && e.tepat_dosis && e.tepat_interval && e.tepat_rute) });
  }
  const tabel = [];
  for (const dx of ['PNEUMONIA', 'SEPSIS', 'ISK']) {
    for (const ruang of ['ICU', 'NON_ICU']) {
      for (const usia of ['DEWASA', 'ANAK']) {
        const s = entri.filter((e) => e.dx === dx && e.ruang === ruang && e.usia === usia);
        const num = s.filter((e) => e.patuh).length;
        tabel.push({ diagnosis: { PNEUMONIA: 'Pneumonia', SEPSIS: 'Sepsis', ISK: 'Infeksi saluran kemih' }[dx], ruang: ruang === 'ICU' ? 'ICU' : 'Non-ICU', usia: usia === 'DEWASA' ? 'Dewasa' : 'Anak', denominator: s.length, numerator: num, persen: persen(num, s.length) });
      }
    }
  }
  const pasienPatuh = rows.filter((r) => Number(r.patuh) === 1).length;
  return {
    tables: [
      {
        judul: 'Kepatuhan antibiotik empiris per diagnosis',
        columns: [COL('diagnosis', 'Diagnosis'), COL('ruang', 'Ruang'), COL('usia', 'Kelompok usia'), COL('denominator', 'Pasien dinilai (penyebut)', 'number'), COL('numerator', 'Patuh (pembilang)', 'number'), COL('persen', '%', 'percent')],
        rows: tabel,
      },
      {
        judul: 'Tingkat pasien',
        columns: [COL('item', 'Item'), COL('nilai', 'Nilai', 'number')],
        rows: [{ item: 'Pasien dinilai (penyebut)', nilai: rows.length }, { item: 'Pasien patuh seluruh diagnosis (pembilang)', nilai: pasienPatuh }, { item: '% kepatuhan (target minimal RS 80%)', nilai: persen(pasienPatuh, rows.length) }],
      },
    ],
    catatan: [
      'Patuh = tepat jenis, tepat dosis, tepat interval, tepat rute terhadap PPK/PPAB RS; durasi tidak dinilai. Bila satu diagnosis tidak patuh, pasien dinilai tidak patuh.',
      'Periode menurut tanggal mulai terapi empiris. Input: Farmasi Klinis → Laporan PPRA SIRS → Kepatuhan empiris.',
    ],
  };
}

const FN = { 'PPRA-3.19.2': rl3192, 'PPRA-3.19.3': rl3193, 'PPRA-3.19.4': rl3194, 'PPRA-3.19.5': rl3195, 'PPRA-3.19.6': rl3196, 'PPRA-3.19.7': rl3197, 'PPRA-3.19.8': rl3198 };

/** Bangun satu laporan. `p` = { dari, sampai, label } (sampai inklusif). */
export async function buildLaporanPpra(kode, p) {
  const def = LAPORAN_PPRA[kode];
  const isi = await FN[kode](p);
  return { kode, judul: def.judul, sumber: KATALOG_JUDUL, periode: { dari: p.dari, sampai: p.sampai, label: p.label }, tables: isi.tables, catatan: [...isi.catatan, ...CATATAN_UMUM] };
}

// ---------------------------------------------------------------------------- LINE LIST NCC / WHONET
/** Kode pseudonim stabil (HMAC-SHA256 dengan kunci aplikasi) — tidak dapat dibalik tanpa APP_KEY. */
export function pseudonim(jenis, id) {
  return crypto.createHmac('sha256', env.APP_KEY).update(`AMR|${jenis}|${id}`).digest('hex').slice(0, 16).toUpperCase();
}

function luaran(s) {
  if (s.kunjungan_status !== 'SELESAI' || !s.waktu_selesai) return s.kunjungan_jenis === 'RI' ? 'MASIH_DIRAWAT' : '';
  if (String(s.cara_pulang ?? '') === 'MENINGGAL' || String(s.keadaan_pulang ?? '').startsWith('MENINGGAL')) return 'MENINGGAL';
  if (String(s.cara_pulang ?? '') === 'DIRUJUK') return 'DIRUJUK';
  return 'SEMBUH';
}

const umurTahun = (lahir, pada) => {
  if (!lahir || !pada) return '';
  const a = new Date(`${String(lahir).slice(0, 10)}T00:00:00`);
  const b = new Date(String(pada).replace(' ', 'T'));
  let u = b.getFullYear() - a.getFullYear();
  if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) u--;
  return Math.max(0, u);
};

/**
 * Line list surveilans AMR (data berbasis spesimen; satu baris per isolat, spesimen negatif satu baris).
 * Identitas langsung (nama, tanggal lahir, alamat, NIK, No. RM) TIDAK dikeluarkan — pasien & spesimen
 * memakai kode pseudonim. format 'NCC' = kolom berbahasa Indonesia sesuai data minimal pedoman 1476/2026;
 * 'WHONET' = nama kolom bergaya WHONET untuk impor via BacLink (ASUMSI: peta kolom BacLink perlu
 * dikonfigurasi lab; kolom antibiotik `<kode WHONET>_NM` berisi MIC bila tercatat, selain itu S/I/R).
 * @returns {{ columns: {key:string,label:string}[], rows: object[], ringkas: object }}
 */
export async function lineList({ dari, sampai, format = 'NCC', dedup = true }) {
  const d = await dataMikro({ dari, sampai });
  const set = await getAllSettings();
  const kodeRs = set.rumah_sakit.kode_rs || '';
  const baris = [];
  const isolatPerHasil = new Map();
  for (const i of d.isolat) {
    if (!isolatPerHasil.has(i.hasil_mikro_id)) isolatPerHasil.set(i.hasil_mikro_id, []);
    isolatPerHasil.get(i.hasil_mikro_id).push(i);
  }
  let urutan = 0;
  for (const s of d.spesimen) {
    const kategori = kategoriSpesimen(s.spesimen);
    const unit = d.unit.get(Number(s.unit_id));
    const umur = umurTahun(s.tanggal_lahir, s.waktu_spesimen);
    const dasar = {
      kode_rs: kodeRs,
      pasien_kode: pseudonim('PASIEN', s.pasien_id),
      spesimen_kode: pseudonim('SPESIMEN', s.order_item_id),
      jenis_kelamin: s.jenis_kelamin === 'L' ? 'L' : s.jenis_kelamin === 'P' ? 'P' : '',
      umur,
      tanggal_masuk: s.kunjungan_jenis === 'RI' ? String(s.waktu_masuk).slice(0, 10) : '',
      tanggal_keluar: s.kunjungan_jenis === 'RI' && s.waktu_selesai ? String(s.waktu_selesai).slice(0, 10) : '',
      luaran: luaran(s),
      status_pasien: s.kunjungan_jenis === 'RI' ? 'RAWAT_INAP' : 'RAWAT_JALAN',
      ruang_kategori: kategoriRuang(unit?.jenis, umur !== '' && umur < 18 ? 'ANAK' : 'DEWASA'),
      ruang_nama: unit?.nama ?? '',
      tanggal: String(s.waktu_spesimen).slice(0, 19),
      tanggal_spesimen: String(s.waktu_spesimen).slice(0, 10),
      kategori,
      spesimen_asli: s.spesimen ?? '',
      sumber: sumberInfeksi({ jenisKunjungan: s.kunjungan_jenis, waktuMasuk: s.waktu_masuk, waktuSpesimen: s.waktu_spesimen }),
    };
    const isolat = isolatPerHasil.get(s.hasil_id) ?? [];
    if (!isolat.length || s.hasil_kultur !== 'TUMBUH') {
      baris.push({ ...dasar, urutan: urutan++, hasil: s.hasil_kultur === 'KONTAMINASI' ? 'KONTAMINASI' : 'NEGATIF', organisme: 'NEGATIF', prioritas: '', esbl: '', mdro: '', uji: {} });
      continue;
    }
    for (const i of isolat) {
      const hasil = Object.fromEntries(Object.entries(i.uji).map(([k, u]) => [k, u.int]));
      const fen = klasifikasiMdro(i.organisme, hasil, { esbl: Boolean(Number(i.is_esbl)), mdro: Boolean(Number(i.is_mdro)) });
      const prio = kombinasiPrioritas(i.organisme, kategori);
      baris.push({
        ...dasar,
        urutan: urutan++,
        hasil: prio ? 'POSITIF_PRIORITAS' : 'POSITIF_BUKAN_PRIORITAS',
        organisme: String(i.organisme).trim(),
        patogen_kode: patogenPrioritas(i.organisme)?.kode ?? '',
        prioritas: prio ? 'Y' : 'N',
        esbl: Number(i.is_esbl) ? 'Y' : 'N',
        mdro: fen.join(';'),
        uji: i.uji,
      });
    }
  }
  const dipakai = dedup ? deduplikasi(baris) : baris;
  const abDipakai = d.antibiotik.filter((a) => dipakai.some((r) => r.uji[a.kode]));
  let columns;
  let rows;
  if (format === 'WHONET') {
    columns = [
      ['LABORATORY', 'Kode RS'], ['PATIENT_ID', 'Kode pasien (pseudonim)'], ['SEX', 'Jenis kelamin (m/f)'], ['AGE', 'Usia (tahun)'], ['PAT_TYPE', 'in/out'],
      ['WARD', 'Ruang'], ['WARD_TYPE', 'Kategori ruang'], ['DATE_ADMIS', 'Tanggal masuk'], ['DATE_DISCH', 'Tanggal keluar'], ['OUTCOME', 'Luaran'],
      ['SPEC_NUM', 'No. spesimen (pseudonim)'], ['SPEC_DATE', 'Tanggal spesimen'], ['SPEC_TYPE', 'Jenis spesimen (kategori pedoman)'], ['SPEC_ORIG', 'Spesimen (teks lab)'],
      ['ORIGIN', 'Sumber infeksi (KOM/RS)'], ['ORGANISM', 'Organisme'], ['ESBL', 'ESBL (+/-)'], ['COMMENT', 'Fenotipe MDRO'],
    ].map(([key, label]) => ({ key, label: key, keterangan: label }));
    for (const a of abDipakai) columns.push({ key: `${a.kode}_NM`, label: `${a.kode}_NM`, keterangan: a.nama });
    rows = dipakai.map((r) => ({
      LABORATORY: r.kode_rs, PATIENT_ID: r.pasien_kode, SEX: r.jenis_kelamin === 'L' ? 'm' : r.jenis_kelamin === 'P' ? 'f' : '', AGE: r.umur,
      PAT_TYPE: r.status_pasien === 'RAWAT_INAP' ? 'in' : 'out', WARD: r.ruang_nama, WARD_TYPE: r.ruang_kategori, DATE_ADMIS: r.tanggal_masuk, DATE_DISCH: r.tanggal_keluar,
      OUTCOME: r.luaran, SPEC_NUM: r.spesimen_kode, SPEC_DATE: r.tanggal_spesimen, SPEC_TYPE: r.kategori, SPEC_ORIG: r.spesimen_asli, ORIGIN: r.sumber,
      ORGANISM: r.organisme === 'NEGATIF' ? 'xxx' : r.organisme, ESBL: r.esbl === 'Y' ? '+' : r.esbl === 'N' ? '-' : '', COMMENT: [r.hasil === 'KONTAMINASI' ? 'KONTAMINASI' : r.organisme === 'NEGATIF' ? 'NEGATIF' : '', r.mdro].filter(Boolean).join(' '),
      ...Object.fromEntries(abDipakai.map((a) => [`${a.kode}_NM`, r.uji[a.kode] ? (r.uji[a.kode].mic || r.uji[a.kode].int) : ''])),
    }));
  } else {
    columns = [
      ['kode_rs', 'Kode RS'], ['pasien_kode', 'Kode unik pasien (pseudonim)'], ['umur', 'Usia (tahun)'], ['jenis_kelamin', 'Jenis kelamin'],
      ['spesimen_kode', 'Kode spesimen (pseudonim)'], ['kategori', 'Jenis spesimen'], ['spesimen_asli', 'Spesimen (teks lab)'], ['tanggal_spesimen', 'Tanggal pengambilan spesimen'],
      ['tanggal_masuk', 'Tanggal masuk RS'], ['tanggal_keluar', 'Tanggal keluar RS'], ['luaran', 'Luaran perawatan'], ['ruang_kategori', 'Lokasi rawat (kategori)'],
      ['ruang_nama', 'Nama ruang'], ['status_pasien', 'Status pasien'], ['sumber', 'Jenis sumber infeksi'], ['hasil', 'Hasil biakan'], ['organisme', 'Organisme'],
      ['patogen_kode', 'Kode patogen prioritas'], ['esbl', 'ESBL'], ['mdro', 'Fenotipe MDRO'],
    ].map(([key, label]) => ({ key, label }));
    for (const a of abDipakai) {
      columns.push({ key: `${a.kode}`, label: `${a.kode} (S/I/R)` }, { key: `${a.kode}_MIC`, label: `${a.kode} MIC` });
    }
    rows = dipakai.map((r) => {
      const { uji, urutan: _u, tanggal: _t, ...rest } = r;
      return { ...rest, ...Object.fromEntries(abDipakai.flatMap((a) => [[a.kode, uji[a.kode]?.int ?? ''], [`${a.kode}_MIC`, uji[a.kode]?.mic ?? '']])) };
    });
  }
  return {
    columns,
    rows,
    ringkas: { spesimen: d.spesimen.length, baris_sebelum_dedup: baris.length, baris: rows.length, dedup, format, antibiotik: abDipakai.length },
  };
}
