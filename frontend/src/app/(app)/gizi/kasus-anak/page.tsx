import type { Metadata } from "next";
import { KasusAnakPage } from "@/features/gizi/kasus-anak-page";

export const metadata: Metadata = { title: "Register Gizi Buruk & Stunting" };

export default function Page() {
  return <KasusAnakPage />;
}
