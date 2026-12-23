import type { Metadata } from "next";
import { IkpPage } from "@/features/mutu/ikp-page";

export const metadata: Metadata = { title: "Insiden Keselamatan Pasien" };

export default function Page() {
  return <IkpPage />;
}
