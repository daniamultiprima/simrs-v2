import type { Metadata } from "next";
import { FraudPage } from "@/features/klaim/fraud-page";

export const metadata: Metadata = { title: "Pencegahan Kecurangan JKN" };

export default function Page() {
  return <FraudPage />;
}
