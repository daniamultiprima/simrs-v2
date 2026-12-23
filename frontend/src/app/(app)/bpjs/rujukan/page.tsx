import type { Metadata } from "next";
import { RujukanPage } from "@/features/bpjs/pages/rujukan-page";

export const metadata: Metadata = { title: "Rujukan BPJS" };

export default function Page() {
  return <RujukanPage />;
}
