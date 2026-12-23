import type { Metadata } from "next";
import { DosisRadiasiPage } from "@/features/dosis-radiasi/dosis-page";

export const metadata: Metadata = { title: "Dosis Radiasi & DRL" };

export default function Page() {
  return <DosisRadiasiPage />;
}
