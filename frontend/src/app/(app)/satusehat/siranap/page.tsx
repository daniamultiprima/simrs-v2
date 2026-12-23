import type { Metadata } from "next";
import { SiranapPage } from "@/features/satusehat/siranap-page";

export const metadata: Metadata = { title: "SIRANAP" };

export default function Page() {
  return <SiranapPage />;
}
