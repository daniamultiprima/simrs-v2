import type { Metadata } from "next";
import { ShiftKasirPage } from "@/features/billing/shift-page";

export const metadata: Metadata = { title: "Shift Kasir" };

export default function Page() {
  return <ShiftKasirPage />;
}
