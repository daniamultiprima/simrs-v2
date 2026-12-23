/**
 * MFK — aturan murni (tanpa DB): jadwal tindak lanjut PEP, HVA, parameter utilitas, matriks ICRA.
 */

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Tambah n hari ke tanggal 'YYYY-MM-DD' / 'YYYY-MM-DD HH:mm:ss'. */
export function tambahHari(tgl, n) {
  const d = new Date(`${String(tgl).slice(0, 10)}T00:00:00`);
  d.setDate(d.getDate() + n);
  return fmt(d);
}
/** Selisih hari kalender b − a. */
export const hariAntara = (a, b) => Math.round((new Date(`${String(b).slice(0, 10)}T00:00:00`) - new Date(`${String(a).slice(0, 10)}T00:00:00`)) / 86_400_000);

// ============================================================================ K3RS
/** Jenis insiden yang termasuk pajanan darah/cairan tubuh (perlu penilaian PEP). */
export const JENIS_PAJANAN = ['TERTUSUK_JARUM', 'PAJANAN_CAIRAN_TUBUH'];
export const LABEL_JENIS_K3 = {
  TERTUSUK_JARUM: 'Tertusuk jarum / benda tajam',
  PAJANAN_CAIRAN_TUBUH: 'Pajanan darah / cairan tubuh (mukosa, kulit tidak utuh)',
  KECELAKAAN_KERJA: 'Kecelakaan akibat kerja (KAK)',
  PENYAKIT_AKIBAT_KERJA: 'Penyakit akibat kerja (PAK)',
  KECELAKAAN_LINGKUNGAN: 'Kecelakaan di lingkungan RS (bukan SDM)',
};

/**
 * Jadwal tindak lanjut pasca pajanan (Pedoman PPP/PEP Kemenkes & Permenkes 66/2016 lampiran
 * "penanganan pasca pemajanan"): pemeriksaan awal (hari-0), kontrol efek samping ARV (hari ke-14,
 * bila PEP diberikan), tes ulang 6 minggu, 3 bulan, 6 bulan, konseling, dan vaksinasi hepatitis B
 * bila status vaksin petugas tidak lengkap/belum.
 * @param {{ waktu_kejadian:string, pep_keputusan?:string|null, status_vaksin_hb?:string|null }} ins
 * @returns {{ jenis:string, tanggal_rencana:string }[]}
 */
export function jadwalPep(ins) {
  const t0 = String(ins.waktu_kejadian).slice(0, 10);
  const out = [
    { jenis: 'LAB_BASELINE', tanggal_rencana: t0 },
    { jenis: 'KONSELING', tanggal_rencana: t0 },
    { jenis: 'LAB_6_MINGGU', tanggal_rencana: tambahHari(t0, 42) },
    { jenis: 'LAB_3_BULAN', tanggal_rencana: tambahHari(t0, 90) },
    { jenis: 'LAB_6_BULAN', tanggal_rencana: tambahHari(t0, 180) },
  ];
  if (ins.pep_keputusan === 'DIBERIKAN') out.push({ jenis: 'KONTROL_ARV', tanggal_rencana: tambahHari(t0, 14) });
  if (['TIDAK_LENGKAP', 'BELUM', 'TIDAK_DIKETAHUI'].includes(ins.status_vaksin_hb ?? '')) out.push({ jenis: 'VAKSIN_HB', tanggal_rencana: t0 });
  return out;
}

/**
 * Jeda pajanan → mulai PEP (jam). PEP efektif bila dimulai sedini mungkin (ideal ≤ 4 jam) dan
 * tidak dianjurkan > 72 jam.
 * @returns {{ jam:number, kategori:'IDEAL'|'DALAM_72_JAM'|'TERLAMBAT' } | null}
 */
export function jedaPep(waktuKejadian, pepMulai) {
  if (!waktuKejadian || !pepMulai) return null;
  const jam = (new Date(String(pepMulai).replace(' ', 'T')) - new Date(String(waktuKejadian).replace(' ', 'T'))) / 3_600_000;
  const j = Math.round(jam * 10) / 10;
  return { jam: j, kategori: j <= 4 ? 'IDEAL' : j <= 72 ? 'DALAM_72_JAM' : 'TERLAMBAT' };
}

// ====================================================================== BENCANA
/**
 * Skor risiko Hazard Vulnerability Analysis (pola Kaiser Permanente):
 * risiko = (probabilitas/3) × (rata-rata dampak manusia, properti, layanan & kesiapan /3) × 100%.
 * Setiap komponen skala 0–3 (kesiapan: 3 = paling tidak siap).
 */
export function skorHva(b) {
  const p = Number(b.probabilitas) || 0;
  const dampak = [b.dampak_manusia, b.dampak_properti, b.dampak_layanan, b.kesiapan].map((x) => Number(x) || 0);
  const rata = dampak.reduce((a, x) => a + x, 0) / dampak.length;
  return Math.round((p / 3) * (rata / 3) * 1000) / 10;
}

/** Perkiraan tanggal lahir dari perkiraan umur (tahun) — untuk identitas sementara korban. */
export function tanggalLahirPerkiraan(umurTahun, hariIni) {
  const th = Number(String(hariIni).slice(0, 4)) - Math.max(0, Math.trunc(umurTahun));
  return `${th}-01-01`;
}

// ===================================================================== UTILITAS
/**
 * Parameter numerik per sistem utilitas + rentang normal bawaan (dapat ditimpa saat input).
 * Rentang mengikuti praktik teknis umum prasarana RS: tegangan 220 V ±10% (fasa-netral), ATS genset
 * ≤ 10 detik (sistem darurat), beban uji genset ≥ 30%, tekanan pipa gas medis 4–5 bar (O₂/udara tekan),
 * vakum medis −0,4 s.d. −0,7 bar, sisa klor air bersih 0,2–0,5 mg/L & pH 6,5–8,5 (Permenkes 2/2023).
 */
export const PARAMETER_UTILITAS = {
  LISTRIK: [
    { kode: 'tegangan_v', label: 'Tegangan (V, fasa-netral)', min: 198, max: 242 },
    { kode: 'frekuensi_hz', label: 'Frekuensi (Hz)', min: 49.5, max: 50.5 },
    { kode: 'beban_persen', label: 'Beban trafo/panel (%)', min: 0, max: 80 },
    { kode: 'kwh', label: 'Pembacaan kWh meter' },
  ],
  GENSET: [
    { kode: 'beban_persen', label: 'Beban uji (%)', min: 30, max: 100 },
    { kode: 'ats_detik', label: 'Waktu perpindahan ATS (detik)', min: 0, max: 10 },
    { kode: 'tegangan_v', label: 'Tegangan keluaran (V)', min: 198, max: 242 },
    { kode: 'frekuensi_hz', label: 'Frekuensi (Hz)', min: 49.5, max: 50.5 },
    { kode: 'suhu_air_c', label: 'Suhu air pendingin (°C)', min: 60, max: 95 },
    { kode: 'tekanan_oli_bar', label: 'Tekanan oli (bar)', min: 2, max: 6 },
    { kode: 'bbm_persen', label: 'Isi tangki BBM (%)', min: 50, max: 100 },
    { kode: 'jam_operasi', label: 'Jam operasi (hour meter)' },
  ],
  UPS: [
    { kode: 'baterai_persen', label: 'Kapasitas baterai (%)', min: 80, max: 100 },
    { kode: 'beban_persen', label: 'Beban (%)', min: 0, max: 80 },
    { kode: 'backup_menit', label: 'Estimasi waktu cadangan (menit)', min: 10 },
  ],
  AIR: [
    { kode: 'sisa_klor_mgl', label: 'Sisa klor (mg/L)', min: 0.2, max: 0.5 },
    { kode: 'ph', label: 'pH', min: 6.5, max: 8.5 },
    { kode: 'kekeruhan_ntu', label: 'Kekeruhan (NTU)', min: 0, max: 3 },
    { kode: 'tandon_persen', label: 'Isi tandon/ground tank (%)', min: 50, max: 100 },
    { kode: 'meter_m3', label: 'Pembacaan meter air (m³)' },
  ],
  GAS_MEDIS: [
    { kode: 'o2_bar', label: 'Tekanan oksigen pipa (bar)', min: 4, max: 5 },
    { kode: 'udara_tekan_bar', label: 'Tekanan udara tekan medis (bar)', min: 4, max: 5 },
    { kode: 'n2o_bar', label: 'Tekanan N₂O (bar)', min: 4, max: 5 },
    { kode: 'vakum_bar', label: 'Vakum medis (bar, negatif)', min: -0.7, max: -0.4 },
    { kode: 'tangki_o2_persen', label: 'Isi tangki O₂ cair (%)', min: 30, max: 100 },
    { kode: 'tabung_cadangan', label: 'Tabung O₂ cadangan penuh (buah)', min: 1 },
  ],
  TATA_UDARA: [
    { kode: 'suhu_c', label: 'Suhu ruang (°C)' },
    { kode: 'kelembapan_persen', label: 'Kelembapan (%)', min: 40, max: 60 },
    { kode: 'tekanan_pa', label: 'Selisih tekanan ruang (Pa)' },
  ],
  LIFT: [],
  BOILER: [{ kode: 'tekanan_bar', label: 'Tekanan (bar)' }, { kode: 'suhu_c', label: 'Suhu (°C)' }],
  IPAL: [{ kode: 'ph', label: 'pH efluen', min: 6, max: 9 }, { kode: 'debit_m3', label: 'Debit (m³/hari)' }],
  PROTEKSI_KEBAKARAN: [{ kode: 'tekanan_hidran_bar', label: 'Tekanan hidran (bar)', min: 4.5 }],
  LAINNYA: [],
};
export const SISTEM_UTILITAS = Object.keys(PARAMETER_UTILITAS);

/**
 * Validasi & evaluasi parameter. Kunci yang tidak dikenal untuk sistem ditolak; nilai di luar
 * rentang normal dikembalikan di `luar` (hasil otomatis ABNORMAL).
 * @returns {{ galat: string|null, luar: {kode:string,label:string,nilai:number,min?:number,max?:number}[] }}
 */
export function evaluasiParameter(sistem, parameter = {}) {
  const def = PARAMETER_UTILITAS[sistem] ?? [];
  const peta = new Map(def.map((d) => [d.kode, d]));
  const luar = [];
  for (const [k, v] of Object.entries(parameter)) {
    const d = peta.get(k);
    if (!d) return { galat: `Parameter "${k}" tidak berlaku untuk sistem ${sistem}`, luar: [] };
    if (typeof v !== 'number' || !Number.isFinite(v)) return { galat: `Nilai ${d.label} harus angka`, luar: [] };
    if ((d.min != null && v < d.min) || (d.max != null && v > d.max)) luar.push({ kode: k, label: d.label, nilai: v, min: d.min, max: d.max });
  }
  return { galat: null, luar };
}

/**
 * Status jadwal inspeksi: jatuh tempo berikut = (pelaksanaan terakhir ?? mulai − interval) + interval.
 * @returns {{ berikut:string, sisa_hari:number, status:'TERLAMBAT'|'HARI_INI'|'SEGERA'|'TERJADWAL' }}
 */
export function statusJadwal({ interval_hari, mulai }, terakhir, hariIni) {
  const berikut = terakhir ? tambahHari(terakhir, Number(interval_hari)) : String(mulai).slice(0, 10);
  const sisa = hariAntara(hariIni, berikut);
  const status = sisa < 0 ? 'TERLAMBAT' : sisa === 0 ? 'HARI_INI' : sisa <= Math.max(1, Math.floor(Number(interval_hari) * 0.2)) ? 'SEGERA' : 'TERJADWAL';
  return { berikut, sisa_hari: sisa, status };
}

// ========================================================================= ICRA
/**
 * Matriks ICRA (Infection Control Risk Assessment — CDC/ASHE, dipakai STARKES PPI/MFK):
 * baris = kelompok risiko pasien, kolom = tipe konstruksi → kelas pencegahan.
 * Sel "III/IV" → kelas minimal III (PPI dapat menetapkan IV).
 */
export const MATRIKS_ICRA = {
  RENDAH: { A: 'I', B: 'II', C: 'II', D: 'III' },
  SEDANG: { A: 'I', B: 'II', C: 'III', D: 'IV' },
  TINGGI: { A: 'I', B: 'II', C: 'III', D: 'IV' },
  TERTINGGI: { A: 'II', B: 'III', C: 'III', D: 'IV' },
};
/** Sel matriks yang tertulis "III/IV" (kelas III atau IV sesuai penilaian PPI). */
export const SEL_III_IV = new Set(['RENDAH:D', 'TINGGI:C', 'TERTINGGI:B', 'TERTINGGI:C']);
const ROMAWI = ['I', 'II', 'III', 'IV'];
export const kelasLebihKetat = (a, b) => ROMAWI.indexOf(a) >= ROMAWI.indexOf(b);

export function kelasIcra(tipe, kelompok) {
  const minimal = MATRIKS_ICRA[kelompok]?.[tipe];
  if (!minimal) return null;
  return { minimal, rekomendasi: SEL_III_IV.has(`${kelompok}:${tipe}`) ? 'IV' : minimal, opsional_iv: SEL_III_IV.has(`${kelompok}:${tipe}`) };
}

/** Langkah pengendalian per kelas (kumulatif: kelas lebih tinggi mencakup langkah kelas di bawahnya). */
export const LANGKAH_ICRA = [
  { kode: 'I_MIN_DEBU', kelas: 'I', label: 'Pekerjaan dengan metode yang meminimalkan debu' },
  { kode: 'I_PLAFON', kelas: 'I', label: 'Segera pasang kembali plafon yang dibuka untuk inspeksi' },
  { kode: 'II_SEMPROT', kelas: 'II', label: 'Basahi permukaan kerja untuk mengendalikan debu saat memotong' },
  { kode: 'II_SEGEL_PINTU', kelas: 'II', label: 'Segel pintu yang tidak dipakai dengan lakban' },
  { kode: 'II_VENTILASI', kelas: 'II', label: 'Blokir & segel ventilasi udara di area kerja' },
  { kode: 'II_KESET', kelas: 'II', label: 'Keset lengket/basah di pintu masuk & keluar area kerja' },
  { kode: 'II_HVAC_ISOLASI', kelas: 'II', label: 'Isolasi sistem HVAC di area kerja' },
  { kode: 'II_LIMBAH_TERTUTUP', kelas: 'II', label: 'Puing diangkut dalam wadah tertutup' },
  { kode: 'III_PENGHALANG', kelas: 'III', label: 'Pasang penghalang kedap (plastik/gipsum) dari lantai ke plafon sebelum mulai' },
  { kode: 'III_TEKANAN_NEGATIF', kelas: 'III', label: 'Tekanan negatif di area kerja dengan unit filtrasi HEPA' },
  { kode: 'III_PENGHALANG_DIBUKA', kelas: 'III', label: 'Penghalang dibuka hanya setelah pekerjaan selesai, diperiksa PPI & dibersihkan' },
  { kode: 'III_VAKUM_HEPA', kelas: 'III', label: 'Bersihkan area kerja dengan vakum ber-HEPA & lap basah desinfektan' },
  { kode: 'IV_ANTERUANG', kelas: 'IV', label: 'Anteruang (ruang antara) — semua orang melewatinya, pakaian/penutup sepatu sekali pakai' },
  { kode: 'IV_PAKAIAN', kelas: 'IV', label: 'Pekerja memakai pakaian pelindung yang dilepas setiap keluar area kerja' },
  { kode: 'IV_SEGEL_LUBANG', kelas: 'IV', label: 'Segel lubang, pipa, saluran & tusukan dengan benar' },
];
/** Kode langkah WAJIB untuk sebuah kelas (kumulatif). */
export const langkahWajib = (kelas) => LANGKAH_ICRA.filter((l) => kelasLebihKetat(kelas, l.kelas)).map((l) => l.kode);
