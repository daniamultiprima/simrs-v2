import type { Metadata } from "next";
import { IcuPage } from "@/features/icu/icu-page";

export const metadata: Metadata = { title: "ICU / HCU" };

export default function Page() {
  return <IcuPage />;
}
