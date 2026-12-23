/**
 * Jenis barang yang dikelola instalasi farmasi (Permenkes 72/2016: sediaan
 * farmasi, alat kesehatan, BMHP). Barang umum (ATK, linen, kebersihan, bahan
 * gizi) tidak muncul di pemilih obat/resep — dikelola gudang umum (Logistik).
 */
export const BARANG_FARMASI = { jenis: ["OBAT", "ALKES", "BMHP"] };

/**
 * Kategori obat (barang.kategori_generik, migrasi 821): generik, generik bermerek (nama dagang), paten
 * (originator). Ditampilkan saat dokter memilih obat & di Master Data; dasar penawaran obat pengganti.
 */
export type KategoriGenerik = "GENERIK" | "GENERIK_BERMEREK" | "PATEN";
export const KATEGORI_GENERIK: Record<KategoriGenerik, { label: string; singkat: string; chip: string; tone: "success" | "info" | "primary" }> = {
  GENERIK: { label: "Generik", singkat: "GENERIK", chip: "bg-success-soft text-success", tone: "success" },
  GENERIK_BERMEREK: { label: "Generik bermerek", singkat: "BERMEREK", chip: "bg-info-soft text-info", tone: "info" },
  PATEN: { label: "Paten", singkat: "PATEN", chip: "bg-primary-50 text-primary-700", tone: "primary" },
};
export const kategoriGenerik = (k: unknown) => (typeof k === "string" && k in KATEGORI_GENERIK ? KATEGORI_GENERIK[k as KategoriGenerik] : null);
