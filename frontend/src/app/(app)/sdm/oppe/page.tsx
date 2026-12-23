import type { Metadata } from "next";
import { OppePage } from "@/features/sdm/oppe-page";

export const metadata: Metadata = { title: "OPPE Dokter" };

export default function Page() {
  return <OppePage />;
}
