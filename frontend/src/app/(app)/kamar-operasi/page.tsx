import type { Metadata } from "next";
import { OkPage } from "@/features/kamar-operasi/ok-page";

export const metadata: Metadata = { title: "Kamar Operasi" };

export default function Page() {
  return <OkPage />;
}
