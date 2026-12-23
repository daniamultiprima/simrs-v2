/**
 * STANDAR NOMOR IDENTITAS: NIK, No. KK, NPWP, No. kartu BPJS, paspor/KITAS,
 * NIP ASN, STR, SIP, kode PPK BPJS, kode RS.
 *
 * NIK (UU 24/2013 jo. UU 23/2006 Adminduk; PP 37/2007 ps. 37) — 16 digit:
 *   PP KK CC  DD MM YY  NNNN
 *   PP=provinsi, KK=kab/kota, CC=kecamatan tempat pertama kali terdaftar (kode Kemendagri),
 *   DD MM YY = tanggal lahir (perempuan: DD + 40 → 41–71), NNNN = nomor urut (0001–9999).
 *   - Struktur (provinsi, tanggal, urut) DIVALIDASI (galat).
 *   - Kecocokan dengan tanggal lahir & jenis kelamin pasien hanya PERINGATAN, karena data
 *     NIK di lapangan memang ada yang tidak sesuai (salah rekam di Dukcapil).
 *   - Kab/kecamatan dicek ke tabel wilayah sebagai PERINGATAN (pemekaran wilayah membuat
 *     kode lama pada NIK bisa tidak ada lagi di Kepmendagri terbaru).
 *   - KMK 1423/2022: NIK tidak diketahui ditulis 16 angka 9 — di SIMRS cukup DIKOSONGKAN.
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */
import { tanggalAda } from "./waktu";

/** Kode provinsi Kepmendagri 300.2.2-2138/2025 (38 provinsi). */
export const KODE_PROVINSI: Record<string, string> = {
  "11": "Aceh", "12": "Sumatera Utara", "13": "Sumatera Barat", "14": "Riau", "15": "Jambi", "16": "Sumatera Selatan",
  "17": "Bengkulu", "18": "Lampung", "19": "Kepulauan Bangka Belitung", "21": "Kepulauan Riau", "31": "DKI Jakarta",
  "32": "Jawa Barat", "33": "Jawa Tengah", "34": "DI Yogyakarta", "35": "Jawa Timur", "36": "Banten", "51": "Bali",
  "52": "Nusa Tenggara Barat", "53": "Nusa Tenggara Timur", "61": "Kalimantan Barat", "62": "Kalimantan Tengah",
  "63": "Kalimantan Selatan", "64": "Kalimantan Timur", "65": "Kalimantan Utara", "71": "Sulawesi Utara",
  "72": "Sulawesi Tengah", "73": "Sulawesi Selatan", "74": "Sulawesi Tenggara", "75": "Gorontalo", "76": "Sulawesi Barat",
  "81": "Maluku", "82": "Maluku Utara", "91": "Papua", "92": "Papua Barat", "93": "Papua Selatan", "94": "Papua Tengah",
  "95": "Papua Pegunungan", "96": "Papua Barat Daya",
};

/** Hanya digit. */
export const hanyaDigit = (v: unknown) => String(v ?? "").replace(/\D/g, "");

export type InfoNik = {
  valid: boolean;
  pesan: string | null;
  nik: string;
  provinsi: string | null;
  /** Kode wilayah Kemendagri bentuk simpan (tanpa titik): "1271" dan "127104" */
  kabkota: string | null;
  kecamatan: string | null;
  /** Tanggal lahir menurut NIK (abad ditebak: ≤ tahun ini → 20YY, selain itu 19YY). */
  tanggal_lahir: string | null;
  jenis_kelamin: "L" | "P" | null;
};

/** Urai & validasi struktur NIK. */
export function parseNik(v: unknown, tahunIni: number = new Date().getFullYear()): InfoNik {
  const nik = hanyaDigit(v);
  const gagal = (pesan: string): InfoNik => ({ valid: false, pesan, nik, provinsi: null, kabkota: null, kecamatan: null, tanggal_lahir: null, jenis_kelamin: null });
  if (nik.length !== 16) return gagal("NIK harus 16 digit angka");
  if (/^9{16}$/.test(nik)) return gagal("NIK tidak diketahui? Kosongkan saja (jangan diisi 16 angka 9)");
  if (/^(\d)\1{15}$/.test(nik)) return gagal("NIK tidak valid (angka berulang)");
  const pp = nik.slice(0, 2);
  if (!KODE_PROVINSI[pp]) return gagal(`Kode provinsi NIK (${pp}) tidak dikenal`);
  if (nik.slice(2, 4) === "00") return gagal("Kode kabupaten/kota pada NIK tidak valid (00)");
  if (nik.slice(4, 6) === "00") return gagal("Kode kecamatan pada NIK tidak valid (00)");
  let dd = +nik.slice(6, 8);
  const mm = +nik.slice(8, 10);
  const yy = +nik.slice(10, 12);
  const jk: "L" | "P" = dd > 40 ? "P" : "L";
  if (dd > 40) dd -= 40;
  if (mm < 1 || mm > 12) return gagal("Bulan lahir pada NIK (digit 9–10) tidak valid");
  const tahun = 2000 + yy <= tahunIni ? 2000 + yy : 1900 + yy;
  // 29 Februari: cek juga abad lain (tebakan abad bisa keliru).
  if (!tanggalAda(tahun, mm, dd) && !tanggalAda(tahun === 2000 + yy ? 1900 + yy : 2000 + yy, mm, dd)) {
    return gagal("Tanggal lahir pada NIK (digit 7–8) tidak valid");
  }
  if (nik.slice(12) === "0000") return gagal("Nomor urut NIK (4 digit terakhir) tidak boleh 0000");
  const p2 = (n: number) => String(n).padStart(2, "0");
  return {
    valid: true,
    pesan: null,
    nik,
    provinsi: pp,
    kabkota: nik.slice(0, 4),
    kecamatan: nik.slice(0, 6),
    tanggal_lahir: tanggalAda(tahun, mm, dd) ? `${tahun}-${p2(mm)}-${p2(dd)}` : null,
    jenis_kelamin: jk,
  };
}

export function validNik(v: unknown): boolean {
  return parseNik(v).valid;
}

/** Pesan galat struktur NIK, atau null bila valid. */
export function cekNik(v: unknown): string | null {
  return parseNik(v).pesan;
}

/**
 * Bandingkan NIK dengan data pasien → daftar PERINGATAN (bukan galat).
 * Tanggal dibandingkan DD-MM-YY (abad diabaikan).
 */
export function cekNikKonsisten(nik: unknown, data: { tanggal_lahir?: string | null; jenis_kelamin?: string | null }): string[] {
  const info = parseNik(nik);
  if (!info.valid) return [];
  const w: string[] = [];
  const raw = info.nik;
  if (data.jenis_kelamin === "L" || data.jenis_kelamin === "P") {
    if (data.jenis_kelamin !== info.jenis_kelamin) {
      w.push(`Jenis kelamin tidak sesuai NIK (digit 7–8 menunjukkan ${info.jenis_kelamin === "P" ? "perempuan" : "laki-laki"}) — periksa kembali KTP/KK`);
    }
  }
  const t = typeof data.tanggal_lahir === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(data.tanggal_lahir) : null;
  if (t) {
    const dd = +raw.slice(6, 8) > 40 ? +raw.slice(6, 8) - 40 : +raw.slice(6, 8);
    const cocok = dd === +t[3] && raw.slice(8, 10) === t[2] && raw.slice(10, 12) === t[1].slice(2);
    if (!cocok) {
      w.push(`Tanggal lahir tidak sesuai NIK (NIK: ${String(dd).padStart(2, "0")}/${raw.slice(8, 10)}/${raw.slice(10, 12)}) — periksa kembali KTP/KK`);
    }
  }
  return w;
}

/** Nomor Kartu Keluarga: 16 digit, kode provinsi valid, urut ≠ 0000. */
export function cekNoKk(v: unknown): string | null {
  const kk = hanyaDigit(v);
  if (kk.length !== 16) return "No. KK harus 16 digit angka";
  if (/^(\d)\1{15}$/.test(kk)) return "No. KK tidak valid (angka berulang)";
  if (!KODE_PROVINSI[kk.slice(0, 2)]) return `Kode provinsi No. KK (${kk.slice(0, 2)}) tidak dikenal`;
  if (kk.slice(12) === "0000") return "Nomor urut No. KK tidak boleh 0000";
  return null;
}
export const validNoKk = (v: unknown) => cekNoKk(v) === null;

// ---------------------------------------------------------------------------
// NPWP — PMK 112/PMK.03/2022 jo. PMK 136/2023 (berlaku penuh 1 Juli 2024; Coretax PMK 81/2024)
//   - Orang pribadi penduduk: NIK = NPWP (16 digit).
//   - Lainnya (badan, WNA, instansi): NPWP 16 digit = "0" + NPWP 15 digit lama.
//   - NITKU (22 digit) = NPWP 16 + 6 digit nomor tempat kegiatan usaha.
// ---------------------------------------------------------------------------

/** Normalisasi NPWP ke 16 digit. 15 digit lama → diberi awalan "0". Tidak valid → null. */
export function normalNpwp(v: unknown): string | null {
  const d = hanyaDigit(v);
  if (d.length === 15) return /^0{15}$/.test(d) ? null : `0${d}`;
  if (d.length !== 16 || /^0{16}$/.test(d)) return null;
  // 16 digit yang tidak diawali 0 adalah NIK → wajib struktur NIK valid.
  if (!d.startsWith("0") && !validNik(d)) return null;
  return d;
}

export function cekNpwp(v: unknown): string | null {
  const d = hanyaDigit(v);
  if (d.length !== 15 && d.length !== 16) return "NPWP harus 16 digit (atau 15 digit format lama)";
  if (normalNpwp(d) === null) return d.length === 16 && !d.startsWith("0") ? "NPWP 16 digit orang pribadi = NIK — NIK tidak valid" : "NPWP tidak valid";
  return null;
}
export const validNpwp = (v: unknown) => cekNpwp(v) === null;

/** Tampilan NPWP 16 digit: "0123 4567 8901 2345". */
export function formatNpwp(v: unknown): string {
  const n = normalNpwp(v);
  return n ? n.replace(/(\d{4})(?=\d)/g, "$1 ") : String(v ?? "");
}

/** NITKU: 22 digit = NPWP 16 + 6 digit. */
export function validNitku(v: unknown): boolean {
  const d = hanyaDigit(v);
  return d.length === 22 && normalNpwp(d.slice(0, 16)) !== null;
}

// ---------------------------------------------------------------------------
// BPJS Kesehatan, paspor/KITAS
// ---------------------------------------------------------------------------

/** No. kartu JKN-KIS: 13 digit. */
export function cekNoBpjs(v: unknown): string | null {
  const d = hanyaDigit(v);
  // 16 digit = NIK (peserta JKN boleh dilayani dengan NIK): kolom ini menyimpan No. kartu, NIK diisi di kolom NIK
  // atau dipakai di Cek Kepesertaan untuk mengambil No. kartu dari BPJS.
  if (d.length === 16) return "16 digit adalah NIK — isi di kolom NIK, atau pakai Cek Kepesertaan untuk mengambil No. kartu (13 digit)";
  if (d.length !== 13) return "No. kartu BPJS harus 13 digit angka";
  if (/^0{13}$/.test(d)) return "No. kartu BPJS tidak valid";
  return null;
}
export const validNoBpjs = (v: unknown) => cekNoBpjs(v) === null;

/** Kode PPK/faskes BPJS: 8 karakter, mis. "0301R001" (4 digit wilayah + huruf jenis + 3 digit). */
export function validKodePpk(v: unknown): boolean {
  return /^\d{4}[A-Z]\d{3}$/.test(String(v ?? "").trim().toUpperCase());
}

/** Paspor / KITAS / KITAP: huruf besar & angka, 5–20 karakter (spasi & tanda hubung dibuang). */
export function normalNoIdentitasLain(v: unknown): string {
  return String(v ?? "").toUpperCase().replace(/[\s-]/g, "");
}
export function validNoIdentitasLain(v: unknown): boolean {
  return /^[A-Z0-9]{4,30}$/.test(normalNoIdentitasLain(v));
}

// ---------------------------------------------------------------------------
// Kepegawaian & tenaga kesehatan
// ---------------------------------------------------------------------------

export type InfoNip = { valid: boolean; pesan: string | null; tanggal_lahir: string | null; tmt: string | null; jenis_kelamin: "L" | "P" | null };

/**
 * NIP ASN (Perka BKN 22/2007) — 18 digit:
 *   YYYYMMDD lahir + YYYYMM TMT CPNS + 1 jenis kelamin (1 L, 2 P) + 3 nomor urut.
 */
export function parseNip(v: unknown): InfoNip {
  const d = hanyaDigit(v);
  const gagal = (pesan: string): InfoNip => ({ valid: false, pesan, tanggal_lahir: null, tmt: null, jenis_kelamin: null });
  if (d.length !== 18) return gagal("NIP ASN harus 18 digit");
  const [th, bl, hr] = [+d.slice(0, 4), +d.slice(4, 6), +d.slice(6, 8)];
  if (!tanggalAda(th, bl, hr) || th < 1900) return gagal("Tanggal lahir pada NIP (digit 1–8) tidak valid");
  const [tt, tb] = [+d.slice(8, 12), +d.slice(12, 14)];
  if (tb < 1 || tb > 12 || tt < th + 14) return gagal("TMT pada NIP (digit 9–14) tidak valid");
  const jk = d[14];
  if (jk !== "1" && jk !== "2") return gagal("Kode jenis kelamin pada NIP (digit 15) harus 1 atau 2");
  if (d.slice(15) === "000") return gagal("Nomor urut NIP tidak boleh 000");
  return { valid: true, pesan: null, tanggal_lahir: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, tmt: `${d.slice(8, 12)}-${d.slice(12, 14)}`, jenis_kelamin: jk === "1" ? "L" : "P" };
}
export const validNip = (v: unknown) => parseNip(v).valid;

/** Tampilan NIP: "19800101 200501 1 001". */
export function formatNip(v: unknown): string {
  const d = hanyaDigit(v);
  return d.length === 18 ? `${d.slice(0, 8)} ${d.slice(8, 14)} ${d.slice(14, 15)} ${d.slice(15)}` : String(v ?? "");
}

/**
 * Nomor dokumen izin (STR, SIP, SIK, SIPA, no. izin PBF, dsb.).
 * Format nomor TIDAK seragam secara nasional (STR seumur hidup dari Konsil/KKI sesuai
 * UU 17/2023; SIP oleh Pemda/DPMPTSP, berlaku 5 tahun, per tempat praktik — PP 28/2024),
 * sehingga hanya dicek karakter & panjang. Spasi dirapikan, huruf dibesarkan.
 */
export function normalNoDokumen(v: unknown): string {
  return String(v ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toUpperCase();
}
export function validNoDokumen(v: unknown, min = 5, maks = 80): boolean {
  const s = normalNoDokumen(v);
  return s.length >= min && s.length <= maks && /^[A-Z0-9][A-Z0-9 ./\-()]*$/.test(s) && /\d/.test(s);
}

/**
 * Kode RS/fasyankes Kemenkes:
 *  - 7 digit  : kode RS lama (SIRS/RS Online, KMK 844/2006): prov 2 + kab 2 + urut 3.
 *  - 10 digit : kode sarana nasional / SATUSEHAT (KMK HK.01.07/MENKES/2/2025).
 *  - 11 digit : kode KMK 223/2022 (sudah dicabut; diterima untuk data lama).
 */
export function validKodeRs(v: unknown): boolean {
  return /^(\d{7}|\d{10}|\d{11})$/.test(String(v ?? "").trim());
}
