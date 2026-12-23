import type { Metadata } from "next";
import { PiutangPage } from "@/features/akuntansi/piutang-page";

export const metadata: Metadata = { title: "Piutang" };

export default function Page() {
  return <PiutangPage />;
}
