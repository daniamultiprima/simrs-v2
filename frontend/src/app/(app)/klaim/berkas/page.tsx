import type { Metadata } from "next";
import { BerkasKlaimPage } from "@/features/klaim/berkas-page";

export const metadata: Metadata = { title: "Berkas Klaim Elektronik" };

export default function Page() {
  return <BerkasKlaimPage />;
}
