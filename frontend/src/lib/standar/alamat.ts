/**
 * STANDAR ALAMAT.
 *
 *  - RT / RW     : 3 digit dengan nol di depan ("5" → "005"), sesuai KMK 1423/2022 & KTP-el.
 *                  "000" diterima (wilayah tanpa RT/RW tertulis 000 di KTP).
 *  - Kode pos    : 5 digit (Pos Indonesia), digit pertama 1–9.
 *  - Kode wilayah: Kepmendagri 300.2.2-2138/2025 (jo. 300.2.2-2430/2025), pola 2.2.2.4:
 *                  provinsi "12", kab/kota "12.71", kecamatan "12.71.04", kelurahan/desa "12.71.04.1001".
 *
 * FILE SUMBER BERSAMA — salinan backend dibangkitkan oleh backend/scripts/sinkron-standar.mjs.
 */

/** RT/RW → 3 digit ("5", "05", "RT 5", "0005" → "005"). Tidak valid → null. Kosong → null. */
export function normalRtRw(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(/^(rt|rw)\.?\s*/i, "");
  if (!s || !/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n > 999 ? null : String(n).padStart(3, "0");
}
export function validRtRw(v: unknown): boolean {
  return normalRtRw(v) !== null;
}

/** Kode pos 5 digit. */
export function normalKodePos(v: unknown): string | null {
  const s = String(v ?? "").replace(/\s/g, "");
  return /^[1-9]\d{4}$/.test(s) ? s : null;
}
export function validKodePos(v: unknown): boolean {
  return normalKodePos(v) !== null;
}

/**
 * Level kode wilayah: 1 provinsi, 2 kab/kota, 3 kecamatan, 4 kelurahan/desa; 0 = tidak valid.
 * Menerima bentuk bertitik Kepmendagri ("12.71.04.1001") maupun bentuk simpan tanpa titik ("1271041001").
 */
export function levelWilayah(v: unknown): 0 | 1 | 2 | 3 | 4 {
  const d = normalKodeWilayah(v);
  return d ? ({ 2: 1, 4: 2, 6: 3, 10: 4 } as const)[d.length as 2 | 4 | 6 | 10] : 0;
}

/**
 * Normalisasi kode wilayah ke BENTUK SIMPAN (tabel `wilayah`): digit tanpa titik,
 * "12.71.04.1001" → "1271041001". Tidak valid → null.
 */
export function normalKodeWilayah(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (s.includes(".") && !/^\d{2}(\.\d{2}(\.\d{2}(\.\d{4})?)?)?$/.test(s)) return null;
  const d = s.replace(/\./g, "");
  return /^(\d{2}|\d{4}|\d{6}|\d{10})$/.test(d) ? d : null;
}

/** Tampilan Kepmendagri bertitik: "1271041001" → "12.71.04.1001". */
export function formatKodeWilayah(v: unknown): string {
  const d = normalKodeWilayah(v);
  if (!d) return String(v ?? "");
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4, 6), d.slice(6)].filter(Boolean).join(".");
}

/** Kode kelurahan/desa lengkap (level 4). */
export function validKodeKelurahan(v: unknown): boolean {
  return levelWilayah(v) === 4;
}
