import type { Metadata } from "next";
import { AplicaresPage } from "@/features/bpjs/pages/antrean-aplicares-mapping";

export const metadata: Metadata = { title: "Aplicares" };

export default function Page() {
  return <AplicaresPage />;
}
