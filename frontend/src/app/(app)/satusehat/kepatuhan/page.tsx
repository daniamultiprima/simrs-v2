import type { Metadata } from "next";
import { KepatuhanPage } from "@/features/satusehat/kepatuhan-page";

export const metadata: Metadata = { title: "Kepatuhan SATUSEHAT" };

export default function Page() {
  return <KepatuhanPage />;
}
