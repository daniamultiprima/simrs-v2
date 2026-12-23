import type { Metadata } from "next";
import { CetakFormularium } from "@/features/dokumen/cetak-formularium";

export const metadata: Metadata = { title: "Cetak Formularium" };

/** /cetak/formularium?jenis=OBAT|ALKES|BMHP&fornas=true&golongan= — formularium RS (A4). */
export default function Page() {
  return <CetakFormularium />;
}
