import type { Metadata } from "next";
import { GrupRsRujukanPage } from "@/features/grup-rs/rujukan-page";

export const metadata: Metadata = { title: "Rujukan Grup" };

export default function Page() {
  return <GrupRsRujukanPage />;
}
