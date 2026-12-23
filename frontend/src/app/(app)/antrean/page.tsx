import type { Metadata } from "next";
import { LoketConsole } from "@/features/antrean/loket-console";

export const metadata: Metadata = { title: "Antrean" };

export default function Page() {
  return <LoketConsole />;
}
