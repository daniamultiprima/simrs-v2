import type { Metadata } from "next";
import { UsecasePage } from "@/features/satusehat/usecase-page";

export const metadata: Metadata = { title: "Use Case Program SATUSEHAT" };

export default function Page() {
  return <UsecasePage />;
}
