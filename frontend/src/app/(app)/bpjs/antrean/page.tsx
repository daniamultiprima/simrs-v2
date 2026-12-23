import type { Metadata } from "next";
import { AntreanOnlinePage } from "@/features/bpjs/pages/antrean-aplicares-mapping";

export const metadata: Metadata = { title: "Antrean Online" };

export default function Page() {
  return <AntreanOnlinePage />;
}
