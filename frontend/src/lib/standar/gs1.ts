/**
 * PENGURAI BARCODE GS1 / UDI (obat, alat kesehatan, implan).
 *
 * Acuan: GS1 General Specifications (Application Identifier §3.2, tabel AI panjang-tetap
 * "predefined length" §7.8.5, kumpulan karakter 82 §7.11, aturan abad tanggal YYMMDD §7.12,
 * digit cek mod-10 §7.9), GS1 Digital Link URI Syntax, dan praktik GS1 Healthcare (UDI alkes &
 * implan: GTIN (01) + kedaluwarsa (17) + lot (10) + seri (21)).
 *
 * BENTUK MASUKAN yang dikenali:
 *  1. Teks terbaca manusia (HRI) ber-AI dalam kurung: "(01)09506000134352(17)261231(10)AB12".
 *  2. String mentah hasil pindai DataMatrix / GS1-128 / QR GS1 / DataBar, dengan atau tanpa
 *     identifier simbologi di depan (]d2, ]C1, ]Q3, ]e0, ]J1). AI panjang-variabel diakhiri FNC1
 *     yang dikirim scanner sebagai karakter GS (ASCII 29, 0x1D).
 *     PENGGANTI GS yang juga diterima — hanya karakter yang TIDAK MUNGKIN muncul sah di data GS1
 *     (di luar kumpulan karakter 82): "~", "^", "|", "{GS}", dan "␝" (U+241D). Pengganti yang
 *     memakai karakter sah data (mis. "<GS>": "<", "G", "S", ">" termasuk set 82) SENGAJA tidak
 *     didukung karena bisa memotong nomor lot/seri yang sah. Komponen pemindai frontend mengubah
 *     tombol Ctrl+] (cara scanner keyboard-wedge mengetik GS) menjadi 0x1D.
 *     Tanpa identifier simbologi, string mentah hanya dianggap GS1 bila diawali GS/pengganti GS
 *     atau diawali "01" + GTIN-14 yang digit ceknya benar.
 *  3. GTIN polos EAN-8 / UPC-A (12) / EAN-13 / GTIN-14 (juga dengan identifier ]E0, ]E4, ]I1)
 *     → dinormalkan ke GTIN-14 (diberi nol di depan).
 *  4. GS1 Digital Link: "https://id.gs1.org/01/09506000134352/10/AB12?17=261231".
 *
 * Format lain (kode internal, HIBC "+...", simbologi non-GS1 ]C0/]d1/]Q1/…) → jenis "BUKAN_GS1";
 * pemanggil memperlakukan `kode` sebagai kode internal (perilaku lama).
 *
 * BATASAN: bila scanner MEMBUANG GS sama sekali, batas antara dua AI panjang-variabel (mis. lot
 * lalu seri) tidak dapat ditentukan — lot akan "menelan" sisanya. Pengurai melaporkan galat bila
 * panjang melebihi batas AI dan peringatan bila di dalam data variabel tampak pola tanggal AI.
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */

// ---------------------------------------------------------------------------
// Tabel Application Identifier (AI)
// ---------------------------------------------------------------------------

/** N = angka · X = set karakter 82 · Y = set 39 (AI 8010) · Z = set 64 (AI 8030). */
type FormatAi = "N" | "X" | "Y" | "Z";

export type DefinisiAi = {
  ai: string;
  judul: string;
  format: FormatAi;
  /** Panjang data minimum & maksimum (tanpa AI). */
  min: number;
  maks: number;
  /** Panjang tetap menurut definisi AI. */
  tetap: boolean;
  /** Jumlah karakter awal yang wajib angka (format gabungan, mis. N3+X..9). */
  awalanAngka?: number;
  /** Panjang bagian ber-digit cek mod-10 GS1 di awal data (GTIN 14, SSCC 18, GLN 13). */
  cekDigit?: number;
  /** Data diawali tanggal YYMMDD; `hari00` = DD "00" berarti hari terakhir bulan. */
  tanggal?: { hari00: boolean };
};

const TABEL: DefinisiAi[] = [];
function def(ai: string, judul: string, format: FormatAi, min: number, maks: number, tetap: boolean, ext: Partial<DefinisiAi> = {}) {
  TABEL.push({ ai, judul, format, min, maks, tetap, ...ext });
}
const tgl = { tanggal: { hari00: true } };

// Panjang tetap (sebagian besar termasuk tabel "predefined length" — boleh tanpa FNC1).
def("00", "SSCC", "N", 18, 18, true, { cekDigit: 18 });
def("01", "GTIN", "N", 14, 14, true, { cekDigit: 14 });
def("02", "GTIN isi kemasan", "N", 14, 14, true, { cekDigit: 14 });
def("03", "GTIN made-to-order", "N", 14, 14, true, { cekDigit: 14 });
def("11", "Tanggal produksi", "N", 6, 6, true, tgl);
def("12", "Tanggal jatuh tempo", "N", 6, 6, true, tgl);
def("13", "Tanggal kemas", "N", 6, 6, true, tgl);
def("15", "Baik digunakan sebelum", "N", 6, 6, true, tgl);
def("16", "Tanggal jual terakhir", "N", 6, 6, true, tgl);
def("17", "Kedaluwarsa", "N", 6, 6, true, tgl);
def("20", "Varian produk", "N", 2, 2, true);
// 31nn–36nn: ukuran/berat dagang & logistik (4 digit AI, digit ke-4 = posisi desimal), data n6.
for (let p = 31; p <= 36; p++) for (let n = 0; n <= 99; n++) def(`${p}${String(n).padStart(2, "0")}`, "Ukuran / berat", "N", 6, 6, true);
def("402", "GSIN", "N", 17, 17, true, { cekDigit: 17 });
for (let n = 0; n <= 7; n++) def(`41${n}`, "GLN", "N", 13, 13, true, { cekDigit: 13 });
def("422", "Negara asal", "N", 3, 3, true);
def("424", "Negara pemrosesan awal", "N", 3, 3, true);
def("426", "Negara proses penuh", "N", 3, 3, true);
def("7001", "NATO Stock Number", "N", 13, 13, true);
def("7003", "Tanggal & jam kedaluwarsa", "N", 10, 10, true, { tanggal: { hari00: false } });
def("7006", "Tanggal pembekuan pertama", "N", 6, 6, true, { tanggal: { hari00: false } });
def("7040", "UIC + ekstensi", "X", 4, 4, true, { awalanAngka: 1 });
def("7241", "Jenis media AIDC", "N", 2, 2, true);
def("7250", "Tanggal lahir", "N", 8, 8, true);
def("7251", "Tanggal & jam lahir", "N", 12, 12, true);
def("7252", "Jenis kelamin biologis", "N", 1, 1, true);
def("7258", "Urutan kelahiran", "X", 3, 3, true);
def("8001", "Produk gulungan", "N", 14, 14, true);
def("8005", "Harga per satuan ukur", "N", 6, 6, true);
def("8006", "ITIP", "N", 18, 18, true, { cekDigit: 14 });
def("8017", "GSRN penyedia layanan", "N", 18, 18, true, { cekDigit: 18 });
def("8018", "GSRN penerima layanan", "N", 18, 18, true, { cekDigit: 18 });
def("8026", "ITIP isi kemasan", "N", 18, 18, true, { cekDigit: 14 });
def("8111", "Poin kupon", "N", 4, 4, true);
for (let n = 0; n <= 9; n++) {
  def(`394${n}`, "Persen diskon kupon", "N", 4, 4, true);
  def(`395${n}`, "Harga per satuan", "N", 6, 6, true);
}

// Panjang variabel (wajib diakhiri FNC1/GS bila bukan elemen terakhir).
def("10", "Batch / lot", "X", 1, 20, false);
def("21", "Nomor seri", "X", 1, 20, false);
def("22", "Varian konsumen", "X", 1, 20, false);
def("235", "Nomor seri pihak ketiga", "X", 1, 28, false);
def("240", "Identifikasi produk tambahan", "X", 1, 30, false);
def("241", "Nomor komponen pelanggan", "X", 1, 30, false);
def("242", "Varian made-to-order", "N", 1, 6, false);
def("243", "Kode komponen kemasan", "X", 1, 20, false);
def("250", "Nomor seri sekunder", "X", 1, 30, false);
def("251", "Referensi entitas sumber", "X", 1, 30, false);
def("253", "GDTI", "X", 13, 30, false, { awalanAngka: 13, cekDigit: 13 });
def("254", "Ekstensi GLN", "X", 1, 20, false);
def("255", "GCN", "N", 13, 25, false, { cekDigit: 13 });
def("30", "Jumlah variabel", "N", 1, 8, false);
def("37", "Jumlah unit dagang", "N", 1, 8, false);
for (let n = 0; n <= 9; n++) {
  def(`390${n}`, "Jumlah tagihan (mata uang lokal)", "N", 1, 15, false);
  def(`391${n}`, "Jumlah tagihan (ISO 4217)", "N", 4, 18, false);
  def(`392${n}`, "Harga (mata uang lokal)", "N", 1, 15, false);
  def(`393${n}`, "Harga (ISO 4217)", "N", 4, 18, false);
}
def("400", "Nomor pesanan pelanggan", "X", 1, 30, false);
def("401", "GINC", "X", 1, 30, false);
def("403", "Kode rute", "X", 1, 30, false);
def("420", "Kode pos tujuan", "X", 1, 20, false);
def("421", "Kode pos tujuan (ISO)", "X", 4, 12, false, { awalanAngka: 3 });
def("423", "Negara pemrosesan awal (daftar)", "N", 4, 15, false);
def("425", "Negara pembongkaran", "N", 4, 15, false);
def("427", "Subdivisi negara asal", "X", 1, 3, false);
def("7002", "Klasifikasi daging NATO", "X", 1, 30, false);
def("7004", "Potensi aktif", "N", 1, 4, false);
def("7005", "Area tangkapan", "X", 1, 12, false);
def("7007", "Tanggal panen", "N", 6, 12, false);
def("7008", "Spesies perikanan", "X", 1, 3, false);
def("7009", "Jenis alat tangkap", "X", 1, 10, false);
def("7010", "Metode produksi", "X", 1, 2, false);
def("7011", "Tanggal uji/pemeriksaan", "N", 6, 10, false);
def("7020", "Nomor lot rekondisi", "X", 1, 20, false);
def("7021", "Status fungsional", "X", 1, 20, false);
def("7022", "Status revisi", "X", 1, 20, false);
def("7023", "GIAI rakitan", "X", 1, 30, false);
for (let n = 0; n <= 9; n++) def(`703${n}`, "Nomor izin pemroses", "X", 4, 30, false, { awalanAngka: 3 });
for (let n = 0; n <= 6; n++) def(`71${n}`, "Nomor nasional pembayaran kesehatan (NHRN)", "X", 1, 20, false);
for (let n = 0; n <= 9; n++) def(`723${n}`, "Nomor sertifikasi", "X", 3, 30, false);
def("7240", "Identifikasi protokol", "X", 1, 20, false);
def("7242", "Nomor episode perawatan", "X", 1, 25, false);
def("7253", "Nama keluarga", "X", 1, 40, false);
def("7254", "Nama depan", "X", 1, 40, false);
def("7255", "Sufiks nama", "X", 1, 10, false);
def("7256", "Nama lengkap", "X", 1, 90, false);
def("7257", "Alamat", "X", 1, 70, false);
def("7259", "Nama ibu/ayah bayi", "X", 1, 40, false);
def("8002", "Nomor seri ponsel", "X", 1, 20, false);
def("8003", "GRAI", "X", 14, 30, false, { awalanAngka: 14, cekDigit: 14 });
def("8004", "GIAI", "X", 1, 30, false);
def("8007", "IBAN", "X", 1, 34, false);
def("8008", "Tanggal & jam produksi", "N", 8, 12, false);
def("8009", "Indikator sensor optik", "X", 1, 50, false);
def("8010", "CPID", "Y", 1, 30, false);
def("8011", "Nomor seri CPID", "N", 1, 12, false);
def("8012", "Versi perangkat lunak", "X", 1, 20, false);
def("8013", "GMN (nomor model)", "X", 1, 25, false);
def("8019", "SRIN", "N", 1, 10, false);
def("8020", "Nomor referensi tagihan", "X", 1, 25, false);
def("8030", "Tanda tangan digital", "Z", 1, 90, false);
def("8110", "Kode kupon (Amerika Utara)", "X", 1, 70, false);
def("8112", "Kode kupon digital", "X", 1, 70, false);
def("8200", "URL kemasan diperluas", "X", 1, 70, false);
def("90", "Informasi internal", "X", 1, 30, false);
for (let n = 91; n <= 99; n++) def(String(n), "Informasi internal perusahaan", "X", 1, 90, false);

const PETA_AI = new Map(TABEL.map((d) => [d.ai, d]));

/** Definisi AI (null = tidak dikenal). */
export function definisiAi(ai: string): DefinisiAi | null {
  return PETA_AI.get(ai) ?? null;
}

/** Cari AI di posisi `pos` (2–4 digit; skema AI GS1 bebas-awalan sehingga kecocokan pertama unik). */
function cocokAi(s: string, pos: number): string | null {
  for (let n = 2; n <= 4; n++) {
    const kandidat = s.slice(pos, pos + n);
    if (kandidat.length === n && /^\d+$/.test(kandidat) && PETA_AI.has(kandidat)) return kandidat;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Digit cek, GTIN, tanggal
// ---------------------------------------------------------------------------

/** Digit cek mod-10 GS1 untuk deretan angka TANPA digit cek (bobot 3,1,3,… dari kanan). */
export function hitungCekDigitGs1(tanpaCek: string): number {
  let jumlah = 0;
  for (let i = 0; i < tanpaCek.length; i++) {
    const d = Number(tanpaCek[tanpaCek.length - 1 - i]);
    jumlah += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (jumlah % 10)) % 10;
}

/** Apakah deretan angka (termasuk digit cek di akhir) valid menurut mod-10 GS1? */
export function validCekDigitGs1(s: string): boolean {
  if (!/^\d{2,}$/.test(s)) return false;
  return hitungCekDigitGs1(s.slice(0, -1)) === Number(s[s.length - 1]);
}

/** Galat GTIN (null = valid). Menerima 8/12/13/14 digit (spasi & tanda hubung diabaikan). */
export function cekGtin(v: unknown): string | null {
  const s = String(v ?? "").replace(/[\s-]/g, "");
  if (!/^\d+$/.test(s)) return "GTIN hanya berisi angka";
  if (![8, 12, 13, 14].includes(s.length)) return "GTIN harus 8, 12, 13, atau 14 digit (EAN-8, UPC-A, EAN-13, GTIN-14)";
  if (!validCekDigitGs1(s)) return "Digit cek GTIN salah — periksa kembali angka barcode";
  if (/^0+$/.test(s)) return "GTIN tidak valid";
  return null;
}

/** GTIN-8/12/13/14 → GTIN-14 (nol di depan). Tidak valid → null. */
export function normalGtin(v: unknown): string | null {
  if (cekGtin(v) !== null) return null;
  return String(v ?? "").replace(/[\s-]/g, "").padStart(14, "0");
}

/**
 * Tahun penuh dari YY menurut GS1 General Specifications §7.12: selisih YY − YY tahun berjalan
 * 51…99 → abad lalu; −99…−50 → abad berikutnya; selain itu abad berjalan.
 */
export function tahunGs1(yy: number, tahunSekarang: number): number {
  const abad = Math.floor(tahunSekarang / 100) * 100;
  const selisih = yy - (tahunSekarang % 100);
  if (selisih >= 51) return abad - 100 + yy;
  if (selisih <= -50) return abad + 100 + yy;
  return abad + yy;
}

const hariDalamBulan = (tahun: number, bulan: number) => new Date(Date.UTC(tahun, bulan, 0)).getUTCDate();

/**
 * YYMMDD → "YYYY-MM-DD". `hari00` = DD "00" berarti hari terakhir bulan itu (AI 11–17).
 * Tanggal tidak ada di kalender → null.
 */
export function tanggalGs1(yymmdd: string, tahunSekarang: number, hari00 = true): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return null;
  const tahun = tahunGs1(yy, tahunSekarang);
  const maksHari = hariDalamBulan(tahun, mm);
  if (dd === 0) {
    if (!hari00) return null;
    dd = maksHari;
  }
  if (dd > maksHari) return null;
  return `${tahun}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/** Sudah kedaluwarsa pada `tanggal` (YYYY-MM-DD)? Tanggal kedaluwarsa itu sendiri masih boleh dipakai. */
export function sudahKedaluwarsa(kedaluwarsa: string | null | undefined, tanggal: string): boolean {
  return Boolean(kedaluwarsa) && String(kedaluwarsa).slice(0, 10) < tanggal.slice(0, 10);
}

// ---------------------------------------------------------------------------
// Hasil urai
// ---------------------------------------------------------------------------

export type JenisKodeGs1 = "GS1" | "GTIN" | "DIGITAL_LINK" | "BUKAN_GS1" | "KOSONG";
export type KodeGalatGs1 = "BUKAN_GS1" | "HIBC" | "AI_TIDAK_DIKENAL" | "PANJANG" | "FORMAT" | "CEK_DIGIT" | "TANGGAL" | "AI_GANDA" | "KOSONG";
export type GalatGs1 = { kode: KodeGalatGs1; pesan: string; ai?: string };
export type ElemenGs1 = { ai: string; judul: string; nilai: string };

export type HasilGs1 = {
  jenis: JenisKodeGs1;
  /** Bentuk dikenali sebagai GS1 (element string, GTIN polos, atau Digital Link). */
  gs1: boolean;
  /** gs1 && tanpa galat. */
  valid: boolean;
  /** Identifier simbologi yang dikirim scanner (mis. "]d2"), bila ada. */
  simbologi: string | null;
  gtin: string | null;
  batch: string | null;
  /** YYYY-MM-DD dari AI (17) (atau tanggal dari 7003). */
  kedaluwarsa: string | null;
  serial: string | null;
  /** YYYY-MM-DD dari AI (11). */
  tgl_produksi: string | null;
  /** Nilai mentah per AI, mis. { "01": "0950…", "17": "261231" }. */
  ai: Record<string, string>;
  elemen: ElemenGs1[];
  /** Masukan asli. */
  mentah: string;
  /** Data tanpa identifier simbologi & spasi tepi — dipakai sebagai kode internal bila bukan GS1. */
  kode: string;
  galat: GalatGs1[];
  peringatan: string[];
};

export type OpsiUraiGs1 = { tahunSekarang?: number };

/** Panjang maksimum masukan yang diproses (DataMatrix GS1 praktis jauh di bawah ini). */
export const MAKS_PANJANG_GS1 = 512;

/** Karakter/urutan pengganti GS yang aman (di luar set karakter 82 GS1). */
const PENGGANTI_GS = /\{GS\}|␝|[~^|]/g;
const GS = "\u001d";
/** Set karakter 82 GS1 (§7.11). */
const RE_X = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]*$/;
/** Set karakter 39 (AI 8010). */
const RE_Y = /^[#\-/0-9A-Z]*$/;
/** Set karakter 64 (AI 8030, base64url). */
const RE_Z = /^[A-Za-z0-9\-_=]*$/;

const PK_DIGITAL_LINK = new Set(["00", "01", "253", "255", "401", "402", "414", "417", "8003", "8004", "8006", "8010", "8013", "8017", "8018"]);
const ALIAS_DIGITAL_LINK: Record<string, string> = { gtin: "01", cpv: "22", lot: "10", ser: "21", exp: "17", sscc: "00", gln: "414" };

type Konteks = { hasil: HasilGs1; tahun: number; isoTanggal: Record<string, string> };

function hasilAwal(mentah: string, kode: string, jenis: JenisKodeGs1, simbologi: string | null): HasilGs1 {
  return { jenis, gs1: false, valid: false, simbologi, gtin: null, batch: null, kedaluwarsa: null, serial: null, tgl_produksi: null, ai: {}, elemen: [], mentah, kode, galat: [], peringatan: [] };
}

function galat(k: Konteks | HasilGs1, kode: KodeGalatGs1, pesan: string, ai?: string) {
  const h = "hasil" in k ? k.hasil : k;
  h.galat.push(ai ? { kode, pesan, ai } : { kode, pesan });
}

/** Validasi & simpan satu elemen. Mengembalikan false bila elemen ditolak. */
function tambahElemen(k: Konteks, ai: string, data: string): boolean {
  const d = PETA_AI.get(ai);
  if (!d) {
    galat(k, "AI_TIDAK_DIKENAL", `AI (${ai}) tidak dikenal`, ai);
    return false;
  }
  const label = `AI (${ai}) ${d.judul}`;
  if (d.tetap && data.length !== d.maks) {
    galat(k, "PANJANG", `${label} harus ${d.maks} karakter (terbaca ${data.length})`, ai);
    return false;
  }
  if (!d.tetap && data.length > d.maks) {
    galat(k, "PANJANG", `${label} melebihi batas ${d.maks} karakter (terbaca ${data.length}) — kemungkinan pemisah FNC1/GS hilang`, ai);
    return false;
  }
  if (data.length < d.min) {
    galat(k, "PANJANG", data.length ? `${label} minimal ${d.min} karakter` : `${label} kosong`, ai);
    return false;
  }
  const awal = d.awalanAngka ?? 0;
  const setOk =
    d.format === "N" ? /^\d+$/.test(data) : d.format === "Y" ? RE_Y.test(data) : d.format === "Z" ? RE_Z.test(data) : RE_X.test(data) && /^\d*$/.test(data.slice(0, awal));
  if (!setOk) {
    galat(k, "FORMAT", d.format === "N" ? `${label} harus berupa angka` : `${label} memuat karakter yang tidak diizinkan GS1`, ai);
    return false;
  }
  if (d.cekDigit && !validCekDigitGs1(data.slice(0, d.cekDigit))) {
    galat(k, "CEK_DIGIT", `${label}: digit cek salah`, ai);
    return false;
  }
  if (d.tanggal) {
    const iso = tanggalGs1(data.slice(0, 6), k.tahun, d.tanggal.hari00);
    const jamOk = ai !== "7003" || (/^([01]\d|2[0-3])[0-5]\d$/.test(data.slice(6, 10)));
    if (!iso || !jamOk) {
      galat(k, "TANGGAL", `${label}: tanggal "${data}" tidak valid`, ai);
      return false;
    }
    k.isoTanggal[ai] = iso;
  }
  const lama = k.hasil.ai[ai];
  if (lama !== undefined) {
    if (lama !== data) galat(k, "AI_GANDA", `${label} muncul dua kali dengan nilai berbeda`, ai);
    return lama === data;
  }
  k.hasil.ai[ai] = data;
  k.hasil.elemen.push({ ai, judul: d.judul, nilai: data });
  return true;
}

/** Urai element string mentah (tanpa identifier simbologi; pemisah sudah dinormalkan ke GS). */
function uraiMentah(k: Konteks, s: string) {
  let pos = 0;
  let adaPemisah = false;
  let terakhirVariabel: { ai: string; data: string } | null = null;
  while (pos < s.length) {
    if (s[pos] === GS) {
      adaPemisah = true;
      pos++;
      continue;
    }
    const ai = cocokAi(s, pos);
    if (!ai) {
      galat(k, "AI_TIDAK_DIKENAL", `AI tidak dikenal pada posisi ${pos + 1} ("${s.slice(pos, pos + 4)}…") — penguraian dihentikan`);
      return;
    }
    const d = PETA_AI.get(ai)!;
    pos += ai.length;
    if (d.tetap) {
      const data = s.slice(pos, pos + d.maks);
      pos += d.maks;
      tambahElemen(k, ai, data);
      terakhirVariabel = null;
    } else {
      const akhir = s.indexOf(GS, pos);
      const data = s.slice(pos, akhir < 0 ? s.length : akhir);
      pos += data.length;
      tambahElemen(k, ai, data);
      terakhirVariabel = { ai, data };
    }
  }
  // Heuristik pemisah hilang: data variabel terakhir memuat pola AI tanggal (11/17 + YYMMDD valid).
  if (!adaPemisah && terakhirVariabel) {
    const m = /(?:11|17)(\d{6})/.exec(terakhirVariabel.data.slice(1));
    if (m && tanggalGs1(m[1], k.tahun)) {
      k.hasil.peringatan.push(`Isi AI (${terakhirVariabel.ai}) "${terakhirVariabel.data}" tampak memuat AI lain — scanner mungkin tidak mengirim pemisah FNC1/GS. Periksa pengaturan scanner.`);
    }
  }
}

/** Urai bentuk HRI "(01)…(17)…". */
function uraiKurung(k: Konteks, s: string) {
  // Setiap "(2–4 digit)" dianggap pembatas AI: AI tak dikenal dilaporkan jelas, bukan diam-diam
  // tergabung ke data elemen sebelumnya (kurung angka di dalam lot/seri praktis tidak dipakai).
  const re = /\((\d{2,4})\)/g;
  const tanda: { ai: string; mulai: number; akhir: number }[] = [];
  for (let m = re.exec(s); m; m = re.exec(s)) tanda.push({ ai: m[1], mulai: m.index, akhir: m.index + m[0].length });
  if (tanda.length && tanda[0].mulai > 0 && s.slice(0, tanda[0].mulai).trim()) galat(k, "FORMAT", "Ada teks sebelum AI pertama");
  tanda.forEach((t, i) => {
    const data = s.slice(t.akhir, i + 1 < tanda.length ? tanda[i + 1].mulai : s.length).replace(/\u001d/g, "").trim();
    tambahElemen(k, t.ai, data);
  });
}

/** Urai GS1 Digital Link URI. */
function uraiDigitalLink(k: Konteks, s: string) {
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    galat(k, "FORMAT", "URL GS1 Digital Link tidak valid");
    return;
  }
  let seg: string[];
  try {
    seg = url.pathname.split("/").filter(Boolean).map((x) => decodeURIComponent(x));
  } catch {
    galat(k, "FORMAT", "URL GS1 Digital Link tidak valid (encoding)");
    return;
  }
  const kunci = (x: string) => ALIAS_DIGITAL_LINK[x] ?? x;
  const mulai = seg.findIndex((x) => PK_DIGITAL_LINK.has(kunci(x)));
  if (mulai < 0) {
    galat(k, "BUKAN_GS1", "URL tidak memuat kunci utama GS1 Digital Link (mis. /01/<GTIN>)");
    return;
  }
  for (let i = mulai; i < seg.length; i += 2) {
    const ai = kunci(seg[i]);
    let nilai = seg[i + 1] ?? "";
    // Digital Link mengizinkan GTIN-8/12/13 → dinormalkan ke 14 digit.
    if (ai === "01" && /^\d{8}$|^\d{12,13}$/.test(nilai)) nilai = nilai.padStart(14, "0");
    tambahElemen(k, ai, nilai);
  }
  for (const [kq, v] of url.searchParams) {
    const ai = kunci(kq);
    if (/^\d{2,4}$/.test(ai) && PETA_AI.has(ai)) tambahElemen(k, ai, v);
  }
}

function selesaikan(k: Konteks): HasilGs1 {
  const h = k.hasil;
  h.gs1 = h.jenis === "GS1" || h.jenis === "GTIN" || h.jenis === "DIGITAL_LINK";
  h.gtin = h.ai["01"] ?? null;
  h.batch = h.ai["10"] ?? null;
  h.serial = h.ai["21"] ?? null;
  h.kedaluwarsa = k.isoTanggal["17"] ?? k.isoTanggal["7003"] ?? null;
  h.tgl_produksi = k.isoTanggal["11"] ?? null;
  if (h.gs1 && h.jenis !== "GTIN" && !h.gtin && !h.galat.length && !h.ai["00"]) h.peringatan.push("Kode GS1 tidak memuat GTIN (01)");
  if (h.gs1 && !h.elemen.length && !h.galat.length) galat(h, "KOSONG", "Tidak ada data GS1 yang terbaca");
  h.valid = h.gs1 && h.galat.length === 0;
  return h;
}

/**
 * Urai hasil pindai barcode / teks GS1.
 * @example uraiGs1("]d2010950600013435217261231101AB\u001d21S123").kedaluwarsa // "2026-12-31"
 */
export function uraiGs1(masukan: unknown, opsi: OpsiUraiGs1 = {}): HasilGs1 {
  const mentah = String(masukan ?? "");
  const tahun = opsi.tahunSekarang ?? new Date().getFullYear();
  // Trim hanya spasi/CR/LF/TAB — GS (0x1D) di awal adalah FNC1 yang bermakna.
  let s = mentah.replace(/^[\s]+|[\s]+$/g, "");
  if (!s) {
    const h = hasilAwal(mentah, "", "KOSONG", null);
    galat(h, "KOSONG", "Kode kosong");
    return h;
  }
  if (s.length > MAKS_PANJANG_GS1) {
    const h = hasilAwal(mentah, s.slice(0, MAKS_PANJANG_GS1), "BUKAN_GS1", null);
    galat(h, "PANJANG", `Kode terlalu panjang (maks ${MAKS_PANJANG_GS1} karakter)`);
    return h;
  }
  const konteks = (jenis: JenisKodeGs1, simb: string | null, kode: string): Konteks => ({ hasil: hasilAwal(mentah, kode, jenis, simb), tahun, isoTanggal: {} });

  // 1. GS1 Digital Link.
  if (/^https?:\/\//i.test(s)) {
    const k = konteks("DIGITAL_LINK", null, s);
    uraiDigitalLink(k, s);
    // URL biasa (bukan Digital Link) → kode internal, bukan galat GS1.
    if (k.hasil.galat.some((g) => g.kode === "BUKAN_GS1")) k.hasil.jenis = "BUKAN_GS1";
    return selesaikan(k);
  }
  // 2. HRI ber-kurung.
  if (/^\(\d{2,4}\)/.test(s)) {
    const k = konteks("GS1", null, s);
    uraiKurung(k, s.replace(PENGGANTI_GS, ""));
    return selesaikan(k);
  }
  // 3. Identifier simbologi.
  let simbologi: string | null = null;
  const sid = /^\][A-Za-z][0-9A-Za-z]/.exec(s);
  let modus: "GS1" | "GTIN" | "AUTO" | "BUKAN" = "AUTO";
  if (sid) {
    simbologi = sid[0];
    s = s.slice(3);
    if (["]d2", "]C1", "]Q3", "]e0", "]J1"].includes(simbologi)) modus = "GS1";
    else if (["]E0", "]E3", "]E4", "]I1"].includes(simbologi)) modus = "GTIN";
    else modus = "BUKAN";
  }
  if (modus === "BUKAN") {
    const h = hasilAwal(mentah, s, "BUKAN_GS1", simbologi);
    galat(h, "BUKAN_GS1", `Simbologi ${simbologi} bukan GS1 — diperlakukan sebagai kode internal`);
    return h;
  }
  const normal = s.replace(PENGGANTI_GS, GS);
  if (modus === "AUTO") {
    if (/^\d+$/.test(s) && [8, 12, 13, 14].includes(s.length)) modus = "GTIN";
    else if (normal.startsWith(GS)) modus = "GS1";
    else if (/^01\d{14}/.test(s) && validCekDigitGs1(s.slice(2, 16)) && (s.length === 16 || normal[16] === GS || cocokAi(s, 16) !== null)) modus = "GS1";
  }
  if (modus === "GTIN") {
    const k = konteks("GTIN", simbologi, s);
    const pesan = cekGtin(s);
    if (pesan) galat(k, /digit cek/i.test(pesan) ? "CEK_DIGIT" : "FORMAT", pesan, "01");
    else tambahElemen(k, "01", s.padStart(14, "0"));
    return selesaikan(k);
  }
  if (modus === "GS1") {
    const k = konteks("GS1", simbologi, normal.replace(/^\u001d+/, ""));
    uraiMentah(k, normal);
    return selesaikan(k);
  }
  const h = hasilAwal(mentah, s, "BUKAN_GS1", simbologi);
  if (s.startsWith("+")) galat(h, "HIBC", "Format HIBC (Health Industry Bar Code) belum didukung — pindai barcode GS1 pada kemasan, atau ketik data manual");
  else galat(h, "BUKAN_GS1", "Bukan kode GS1 — diperlakukan sebagai kode internal");
  return h;
}

/** Ringkasan galat untuk pesan pengguna (satu baris). */
export function pesanGalatGs1(h: HasilGs1): string | null {
  return h.galat.length ? h.galat.map((g) => g.pesan).join("; ") : null;
}
