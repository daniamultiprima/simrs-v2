import type { Metadata } from "next";
import { BencanaPage } from "@/features/mfk/bencana-page";

export const metadata: Metadata = { title: "Kesiapsiagaan Bencana" };

export default function Page() {
  return <BencanaPage />;
}
