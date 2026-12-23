import type { Metadata } from "next";
import { BankDarahPage } from "@/features/bank-darah/bank-darah-page";

export const metadata: Metadata = { title: "Bank Darah" };

export default function Page() {
  return <BankDarahPage />;
}
