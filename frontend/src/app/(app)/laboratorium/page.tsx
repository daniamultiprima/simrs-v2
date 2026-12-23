import type { Metadata } from "next";
import { PenunjangWorklistPage } from "@/features/penunjang/worklist-page";

export const metadata: Metadata = { title: "Laboratorium" };

export default function Page() {
  return <PenunjangWorklistPage jenis="LAB" />;
}
