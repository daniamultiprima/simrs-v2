import type { Metadata } from "next";
import { AsiPerahPage } from "@/features/asi-perah/asi-perah-page";

export const metadata: Metadata = { title: "ASI Perah" };

export default function Page() {
  return <AsiPerahPage />;
}
