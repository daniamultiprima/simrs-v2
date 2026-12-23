/** Apakah unit termasuk poli gigi & mulut? (dipakai untuk menampilkan tab Gigi di ruang kerja RME). */
export function isUnitGigi(nama?: string | null) {
  return /gigi|dental|mulut|ortodon|konservasi|prostodon|periodon|pedodon|odontolog/i.test(nama ?? "");
}
