import type { Metadata } from "next";
import { SatusehatRmePage } from "@/features/satusehat-rme/satusehat-rme-page";

export const metadata: Metadata = { title: "SATUSEHAT RME & KYC" };

export default function Page() {
  return <SatusehatRmePage />;
}
