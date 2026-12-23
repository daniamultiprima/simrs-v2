/**
 * PENANDA ALAT BANTU KEPUTUSAN KLINIS (SaMD) — KMK 951/2026 (perangkat lunak/AI sebagai alat kesehatan).
 * Ditampilkan konsisten di setiap fitur yang menghasilkan saran/peringatan klinis otomatis (CDSS interaksi &
 * dosis, skor EWS/NEWS2 & pemicu RRT, saran koding). Intended use & batasan lengkap: docs/SAMD.md.
 *
 *   <PenandaAlatBantu fitur="CDSS" />          bentuk baris kecil (default)
 *   <PenandaAlatBantu fitur="EWS" varian="kotak" />
 *
 * Komponen murni tanpa hook (aman dipakai komponen server maupun klien).
 */
import { Info } from "lucide-react";
import { cn } from "@/lib/cn";

export type FiturSamd = "CDSS" | "EWS" | "RRT" | "KODING";

const LINGKUP: Record<FiturSamd, string> = {
  CDSS: "Peringatan interaksi, alergi, duplikasi & dosis",
  EWS: "Skor peringatan dini (EWS/NEWS2)",
  RRT: "Pemicu aktivasi tim reaksi cepat",
  KODING: "Saran kode ICD/INA-CBG",
};

export const TEKS_SAMD = "Alat bantu keputusan, bukan pengganti penilaian klinis.";

export function PenandaAlatBantu({ fitur, varian = "baris", className }: { fitur: FiturSamd; varian?: "baris" | "kotak"; className?: string }) {
  const judul = `${LINGKUP[fitur]} — ${TEKS_SAMD} Keputusan tetap pada tenaga medis/kesehatan yang merawat (KMK 951/2026).`;
  if (varian === "kotak") {
    return (
      <div role="note" title={judul} className={cn("flex items-start gap-2 rounded-lg border border-border bg-info-soft px-3 py-2 text-xs text-info", className)}>
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <p>
          <span className="font-semibold">{LINGKUP[fitur]}:</span> {TEKS_SAMD} Keputusan tetap pada tenaga medis/kesehatan yang merawat.
        </p>
      </div>
    );
  }
  return (
    <p role="note" title={judul} className={cn("inline-flex items-center gap-1 text-[11px] text-subtle", className)}>
      <Info className="size-3 shrink-0" aria-hidden />
      {TEKS_SAMD}
    </p>
  );
}
