/**
 * Skema Zod untuk FORM (react-hook-form) — padanan zs.* di backend (core/standar/skema.js).
 * Nilai form berupa string ("" = kosong); normalisasi (E.164, RT "005", …) dilakukan
 * backend saat menyimpan, di sini hanya validasi agar galat tampil di field sebelum kirim.
 *
 *   const schema = z.object({ no_hp: zf.telepon(), nik: zf.nik({ wajib: true }) });
 *
 * Khusus frontend (tidak disalin ke backend).
 */
import { z } from "zod";
import {
  cekTelepon,
  cekNik,
  cekNoBpjs,
  cekNpwp,
  validEmail,
  normalRtRw,
  normalKodePos,
  validNoIdentitasLain,
  cekNama,
  normalTanggal,
  cekTanggalLahir,
  validNoDokumen,
  normalIcd10,
  normalIcd9cm,
  validLoinc,
  validKfa,
  parseRupiah,
  keUcum,
} from "./index";

type Opsi = { wajib?: boolean; pesanWajib?: string };
/** Wajib → string; opsional → string | undefined. */
type Hasil<O> = O extends { wajib: true } ? z.ZodString : z.ZodOptional<z.ZodString>;

/** Bangun skema string dari fungsi cek (→ pesan galat | null). */
export function teksStandar<O extends Opsi>(cek: (s: string) => string | null, o?: O): Hasil<O> {
  const { wajib = false, pesanWajib = "Wajib diisi" } = o ?? {};
  const periksa = (v: string | undefined, ctx: z.core.$RefinementCtx<string | undefined>) => {
    const s = (v ?? "").trim();
    if (!s) {
      if (wajib) ctx.addIssue({ code: "custom", message: pesanWajib });
      return;
    }
    const pesan = cek(s);
    if (pesan) ctx.addIssue({ code: "custom", message: pesan });
  };
  return (wajib ? z.string({ error: pesanWajib }).superRefine(periksa) : z.string().optional().superRefine(periksa)) as Hasil<O>;
}

const jika = (ok: boolean, pesan: string) => (ok ? null : pesan);

export const zf = {
  telepon: <O extends Opsi>(o?: O) => teksStandar((s) => { const h = cekTelepon(s); return h.ok ? null : h.pesan; }, o),
  seluler: <O extends Opsi>(o?: O) =>
    teksStandar((s) => { const h = cekTelepon(s); return !h.ok ? h.pesan : h.jenis !== "SELULER" ? "Harus nomor HP (seluler), contoh 0812-3456-7890" : null; }, o),
  nik: <O extends Opsi>(o?: O) => teksStandar(cekNik, o),
  noBpjs: <O extends Opsi>(o?: O) => teksStandar(cekNoBpjs, o),
  npwp: <O extends Opsi>(o?: O) => teksStandar(cekNpwp, o),
  email: <O extends Opsi>(o?: O) => teksStandar((s) => jika(validEmail(s), "Email tidak valid (contoh nama@domain.com)"), o),
  rtRw: <O extends Opsi>(o?: O) => teksStandar((s) => jika(normalRtRw(s) !== null, "1–3 digit angka"), o),
  kodePos: <O extends Opsi>(o?: O) => teksStandar((s) => jika(normalKodePos(s) !== null, "Kode pos 5 digit"), o),
  noIdentitasLain: <O extends Opsi>(o?: O) => teksStandar((s) => jika(validNoIdentitasLain(s), "4–30 huruf/angka"), o),
  nama: <O extends Opsi & { maks?: number }>(o?: O) => teksStandar((s) => cekNama(s, o?.maks), { pesanWajib: "Nama wajib diisi", ...o } as O),
  tanggal: <O extends Opsi>(o?: O) => teksStandar((s) => jika(normalTanggal(s) !== null, "Tanggal tidak valid"), o),
  tanggalLahir: <O extends Opsi>(o?: O) => teksStandar(cekTanggalLahir, { pesanWajib: "Tanggal lahir wajib diisi", ...o } as O),
  noDokumen: <O extends Opsi>(o?: O) => teksStandar((s) => jika(validNoDokumen(s), "5–80 karakter: huruf, angka, . / - ( ) dan memuat angka"), o),
  icd10: <O extends Opsi>(o?: O) => teksStandar((s) => jika(normalIcd10(s) !== null, "Kode ICD-10 tidak valid (contoh E11.9)"), o),
  icd9cm: <O extends Opsi>(o?: O) => teksStandar((s) => jika(normalIcd9cm(s) !== null, "Kode ICD-9-CM tidak valid (contoh 87.44)"), o),
  loinc: <O extends Opsi>(o?: O) => teksStandar((s) => jika(validLoinc(s), "Kode LOINC tidak valid (contoh 2345-7)"), o),
  kfa: <O extends Opsi>(o?: O) => teksStandar((s) => jika(validKfa(s), "Kode KFA 8 digit (91/92/93 obat, 8x alkes)"), o),
  rupiah: <O extends Opsi>(o?: O) => teksStandar((s) => { const n = parseRupiah(s); return n === null ? "Nominal tidak valid" : n < 0 ? "Tidak boleh negatif" : null; }, o),
};

/** Pemeriksa per jenis format (dipakai form master generik) → pesan galat | null. */
export const CEK_FORMAT: Record<string, (s: string) => string | null> = {
  nik: cekNik,
  telepon: (s) => { const h = cekTelepon(s); return h.ok ? null : h.pesan; },
  npwp: cekNpwp,
  noBpjs: cekNoBpjs,
  email: (s) => jika(validEmail(s), "Email tidak valid (contoh nama@domain.com)"),
  kodePos: (s) => jika(normalKodePos(s) !== null, "Kode pos 5 digit"),
  rtRw: (s) => jika(normalRtRw(s) !== null, "1–3 digit angka"),
  noDokumen: (s) => jika(validNoDokumen(s), "5–80 karakter: huruf, angka, . / - ( ) dan memuat angka"),
  loinc: (s) => jika(validLoinc(s), "Kode LOINC tidak valid — periksa digit cek (contoh 2345-7)"),
  kfa: (s) => jika(validKfa(s), "Kode KFA 8 digit (91/92/93 obat, 8x alkes)"),
  icd9cm: (s) => jika(normalIcd9cm(s) !== null, "Kode ICD-9-CM tidak valid (contoh 87.44)"),
  ucum: (s) => jika(keUcum(s) !== null, "Satuan UCUM tidak dikenali (contoh mg/dL, 10*3/uL, mm[Hg])"),
};
