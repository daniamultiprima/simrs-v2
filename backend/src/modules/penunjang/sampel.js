/**
 * TAHAP SAMPEL / SPESIMEN sebelum input hasil MANUAL (QA3 — waktu sampel kosong → TAT tidak akurat).
 *
 * Jenis order yang punya tahap sampel (sama dengan JENIS[x].sampel di penunjang.service.js): LAB (sampel
 * diambil), PA & MIKRO (spesimen diterima). Radiologi & endoskopi tidak punya tahap sampel.
 *
 * Isian hasil oleh petugas (PUT /hasil-lab, /hasil-teks, /hasil-pa, /hasil-mikro) ditolak 409 selama order
 * masih DITERIMA (sampel belum dicatat). Hasil dari alat (HL7 ORU / ASTM / LIS REST) TIDAK ditahan: alat
 * hanya bisa mengirim hasil bila spesimennya memang sudah ada; waktu sampel TIDAK diisi otomatis dengan
 * waktu hasil masuk (itu bukan waktu pengambilan sampel → TAT palsu), dibiarkan kosong agar terlihat
 * sebagai data yang belum tercatat.
 */
import { AppError } from '../../core/errors.js';

export const JENIS_BERSAMPEL = ['LAB', 'PA', 'MIKRO'];

/** Pesan galat per jenis (LAB: sampel diambil; PA/MIKRO: spesimen diterima). */
export const pesanSampelBelum = (jenis) =>
  jenis === 'LAB'
    ? 'Catat pengambilan sampel terlebih dahulu (tombol "Sampel Diambil") sebelum input hasil — waktu sampel dipakai untuk waktu tunggu (TAT) hasil'
    : 'Catat penerimaan spesimen terlebih dahulu (tombol "Spesimen Diterima") sebelum input hasil — waktu spesimen dipakai untuk waktu tunggu (TAT) hasil';

/** Tolak input hasil MANUAL bila order bersampel masih DITERIMA (sampel/spesimen belum dicatat). */
export function assertSampelTercatat(o) {
  if (JENIS_BERSAMPEL.includes(o.jenis) && o.status === 'DITERIMA') {
    throw new AppError(409, 'SAMPEL_BELUM_DICATAT', pesanSampelBelum(o.jenis));
  }
}
