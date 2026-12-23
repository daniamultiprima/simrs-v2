import type { Metadata } from "next";
import { PendaftaranWizard } from "@/features/pendaftaran/pendaftaran-wizard";

export const metadata: Metadata = { title: "Daftar Kunjungan" };

/** /pendaftaran/baru?pasien=<id>&antrean=<id> */
export default function Page() {
  return <PendaftaranWizard />;
}
