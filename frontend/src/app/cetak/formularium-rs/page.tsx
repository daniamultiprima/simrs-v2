import type { Metadata } from "next";
import { CetakFormulariumRs } from "@/features/farmasi-klinis/cetak-formularium-rs";

export const metadata: Metadata = { title: "Cetak Formularium RS" };

/** /cetak/formularium-rs?status=FORMULARIUM|RESTRIKSI|NON_FORMULARIUM — formularium RS hasil penetapan KFT + restriksi (A4). */
export default function Page() {
  return <CetakFormulariumRs />;
}
