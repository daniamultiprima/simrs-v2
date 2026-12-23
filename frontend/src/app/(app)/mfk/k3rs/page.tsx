import type { Metadata } from "next";
import { K3rsPage } from "@/features/mfk/k3rs-page";

export const metadata: Metadata = { title: "K3RS & Kecelakaan Kerja" };

export default function Page() {
  return <K3rsPage />;
}
