import type { Metadata } from "next";
import { EmeteraiPage } from "@/features/emeterai/emeterai-page";

export const metadata: Metadata = { title: "e-Meterai" };

export default function Page() {
  return <EmeteraiPage />;
}
