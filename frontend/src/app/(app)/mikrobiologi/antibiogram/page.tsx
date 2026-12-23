import type { Metadata } from "next";
import { AntibiogramPage } from "@/features/penunjang/antibiogram-page";

export const metadata: Metadata = { title: "Antibiogram Kumulatif" };

export default function Page() {
  return <AntibiogramPage />;
}
