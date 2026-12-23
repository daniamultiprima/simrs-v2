/**
 * PLACEHOLDER AMAN templat & teks cepat CPPT (N2-28).
 *
 * Sintaks: {{nama_placeholder}} (huruf kecil, angka, garis bawah). Hanya placeholder dalam DAFTAR
 * PUTIH di bawah yang boleh dipakai (divalidasi saat templat disimpan) dan diisi — penggantian murni
 * teks (String.replace dengan fungsi), tanpa eval/ekspresi/HTML. Nilainya diambil dari kunjungan yang
 * SUDAH lolos aturan akses (kunjunganAkses) — tidak ada data pasien lain yang bisa ditarik.
 * Data yang belum tersedia diganti penanda "[belum ada: <label>]" agar penulis wajib melengkapinya.
 */
import { query, queryOne } from '../../db/pool.js';
import { formatDateTime, hitungUmur } from '../../utils/date.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';

export const POLA_PLACEHOLDER = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;

/** Daftar putih: kode → label (ditampilkan di editor templat). */
export const PLACEHOLDER = {
  nama_pasien: 'Nama pasien',
  no_rm: 'No. rekam medis',
  umur: 'Umur pasien',
  jenis_kelamin: 'Jenis kelamin',
  tanggal: 'Tanggal hari ini (dd-mm-yyyy)',
  jam: 'Jam saat ini (HH:mm)',
  unit: 'Unit / ruang pelayanan',
  dpjp: 'DPJP kunjungan',
  diagnosa: 'Diagnosis kunjungan (ICD-10)',
  alergi: 'Riwayat alergi',
  ttv_terakhir: 'Ringkasan TTV terakhir',
  td: 'Tekanan darah terakhir (mmHg)',
  nadi: 'Nadi terakhir (x/menit)',
  rr: 'Frekuensi napas terakhir (x/menit)',
  suhu: 'Suhu terakhir (°C)',
  spo2: 'SpO₂ terakhir (%)',
  bb: 'Berat badan terakhir (kg)',
  tb: 'Tinggi badan terakhir (cm)',
  kesadaran: 'Kesadaran terakhir',
  skala_nyeri: 'Skala nyeri terakhir (0–10)',
};

/** Placeholder yang dipakai teks tetapi TIDAK ada di daftar putih. */
export function placeholderTakDikenal(...teks) {
  const salah = new Set();
  for (const t of teks) {
    if (!t) continue;
    for (const m of String(t).matchAll(POLA_PLACEHOLDER)) if (!Object.hasOwn(PLACEHOLDER, m[1])) salah.add(m[1]);
  }
  return [...salah];
}

const angkaId = (v, desimal = 1) => (v === null || v === undefined ? null : Number(v).toLocaleString('id-ID', { maximumFractionDigits: desimal }));

function teksUmur(tglLahir, pada) {
  if (!tglLahir) return null;
  const u = hitungUmur(String(tglLahir).slice(0, 10), pada);
  if (u.tahun >= 1) return `${u.tahun} tahun`;
  if (u.bulan >= 1) return `${u.bulan} bulan`;
  return `${u.hari} hari`;
}

/**
 * Nilai seluruh placeholder untuk satu kunjungan.
 * @param {object} k hasil getKunjungan()/kunjunganAkses() (k.*, pasien_nama, no_rm, jenis_kelamin, tanggal_lahir, alergi)
 * @param {Date} [pada]
 * @returns {Promise<Record<string, string|null>>}
 */
export async function nilaiPlaceholder(k, pada = new Date()) {
  const [ttv, dx, info] = await Promise.all([
    queryOne('SELECT * FROM tanda_vital WHERE kunjungan_id = ? AND deleted_at IS NULL ORDER BY waktu DESC, id DESC LIMIT 1', [k.id]),
    query(
      `SELECT d.icd10_kode, i.nama FROM diagnosa d JOIN icd10 i ON i.kode = d.icd10_kode
        WHERE d.kunjungan_id = ? ORDER BY d.tipe = 'PRIMER' DESC, d.id LIMIT 10`,
      [k.id],
    ),
    queryOne(`SELECT u.nama AS unit_nama, NULLIF(${NAMA_NAKES_SQL('n')}, '') AS dpjp_nama FROM unit u LEFT JOIN nakes n ON n.id = ? WHERE u.id = ?`, [k.dokter_id ?? 0, k.unit_id]),
  ]);
  const waktu = formatDateTime(pada);
  const td = ttv?.sistolik && ttv?.diastolik ? `${ttv.sistolik}/${ttv.diastolik}` : null;
  const ringkas = ttv
    ? [
        td && `TD ${td} mmHg`,
        ttv.nadi != null && `N ${ttv.nadi} x/mnt`,
        ttv.respirasi != null && `RR ${ttv.respirasi} x/mnt`,
        ttv.suhu != null && `S ${angkaId(ttv.suhu)} °C`,
        ttv.spo2 != null && `SpO₂ ${ttv.spo2}%`,
      ]
        .filter(Boolean)
        .join(', ') || null
    : null;
  return {
    nama_pasien: k.pasien_nama ?? null,
    no_rm: k.no_rm ?? null,
    umur: teksUmur(k.tanggal_lahir, pada),
    jenis_kelamin: k.jenis_kelamin === 'L' ? 'Laki-laki' : k.jenis_kelamin === 'P' ? 'Perempuan' : null,
    tanggal: `${waktu.slice(8, 10)}-${waktu.slice(5, 7)}-${waktu.slice(0, 4)}`,
    jam: waktu.slice(11, 16),
    unit: info?.unit_nama ?? null,
    dpjp: info?.dpjp_nama ?? null,
    diagnosa: dx.length ? dx.map((d) => `${d.icd10_kode} ${d.nama}`).join('; ') : null,
    alergi: k.alergi ? String(k.alergi) : null,
    ttv_terakhir: ringkas,
    td,
    nadi: ttv?.nadi != null ? String(ttv.nadi) : null,
    rr: ttv?.respirasi != null ? String(ttv.respirasi) : null,
    suhu: ttv?.suhu != null ? angkaId(ttv.suhu) : null,
    spo2: ttv?.spo2 != null ? String(ttv.spo2) : null,
    bb: ttv?.berat_badan != null ? angkaId(ttv.berat_badan) : null,
    tb: ttv?.tinggi_badan != null ? angkaId(ttv.tinggi_badan) : null,
    kesadaran: ttv?.kesadaran ? String(ttv.kesadaran) : null,
    skala_nyeri: ttv?.skala_nyeri != null ? String(ttv.skala_nyeri) : null,
  };
}

/**
 * Ganti placeholder dalam teks (fungsi murni, diuji).
 * @returns {{ teks: string|null, tidakTerisi: string[] }}
 */
export function isiPlaceholder(teks, nilai) {
  if (teks === null || teks === undefined) return { teks: null, tidakTerisi: [] };
  const kosong = new Set();
  const hasil = String(teks).replace(POLA_PLACEHOLDER, (utuh, kode) => {
    if (!Object.hasOwn(PLACEHOLDER, kode)) return utuh; // tidak dikenal (templat lama) → biarkan apa adanya
    const v = nilai[kode];
    if (v === null || v === undefined || v === '') {
      kosong.add(kode);
      return `[belum ada: ${PLACEHOLDER[kode].toLowerCase()}]`;
    }
    return String(v);
  });
  return { teks: hasil, tidakTerisi: [...kosong] };
}
