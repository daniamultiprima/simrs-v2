/**
 * ASET & PEMELIHARAAN ALAT — perhitungan status (fungsi murni, mudah diuji).
 *
 * Standar akreditasi (STARKES) mewajibkan alat kesehatan diinventarisasi,
 * dipelihara berkala, dan DIKALIBRASI/diuji oleh lembaga berwenang. Alat yang
 * sertifikat kalibrasinya kedaluwarsa / tidak laik tidak boleh dipakai.
 */

const toDate = (s) => (s ? new Date(`${String(s).slice(0, 10)}T00:00:00`) : null);
const hariAntara = (a, b) => Math.round((toDate(b) - toDate(a)) / 86_400_000);
const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Batas "segera jatuh tempo" (hari). */
export const BATAS_SEGERA_HARI = 30;

/**
 * Status kalibrasi alat.
 * @param {{ wajib_kalibrasi:number|boolean }} alat
 * @param {{ berlaku_sampai:string, hasil:'LAIK'|'TIDAK_LAIK' } | null} terakhir  kalibrasi terbaru (tanggal paling akhir)
 * @param {string} hariIni 'YYYY-MM-DD'
 * @returns {{ status: 'TIDAK_WAJIB'|'BELUM'|'TIDAK_LAIK'|'KEDALUWARSA'|'SEGERA'|'BERLAKU', sisa_hari: number|null, berlaku_sampai: string|null }}
 */
export function statusKalibrasi(alat, terakhir, hariIni) {
  if (!Number(alat.wajib_kalibrasi)) return { status: 'TIDAK_WAJIB', sisa_hari: null, berlaku_sampai: terakhir?.berlaku_sampai ?? null };
  if (!terakhir) return { status: 'BELUM', sisa_hari: null, berlaku_sampai: null };
  const sisa = hariAntara(hariIni, terakhir.berlaku_sampai);
  if (terakhir.hasil === 'TIDAK_LAIK') return { status: 'TIDAK_LAIK', sisa_hari: sisa, berlaku_sampai: terakhir.berlaku_sampai };
  if (sisa < 0) return { status: 'KEDALUWARSA', sisa_hari: sisa, berlaku_sampai: terakhir.berlaku_sampai };
  if (sisa <= BATAS_SEGERA_HARI) return { status: 'SEGERA', sisa_hari: sisa, berlaku_sampai: terakhir.berlaku_sampai };
  return { status: 'BERLAKU', sisa_hari: sisa, berlaku_sampai: terakhir.berlaku_sampai };
}

/**
 * Jadwal pemeliharaan preventif berikutnya = tanggal preventif terakhir
 * (atau tanggal perolehan bila belum pernah) + interval.
 */
export function statusPemeliharaan(alat, tanggalTerakhir, hariIni) {
  const interval = Number(alat.interval_pemeliharaan_hari ?? 0);
  if (!interval) return { status: 'TIDAK_TERJADWAL', jadwal: null, sisa_hari: null };
  const dasar = tanggalTerakhir ?? alat.tanggal_perolehan;
  if (!dasar) return { status: 'TERLAMBAT', jadwal: null, sisa_hari: null };
  const d = toDate(dasar);
  d.setDate(d.getDate() + interval);
  const jadwal = fmt(d);
  const sisa = hariAntara(hariIni, jadwal);
  return { status: sisa < 0 ? 'TERLAMBAT' : sisa <= 14 ? 'SEGERA' : 'TERJADWAL', jadwal, sisa_hari: sisa };
}

/** Saran tanggal "berlaku sampai" dari tanggal kalibrasi + interval (bulan). */
export function saranBerlaku(tanggal, intervalBulan = 12) {
  const d = toDate(tanggal);
  d.setMonth(d.getMonth() + Number(intervalBulan));
  d.setDate(d.getDate() - 1);
  return fmt(d);
}

/** Transisi status work order yang diizinkan. */
export const WO_TRANSISI = {
  DILAPORKAN: ['DIKERJAKAN', 'TIDAK_BISA_DIPERBAIKI'],
  DIKERJAKAN: ['MENUNGGU_SUKU_CADANG', 'SELESAI', 'TIDAK_BISA_DIPERBAIKI'],
  MENUNGGU_SUKU_CADANG: ['DIKERJAKAN', 'SELESAI', 'TIDAK_BISA_DIPERBAIKI'],
  SELESAI: [],
  TIDAK_BISA_DIPERBAIKI: [],
};
