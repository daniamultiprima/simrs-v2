import type { Metadata } from "next";
import { MappingPage } from "@/features/bpjs/pages/antrean-aplicares-mapping";

export const metadata: Metadata = { title: "Mapping BPJS" };

export default function Page() {
  return <MappingPage />;
}
