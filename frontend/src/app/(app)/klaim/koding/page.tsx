import type { Metadata } from "next";
import { KlaimListPage } from "@/features/klaim/klaim-list-page";

export const metadata: Metadata = { title: "Koding & Kelengkapan" };

export default function Page() {
  return <KlaimListPage mode="koding" />;
}
