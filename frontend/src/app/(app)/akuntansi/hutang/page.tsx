import type { Metadata } from "next";
import { HutangPage } from "@/features/akuntansi/hutang-page";

export const metadata: Metadata = { title: "Utang" };

export default function Page() {
  return <HutangPage />;
}
