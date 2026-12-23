import type { Metadata } from "next";
import { B3Page } from "@/features/mfk/b3-page";

export const metadata: Metadata = { title: "Bahan B3 & MSDS" };

export default function Page() {
  return <B3Page />;
}
