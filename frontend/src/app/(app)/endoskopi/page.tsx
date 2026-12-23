import type { Metadata } from "next";
import { PenunjangWorklistPage } from "@/features/penunjang/worklist-page";

export const metadata: Metadata = { title: "Endoskopi" };

export default function Page() {
  return <PenunjangWorklistPage jenis="ENDOSKOPI" />;
}
