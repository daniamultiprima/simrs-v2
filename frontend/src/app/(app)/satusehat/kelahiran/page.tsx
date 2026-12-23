import type { Metadata } from "next";
import { KelahiranAktaPage } from "@/features/kelahiran-akta/kelahiran-akta-page";

export const metadata: Metadata = { title: "Data Kelahiran (Akta)" };

export default function Page() {
  return <KelahiranAktaPage />;
}
