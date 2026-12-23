import type { Metadata } from "next";
import { TransfusiPage } from "@/features/transfusi/transfusi-page";

export const metadata: Metadata = { title: "Transfusi di Samping Pasien" };

export default function Page() {
  return <TransfusiPage />;
}
