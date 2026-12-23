import type { Metadata } from "next";
import { PathwayPage } from "@/features/pathway/pathway-page";

export const metadata: Metadata = { title: "Clinical pathway" };

export default function Page() {
  return <PathwayPage />;
}
