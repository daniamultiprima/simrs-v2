/**
 * API bersama paket MFK (K3RS, bencana, B3/MSDS, utilitas, ICRA), limbah B3 & vigilans alkes.
 * Hook mutasi generik + label status. TIDAK berisi komponen (aman diimpor dari mana pun).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Tone } from "@/components/ui/badge";

/** Mutasi generik — menyegarkan semua cache dengan awalan `kunci`. */
export function useAksi(kunci: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ method = "post", path, body }: { method?: "post" | "patch" | "put" | "delete"; path: string; body?: unknown }) => api[method]<unknown>(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: [kunci] }),
  });
}

export type Opsi = { value: string; label: string };
export const opsiDari = (m: Record<string, string | { label: string }>): Opsi[] => Object.entries(m).map(([value, v]) => ({ value, label: typeof v === "string" ? v : v.label }));

// ---- K3RS ---------------------------------------------------------------------------
export const JENIS_K3: Record<string, string> = {
  TERTUSUK_JARUM: "Tertusuk jarum / benda tajam",
  PAJANAN_CAIRAN_TUBUH: "Pajanan darah / cairan tubuh",
  KECELAKAAN_KERJA: "Kecelakaan akibat kerja (KAK)",
  PENYAKIT_AKIBAT_KERJA: "Penyakit akibat kerja (PAK)",
  KECELAKAAN_LINGKUNGAN: "Kecelakaan di lingkungan RS (bukan SDM)",
};
export const STATUS_K3: Record<string, { label: string; tone: Tone }> = {
  DILAPORKAN: { label: "Dilaporkan", tone: "warning" },
  INVESTIGASI: { label: "Investigasi", tone: "info" },
  TINDAK_LANJUT: { label: "Tindak lanjut", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
};
export const JENIS_PEP: Record<string, string> = {
  LAB_BASELINE: "Pemeriksaan awal (HIV, HBsAg, anti-HCV)",
  KONSELING: "Konseling pasca pajanan",
  KONTROL_ARV: "Kontrol efek samping ARV (hari ke-14)",
  VAKSIN_HB: "Vaksinasi hepatitis B",
  LAB_6_MINGGU: "Tes ulang 6 minggu",
  LAB_3_BULAN: "Tes ulang 3 bulan",
  LAB_6_BULAN: "Tes ulang 6 bulan",
};
export const STATUS_PEP: Record<string, { label: string; tone: Tone }> = {
  TERJADWAL: { label: "Terjadwal", tone: "info" },
  SELESAI: { label: "Selesai", tone: "success" },
  TIDAK_HADIR: { label: "Tidak hadir", tone: "danger" },
  BATAL: { label: "Batal", tone: "neutral" },
};

// ---- Bencana ------------------------------------------------------------------------
export const TRIASE: Record<string, { label: string; tone: Tone }> = {
  MERAH: { label: "Merah — segera", tone: "danger" },
  KUNING: { label: "Kuning — tertunda", tone: "warning" },
  HIJAU: { label: "Hijau — ringan", tone: "success" },
  HITAM: { label: "Hitam — meninggal/harapan kecil", tone: "neutral" },
};
export const DISPOSISI: Record<string, string> = { IGD: "Di IGD", RAWAT_INAP: "Rawat inap", OPERASI: "Operasi", RUJUK: "Dirujuk", PULANG: "Pulang", MENINGGAL: "Meninggal" };

// ---- Utilitas -----------------------------------------------------------------------
export const SISTEM_UTILITAS: Record<string, string> = {
  LISTRIK: "Listrik / PLN", GENSET: "Genset", UPS: "UPS", AIR: "Air bersih", GAS_MEDIS: "Gas medis", TATA_UDARA: "Tata udara / HVAC",
  LIFT: "Lift", BOILER: "Boiler", IPAL: "IPAL", PROTEKSI_KEBAKARAN: "Proteksi kebakaran", LAINNYA: "Lainnya",
};
export const KEGIATAN_UTILITAS: Record<string, string> = {
  INSPEKSI: "Inspeksi", PEMBACAAN: "Pembacaan meter", UJI_FUNGSI: "Uji fungsi", UJI_BEBAN: "Uji beban", UJI_KUALITAS: "Uji kualitas", PEMELIHARAAN: "Pemeliharaan", GANGGUAN: "Gangguan / padam",
};
export const STATUS_JADWAL: Record<string, { label: string; tone: Tone }> = {
  TERLAMBAT: { label: "Terlambat", tone: "danger" },
  HARI_INI: { label: "Hari ini", tone: "warning" },
  SEGERA: { label: "Segera", tone: "info" },
  TERJADWAL: { label: "Terjadwal", tone: "success" },
};

// ---- ICRA ---------------------------------------------------------------------------
export const STATUS_ICRA: Record<string, { label: string; tone: Tone }> = {
  DIAJUKAN: { label: "Menunggu PPI", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "info" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  BERJALAN: { label: "Berjalan", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "neutral" },
};
export const TIPE_KONSTRUKSI: Record<string, string> = {
  A: "A — inspeksi/non-invasif (buka plafon untuk inspeksi visual, cat, pasang listrik kecil)",
  B: "B — skala kecil, durasi singkat, debu minimal (pasang kabel, akses ruang plafon terbatas)",
  C: "C — debu sedang/tinggi, perlu bongkar komponen, lebih dari satu shift",
  D: "D — besar: pembongkaran, konstruksi baru, beberapa shift berturut-turut",
};
export const KELOMPOK_RISIKO: Record<string, string> = {
  RENDAH: "Rendah — area kantor",
  SEDANG: "Sedang — rawat jalan, radiologi, farmasi, kardiologi",
  TINGGI: "Tinggi — IGD, rawat inap, laboratorium, CSSD, persalinan, anak",
  TERTINGGI: "Tertinggi — ICU, kamar operasi, onkologi, transplantasi, isolasi imunokompromais",
};

/** "2 j 15 mnt lagi" / "lewat 3 hari" dari selisih menit. */
export function teksSisaMenit(menit: number): string {
  const m = Math.abs(menit);
  const j = Math.floor(m / 60);
  const d = Math.floor(j / 24);
  const isi = d >= 2 ? `${d} hari` : j ? `${j} j ${m % 60} mnt` : `${m} mnt`;
  return menit < 0 ? `lewat ${isi}` : `${isi} lagi`;
}
