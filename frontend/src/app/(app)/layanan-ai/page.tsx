import type { Metadata } from "next";
import { LayananAiPage } from "@/features/ai/layanan-ai-page";

export const metadata: Metadata = { title: "Layanan AI" };

export default function Page() {
  return <LayananAiPage />;
}
