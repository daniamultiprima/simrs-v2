import type { Metadata } from "next";
import { RisikoPage } from "@/features/mutu/risiko-page";

export const metadata: Metadata = { title: "Manajemen Risiko" };

export default function Page() {
  return <RisikoPage />;
}
