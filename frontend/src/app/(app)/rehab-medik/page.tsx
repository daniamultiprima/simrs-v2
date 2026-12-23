import type { Metadata } from "next";
import { RehabMedikPage } from "@/features/rehab-medik/rehab-page";

export const metadata: Metadata = { title: "Rehabilitasi Medik" };

export default function Page() {
  return <RehabMedikPage />;
}
