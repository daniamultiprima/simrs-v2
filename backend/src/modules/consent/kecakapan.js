/**
 * KECAKAPAN PENANDA TANGAN PERSETUJUAN (logika murni, tanpa database).
 *
 * Dasar & batas usia:
 *  - Permenkes 290/MENKES/PER/III/2008 Ps. 1: "pasien yang kompeten" = pasien dewasa atau
 *    BUKAN ANAK menurut peraturan perundang-undangan, atau telah/pernah menikah, sadar,
 *    mampu berkomunikasi & membuat keputusan. Pedoman turunannya (Manual Persetujuan
 *    Tindakan Kedokteran KKI 2006) & KUHPerdata Ps. 330 memakai batas 21 tahun.
 *  - UU 17/2023 Kesehatan Ps. 293 & PP 28/2024: persetujuan oleh pasien; bila pasien
 *    tidak cakap, oleh yang mewakili (keluarga/wali). Keduanya TIDAK menyebut angka usia.
 *  - UU 35/2014 jo. UU 23/2002 Perlindungan Anak Ps. 1 angka 1: anak = belum berusia
 *    18 tahun → "bukan anak menurut peraturan perundang-undangan" = ≥ 18 tahun.
 *  Default sistem: 18 tahun (dapat diubah 18–21 di Pengaturan → Aturan Layanan,
 *  kunci `sistem.usia_dewasa_consent`) dengan pengecualian sudah/pernah menikah.
 */
import { hitungUmur } from '../../utils/date.js';

export const USIA_DEWASA_DEFAULT = 18;

/** "Diri sendiri" (variasi penulisan) → penanda tangan adalah pasien. */
export const isDiriSendiri = (hubungan) => /^\s*diri\s*sendiri\s*$/i.test(String(hubungan ?? ''));

/**
 * Status kawin (kode referensi STATUS_KAWIN, KMK 1423/2022) menunjukkan pernah menikah?
 * KAWIN / CERAI_HIDUP / CERAI_MATI → true; BELUM_KAWIN / kosong → false.
 */
export function pernahMenikah(statusKawin) {
  const s = String(statusKawin ?? '').toUpperCase().replace(/[^A-Z]/g, '_');
  if (!s || /BELUM|TIDAK/.test(s)) return false;
  return /KAWIN|CERAI|MENIKAH|JANDA|DUDA/.test(s);
}

/** Normalisasi batas usia (hanya 18–21 yang masuk akal secara regulasi). */
export function normalBatasUsia(v) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n >= 18 && n <= 21 ? n : USIA_DEWASA_DEFAULT;
}

/**
 * @param {{ tanggalLahir?: string|null, statusKawin?: string|null, batasUsia?: number, pada?: Date }} p
 * @returns {{ umur_tahun: number|null, batas_usia: number, menikah: boolean, belum_dewasa: boolean, keterangan: string|null }}
 */
export function kecakapanPasien({ tanggalLahir, statusKawin, batasUsia, pada = new Date() } = {}) {
  const batas = normalBatasUsia(batasUsia);
  const menikah = pernahMenikah(statusKawin);
  const tl = tanggalLahir ? String(tanggalLahir).slice(0, 10) : null;
  const umur = tl && /^\d{4}-\d{2}-\d{2}$/.test(tl) ? hitungUmur(tl, pada).tahun : null;
  const belumDewasa = umur !== null && umur < batas && !menikah;
  return {
    umur_tahun: umur,
    batas_usia: batas,
    menikah,
    belum_dewasa: belumDewasa,
    keterangan: belumDewasa
      ? `Pasien berusia ${umur} tahun (< ${batas} tahun) dan belum menikah — persetujuan harus ditandatangani orang tua/wali.`
      : null,
  };
}

/** Pesan galat bila penanda tangan "Diri sendiri" padahal pasien belum dewasa; null bila sah. */
export function validasiPenandaTangan(hubungan, kecakapan) {
  if (isDiriSendiri(hubungan) && kecakapan?.belum_dewasa) return kecakapan.keterangan;
  return null;
}
