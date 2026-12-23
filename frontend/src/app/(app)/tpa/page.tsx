import type { Metadata } from "next";
import { TpaPage } from "@/features/tpa/tpa-page";

export const metadata: Metadata = { title: "Bridging TPA" };

export default function Page() {
  return <TpaPage />;
}
