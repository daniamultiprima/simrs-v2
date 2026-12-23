import type { Metadata } from "next";
import { TtePage } from "@/features/tte/tte-page";

export const metadata: Metadata = { title: "Tanda Tangan Elektronik" };

export default function Page() {
  return <TtePage />;
}
