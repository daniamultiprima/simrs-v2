/**
 * SKEMA ZOD STANDAR DATA (khusus backend) — dibangun di atas aturan bersama
 * src/core/standar/*.js (hasil sinkron dari frontend/src/lib/standar).
 *
 * Pemakaian:
 *   import { zs } from '../../core/standar/skema.js';
 *   z.object({ no_hp: zs.telepon(), nik: zs.nik(), rt: zs.rtRw(), tarif: zs.rupiah() })
 *
 * Aturan umum:
 *  - Semua builder OPSIONAL secara bawaan: '' / spasi → null, field tidak dikirim → tidak disentuh
 *    (aman untuk PATCH via partialUpdate). `{ wajib: true }` → wajib diisi.
 *  - Nilai DINORMALISASI ke bentuk simpan standar (E.164, RT "005", NPWP 16 digit, ISO 8601, …),
 *    sehingga data dari form, impor Excel, maupun integrasi tersimpan seragam.
 *  - Pesan galat berbahasa Indonesia & spesifik (mis. "Bulan lahir pada NIK tidak valid").
 */
import { z } from 'zod';
import {
  cekTelepon, cekNik, cekNoKk, cekNpwp, normalNpwp, cekNoBpjs, validEmail, normalEmail, normalRtRw, normalKodePos,
  normalKodeWilayah, levelWilayah, normalTanggal, cekTanggalLahir, normalWaktu, parseRupiah, normalRupiah, UANG_MAKS,
  normalNama, cekNama, normalSpasi, normalTeksPanjang, normalNoDokumen, validNoDokumen, normalNoIdentitasLain,
  validNoIdentitasLain, normalIcd10, normalIcd9cm, validLoinc, validSnomed, validKfa, validAtc, cariNegara, validKodePpk,
  validKodeRs, hanyaDigit, parseNip, ZONA_WAKTU_RS,
} from './index.js';

const zona = () => process.env.TZ || ZONA_WAKTU_RS;
const kosong = (v) => v === null || (typeof v === 'string' && v.trim() === '');

/**
 * Bangun skema standar dari fungsi cek (→ pesan galat | null) & normal (→ nilai simpan).
 * @param {(v:any)=>string|null} cek
 * @param {(v:any)=>any} normal
 * @param {{ wajib?: boolean, pesanWajib?: string }} [opsi]
 */
export function standar(cek, normal, { wajib = false, pesanWajib = 'Wajib diisi' } = {}) {
  const inti = z
    .union([z.string(), z.number()], { error: (iss) => (iss.input === null || iss.input === undefined ? pesanWajib : 'Format tidak valid') })
    .transform((v, ctx) => {
      const pesan = cek(v);
      if (pesan) {
        ctx.addIssue({ code: 'custom', message: pesan });
        return z.NEVER;
      }
      return normal(v);
    });
  return z.preprocess((v) => (kosong(v) ? null : v), wajib ? inti : inti.nullable().optional());
}

const pesanAtauNull = (ok, pesan) => (ok ? null : pesan);

export const zs = {
  /** Telepon apa pun (seluler/tetap/luar negeri) → E.164 "+6281234567890". */
  telepon: (o) => standar((v) => { const h = cekTelepon(v); return h.ok ? null : h.pesan; }, (v) => cekTelepon(v).e164, o),
  /** Khusus nomor seluler Indonesia (WA/SMS) → E.164. */
  seluler: (o) =>
    standar((v) => { const h = cekTelepon(v); return !h.ok ? h.pesan : h.jenis !== 'SELULER' ? 'Harus nomor HP (seluler), contoh 0812-3456-7890' : null; }, (v) => cekTelepon(v).e164, o),
  /** NIK 16 digit dengan validasi struktur (provinsi, tanggal lahir, urut). */
  nik: (o) => standar(cekNik, hanyaDigit, o),
  /** NIK 16 digit tanpa cek struktur — HANYA untuk data lama yang tidak diubah (lihat pasien.service). */
  nikLonggar: (o) => standar((v) => pesanAtauNull(hanyaDigit(v).length === 16 && /^\d+$/.test(String(v).replace(/[\s.-]/g, '')), 'NIK harus 16 digit angka'), hanyaDigit, o),
  noKk: (o) => standar(cekNoKk, hanyaDigit, o),
  /** NPWP → 16 digit (15 digit lama diberi awalan 0; PMK 112/2022). */
  npwp: (o) => standar(cekNpwp, normalNpwp, o),
  noBpjs: (o) => standar(cekNoBpjs, hanyaDigit, o),
  noIdentitasLain: (o) => standar((v) => pesanAtauNull(validNoIdentitasLain(v), 'No. paspor/KITAS 4–30 huruf/angka'), normalNoIdentitasLain, o),
  email: (o) => standar((v) => pesanAtauNull(validEmail(String(v).trim()), 'Email tidak valid (contoh nama@domain.com)'), normalEmail, o),
  /** RT/RW → 3 digit ("5" → "005"). */
  rtRw: (o) => standar((v) => pesanAtauNull(normalRtRw(v) !== null, 'RT/RW 1–3 digit angka'), normalRtRw, o),
  kodePos: (o) => standar((v) => pesanAtauNull(normalKodePos(v) !== null, 'Kode pos harus 5 digit'), normalKodePos, o),
  /** Kode wilayah Kemendagri bertitik; `level` 4 = kelurahan/desa. */
  kodeWilayah: (level = 4, o) =>
    standar((v) => pesanAtauNull(levelWilayah(normalKodeWilayah(v)) === level, 'Kode wilayah tidak valid'), normalKodeWilayah, o),
  /** Tanggal kalender valid → "YYYY-MM-DD" (menerima juga DD/MM/YYYY). */
  tanggal: (o) => standar((v) => pesanAtauNull(normalTanggal(v, zona()) !== null, 'Tanggal tidak valid (YYYY-MM-DD)'), (v) => normalTanggal(v, zona()), o),
  /** Tanggal lahir: valid, tidak di masa depan, ≤ 150 tahun. */
  tanggalLahir: (o) => standar((v) => cekTanggalLahir(v, zona()), (v) => normalTanggal(v, zona()), { pesanWajib: 'Tanggal lahir wajib diisi', ...o }),
  /** Waktu → "YYYY-MM-DD HH:mm:ss" zona RS (input ber-offset dikonversi). */
  waktu: (o) => standar((v) => pesanAtauNull(normalWaktu(v, zona()) !== null, 'Format waktu tidak valid'), (v) => normalWaktu(v, zona()), o),
  /** Rupiah BULAT (tarif, tagihan) — ISO 4217 IDR. Menerima "Rp 1.250.000". */
  rupiah: (o = {}) =>
    standar(
      (v) => {
        const n = parseRupiah(v);
        if (n === null) return 'Nominal tidak valid';
        if (n < (o.min ?? 0)) return (o.min ?? 0) === 0 ? 'Tidak boleh negatif' : `Minimal ${o.min}`;
        if (n > (o.maks ?? UANG_MAKS)) return 'Nominal terlalu besar';
        return null;
      },
      (v) => normalRupiah(v, { desimal: o.desimal ?? 0, min: o.min ?? 0, maks: o.maks ?? UANG_MAKS }),
      o,
    ),
  /** Nama orang: spasi rapi, karakter valid; `kapital` → huruf besar (pasien). */
  namaOrang: (o = {}) => standar((v) => cekNama(v, o.maks), (v) => normalNama(v, o.kapital ?? false), { pesanWajib: 'Nama wajib diisi', ...o }),
  /** Teks satu baris: spasi dirapikan, batas panjang. */
  teks: (maks = 255, o) => standar((v) => pesanAtauNull(normalSpasi(v).length <= maks, `Maksimal ${maks} karakter`), normalSpasi, o),
  /** Teks multi-baris (catatan). */
  teksPanjang: (maks = 2000, o) => standar((v) => pesanAtauNull(normalTeksPanjang(v).length <= maks, `Maksimal ${maks} karakter`), normalTeksPanjang, o),
  /** Nomor dokumen izin (STR/SIP/SIK/izin PBF) — format bebas per penerbit, dirapikan & huruf besar. */
  noDokumen: (o) => standar((v) => pesanAtauNull(validNoDokumen(v), 'Nomor dokumen 5–80 karakter (huruf, angka, . / - ( )) dan memuat angka'), normalNoDokumen, o),
  /** NIP ASN 18 digit (struktur BKN). */
  nipAsn: (o) => standar((v) => parseNip(v).pesan, hanyaDigit, o),
  icd10: (o) => standar((v) => pesanAtauNull(normalIcd10(v) !== null, 'Kode ICD-10 tidak valid (contoh E11.9)'), normalIcd10, o),
  icd9cm: (o) => standar((v) => pesanAtauNull(normalIcd9cm(v) !== null, 'Kode ICD-9-CM tidak valid (contoh 87.44)'), normalIcd9cm, o),
  loinc: (o) => standar((v) => pesanAtauNull(validLoinc(String(v).trim()), 'Kode LOINC tidak valid (contoh 2345-7, digit cek salah?)'), (v) => String(v).trim(), o),
  snomed: (o) => standar((v) => pesanAtauNull(validSnomed(String(v).trim()), 'Kode SNOMED CT tidak valid'), (v) => String(v).trim(), o),
  kfa: (o) => standar((v) => pesanAtauNull(validKfa(String(v).trim()), 'Kode KFA 8 digit (91/92/93 obat, 8x alkes)'), (v) => String(v).trim(), o),
  atc: (o) => standar((v) => pesanAtauNull(validAtc(v), 'Kode ATC tidak valid (contoh A10BA02)'), (v) => String(v).trim().toUpperCase(), o),
  /** Negara (alpha-2/alpha-3/nama) → alpha-2 ISO 3166-1. */
  negara: (o) => standar((v) => pesanAtauNull(cariNegara(v) !== null, 'Negara tidak dikenal (ISO 3166-1)'), (v) => cariNegara(v).alpha2, o),
  kodePpk: (o) => standar((v) => pesanAtauNull(validKodePpk(v), 'Kode PPK BPJS 8 karakter (contoh 0301R001)'), (v) => String(v).trim().toUpperCase(), o),
  kodeRs: (o) => standar((v) => pesanAtauNull(validKodeRs(v), 'Kode RS Kemenkes 7 digit (lama) atau 10 digit (KMK 2/2025)'), (v) => String(v).trim(), o),
};
