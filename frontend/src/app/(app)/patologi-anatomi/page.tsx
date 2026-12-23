import type { Metadata } from "next";
import { PenunjangWorklistPage } from "@/features/penunjang/worklist-page";

export const metadata: Metadata = { title: "Patologi Anatomi" };

export default function Page() {
  return <PenunjangWorklistPage jenis="PA" />;
}
