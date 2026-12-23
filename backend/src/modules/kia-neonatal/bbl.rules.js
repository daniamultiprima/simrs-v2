/**
 * ATURAN MURNI bayi baru lahir (BBL) — tanpa DB, diuji di tests/kia-neonatal-rules.test.js.
 * Dicerminkan di frontend/src/features/kia-neonatal/rules.ts (kalkulator di layar).
 *
 *   umurJam / umurHari     umur bayi dari waktu lahir (string waktu lokal RS "YYYY-MM-DD HH:mm:ss")
 *   evaluasiPjb            algoritma oksimetri PJB kritis (tangan kanan + kaki)
 *   knKe / JENDELA_KN      jendela kunjungan neonatal (Permenkes 21/2021 Pasal 21)
 *   hitungBallard          New Ballard 12 butir → skor → perkiraan usia gestasi
 *   kelayakanRop           kelayakan skrining ROP (Pedoman Nasional ROP) — penanda saja
 *   perkiraanKramer        zona Kramer → perkiraan bilirubin (alat bantu klinis, BUKAN pengganti TSB/TcB)
 *   ringkasanBayi          apa yang sudah/jatuh tempo/terlambat per KMK HK.01.07/MENKES/84/2026
 *
 * ASUMSI yang dipilih (didokumentasikan karena teks regulasi memakai satuan "hari"):
 *   - Umur dihitung dalam jam penuh sejak waktu lahir; umur hari = floor(jam / 24) (hari lahir = hari 0).
 *   - KN1 "6 jam–2 hari" = umur 6 jam s.d. < 72 jam (hari 0–2), KN2 = hari 3–7, KN3 = hari 8–28,
 *     sehingga jendela bersambung tanpa celah.
 *   - Skrining darah kering (SHK/G6PD/CAH), PJB & ikterus: jendela 24–72 jam (KMK 84/2026 "umur 2 hari,
 *     > 24 jam, sebelum pulang"; Permenkes 78/2014 SHK 48–72 jam). Ditunda (NICU/sakit) s.d. 14 hari
 *     (Permenkes 78/2014). Prematur/BBLR: SHK ulang umur 2 minggu (jendela hari 14–21).
 *   - Esensial 0–6 jam (PMK 25/2014 & 53/2014): vitamin K1 & salep mata ≤ 6 jam; IMD pada jam pertama;
 *     HB0 target < 24 jam.
 */

// -----------------------------------------------------------------------------
// Waktu
// -----------------------------------------------------------------------------
const RE_WAKTU = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/;

/** "YYYY-MM-DD[ HH:mm[:ss]]" → milidetik (komponen dibaca apa adanya sebagai UTC agar selisih bebas zona). */
export function waktuMs(s) {
  if (s instanceof Date) return Number.isNaN(s.getTime()) ? null : Date.UTC(s.getFullYear(), s.getMonth(), s.getDate(), s.getHours(), s.getMinutes(), s.getSeconds());
  const m = String(s ?? '').match(RE_WAKTU);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return Number.isNaN(ms) ? null : ms;
}

const p2 = (n) => String(n).padStart(2, '0');
/** Kebalikan waktuMs → "YYYY-MM-DD HH:mm:ss". */
export function msKeWaktu(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
}

/** Waktu lahir dari pasien (tanggal_lahir + jam_lahir). Jam tidak diketahui → 00:00 dan jamDiketahui=false. */
export function waktuLahir(tanggalLahir, jamLahir) {
  const t = String(tanggalLahir ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return { waktu: null, jamDiketahui: false };
  const j = jamLahir && /^\d{2}:\d{2}/.test(String(jamLahir)) ? String(jamLahir).slice(0, 8).padEnd(8, ':00').slice(0, 8) : null;
  return { waktu: `${t} ${j ?? '00:00:00'}`, jamDiketahui: Boolean(j) };
}

/** Umur dalam jam penuh (boleh negatif bila waktu < lahir; null bila tidak valid). */
export function umurJam(lahir, waktu) {
  const a = waktuMs(lahir);
  const b = waktuMs(waktu);
  if (a === null || b === null) return null;
  return Math.floor((b - a) / 3_600_000);
}

/** Umur dalam hari penuh (hari lahir = 0). */
export function umurHari(lahir, waktu) {
  const j = umurJam(lahir, waktu);
  return j === null ? null : Math.floor(j / 24);
}

/** Waktu lahir + n jam → string waktu lokal. */
export function tambahJam(lahir, jam) {
  const a = waktuMs(lahir);
  return a === null ? null : msKeWaktu(a + jam * 3_600_000);
}

// -----------------------------------------------------------------------------
// Skrining — definisi
// -----------------------------------------------------------------------------
export const JENIS_SKRINING = {
  SHK: { label: 'Hipotiroid kongenital (SHK)', dbs: true, satuan: 'mIU/L' },
  G6PD: { label: 'Defisiensi G6PD', dbs: true, satuan: 'U/g Hb' },
  CAH: { label: 'Hiperplasia adrenal kongenital (CAH)', dbs: true, satuan: 'nmol/L' },
  PJB: { label: 'PJB kritis (pulse oximetry)', dbs: false, satuan: '%' },
  IKTERUS: { label: 'Ikterus (kuning)', dbs: false, satuan: 'mg/dL' },
  OAE: { label: 'Pendengaran (OAE)', dbs: false, satuan: null },
  ROP: { label: 'Retinopati prematuritas (ROP)', dbs: false, satuan: null },
  LAINNYA: { label: 'Lainnya', dbs: false, satuan: null },
};
export const JENIS_DBS = Object.keys(JENIS_SKRINING).filter((k) => JENIS_SKRINING[k].dbs);
export const STATUS_SKRINING = {
  DIJADWALKAN: 'Dijadwalkan',
  SAMPEL_DIAMBIL: 'Sampel diambil',
  DIKIRIM: 'Dikirim ke lab',
  HASIL_ADA: 'Hasil ada',
  DITUNDA: 'Ditunda',
  TIDAK_DILAKUKAN: 'Tidak dilakukan',
};
export const HASIL_SKRINING = { NORMAL: 'Normal', TIDAK_NORMAL: 'Tidak normal', PERLU_ULANG: 'Perlu ulang' };
/** Status yang berarti sampel/pemeriksaan sudah dilakukan. */
export const STATUS_TERLAKSANA = ['SAMPEL_DIAMBIL', 'DIKIRIM', 'HASIL_ADA'];

/** Jendela skrining (jam sejak lahir). */
export const JENDELA_SKRINING = { dariJam: 24, idealDariJam: 48, sampaiJam: 72, tundaMaksJam: 14 * 24 };
export const JENDELA_SHK_ULANG = { dariJam: 14 * 24, sampaiJam: 21 * 24 };

// -----------------------------------------------------------------------------
// PJB kritis — oksimetri nadi
// -----------------------------------------------------------------------------
export const PJB_MAKS_PERCOBAAN = 3;
/**
 * Algoritma skrining PJB kritis (tangan kanan = preduktal, kaki = postduktal):
 *   GAGAL  bila SpO2 < 90% pada salah satu lokasi;
 *   LULUS  bila SpO2 ≥ 95% pada salah satu lokasi DAN selisih ≤ 3%;
 *   ULANG  selain itu (ulang ±1 jam), paling banyak 3 kali — ulangan ke-3 yang masih "ulang" = GAGAL.
 * @returns {{ hasil: 'LULUS'|'ULANG'|'GAGAL', selisih: number, hasilSkrining: 'NORMAL'|'PERLU_ULANG'|'TIDAK_NORMAL', pesan: string } | null}
 */
export function evaluasiPjb({ tangan, kaki, percobaan = 1 }) {
  const t = Number(tangan);
  const k = Number(kaki);
  if (tangan === null || tangan === undefined || tangan === '' || kaki === null || kaki === undefined || kaki === '') return null;
  if (!Number.isFinite(t) || !Number.isFinite(k) || t < 0 || t > 100 || k < 0 || k > 100) return null;
  const selisih = Math.round(Math.abs(t - k) * 10) / 10;
  const ke = Math.max(1, Math.trunc(Number(percobaan) || 1));
  let hasil;
  let pesan;
  if (t < 90 || k < 90) {
    hasil = 'GAGAL';
    pesan = 'SpO2 < 90% — skrining GAGAL: evaluasi dokter & ekokardiografi / rujuk';
  } else if ((t >= 95 || k >= 95) && selisih <= 3) {
    hasil = 'LULUS';
    pesan = 'Lulus (SpO2 ≥ 95% dan selisih tangan–kaki ≤ 3%)';
  } else if (ke >= PJB_MAKS_PERCOBAAN) {
    hasil = 'GAGAL';
    pesan = `Masih di zona ulang pada pemeriksaan ke-${ke} — dianggap GAGAL: evaluasi dokter & ekokardiografi / rujuk`;
  } else {
    hasil = 'ULANG';
    pesan = `Zona ulang — ulangi pengukuran ±1 jam lagi (pemeriksaan ke-${ke + 1} dari maksimal ${PJB_MAKS_PERCOBAAN})`;
  }
  const hasilSkrining = { LULUS: 'NORMAL', ULANG: 'PERLU_ULANG', GAGAL: 'TIDAK_NORMAL' }[hasil];
  return { hasil, selisih, hasilSkrining, pesan };
}

// -----------------------------------------------------------------------------
// Kunjungan neonatal (Permenkes 21/2021 Pasal 21)
// -----------------------------------------------------------------------------
export const JENDELA_KN = [
  { ke: 1, label: 'KN1 (6 jam – 2 hari)', dariJam: 6, sampaiJam: 72 },
  { ke: 2, label: 'KN2 (hari 3 – 7)', dariJam: 72, sampaiJam: 8 * 24 },
  { ke: 3, label: 'KN3 (hari 8 – 28)', dariJam: 8 * 24, sampaiJam: 29 * 24 },
];

/** KN ke- untuk umur (jam); null bila di luar 6 jam – 28 hari. */
export function knKe(jam) {
  if (jam === null || jam === undefined || !Number.isFinite(Number(jam))) return null;
  const j = Number(jam);
  return JENDELA_KN.find((w) => j >= w.dariJam && j < w.sampaiJam)?.ke ?? null;
}

// -----------------------------------------------------------------------------
// Tanda bahaya MTBM (bayi muda < 2 bulan) & pilihan KN
// -----------------------------------------------------------------------------
export const TANDA_BAHAYA = {
  tidak_mau_menyusu: 'Tidak mau menyusu / memuntahkan semua',
  kejang: 'Kejang',
  letargi: 'Bergerak hanya bila dirangsang / lemas',
  napas_cepat: 'Napas cepat (≥ 60×/menit)',
  napas_lambat: 'Napas lambat (< 30×/menit)',
  tarikan_dada: 'Tarikan dinding dada ke dalam yang kuat',
  merintih: 'Merintih',
  demam: 'Demam (suhu ≥ 37,5 °C)',
  hipotermi: 'Hipotermi (suhu < 35,5 °C)',
  pusar_infeksi: 'Pusar kemerahan meluas ke kulit perut / bernanah',
  pustul_kulit: 'Pustul kulit banyak / parah',
  mata_bernanah: 'Mata bernanah',
  diare: 'Diare / dehidrasi',
  kuning_berat: 'Kuning sampai telapak tangan/kaki atau muncul < 24 jam',
  bb_kurang: 'Berat badan rendah / masalah pemberian ASI',
  sianosis: 'Biru (sianosis) sentral',
};
export const TALI_PUSAT = { KERING_BERSIH: 'Kering & bersih', BASAH: 'Basah', KEMERAHAN: 'Kemerahan', BERNANAH: 'Bernanah', SUDAH_LEPAS: 'Sudah lepas' };
export const TOPIK_KIE = {
  asi_eksklusif: 'ASI eksklusif & cara menyusui',
  perawatan_tali_pusat: 'Perawatan tali pusat',
  tanda_bahaya: 'Tanda bahaya bayi baru lahir',
  kehangatan: 'Menjaga kehangatan / metode kanguru',
  imunisasi: 'Jadwal imunisasi',
  buku_kia: 'Penggunaan Buku KIA',
  kebersihan: 'Kebersihan & memandikan bayi',
  tidur_aman: 'Posisi tidur aman',
};
export const TINDAKAN_KN = { TIDAK_ADA: 'Tidak perlu tindakan', TATALAKSANA: 'Tatalaksana di tempat', RUJUK: 'Rujuk' };

/** Tanda bahaya otomatis dari TTV (ditambahkan ke centang petugas). */
export function tandaBahayaOtomatis({ suhu, napas }) {
  const out = [];
  const s = Number(suhu);
  const n = Number(napas);
  if (suhu !== null && suhu !== undefined && suhu !== '' && Number.isFinite(s)) {
    if (s >= 37.5) out.push('demam');
    if (s < 35.5) out.push('hipotermi');
  }
  if (napas !== null && napas !== undefined && napas !== '' && Number.isFinite(n)) {
    if (n >= 60) out.push('napas_cepat');
    if (n < 30) out.push('napas_lambat');
  }
  return out;
}

// -----------------------------------------------------------------------------
// New Ballard Score
// -----------------------------------------------------------------------------
export const ITEM_BALLARD = [
  { key: 'postur', label: 'Postur', kelompok: 'neuromuskular', min: 0, max: 4 },
  { key: 'jendela_persegi', label: 'Jendela persegi (pergelangan)', kelompok: 'neuromuskular', min: -1, max: 4 },
  { key: 'rekoil_lengan', label: 'Rekoil lengan', kelompok: 'neuromuskular', min: 0, max: 4 },
  { key: 'sudut_popliteal', label: 'Sudut popliteal', kelompok: 'neuromuskular', min: -1, max: 5 },
  { key: 'tanda_selempang', label: 'Tanda selempang (scarf sign)', kelompok: 'neuromuskular', min: -1, max: 4 },
  { key: 'tumit_telinga', label: 'Tumit ke telinga', kelompok: 'neuromuskular', min: -1, max: 4 },
  { key: 'kulit', label: 'Kulit', kelompok: 'fisik', min: -1, max: 5 },
  { key: 'lanugo', label: 'Lanugo', kelompok: 'fisik', min: -1, max: 4 },
  { key: 'permukaan_plantar', label: 'Permukaan plantar', kelompok: 'fisik', min: -2, max: 4 },
  { key: 'payudara', label: 'Payudara', kelompok: 'fisik', min: -1, max: 4 },
  { key: 'mata_telinga', label: 'Mata / telinga', kelompok: 'fisik', min: -2, max: 4 },
  { key: 'genital', label: 'Genital', kelompok: 'fisik', min: -1, max: 4 },
];

/**
 * Skor Ballard → perkiraan usia gestasi (minggu): −10 → 20, 0 → 24, 50 → 44 (tiap 5 poin = 2 minggu).
 * Skor di bawah −10 (mungkin karena plantar/mata −2) dibatasi ke 20 minggu, di atas 50 ke 44 minggu.
 */
export function ballardKeGestasi(skor) {
  const s = Math.max(-10, Math.min(50, Number(skor)));
  return Math.round((24 + 0.4 * s) * 10) / 10;
}

/**
 * @param {Record<string, number>} nilai 12 butir
 * @returns {{ lengkap: boolean, galat: Record<string,string>, neuromuskular: number, fisik: number, total: number, gestasi: number|null }}
 */
export function hitungBallard(nilai = {}) {
  const galat = {};
  let neuromuskular = 0;
  let fisik = 0;
  let terisi = 0;
  for (const it of ITEM_BALLARD) {
    const v = nilai?.[it.key];
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < it.min || n > it.max) {
      galat[it.key] = `${it.label}: skor ${it.min}–${it.max}`;
      continue;
    }
    terisi += 1;
    if (it.kelompok === 'neuromuskular') neuromuskular += n;
    else fisik += n;
  }
  const lengkap = terisi === ITEM_BALLARD.length && !Object.keys(galat).length;
  const total = neuromuskular + fisik;
  return { lengkap, galat, neuromuskular, fisik, total, gestasi: lengkap ? ballardKeGestasi(total) : null };
}

// -----------------------------------------------------------------------------
// ROP — kelayakan skrining (Pedoman Nasional ROP)
// -----------------------------------------------------------------------------
/**
 * Layak skrining bila berat lahir ≤ 1500 g ATAU usia gestasi ≤ 34 minggu.
 * Waktu pemeriksaan pertama: umur 2–4 minggu; UK ≤ 30 minggu pada umur 4 minggu.
 */
export function kelayakanRop({ beratLahir, gestasi }) {
  const bl = beratLahir === null || beratLahir === undefined || beratLahir === '' ? null : Number(beratLahir);
  const ga = gestasi === null || gestasi === undefined || gestasi === '' ? null : Number(gestasi);
  const alasan = [];
  if (bl !== null && Number.isFinite(bl) && bl <= 1500) alasan.push(`Berat lahir ${bl} g ≤ 1500 g`);
  if (ga !== null && Number.isFinite(ga) && ga <= 34) alasan.push(`Usia gestasi ${ga} minggu ≤ 34 minggu`);
  const dataKurang = bl === null && ga === null;
  if (!alasan.length) return { layak: false, alasan, dataKurang, jendela: null };
  const jendela = ga !== null && ga <= 30 ? { dariHari: 28, sampaiHari: 35, keterangan: 'UK ≤ 30 minggu: periksa pada umur 4 minggu' } : { dariHari: 14, sampaiHari: 28, keterangan: 'Periksa pada umur 2–4 minggu' };
  return { layak: true, alasan, dataKurang: false, jendela };
}

// -----------------------------------------------------------------------------
// Kramer — perkiraan kadar bilirubin dari luas kuning (alat bantu klinis)
// -----------------------------------------------------------------------------
export const ZONA_KRAMER = {
  1: { area: 'Kepala dan leher', perkiraan: 5, rentang: '4–8' },
  2: { area: 'Badan atas (di atas pusar)', perkiraan: 9, rentang: '5–12' },
  3: { area: 'Badan bawah sampai paha (di bawah pusar–lutut)', perkiraan: 12, rentang: '8–16' },
  4: { area: 'Lengan dan tungkai bawah lutut', perkiraan: 15, rentang: '11–18' },
  5: { area: 'Telapak tangan dan telapak kaki', perkiraan: 16, rentang: '> 15' },
};

/**
 * Zona Kramer → perkiraan bilirubin (mg/dL) + klasifikasi kewaspadaan.
 * Klasifikasi: kuning pada umur < 24 jam atau sampai telapak (zona 5) = BERAT (rujuk/periksa segera);
 * zona 3–4 = PERIKSA (periksa bilirubin serum/transkutan); kuning > 14 hari = BERKEPANJANGAN; zona 1–2 = RINGAN.
 */
export function perkiraanKramer(zona, jam = null) {
  const z = Number(zona);
  if (!Number.isInteger(z) || z < 0 || z > 5) return null;
  if (z === 0) return { zona: 0, area: 'Tidak kuning', perkiraan: null, rentang: null, klasifikasi: 'TIDAK_KUNING', pesan: 'Tidak tampak kuning' };
  const d = ZONA_KRAMER[z];
  const umur = jam === null || jam === undefined ? null : Number(jam);
  let klasifikasi = z >= 3 ? 'PERIKSA' : 'RINGAN';
  let pesan = z >= 3 ? 'Periksa bilirubin serum / transkutan untuk konfirmasi' : 'Pantau; ulangi penilaian, cukupi ASI';
  if (z === 5 || (umur !== null && umur < 24)) {
    klasifikasi = 'BERAT';
    pesan = umur !== null && umur < 24 ? 'Kuning muncul < 24 jam — patologis: periksa bilirubin segera / rujuk' : 'Kuning sampai telapak — ikterus berat: periksa bilirubin segera / rujuk';
  } else if (umur !== null && umur >= 14 * 24) {
    klasifikasi = 'BERKEPANJANGAN';
    pesan = 'Kuning > 14 hari — ikterus berkepanjangan: evaluasi penyebab';
  }
  return { zona: z, area: d.area, perkiraan: d.perkiraan, rentang: d.rentang, klasifikasi, pesan };
}

// -----------------------------------------------------------------------------
// Ringkasan per bayi
// -----------------------------------------------------------------------------
export const STATUS_ITEM = {
  SELESAI: 'Selesai',
  MENUNGGU_HASIL: 'Menunggu hasil',
  JATUH_TEMPO: 'Jatuh tempo',
  TERLAMBAT: 'Terlambat',
  BELUM_WAKTUNYA: 'Belum waktunya',
  DITUNDA: 'Ditunda',
  PERLU_ULANG: 'Perlu ulang',
  TINDAK_LANJUT: 'Hasil tidak normal — perlu tindak lanjut',
  TIDAK_DILAKUKAN: 'Tidak dilakukan',
  TIDAK_PERLU: 'Tidak diperlukan',
};
/** Status yang perlu tindakan petugas (worklist). */
export const STATUS_PERLU_TINDAKAN = ['JATUH_TEMPO', 'TERLAMBAT', 'PERLU_ULANG', 'TINDAK_LANJUT', 'DITUNDA'];

/** Status jendela waktu (belum/jatuh tempo/terlambat) untuk item yang belum dikerjakan. */
export function statusJendela(lahir, sekarang, dariJam, sampaiJam) {
  const j = umurJam(lahir, sekarang);
  if (j === null) return 'BELUM_WAKTUNYA';
  if (j < dariJam) return 'BELUM_WAKTUNYA';
  if (j < sampaiJam) return 'JATUH_TEMPO';
  return 'TERLAMBAT';
}

const terbaru = (rows) => [...rows].sort((a, b) => (Number(b.percobaan_ke ?? 1) - Number(a.percobaan_ke ?? 1)) || (waktuMs(b.waktu_pengambilan ?? b.created_at) ?? 0) - (waktuMs(a.waktu_pengambilan ?? a.created_at) ?? 0) || Number(b.id ?? 0) - Number(a.id ?? 0))[0];

/**
 * Status satu jenis skrining dari catatan-catatannya.
 * @param {object[]} rows catatan kia_skrining_bbl untuk jenis ini
 * @param {{ lahir: string, sekarang: string, dariJam: number, sampaiJam: number, bedside?: boolean }} o
 */
export function statusSkrining(rows, { lahir, sekarang, dariJam, sampaiJam, bedside = false }) {
  const r = rows.length ? terbaru(rows) : null;
  const dasar = { batas_mulai: tambahJam(lahir, dariJam), batas_akhir: tambahJam(lahir, sampaiJam), ref_id: r?.id ?? null };
  if (!r || r.status === 'DIJADWALKAN') return { ...dasar, status: statusJendela(lahir, sekarang, dariJam, sampaiJam), catatan: r?.waktu_jadwal ? `Dijadwalkan ${String(r.waktu_jadwal).slice(0, 16)}` : null };
  if (r.status === 'TIDAK_DILAKUKAN') return { ...dasar, status: 'TIDAK_DILAKUKAN', catatan: r.alasan_tunda ?? null };
  if (r.status === 'DITUNDA') {
    const batas = tambahJam(lahir, JENDELA_SKRINING.tundaMaksJam);
    const lewat = (umurJam(lahir, sekarang) ?? 0) >= JENDELA_SKRINING.tundaMaksJam;
    return { ...dasar, batas_akhir: batas, status: lewat ? 'TERLAMBAT' : 'DITUNDA', catatan: `Ditunda${r.alasan_tunda ? `: ${r.alasan_tunda}` : ''} — paling lambat umur 14 hari` };
  }
  if (r.hasil === 'PERLU_ULANG') return { ...dasar, status: 'PERLU_ULANG', catatan: r.tindak_lanjut ?? null };
  if (r.hasil === 'TIDAK_NORMAL') return { ...dasar, status: r.tindak_lanjut ? 'SELESAI' : 'TINDAK_LANJUT', catatan: r.tindak_lanjut ?? 'Isi tindak lanjut hasil tidak normal', hasil: r.hasil };
  if (r.status === 'HASIL_ADA') return { ...dasar, status: 'SELESAI', catatan: null, hasil: r.hasil ?? null };
  // Sampel diambil / dikirim
  if (bedside) return { ...dasar, status: 'MENUNGGU_HASIL', catatan: 'Pemeriksaan tercatat tanpa hasil — lengkapi hasilnya' };
  return { ...dasar, status: 'MENUNGGU_HASIL', catatan: r.status === 'DIKIRIM' ? `Dikirim${r.lab_tujuan ? ` ke ${r.lab_tujuan}` : ''}` : 'Sampel diambil — belum dikirim ke lab' };
}

const itemEsensial = (kode, label, row, { lahir, sekarang, dariJam, sampaiJam, dasar }) => {
  const base = { kode, label, dasar, batas_mulai: tambahJam(lahir, dariJam), batas_akhir: tambahJam(lahir, sampaiJam) };
  if (row?.status === 'YA') return { ...base, status: 'SELESAI', waktu: row.waktu ?? null, catatan: row.catatan ?? null };
  if (row?.status === 'TIDAK') return { ...base, status: 'TIDAK_DILAKUKAN', catatan: row.alasan ?? null };
  return { ...base, status: statusJendela(lahir, sekarang, dariJam, sampaiJam) };
};

/**
 * Ringkasan apa yang sudah/belum per bayi.
 * @param {object} d
 * @param {string} d.lahir             waktu lahir "YYYY-MM-DD HH:mm:ss"
 * @param {string} d.sekarang          waktu sekarang (lokal RS)
 * @param {number|null} d.beratLahir
 * @param {number|null} d.gestasi       usia gestasi (minggu)
 * @param {object|null} d.esensial      baris kia_bbl_esensial
 * @param {{ id:number, waktu:string }|null} d.hb0  imunisasi HB0 tercatat (tabel imunisasi)
 * @param {object[]} d.skrining
 * @param {object[]} d.kn               kia_kunjungan_neonatal
 * @param {boolean} [d.bpjs]            penjamin BPJS (bukti SHK untuk klaim paket persalinan)
 */
export function ringkasanBayi(d) {
  const { lahir, sekarang } = d;
  const jam = umurJam(lahir, sekarang);
  const hari = jam === null ? null : Math.floor(jam / 24);
  const es = d.esensial ?? {};
  const o = (dariJam, sampaiJam, dasar) => ({ lahir, sekarang, dariJam, sampaiJam, dasar });
  const PMK = 'PMK 25/2014 & 53/2014';

  // ---- Esensial 0–6 jam ----
  const hb0Row = d.hb0
    ? { status: 'YA', waktu: d.hb0.waktu, catatan: 'Tercatat di Imunisasi' }
    : es.hb0_status === 'YA'
      ? { status: 'YA', waktu: es.hb0_waktu, catatan: 'Dicatat manual (di luar modul Imunisasi)' }
      : es.hb0_status === 'TIDAK' ? { status: 'TIDAK', alasan: es.hb0_alasan_tidak } : null;
  const esensial = [
    itemEsensial('IMD', 'Inisiasi menyusu dini', es.imd_status ? { status: es.imd_status, waktu: es.imd_mulai, alasan: es.imd_alasan_tidak, catatan: es.imd_durasi_menit != null ? `${es.imd_durasi_menit} menit` : null } : null, o(0, 1, PMK)),
    itemEsensial('VIT_K', 'Injeksi vitamin K1', es.vitk_status ? { status: es.vitk_status, waktu: es.vitk_waktu, alasan: es.vitk_alasan_tidak } : null, o(0, 6, PMK)),
    itemEsensial('SALEP_MATA', 'Salep/tetes mata antibiotik', es.mata_status ? { status: es.mata_status, waktu: es.mata_waktu, alasan: es.mata_alasan_tidak } : null, o(0, 6, PMK)),
    itemEsensial('HB0', 'Imunisasi Hepatitis B0', hb0Row, o(0, 24, `${PMK}; KMK 84/2026 (status HB0)`)),
  ];
  const imd = esensial[0];
  if (imd.status === 'SELESAI' && es.imd_durasi_menit != null && Number(es.imd_durasi_menit) < 60) imd.catatan = `IMD ${es.imd_durasi_menit} menit (< 60 menit)`;

  // ---- Skrining KMK 84/2026 ----
  const per = (j) => (d.skrining ?? []).filter((s) => s.jenis === j);
  const KMK = 'KMK HK.01.07/MENKES/84/2026';
  const w = JENDELA_SKRINING;
  // SHK: sampel pertama = skrining utama; sampel berikutnya pada umur ≥ 13 hari = SHK ulang (prematur/BBLR).
  const shk = per('SHK');
  const shkTerlaksana = shk.filter((s) => STATUS_TERLAKSANA.includes(s.status) && s.waktu_pengambilan).sort((a, b) => (waktuMs(a.waktu_pengambilan) ?? 0) - (waktuMs(b.waktu_pengambilan) ?? 0));
  const shkUlang = shkTerlaksana.slice(1).filter((s) => (umurJam(lahir, s.waktu_pengambilan) ?? 0) >= JENDELA_SHK_ULANG.dariJam - 24);
  const shkUtama = shk.filter((s) => !shkUlang.includes(s));
  const skrining = [
    { kode: 'SHK', label: JENIS_SKRINING.SHK.label, dasar: `${KMK}; Permenkes 78/2014`, ...statusSkrining(shkUtama, { lahir, sekarang, dariJam: w.dariJam, sampaiJam: w.sampaiJam }) },
    { kode: 'G6PD', label: JENIS_SKRINING.G6PD.label, dasar: KMK, ...statusSkrining(per('G6PD'), { lahir, sekarang, dariJam: w.dariJam, sampaiJam: w.sampaiJam }) },
    { kode: 'CAH', label: JENIS_SKRINING.CAH.label, dasar: KMK, ...statusSkrining(per('CAH'), { lahir, sekarang, dariJam: w.dariJam, sampaiJam: w.sampaiJam }) },
    { kode: 'PJB', label: JENIS_SKRINING.PJB.label, dasar: KMK, ...statusSkrining(per('PJB'), { lahir, sekarang, dariJam: w.dariJam, sampaiJam: w.sampaiJam, bedside: true }) },
    { kode: 'IKTERUS', label: JENIS_SKRINING.IKTERUS.label, dasar: KMK, ...statusSkrining(per('IKTERUS'), { lahir, sekarang, dariJam: w.dariJam, sampaiJam: w.sampaiJam, bedside: true }) },
  ];
  const bbl = d.beratLahir === null || d.beratLahir === undefined ? null : Number(d.beratLahir);
  const ga = d.gestasi === null || d.gestasi === undefined ? null : Number(d.gestasi);
  const risiko = (bbl !== null && bbl < 2500) || (ga !== null && ga < 37);
  if (risiko) {
    skrining.push({
      kode: 'SHK_ULANG',
      label: 'SHK ulang umur 2 minggu (prematur/BBLR)',
      dasar: 'Permenkes 78/2014',
      ...statusSkrining(shkUlang, { lahir, sekarang, dariJam: JENDELA_SHK_ULANG.dariJam, sampaiJam: JENDELA_SHK_ULANG.sampaiJam }),
    });
  }
  const berat = { kode: 'BERAT_LAHIR', label: 'Berat lahir tercatat', dasar: KMK, status: bbl ? 'SELESAI' : 'JATUH_TEMPO', catatan: bbl ? `${bbl} g${bbl < 2500 ? ' (BBLR)' : ''}` : 'Berat lahir belum tercatat' };
  skrining.push(berat);

  // ---- ROP ----
  const rop = kelayakanRop({ beratLahir: bbl, gestasi: ga });
  if (rop.layak) {
    const it = statusSkrining(per('ROP'), { lahir, sekarang, dariJam: rop.jendela.dariHari * 24, sampaiJam: rop.jendela.sampaiHari * 24 + 24 });
    skrining.push({ kode: 'ROP', label: JENIS_SKRINING.ROP.label, dasar: 'Pedoman Nasional ROP (penanda kelayakan)', ...it, catatan: it.catatan ?? `${rop.alasan.join('; ')} — ${rop.jendela.keterangan}` });
  }

  // ---- Kunjungan neonatal ----
  const knRows = d.kn ?? [];
  const kn = JENDELA_KN.map((wd) => {
    const ada = knRows.filter((k) => Number(k.kn_ke) === wd.ke).sort((a, b) => (waktuMs(a.waktu) ?? 0) - (waktuMs(b.waktu) ?? 0))[0];
    const base = { kode: `KN${wd.ke}`, ke: wd.ke, label: wd.label, dasar: 'Permenkes 21/2021 Pasal 21', batas_mulai: tambahJam(lahir, wd.dariJam), batas_akhir: tambahJam(lahir, wd.sampaiJam) };
    if (ada) return { ...base, status: 'SELESAI', waktu: ada.waktu, ref_id: ada.id, kunjungan_id: ada.kunjungan_id };
    return { ...base, status: statusJendela(lahir, sekarang, wd.dariJam, wd.sampaiJam) };
  });

  // ---- Klaim BPJS (KMK 1511/2023): bukti pengambilan sampel SHK ----
  const shkDiambil = per('SHK').filter((s) => STATUS_TERLAKSANA.includes(s.status) && s.waktu_pengambilan);
  const bukti = shkDiambil.sort((a, b) => (waktuMs(a.waktu_pengambilan) ?? 0) - (waktuMs(b.waktu_pengambilan) ?? 0))[0] ?? null;
  const klaim = {
    bpjs: Boolean(d.bpjs),
    bukti_shk: Boolean(bukti),
    bukti_shk_lengkap: Boolean(bukti?.no_spesimen),
    skrining_id: bukti?.id ?? null,
    waktu_pengambilan: bukti?.waktu_pengambilan ?? null,
    no_spesimen: bukti?.no_spesimen ?? null,
    dasar: 'KMK 1511/2023',
    pesan: bukti
      ? bukti.no_spesimen ? 'Bukti pengambilan sampel SHK tersedia' : 'Sampel SHK tercatat, tetapi nomor kertas saring belum diisi'
      : 'Belum ada bukti pengambilan sampel SHK — paket persalinan BPJS mensyaratkan bukti ini',
  };

  const peringatan = [];
  if (d.jamDiketahui === false) peringatan.push('Jam lahir tidak tercatat — umur dihitung dari pukul 00:00; lengkapi jam lahir pasien.');
  if (risiko) peringatan.push(`Bayi ${[bbl !== null && bbl < 2500 && 'BBLR', ga !== null && ga < 37 && 'prematur'].filter(Boolean).join(' & ')} — SHK ulang umur 2 minggu.`);
  if (d.pulangPada && jam !== null) {
    const jamPulang = umurJam(lahir, d.pulangPada);
    const belumDbs = ['SHK', 'G6PD', 'CAH'].some((k) => !per(k).some((s) => STATUS_TERLAKSANA.includes(s.status) && (waktuMs(s.waktu_pengambilan) ?? Infinity) <= (waktuMs(d.pulangPada) ?? 0)));
    if (jamPulang !== null && jamPulang < 24 && belumDbs) peringatan.push('Bayi pulang < 24 jam sebelum skrining — jadwalkan pengambilan sampel pada KN1/KN2 (umur 2 hari).');
  }

  const semua = [...esensial, ...skrining, ...kn];
  const hitung = (s) => semua.filter((x) => x.status === s).length;
  return {
    lahir,
    umur_jam: jam,
    umur_hari: hari,
    neonatal: hari !== null && hari <= 28,
    berat_lahir_gram: bbl,
    usia_gestasi_minggu: ga,
    esensial,
    skrining,
    kn,
    rop,
    klaim,
    peringatan,
    jumlah: { terlambat: hitung('TERLAMBAT'), jatuh_tempo: hitung('JATUH_TEMPO'), perlu_ulang: hitung('PERLU_ULANG'), tindak_lanjut: hitung('TINDAK_LANJUT'), ditunda: hitung('DITUNDA') },
  };
}
