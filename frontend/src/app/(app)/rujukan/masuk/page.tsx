import type { Metadata } from "next";
import { RujukanMasukPage } from "@/features/rujukan/masuk-satusehat-page";

export const metadata: Metadata = { title: "Rujukan Masuk SATUSEHAT" };

export default function Page() {
  return <RujukanMasukPage />;
}
