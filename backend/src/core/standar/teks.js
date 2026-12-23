// BERKAS HASIL SINKRON dari frontend/src/lib/standar/teks.ts — JANGAN DIEDIT LANGSUNG.
// Ubah sumbernya lalu jalankan: node scripts/sinkron-standar.mjs
/**
 * STANDAR TEKS: spasi, nama orang, gelar, batas panjang teks bebas, email.
 *
 *  - Nama pasien ditulis SESUAI IDENTITAS resmi (KTP/KK/akta/paspor — KMK 1423/2022),
 *    huruf kapital, spasi tunggal, TANPA gelar. Bayi baru lahir: "BY NY <NAMA IBU>".
 *  - Nama tenaga kesehatan/pegawai disimpan tanpa gelar; gelar depan & belakang
 *    di kolom terpisah (contoh: "dr." + "SITI RAHMAWATI" + "Sp.PD").
 *  - Teks diubah ke Unicode NFC, karakter kontrol dibuang, spasi berlebih dirapikan.
 *  - Email: sintaks praktis RFC 5322 dengan batas panjang RFC 5321 (lokal ≤ 64, total ≤ 254);
 *    domain dijadikan huruf kecil (bagian lokal dibiarkan — secara standar peka huruf).
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */
/** Batas panjang teks bebas (karakter) — selaras dengan kolom database. */
export const BATAS_TEKS = {
    nama: 150,
    nama_singkat: 60,
    tempat_lahir: 80,
    alamat: 255,
    keterangan: 255,
    alergi: 255,
    catatan: 2000,
    catatan_klinis: 10000,
    email: 254,
    telepon: 20,
};
/** Rapikan teks: NFC, buang karakter kontrol, spasi tunggal, trim. */
export function normalSpasi(v) {
    if (v === null || v === undefined)
        return "";
    return String(v)
        .normalize("NFC")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‍﻿]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}
/** Rapikan teks multi-baris (catatan): pertahankan baris baru, rapikan sisanya. */
export function normalTeksPanjang(v) {
    if (v === null || v === undefined)
        return "";
    return String(v)
        .normalize("NFC")
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‍﻿]/g, "")
        .replace(/[ \t]+/g, " ")
        .replace(/ *\n */g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}
/**
 * Karakter yang boleh ada pada nama orang: huruf (semua aksara), spasi, titik, koma, apostrof,
 * tanda hubung. Angka, kurung & garis miring DIIZINKAN (longgar) untuk penamaan sementara
 * yang lazim di RS: "MR X 2" (IGD tanpa identitas), "BY NY SITI (KEMBAR 2)". Wajib ada huruf.
 */
const POLA_NAMA = /^[\p{L}\p{M}\d][\p{L}\p{M}\d .,'’()/-]*$/u;
/**
 * Normalisasi nama orang: spasi tunggal, apostrof seragam, (opsional) huruf kapital.
 * Pasien → kapital = true (sesuai kebiasaan identitas Dukcapil).
 */
export function normalNama(v, kapital = true) {
    // Spasi sebelum titik/koma dibuang; spasi SESUDAH titik tidak ditambah (gelar "Sp.PD", "S.Kep." tetap utuh).
    const s = normalSpasi(v).replace(/[’`]/g, "'").replace(/\s+([.,])/g, "$1").trim();
    return kapital ? s.toLocaleUpperCase("id-ID") : s;
}
/** Validasi nama orang. Mengembalikan pesan galat atau null. */
export function cekNama(v, maks = BATAS_TEKS.nama) {
    const s = normalNama(v, false);
    if (!s)
        return "Nama wajib diisi";
    if (s.length < 2)
        return "Nama minimal 2 huruf";
    if (s.length > maks)
        return `Nama maksimal ${maks} karakter`;
    if (!POLA_NAMA.test(s) || !/\p{L}/u.test(s))
        return "Nama hanya boleh huruf, spasi, titik, koma, apostrof, dan tanda hubung";
    return null;
}
/** Gelar depan yang dikenali (akademik, profesi, keagamaan). */
const GELAR_DEPAN = ["prof", "dr", "drg", "drh", "ir", "apt", "ns", "bd", "hj", "h", "kh", "dra", "drs", "ners"];
/**
 * Pisahkan gelar dari nama: "Prof. dr. Budi Santoso, Sp.PD-KGEH, M.Kes"
 *   → { gelar_depan: "Prof. dr.", nama: "Budi Santoso", gelar_belakang: "Sp.PD-KGEH, M.Kes" }
 */
export function pisahGelar(v) {
    const s = normalSpasi(v);
    const koma = s.indexOf(",");
    let inti = koma >= 0 ? s.slice(0, koma) : s;
    const belakang = koma >= 0 ? s.slice(koma + 1).trim() : "";
    const depan = [];
    for (;;) {
        const m = /^([A-Za-z]+)\.\s*/.exec(inti);
        if (!m || !GELAR_DEPAN.includes(m[1].toLowerCase()))
            break;
        depan.push(`${m[1]}.`);
        inti = inti.slice(m[0].length);
    }
    return { gelar_depan: depan.length ? depan.join(" ") : null, nama: inti.trim(), gelar_belakang: belakang || null };
}
/** Gabungkan nama + gelar untuk tampilan/cetak: "dr. Siti Rahmawati, Sp.PD". */
export function namaBergelar(nama, gelarDepan, gelarBelakang) {
    return `${gelarDepan ? `${gelarDepan} ` : ""}${normalSpasi(nama)}${gelarBelakang ? `, ${gelarBelakang}` : ""}`;
}
/** Normalisasi email: trim; domain huruf kecil. Tidak valid → null. */
export function normalEmail(v) {
    const s = normalSpasi(v);
    if (!validEmail(s))
        return null;
    const at = s.lastIndexOf("@");
    return `${s.slice(0, at)}@${s.slice(at + 1).toLowerCase()}`;
}
/** Email valid (subset praktis RFC 5322 dot-atom + batas RFC 5321). */
export function validEmail(v) {
    if (typeof v !== "string")
        return false;
    const s = v.trim();
    if (s.length > BATAS_TEKS.email)
        return false;
    const at = s.lastIndexOf("@");
    if (at < 1)
        return false;
    const lokal = s.slice(0, at);
    const domain = s.slice(at + 1);
    if (lokal.length > 64 || domain.length > 253)
        return false;
    if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(lokal))
        return false;
    const label = domain.split(".");
    if (label.length < 2)
        return false;
    if (!label.every((l) => /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(l)))
        return false;
    return /^[A-Za-z]{2,63}$/.test(label[label.length - 1]);
}
