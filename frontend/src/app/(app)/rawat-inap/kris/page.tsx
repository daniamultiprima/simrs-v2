import type { Metadata } from "next";
import { KrisPage } from "@/features/kris/kris-page";

export const metadata: Metadata = { title: "Kepatuhan KRIS & Sarana TT" };

export default function Page() {
  return <KrisPage />;
}
