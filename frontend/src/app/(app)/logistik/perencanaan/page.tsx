import type { Metadata } from "next";
import { PerencanaanPage } from "@/features/logistik/perencanaan-page";

export const metadata: Metadata = { title: "Perencanaan Kebutuhan" };
export default function Page() {
  return <PerencanaanPage />;
}
