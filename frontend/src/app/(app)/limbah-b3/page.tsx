import type { Metadata } from "next";
import { LimbahPage } from "@/features/limbah-b3/limbah-page";

export const metadata: Metadata = { title: "Limbah B3" };

export default function Page() {
  return <LimbahPage />;
}
