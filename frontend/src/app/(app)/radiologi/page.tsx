import type { Metadata } from "next";
import { PenunjangWorklistPage } from "@/features/penunjang/worklist-page";

export const metadata: Metadata = { title: "Radiologi" };

export default function Page() {
  return <PenunjangWorklistPage jenis="RADIOLOGI" />;
}
