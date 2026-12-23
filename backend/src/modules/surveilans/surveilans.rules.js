/**
 * ATURAN MURNI PELAPORAN SURVEILANS (tanpa database — diuji di tests/surveilans.test.js).
 *
 *   normIcd, cocokPola            pencocokan ICD-10 berbasis awalan (tanpa titik)
 *   programDariDiagnosa           diagnosis → program wajib lapor (SITB, SIHA, W1)
 *   deteksiMpdn                   kematian → kategori MPDN (IBU / NEONATAL)
 *   mingguEpid, rentangMinggu     minggu epidemiologi (awal Senin = ISO 8601, atau Minggu)
 *   rekapSkdr                     baris diagnosis → rekap W2 per kode penyakit SKDR
 *   FORMULIR, kurangWajib         isian formulir per program + cek kelengkapan
 *   payloadKasus, payloadSkdr     bentuk data netral SIMRS untuk adapter pengiriman
 *   TRANSISI, assertTransisi      mesin status antrean notifikasi
 */

/** "a15.0" → "A150". */
export const normIcd = (kode) => String(kode ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Pola "A15,A16, G61.0" → ['A15','A16','G610'] (tanda "-" = tidak dihitung otomatis). */
export const parsePola = (pola) =>
  String(pola ?? '')
    .split(',')
    .map(normIcd)
    .filter((p) => p && p !== '-');

/** True bila ICD diawali salah satu pola. */
export function cocokPola(icd, pola) {
  const k = normIcd(icd);
  if (!k) return false;
  const list = Array.isArray(pola) ? pola.map(normIcd) : parsePola(pola);
  return list.some((p) => p && k.startsWith(p));
}

/** TBC semua bentuk (Permenkes 67/2016 — wajib lapor ke SITB). */
export const POLA_TB = ['A15', 'A16', 'A17', 'A18', 'A19'];
/** HIV (B20–B24, Z21 HIV asimtomatik, O98.7 HIV pada kehamilan). */
export const POLA_HIV = ['B20', 'B21', 'B22', 'B23', 'B24', 'Z21', 'O987'];
/** IMS terutama ditularkan secara seksual (A50–A64). */
export const POLA_IMS = ['A50', 'A51', 'A52', 'A53', 'A54', 'A55', 'A56', 'A57', 'A58', 'A59', 'A60', 'A63', 'A64'];

/**
 * Program wajib lapor yang dipicu sebuah diagnosis.
 * @param {string} icd
 * @param {{ kode:string, nama:string, icd_pola:string, segera:number|boolean, aktif?:number|boolean }[]} skdrList
 * @returns {{ program:'SITB'|'SIHA'|'W1', sub?:string, skdr?:{kode:string,nama:string} }[]}
 */
export function programDariDiagnosa(icd, skdrList = []) {
  const out = [];
  if (cocokPola(icd, POLA_TB)) out.push({ program: 'SITB' });
  if (cocokPola(icd, POLA_HIV)) out.push({ program: 'SIHA', sub: 'HIV' });
  else if (cocokPola(icd, POLA_IMS)) out.push({ program: 'SIHA', sub: 'IMS' });
  for (const p of skdrList) {
    if (p.aktif === 0 || p.aktif === false || !(p.segera === 1 || p.segera === true)) continue;
    if (cocokPola(icd, p.icd_pola)) {
      out.push({ program: 'W1', skdr: { kode: p.kode, nama: p.nama } });
      break; // satu diagnosis cukup satu notifikasi W1
    }
  }
  return out;
}

/**
 * Kategori notifikasi MPDN untuk pasien yang meninggal.
 *  - IBU      : perempuan 10–54 th dengan diagnosis kehamilan/persalinan/nifas (O00–O99)
 *               atau status hamil (Z33, Z34, Z35, Z39 nifas)
 *  - NEONATAL : bayi usia ≤ 28 hari, atau kode lahir mati / kondisi perinatal P95
 * @returns {'IBU'|'NEONATAL'|null}
 */
export function deteksiMpdn({ jenisKelamin, umurHari, kodeDiagnosa = [] }) {
  const kodes = kodeDiagnosa.map(normIcd);
  if (umurHari != null && umurHari >= 0 && umurHari <= 28) return 'NEONATAL';
  if (kodes.some((k) => k.startsWith('P95'))) return 'NEONATAL';
  const umurTahun = umurHari == null ? null : umurHari / 365.25;
  const usiaSubur = umurTahun == null || (umurTahun >= 10 && umurTahun < 55);
  if (jenisKelamin === 'P' && usiaSubur && kodes.some((k) => /^O\d/.test(k) || /^Z3[3459]/.test(k))) return 'IBU';
  return null;
}

/**
 * Kode ICD-10 yang dilaporkan pada notifikasi MPDN: penyebab yang MEMICU kategori
 * (IBU → kode obstetri O00–O99 / Z33–Z39; NEONATAL → kode perinatal P00–P96),
 * bukan sekadar diagnosis primer (mis. ibu dengan TBC yang meninggal karena perdarahan
 * postpartum harus dilaporkan O72.x). Tidak ada yang cocok → kode pertama (primer).
 * @param {'IBU'|'NEONATAL'|null} kategori
 * @param {string[]} kodeDiagnosa urut prioritas (primer dulu)
 */
export function kodeMpdn(kategori, kodeDiagnosa = []) {
  const kodes = kodeDiagnosa.filter(Boolean);
  const pola = kategori === 'IBU' ? /^(O\d|Z3[3459])/ : kategori === 'NEONATAL' ? /^P\d/ : null;
  return (pola && kodes.find((k) => pola.test(normIcd(k)))) || kodes[0] || null;
}

// ---- Minggu epidemiologi ------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parseYmd = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/** Hari pertama minggu ke-1: minggu yang memuat 4 Januari (aturan ≥ 4 hari, ISO & MMWR). */
function awalMingguPertama(tahun, awal) {
  const jan4 = new Date(Date.UTC(tahun, 0, 4));
  const startDow = awal === 'MINGGU' ? 0 : 1;
  const geser = (jan4.getUTCDay() - startDow + 7) % 7;
  return new Date(jan4.getTime() - geser * 86_400_000);
}

/**
 * Minggu epidemiologi sebuah tanggal.
 * @param {string} tanggal YYYY-MM-DD
 * @param {'SENIN'|'MINGGU'} awal hari pertama minggu (default SENIN = ISO 8601)
 */
export function mingguEpid(tanggal, awal = 'SENIN') {
  const d = parseYmd(tanggal);
  let tahun = d.getUTCFullYear();
  let w1 = awalMingguPertama(tahun, awal);
  if (d < w1) {
    tahun -= 1;
    w1 = awalMingguPertama(tahun, awal);
  } else {
    const berikut = awalMingguPertama(tahun + 1, awal);
    if (d >= berikut) {
      tahun += 1;
      w1 = berikut;
    }
  }
  const minggu = Math.floor((d - w1) / (7 * 86_400_000)) + 1;
  const mulai = new Date(w1.getTime() + (minggu - 1) * 7 * 86_400_000);
  return { tahun, minggu, tanggal_awal: ymd(mulai), tanggal_akhir: ymd(new Date(mulai.getTime() + 6 * 86_400_000)) };
}

/** Rentang tanggal minggu ke-n tahun tertentu. */
export function rentangMinggu(tahun, minggu, awal = 'SENIN') {
  const w1 = awalMingguPertama(tahun, awal);
  const mulai = new Date(w1.getTime() + (minggu - 1) * 7 * 86_400_000);
  const akhir = new Date(mulai.getTime() + 6 * 86_400_000);
  const cek = mingguEpid(ymd(mulai), awal);
  if (cek.tahun !== tahun || cek.minggu !== minggu) throw new Error(`Minggu ${minggu} tidak ada pada tahun ${tahun}`);
  return { tahun, minggu, tanggal_awal: ymd(mulai), tanggal_akhir: ymd(akhir) };
}

/**
 * Rekap W2: hitung KASUS BARU per kode SKDR. Satu kunjungan dihitung sekali per kode
 * (dua diagnosis diare pada kunjungan yang sama = 1 kasus).
 * @param {{ kunjungan_id:number, icd10_kode:string }[]} rows
 * @param {{ kode:string, icd_pola:string, aktif?:number|boolean }[]} penyakit
 */
export function rekapSkdr(rows, penyakit) {
  const data = {};
  for (const p of penyakit) if (p.aktif !== 0 && p.aktif !== false) data[p.kode] = { kasus: 0, rincian: {} };
  const sudah = new Set();
  for (const r of rows) {
    for (const p of penyakit) {
      if (!data[p.kode] || !cocokPola(r.icd10_kode, p.icd_pola)) continue;
      const key = `${r.kunjungan_id}:${p.kode}`;
      if (sudah.has(key)) break;
      sudah.add(key);
      data[p.kode].kasus += 1;
      data[p.kode].rincian[r.icd10_kode] = (data[p.kode].rincian[r.icd10_kode] ?? 0) + 1;
      break; // satu diagnosis hanya masuk satu kode SKDR (urutan daftar = prioritas)
    }
  }
  return data;
}

// ---- Formulir per program ---------------------------------------------------------
/**
 * Isian minimal yang dibutuhkan formulir program. Diturunkan dari formulir resmi:
 *   SITB  — TB.01/TB.03 (notifikasi & register kasus TBC)
 *   SIHA  — formulir notifikasi HIV & IMS (layanan PDP/IMS)
 *   W1    — Formulir W1 laporan kewaspadaan dini KLB; tenggat per penyakit (Permenkes 1/2026 —
 *           mencabut Permenkes 1501/2010; dengue ≤ 3 jam SE P2P 861/2026, campak ≤ 24 jam SE P2P 1602/2026)
 *   MPDN  — notifikasi kematian ibu/perinatal (AMP-SR)
 * Nama field netral; pemetaan ke format API resmi dilakukan di adapter saat spesifikasi tersedia.
 */
const opsi = (...xs) => xs.map(([value, label]) => ({ value, label }));
export const FORMULIR = {
  SITB: [
    { key: 'tanggal_diagnosis', label: 'Tanggal diagnosis', type: 'date', wajib: true },
    { key: 'tipe_diagnosis', label: 'Tipe diagnosis', type: 'select', wajib: true, options: opsi(['BAKTERIOLOGIS', 'Terkonfirmasi bakteriologis'], ['KLINIS', 'Terdiagnosis klinis']) },
    { key: 'lokasi_anatomi', label: 'Lokasi anatomi', type: 'select', wajib: true, options: opsi(['PARU', 'TBC paru'], ['EKSTRA_PARU', 'TBC ekstra paru']) },
    {
      key: 'riwayat_pengobatan',
      label: 'Riwayat pengobatan',
      type: 'select',
      wajib: true,
      options: opsi(['BARU', 'Baru'], ['KAMBUH', 'Kambuh'], ['GAGAL', 'Diobati setelah gagal'], ['PUTUS', 'Diobati setelah putus berobat'], ['LAIN', 'Lain-lain'], ['TIDAK_DIKETAHUI', 'Riwayat tidak diketahui']),
    },
    { key: 'hasil_tcm', label: 'Hasil TCM', type: 'select', options: opsi(['RIF_SEN', 'MTB pos, Rif sensitif'], ['RIF_RES', 'MTB pos, Rif resisten'], ['RIF_INDET', 'MTB pos, Rif indeterminate'], ['NEG', 'MTB negatif'], ['TIDAK', 'Tidak diperiksa']) },
    { key: 'hasil_bta', label: 'Hasil BTA', type: 'select', options: opsi(['POS', 'Positif'], ['NEG', 'Negatif'], ['TIDAK', 'Tidak diperiksa']) },
    { key: 'status_hiv', label: 'Status HIV', type: 'select', wajib: true, options: opsi(['POSITIF', 'Positif'], ['NEGATIF', 'Negatif'], ['TIDAK_DIKETAHUI', 'Tidak diketahui']) },
    { key: 'status_dm', label: 'Diabetes melitus', type: 'select', options: opsi(['YA', 'Ya'], ['TIDAK', 'Tidak'], ['TIDAK_DIKETAHUI', 'Tidak diketahui']) },
    { key: 'paduan_oat', label: 'Paduan OAT', type: 'select', options: opsi(['KAT1', 'Kategori 1 (2RHZE/4RH)'], ['ANAK', 'Paduan anak'], ['RO', 'TBC resistan obat'], ['BELUM', 'Belum diobati']) },
    { key: 'tanggal_mulai_obat', label: 'Tanggal mulai pengobatan', type: 'date' },
    { key: 'tindak_lanjut', label: 'Tindak lanjut', type: 'select', wajib: true, options: opsi(['DIOBATI_RS', 'Diobati di RS ini'], ['DIRUJUK', 'Dirujuk ke faskes lain']) },
    { key: 'faskes_rujukan', label: 'Faskes tujuan rujukan', type: 'text' },
  ],
  SIHA: [
    { key: 'jenis', label: 'Jenis', type: 'select', wajib: true, options: opsi(['HIV', 'HIV'], ['IMS', 'IMS']) },
    { key: 'tanggal_tes', label: 'Tanggal tes / diagnosis', type: 'date', wajib: true },
    { key: 'jenis_tes', label: 'Jenis tes', type: 'select', options: opsi(['RAPID', 'Rapid test (strategi 3 tes)'], ['NAT', 'NAT / viral load'], ['KLINIS', 'Diagnosis klinis (IMS)'], ['LAIN', 'Lainnya']) },
    { key: 'hasil', label: 'Hasil', type: 'select', wajib: true, options: opsi(['REAKTIF', 'Reaktif / positif'], ['NON_REAKTIF', 'Non-reaktif'], ['INDETERMINAN', 'Indeterminan']) },
    {
      key: 'populasi',
      label: 'Kelompok populasi',
      type: 'select',
      options: opsi(['IBU_HAMIL', 'Ibu hamil'], ['PASIEN_TB', 'Pasien TBC'], ['PASIEN_IMS', 'Pasien IMS'], ['WPS', 'WPS'], ['LSL', 'LSL'], ['PENASUN', 'Penasun'], ['WARIA', 'Waria'], ['PASANGAN_RISTI', 'Pasangan risiko tinggi'], ['LAIN', 'Lainnya']),
    },
    { key: 'stadium_klinis', label: 'Stadium klinis WHO (HIV)', type: 'select', options: opsi(['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']) },
    { key: 'cd4', label: 'CD4 (sel/µL)', type: 'number' },
    { key: 'tanggal_mulai_arv', label: 'Tanggal mulai ARV', type: 'date' },
    { key: 'paduan_arv', label: 'Paduan ARV', type: 'text' },
    { key: 'diagnosis_ims', label: 'Diagnosis IMS (sindrom/etiologi)', type: 'text' },
    { key: 'tindak_lanjut', label: 'Tindak lanjut', type: 'select', wajib: true, options: opsi(['PDP_RS', 'PDP di RS ini'], ['DIRUJUK', 'Dirujuk ke layanan PDP lain']) },
    { key: 'faskes_rujukan', label: 'Layanan PDP tujuan', type: 'text' },
  ],
  W1: [
    { key: 'penyakit_skdr', label: 'Penyakit (kode SKDR)', type: 'text', wajib: true },
    { key: 'tanggal_onset', label: 'Tanggal mulai sakit', type: 'date', wajib: true },
    { key: 'gejala', label: 'Gejala & tanda utama', type: 'textarea', wajib: true },
    { key: 'kasus_terkait', label: 'Jumlah kasus terkait (klaster)', type: 'number' },
    { key: 'spesimen', label: 'Spesimen', type: 'select', options: opsi(['BELUM', 'Belum diambil'], ['DIAMBIL', 'Diambil & dikirim'], ['POSITIF', 'Konfirmasi positif'], ['NEGATIF', 'Negatif']) },
    { key: 'tindakan', label: 'Tindakan yang sudah dilakukan', type: 'textarea' },
  ],
  MPDN: [
    { key: 'kategori', label: 'Kategori', type: 'select', wajib: true, options: opsi(['IBU', 'Kematian ibu'], ['NEONATAL', 'Kematian neonatal / perinatal']) },
    { key: 'waktu_kematian', label: 'Waktu kematian', type: 'datetime', wajib: true },
    { key: 'tempat_kematian', label: 'Tempat kematian', type: 'select', wajib: true, options: opsi(['RS', 'Di RS (dirawat)'], ['IGD', 'IGD'], ['DOA', 'Meninggal dalam perjalanan (DOA)']) },
    { key: 'masa', label: 'Masa (ibu)', type: 'select', options: opsi(['HAMIL', 'Hamil'], ['BERSALIN', 'Bersalin'], ['NIFAS', 'Nifas (≤ 42 hari)']) },
    { key: 'usia_kehamilan', label: 'Usia kehamilan (minggu)', type: 'number' },
    { key: 'usia_hari', label: 'Usia bayi (hari)', type: 'number' },
    { key: 'berat_lahir', label: 'Berat lahir (gram)', type: 'number' },
    { key: 'penyebab_langsung', label: 'Penyebab langsung (ICD-10)', type: 'text', wajib: true },
    { key: 'penyebab_dasar', label: 'Penyebab dasar (ICD-10)', type: 'text' },
    { key: 'kronologi', label: 'Kronologi singkat', type: 'textarea', wajib: true },
  ],
};

/** Field wajib yang masih kosong (untuk transisi DRAFT → SIAP). */
export function kurangWajib(program, data = {}) {
  const f = FORMULIR[program] ?? [];
  const kurang = f.filter((x) => x.wajib && (data?.[x.key] === undefined || data?.[x.key] === null || String(data[x.key]).trim() === '')).map((x) => x.label);
  if (program === 'SITB' && data?.tindak_lanjut === 'DIRUJUK' && !String(data?.faskes_rujukan ?? '').trim()) kurang.push('Faskes tujuan rujukan');
  if (program === 'SIHA' && data?.tindak_lanjut === 'DIRUJUK' && !String(data?.faskes_rujukan ?? '').trim()) kurang.push('Layanan PDP tujuan');
  return kurang;
}

/** Buang field yang tidak dikenal formulir & pangkas teks (data dari klien). */
export function bersihkanData(program, data = {}) {
  const out = {};
  for (const f of FORMULIR[program] ?? []) {
    const v = data?.[f.key];
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) out[f.key] = n;
    } else if (f.type === 'select') {
      if (f.options.some((o) => o.value === String(v))) out[f.key] = String(v);
    } else out[f.key] = String(v).slice(0, f.type === 'textarea' ? 2000 : 255);
  }
  return out;
}

// ---- Status antrean -----------------------------------------------------------------
export const TRANSISI = {
  DRAFT: ['SIAP', 'DILAPORKAN_MANUAL', 'DIABAIKAN'],
  SIAP: ['DRAFT', 'PROSES', 'TERKIRIM', 'GAGAL', 'DILAPORKAN_MANUAL', 'DIABAIKAN'],
  GAGAL: ['DRAFT', 'SIAP', 'PROSES', 'TERKIRIM', 'GAGAL', 'DILAPORKAN_MANUAL', 'DIABAIKAN'],
  // Sedang dikirim (diklaim satu pengirim) — hanya berakhir TERKIRIM / GAGAL.
  PROSES: ['TERKIRIM', 'GAGAL'],
  TERKIRIM: [],
  DILAPORKAN_MANUAL: [],
  DIABAIKAN: ['DRAFT'],
};
export function assertTransisi(dari, ke) {
  if (!(TRANSISI[dari] ?? []).includes(ke)) throw new Error(`Status ${dari} tidak bisa diubah menjadi ${ke}`);
}

/** Jeda coba ulang: 5, 10, 20, 40, 80 menit … maks 12 jam. */
export const jedaCobaUlang = (percobaan) => Math.min(5 * 2 ** Math.max(0, percobaan - 1), 720);
export const MAKS_PERCOBAAN = 6;

// ---- Payload netral (dipetakan adapter saat spesifikasi resmi tersedia) ----------------
export function payloadKasus(kasus, pasien, rs = {}) {
  return {
    sumber: 'SIMRS',
    versi: 1,
    program: kasus.program,
    faskes: { kode_rs: rs.kode_rs ?? null, nama: rs.nama ?? null },
    id_lokal: kasus.id,
    pasien: {
      nik: pasien.nik ?? null,
      no_rm: pasien.no_rm,
      nama: pasien.nama,
      jenis_kelamin: pasien.jenis_kelamin,
      tanggal_lahir: pasien.tanggal_lahir ? String(pasien.tanggal_lahir).slice(0, 10) : null,
      alamat: pasien.alamat ?? null,
      kode_wilayah: pasien.kelurahan_kode ?? null,
      no_hp: pasien.no_hp ?? null,
    },
    diagnosis: kasus.icd10_kode ? { sistem: 'ICD-10', kode: kasus.icd10_kode } : null,
    data: kasus.data ?? {},
  };
}

export function payloadSkdr(lap, penyakit, rs = {}) {
  return {
    sumber: 'SIMRS',
    versi: 1,
    jenis: 'W2',
    faskes: { kode_rs: rs.kode_rs ?? null, nama: rs.nama ?? null, kode_unit: rs.kode_unit ?? null },
    tahun: lap.tahun,
    minggu: lap.minggu,
    periode: { awal: String(lap.tanggal_awal).slice(0, 10), akhir: String(lap.tanggal_akhir).slice(0, 10) },
    total_kunjungan: lap.total_kunjungan,
    penyakit: penyakit.map((p) => ({ kode: p.kode, nama: p.nama, kasus: lap.data?.[p.kode]?.kasus ?? 0 })),
  };
}

/** Ambil nilai bersarang "data.id" dari objek respons. */
export function ambilPath(obj, path) {
  if (!path) return null;
  return String(path)
    .split('.')
    .reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj) ?? null;
}
