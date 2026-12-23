import type { Metadata } from "next";
import { SatusehatPage } from "@/features/satusehat/satusehat-page";

export const metadata: Metadata = { title: "SATUSEHAT" };

export default function Page() {
  return <SatusehatPage />;
}
